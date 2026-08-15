import { AeroError } from "./errors.mjs";
import {
  INVENTORY_BUCKETS,
  LAUNDRY_STAGE_ORDER,
  MOVEMENT_REASONS,
  TX_STATUSES,
  newId,
  nowIso
} from "./model.mjs";

function qty(value, field = "quantity") {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) {
    throw new AeroError(400, "ERR-INV-QTY", `${field} must be a positive integer.`);
  }
  return n;
}

function bucketOrThrow(bucket) {
  if (!INVENTORY_BUCKETS.includes(bucket)) {
    throw new AeroError(400, "ERR-INV-BUCKET", `Unknown inventory bucket: ${bucket}`);
  }
  return bucket;
}

export function holderFor(bucket, refs = {}) {
  if (bucket === "at_customer") {
    return { location_id: null, customer_location_id: refs.customer_location_id, vehicle_job_id: null };
  }
  if (bucket === "in_transit_to_customer" || bucket === "in_transit_from_customer") {
    return { location_id: null, customer_location_id: null, vehicle_job_id: refs.vehicle_job_id };
  }
  if (["at_laundry", "washing", "drying", "finishing", "qc"].includes(bucket)) {
    return { location_id: refs.laundry_location_id || refs.location_id, customer_location_id: null, vehicle_job_id: null };
  }
  return { location_id: refs.location_id, customer_location_id: null, vehicle_job_id: null };
}

export class InventoryEngine {
  constructor(store) {
    this.store = store;
  }

  ownedQuantity(productId) {
    const rows = this.store.list("linen_inventory_balances", (b) => b.product_id === productId);
    return rows.reduce((sum, row) => sum + Number(row.quantity || 0), 0);
  }

  availableClean(productId, locationId) {
    const row = this.store.getStock({
      product_id: productId,
      bucket: "warehouse_clean",
      location_id: locationId
    });
    return Number(row.quantity || 0);
  }

  move({
    productId,
    quantity,
    fromBucket = null,
    toBucket,
    fromRefs = {},
    toRefs = {},
    reason,
    actorId = null,
    sourceType = null,
    sourceId = null,
    notes = "",
    bagId = null,
    batchId = null,
    evidenceIds = [],
    idempotencyKey = ""
  }) {
    const amount = qty(quantity);
    const to = bucketOrThrow(toBucket);
    if (fromBucket) bucketOrThrow(fromBucket);
    if (!MOVEMENT_REASONS.includes(reason) && reason !== "receive_purchase") {
      throw new AeroError(400, "ERR-INV-REASON", "An auditable inventory reason is required.");
    }

    const lockKey = `inv:${productId}`;
    return this.store.withLock(lockKey, () => {
      if (idempotencyKey) {
        const existing = this.store.find(
          "linen_inventory_transactions",
          (tx) => tx.idempotency_key === idempotencyKey && tx.status === "posted"
        );
        if (existing) return { ok: true, duplicate: true, transaction: existing };
      }

      const beforeOwned = this.ownedQuantity(productId);
      const fromHolder = fromBucket ? holderFor(fromBucket, fromRefs) : null;
      const toHolder = holderFor(to, toRefs);

      if (fromBucket) {
        try {
          this.store.adjustStock({ product_id: productId, bucket: fromBucket, ...fromHolder }, -amount);
        } catch (error) {
          if (error.code === "ERR-INV-NEG") {
            throw new AeroError(409, "ERR-INV-INSUFFICIENT", "Insufficient inventory for this movement.", {
              product_id: productId,
              bucket: fromBucket,
              requested: amount
            });
          }
          throw error;
        }
      }

      this.store.adjustStock({ product_id: productId, bucket: to, ...toHolder }, amount);

      const afterOwned = this.ownedQuantity(productId);
      if (fromBucket && afterOwned !== beforeOwned) {
        throw new AeroError(500, "ERR-INV-RECONCILE", "Inventory movement would create or destroy stock.", {
          beforeOwned,
          afterOwned
        });
      }
      if (!fromBucket && afterOwned !== beforeOwned + amount) {
        throw new AeroError(500, "ERR-INV-RECONCILE", "Receive movement did not increase owned stock correctly.");
      }

      const transaction = this.store.insert("linen_inventory_transactions", {
        id: newId("itx"),
        product_id: productId,
        quantity: amount,
        from_bucket: fromBucket,
        to_bucket: to,
        from_location_id: fromHolder?.location_id || null,
        to_location_id: toHolder.location_id || null,
        from_customer_location_id: fromHolder?.customer_location_id || null,
        to_customer_location_id: toHolder.customer_location_id || null,
        from_vehicle_job_id: fromHolder?.vehicle_job_id || null,
        to_vehicle_job_id: toHolder.vehicle_job_id || null,
        reason,
        notes,
        bag_id: bagId,
        batch_id: batchId,
        evidence_ids: evidenceIds,
        source_type: sourceType,
        source_id: sourceId,
        actor_id: actorId,
        status: TX_STATUSES[0],
        idempotency_key: idempotencyKey || null,
        created_at: nowIso()
      });

      this.syncCustomerProjection(productId, fromHolder?.customer_location_id || toHolder.customer_location_id);
      return { ok: true, duplicate: false, transaction, owned: afterOwned };
    });
  }

