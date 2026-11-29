/** Session mode is opt-in for persistent backends; preserve the original URL otherwise. */
export function databaseUrl(value:string|undefined,mode:string|undefined){
  if(mode!=='session')return value;
  if(!value)throw new Error('DATABASE_URL is required for session pooling');
  const url=new URL(value);
  if(!url.hostname.endsWith('.pooler.supabase.com')||!['5432','6543'].includes(url.port))
    throw new Error('Session pooling requires the existing Supabase shared-pool endpoint');
  url.port='5432';url.searchParams.delete('pgbouncer');
  if(!url.searchParams.has('connection_limit'))url.searchParams.set('connection_limit','3');
  if(!url.searchParams.has('sslmode'))url.searchParams.set('sslmode','require');
  return url.toString();
}

export function databasePoolMode(env:{DATABASE_POOL_MODE?:string;RENDER?:string}){
  return env.DATABASE_POOL_MODE ?? (env.RENDER==='true'?'session':undefined);
}
