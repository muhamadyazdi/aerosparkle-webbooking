# AeroSparkle Linen Lease API

All JSON. Authenticate with `Authorization: Bearer local:<email>` after `POST /api/auth/local`.
Mutating calls accept `Idempotency-Key`.

Amounts are **integer sen**. The client never supplies the payable total.

## Auth

| Method | Path | Who |
|---|---|---|
| POST | `/api/auth/local` | public |
| GET | `/api/session` | signed-in |
| GET | `/api/health` | public |

## Customer `/api/linen/me*`

| Method | Path | Notes |
|---|---|---|
| GET | `/api/linen/me` | Overview, balances, next exchange, outstanding confirmations |
| GET | `/api/linen/me/billing` | Charges, payments, receipts |
| GET | `/api/linen/exchanges` | Own jobs only |
| GET | `/api/linen/exchanges/:id` | Own job |
| POST | `/api/linen/handover/respond` | `{ confirmation_id, action: confirm\|dispute }` |
| POST | `/api/linen/requests` | Ad-hoc / support request |
| POST | `/api/payments/batches` | Server builds amount from charge ids |
| POST | `/api/payments/mock-pay` | Demo only |

## Admin

| Method | Path |
|---|---|
| GET/POST | `/api/linen/products` |
| POST | `/api/linen/products/:id/archive` |
| GET | `/api/linen/inventory` |
| POST | `/api/linen/inventory/receive` |
| POST | `/api/linen/inventory/adjust` |
| POST | `/api/linen/inventory/reverse` |
| POST | `/api/linen/inventory/retire` |
| GET/POST | `/api/linen/contracts` |
| POST | `/api/linen/contracts/:id/activate\|pause\|resume\|quantity\|cancel\|close` |
| POST | `/api/linen/exchanges/generate` |
| POST | `/api/linen/billing/generate` |
| POST | `/api/linen/charges` |
| POST | `/api/linen/credits` |
| GET | `/api/linen/admin/dashboard` |
| GET | `/api/linen/reports` |
| GET | `/api/linen/search?q=` |
| POST | `/api/linen/discrepancies/:id/resolve` |

## Operator / laundry

| Method | Path |
|---|---|
| POST | `/api/linen/exchanges/:id/allocate\|start\|arrive\|collect\|deliver\|handover\|return\|reconcile` |
| POST | `/api/linen/bags/scan` |
| POST | `/api/linen/laundry/process` |
| POST | `/api/linen/damage` |

## Payments (eGHL)

`POST /api/payments/callback` is unauthenticated and hash-verified.
Duplicate `PaymentID` + `TxnID` + status callbacks return `{ duplicate: true }`.
