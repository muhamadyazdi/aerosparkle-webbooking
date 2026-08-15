# AeroSparkle Linen Lease — Technical Implementation Plan

Inspected before writing code. This repository (`aerosparkle-webbooking`) is a
greenfield mobile-web booking platform. The production AeroSparkle laundry app
is a separate Laravel/Vuexy system at `app.aerosparkle.com` (Govicle) and is
**not present in any repository this agent can access**. Related Masaero LINOS
Hotel/Airlines repos share the ledger, idempotency, and dual-acknowledgement
patterns reused here.

## 1. Existing components that can be reused

| Area | Finding | Reuse strategy |
|---|---|---|
| Production laundry bookings | Laravel app, session + XSRF, Vuexy, Public Sans, `#0184df` | Visual language + customer wording only. Linen lease is a **separate domain**, not another booking type. |
| Payments | Privacy policy: eGHL via webview; cart/batch payment described in the brief | `PaymentGateway` adapter with eGHL hash/callback contract. Server-authoritative amounts. Cart/batch can later merge with laundry charges. |
| Notifications | OneSignal (brief + privacy policy push) | `NotificationService` adapter. Event types are explicit. In-process log when keys are absent. |
| Handover / evidence | LINOS Hotel dual acknowledgement; AeroSparkle rider-continues / customer-confirms later | Same philosophy: collection/delivery evidence is operational; customer confirm/dispute is async and never blocks the rider. |
| Inventory integrity | LINOS Hotel append-only `linen_transactions` + `stock_balances` | Same engine: immutable ledger, reversing adjustments, no silent create/destroy. |
| Auth | Production uses Laravel sessions; LINOS uses capability maps | Capability map (`customer`, `rider`, `laundry`, `admin`, `finance`) rather than a parallel auth product. |
| IDs | Production conventions unknown | Human codes `LLC-`, `LEX-`, `LB-`, `LD-`, `LCH-` plus opaque UUIDs. |
| Feature flags | None in this repo | `LINEN_LEASE_ENABLED` + per-customer `linen_lease_eligible`. |

## 2. Components that need extending

When the Laravel monolith becomes available:

- Add linen-lease eligibility onto existing customer accounts (do not fork users).
- Add linen charges as a payable line type on the existing payment cart.
- Register OneSignal event types alongside laundry events.
- SparkleGo: add assigned linen-exchange jobs next to laundry jobs.
- Do **not** overload `bookings` / booking stages with lease custody.

This repo ships a complete native service plus stable integration ports so those
joins stay backwards-compatible.

## 3. New components / tables

Dedicated linen-lease schema (not mixed into laundry bookings):

- Products + admin-configurable categories
- Inventory locations, balances, immutable transactions, optional bags/batches
- Serialized-asset table (empty, for later QR-per-towel)
- Contracts, line items, price history
- Exchange schedules, jobs, job lines, bags
- Customer custody balances (projection; source of truth is the ledger)
- Discrepancies, damage reports, service requests
- Billing periods, charges, deposits
- Payment batches, payments, callbacks, receipts
- Handover confirmations, notifications, audit, idempotency keys

## 4. Database migration plan

1. `0001_linen_lease.sql` creates the full schema with FKs, unique keys, and
   check constraints. Safe on empty webbooking DB.
2. No production laundry tables are altered.
3. Rollback: `DROP` the linen_* / payment_* objects created by 0001, or restore
   the pre-deploy snapshot. Feature flag off hides the UI immediately.

## 5. Backend API changes

Namespaced `/api/linen/*` plus `/api/auth/*` and `/api/payments/*`.
Customer, operator, and admin routes share one service; authorization is
capability-checked on every write. Idempotency via `Idempotency-Key`.

## 6. Customer application changes

New **Linen Lease** area (hidden unless flag + eligibility): overview, my linen,
upcoming/history, billing, confirm/dispute, request service. Customer copy never
exposes warehouse buckets.

## 7. Admin application changes

Linen Lease admin: KPIs, products, contracts, inventory ledger, exchange board,
discrepancies, billing, reports.

## 8. SparkleGo / operator changes

Operator exchange workflow in this web app (scan bag, collect, deliver, photos).
Customer confirmation is requested but does not block departure. When SparkleGo
source is available, these endpoints are the integration surface.

## 9. Payment / billing implementation

- Charges generated server-side (recurring, extras, replacement, damage, fees).
- Recurring runs keyed by `(contract_id, period_start, period_end, type)`.
- Customer pays a server-built batch. eGHL amount is never taken from the client.
- Callbacks are hash-checked and idempotent on `PaymentID`.
- Deposits are held separately from lease revenue.

## 10. Testing and migration risks

**Tests:** inventory movements + concurrent reserve, contract lifecycle,
exchanges (partial / delivery-only / collection-only / retry), billing
idempotency, eGHL duplicate callback, cross-customer isolation.

**Risks:** production Laravel code was not available — do not deploy this as a
hot-patch into `app.aerosparkle.com` without an explicit integration PR.
Existing laundry/payment flows are untouched because they do not live in this
repository. Float money is avoided (integer sen). Negative stock is rejected
inside a lock.
