# AGENTS.md — AeroSparkle webbooking / linen lease

## Product

This repository is the AeroSparkle mobile-web booking platform. The first
native domain implemented here is **Linen Lease**: AeroSparkle-owned inventory
leased to customers on recurring exchange plans.

It is **not** another laundry booking type.

## Architecture

```text
public/                     Customer / admin / operator SPA
scripts/portable-server.mjs Local host
src/core/service.mjs        Authority + workflows
src/core/inventory.mjs      Ledger + balances
src/core/memoryStore.mjs    In-memory persistence
src/adapters/eghl.mjs       Payment gateway
src/adapters/onesignal.mjs  Notifications
netlify/database/migrations Ordered SQL
```

Rule: business authority lives in `src/core/service.mjs`. Do not authorize in the UI.

## Working agreements

1. Do not weaken server enforcement for client convenience.
2. Posted inventory and charge rows are immutable; corrections reverse.
3. Do not treat contracted par as physical custody.
4. Do not assume collected qty equals delivered qty.
5. Do not block riders on customer confirmation.
6. Keep linen lease behind the feature flag for unenrolled customers.
7. Do not overload laundry booking tables if/when that schema is joined.
