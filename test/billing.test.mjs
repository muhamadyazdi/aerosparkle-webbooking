import test from "node:test";
import assert from "node:assert/strict";
import { setup, activateDemoContract, productId } from "./helpers.mjs";

test("recurring charge generation is idempotent", () => {
  const ctx = setup();
  activateDemoContract(ctx);
  const first = ctx.service.generateRecurringCharges(ctx.admin, { period_start: "2026-09-01", period_end: "2026-09-30" }, "bill-sep");
  const second = ctx.service.generateRecurringCharges(ctx.admin, { period_start: "2026-09-01", period_end: "2026-09-30" }, "bill-sep");
  assert.deepEqual(second, first);
  assert.equal(first.created.length, 1);
  const expected = 500 * 180 + 300 * 90 + 200 * 140;
  assert.equal(first.created[0].charge.amount_sen, expected);
});

test("additional service, replacement and credit stay on the ledger", () => {
  const ctx = setup();
  const { contract } = activateDemoContract(ctx);
  const extra = ctx.service.createManualCharge(ctx.admin, {
    contract_id: contract.id,
    type: "emergency_exchange",
    amount_sen: 7500,
    description: "Emergency call-out"
  });
  const lost = ctx.service.createManualCharge(ctx.admin, {
    contract_id: contract.id,
    type: "lost_linen",
    amount_sen: 8 * 2500,
    quantity: 8,
    description: "8 missing bath towels"
  });
  const credit = ctx.service.applyCredit(ctx.admin, {
    customer_id: ctx.ids.customer_id,
    contract_id: contract.id,
    amount_sen: 2000,
    reason: "goodwill"
  });
  assert.equal(extra.charge.type, "emergency_exchange");
  assert.equal(lost.charge.amount_sen, 20000);
  assert.equal(credit.charge.amount_sen, -2000);
});

test("payment is server-authoritative and duplicate callbacks are ignored", () => {
  const ctx = setup();
  const { contract } = activateDemoContract(ctx);
  ctx.service.generateRecurringCharges(ctx.admin, { period_start: "2026-10-01", period_end: "2026-10-31" });
  const charge = ctx.store.find("linen_charges", (c) => c.contract_id === contract.id && c.status === "pending");
  const batch = ctx.service.createPaymentBatch(ctx.hotel, { charge_ids: [charge.id] });
  assert.equal(batch.payment.amount_sen, charge.amount_sen);
  assert.equal(batch.checkout.fields.Amount, (charge.amount_sen / 100).toFixed(2));

  const paid = ctx.service.handlePaymentCallback({
    PaymentID: batch.payment.payment_id,
    TxnID: "TXN-1",
    TxnStatus: "0",
    Amount: batch.checkout.fields.Amount
  });
  const dup = ctx.service.handlePaymentCallback({
    PaymentID: batch.payment.payment_id,
    TxnID: "TXN-1",
    TxnStatus: "0",
    Amount: batch.checkout.fields.Amount
  });
  assert.equal(paid.payment.status, "paid");
  assert.equal(dup.duplicate, true);
  assert.ok(paid.receipt.number.startsWith("RCP-"));
  assert.equal(ctx.store.find("linen_charges", (c) => c.id === charge.id).status, "paid");
});

test("failed payment stays unpaid and can be retried as a new batch", () => {
  const ctx = setup();
  const { contract } = activateDemoContract(ctx);
  ctx.service.createManualCharge(ctx.admin, {
    contract_id: contract.id,
    type: "delivery_service",
    amount_sen: 3000,
    description: "After-hours"
  });
  const charge = ctx.store.find("linen_charges", (c) => c.type === "delivery_service");
  const batch = ctx.service.createPaymentBatch(ctx.hotel, { charge_ids: [charge.id] });
  const failed = ctx.service.handlePaymentCallback({
    PaymentID: batch.payment.payment_id,
    TxnID: "TXN-FAIL",
    TxnStatus: "1",
    Amount: batch.checkout.fields.Amount
  });
  assert.equal(failed.payment.status, "failed");
  assert.equal(ctx.store.find("linen_charges", (c) => c.id === charge.id).status, "pending");
});

test("customer cannot submit a client-calculated total", () => {
  const ctx = setup();
  const { contract } = activateDemoContract(ctx);
  ctx.service.createManualCharge(ctx.admin, {
    contract_id: contract.id,
    type: "additional_units",
    amount_sen: 1000,
    description: "temp"
  });
  const charge = ctx.store.find("linen_charges", (c) => c.type === "additional_units");
  const batch = ctx.service.createPaymentBatch(ctx.hotel, { charge_ids: [charge.id], amount_sen: 1 });
  assert.equal(batch.payment.amount_sen, 1000);
});
