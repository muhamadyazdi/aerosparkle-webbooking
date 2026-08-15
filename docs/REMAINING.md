# Known limitations and Phase 2 recommendations

## Known limitations (MVP)

- Production Laravel / mobile / SparkleGo source is not cloneable from GitLab
  without `GITLAB_TOKEN` (`gitlab.com/muhamadyazdi` has no public projects).
  Linen lease therefore ships as a native webbooking service with adapters
  rather than a patch inside `app.aerosparkle.com`. See
  [`EXISTING_ARCHITECTURE.md`](EXISTING_ARCHITECTURE.md).
- eGHL and OneSignal run in mock/in-process mode until merchant and app credentials are configured.
- Individual serialized towel / RFID tracking is schema-ready (`linen_serialized_assets`) but unused.
- Route optimization, AI forecasting, and ERP replacement are out of scope.
- Average lifespan is reported as `null` until retirement history accumulates.
- Operator UI is a web workflow intended to be embedded in SparkleGo later; it is not the native SparkleGo binary.
- Photo evidence is stored as attachments on the service; object-storage offload is not wired.
- Recurring auto-debit (charge a saved card without the customer opening the cart) is not enabled; batches are created and paid through the existing cart/callback model.

## Phase 2 recommendations

0. Clone the Laravel monolith (and SparkleGo / mobile, if separate) from GitLab, then replace inferred join points with real table/column names.
1. Join customer IDs to the Laravel user table once that repo is available; do not fork identity.
2. Add linen charges as a line type on the existing laundry payment cart so one eGHL session can settle mixed baskets.
3. Expose `/api/linen/exchanges` assigned jobs inside SparkleGo next to laundry jobs.
4. Persist the memory-store demo path to Postgres in staging and run the same test suite against `DATABASE_URL`.
5. Add bag-label printing through the existing SparkleGo label path.
6. Wire OneSignal live sends and quiet-hours so event types do not spam.
7. Add deposit capture/refund through the same payment batch (held vs revenue).
8. Build serialized asset issuance (QR per towel) on `linen_serialized_assets` without changing contract/exchange tables.
9. Add holiday/blackout admin UI (table already exists).
10. Performance: index-only scans on job date/status and ledger product/bucket as volume grows.
