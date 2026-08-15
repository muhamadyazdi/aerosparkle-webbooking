import test from "node:test";
import assert from "node:assert/strict";
import { setup, productId } from "./helpers.mjs";

test("receive stock increases owned warehouse clean", () => {
  const ctx = setup();
  const before = ctx.service.inventory.ownedQuantity(productId(ctx));
  const result = ctx.service.receiveInventory(ctx.admin, {
    product_id: productId(ctx),
    quantity: 25,
    notes: "New purchase"
  });
  assert.equal(result.ok, true);
  assert.equal(ctx.service.inventory.ownedQuantity(productId(ctx)), before + 25);
  assert.equal(result.transaction.reason, "receive_purchase");
});

test("reserve stock cannot over-allocate concurrently", () => {
  const ctx = setup();
  const sku = "NP-WHT-STD";
  const id = productId(ctx, sku);
  const locationId = ctx.ids.warehouse_id;
  const available = ctx.service.inventory.availableClean(id, locationId);
  ctx.store.adjustStock({ product_id: id, bucket: "warehouse_clean", location_id: locationId }, -(available - 100));
  const a = ctx.service.inventory.reserve({ productId: id, quantity: 80, locationId, jobId: "job-a", actorId: "admin" });
  const b = ctx.service.inventory.reserve({ productId: id, quantity: 50, locationId, jobId: "job-b", actorId: "admin" });
  assert.equal(a.allocated, 80);
  assert.equal(b.allocated, 20);
  assert.equal(b.shortage, 30);
  assert.equal(a.allocated + b.allocated, 100);
  assert.equal(ctx.service.inventory.availableClean(id, locationId), 0);
});

test("deliver and collect move custody without creating stock", () => {
  const ctx = setup();
  const id = productId(ctx);
  const owned = ctx.service.inventory.ownedQuantity(id);
  ctx.service.inventory.reserve({
    productId: id,
    quantity: 10,
    locationId: ctx.ids.warehouse_id,
    jobId: "job-1",
    actorId: "admin"
  });
  ctx.service.inventory.loadVehicle({
    productId: id,
    quantity: 10,
    locationId: ctx.ids.warehouse_id,
    jobId: "job-1",
    actorId: "rider"
  });
  ctx.service.inventory.deliverToCustomer({
    productId: id,
    quantity: 10,
    jobId: "job-1",
    customerLocationId: ctx.ids.location_id,
    actorId: "rider"
  });
  assert.equal(ctx.service.inventory.customerBalance(ctx.ids.location_id, id), 10);
  ctx.service.inventory.collectFromCustomer({
    productId: id,
    quantity: 8,
    jobId: "job-1",
    customerLocationId: ctx.ids.location_id,
    actorId: "rider"
  });
  assert.equal(ctx.service.inventory.customerBalance(ctx.ids.location_id, id), 2);
  assert.equal(ctx.service.inventory.ownedQuantity(id), owned);
});

test("clean / damage / lose / retire stay auditable", () => {
  const ctx = setup();
  const id = productId(ctx, "FT-WHT-S-STD");
  const owned = ctx.service.inventory.ownedQuantity(id);
  ctx.service.inventory.markDamaged({
    productId: id,
    quantity: 3,
    fromBucket: "warehouse_clean",
    refs: { location_id: ctx.ids.warehouse_id },
    actorId: "admin",
    sourceType: "qc",
    notes: "stained"
  });
  ctx.service.inventory.markMissing({
    productId: id,
    quantity: 2,
    fromBucket: "warehouse_clean",
    refs: { location_id: ctx.ids.warehouse_id },
    actorId: "admin",
    sourceType: "count",
    notes: "cycle count"
  });
  ctx.service.inventory.retire({
    productId: id,
    quantity: 3,
    fromBucket: "damaged",
    refs: { location_id: ctx.ids.warehouse_id },
    actorId: "admin",
    notes: "end of life"
  });
  const snap = ctx.service.inventory.snapshotByProduct(id);
  assert.equal(snap.buckets.retired, 3);
  assert.equal(snap.buckets.missing, 2);
  assert.equal(snap.owned, owned);
});

test("reverse adjustment restores balances and does not rewrite the original", () => {
  const ctx = setup();
  const id = productId(ctx);
  const move = ctx.service.inventory.adjust({
    productId: id,
    quantity: 5,
    fromBucket: "warehouse_clean",
    toBucket: "quarantined",
    refs: { location_id: ctx.ids.warehouse_id },
    actorId: "admin",
    notes: "possible contamination"
  });
  const originalId = move.transaction.id;
  ctx.service.inventory.reverse(originalId, "admin", "false alarm");
  const original = ctx.store.find("linen_inventory_transactions", (tx) => tx.id === originalId);
  assert.equal(original.status, "reversed");
  const reversal = ctx.store.find("linen_inventory_transactions", (tx) => tx.source_id === originalId);
  assert.equal(reversal.reason, "reverse_adjustment");
  assert.equal(ctx.service.inventory.snapshotByProduct(id).buckets.quarantined, 0);
});

test("laundry processing returns dirty stock to warehouse clean", () => {
  const ctx = setup();
  const id = productId(ctx, "HT-WHT-M-STD");
  ctx.service.inventory.move({
    productId: id,
    quantity: 12,
    fromBucket: "warehouse_clean",
    toBucket: "at_laundry",
    fromRefs: { location_id: ctx.ids.warehouse_id },
    toRefs: { location_id: ctx.ids.laundry_id },
    reason: "laundry_intake",
    actorId: "laundry"
  });
  for (const from of ["at_laundry", "washing", "drying", "finishing", "qc"]) {
    ctx.service.processLaundry(ctx.laundry, { product_id: id, quantity: 12, from_stage: from });
  }
  assert.ok(ctx.service.inventory.availableClean(id, ctx.ids.laundry_id) >= 12);
});

test("insufficient stock is rejected instead of going negative", () => {
  const ctx = setup();
  assert.throws(
    () =>
      ctx.service.inventory.move({
        productId: productId(ctx),
        quantity: 999999,
        fromBucket: "warehouse_clean",
        toBucket: "reserved",
        fromRefs: { location_id: ctx.ids.warehouse_id },
        toRefs: { location_id: ctx.ids.warehouse_id },
        reason: "reserve_for_exchange"
      }),
    /Insufficient inventory/
  );
});