  receiveStock(input) {
    return this.move({
      ...input,
      fromBucket: null,
      toBucket: input.toBucket || "warehouse_clean",
      reason: input.reason || "receive_purchase"
    });
  }

  reserve({ productId, quantity, locationId, jobId, actorId, idempotencyKey }) {
    const available = this.availableClean(productId, locationId);
    const requested = qty(quantity);
    const allocated = Math.min(available, requested);
    const shortage = requested - allocated;
    if (allocated > 0) {
      this.move({
        productId,
        quantity: allocated,
        fromBucket: "warehouse_clean",
        toBucket: "reserved",
        fromRefs: { location_id: locationId },
        toRefs: { location_id: locationId },
        reason: "reserve_for_exchange",
        sourceType: "exchange_job",
        sourceId: jobId,
        actorId,
        idempotencyKey
      });
    }
    return {
      ok: true,
      requested,
      allocated,
      shortage,
      available_before: available,
      status: shortage === 0 ? "fully_allocated" : allocated > 0 ? "partially_allocated" : "not_allocated"
    };
  }

  loadVehicle({ productId, quantity, locationId, jobId, actorId, idempotencyKey }) {
    return this.move({
      productId,
      quantity,
      fromBucket: "reserved",
      toBucket: "in_transit_to_customer",
      fromRefs: { location_id: locationId },
      toRefs: { vehicle_job_id: jobId },
      reason: "load_vehicle",
      sourceType: "exchange_job",
      sourceId: jobId,
      actorId,
      idempotencyKey
    });
  }

  deliverToCustomer({ productId, quantity, jobId, customerLocationId, actorId, bagId, idempotencyKey }) {
    return this.move({
      productId,
      quantity,
      fromBucket: "in_transit_to_customer",
      toBucket: "at_customer",
      fromRefs: { vehicle_job_id: jobId },
      toRefs: { customer_location_id: customerLocationId },
      reason: "deliver_to_customer",
      sourceType: "exchange_job",
      sourceId: jobId,
      actorId,
      bagId,
      idempotencyKey
    });
  }

  collectFromCustomer({ productId, quantity, jobId, customerLocationId, actorId, bagId, idempotencyKey }) {
    return this.move({
      productId,
      quantity,
      fromBucket: "at_customer",
      toBucket: "in_transit_from_customer",
      fromRefs: { customer_location_id: customerLocationId },
      toRefs: { vehicle_job_id: jobId },
      reason: "collect_from_customer",
      sourceType: "exchange_job",
      sourceId: jobId,
      actorId,
      bagId,
      idempotencyKey
    });
  }

  returnDirtyToFacility({ productId, quantity, jobId, laundryLocationId, actorId, idempotencyKey }) {
    return this.move({
      productId,
      quantity,
      fromBucket: "in_transit_from_customer",
      toBucket: "at_laundry",
      fromRefs: { vehicle_job_id: jobId },
      toRefs: { location_id: laundryLocationId },
      reason: "laundry_intake",
      sourceType: "exchange_job",
      sourceId: jobId,
      actorId,
      idempotencyKey
    });
  }

