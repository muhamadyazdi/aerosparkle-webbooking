import test from "node:test";
import assert from "node:assert/strict";
import { setup, activateDemoContract, productId, runInitialDelivery } from "./helpers.mjs";

test("scheduled exchange records collection and delivery independently", () => {
  const ctx = setup();
  const { contract, initial_delivery } = activateDemoContract(ctx);
  runInitialDelivery(ctx, initial_delivery.job.id);
  const created = ctx.service.createAdHocExchange(ctx.admin, {
    contract_id: contract.id,
    type: "scheduled",
    scheduled_date: "2026-09-03",
    scheduled_time: "10:00",
    items: [{ product_id: productId(ctx), expected_collect: 450, expected_deliver: 450 }]
  });
  const jobId = created.job.id;
  ctx.service.allocateExchange(ctx.admin, jobId);
  ctx.service.startExchange(ctx.rider, jobId, {});
  ctx.service.recordCollection(ctx.rider, jobId, {
    items: [{ product_id: productId(ctx), quantity: 438 }]
  });
  ctx.service.recordDelivery(ctx.rider, jobId, {
    items: [{ product_id: productId(ctx), quantity: 450 }]
  });
  const decorated = ctx.service.getExchange(ctx.admin, jobId).job;
  const line = decorated.items.find((i) => i.product_id === productId(ctx));
  assert.equal(line.actual_collect, 438);
  assert.equal(line.actual_deliver, 450);
  assert.equal(line.collect_variance, -12);
  const discrepancy = ctx.store.find("linen_discrepancies", (d) => d.job_id === jobId && d.difference === -12);
  assert.ok(discrepancy);
  assert.equal(discrepancy.status, "open");
});

test("partial collection, delivery-only, collection-only and emergency top-up", () => {
  const ctx = setup();
  const { contract, initial_delivery } = activateDemoContract(ctx);
  runInitialDelivery(ctx, initial_delivery.job.id);
  const deliveryOnly = ctx.service.createAdHocExchange(ctx.admin, {
    contract_id: contract.id,
    type: "delivery_only",
    scheduled_date: "2026-09-04",
    scheduled_time: "10:00",
    items: [{ product_id: productId(ctx), expected_collect: 0, expected_deliver: 20 }]
  });
  ctx.service.allocateExchange(ctx.admin, deliveryOnly.job.id);
  ctx.service.startExchange(ctx.rider, deliveryOnly.job.id, {});
  ctx.service.recordDelivery(ctx.rider, deliveryOnly.job.id, {
    items: [{ product_id: productId(ctx), quantity: 20 }]
  });
  assert.equal(ctx.service.inventory.customerBalance(ctx.ids.location_id, productId(ctx)), 520);

  const collectionOnly = ctx.service.createAdHocExchange(ctx.admin, {
    contract_id: contract.id,
    type: "collection_only",
    scheduled_date: "2026-09-05",
    scheduled_time: "10:00",
    items: [{ product_id: productId(ctx), expected_collect: 20, expected_deliver: 0 }]
  });
  ctx.service.recordCollection(ctx.rider, collectionOnly.job.id, {
    items: [{ product_id: productId(ctx), quantity: 15 }]
  });
  assert.equal(ctx.service.inventory.customerBalance(ctx.ids.location_id, productId(ctx)), 505);

  const emergency = ctx.service.createAdHocExchange(ctx.hotel, {
    contract_id: contract.id,
    type: "emergency",
    scheduled_date: "2026-09-06",
    scheduled_time: "14:00",
    items: [{ product_id: productId(ctx), expected_collect: 0, expected_deliver: 40 }]
  });
  assert.equal(emergency.job.type, "emergency");
});

test("duplicate scheduled generation and retry do not double inventory", () => {
  const ctx = setup();
  const { contract, initial_delivery } = activateDemoContract(ctx);
  runInitialDelivery(ctx, initial_delivery.job.id);
  const first = ctx.service.generateScheduledJobs(ctx.admin, { from: "2026-08-17", to: "2026-08-17" }, "gen-1");
  const second = ctx.service.generateScheduledJobs(ctx.admin, { from: "2026-08-17", to: "2026-08-17" }, "gen-1");
  assert.deepEqual(second, first);
  const again = ctx.service.generateScheduledJobs(ctx.admin, { from: "2026-08-17", to: "2026-08-17" }, "gen-2");
  const createdCodes = new Set([
    ...first.created.map((j) => j.code),
    ...again.created.map((j) => j.code)
  ]);
  assert.ok(again.skipped.some((s) => s.reason === "duplicate") || createdCodes.size === first.created.length);

  const job = ctx.service.createAdHocExchange(ctx.admin, {
    contract_id: contract.id,
    type: "top_up",
    scheduled_date: "2026-09-08",
    scheduled_time: "10:00",
    items: [{ product_id: productId(ctx), expected_collect: 0, expected_deliver: 10 }]
  }).job;
  ctx.service.allocateExchange(ctx.admin, job.id);
  ctx.service.startExchange(ctx.rider, job.id, {});
  const before = ctx.service.inventory.customerBalance(ctx.ids.location_id, productId(ctx));
  ctx.service.recordDelivery(ctx.rider, job.id, { items: [{ product_id: productId(ctx), quantity: 10 }] }, "deliver-once");
  ctx.service.recordDelivery(ctx.rider, job.id, { items: [{ product_id: productId(ctx), quantity: 10 }] }, "deliver-once");
  ctx.service.recordDelivery(ctx.rider, job.id, { items: [{ product_id: productId(ctx), quantity: 10 }] }, "deliver-retry-offline");
  assert.equal(ctx.service.inventory.customerBalance(ctx.ids.location_id, productId(ctx)), before + 10);
});

test("customer confirmation is async and does not block the rider", () => {
  const ctx = setup();
  const { initial_delivery } = activateDemoContract(ctx);
  const handover = runInitialDelivery(ctx, initial_delivery.job.id);
  const job = ctx.service.getExchange(ctx.rider, initial_delivery.job.id).job;
  assert.equal(job.status, "completed");
  assert.equal(handover.confirmation.status, "pending");
  const again = ctx.service.respondHandover(ctx.hotel, handover.confirmation.id, { action: "confirm" }, "h1");
  const replay = ctx.service.respondHandover(ctx.hotel, handover.confirmation.id, { action: "confirm" }, "h1");
  const dup = ctx.service.respondHandover(ctx.hotel, handover.confirmation.id, { action: "dispute" }, "h2");
  assert.equal(again.confirmation.status, "confirmed");
  assert.deepEqual(replay, again);
  assert.equal(dup.duplicate, true);
  assert.equal(dup.confirmation.status, "confirmed");
});

test("allocation shortage is visible and not marked fully prepared", () => {
  const ctx = setup();
  const { contract } = activateDemoContract(ctx);
  const job = ctx.service.createAdHocExchange(ctx.admin, {
    contract_id: contract.id,
    type: "emergency",
    scheduled_date: "2026-09-09",
    scheduled_time: "10:00",
    items: [{ product_id: productId(ctx), expected_collect: 0, expected_deliver: 50000 }]
  }).job;
  const alloc = ctx.service.allocateExchange(ctx.admin, job.id);
  assert.equal(alloc.allocation_status, "partially_allocated");
  assert.notEqual(alloc.job.stage, "ready_for_dispatch");
  assert.ok(alloc.results[0].shortage > 0);
});
