# Moving to Supabase's transaction pooler

Production connects through Supabase's **session** pooler (port 5432 on
`pooler.supabase.com`). It allows 15 connections in all, so each Vercel
instance keeps one connection and closes it after 5 idle seconds
(`apps/server/src/db/poolSizing.js`). Most requests after a short pause pay
for a new TLS connection to Supabase.

The **transaction** pooler (port 6543) hands a database connection to a client
only for the length of one transaction, so many more instances can stay
connected and the idle timeout can be longer.

## Is the server safe on it?

Transaction pooling breaks code that relies on one connection across
transactions: named prepared statements, session `SET`, session advisory
locks, `LISTEN`. Checked on 12 Dec 2026:

- node-postgres sends unnamed statements unless a query passes `name`; none
  does.
- The salary job's lock is `pg_try_advisory_xact_lock` (ends with its
  transaction), not a session lock.
- No `SET`, `LISTEN` or temp tables outside one-off scripts.

The whole server suite was run through PgBouncer 1.22 in `pool_mode =
transaction` with `max_prepared_statements = 0` (no prepared statement
support, like Supavisor):

| Run | Result |
|---|---|
| default pool sizing, through the pooler | 283 / 283 pass |
| serverless sizing (`VERCEL=1`, one connection), direct to Postgres | 278 pass, 5 fail |
| serverless sizing, through the pooler | 278 pass, the same 5 fail |

The 5 failures are the one-off repair scripts (`rename_salary_cycle_months`,
`repair_zero_month_openings`): they hold a pool client while also querying
through the pool, which waits forever with a one-connection pool. They fail the
same way without the pooler and are not run on Vercel.

## To switch (needs Ashok's go-ahead; changes production)

1. In Supabase, copy the transaction pooler connection string (port 6543).
2. In Vercel, set `DATABASE_URL` to it for Preview first. Preview deployments
   share the production database, so this already uses live data.
3. Watch the preview's logs for connection errors, then set it for Production.
4. Only then consider raising `idleTimeoutMillis` in `poolSizing.js`.

Rollback: put the old session pooler URL back in `DATABASE_URL` and redeploy.

## Repeat the local test

```sh
# pgbouncer.ini: [databases] * = host=127.0.0.1 port=5432
#                [pgbouncer] listen_port = 6543, pool_mode = transaction,
#                max_prepared_statements = 0, auth_type = plain
DATABASE_URL=postgresql://postgres:<password>@127.0.0.1:6543/<fresh db> npm run test:server
```
