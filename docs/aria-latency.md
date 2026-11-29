# ARIA latency changes

The optimized implementation is deployed. Render now defaults to session mode via its documented `RENDER=true` marker. Other persistent environments can enable `DATABASE_POOL_MODE=session` to use the existing Supabase shared pool endpoint on port 5432 with reusable prepared queries. The switch preserves the configured host, credentials, database, TLS setting and explicit connection limit. If no limit is set, it caps this backend's pool at three connections. An explicit `DATABASE_POOL_MODE=transaction` keeps the configured transaction-pool URL; non-Render environments also retain it by default. The stored DATABASE_URL does not need to be rewritten.

Do not use session pooling indiscriminately for serverless workers. Review database connection capacity before increasing the pool or scaling backend replicas. Session pooling is documented for persistent IPv4 backends at https://supabase.com/docs/guides/database/connecting-to-postgres.

Implementation:

- Submission validates owned IDs and inserts/reuses the idempotent run in one parameterized statement.
- A conditional atomic claim returns the allowlisted garment metadata. Competing workers cannot both acquire the same active lease.
- Proposal validation stays in TypeScript. Checkpoint writes compare the lease and status, so a cancelled or superseded worker cannot replace current state.
- Approval retains the account lock, locks the run, reads the latest policy and ownership, and writes outfit/items/receipt atomically. Provider calls never run under these locks.
- ARIA allowance admission uses the same user and shared platform counters and advisory lock namespaces as the existing implementation. Combined writes preserve cap checks, stale reservation refunds, failed-provider user refunds and attempted platform cost. Tests use an isolated synthetic platform counter, never the production platform budget.
- Optional `ARIA_PROFILE_QUERIES=1` records only query durations and counts. It does not log SQL, parameters or credentials.

Run the isolated latency and concurrency checks:

```sh
DATABASE_POOL_MODE=session ARIA_PROFILE_QUERIES=1 ARIA_LATENCY_OUTPUT=/absolute/new-output npx tsx src/evaluation/aria_latency.ts
```

Run the mechanism comparison:

```sh
DATABASE_POOL_MODE=session ARIA_EVAL_TRIALS=10 ARIA_EVAL_WORKERS=3 ARIA_EVAL_OUTPUT=/absolute/new-output npx tsx src/evaluation/clad_comparison.ts
```

Both use synthetic records and deterministic provider fixtures. The latency script includes real allowance code with a private counter namespace and also a fixture-only arm. It deletes its synthetic users, counters and operations. The comparison verifies cleanup separately. No schema migration is required.

Timings are warm-service measurements from one Mac to a shared hosted database. Model generation, actual human review, browser/HTTP/authentication traffic and cold service start are excluded. Passing a small sample below one second does not create a production latency guarantee. Measure the deployed backend separately before advertising a production target.

This change does not tune model choice, shorten prompts, remove human approval, cache policy decisions or defer required durable writes.

Live rollout verification uses `src/scripts/verify_aria_release.ts`. It creates and removes a synthetic Firebase account and owned database records, makes one real provider request, checks approval replay and persisted diagnostics, and writes sanitized timing evidence. `Server-Timing` separates ARIA service time from provider time; both exclude middleware authentication and network transit. Run only when a live provider request is intended.
