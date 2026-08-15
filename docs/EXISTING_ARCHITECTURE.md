# Existing AeroSparkle architecture — inspection notes

Inspected 15 Aug 2026 before treating linen lease as a native service.
This is evidence, not speculation. Gaps are marked **unverified**.

## Sources that were reachable

| Source | What it is | Access |
|---|---|---|
| `gitlab.com/muhamadyazdi` (user id `40913753`) | Requested GitLab account | Profile exists. **No public projects. Events API empty. Guessed project paths 404.** Private repos need `GITLAB_TOKEN`. |
| `gitlab.com/groups/govicle` | Govicle public group | Only `GoDevice-ReactNative`, `gopayy.pro.android`, `GovicleEMV`. **No AeroSparkle source.** |
| `github.com/muhamadyazdi/aerosparkle-webbooking` | This repo | Greenfield. `main` is a README. Linen lease lives on this branch. |
| `github.com/muhamadyazdi/Masaero-LINOS-Hotel` | Hotel linen ops | Public. Ledger + custody patterns. |
| `github.com/muhamadyazdi/Masaero-LINOS-Airlines` | Airline laundry ops | Public. Document-chain workflow. No billing. |
| `https://app.aerosparkle.com/` | Production management portal | Public HTML + Vite JS (871-entry manifest, last built 22 Jun 2026). |
| `https://aerosparkle.com/` | Customer download landing | Bookings are in the native app, not this web repo. |
| Privacy / terms / FAQ | Legal + product copy | eGHL named; handover named; FPX/GrabPay/Boost/TnG/card advertised. |

## GitLab blocker

The production Laravel/Vuexy/SparkleGo/mobile source is **not in any repository this environment can clone**.

- Unauthenticated GitLab user projects: `[]`
- Probed paths (`muhamadyazdi/aerosparkle`, `govicle/aerosparkle`, `sparklego`, etc.): all **404**
- No `GITLAB_TOKEN` / `GITLAB_HOST` in the environment
- A secret request was raised for `GITLAB_TOKEN` plus project URLs

Until that token (or a clone of the Laravel app) is available, linen lease **must not** be hot-patched into `app.aerosparkle.com`. It ships in this webbooking repo as a dedicated domain with stable join ports.

## Production AeroSparkle (from live portal JS)

### Stack

- Laravel (`data-framework="laravel"`), Vuexy admin, Vite, Livewire, Axios
- Auth: `aerosparkle_session` + `XSRF-TOKEN` + `GET /sanctum/csrf-cookie` (204)
- Unauthenticated `/api/user` and `/api/services` return `{"message":"Unauthenticated."}`
- Timezone in exports: `Asia/Kuala_Lumpur`
- Brand colour in PDF headers: `#0170df` (close to `#0184df`)

### Customer vs staff

- Customer booking is the **native app** (`com.aerosparkle.app`). FAQ: “All bookings are now made through the Aerosparkle App”.
- `app.aerosparkle.com` is the **Management Portal** (staff/admin/operators).
- SparkleGo: **no public string** in HTML, manifest, or JS. Treat as an unpublished operator client.

### Bookings — do not overload

Admin bookings are a **per-order service job**, not inventory custody.

| Field (JS) | Meaning |
|---|---|
| `booking_number` | Human id |
| `service_id` / `service.name` | Laundry, aircond, housekeeping, carpet |
| `user.name`, `user.phone_no`, `user.email` | Customer |
| `address`, `latitude`, `longitude` | Service location |
| `appointment_at`, `created_at`, `completed_at` | Schedule |
| `incharges[]` | Assigned operators |
| `status` | `1 New → 2 Verified → 3 In Progress → 4 Completed → 5 Closed → 6 Cancelled` |

Routes: `/bookings/all`, `/bookings/{id}`, `/bookings/export`, `/users/bookings`, `/operators/bookings`, `/api/services`.

**Decision:** linen exchange jobs are a new resource. Mapping them onto this 6-state booking machine would hide collection vs delivery, reservation, and discrepancies.

### Users / operators / staff

| Entity | Routes | Fields |
|---|---|---|
| Users | `/users/all`, `/users/{id}/bookings` | `name`, `phone_no`, `email`, `point`, `bookings_count`, Active/Inactive |
| Operators | `/operators/all`, `/operators/bookings` | `name`, `email`, `service`, `branch`, Active/Inactive |
| Staff | `/staffs`, `/staffs/{id}/assign-role` | roles, job, branch |
| Permissions | `window.userPermissions` | e.g. `edit-marketing` for voucher create |

