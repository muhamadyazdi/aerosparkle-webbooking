# Architecture summary

Inspection of the live Laravel portal, LINOS Hotel/Airlines, and this webbooking
repo is in [`EXISTING_ARCHITECTURE.md`](EXISTING_ARCHITECTURE.md).
The technical plan is in [`IMPLEMENTATION_PLAN.md`](IMPLEMENTATION_PLAN.md).

```text
Browser SPA (public/)
  -> /api (portable server or Netlify function)
  -> src/core/service.mjs   authority + workflows
  -> src/core/inventory.mjs append-only ledger
  -> memory store (demo/tests) or Postgres migrations
  -> eGHL + OneSignal adapters
```

**Business authority lives in the service.** Menu visibility is not authorization.

Linen lease is a dedicated domain. It does **not** reuse production
`bookings.status` (`New → … → Cancelled`). Those rows are per-order laundry /
aircond / housekeeping jobs. Exchange jobs have their own custody stages.
Payments join the existing eGHL cart/batch model through adapters.

## Invariants

1. AeroSparkle owns the linen. Every movement writes an immutable ledger row.
2. Contracted quantity ≠ physical customer balance.
3. Collection quantity and delivery quantity are independent.
4. Corrections reverse; they do not rewrite posted rows.
5. Prices and payable totals are server-authoritative.
6. Retried APIs are idempotent (`Idempotency-Key` + natural keys).
7. Customer confirmation never blocks the rider.
8. Discrepancies stay visible until an admin resolves them.
9. Existing laundry booking/payment flows are not modified (they are not in this repo).

## Inventory

Balances are keyed by product + bucket + location/customer/vehicle.
`adjustStock` refuses a negative result under a per-product lock.
Owned quantity is the sum of all buckets and must not change on a transfer.

## Billing

Charges are ledger rows. Recurring generation is unique on
`(contract, period_start, period_end, type)`. Payments go through a batch whose
amount is summed server-side, then an eGHL (or mock) checkout.

## Feature flag

`LINEN_LEASE_ENABLED` + `customers.linen_lease_eligible`.