  processLaundry({ productId, quantity, fromStage, locationId, actorId, idempotencyKey }) {
    const from = fromStage || "at_laundry";
    const index = LAUNDRY_STAGE_ORDER.indexOf(from);
    if (index < 0 || index >= LAUNDRY_STAGE_ORDER.length - 1) {
      throw new AeroError(400, "ERR-LAUNDRY-STAGE", "Laundry stage cannot advance from here.");
    }
    const to = LAUNDRY_STAGE_ORDER[index + 1];
    return this.move({
      productId,
      quantity,
      fromBucket: from,
      toBucket: to,
      fromRefs: { location_id: locationId },
      toRefs: { location_id: locationId },
      reason: to === "warehouse_clean" ? "restore_clean" : "laundry_process",
      sourceType: "laundry",
      sourceId: locationId,
      actorId,
      idempotencyKey
    });
  }

  markDamaged({ productId, quantity, fromBucket, refs, actorId, sourceType, sourceId, notes, idempotencyKey }) {
    return this.move({
      productId,
      quantity,
      fromBucket,
      toBucket: "damaged",
      fromRefs: refs,
      toRefs: refs,
      reason: "mark_damaged",
      actorId,
      sourceType,
      sourceId,
      notes,
      idempotencyKey
    });
  }

  markMissing({ productId, quantity, fromBucket, refs, actorId, sourceType, sourceId, notes, idempotencyKey }) {
    return this.move({
      productId,
      quantity,
      fromBucket,
      toBucket: "missing",
      fromRefs: refs,
      toRefs: refs,
      reason: "mark_missing",
      actorId,
      sourceType,
      sourceId,
      notes,
      idempotencyKey
    });
  }

  retire({ productId, quantity, fromBucket = "damaged", refs, actorId, notes, idempotencyKey }) {
    return this.move({
      productId,
      quantity,
      fromBucket,
      toBucket: "retired",
      fromRefs: refs,
      toRefs: refs,
      reason: "retire",
      actorId,
      sourceType: "retirement",
      notes,
      idempotencyKey
    });
  }

  reverse(transactionId, actorId, notes = "") {
    const original = this.store.find("linen_inventory_transactions", (tx) => tx.id === transactionId);
    if (!original) throw new AeroError(404, "ERR-INV-TX-404", "Inventory transaction not found.");
    if (original.status === "reversed") {
      throw new AeroError(409, "ERR-INV-TX-REVERSED", "Transaction is already reversed.");
    }
    const result = this.move({
      productId: original.product_id,
      quantity: original.quantity,
      fromBucket: original.to_bucket,
      toBucket: original.from_bucket,
      fromRefs: {
        location_id: original.to_location_id,
        customer_location_id: original.to_customer_location_id,
        vehicle_job_id: original.to_vehicle_job_id
      },
      toRefs: {
        location_id: original.from_location_id,
        customer_location_id: original.from_customer_location_id,
        vehicle_job_id: original.from_vehicle_job_id
      },
      reason: "reverse_adjustment",
      actorId,
      sourceType: "reversal",
      sourceId: original.id,
      notes: notes || `Reversal of ${original.id}`
    });
    this.store.update("linen_inventory_transactions", original.id, { status: "reversed", reversed_by: result.transaction.id });
    return result;
  }

  adjust({ productId, quantity, fromBucket, toBucket, refs, actorId, notes, evidenceIds, idempotencyKey }) {
    if (!notes) throw new AeroError(400, "ERR-INV-REASON", "Admin adjustments require a reason.");
    return this.move({
      productId,
      quantity,
      fromBucket,
      toBucket,
      fromRefs: refs,
      toRefs: refs,
      reason: "admin_adjustment",
      actorId,
      notes,
      evidenceIds,
      idempotencyKey
    });
  }

  snapshotByProduct(productId) {
    const rows = this.store.list("linen_inventory_balances", (b) => b.product_id === productId && b.quantity > 0);
    const byBucket = Object.fromEntries(INVENTORY_BUCKETS.map((b) => [b, 0]));
    for (const row of rows) byBucket[row.bucket] = (byBucket[row.bucket] || 0) + Number(row.quantity || 0);
    return { product_id: productId, owned: this.ownedQuantity(productId), buckets: byBucket, rows };
  }