Reuse later: attach `linen_lease_eligible` to the existing user; assign exchange jobs to existing operators. Do not fork identity.

### Payments — join, do not replace

Transactions are **booking-linked**, server-rendered, with a 4-state machine:

`1 Pending → 2 Failed → 3 Success → 4 Void`

| Field | Notes |
|---|---|
| `reference_number` | Gateway / internal ref |
| `receipt_number` | Printed receipt |
| `amount`, `discount`, `promotion_amount`, `total`, `tax`, `tax_code`, `tax_rate`, `amount_paid` | Server totals |
| `earned_points` | Loyalty |
| `paid_at` | Success timestamp |
| `booking.booking_number`, `service.name` | Source |

Routes: `/transactions/all`, `/transactions/export`, `/users/payments`.

Policy §6: payments go through **eGHL or equivalent**. No eGHL SDK in public web JS (server/mobile webview). FAQ methods: FPX, GrabPay, Boost, Touch n Go, card.

**Decision:** linen charges stay in a lease ledger, then become a payable line on the existing cart/batch. Client never computes the payable total. Callbacks stay hash-checked and idempotent.

### Credits / points / vouchers

Point history types (`/users/pointhistories`):

1. Payment  
2. Void Transaction  
3. Redeem Credit  
4. Redeem Voucher  
5. Grant Point  

Vouchers (`/vouchers/all`): `name`, `type` (RM / %), `value`, `point_cost`, `start_at`, `end_at`, `status_shop`, redemptions.

**Decision:** lease credits are first-class charge lines (`credit` / `discount`). When Laravel source lands, map them onto the existing point/voucher ledgers instead of a second wallet.

### Notifications

- Product copy: push, email, SMS; locker notifications on the marketing site.
- SMS balance endpoint: `/sms-balance/onewaysms`.
- **OneSignal is not present** in public web JS. May exist only in the mobile binary (**unverified**).
- Integration log columns: `requested_at`, `responded_at`, `is_success`, `action`, `endpoint`, payloads, `error_message`.

**Decision:** emit explicit event types through a notification adapter. Live OneSignal/SMS only when credentials exist. Do not spam.

### Handover

Terms: staff must verify quantity and condition at collection or drop-off. Claims via the app within 7 days.

**Decision:** rider records collection/delivery evidence and continues. Customer confirm/dispute is async and never blocks the job. Matches the planned customer handover model.

### Other reusable admin modules

| Module | Route | Lease use |
|---|---|---|
| Lockers | `/lockers/{id}/doors` | Out of MVP. Do not block launch. |
| Geofences | `/misc/geofences/all` | Later service-area checks. |
| Public holidays | `/misc/public-holiday/all` | Exchange blackout dates. |
| Taxes | `/misc/taxes/all` | Apply existing tax codes to lease charges. |
| Integration logs | `/misc/integration-logs/all` | Log eGHL / push the same way. |

### What remains unverified without GitLab

Database table names, migrations, eGHL hash/callback code, payment-batch/cart tables, queue/cron (Laravel scheduler?), OneSignal app id, SparkleGo label/scan APIs, activity-log package, attachment storage, membership/tier tables (not visible in public JS), mobile app routes.

## LINOS Hotel — pattern donor, not schema donor

Hotel-internal ops. No customers, no eGHL, no OneSignal, no contracts.

Reuse:

- Append-only `linen_transactions` + `stock_balances`
- `postMovement` / `reverseTransaction` (never rewrite posted rows)
- `idempotency_keys` response cache
- Capability RBAC (`require(access, capability)`)
- Store collection: Prepared → Collected → Received → Reconciled
- Variances stay visible

Do not copy: `properties`/`rooms` as the customer model, daily rounds, negative stock, base64 evidence as the long-term store.

## LINOS Airlines — workflow donor, not billing donor

Airline document chain (GP → IDO → BATCH → PACK → DO). No inventory ledger, no payments.

Reuse:

- Dual-control (different people countersign / receive)
- Plant stages: washing → drying → ironing → folding → QC
- `demandPreview` / Fleet CLR grid for multi-site par fill
- My Work + task-action deep links for SparkleGo
- Idempotent `commit`

Do not copy: document-only custody, “aircraft empty after flight”, Netlify Identity.

## This webbooking repo

Intended home for the mobile-web booking platform. Linen lease is the first native domain here: dedicated schema, `/api/linen/*`, eGHL/OneSignal adapters, feature flag. Existing laundry flows are untouched because they do not live in this repository.
