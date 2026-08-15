import { newId, nowIso } from "./model.mjs";

function clone(value) {
  return structuredClone(value);
}

function balanceKey(row) {
  return [
    row.product_id,
    row.bucket,
    row.location_id || "",
    row.customer_location_id || "",
    row.vehicle_job_id || ""
  ].join("|");
}

const TABLES = [
  "settings",
  "users",
  "customers",
  "customer_locations",
  "linen_product_categories",
  "linen_products",
  "linen_inventory_locations",
  "linen_inventory_balances",
  "linen_inventory_transactions",
  "linen_batches",
  "linen_bags",
  "linen_bag_contents",
  "linen_serialized_assets",
  "linen_lease_contracts",
  "linen_lease_contract_items",
  "linen_lease_price_history",
  "linen_exchange_schedules",
  "linen_exchange_jobs",
  "linen_exchange_items",
  "linen_exchange_bags",
  "linen_customer_balances",
  "linen_discrepancies",
  "linen_damage_reports",
  "linen_service_requests",
  "linen_billing_periods",
  "linen_charges",
  "linen_deposits",
  "payment_batches",
  "payment_batch_items",
  "payments",
  "payment_callbacks",
  "receipts",
  "credits",
  "handover_confirmations",
  "notifications",
  "attachments",
  "audit_events",
  "idempotency_keys",
  "blackout_dates",
  "sequences",
  "feature_flags"
];

export function createMemoryStore() {
  const db = Object.fromEntries(TABLES.map((name) => [name, []]));
  const stockIndex = new Map();
  const locks = new Map();

  function table(name) {
    if (!db[name]) throw new Error(`Unknown table ${name}`);
    return db[name];
  }

  function rebuildStockIndex() {
    stockIndex.clear();
    for (const row of db.linen_inventory_balances) stockIndex.set(balanceKey(row), row);
  }

  function ensureStockIndex() {
    if (stockIndex.size !== db.linen_inventory_balances.length) rebuildStockIndex();
  }

  return {
    raw: db,

    list(name, predicate = () => true) {
      return clone(table(name).filter(predicate));
    },

    find(name, predicate) {
      const row = table(name).find(predicate);
      return row ? clone(row) : null;
    },

    insert(name, row) {
      const record = { ...row };
      if (!record.id) record.id = newId(name.slice(0, 3));
      if (!record.created_at) record.created_at = nowIso();
      table(name).push(record);
      if (name === "linen_inventory_balances") {
        ensureStockIndex();
        stockIndex.set(balanceKey(record), record);
      }
      return clone(record);
    },

    update(name, id, patch) {
      const rows = table(name);
      const index = rows.findIndex((row) => row.id === id);
      if (index < 0) return null;
      rows[index] = {
        ...rows[index],
        ...patch,
        id,
        updated_at: nowIso()
      };
      return clone(rows[index]);
    },

    remove(name, predicate) {
      const rows = table(name);
      for (let i = rows.length - 1; i >= 0; i -= 1) {
        if (predicate(rows[i])) rows.splice(i, 1);
      }
      if (name === "linen_inventory_balances") rebuildStockIndex();
    },

    nextSequence(name) {
      let row = table("sequences").find((s) => s.name === name);
      if (!row) {
        row = { id: newId("seq"), name, value: 0, created_at: nowIso() };
        table("sequences").push(row);
      }
      row.value += 1;
      row.updated_at = nowIso();
      return row.value;
    },

    withLock(key, fn) {
      if (locks.get(key)) {
        throw new Error(`Lock contention on ${key}`);
      }
      locks.set(key, true);
      try {
        return fn();
      } finally {
        locks.delete(key);
      }
    },

    adjustStock(target, delta) {
      const rows = table("linen_inventory_balances");
      ensureStockIndex();
      const normalized = {
        product_id: target.product_id,
        bucket: target.bucket,
        location_id: target.location_id || null,
        customer_location_id: target.customer_location_id || null,
        vehicle_job_id: target.vehicle_job_id || null
      };
      const key = balanceKey(normalized);
      let row = stockIndex.get(key);
      if (!row) {
        row = {
          id: newId("bal"),
          ...normalized,
          quantity: 0,
          created_at: nowIso(),
          updated_at: nowIso()
        };
        rows.push(row);
        stockIndex.set(key, row);
      }
      const next = Number(row.quantity || 0) + Number(delta || 0);
      if (next < 0) {
        const err = new Error("Insufficient inventory for this movement.");
        err.code = "ERR-INV-NEG";
        throw err;
      }
      row.quantity = next;
      row.updated_at = nowIso();
      return clone(row);
    },

    getStock(target) {
      ensureStockIndex();
      const row = stockIndex.get(
        balanceKey({
          product_id: target.product_id,
          bucket: target.bucket,
          location_id: target.location_id || null,
          customer_location_id: target.customer_location_id || null,
          vehicle_job_id: target.vehicle_job_id || null
        })
      );
      return row ? clone(row) : { ...target, quantity: 0 };
    },

    snapshot() {
      return clone(db);
    }
  };
}
