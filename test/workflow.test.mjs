import test from "node:test";
import assert from "node:assert/strict";
import { setup, activateDemoContract, productId, runInitialDelivery } from "./helpers.mjs";

test("full linen lease lifecycle keeps custody and money reconcilable", () => {
  const ctx = setup();
  const { contract, initial_delivery } = activateDemoContract(ctx);
  const towels = productId(ctx);
  const ownedBefore = ctx.service.inventory.ownedQuantity(towels);

  runInitialDelivery(ctx, initial_delivery.job.id);
  assert.equal(ctx.service.inventory.customerBalance(ctx.ids.location_id, towels), 500);
  assert.equal(ctx.service.inventory.ownedQuantity(towels), ownedBefore);

  const generated = ctx.service.createAdHocExchange(ctx.admin, {
    contract_id: contract.id,
    type: "scheduled",
    scheduled_date: "2026-08-17",
    scheduled_time: "10:00",
    items: [{ product_id: towels, expected_collect: 450, expected_deliver: 450 }]
  });
  const exchange = generated.job;
  ctx.service.allocateExchange(ctx.admin, exchange.id);
  ctx.service.startExchange(ctx.rider, exchange.id, {});
  ctx.service.arriveExchange(ctx.rider, exchange.id);
  ctx.service.recordCollection(ctx.rider, exchange.id, {
    items: [{ product_id: towels, quantity: 438 }]
  });
  ctx.service.recordDelivery(ctx.rider, exchange.id, {
    items: [{ product_id: towels, quantity: 450 }]
  });
  ctx.service.requestHandoverConfirmation(ctx.rider, exchange.id, {});
  ctx.service.returnToFacility(ctx.rider, exchange.id);
  ctx.service.reconcileExchange(ctx.admin, exchange.id);

  assert.equal(ctx.service.inventory.customerBalance(ctx.ids.location_id, towels), 512);
  const discrepancy = ctx.store.find("linen_discrepancies", (d) => d.job_id === exchange.id && d.product_id === towels);
  assert.equal(discrepancy.difference, -12);
  assert.equal(discrepancy.status, "open");

  const dirty = ctx.store.getStock({
    product_id: towels,
    bucket: "at_laundry",
    location_id: ctx.ids.laundry_id
  });
  assert.equal(dirty.quantity, 438);
  ctx.service.processLaundry(ctx.laundry, { product_id: towels, quantity: 438, from_stage: "at_laundry" });

  const billing = ctx.service.generateRecurringCharges(ctx.admin, {
    period_start: "2026-09-01",
    period_end: "2026-09-30"
  });
  const charge = billing.created[0].charge;
  const batch = ctx.service.createPaymentBatch(ctx.hotel, { charge_ids: [charge.id] });
  const paid = ctx.service.mockPay(ctx.hotel, batch.payment.id);
  assert.equal(paid.payment.status, "paid");
  assert.ok(paid.receipt.number);

  const overview = ctx.service.customerOverview(ctx.hotel);
  const towelLine = overview.balances.find((b) => b.sku === "BT-WHT-L-PREM");
  assert.equal(towelLine.currently_assigned, 512);
  assert.equal(towelLine.contracted, 500);
  assert.equal(towelLine.variance, 12);

  const dashboard = ctx.service.adminDashboard(ctx.admin);
  assert.ok(dashboard.kpis.linen_units_owned >= ownedBefore);
  assert.ok(dashboard.kpis.unresolved_discrepancies >= 1);
  assert.equal(ctx.service.inventory.ownedQuantity(towels), ownedBefore);
});
