/** Explicit evaluation-only session-pool experiment; never rewrites stored credentials. */
import 'dotenv/config';
process.env.DATABASE_POOL_MODE='session';
if(process.env.ARIA_EVAL_ENTRY==='comparison')require('./clad_comparison');else require('./aria_latency');
