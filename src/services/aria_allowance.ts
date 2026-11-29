/** ARIA's text quota uses the same counters/limits as withAllowance, with fewer round trips. */
import { randomUUID } from 'node:crypto';
import { prisma } from '../lib/prisma';
import { allowance, periodFor, resetFor, positiveSetting } from './usage';
import { ApiError } from '../utils/errors';

export async function withAriaAllowance<T>(uid:string,work:()=>Promise<T>,budgetUserId='platform:text'):Promise<T>{
  const id=randomUUID(), period=periodFor('styling');
  await prisma.$transaction(async tx=>{
    // Same lock namespace as the existing quota implementation. Always user first,
    // then platform; no external provider work runs while either lock is held.
    await tx.$executeRaw`WITH owner AS MATERIALIZED (
      SELECT pg_advisory_xact_lock(hashtext(${`clad:${uid}`}))
    ) SELECT pg_advisory_xact_lock(hashtext(${`clad:${budgetUserId}`})) FROM owner`;
    const rows=await tx.$queryRaw<{ownerUsed:number|null;platformUsed:number|null}[]>`
      WITH expired AS (
        UPDATE "UsageOperation" SET state='expired'
        WHERE "userId"=${uid} AND state='pending' AND "expiresAt"<=CURRENT_TIMESTAMP
        RETURNING feature,period,amount
      ), totals AS (SELECT feature,period,sum(amount)::int AS amount FROM expired GROUP BY feature,period),
      past_refunds AS (
        UPDATE "UsageCounter" c SET used=c.used-t.amount FROM totals t
        WHERE c."userId"=${uid} AND c.feature=t.feature AND c.period=t.period
          AND NOT(c.feature='styling' AND c.period=${period}) RETURNING c.used
      ), owner AS (
        INSERT INTO "UsageCounter" ("userId",feature,period,used)
        VALUES (${uid},'styling',${period},1)
        ON CONFLICT ("userId",feature,period) DO UPDATE SET used="UsageCounter".used+1-COALESCE((SELECT amount FROM totals WHERE feature='styling' AND period=${period}),0)
        WHERE "UsageCounter".used-COALESCE((SELECT amount FROM totals WHERE feature='styling' AND period=${period}),0)<${allowance('styling')} RETURNING used
      ), platform AS (
        INSERT INTO "UsageCounter" ("userId",feature,period,used)
        VALUES (${budgetUserId},'text',${period},1)
        ON CONFLICT ("userId",feature,period) DO UPDATE SET used="UsageCounter".used+1
        WHERE "UsageCounter".used<${positiveSetting('DAILY_PLATFORM_TEXT_LIMIT',2000)} RETURNING used
      ), operation AS (
        INSERT INTO "UsageOperation" (id,"userId",feature,period,amount,state,"expiresAt")
        SELECT ${id},${uid},'styling',${period},1,'pending',CURRENT_TIMESTAMP+interval '15 minutes'
        FROM owner,platform RETURNING id
      ) SELECT (SELECT used FROM owner) AS "ownerUsed",(SELECT used FROM platform) AS "platformUsed"`;
    if(rows[0].ownerUsed===null)throw new ApiError(429,`Your styling allowance is used up. It resets ${resetFor('styling').toISOString().slice(0,10)} (UTC).`,
      {code:'ALLOWANCE_REACHED',feature:'styling',limit:allowance('styling'),resetsAt:resetFor('styling').toISOString()});
    if(rows[0].platformUsed===null)throw new ApiError(503,'Clad has reached today’s beta capacity for this feature. Your allowance has not been charged.');
    // Throwing rolls back BOTH increments, including when the other limit was available.
  });
  async function settle(success:boolean){
    // One autocommit statement retains the shared advisory lock and changes only
    // a still-pending operation. UPDATE rechecks that predicate after row waits.
    // The returned operation is the sole source of any refund, preventing repeats.
    await prisma.$executeRaw`WITH locked AS MATERIALIZED (
      SELECT pg_advisory_xact_lock(hashtext(${`clad:${uid}`}))
    ), changed AS (
      UPDATE "UsageOperation" SET state=${success?'done':'failed'} FROM locked
      WHERE id=${id} AND "userId"=${uid} AND state='pending' RETURNING amount,period,feature
    ) UPDATE "UsageCounter" c SET used=c.used-o.amount FROM changed o
      WHERE ${!success} AND c."userId"=${uid} AND c.feature=o.feature AND c.period=o.period`;
  }
  try{const result=await work();await settle(true);return result;}
  catch(error){await settle(false);throw error;}
}
