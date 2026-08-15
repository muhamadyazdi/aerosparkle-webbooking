# Deployment, feature flag, and rollback

## Feature flag

1. `LINEN_LEASE_ENABLED=false` hides every linen-lease customer/admin route.
2. Per-customer `customers.linen_lease_eligible` must be true or the customer API returns 403.
3. Ordinary laundry customers therefore see no Linen Lease screens.

Turn on for a pilot: set the env flag true, then mark selected customers eligible.

## Local / demo

```bash
npm install
npm test
npm run dev
```

Open http://localhost:8788

| Email | Password | Role |
|---|---|---|
| hotel@demo.aerosparkle.com | demo1234 | Customer (Demo Hotel KLCC) |
| admin@aerosparkle.com | demo1234 | Admin |
| rider@aerosparkle.com | demo1234 | Rider |
| laundry@aerosparkle.com | demo1234 | Laundry |
| finance@aerosparkle.com | demo1234 | Finance |

## Postgres (optional)

```bash
export DATABASE_URL=postgres://...
npm run db:migrate
```

If `DATABASE_URL` is unset the process uses the in-memory store (demo/tests).

## eGHL / OneSignal

Leave `EGHL_*` and `ONESIGNAL_*` empty for mock mode.
In production set merchant code/password and callback URL. Amounts are always
taken from the server-side payment row, never from the browser.

## Rollback

1. Set `LINEN_LEASE_ENABLED=false` — UI and APIs stop immediately.
2. Do **not** drop linen tables if any live contracts exist.
3. If this deploy never went live: drop objects created by `0001_linen_lease.sql`
   or restore the pre-deploy database snapshot.
4. This service does not migrate or rewrite existing laundry booking/payment rows.

## Known integration limit

The production Laravel app at `app.aerosparkle.com` is not in this repository.
Do not copy these tables into that database without an explicit integration PR.
The adapters (`src/adapters/eghl.mjs`, `src/adapters/onesignal.mjs`) are the
intended join points.
