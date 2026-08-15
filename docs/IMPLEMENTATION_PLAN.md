# AeroSparkle Linen Lease — Technical Implementation Plan

Linen lease is a **native AeroSparkle service**, not another laundry booking.
AeroSparkle owns the linen. The customer leases an agreed quantity. The system
must always know where the linen is, who holds it, and what they owe.

Inspection evidence: [`docs/EXISTING_ARCHITECTURE.md`](EXISTING_ARCHITECTURE.md).

---

## 1. Existing components that can be reused

| Area | What exists | How linen lease reuses it |
|---|---|---|
| Customer accounts | Laravel `users` (`name`, `phone_no`, `email`, `point`, Active/Inactive) | Join later via `user_id`. This service keeps a thin `customers` row with `linen_lease_eligible`. Do not fork login. |
| Addresses | Booking `address` + lat/lng; operator `branch` | `customer_locations` — inventory and contracts are **location-scoped**, not parent-account-scoped. |
| Operators / SparkleGo | `/operators` + `incharges[]` on bookings; SparkleGo binary **unverified** | Exchange jobs assign the same operator identity. Operator APIs are the SparkleGo join surface. |
| Booking stages | `New → Verified → In Progress → Completed → Closed → Cancelled` | **Reuse the philosophy** (explicit stages + exceptions), not the table. Exchange stages are a custody machine. |
| Payments | Transactions: Pending/Failed/Success/Void; `receipt_number`, `reference_number`, tax, points; eGHL in policy | eGHL adapter: server-authoritative amount, hash, idempotent callback. Lease charges become cart/batch lines. |
| Credits / vouchers | Point types Payment / Void / Redeem Credit / Redeem Voucher / Grant Point; `/vouchers` | Lease `credit` / `discount` charge types. Map onto the existing wallet when Laravel source is available. |
| Taxes / holidays | `/misc/taxes`, `/misc/public-holiday` | Apply existing tax codes; holiday list feeds exchange blackouts. |
| Notifications | Push/email/SMS in policy; OneWaySMS balance; OneSignal **not in public web JS** | `NotificationService` with explicit event types. In-process log until keys exist. |
| Handover | Terms: verify qty/condition at collection/drop-off; 7-day claims | Rider evidence is operational. Customer confirm/dispute is **async and never blocks** the rider. |
| Receipts | `receipt_number` on transactions; PDF/Excel exports | Lease receipts after successful batch payment. |
| AuthZ | Sanctum + session + `userPermissions` (e.g. `edit-marketing`) | Capability map: `customer`, `rider`, `laundry`, `admin`, `finance`. Menu visibility is not authorization. |
| Audit / integrations | `/misc/integration-logs` | Immutable inventory + billing ledgers plus `audit_events`. |
| IDs | `booking_number` | Human codes `LLC-`, `LEX-`, `LB-`, `LD-`, `LCH-` plus opaque ids. |
| Visual language | Vuexy / Public Sans / `#0170df` | Customer copy stays simple (“Your linen”, “Collected”, “Delivered”). |
| LINOS Hotel ledger | Append-only txs, reverse-not-rewrite, variances | Same engine, **stricter**: no negative stock; owned qty conserved on transfer. |
| LINOS Airlines ops | Dual control, plant stages, My Work / task-action, Fleet CLR | SparkleGo UX + laundry stage mapping. Not the billing model. |

---

## 2. Components that need extending

When the Laravel monolith / mobile app / SparkleGo source is available:

1. **Users** — add `linen_lease_eligible` (or equivalent flag). Do not create a second customer directory.
2. **Payment cart / batch** — add a linen-charge line type so one eGHL session can settle laundry + lease. Do not stand up a second merchant stack.
3. **Transactions** — allow a transaction to reference a lease charge/batch as well as a `booking_id` (nullable booking).
4. **Points / vouchers** — decide whether lease payments earn points; default **no** until finance confirms, so laundry economics stay unchanged.
5. **Notifications** — register the linen event catalog next to existing push/SMS events; honour quiet hours.
6. **Operators** — show assigned `LEX-*` jobs beside laundry bookings.
7. **Public holidays / taxes / geofences** — read the existing tables instead of duplicating them.
8. **Feature flag** — use the existing permission/flag style (`userPermissions` / config) in addition to `LINEN_LEASE_ENABLED`.
9. **Handover** — keep rider-continues / customer-confirms-later. Do not make confirm a booking-status gate.

