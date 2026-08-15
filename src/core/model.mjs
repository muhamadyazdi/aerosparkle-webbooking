export const DISPLAY_TIMEZONE = "Asia/Kuala_Lumpur";
export const CURRENCY = "MYR";
export const FEATURE_LINEN_LEASE = "linen_lease";

export const ROLES = Object.freeze({
  CUSTOMER: "customer",
  RIDER: "rider",
  LAUNDRY: "laundry",
  ADMIN: "admin",
  FINANCE: "finance"
});

export const ROLE_LABELS = Object.freeze({
  customer: "Customer",
  rider: "Rider",
  laundry: "Laundry staff",
  admin: "Admin",
  finance: "Finance"
});

export const CONTRACT_STATUSES = Object.freeze([
  "draft",
  "pending_approval",
  "scheduled",
  "active",
  "paused",
  "suspended",
  "cancelling",
  "terminated",
  "completed"
]);

export const BILLING_CYCLES = Object.freeze(["weekly", "monthly", "custom"]);
export const SERVICE_FREQUENCIES = Object.freeze([
  "daily",
  "weekdays",
  "weekly",
  "biweekly",
  "monthly",
  "custom"
]);

export const EXCHANGE_TYPES = Object.freeze([
  "scheduled",
  "emergency",
  "top_up",
  "collection_only",
  "delivery_only",
  "contract_increase",
  "contract_reduction",
  "replacement",
  "initial_delivery",
  "final_collection"
]);

export const EXCHANGE_STAGES = Object.freeze([
  "scheduled",
  "preparing",
  "ready_for_dispatch",
  "rider_assigned",
  "out_for_delivery",
  "arrived",
  "dirty_counted",
  "dirty_collected",
  "clean_counted",
  "clean_handed_over",
  "confirmation_requested",
  "returning_to_facility",
  "dirty_received",
  "reconciliation_completed",
  "completed"
]);

export const EXCHANGE_EXCEPTIONS = Object.freeze([
  "partial_exchange",
  "customer_unavailable",
  "stock_unavailable",
  "rescheduled",
  "cancelled",
  "disputed",
  "quantity_discrepancy"
]);

export const ALLOCATION_STATUSES = Object.freeze(["not_allocated", "partially_allocated", "fully_allocated"]);

export const INVENTORY_BUCKETS = Object.freeze([
  "warehouse_clean",
  "reserved",
  "preparing",
  "in_transit_to_customer",
  "at_customer",
  "collected_dirty",
  "in_transit_from_customer",
  "at_laundry",
  "washing",
  "drying",
  "finishing",
  "qc",
  "damaged",
  "missing",
  "quarantined",
  "retired"
]);

export const LAUNDRY_STAGE_ORDER = Object.freeze([
  "at_laundry",
  "washing",
  "drying",
  "finishing",
  "qc",
  "warehouse_clean"
]);

export const MOVEMENT_REASONS = Object.freeze([
  "receive_purchase",
  "admin_adjustment",
  "reserve_for_exchange",
  "release_reservation",
  "prepare",
  "load_vehicle",
  "deliver_to_customer",
  "collect_from_customer",
  "return_to_facility",
  "laundry_intake",
  "laundry_process",
  "restore_clean",
  "mark_damaged",
  "mark_missing",
  "quarantine",
  "retire",
  "reverse_adjustment",
  "found"
]);

export const DISCREPANCY_STATUSES = Object.freeze([
  "open",
  "investigating",
  "customer_acknowledged",
  "waived",
  "found",
  "charge_approved",
  "charged",
  "resolved"
]);

export const DAMAGE_SEVERITIES = Object.freeze(["wear", "repairable", "chargeable", "unrecoverable"]);

export const CHARGE_TYPES = Object.freeze([
  "recurring_lease",
  "additional_units",
  "emergency_exchange",
  "lost_linen",
  "damaged_linen",
  "delivery_service",
  "manual_adjustment",
  "discount",
  "credit"
]);

export const CHARGE_STATUSES = Object.freeze(["pending", "invoiced", "paid", "void", "failed"]);
export const PAYMENT_STATUSES = Object.freeze(["pending", "processing", "paid", "failed", "cancelled"]);
export const DEPOSIT_STATUSES = Object.freeze(["required", "partial", "held", "applied", "refunded", "waived"]);
export const HANDOVER_STATUSES = Object.freeze(["pending", "confirmed", "disputed"]);
export const REQUEST_TYPES = Object.freeze([
  "emergency_top_up",
  "extra_exchange",
  "additional_linen",
  "reduce_linen",
  "report_missing",
  "report_damaged",
  "contact_support"
]);
export const REQUEST_STATUSES = Object.freeze(["submitted", "approved", "rejected", "fulfilled", "cancelled"]);
export const BAG_STATUSES = Object.freeze(["clean", "dirty", "mixed", "empty"]);
export const TX_STATUSES = Object.freeze(["posted", "reversed"]);

