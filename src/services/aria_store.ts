/** Parameterized, atomic stage writes. No schema changes or database functions. */
import type { AriaRun, Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { defaultPolicy } from './aria_console';

type Entry={at:string;kind:string;detail:string;code?:string;retryable?:boolean;nextStep?:string};
export async function insertRun(uid:string,id:string,key:string,hash:string,input:string,events:string){
  return prisma.$queryRaw<AriaRun[]>`
    INSERT INTO "AriaRun" (id,"userId","requestKey","inputHash",input,events,status,"updatedAt")
    SELECT ${id},${uid},${key},${hash},${input},${events},'queued',CURRENT_TIMESTAMP
    WHERE (SELECT count(*) FROM "ClothingItem" WHERE "userId"=${uid}
      AND id IN (SELECT jsonb_array_elements_text(${input}::jsonb->'itemIds')))
      =jsonb_array_length(${input}::jsonb->'itemIds')
      OR EXISTS(SELECT 1 FROM "AriaRun" WHERE "userId"=${uid} AND "requestKey"=${key})
    ON CONFLICT ("userId","requestKey") DO UPDATE SET "requestKey"=EXCLUDED."requestKey"
    RETURNING *`;
}
export async function claimRun(uid:string,id:string,lease:string,started:Entry){
  // UPDATE serializes competing claimants and re-evaluates its status predicate after a wait.
  // Returning only the allowlisted garment fields avoids another client/server round trip.
  return prisma.$queryRaw<(AriaRun&{pieces:any[]})[]>`
    WITH changed AS (
      UPDATE "AriaRun" r SET
        status=CASE WHEN COALESCE((SELECT paused OR NOT "cloudAllowed" FROM "AriaPolicy" WHERE "userId"=${uid}),false) THEN 'deferred' ELSE 'running' END,
        lease=${lease},"leaseUntil"=CURRENT_TIMESTAMP+interval '2 minutes',"updatedAt"=CURRENT_TIMESTAMP,
        events=(r.events::jsonb || jsonb_build_array(CASE
          WHEN COALESCE((SELECT paused FROM "AriaPolicy" WHERE "userId"=${uid}),false)
            THEN jsonb_build_object('at',${started.at}::text,'kind','policy_deferred','detail','Your ARIA workspace is paused.')
          WHEN NOT COALESCE((SELECT "cloudAllowed" FROM "AriaPolicy" WHERE "userId"=${uid}),true)
            THEN jsonb_build_object('at',${started.at}::text,'kind','policy_deferred','detail','Cloud inference is disabled by your workspace policy.')
          ELSE ${JSON.stringify(started)}::jsonb END))::text
      WHERE r.id=${id} AND r."userId"=${uid} AND r."requestKey" NOT LIKE 'shadow:%'
        AND r.status NOT IN ('awaiting_approval','needs_investigation','saved','cancelled')
        AND (r.status<>'running' OR r."leaseUntil" IS NULL OR r."leaseUntil"<=CURRENT_TIMESTAMP)
      RETURNING r.*
    ) SELECT c.*,COALESCE((SELECT jsonb_agg(jsonb_build_object('id',g.id,'name',g.name,
      'category',g.category,'colors',g.colors,'style',g.style)) FROM "ClothingItem" g
      WHERE g."userId"=${uid} AND g.id IN (SELECT jsonb_array_elements_text(c.input::jsonb->'itemIds'))),'[]'::jsonb) AS pieces FROM changed c`;
}
export async function completeRun(uid:string,id:string,lease:string,proposal:string,confidence:number,completed:Entry,checkedAt:string){
  return prisma.$queryRaw<AriaRun[]>`
    UPDATE "AriaRun" r SET proposal=${proposal},lease=NULL,"leaseUntil"=NULL,"updatedAt"=CURRENT_TIMESTAMP,
      status=CASE WHEN ${confidence}::double precision>=COALESCE((SELECT "minConfidence" FROM "AriaPolicy" WHERE "userId"=${uid}),${defaultPolicy.minConfidence})
        THEN 'awaiting_approval' ELSE 'needs_investigation' END,
      events=(r.events::jsonb || jsonb_build_array(${JSON.stringify(completed)}::jsonb,jsonb_build_object(
        'at',${checkedAt}::text,'kind','policy_checked','detail',CASE
        WHEN ${confidence}::double precision>=COALESCE((SELECT "minConfidence" FROM "AriaPolicy" WHERE "userId"=${uid}),${defaultPolicy.minConfidence})
          THEN 'Garment IDs and action limits passed. Your approval is required before saving.'
        ELSE 'Confidence is below ' || round((COALESCE((SELECT "minConfidence" FROM "AriaPolicy" WHERE "userId"=${uid}),${defaultPolicy.minConfidence})*100)::numeric)::text || '%. This proposal cannot be saved; start a new selection.' END)))::text
      WHERE id=${id} AND "userId"=${uid} AND lease=${lease} AND status='running' RETURNING r.*`;
}
export async function deferRun(uid:string,id:string,lease:string,entry:Entry){
  return prisma.$queryRaw<AriaRun[]>`
    UPDATE "AriaRun" SET status='deferred',lease=NULL,"leaseUntil"=NULL,"updatedAt"=CURRENT_TIMESTAMP,
      events=(events::jsonb || ${JSON.stringify([entry])}::jsonb)::text
    WHERE id=${id} AND "userId"=${uid} AND lease=${lease} AND status='running' RETURNING *`;
}
export async function decisionContext(tx:Prisma.TransactionClient,uid:string,id:string){
  // The account advisory lock must already be held. FOR UPDATE also coordinates
  // cancellation/approval with the lease-guarded worker writes above.
  return tx.$queryRaw<(AriaRun&{policy:any;ownedIds:string[]})[]>`
    SELECT r.*, (SELECT jsonb_build_object('paused',p.paused,'minConfidence',p."minConfidence")
      FROM "AriaPolicy" p WHERE p."userId"=${uid}) AS policy,
      COALESCE((SELECT jsonb_agg(g.id) FROM "ClothingItem" g WHERE g."userId"=${uid}
        AND g.id IN (SELECT jsonb_array_elements_text(COALESCE(r.proposal::jsonb->'itemIds','[]'::jsonb)))),'[]'::jsonb) AS "ownedIds"
    FROM "AriaRun" r WHERE r.id=${id} AND r."userId"=${uid} AND r."requestKey" NOT LIKE 'shadow:%' FOR UPDATE OF r`;
}
export async function saveApproved(tx:Prisma.TransactionClient,uid:string,row:AriaRun,name:string,occasion:string,ids:string[],entry:Entry){
  // All three writes share one statement and transaction; a failed item/receipt
  // rolls the outfit back. UUID item IDs replace Prisma's client-side defaults.
  return tx.$queryRaw<AriaRun[]>`
    WITH outfit AS (
      INSERT INTO "Outfit" (id,"userId",name,occasion) VALUES (${`aria-${row.id}`},${uid},${name},${occasion}) RETURNING id
    ), items AS (
      INSERT INTO "OutfitItem" (id,"outfitId","clothingItemId")
      SELECT gen_random_uuid()::text,o.id,i.id FROM outfit o
      CROSS JOIN jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb) i(id) RETURNING id
    ) UPDATE "AriaRun" SET status='saved',"outfitId"=(SELECT id FROM outfit),"updatedAt"=CURRENT_TIMESTAMP,
      events=(events::jsonb || ${JSON.stringify([entry])}::jsonb)::text
      WHERE id=${row.id} AND "userId"=${uid} RETURNING *`;
}