Do **not** extend:

- `bookings.status` to represent linen custody
- Laundry item lists to represent AeroSparkle-owned stock
- LINOS Hotel `rooms` / LINOS Airlines `workflow_documents` as the system of record

---

## 3. New components / tables required

Dedicated lease schema (already in `0001_linen_lease.sql`). Not mixed into laundry bookings.

| Concept | Tables |
|---|---|
| Catalogue | `linen_product_categories`, `linen_products` (admin-configurable; archive, never hard-delete) |
| Inventory | `linen_inventory_locations`, `linen_inventory_balances`, `linen_inventory_transactions` |
| Containers | `linen_batches`, `linen_bags`, `linen_bag_contents` |
| Future QR-per-towel | `linen_serialized_assets` (empty in MVP) |
| Commercial | `linen_lease_contracts`, `linen_lease_contract_items`, `linen_lease_price_history` |
| Operations | `linen_exchange_schedules`, `linen_exchange_jobs`, `linen_exchange_items`, `linen_exchange_bags` |
| Customer view | `linen_customer_balances` (projection; **ledger is source of truth**) |
| Exceptions | `linen_discrepancies`, `linen_damage_reports`, `linen_service_requests` |
| Money | `linen_billing_periods`, `linen_charges`, `linen_deposits` |
| Pay | `payment_batches`, `payment_batch_items`, `payments`, `payment_callbacks`, `receipts` |
| Evidence / control | `handover_confirmations`, `notifications`, `audit_events`, `idempotency_keys`, `feature_flags` |

Contracted quantity and physical `at_customer` quantity are separate columns. Collection qty and delivery qty are independent.

---

## 4. Database migration plan

1. **This repo:** `0001_linen_lease.sql` creates the full schema with FKs, unique keys, check constraints, and idempotency unique indexes. Safe on an empty webbooking database.
2. **No production laundry tables are altered.**
3. **Later Laravel join (separate PR, needs GitLab source):**
   - Additive columns only (`users.linen_lease_eligible`, nullable `transactions.linen_payment_batch_id`).
   - Do not rewrite historical `bookings` / `transactions` rows.
   - Keep lease tables in the same Postgres when joining, or replicate via the payment adapter — decide after seeing the real schema.
4. **Rollback:** set `LINEN_LEASE_ENABLED=false`. If never live, drop objects from `0001` or restore the pre-deploy snapshot.

---

## 5. Backend API changes

Namespaced so laundry routes stay untouched:

- Customer: `/api/linen/me*`, handover respond, service requests, billing
- Admin: products, contracts, inventory, generate exchanges/billing, discrepancies, reports, search
- Operator: allocate / start / arrive / collect / deliver / handover / return / reconcile, bag scan, laundry process, damage
- Pay: `/api/payments/batches` (server sums charge ids), `/api/payments/callback` (hash + duplicate `PaymentID`+`TxnID`)

Every write is capability-checked. Mutating calls accept `Idempotency-Key`.
Amounts are integer sen. The client never supplies the payable total.

---

## 6. Customer application changes

New **Linen Lease** area, hidden unless the global flag **and** `linen_lease_eligible` are on.

Show: active lease, my linen (contracted vs currently assigned), next exchange, charges, outstanding confirmations, disputes, history, request service.

Customer wording only: Your linen, Next exchange, Collected, Delivered, Missing, Confirm exchange.
Do not expose warehouse buckets.

Native iOS/Android screens are a follow-up once that repo is available; this webbooking SPA is the first customer surface.

---

## 7. Admin application changes

Linen Lease admin in this SPA (Vuexy-adjacent layout, same brand colour):