export const NOTIFICATION_EVENTS = Object.freeze([
  "exchange.upcoming",
  "exchange.rider_on_the_way",
  "exchange.completed",
  "exchange.confirmation_required",
  "exchange.rescheduled",
  "exchange.discrepancy",
  "payment.due",
  "payment.successful",
  "payment.failed",
  "contract.changed",
  "contract.renewal",
  "ops.stock_shortage",
  "ops.exchange_overdue",
  "ops.large_discrepancy",
  "ops.customer_dispute",
  "ops.billing_failed",
  "ops.inventory_below_threshold"
]);

const ROLE_CAPABILITIES = Object.freeze({
  [ROLES.CUSTOMER]: [
    "linen.customer.view",
    "linen.handover.respond",
    "linen.request.create",
    "linen.billing.view",
    "linen.payment.pay"
  ],
  [ROLES.RIDER]: [
    "linen.ops.view_assigned",
    "linen.ops.start",
    "linen.ops.collect",
    "linen.ops.deliver",
    "linen.ops.scan_bag",
    "linen.ops.evidence",
    "linen.ops.complete_handover",
    "linen.ops.return"
  ],
  [ROLES.LAUNDRY]: [
    "linen.laundry.view",
    "linen.laundry.process",
    "linen.inventory.view"
  ],
  [ROLES.FINANCE]: [
    "linen.admin.view",
    "linen.billing.manage",
    "linen.payment.reconcile",
    "linen.reports.view",
    "linen.deposit.manage"
  ],
  [ROLES.ADMIN]: [
    "linen.admin.view",
    "linen.admin.manage",
    "linen.products.manage",
    "linen.contracts.manage",
    "linen.inventory.manage",
    "linen.ops.manage",
    "linen.billing.manage",
    "linen.payment.reconcile",
    "linen.reports.view",
    "linen.deposit.manage",
    "linen.discrepancy.resolve"
  ]
});

export function roleLabel(role) {
  return ROLE_LABELS[role] || String(role || "");
}

export function capabilitiesForUser(user) {
  if (!user || !user.is_active) return [];
  if (user.is_superadmin) return ["*"];
  const caps = new Set(ROLE_CAPABILITIES[user.role_name] || []);
  if (user.role_name === ROLES.ADMIN) {
    for (const extra of ROLE_CAPABILITIES[ROLES.FINANCE]) caps.add(extra);
  }
  return [...caps].sort();
}

export function hasCapability(capabilities, required) {
  if (!required) return true;
  if (capabilities.includes("*")) return true;
  return capabilities.includes(required);
}

export function newId(prefix = "id") {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`;
}

export function nowIso() {
  return new Date().toISOString();
}

export function todayDateString(timeZone = DISPLAY_TIMEZONE) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(new Date());
}

export function formatDisplayDateTime(iso, timeZone = DISPLAY_TIMEZONE) {
  if (!iso) return "";
  return new Intl.DateTimeFormat("en-MY", {
    timeZone,
    dateStyle: "medium",
    timeStyle: "short"
  }).format(new Date(iso));
}

export function addDays(dateStr, days) {
  const d = new Date(`${dateStr}T00:00:00+08:00`);
  d.setUTCDate(d.getUTCDate() + Number(days));
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: DISPLAY_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(d);
}

export function weekdayName(dateStr) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: DISPLAY_TIMEZONE,
    weekday: "long"
  }).format(new Date(`${dateStr}T12:00:00+08:00`));
}

export function sen(amount) {
  const n = Number(amount);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n);
}

export function formatMoney(senAmount) {
  const value = Number(senAmount || 0) / 100;
  return `RM ${value.toFixed(2)}`;
}

export function assertPositiveInt(value, field) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0) {
    throw new Error(`${field} must be a non-negative integer`);
  }
  return n;
}

export function customerSafeBalance(row) {
  return {
    product_id: row.product_id,
    product_name: row.product_name,
    sku: row.sku,
    contracted: row.contracted_qty,
    currently_assigned: row.at_customer,
    being_delivered: row.in_transit_to_customer,
    awaiting_collection: row.awaiting_collection,
    missing: row.missing,
    damaged: row.damaged,
    variance: row.variance
  };
}

export const CUSTOMER_COPY = Object.freeze({
  your_linen: "Your linen",
  next_exchange: "Next exchange",
  collected: "Collected",
  delivered: "Delivered",
  missing: "Missing",
  confirm_exchange: "Confirm exchange"
});
