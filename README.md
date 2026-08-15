# AeroSparkle webbooking

Mobile web booking platform for AeroSparkle. This revision adds a native
**Linen Lease** service: AeroSparkle owns the linen, customers lease an agreed
quantity, and exchanges are scheduled, tracked, confirmed, and billed without
treating the work as a normal laundry booking.

The production Laravel laundry app (`app.aerosparkle.com`) is a separate system
and is not vendored here. Linen lease reuses that product’s payment (eGHL),
notification (OneSignal), handover, and visual language through adapters.

## Quick start

```bash
npm install
npm test
npm run dev
```

Open [http://localhost:8788](http://localhost:8788)

| Email | Role |
|---|---|
| `hotel@demo.aerosparkle.com` | Demo Hotel KLCC (customer) |
| `admin@aerosparkle.com` | Admin |
| `rider@aerosparkle.com` | Rider / SparkleGo-style ops |
| `laundry@aerosparkle.com` | Laundry plant |
| `finance@aerosparkle.com` | Finance |

Password for all demo users: `demo1234`

## Docs

- [`docs/EXISTING_ARCHITECTURE.md`](docs/EXISTING_ARCHITECTURE.md) — live Laravel + LINOS + GitLab inspection
- [`docs/IMPLEMENTATION_PLAN.md`](docs/IMPLEMENTATION_PLAN.md) — reuse / extend / new / migrate / test plan
- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)
- [`docs/API.md`](docs/API.md)
- [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) — feature flag, migrate, rollback

## Feature flag

`LINEN_LEASE_ENABLED=true` plus per-customer `linen_lease_eligible`.
Unenrolled laundry customers do not see Linen Lease.