  globalSnapshot() {
    const products = this.store.list("linen_products", () => true);
    const totals = Object.fromEntries(INVENTORY_BUCKETS.map((b) => [b, 0]));
    let owned = 0;
    for (const product of products) {
      const snap = this.snapshotByProduct(product.id);
      owned += snap.owned;
      for (const [bucket, value] of Object.entries(snap.buckets)) totals[bucket] += value;
    }
    const atCustomer = totals.at_customer;
    const inTransit = totals.in_transit_to_customer + totals.in_transit_from_customer;
    const utilization = owned > 0 ? Math.round((atCustomer / owned) * 1000) / 10 : 0;
    return { owned, ...totals, in_transit: inTransit, utilization_pct: utilization };
  }

  customerBalance(customerLocationId, productId) {
    const at = this.store.getStock({
      product_id: productId,
      bucket: "at_customer",
      customer_location_id: customerLocationId
    });
    return Number(at.quantity || 0);
  }

  syncCustomerProjection(productId, customerLocationId) {
    if (!customerLocationId) return null;
    const location = this.store.find("customer_locations", (l) => l.id === customerLocationId);
    if (!location) return null;
    const items = this.store.list(
      "linen_lease_contract_items",
      (i) => i.product_id === productId && i.is_active
    );
    const contracts = this.store.list(
      "linen_lease_contracts",
      (c) => c.customer_location_id === customerLocationId && ["active", "scheduled", "paused", "cancelling"].includes(c.status)
    );
    const contractIds = new Set(contracts.map((c) => c.id));
    const contracted = items
      .filter((i) => contractIds.has(i.contract_id))
      .reduce((sum, i) => sum + Number(i.contracted_qty || 0), 0);
    const atCustomer = this.customerBalance(customerLocationId, productId);
    const delivering = this.store
      .list(
        "linen_inventory_balances",
        (b) =>
          b.product_id === productId &&
          b.bucket === "in_transit_to_customer" &&
          b.quantity > 0
      )
      .reduce((sum, b) => {
        const job = this.store.find("linen_exchange_jobs", (j) => j.id === b.vehicle_job_id);
        return job?.customer_location_id === customerLocationId ? sum + b.quantity : sum;
      }, 0);
    const collecting = this.store
      .list(
        "linen_inventory_balances",
        (b) =>
          b.product_id === productId &&
          b.bucket === "in_transit_from_customer" &&
          b.quantity > 0
      )
      .reduce((sum, b) => {
        const job = this.store.find("linen_exchange_jobs", (j) => j.id === b.vehicle_job_id);
        return job?.customer_location_id === customerLocationId ? sum + b.quantity : sum;
      }, 0);
    const missing = this.store
      .list(
        "linen_discrepancies",
        (d) =>
          d.customer_location_id === customerLocationId &&
          d.product_id === productId &&
          !["resolved", "waived", "found", "charged"].includes(d.status)
      )
      .reduce((sum, d) => sum + Math.max(0, -Number(d.difference || 0)), 0);
    const damaged = this.store
      .list(
        "linen_damage_reports",
        (d) => d.customer_location_id === customerLocationId && d.product_id === productId && d.status !== "resolved"
      )
      .reduce((sum, d) => sum + Number(d.quantity || 0), 0);

    const existing = this.store.find(
      "linen_customer_balances",
      (b) => b.customer_location_id === customerLocationId && b.product_id === productId
    );
    const projection = {
      customer_id: location.customer_id,
      customer_location_id: customerLocationId,
      product_id: productId,
      contracted_qty: contracted,
      at_customer: atCustomer,
      in_transit_to_customer: delivering,
      awaiting_collection: Math.max(0, atCustomer),
      collected_dirty: collecting,
      missing,
      damaged,
      variance: atCustomer - contracted
    };
    if (existing) return this.store.update("linen_customer_balances", existing.id, projection);
    return this.store.insert("linen_customer_balances", { id: newId("cbal"), ...projection });
  }
}
