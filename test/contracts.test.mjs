import test from "node:test";
import assert from "node:assert/strict";
import { setup, activateDemoContract, productId } from "./helpers.mjs";

test("create and activate a lease contract without granting physical custody", () => {
  const ctx = setup();
  const result = activateDemoContract(ctx);
  assert.equal(result.contract.status, "scheduled");
  assert.equal(result.contract.items.length, 3);
  assert.equal(result.initial_delivery.job.type, "initial_delivery");
  assert.equal(ctx.service.inventory.customerBalance(ctx.ids.location_id, productId(ctx)), 0);
});

test("activate is rejected without line items", () => {
  const ctx = setup();
  const created = ctx.service.createContract(ctx.admin, {
    customer_id: ctx.ids.customer_id,
    customer_location_id: ctx.ids.location_id,
    start_date: "2026-09-01",
    billing_cycle: "monthly",
    service_frequency: "weekly",
    preferred_weekdays: ["Tuesday"],
    preferred_time: "10:00",
    items: []
  });
  assert.throws(() => ctx.service.activateContract(ctx.admin, created.contract.id), /at least one linen product/i);
});

test("increase and reduce contracted quantity create follow-up exchanges", () => {
  const ctx = setup();
  const { contract } = activateDemoContract(ctx);
  const up = ctx.service.changeContractQuantity(ctx.admin, contract.id, {
    product_id: productId(ctx),
    contracted_qty: 600
  });
  assert.equal(up.delta, 100);
  assert.equal(up.exchange.job.type, "contract_increase");
  assert.equal(up.exchange.job.items[0].expected_deliver, 100);
  const down = ctx.service.changeContractQuantity(ctx.admin, contract.id, {
    product_id: productId(ctx),
    contracted_qty: 400
  });
  assert.equal(down.delta, -200);
  assert.equal(down.exchange.job.type, "contract_reduction");
  assert.equal(down.exchange.job.items[0].expected_collect, 200);
});

test("pause and resume update contract status", () => {
  const ctx = setup();
  const { contract } = activateDemoContract(ctx);
  const paused = ctx.service.pauseContract(ctx.admin, contract.id, { from: "2026-09-01" });
  assert.equal(paused.contract.status, "paused");
  const resumed = ctx.service.resumeContract(ctx.admin, contract.id);
  assert.equal(resumed.contract.status, "active");
});

test("cancel schedules final collection and will not close while stock is held", () => {
  const ctx = setup();
  const { contract, initial_delivery } = activateDemoContract(ctx);
  ctx.service.allocateExchange(ctx.admin, initial_delivery.job.id);
  ctx.service.startExchange(ctx.rider, initial_delivery.job.id, {});
  ctx.service.recordDelivery(ctx.rider, initial_delivery.job.id, {
    items: [
      { product_id: productId(ctx), quantity: 500 },
      { product_id: productId(ctx, "HT-WHT-M-STD"), quantity: 300 },
      { product_id: productId(ctx, "BM-WHT-STD"), quantity: 200 }
    ]
  });
  const cancel = ctx.service.beginCancellation(ctx.admin, contract.id, {});
  assert.equal(cancel.contract.status, "cancelling");
  assert.equal(cancel.final_collection.job.type, "final_collection");
  assert.throws(() => ctx.service.completeCancellation(ctx.admin, contract.id, {}), /still at the customer/i);
  const forced = ctx.service.completeCancellation(ctx.admin, contract.id, { force_unaccounted: true });
  assert.equal(forced.contract.status, "terminated");
  assert.ok(forced.unaccounted.length > 0);
});

test("price changes write history and do not rewrite the previous row", () => {
  const ctx = setup();
  const { contract } = activateDemoContract(ctx);
  const item = contract.items[0];
  const before = item.unit_lease_price_sen;
  ctx.service.changeContractPrice(ctx.admin, item.id, { unit_lease_price_sen: before + 50 });
  const history = ctx.store.list("linen_lease_price_history", (h) => h.contract_item_id === item.id);
  assert.ok(history.length >= 2);
  assert.equal(history[0].unit_lease_price_sen, before);
});
