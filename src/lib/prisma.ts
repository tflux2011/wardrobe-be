import { PrismaClient } from '@prisma/client';
import { databaseUrl, databasePoolMode } from './database_connection';

// Opt-in query timings never include SQL, parameters, garment data, or credentials.
export const prisma = new PrismaClient({datasourceUrl:databaseUrl(process.env.DATABASE_URL,databasePoolMode(process.env)),log: process.env.ARIA_PROFILE_QUERIES==='1' ? [{emit:'event',level:'query'}] : []});
export const databaseProfile={count:0,totalMs:0};
if(process.env.ARIA_PROFILE_QUERIES==='1')prisma.$on('query',e=>{
  databaseProfile.count++;databaseProfile.totalMs+=e.duration;
  process.stderr.write(JSON.stringify({databaseQueryMs:e.duration})+'\n');
});