- Dashboard KPIs (owned / clean / dirty / at customer / in transit / lost / damaged / utilization / today’s exchanges / shortages / MRR)
- Products (CRUD + archive)
- Contracts (create → review → activate; quantity change ≠ custody change)
- Inventory + immutable ledger
- Exchange board (today / preparing / out / late / reconcile / exceptions)
- Discrepancies and damage (finance resolves charges)
- Billing / deposits / receipts
- Search: customer, phone, `LLC-`, `LEX-`, SKU, bag, rider, date, status

Do not add these screens to the Laravel portal until that source is in hand.

---

## 8. SparkleGo / operator changes

Operator workflow in this web app is the contract SparkleGo should call:

1. Reserve clean stock (shortage visible; never “fully prepared” when short)
2. Load vehicle → arrive → count dirty → collect → count clean → deliver
3. Request customer confirmation (non-blocking)
4. Return dirty to facility → laundry stages → clean stock
5. Scan bag / attach photos / record damage

Poor connectivity: show pending/retry; idempotency keys prevent double movements.
Customer silence must not trap the rider at the door.

---

## 9. Payment / billing implementation

Matches the current payment system’s **server-authoritative / idempotent** approach.

| Rule | Implementation |
|---|---|
| Recurring lease | Unique on `(contract_id, period_start, period_end, type)` |
| Charge types | Recurring, additional units, emergency, lost, damaged, delivery, adjustment, discount, credit |
| Source refs | Every charge points at contract / exchange / discrepancy / adjustment |
| Deposits | Held separately from lease revenue (`linen_deposits`) |
| Cart / batch | Server sums selected charge ids; eGHL `Amount` comes from that row |
| Callback | Hash-verified; duplicate `PaymentID`+`TxnID`+status is a no-op |
| States | Pending / failed / success — aligned with existing 1–4 transaction statuses |
| Auto-debit | Not in MVP; generate the charge, customer pays the batch |
| Laundry flows | Untouched |

Lost/damaged linen creates a **discrepancy first**. Admin approves before a charge is posted.

---

## 10. Testing and migration risks

**Tests (this repo):** receive/reserve/deliver/collect/clean/damage/lose/retire/reverse; concurrent reserve; contract lifecycle; partial / delivery-only / collection-only / emergency / retry exchanges; recurring + duplicate billing; eGHL duplicate callback; cross-customer isolation; rider cannot see another job; customer cannot set prices.

**Risks**

| Risk | Mitigation |
|---|---|
| Laravel source still private on GitLab | Adapters + feature flag; no writes to laundry tables |
| Overloading `bookings` | Dedicated exchange jobs |
| Double inventory on retry | `Idempotency-Key` + unique posted tx keys + per-product lock |
| Silent discrepancy hide | Discrepancies stay open until admin resolution |
| Deposit booked as revenue | Separate deposit ledger |
| Point/voucher side effects | Lease payments do not earn points until finance says so |
| SparkleGo unknown | Stable operator API; web workflow ships first |
| Negative / vanishing stock | Ledger + non-negative balances + owned-qty conservation |

**Do not deploy this as a hot-patch into `app.aerosparkle.com` without an explicit integration PR against the real Laravel schema.**

---

## Implementation sequence (already on this branch)

| Phase | Scope | Status |
|---|---|---|
| 1 Foundation | Products, locations, ledger, balances, admin inventory | Shipped |
| 2 Contracts | Location-scoped contracts, items, price history | Shipped |
| 3 Exchanges | Schedule, jobs, reserve, collect, deliver, reconcile | Shipped |
| 4 Customer | Overview, balance, history, confirm/dispute, requests | Shipped |
| 5 Billing | Recurring charges, eGHL-compatible batches, receipts | Shipped |
| 6 Hardening | Dashboard, search, audit, tests, seed, flag | Shipped |
| Join | Laravel users/cart/SparkleGo/OneSignal live | Blocked on GitLab source |

Activation creates a schedule and an **initial delivery job**. It does not invent customer custody. Physical custody only moves through the ledger.
