import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { createEghlAdapter } from "../adapters/eghl.mjs";
import { createNotificationAdapter } from "../adapters/onesignal.mjs";
import { AeroError } from "./errors.mjs";
import { InventoryEngine } from "./inventory.mjs";
import {
  ALLOCATION_STATUSES,
  BILLING_CYCLES,
  CHARGE_TYPES,
  CONTRACT_STATUSES,
  CUSTOMER_COPY,
  DAMAGE_SEVERITIES,
  DISCREPANCY_STATUSES,
  EXCHANGE_EXCEPTIONS,
  EXCHANGE_STAGES,
  EXCHANGE_TYPES,
  FEATURE_LINEN_LEASE,
  HANDOVER_STATUSES,
  REQUEST_TYPES,
  ROLES,
  SERVICE_FREQUENCIES,
  capabilitiesForUser,
  customerSafeBalance,
  formatMoney,
  hasCapability,
  newId,
  nowIso,
  roleLabel,
  sen,
  todayDateString,
  weekdayName
} from "./model.mjs";
import { seedDemo } from "./seed.mjs";

function padCode(prefix, n, width = 6) {
  return `${prefix}-${String(n).padStart(width, "0")}`;
}

export class LinenLeaseService {
  constructor(store, adapters = {}) {
    this.store = store;
    this.inventory = new InventoryEngine(store);
    this.eghl = adapters.eghl || createEghlAdapter();
    this.notifications = adapters.notifications || createNotificationAdapter(store);
  }

  ensureDemo() {
    return seedDemo(this.store, this.inventory);
  }

  hashPassword(password) {
    const salt = randomBytes(16).toString("hex");
    const digest = scryptSync(String(password), salt, 32).toString("hex");
    return `${salt}:${digest}`;
  }

  passwordMatches(password, encoded) {
    if (!encoded) return false;
    const [salt, expected] = String(encoded).split(":");
    if (!salt || !expected) return false;
    const actual = scryptSync(String(password || ""), salt, 32);
    const expectedBytes = Buffer.from(expected, "hex");
    return actual.length === expectedBytes.length && timingSafeEqual(actual, expectedBytes);
  }

  nextCode(prefix, width = 6) {
    return padCode(prefix, this.store.nextSequence(prefix), width);
  }

  featureEnabled() {
    if (process.env.LINEN_LEASE_ENABLED === "false") return false;
    const flag = this.store.find("feature_flags", (f) => f.key === FEATURE_LINEN_LEASE);
    return flag ? Boolean(flag.enabled) : true;
  }

  resolveAccess(identity) {
    this.ensureDemo();
    const email = String(identity?.email || "").toLowerCase();
    if (!email) throw new AeroError(401, "ERR-AUTH-001", "Sign in is required.");
    const user = this.store.find("users", (u) => u.email === email && u.is_active);
    if (!user) throw new AeroError(403, "ERR-AUTH-002", `No active AeroSparkle user for ${email}.`);
    const customer = user.customer_id
      ? this.store.find("customers", (c) => c.id === user.customer_id)
      : null;
    return {
      user,
      customer,
      capabilities: capabilitiesForUser(user),
      identity
    };
  }

  require(access, capability) {
    if (!hasCapability(access.capabilities, capability)) {
      throw new AeroError(403, "ERR-AUTHZ-001", `Missing capability: ${capability}`);
    }
  }

  requireLinenLease(access) {
    if (!this.featureEnabled()) {
      throw new AeroError(404, "ERR-FLAG-OFF", "Linen Lease is not enabled.");
    }
    if (access.user.role_name === ROLES.CUSTOMER && !access.customer?.linen_lease_eligible) {
      throw new AeroError(403, "ERR-FLAG-CUSTOMER", "This account is not enrolled in Linen Lease.");
    }
  }

  audit(access, action, entity_type, entity_id, before = null, after = null) {
    return this.store.insert("audit_events", {
      id: newId("aud"),
      actor_id: access.user.id,
      actor_email: access.user.email,
      action,
      entity_type,
      entity_id,
      before,
      after,
      created_at: nowIso()
    });
  }

  withIdempotency(key, access, fn) {
    if (!key) return fn();
    const existing = this.store.find("idempotency_keys", (row) => row.key === key);
    if (existing) return existing.response_json;
    const result = fn();
    this.store.insert("idempotency_keys", {
      id: key,
      key,
      actor_id: access?.user?.id || null,
      response_json: result
    });
    return result;
  }

  publicUser(user) {
    return {
      id: user.id,
      email: user.email,
      display_name: user.display_name,
      role_name: user.role_name,
      role_label: roleLabel(user.role_name),
      customer_id: user.customer_id || null,
      is_superadmin: Boolean(user.is_superadmin)
    };
  }

  session(identity) {
    const access = this.resolveAccess(identity);
    return {
      ok: true,
      user: this.publicUser(access.user),
      customer: access.customer
        ? {
            id: access.customer.id,
            account_name: access.customer.account_name,
            linen_lease_eligible: access.customer.linen_lease_eligible
          }
        : null,
      capabilities: access.capabilities,
      feature: {
        linen_lease: this.featureEnabled() && (access.user.role_name !== ROLES.CUSTOMER || access.customer?.linen_lease_eligible)
      },
      copy: CUSTOMER_COPY
    };
  }

  login(body = {}) {
    this.ensureDemo();
    const email = String(body.email || "").trim().toLowerCase();
    const user = this.store.find("users", (u) => u.email === email && u.is_active);
    if (!user || !this.passwordMatches(body.password, user.password_hash)) {
      throw new AeroError(401, "ERR-AUTH-011", "Email or password is incorrect.");
    }
    return { ok: true, token: `local:${email}`, session: this.session({ email, sub: `local:${email}` }) };
  }

  demoIds() {
    this.ensureDemo();
    return this.store.find("settings", (s) => s.key === "demo_ids")?.value || {};
  }

  productById(id) {
    const product = this.store.find("linen_products", (p) => p.id === id);
    if (!product) throw new AeroError(404, "ERR-PRD-404", "Linen product not found.");
    return product;
  }

  contractById(id) {
    const contract = this.store.find("linen_lease_contracts", (c) => c.id === id);
    if (!contract) throw new AeroError(404, "ERR-LLC-404", "Lease contract not found.");
    return contract;
  }

  jobById(id) {
    const job = this.store.find("linen_exchange_jobs", (j) => j.id === id);
    if (!job) throw new AeroError(404, "ERR-LEX-404", "Exchange job not found.");
    return job;
  }

  assertCustomerScope(access, customerId) {
    if (access.user.role_name === ROLES.CUSTOMER && access.customer?.id !== customerId) {
      throw new AeroError(403, "ERR-SCOPE-CUSTOMER", "You can only access your own lease account.");
    }
  }

  assertRiderJob(access, job) {
    if (access.user.role_name === ROLES.RIDER && job.assigned_rider_id && job.assigned_rider_id !== access.user.id) {
      throw new AeroError(403, "ERR-SCOPE-RIDER", "This exchange is not assigned to you.");
    }
  }

  listProducts(identity, query = {}) {
    const access = this.resolveAccess(identity);
    this.requireLinenLease(access);
    if (access.user.role_name === ROLES.CUSTOMER) this.require(access, "linen.customer.view");
    const includeInactive = query.include_inactive === "true" || query.include_inactive === true;
    const products = this.store
      .list("linen_products", (p) => includeInactive || p.is_active)
      .map((p) => this.decorateProduct(p));
    const categories = this.store.list("linen_product_categories", (c) => c.is_active);
    return { ok: true, products, categories };
  }

  decorateProduct(product) {
    const category = this.store.find("linen_product_categories", (c) => c.id === product.category_id);
    const snap = this.inventory.snapshotByProduct(product.id);
    return {
      ...product,
      category_name: category?.name || "",
      owned: snap.owned,
      clean: snap.buckets.warehouse_clean,
      reserved: snap.buckets.reserved,
      at_customer: snap.buckets.at_customer
    };
  }

  createProduct(identity, body = {}, idem = "") {
    const access = this.resolveAccess(identity);
    this.require(access, "linen.products.manage");
    return this.withIdempotency(idem, access, () => {
      const sku = String(body.sku || "").trim().toUpperCase();
      if (!sku || !body.name) throw new AeroError(400, "ERR-PRD-001", "SKU and name are required.");
      if (this.store.find("linen_products", (p) => p.sku === sku)) {
        throw new AeroError(409, "ERR-PRD-DUP", "A product with this SKU already exists.");
      }
      let category = this.store.find("linen_product_categories", (c) => c.id === body.category_id || c.code === body.category);
      if (!category && body.category) {
        category = this.store.insert("linen_product_categories", {
          id: newId("cat"),
          code: String(body.category).toLowerCase().replace(/\s+/g, "_"),
          name: body.category_name || body.category,
          is_active: true
        });
      }
      if (!category) throw new AeroError(400, "ERR-PRD-CAT", "A product category is required.");
      const product = this.store.insert("linen_products", {
        id: newId("prd"),
        code: this.nextCode("LP"),
        sku,
        name: String(body.name).trim(),
        category_id: category.id,
        size: body.size || "",
        colour: body.colour || "",
        grade: body.grade || "",
        default_lease_price_sen: sen(body.default_lease_price_sen ?? body.lease_price_sen ?? 0),
        replacement_price_sen: sen(body.replacement_price_sen ?? 0),
        damage_price_sen: sen(body.damage_price_sen ?? 0),
        is_active: true
      });
      this.audit(access, "product.create", "linen_product", product.id, null, product);
      return { ok: true, product: this.decorateProduct(product) };
    });
  }

  archiveProduct(identity, productId, idem = "") {
    const access = this.resolveAccess(identity);
    this.require(access, "linen.products.manage");
    return this.withIdempotency(idem, access, () => {
      const product = this.productById(productId);
      const updated = this.store.update("linen_products", product.id, { is_active: false });
      this.audit(access, "product.archive", "linen_product", product.id, product, updated);
      return { ok: true, product: this.decorateProduct(updated) };
    });
  }

  receiveInventory(identity, body = {}, idem = "") {
    const access = this.resolveAccess(identity);
    this.require(access, "linen.inventory.manage");
    return this.withIdempotency(idem, access, () => {
      const product = this.productById(body.product_id);
      const locationId = body.location_id || this.demoIds().warehouse_id;
      const result = this.inventory.receiveStock({
        productId: product.id,
        quantity: body.quantity,
        toRefs: { location_id: locationId },
        reason: "receive_purchase",
        notes: body.notes || "Stock received",
        actorId: access.user.id,
        idempotencyKey: idem ? `${idem}:inv` : ""
      });
      this.audit(access, "inventory.receive", "linen_product", product.id, null, result.transaction);
      return { ok: true, ...result, snapshot: this.inventory.snapshotByProduct(product.id) };
    });
  }

  adjustInventory(identity, body = {}, idem = "") {
    const access = this.resolveAccess(identity);
    this.require(access, "linen.inventory.manage");
    return this.withIdempotency(idem, access, () => {
      if (!body.notes) throw new AeroError(400, "ERR-INV-REASON", "Admin adjustments require a reason.");
      const result = this.inventory.adjust({
        productId: body.product_id,
        quantity: body.quantity,
        fromBucket: body.from_bucket,
        toBucket: body.to_bucket,
        refs: {
          location_id: body.location_id,
          customer_location_id: body.customer_location_id,
          vehicle_job_id: body.vehicle_job_id
        },
        actorId: access.user.id,
        notes: body.notes,
        evidenceIds: body.evidence_ids || [],
        idempotencyKey: idem ? `${idem}:adj` : ""
      });
      this.audit(access, "inventory.adjust", "linen_inventory_transaction", result.transaction.id, null, result.transaction);
      return { ok: true, ...result };
    });
  }

  listInventory(identity, query = {}) {
    const access = this.resolveAccess(identity);
    this.requireLinenLease(access);
    if (![ROLES.ADMIN, ROLES.FINANCE, ROLES.LAUNDRY].includes(access.user.role_name)) {
      this.require(access, "linen.inventory.manage");
    }
    const products = this.store.list("linen_products", (p) => !query.sku || p.sku === query.sku);
    const rows = products.map((p) => this.decorateProduct(p)).filter((p) => !query.q || `${p.name} ${p.sku}`.toLowerCase().includes(String(query.q).toLowerCase()));
    const transactions = this.store
      .list("linen_inventory_transactions", (tx) => !query.product_id || tx.product_id === query.product_id)
      .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
      .slice(0, Number(query.limit || 50));
    return { ok: true, snapshot: this.inventory.globalSnapshot(), products: rows, transactions };
  }

  createContract(identity, body = {}, idem = "") {
    const access = this.resolveAccess(identity);
    this.require(access, "linen.contracts.manage");
    return this.withIdempotency(idem, access, () => {
      const customer = this.store.find("customers", (c) => c.id === body.customer_id);
      if (!customer) throw new AeroError(404, "ERR-CUS-404", "Customer not found.");
      const location = this.store.find(
        "customer_locations",
        (l) => l.id === body.customer_location_id && l.customer_id === customer.id
      );
      if (!location) throw new AeroError(400, "ERR-LOC-001", "Service location must belong to the customer.");
      if (!BILLING_CYCLES.includes(body.billing_cycle || "monthly")) {
        throw new AeroError(400, "ERR-BILL-CYCLE", "Unsupported billing cycle.");
      }
      const contract = this.store.insert("linen_lease_contracts", {
        id: newId("llc"),
        code: this.nextCode("LLC"),
        customer_id: customer.id,
        customer_location_id: location.id,
        status: "draft",
        start_date: body.start_date || todayDateString(),
        billing_cycle: body.billing_cycle || "monthly",
        custom_billing_days: Number(body.custom_billing_days || 0),
        service_frequency: body.service_frequency || "weekdays",
        preferred_weekdays: body.preferred_weekdays || ["Monday", "Wednesday", "Friday"],
        preferred_time: body.preferred_time || "10:00",
        service_charge_sen: sen(body.service_charge_sen || 0),
        emergency_fee_sen: sen(body.emergency_fee_sen || 0),
        deposit_required_sen: sen(body.deposit_required_sen || 0),
        minimum_commitment_months: Number(body.minimum_commitment_months || 0),
        auto_renew: body.auto_renew !== false,
        notes: body.notes || "",
        pause_from: null,
        pause_to: null,
        cancelled_at: null,
        cancellation_notes: null
      });
      const items = [];
      for (const line of body.items || []) {
        items.push(this.addContractItemInternal(access, contract, line));
      }
      if (contract.deposit_required_sen > 0) {
        this.store.insert("linen_deposits", {
          id: newId("dep"),
          contract_id: contract.id,
          required_sen: contract.deposit_required_sen,
          paid_sen: 0,
          held_sen: 0,
          applied_sen: 0,
          refunded_sen: 0,
          status: "required"
        });
      }
      this.audit(access, "contract.create", "linen_lease_contract", contract.id, null, contract);
      return { ok: true, contract: this.decorateContract(contract) };
    });
  }

  addContractItemInternal(access, contract, line) {
    const product = this.productById(line.product_id);
    const qty = Number(line.contracted_qty);
    if (!Number.isInteger(qty) || qty <= 0) throw new AeroError(400, "ERR-LLC-QTY", "Contracted quantity must be a positive integer.");
    const unit = sen(line.unit_lease_price_sen ?? product.default_lease_price_sen);
    const item = this.store.insert("linen_lease_contract_items", {
      id: newId("lci"),
      contract_id: contract.id,
      product_id: product.id,
      contracted_qty: qty,
      assigned_qty: 0,
      unit_lease_price_sen: unit,
      replacement_price_sen: sen(line.replacement_price_sen ?? product.replacement_price_sen),
      damage_price_sen: sen(line.damage_price_sen ?? product.damage_price_sen),
      billing_frequency: line.billing_frequency || contract.billing_cycle,
      effective_from: line.effective_from || contract.start_date,
      is_active: true
    });
    this.store.insert("linen_lease_price_history", {
      id: newId("lph"),
      contract_item_id: item.id,
      unit_lease_price_sen: unit,
      replacement_price_sen: item.replacement_price_sen,
      damage_price_sen: item.damage_price_sen,
      effective_from: item.effective_from,
      changed_by: access.user.id
    });
    return item;
  }

  addContractItem(identity, contractId, body = {}, idem = "") {
    const access = this.resolveAccess(identity);
    this.require(access, "linen.contracts.manage");
    return this.withIdempotency(idem, access, () => {
      const contract = this.contractById(contractId);
      if (!["draft", "pending_approval"].includes(contract.status)) {
        throw new AeroError(409, "ERR-LLC-LOCKED", "Active contract lines must be changed through quantity change.");
      }
      const item = this.addContractItemInternal(access, contract, body);
      this.audit(access, "contract.item.add", "linen_lease_contract_item", item.id, null, item);
      return { ok: true, item, contract: this.decorateContract(contract) };
    });
  }

  changeContractPrice(identity, itemId, body = {}, idem = "") {
    const access = this.resolveAccess(identity);
    this.require(access, "linen.contracts.manage");
    return this.withIdempotency(idem, access, () => {
      const item = this.store.find("linen_lease_contract_items", (i) => i.id === itemId);
      if (!item) throw new AeroError(404, "ERR-LCI-404", "Contract line not found.");
      const before = { ...item };
      const updated = this.store.update("linen_lease_contract_items", item.id, {
        unit_lease_price_sen: sen(body.unit_lease_price_sen ?? item.unit_lease_price_sen),
        replacement_price_sen: sen(body.replacement_price_sen ?? item.replacement_price_sen),
        damage_price_sen: sen(body.damage_price_sen ?? item.damage_price_sen)
      });
      this.store.insert("linen_lease_price_history", {
        id: newId("lph"),
        contract_item_id: item.id,
        unit_lease_price_sen: updated.unit_lease_price_sen,
        replacement_price_sen: updated.replacement_price_sen,
        damage_price_sen: updated.damage_price_sen,
        effective_from: body.effective_from || todayDateString(),
        changed_by: access.user.id
      });
      this.audit(access, "contract.price.change", "linen_lease_contract_item", item.id, before, updated);
      return { ok: true, item: updated };
    });
  }

  activateContract(identity, contractId, idem = "") {
    const access = this.resolveAccess(identity);
    this.require(access, "linen.contracts.manage");
    return this.withIdempotency(idem, access, () => {
      const contract = this.contractById(contractId);
      const items = this.store.list("linen_lease_contract_items", (i) => i.contract_id === contract.id && i.is_active);
      if (!items.length) throw new AeroError(400, "ERR-LLC-ITEMS", "Add at least one linen product before activation.");
      if (!contract.preferred_time) throw new AeroError(400, "ERR-LLC-TIME", "Preferred service time is required.");
      this.store.update("customers", contract.customer_id, { linen_lease_eligible: true });
      const schedule = this.store.insert("linen_exchange_schedules", {
        id: newId("sch"),
        contract_id: contract.id,
        frequency: contract.service_frequency,
        weekdays: contract.preferred_weekdays,
        time: contract.preferred_time,
        interval_days: contract.service_frequency === "custom" ? Number(contract.custom_interval_days || 7) : null,
        is_active: true
      });
      const updated = this.store.update("linen_lease_contracts", contract.id, { status: "scheduled" });
      const initial = this.createExchangeInternal(access, {
        contract_id: contract.id,
        type: "initial_delivery",
        scheduled_date: contract.start_date,
        scheduled_time: contract.preferred_time,
        items: items.map((i) => ({
          product_id: i.product_id,
          expected_collect: 0,
          expected_deliver: i.contracted_qty
        }))
      });
      this.audit(access, "contract.activate", "linen_lease_contract", contract.id, contract, updated);
      return { ok: true, contract: this.decorateContract(updated), schedule, initial_delivery: initial };
    });
  }

  setContractStatus(identity, contractId, status, extra = {}, idem = "") {
    const access = this.resolveAccess(identity);
    this.require(access, "linen.contracts.manage");
    if (!CONTRACT_STATUSES.includes(status)) throw new AeroError(400, "ERR-LLC-STATUS", "Unknown contract status.");
    return this.withIdempotency(idem, access, () => {
      const contract = this.contractById(contractId);
      const updated = this.store.update("linen_lease_contracts", contract.id, { status, ...extra });
      this.audit(access, `contract.${status}`, "linen_lease_contract", contract.id, contract, updated);
      return { ok: true, contract: this.decorateContract(updated) };
    });
  }

  pauseContract(identity, contractId, body = {}, idem = "") {
    return this.setContractStatus(identity, contractId, "paused", { pause_from: body.from || todayDateString(), pause_to: body.to || null }, idem);
  }

  resumeContract(identity, contractId, idem = "") {
    return this.setContractStatus(identity, contractId, "active", { pause_from: null, pause_to: null }, idem);
  }

  changeContractQuantity(identity, contractId, body = {}, idem = "") {
    const access = this.resolveAccess(identity);
    this.require(access, "linen.contracts.manage");
    return this.withIdempotency(idem, access, () => {
      const contract = this.contractById(contractId);
      const item = this.store.find(
        "linen_lease_contract_items",
        (i) => i.contract_id === contract.id && i.product_id === body.product_id && i.is_active
      );
      if (!item) throw new AeroError(404, "ERR-LCI-404", "Contract line not found.");
      const nextQty = Number(body.contracted_qty);
      if (!Number.isInteger(nextQty) || nextQty < 0) throw new AeroError(400, "ERR-LLC-QTY", "Invalid contracted quantity.");
      const delta = nextQty - item.contracted_qty;
      const updated = this.store.update("linen_lease_contract_items", item.id, { contracted_qty: nextQty });
      this.inventory.syncCustomerProjection(item.product_id, contract.customer_location_id);
      let exchange = null;
      if (delta > 0) {
        exchange = this.createExchangeInternal(access, {
          contract_id: contract.id,
          type: "contract_increase",
          scheduled_date: body.service_date || todayDateString(),
          scheduled_time: contract.preferred_time,
          items: [{ product_id: item.product_id, expected_collect: 0, expected_deliver: delta }]
        });
      } else if (delta < 0) {
        exchange = this.createExchangeInternal(access, {
          contract_id: contract.id,
          type: "contract_reduction",
          scheduled_date: body.service_date || todayDateString(),
          scheduled_time: contract.preferred_time,
          items: [{ product_id: item.product_id, expected_collect: Math.abs(delta), expected_deliver: 0 }]
        });
      }
      this.audit(access, "contract.quantity.change", "linen_lease_contract_item", item.id, item, updated);
      return { ok: true, item: updated, delta, exchange };
    });
  }

  beginCancellation(identity, contractId, body = {}, idem = "") {
    const access = this.resolveAccess(identity);
    this.require(access, "linen.contracts.manage");
    return this.withIdempotency(idem, access, () => {
      const contract = this.contractById(contractId);
      const items = this.store.list("linen_lease_contract_items", (i) => i.contract_id === contract.id && i.is_active);
      const recoveryItems = items.map((item) => ({
        product_id: item.product_id,
        expected_collect: this.inventory.customerBalance(contract.customer_location_id, item.product_id),
        expected_deliver: 0
      }));
      const job = this.createExchangeInternal(access, {
        contract_id: contract.id,
        type: "final_collection",
        scheduled_date: body.service_date || todayDateString(),
        scheduled_time: contract.preferred_time,
        items: recoveryItems
      });
      const updated = this.store.update("linen_lease_contracts", contract.id, {
        status: "cancelling",
        cancelled_at: nowIso(),
        cancellation_notes: body.notes || ""
      });
      this.audit(access, "contract.cancel.begin", "linen_lease_contract", contract.id, contract, updated);
      return { ok: true, contract: this.decorateContract(updated), final_collection: job };
    });
  }

  completeCancellation(identity, contractId, body = {}, idem = "") {
    const access = this.resolveAccess(identity);
    this.require(access, "linen.contracts.manage");
    return this.withIdempotency(idem, access, () => {
      const contract = this.contractById(contractId);
      const items = this.store.list("linen_lease_contract_items", (i) => i.contract_id === contract.id && i.is_active);
      const held = [];
      for (const item of items) {
        const qty = this.inventory.customerBalance(contract.customer_location_id, item.product_id);
        if (qty > 0) held.push({ product_id: item.product_id, quantity: qty });
      }
      if (held.length && !body.force_unaccounted) {
        throw new AeroError(409, "ERR-LLC-HELD", "AeroSparkle inventory is still at the customer.", { held });
      }
      if (held.length && body.force_unaccounted) {
        for (const row of held) {
          this.openDiscrepancy({
            access,
            contract,
            productId: row.product_id,
            expected: row.quantity,
            actual: 0,
            reason: "unaccounted_on_termination"
          });
        }
      }
      const deposit = this.store.find("linen_deposits", (d) => d.contract_id === contract.id);
      if (deposit && deposit.held_sen > 0 && body.refund_deposit) {
        this.store.update("linen_deposits", deposit.id, {
          refunded_sen: deposit.held_sen,
          held_sen: 0,
          status: "refunded"
        });
      }
      const updated = this.store.update("linen_lease_contracts", contract.id, { status: body.force_unaccounted ? "terminated" : "completed" });
      this.audit(access, "contract.close", "linen_lease_contract", contract.id, contract, updated);
      return { ok: true, contract: this.decorateContract(updated), unaccounted: held };
    });
  }

  decorateContract(contract) {
    const customer = this.store.find("customers", (c) => c.id === contract.customer_id);
    const location = this.store.find("customer_locations", (l) => l.id === contract.customer_location_id);
    const items = this.store.list("linen_lease_contract_items", (i) => i.contract_id === contract.id).map((item) => {
      const product = this.store.find("linen_products", (p) => p.id === item.product_id);
      const atCustomer = this.inventory.customerBalance(contract.customer_location_id, item.product_id);
      return {
        ...item,
        product_name: product?.name,
        sku: product?.sku,
        at_customer: atCustomer,
        variance: atCustomer - item.contracted_qty
      };
    });
    const monthly = items.reduce((sum, i) => sum + i.unit_lease_price_sen * i.contracted_qty, 0);
    return {
      ...contract,
      customer_name: customer?.account_name,
      location_name: location?.name,
      items,
      recurring_charge_sen: monthly,
      recurring_charge_label: formatMoney(monthly)
    };
  }

  getContract(identity, contractId) {
    const access = this.resolveAccess(identity);
    this.requireLinenLease(access);
    const contract = this.decorateContract(this.contractById(contractId));
    this.assertCustomerScope(access, contract.customer_id);
    if (access.user.role_name === ROLES.CUSTOMER) this.require(access, "linen.customer.view");
    else this.require(access, "linen.admin.view");
    return { ok: true, contract };
  }

  listContracts(identity, query = {}) {
    const access = this.resolveAccess(identity);
    this.requireLinenLease(access);
    let rows = this.store.list("linen_lease_contracts", () => true);
    if (access.user.role_name === ROLES.CUSTOMER) {
      rows = rows.filter((c) => c.customer_id === access.customer?.id);
    } else {
      this.require(access, "linen.admin.view");
    }
    if (query.q) {
      const q = String(query.q).toLowerCase();
      rows = rows.filter((c) => {
        const decorated = this.decorateContract(c);
        return `${decorated.code} ${decorated.customer_name} ${decorated.location_name}`.toLowerCase().includes(q);
      });
    }
    if (query.status) rows = rows.filter((c) => c.status === query.status);
    return { ok: true, contracts: rows.map((c) => this.decorateContract(c)) };
  }

  createExchangeInternal(access, body) {
    const contract = this.contractById(body.contract_id);
    const type = body.type || "scheduled";
    if (!EXCHANGE_TYPES.includes(type)) throw new AeroError(400, "ERR-LEX-TYPE", "Unknown exchange type.");
    const scheduledAt = `${body.scheduled_date}T${(body.scheduled_time || "10:00").padEnd(5, "0")}:00+08:00`;
    if (type === "scheduled") {
      const dup = this.store.find(
        "linen_exchange_jobs",
        (j) => j.contract_id === contract.id && j.type === "scheduled" && j.scheduled_at === scheduledAt && j.status !== "cancelled"
      );
      if (dup) return { ok: true, duplicate: true, job: this.decorateJob(dup) };
    }
    const job = this.store.insert("linen_exchange_jobs", {
      id: newId("lex"),
      code: this.nextCode("LEX"),
      contract_id: contract.id,
      customer_id: contract.customer_id,
      customer_location_id: contract.customer_location_id,
      type,
      stage: "scheduled",
      status: "scheduled",
      exception: null,
      scheduled_at: scheduledAt,
      scheduled_date: body.scheduled_date,
      scheduled_time: body.scheduled_time || contract.preferred_time,
      assigned_rider_id: body.assigned_rider_id || null,
      allocation_status: "not_allocated",
      notes: body.notes || "",
      idempotency_key: body.idempotency_key || null
    });
    for (const line of body.items || []) {
      this.store.insert("linen_exchange_items", {
        id: newId("lei"),
        job_id: job.id,
        product_id: line.product_id,
        expected_collect: Number(line.expected_collect || 0),
        expected_deliver: Number(line.expected_deliver || 0),
        actual_collect: null,
        actual_deliver: null,
        reserved_qty: 0,
        shortage_qty: 0
      });
    }
    return { ok: true, duplicate: false, job: this.decorateJob(job) };
  }

  createAdHocExchange(identity, body = {}, idem = "") {
    const access = this.resolveAccess(identity);
    const allowed = ["linen.contracts.manage", "linen.ops.manage", "linen.request.create"];
    if (!allowed.some((cap) => hasCapability(access.capabilities, cap))) {
      throw new AeroError(403, "ERR-AUTHZ-001", "Not allowed to request an exchange.");
    }
    return this.withIdempotency(idem, access, () => {
      if (access.user.role_name === ROLES.CUSTOMER) {
        const contract = this.contractById(body.contract_id);
        this.assertCustomerScope(access, contract.customer_id);
      }
      return this.createExchangeInternal(access, { ...body, idempotency_key: idem });
    });
  }

  generateScheduledJobs(identity, body = {}, idem = "") {
    const access = this.resolveAccess(identity);
    this.require(access, "linen.ops.manage");
    return this.withIdempotency(idem || `gen:${body.from}:${body.to}`, access, () => {
      const from = body.from || todayDateString();
      const to = body.to || from;
      const created = [];
      const skipped = [];
      const contracts = this.store.list("linen_lease_contracts", (c) => ["scheduled", "active"].includes(c.status));
      for (const contract of contracts) {
        const schedule = this.store.find("linen_exchange_schedules", (s) => s.contract_id === contract.id && s.is_active);
        if (!schedule) continue;
        for (const date of this.datesInRange(from, to)) {
          if (!this.dateMatchesSchedule(contract, schedule, date)) {
            skipped.push({ contract_id: contract.id, date, reason: "not_scheduled" });
            continue;
          }
          const items = this.store.list("linen_lease_contract_items", (i) => i.contract_id === contract.id && i.is_active);
          const result = this.createExchangeInternal(access, {
            contract_id: contract.id,
            type: "scheduled",
            scheduled_date: date,
            scheduled_time: schedule.time,
            items: items.map((i) => {
              const held = this.inventory.customerBalance(contract.customer_location_id, i.product_id);
              const expected = Math.min(held, i.contracted_qty);
              return { product_id: i.product_id, expected_collect: expected, expected_deliver: expected };
            })
          });
          if (result.duplicate) skipped.push({ contract_id: contract.id, date, reason: "duplicate" });
          else created.push(result.job);
        }
      }
      return { ok: true, created, skipped };
    });
  }

  datesInRange(from, to) {
    const dates = [];
    let cursor = from;
    while (cursor <= to) {
      dates.push(cursor);
      const [y, m, d] = cursor.split("-").map(Number);
      const next = new Date(Date.UTC(y, m - 1, d + 1));
      cursor = next.toISOString().slice(0, 10);
    }
    return dates;
  }

  dateMatchesSchedule(contract, schedule, date) {
    if (contract.status === "paused") return false;
    const blackout = this.store.find(
      "blackout_dates",
      (b) => b.date === date && (!b.contract_id || b.contract_id === contract.id)
    );
    if (blackout) return false;
    const day = weekdayName(date);
    if (schedule.frequency === "daily") return true;
    if (schedule.frequency === "weekdays") return !["Saturday", "Sunday"].includes(day);
    if (["weekly", "weekdays", "custom"].includes(schedule.frequency) || schedule.weekdays?.length) {
      return (schedule.weekdays || []).includes(day);
    }
    if (schedule.frequency === "biweekly") {
      const start = new Date(`${contract.start_date}T00:00:00Z`);
      const current = new Date(`${date}T00:00:00Z`);
      const diff = Math.round((current - start) / 86400000);
      return diff % 14 === 0;
    }
    if (schedule.frequency === "monthly") return date.slice(8, 10) === contract.start_date.slice(8, 10);
    return false;
  }

  decorateJob(job) {
    const contract = this.store.find("linen_lease_contracts", (c) => c.id === job.contract_id);
    const customer = this.store.find("customers", (c) => c.id === job.customer_id);
    const location = this.store.find("customer_locations", (l) => l.id === job.customer_location_id);
    const rider = job.assigned_rider_id ? this.store.find("users", (u) => u.id === job.assigned_rider_id) : null;
    const items = this.store.list("linen_exchange_items", (i) => i.job_id === job.id).map((item) => {
      const product = this.store.find("linen_products", (p) => p.id === item.product_id);
      const collectVar = item.actual_collect == null ? null : item.actual_collect - item.expected_collect;
      const deliverVar = item.actual_deliver == null ? null : item.actual_deliver - item.expected_deliver;
      return {
        ...item,
        product_name: product?.name,
        sku: product?.sku,
        collect_variance: collectVar,
        deliver_variance: deliverVar
      };
    });
    const confirmation = this.store.find("handover_confirmations", (h) => h.job_id === job.id);
    const bags = this.store.list("linen_bags", (b) => b.job_id === job.id);
    return {
      ...job,
      contract_code: contract?.code,
      customer_name: customer?.account_name,
      location_name: location?.name,
      rider_name: rider?.display_name || null,
      items,
      bags,
      confirmation: confirmation
        ? { id: confirmation.id, status: confirmation.status, submitted_at: confirmation.submitted_at }
        : null
    };
  }

  listExchanges(identity, query = {}) {
    const access = this.resolveAccess(identity);
    this.requireLinenLease(access);
    let jobs = this.store.list("linen_exchange_jobs", () => true);
    if (access.user.role_name === ROLES.CUSTOMER) {
      jobs = jobs.filter((j) => j.customer_id === access.customer?.id);
    } else if (access.user.role_name === ROLES.RIDER) {
      jobs = jobs.filter((j) => !j.assigned_rider_id || j.assigned_rider_id === access.user.id);
    } else if (!hasCapability(access.capabilities, "linen.admin.view") && !hasCapability(access.capabilities, "linen.ops.manage")) {
      this.require(access, "linen.ops.view_assigned");
    }
    if (query.status) jobs = jobs.filter((j) => j.status === query.status || j.stage === query.status);
    if (query.date) jobs = jobs.filter((j) => j.scheduled_date === query.date);
    if (query.q) {
      const q = String(query.q).toLowerCase();
      jobs = jobs.filter((j) => `${j.code}`.toLowerCase().includes(q));
    }
    if (query.view === "today") jobs = jobs.filter((j) => j.scheduled_date === todayDateString());
    if (query.view === "overdue") {
      jobs = jobs.filter((j) => j.scheduled_date < todayDateString() && !["completed", "cancelled"].includes(j.status));
    }
    jobs.sort((a, b) => String(a.scheduled_at).localeCompare(String(b.scheduled_at)));
    return { ok: true, jobs: jobs.map((j) => this.decorateJob(j)) };
  }

  getExchange(identity, jobId) {
    const access = this.resolveAccess(identity);
    this.requireLinenLease(access);
    const job = this.jobById(jobId);
    this.assertCustomerScope(access, job.customer_id);
    this.assertRiderJob(access, job);
    return { ok: true, job: this.decorateJob(job) };
  }

  allocateExchange(identity, jobId, idem = "") {
    const access = this.resolveAccess(identity);
    this.require(access, "linen.ops.manage");
    return this.withIdempotency(idem || `alloc:${jobId}`, access, () => {
      const job = this.jobById(jobId);
      if (job.allocation_status === "fully_allocated") {
        return { ok: true, duplicate: true, allocation_status: job.allocation_status, results: [], job: this.decorateJob(job) };
      }
      const warehouseId = this.demoIds().warehouse_id;
      const items = this.store.list("linen_exchange_items", (i) => i.job_id === job.id);
      let fully = 0;
      let partial = 0;
      let none = 0;
      const results = [];
      for (const item of items) {
        if (!item.expected_deliver) {
          fully += 1;
          continue;
        }
        const reservation = this.inventory.reserve({
          productId: item.product_id,
          quantity: item.expected_deliver,
          locationId: warehouseId,
          jobId: job.id,
          actorId: access.user.id,
          idempotencyKey: `reserve:${job.id}:${item.product_id}`
        });
        this.store.update("linen_exchange_items", item.id, {
          reserved_qty: reservation.allocated,
          shortage_qty: reservation.shortage
        });
        results.push({ product_id: item.product_id, ...reservation });
        if (reservation.status === "fully_allocated") fully += 1;
        else if (reservation.status === "partially_allocated") partial += 1;
        else none += 1;
        if (reservation.shortage > 0) {
          this.notifications.record({
            type: "ops.stock_shortage",
            audience: "admin",
            title: "Stock shortage",
            body: `${job.code} is short ${reservation.shortage} units.`,
            data: { job_id: job.id, product_id: item.product_id, shortage: reservation.shortage }
          });
        }
      }
      const allocation_status =
        none === items.length ? "not_allocated" : fully === items.length ? "fully_allocated" : "partially_allocated";
      const stage = allocation_status === "not_allocated" ? job.stage : "preparing";
      this.store.update("linen_exchange_jobs", job.id, {
        allocation_status,
        stage,
        status: stage
      });
      this.audit(access, "exchange.allocate", "linen_exchange_job", job.id, job, { allocation_status });
      return { ok: true, allocation_status, results, job: this.decorateJob(this.jobById(job.id)) };
    });
  }

  advanceJob(job, stage, extra = {}) {
    if (!EXCHANGE_STAGES.includes(stage) && stage !== "cancelled") {
      throw new AeroError(400, "ERR-LEX-STAGE", "Unknown exchange stage.");
    }
    return this.store.update("linen_exchange_jobs", job.id, { stage, status: stage, ...extra });
  }

  startExchange(identity, jobId, body = {}, idem = "") {
    const access = this.resolveAccess(identity);
    this.require(access, "linen.ops.start");
    return this.withIdempotency(idem || `start:${jobId}`, access, () => {
      const job = this.jobById(jobId);
      this.assertRiderJob(access, job);
      if (job.allocation_status === "not_allocated") {
        throw new AeroError(409, "ERR-LEX-ALLOC", "Reserve clean stock before dispatch.");
      }
      const warehouseId = this.demoIds().warehouse_id;
      const items = this.store.list("linen_exchange_items", (i) => i.job_id === job.id && i.reserved_qty > 0);
      for (const item of items) {
        this.inventory.loadVehicle({
          productId: item.product_id,
          quantity: item.reserved_qty,
          locationId: warehouseId,
          jobId: job.id,
          actorId: access.user.id,
          idempotencyKey: `load:${job.id}:${item.product_id}`
        });
      }
      const riderId = body.assigned_rider_id || job.assigned_rider_id || access.user.id;
      this.advanceJob(job, "out_for_delivery", { assigned_rider_id: riderId, departed_at: nowIso() });
      this.notifications.record({
        type: "exchange.rider_on_the_way",
        audience: "customer",
        customer_id: job.customer_id,
        title: "Rider on the way",
        body: `${job.code} is out for exchange.`,
        data: { job_id: job.id }
      });
      this.audit(access, "exchange.start", "linen_exchange_job", job.id, job, { riderId });
      return { ok: true, job: this.decorateJob(this.jobById(job.id)) };
    });
  }

  arriveExchange(identity, jobId, idem = "") {
    const access = this.resolveAccess(identity);
    this.require(access, "linen.ops.start");
    return this.withIdempotency(idem || `arrive:${jobId}`, access, () => {
      const job = this.jobById(jobId);
      this.assertRiderJob(access, job);
      this.advanceJob(job, "arrived", { arrived_at: nowIso() });
      return { ok: true, job: this.decorateJob(this.jobById(job.id)) };
    });
  }

  recordCollection(identity, jobId, body = {}, idem = "") {
    const access = this.resolveAccess(identity);
    this.require(access, "linen.ops.collect");
    return this.withIdempotency(idem || `collect:${jobId}`, access, () => {
      const job = this.jobById(jobId);
      this.assertRiderJob(access, job);
      const lines = body.items || [];
      for (const line of lines) {
        const item = this.store.find(
          "linen_exchange_items",
          (i) => i.job_id === job.id && i.product_id === line.product_id
        );
        if (!item) throw new AeroError(400, "ERR-LEX-ITEM", "Product is not on this exchange.");
        if (item.actual_collect != null) continue;
        const actual = Number(line.quantity);
        if (!Number.isInteger(actual) || actual < 0) throw new AeroError(400, "ERR-LEX-QTY", "Collected quantity is invalid.");
        if (actual > 0) {
          this.inventory.collectFromCustomer({
            productId: item.product_id,
            quantity: actual,
            jobId: job.id,
            customerLocationId: job.customer_location_id,
            actorId: access.user.id,
            bagId: line.bag_id || null,
            idempotencyKey: `collect:${job.id}:${item.product_id}`
          });
        }
        this.store.update("linen_exchange_items", item.id, { actual_collect: actual });
        if (actual !== item.expected_collect) {
          this.openDiscrepancy({
            access,
            contract: this.contractById(job.contract_id),
            job,
            productId: item.product_id,
            expected: item.expected_collect,
            actual,
            reason: "collection_variance"
          });
        }
      }
      this.advanceJob(job, "dirty_collected", { collected_at: nowIso() });
      this.audit(access, "exchange.collect", "linen_exchange_job", job.id, null, body);
      return { ok: true, job: this.decorateJob(this.jobById(job.id)) };
    });
  }

  recordDelivery(identity, jobId, body = {}, idem = "") {
    const access = this.resolveAccess(identity);
    this.require(access, "linen.ops.deliver");
    return this.withIdempotency(idem || `deliver:${jobId}`, access, () => {
      const job = this.jobById(jobId);
      this.assertRiderJob(access, job);
      for (const line of body.items || []) {
        const item = this.store.find(
          "linen_exchange_items",
          (i) => i.job_id === job.id && i.product_id === line.product_id
        );
        if (!item) throw new AeroError(400, "ERR-LEX-ITEM", "Product is not on this exchange.");
        if (item.actual_deliver != null) continue;
        const actual = Number(line.quantity);
        if (!Number.isInteger(actual) || actual < 0) throw new AeroError(400, "ERR-LEX-QTY", "Delivered quantity is invalid.");
        if (actual > 0) {
          this.inventory.deliverToCustomer({
            productId: item.product_id,
            quantity: actual,
            jobId: job.id,
            customerLocationId: job.customer_location_id,
            actorId: access.user.id,
            bagId: line.bag_id || null,
            idempotencyKey: `deliver:${job.id}:${item.product_id}`
          });
        }
        this.store.update("linen_exchange_items", item.id, { actual_deliver: actual });
        if (actual !== item.expected_deliver) {
          this.openDiscrepancy({
            access,
            contract: this.contractById(job.contract_id),
            job,
            productId: item.product_id,
            expected: item.expected_deliver,
            actual,
            reason: "delivery_variance"
          });
        }
      }
      this.advanceJob(job, "clean_handed_over", { delivered_at: nowIso() });
      this.audit(access, "exchange.deliver", "linen_exchange_job", job.id, null, body);
      return { ok: true, job: this.decorateJob(this.jobById(job.id)) };
    });
  }

  requestHandoverConfirmation(identity, jobId, body = {}, idem = "") {
    const access = this.resolveAccess(identity);
    this.require(access, "linen.ops.complete_handover");
    return this.withIdempotency(idem || `handover:${jobId}`, access, () => {
      const job = this.jobById(jobId);
      this.assertRiderJob(access, job);
      const existing = this.store.find("handover_confirmations", (h) => h.job_id === job.id);
      if (existing) return { ok: true, duplicate: true, confirmation: existing, job: this.decorateJob(job) };
      const confirmation = this.store.insert("handover_confirmations", {
        id: newId("hnd"),
        job_id: job.id,
        customer_id: job.customer_id,
        status: "pending",
        photos: body.photos || [],
        notes: body.notes || "",
        requested_at: nowIso(),
        submitted_at: null
      });
      this.advanceJob(job, "confirmation_requested");
      this.notifications.record({
        type: "exchange.confirmation_required",
        audience: "customer",
        customer_id: job.customer_id,
        title: "Confirm exchange",
        body: `Please confirm ${job.code}.`,
        data: { job_id: job.id, confirmation_id: confirmation.id }
      });
      return { ok: true, confirmation, job: this.decorateJob(this.jobById(job.id)) };
    });
  }

  respondHandover(identity, confirmationId, body = {}, idem = "") {
    const access = this.resolveAccess(identity);
    this.require(access, "linen.handover.respond");
    return this.withIdempotency(idem || `handover-respond:${confirmationId}`, access, () => {
      const confirmation = this.store.find("handover_confirmations", (h) => h.id === confirmationId);
      if (!confirmation) throw new AeroError(404, "ERR-HND-404", "Confirmation not found.");
      this.assertCustomerScope(access, confirmation.customer_id);
      if (confirmation.status !== "pending") {
        return { ok: true, duplicate: true, confirmation };
      }
      const status = body.action === "dispute" ? "disputed" : "confirmed";
      if (!HANDOVER_STATUSES.includes(status)) throw new AeroError(400, "ERR-HND-ACTION", "Use confirm or dispute.");
      const updated = this.store.update("handover_confirmations", confirmation.id, {
        status,
        response_notes: body.notes || "",
        dispute_reason: body.reason || null,
        evidence_ids: body.evidence_ids || [],
        submitted_at: nowIso()
      });
      if (status === "disputed") {
        const job = this.jobById(confirmation.job_id);
        this.store.update("linen_exchange_jobs", job.id, { exception: "disputed" });
        this.notifications.record({
          type: "ops.customer_dispute",
          audience: "admin",
          title: "Customer dispute",
          body: `${job.code} was disputed.`,
          data: { job_id: job.id, reason: body.reason || "other" }
        });
      }
      this.audit(access, `handover.${status}`, "handover_confirmation", confirmation.id, confirmation, updated);
      return { ok: true, confirmation: updated };
    });
  }

  returnToFacility(identity, jobId, idem = "") {
    const access = this.resolveAccess(identity);
    this.require(access, "linen.ops.return");
    return this.withIdempotency(idem || `return:${jobId}`, access, () => {
      const job = this.jobById(jobId);
      this.assertRiderJob(access, job);
      const laundryId = this.demoIds().laundry_id;
      const items = this.store.list("linen_exchange_items", (i) => i.job_id === job.id && Number(i.actual_collect || 0) > 0);
      for (const item of items) {
        this.inventory.returnDirtyToFacility({
          productId: item.product_id,
          quantity: item.actual_collect,
          jobId: job.id,
          laundryLocationId: laundryId,
          actorId: access.user.id,
          idempotencyKey: `intake:${job.id}:${item.product_id}`
        });
      }
      this.advanceJob(job, "dirty_received", { returned_at: nowIso() });
      return { ok: true, job: this.decorateJob(this.jobById(job.id)) };
    });
  }

  reconcileExchange(identity, jobId, idem = "") {
    const access = this.resolveAccess(identity);
    this.require(access, "linen.ops.manage");
    return this.withIdempotency(idem || `recon:${jobId}`, access, () => {
      const job = this.jobById(jobId);
      this.advanceJob(job, "reconciliation_completed", { reconciled_at: nowIso() });
      this.advanceJob(this.jobById(job.id), "completed", { completed_at: nowIso() });
      if (this.contractById(job.contract_id).status === "scheduled") {
        this.store.update("linen_lease_contracts", job.contract_id, { status: "active" });
      }
      this.notifications.record({
        type: "exchange.completed",
        audience: "customer",
        customer_id: job.customer_id,
        title: "Exchange completed",
        body: `${job.code} is complete.`,
        data: { job_id: job.id }
      });
      this.audit(access, "exchange.complete", "linen_exchange_job", job.id, job, { status: "completed" });
      return { ok: true, job: this.decorateJob(this.jobById(job.id)) };
    });
  }

  markException(identity, jobId, exception, notes = "", idem = "") {
    const access = this.resolveAccess(identity);
    this.require(access, "linen.ops.manage");
    if (!EXCHANGE_EXCEPTIONS.includes(exception)) throw new AeroError(400, "ERR-LEX-EXC", "Unknown exception.");
    return this.withIdempotency(idem, access, () => {
      const job = this.jobById(jobId);
      const status = exception === "cancelled" ? "cancelled" : job.status;
      this.store.update("linen_exchange_jobs", job.id, { exception, status, notes });
      return { ok: true, job: this.decorateJob(this.jobById(job.id)) };
    });
  }

  scanBag(identity, body = {}, idem = "") {
    const access = this.resolveAccess(identity);
    this.require(access, "linen.ops.scan_bag");
    return this.withIdempotency(idem || `bag:${body.code || body.id}`, access, () => {
      let bag = body.id
        ? this.store.find("linen_bags", (b) => b.id === body.id)
        : this.store.find("linen_bags", (b) => b.code === body.code);
      if (!bag) {
        bag = this.store.insert("linen_bags", {
          id: newId("bag"),
          code: body.code || this.nextCode("LB"),
          status: body.status || "clean",
          job_id: body.job_id || null,
          customer_id: body.customer_id || null,
          barcode: body.barcode || null,
          qr_code: body.qr_code || body.code || null
        });
      } else if (body.job_id) {
        bag = this.store.update("linen_bags", bag.id, { job_id: body.job_id, status: body.status || bag.status });
      }
      if (body.contents) {
        this.store.remove("linen_bag_contents", (c) => c.bag_id === bag.id);
        for (const line of body.contents) {
          this.store.insert("linen_bag_contents", {
            id: newId("bgc"),
            bag_id: bag.id,
            product_id: line.product_id,
            quantity: Number(line.quantity || 0)
          });
        }
      }
      if (body.job_id) {
        const existing = this.store.find("linen_exchange_bags", (x) => x.job_id === body.job_id && x.bag_id === bag.id);
        if (!existing) {
          this.store.insert("linen_exchange_bags", { id: newId("xbg"), job_id: body.job_id, bag_id: bag.id });
        }
      }
      return { ok: true, bag, contents: this.store.list("linen_bag_contents", (c) => c.bag_id === bag.id) };
    });
  }

  openDiscrepancy({ access, contract, job = null, productId, expected, actual, reason }) {
    const difference = Number(actual) - Number(expected);
    if (difference === 0) return null;
    const existing = job
      ? this.store.find(
          "linen_discrepancies",
          (d) => d.job_id === job.id && d.product_id === productId && d.reason === reason
        )
      : null;
    if (existing) return existing;
    const row = this.store.insert("linen_discrepancies", {
      id: newId("ld"),
      code: this.nextCode("LD"),
      customer_id: contract.customer_id,
      customer_location_id: contract.customer_location_id,
      contract_id: contract.id,
      job_id: job?.id || null,
      product_id: productId,
      expected_qty: expected,
      actual_qty: actual,
      difference,
      reason,
      status: "open",
      notes: ""
    });
    this.inventory.syncCustomerProjection(productId, contract.customer_location_id);
    this.notifications.record({
      type: Math.abs(difference) >= 10 ? "ops.large_discrepancy" : "exchange.discrepancy",
      audience: "admin",
      title: "Quantity discrepancy",
      body: `${row.code}: expected ${expected}, actual ${actual}.`,
      data: { discrepancy_id: row.id }
    });
    this.audit(access, "discrepancy.open", "linen_discrepancy", row.id, null, row);
    return row;
  }

  resolveDiscrepancy(identity, discrepancyId, body = {}, idem = "") {
    const access = this.resolveAccess(identity);
    this.require(access, "linen.discrepancy.resolve");
    return this.withIdempotency(idem, access, () => {
      const row = this.store.find("linen_discrepancies", (d) => d.id === discrepancyId);
      if (!row) throw new AeroError(404, "ERR-LD-404", "Discrepancy not found.");
      if (!DISCREPANCY_STATUSES.includes(body.status)) throw new AeroError(400, "ERR-LD-STATUS", "Unknown discrepancy status.");
      const updated = this.store.update("linen_discrepancies", row.id, {
        status: body.status,
        notes: body.notes || row.notes,
        resolved_by: access.user.id,
        resolved_at: nowIso()
      });
      if (body.status === "charge_approved" || body.status === "charged") {
        const contract = this.contractById(row.contract_id);
        const item = this.store.find(
          "linen_lease_contract_items",
          (i) => i.contract_id === contract.id && i.product_id === row.product_id
        );
        const qty = Math.abs(row.difference);
        this.createChargeInternal(access, {
          contract_id: contract.id,
          type: "lost_linen",
          amount_sen: qty * (item?.replacement_price_sen || 0),
          quantity: qty,
          source_type: "discrepancy",
          source_id: row.id,
          description: `Replacement for ${row.code}`
        });
        this.store.update("linen_discrepancies", row.id, { status: "charged" });
      }
      if (body.status === "found") {
        // Discrepancy is administrative; physical stock only moves if it was previously marked missing.
        const missingQty = this.store.getStock({
          product_id: row.product_id,
          bucket: "missing",
          location_id: this.demoIds().warehouse_id
        }).quantity;
        const restore = Math.min(Math.abs(row.difference), Number(missingQty || 0));
        if (restore > 0) {
          this.inventory.move({
            productId: row.product_id,
            quantity: restore,
            fromBucket: "missing",
            toBucket: "warehouse_clean",
            fromRefs: { location_id: this.demoIds().warehouse_id },
            toRefs: { location_id: this.demoIds().warehouse_id },
            reason: "found",
            notes: `Found after ${row.code}`,
            actorId: access.user.id
          });
        }
      }
      this.audit(access, "discrepancy.resolve", "linen_discrepancy", row.id, row, updated);
      return { ok: true, discrepancy: this.store.find("linen_discrepancies", (d) => d.id === row.id) };
    });
  }

  reportDamage(identity, body = {}, idem = "") {
    const access = this.resolveAccess(identity);
    const cap = access.user.role_name === ROLES.CUSTOMER ? "linen.request.create" : "linen.ops.manage";
    this.require(access, cap);
    return this.withIdempotency(idem, access, () => {
      const severity = body.severity || "chargeable";
      if (!DAMAGE_SEVERITIES.includes(severity)) throw new AeroError(400, "ERR-DMG-SEV", "Unknown damage severity.");
      const report = this.store.insert("linen_damage_reports", {
        id: newId("dmg"),
        contract_id: body.contract_id || null,
        job_id: body.job_id || null,
        customer_id: body.customer_id || null,
        customer_location_id: body.customer_location_id || null,
        product_id: body.product_id,
        quantity: Number(body.quantity || 1),
        damage_type: body.damage_type || "other",
        severity,
        chargeable: severity === "chargeable" || severity === "unrecoverable",
        photos: body.photos || [],
        notes: body.notes || "",
        status: "open"
      });
      if (body.move_inventory && body.from_bucket) {
        this.inventory.markDamaged({
          productId: body.product_id,
          quantity: report.quantity,
          fromBucket: body.from_bucket,
          refs: {
            location_id: body.location_id,
            customer_location_id: body.customer_location_id,
            vehicle_job_id: body.job_id
          },
          actorId: access.user.id,
          sourceType: "damage_report",
          sourceId: report.id,
          notes: body.notes
        });
      }
      this.audit(access, "damage.report", "linen_damage_report", report.id, null, report);
      return { ok: true, report };
    });
  }

  processLaundry(identity, body = {}, idem = "") {
    const access = this.resolveAccess(identity);
    this.require(access, "linen.laundry.process");
    return this.withIdempotency(idem, access, () => {
      const result = this.inventory.processLaundry({
        productId: body.product_id,
        quantity: body.quantity,
        fromStage: body.from_stage,
        locationId: body.location_id || this.demoIds().laundry_id,
        actorId: access.user.id,
        idempotencyKey: idem ? `${idem}:laundry` : ""
      });
      return { ok: true, ...result, snapshot: this.inventory.snapshotByProduct(body.product_id) };
    });
  }

  createChargeInternal(access, body) {
    if (!CHARGE_TYPES.includes(body.type)) throw new AeroError(400, "ERR-CHG-TYPE", "Unknown charge type.");
    const amount = sen(body.amount_sen);
    const charge = this.store.insert("linen_charges", {
      id: newId("chg"),
      code: this.nextCode("LCH"),
      contract_id: body.contract_id,
      customer_id: this.contractById(body.contract_id).customer_id,
      type: body.type,
      amount_sen: amount,
      quantity: Number(body.quantity || 1),
      description: body.description || body.type,
      source_type: body.source_type || null,
      source_id: body.source_id || null,
      billing_period_id: body.billing_period_id || null,
      status: "pending"
    });
    this.audit(access, "charge.create", "linen_charge", charge.id, null, charge);
    return charge;
  }

  generateRecurringCharges(identity, body = {}, idem = "") {
    const access = this.resolveAccess(identity);
    this.require(access, "linen.billing.manage");
    const periodStart = body.period_start || todayDateString().slice(0, 8) + "01";
    const periodEnd = body.period_end || periodStart;
    return this.withIdempotency(idem || `bill:${periodStart}:${periodEnd}`, access, () => {
      const created = [];
      const skipped = [];
      const contracts = this.store.list("linen_lease_contracts", (c) => ["active", "scheduled", "cancelling"].includes(c.status));
      for (const contract of contracts) {
        const existing = this.store.find(
          "linen_billing_periods",
          (p) => p.contract_id === contract.id && p.period_start === periodStart && p.period_end === periodEnd && p.type === "recurring_lease"
        );
        if (existing) {
          skipped.push({ contract_id: contract.id, reason: "duplicate" });
          continue;
        }
        const items = this.store.list("linen_lease_contract_items", (i) => i.contract_id === contract.id && i.is_active);
        const lines = items.map((item) => ({
          product_id: item.product_id,
          quantity: item.contracted_qty,
          unit_sen: item.unit_lease_price_sen,
          amount_sen: item.contracted_qty * item.unit_lease_price_sen
        }));
        const total = lines.reduce((sum, l) => sum + l.amount_sen, 0) + sen(contract.service_charge_sen);
        const period = this.store.insert("linen_billing_periods", {
          id: newId("per"),
          contract_id: contract.id,
          type: "recurring_lease",
          period_start: periodStart,
          period_end: periodEnd,
          status: "generated",
          total_sen: total
        });
        const charge = this.createChargeInternal(access, {
          contract_id: contract.id,
          type: "recurring_lease",
          amount_sen: total,
          billing_period_id: period.id,
          description: `Lease ${periodStart}–${periodEnd}`,
          source_type: "billing_period",
          source_id: period.id
        });
        created.push({ period, charge, lines });
        this.notifications.record({
          type: "payment.due",
          audience: "customer",
          customer_id: contract.customer_id,
          title: "Payment due",
          body: `Lease charge ${formatMoney(total)} is ready.`,
          data: { charge_id: charge.id }
        });
      }
      return { ok: true, created, skipped };
    });
  }

  createManualCharge(identity, body = {}, idem = "") {
    const access = this.resolveAccess(identity);
    this.require(access, "linen.billing.manage");
    return this.withIdempotency(idem, access, () => ({
      ok: true,
      charge: this.createChargeInternal(access, body)
    }));
  }

  applyCredit(identity, body = {}, idem = "") {
    const access = this.resolveAccess(identity);
    this.require(access, "linen.billing.manage");
    return this.withIdempotency(idem, access, () => {
      const credit = this.store.insert("credits", {
        id: newId("crd"),
        customer_id: body.customer_id,
        amount_sen: -Math.abs(sen(body.amount_sen)),
        reason: body.reason || "manual credit",
        created_by: access.user.id
      });
      const charge = this.createChargeInternal(access, {
        contract_id: body.contract_id,
        type: "credit",
        amount_sen: credit.amount_sen,
        description: credit.reason,
        source_type: "credit",
        source_id: credit.id
      });
      return { ok: true, credit, charge };
    });
  }

  createPaymentBatch(identity, body = {}, idem = "") {
    const access = this.resolveAccess(identity);
    this.require(access, "linen.payment.pay");
    return this.withIdempotency(idem, access, () => {
      const customerId = access.user.role_name === ROLES.CUSTOMER ? access.customer.id : body.customer_id;
      this.assertCustomerScope(access, customerId);
      const chargeIds = body.charge_ids || [];
      const charges = chargeIds.map((id) => {
        const charge = this.store.find("linen_charges", (c) => c.id === id);
        if (!charge || charge.customer_id !== customerId) throw new AeroError(404, "ERR-CHG-404", "Charge not found.");
        if (charge.status === "paid") throw new AeroError(409, "ERR-CHG-PAID", "Charge is already paid.");
        return charge;
      });
      if (!charges.length) throw new AeroError(400, "ERR-PAY-EMPTY", "Select at least one charge.");
      const amount = charges.reduce((sum, c) => sum + Number(c.amount_sen || 0), 0);
      if (amount <= 0) throw new AeroError(400, "ERR-PAY-AMOUNT", "Nothing to pay.");
      const batch = this.store.insert("payment_batches", {
        id: newId("pbat"),
        customer_id: customerId,
        amount_sen: amount,
        currency: "MYR",
        status: "pending",
        source: "linen_lease"
      });
      for (const charge of charges) {
        this.store.insert("payment_batch_items", {
          id: newId("pbi"),
          batch_id: batch.id,
          charge_id: charge.id,
          amount_sen: charge.amount_sen
        });
      }
      const payment = this.store.insert("payments", {
        id: newId("pay"),
        batch_id: batch.id,
        customer_id: customerId,
        amount_sen: amount,
        currency: "MYR",
        status: "pending",
        gateway: "eghl",
        payment_id: batch.id
      });
      const checkout = this.eghl.startPayment({
        paymentId: payment.payment_id,
        amountSen: amount,
        customerName: access.customer?.account_name || access.user.display_name,
        customerEmail: access.user.email,
        description: "AeroSparkle linen lease"
      });
      this.store.update("payments", payment.id, { checkout });
      return { ok: true, batch, payment, checkout, amount_label: formatMoney(amount) };
    });
  }

  handlePaymentCallback(payload = {}, idem = "") {
    this.ensureDemo();
    const verified = this.eghl.verifyCallback(payload);
    if (!verified.valid) throw new AeroError(400, "ERR-PAY-HASH", "Payment callback failed verification.");
    const key = idem || `eghl:${verified.payment_id}:${verified.txn_id}:${verified.status}`;
    const existing = this.store.find("payment_callbacks", (c) => c.idempotency_key === key);
    if (existing) {
      const payment = this.store.find("payments", (p) => p.payment_id === verified.payment_id);
      return { ok: true, duplicate: true, payment };
    }
    this.store.insert("payment_callbacks", {
      id: newId("pcb"),
      payment_id: verified.payment_id,
      txn_id: verified.txn_id,
      status: verified.status,
      payload,
      idempotency_key: key
    });
    const payment = this.store.find("payments", (p) => p.payment_id === verified.payment_id);
    if (!payment) throw new AeroError(404, "ERR-PAY-404", "Payment not found.");
    if (payment.status === "paid") return { ok: true, duplicate: true, payment };
    if (verified.amount_sen && verified.amount_sen !== payment.amount_sen) {
      throw new AeroError(409, "ERR-PAY-AMOUNT", "Callback amount does not match the server charge.");
    }
    if (!verified.success) {
      const failed = this.store.update("payments", payment.id, { status: "failed", txn_id: verified.txn_id });
      this.store.update("payment_batches", payment.batch_id, { status: "failed" });
      this.notifications.record({
        type: "payment.failed",
        audience: "customer",
        customer_id: payment.customer_id,
        title: "Payment failed",
        body: "Your linen lease payment did not go through.",
        data: { payment_id: payment.id }
      });
      return { ok: true, payment: failed };
    }
    const paid = this.store.update("payments", payment.id, { status: "paid", txn_id: verified.txn_id, paid_at: nowIso() });
    this.store.update("payment_batches", payment.batch_id, { status: "paid" });
    const items = this.store.list("payment_batch_items", (i) => i.batch_id === payment.batch_id);
    for (const item of items) {
      this.store.update("linen_charges", item.charge_id, { status: "paid", paid_at: nowIso() });
    }
    const receipt = this.store.insert("receipts", {
      id: newId("rcp"),
      payment_id: payment.id,
      customer_id: payment.customer_id,
      amount_sen: payment.amount_sen,
      number: this.nextCode("RCP"),
      issued_at: nowIso()
    });
    this.notifications.record({
      type: "payment.successful",
      audience: "customer",
      customer_id: payment.customer_id,
      title: "Payment successful",
      body: `Receipt ${receipt.number} · ${formatMoney(payment.amount_sen)}`,
      data: { payment_id: payment.id, receipt_id: receipt.id }
    });
    return { ok: true, payment: paid, receipt };
  }

  mockPay(identity, paymentId) {
    const access = this.resolveAccess(identity);
    this.require(access, "linen.payment.pay");
    const payment = this.store.find("payments", (p) => p.id === paymentId || p.payment_id === paymentId);
    if (!payment) throw new AeroError(404, "ERR-PAY-404", "Payment not found.");
    this.assertCustomerScope(access, payment.customer_id);
    return this.handlePaymentCallback({
      PaymentID: payment.payment_id,
      TxnID: `MOCK-${payment.payment_id}`,
      TxnStatus: "0",
      Amount: (payment.amount_sen / 100).toFixed(2),
      HashValue: this.eghl.callbackHash({ paymentId: payment.payment_id, amountSen: payment.amount_sen, status: "0" })
    });
  }

  customerOverview(identity) {
    const access = this.resolveAccess(identity);
    this.requireLinenLease(access);
    this.require(access, "linen.customer.view");
    const contracts = this.listContracts(identity).contracts.filter((c) => ["active", "scheduled", "paused", "cancelling"].includes(c.status));
    const balances = this.customerBalances(access);
    const upcoming = this.listExchanges(identity).jobs.filter((j) => !["completed", "cancelled"].includes(j.status));
    const confirmations = this.store.list(
      "handover_confirmations",
      (h) => h.customer_id === access.customer.id && h.status === "pending"
    );
    const charges = this.store.list("linen_charges", (c) => c.customer_id === access.customer.id);
    const outstanding = charges.filter((c) => c.status === "pending").reduce((sum, c) => sum + c.amount_sen, 0);
    return {
      ok: true,
      copy: CUSTOMER_COPY,
      contracts,
      balances,
      next_exchange: upcoming[0] || null,
      upcoming,
      outstanding_confirmations: confirmations,
      outstanding_sen: outstanding,
      outstanding_label: formatMoney(outstanding)
    };
  }

  customerBalances(access) {
    const locations = this.store.list("customer_locations", (l) => l.customer_id === access.customer.id);
    const rows = [];
    for (const location of locations) {
      const contracts = this.store.list(
        "linen_lease_contracts",
        (c) => c.customer_location_id === location.id && !["draft", "terminated", "completed"].includes(c.status)
      );
      for (const contract of contracts) {
        const items = this.store.list("linen_lease_contract_items", (i) => i.contract_id === contract.id && i.is_active);
        for (const item of items) {
          this.inventory.syncCustomerProjection(item.product_id, location.id);
          const bal = this.store.find(
            "linen_customer_balances",
            (b) => b.customer_location_id === location.id && b.product_id === item.product_id
          );
          const product = this.store.find("linen_products", (p) => p.id === item.product_id);
          rows.push({
            location_id: location.id,
            location_name: location.name,
            contract_id: contract.id,
            contract_code: contract.code,
            ...customerSafeBalance({
              ...(bal || {}),
              product_id: item.product_id,
              product_name: product?.name,
              sku: product?.sku,
              contracted_qty: item.contracted_qty,
              at_customer: bal?.at_customer || 0,
              in_transit_to_customer: bal?.in_transit_to_customer || 0,
              awaiting_collection: bal?.awaiting_collection || 0,
              missing: bal?.missing || 0,
              damaged: bal?.damaged || 0,
              variance: (bal?.at_customer || 0) - item.contracted_qty
            })
          });
        }
      }
    }
    return rows;
  }

  customerBilling(identity) {
    const access = this.resolveAccess(identity);
    this.requireLinenLease(access);
    this.require(access, "linen.billing.view");
    const charges = this.store.list("linen_charges", (c) => c.customer_id === access.customer.id);
    const payments = this.store.list("payments", (p) => p.customer_id === access.customer.id);
    const receipts = this.store.list("receipts", (r) => r.customer_id === access.customer.id);
    const credits = this.store.list("credits", (c) => c.customer_id === access.customer.id);
    return {
      ok: true,
      charges: charges.map((c) => ({ ...c, amount_label: formatMoney(c.amount_sen) })),
      payments: payments.map((p) => ({ ...p, amount_label: formatMoney(p.amount_sen) })),
      receipts: receipts.map((r) => ({ ...r, amount_label: formatMoney(r.amount_sen) })),
      credits
    };
  }

  createServiceRequest(identity, body = {}, idem = "") {
    const access = this.resolveAccess(identity);
    this.require(access, "linen.request.create");
    return this.withIdempotency(idem, access, () => {
      if (!REQUEST_TYPES.includes(body.type)) throw new AeroError(400, "ERR-REQ-TYPE", "Unknown service request type.");
      const request = this.store.insert("linen_service_requests", {
        id: newId("req"),
        customer_id: access.customer.id,
        contract_id: body.contract_id || null,
        type: body.type,
        status: "submitted",
        notes: body.notes || "",
        payload: body.payload || {}
      });
      this.audit(access, "request.create", "linen_service_request", request.id, null, request);
      return { ok: true, request };
    });
  }

  reviewServiceRequest(identity, requestId, body = {}, idem = "") {
    const access = this.resolveAccess(identity);
    this.require(access, "linen.contracts.manage");
    return this.withIdempotency(idem, access, () => {
      const request = this.store.find("linen_service_requests", (r) => r.id === requestId);
      if (!request) throw new AeroError(404, "ERR-REQ-404", "Service request not found.");
      const updated = this.store.update("linen_service_requests", request.id, {
        status: body.status || "approved",
        review_notes: body.notes || ""
      });
      return { ok: true, request: updated };
    });
  }

  adminDashboard(identity) {
    const access = this.resolveAccess(identity);
    this.require(access, "linen.admin.view");
    this.requireLinenLease(access);
    const snapshot = this.inventory.globalSnapshot();
    const contracts = this.store.list("linen_lease_contracts", (c) => c.status === "active" || c.status === "scheduled");
    const customers = new Set(contracts.map((c) => c.customer_id));
    const today = todayDateString();
    const jobs = this.store.list("linen_exchange_jobs", () => true);
    const charges = this.store.list("linen_charges", (c) => c.type === "recurring_lease" && c.status !== "void");
    const discrepancies = this.store.list("linen_discrepancies", (d) => !["resolved", "waived", "charged", "found"].includes(d.status));
    const shortages = jobs.filter((j) => j.allocation_status === "partially_allocated" || j.allocation_status === "not_allocated");
    return {
      ok: true,
      kpis: {
        active_lease_customers: customers.size,
        linen_units_owned: snapshot.owned,
        clean_inventory: snapshot.warehouse_clean,
        dirty_inventory: snapshot.at_laundry + snapshot.washing + snapshot.collected_dirty + snapshot.in_transit_from_customer,
        at_customers: snapshot.at_customer,
        in_transit: snapshot.in_transit,
        in_laundry: snapshot.at_laundry + snapshot.washing + snapshot.drying + snapshot.finishing + snapshot.qc,
        lost: snapshot.missing,
        damaged: snapshot.damaged,
        utilization_pct: snapshot.utilization_pct,
        exchanges_today: jobs.filter((j) => j.scheduled_date === today).length,
        exchanges_overdue: jobs.filter((j) => j.scheduled_date < today && !["completed", "cancelled"].includes(j.status)).length,
        inventory_shortages: shortages.length,
        unresolved_discrepancies: discrepancies.length,
        monthly_recurring_revenue_sen: charges.reduce((sum, c) => sum + c.amount_sen, 0)
      },
      snapshot
    };
  }

  reports(identity) {
    const access = this.resolveAccess(identity);
    this.require(access, "linen.reports.view");
    const snapshot = this.inventory.globalSnapshot();
    const products = this.store.list("linen_products", () => true).map((p) => {
      const snap = this.inventory.snapshotByProduct(p.id);
      const lost = snap.buckets.missing;
      const damaged = snap.buckets.damaged;
      const retired = snap.buckets.retired;
      return {
        id: p.id,
        sku: p.sku,
        name: p.name,
        owned: snap.owned,
        utilization_pct: snap.owned ? Math.round((snap.buckets.at_customer / snap.owned) * 1000) / 10 : 0,
        loss_rate_pct: snap.owned ? Math.round((lost / snap.owned) * 1000) / 10 : 0,
        damage_rate_pct: snap.owned ? Math.round((damaged / snap.owned) * 1000) / 10 : 0,
        retired,
        average_lifespan: null,
        replacement_requirement: lost + damaged
      };
    });
    const charges = this.store.list("linen_charges", () => true);
    const financial = {
      lease_revenue_sen: charges.filter((c) => c.type === "recurring_lease" && c.status === "paid").reduce((s, c) => s + c.amount_sen, 0),
      additional_revenue_sen: charges.filter((c) => ["additional_units", "emergency_exchange", "delivery_service"].includes(c.type) && c.status === "paid").reduce((s, c) => s + c.amount_sen, 0),
      replacement_charges_sen: charges.filter((c) => ["lost_linen", "damaged_linen"].includes(c.type) && c.status === "paid").reduce((s, c) => s + c.amount_sen, 0),
      outstanding_sen: charges.filter((c) => c.status === "pending").reduce((s, c) => s + c.amount_sen, 0),
      paid_sen: charges.filter((c) => c.status === "paid").reduce((s, c) => s + c.amount_sen, 0)
    };
    return { ok: true, inventory: snapshot, products, financial };
  }

  search(identity, query = {}) {
    const access = this.resolveAccess(identity);
    this.require(access, "linen.admin.view");
    const q = String(query.q || "").toLowerCase();
    if (!q) return { ok: true, results: [] };
    const results = [];
    for (const c of this.store.list("customers", (x) => `${x.account_name} ${x.phone}`.toLowerCase().includes(q))) {
      results.push({ type: "customer", id: c.id, label: c.account_name, phone: c.phone });
    }
    for (const c of this.store.list("linen_lease_contracts", (x) => x.code.toLowerCase().includes(q))) {
      results.push({ type: "contract", id: c.id, label: c.code });
    }
    for (const j of this.store.list("linen_exchange_jobs", (x) => x.code.toLowerCase().includes(q))) {
      results.push({ type: "exchange", id: j.id, label: j.code });
    }
    for (const p of this.store.list("linen_products", (x) => `${x.sku} ${x.name}`.toLowerCase().includes(q))) {
      results.push({ type: "product", id: p.id, label: `${p.sku} ${p.name}` });
    }
    for (const b of this.store.list("linen_bags", (x) => `${x.code} ${x.barcode || ""} ${x.qr_code || ""}`.toLowerCase().includes(q))) {
      results.push({ type: "bag", id: b.id, label: b.code });
    }
    return { ok: true, results };
  }

  attachEvidence(identity, body = {}) {
    const access = this.resolveAccess(identity);
    this.require(access, access.user.role_name === ROLES.CUSTOMER ? "linen.handover.respond" : "linen.ops.evidence");
    const attachment = this.store.insert("attachments", {
      id: newId("att"),
      entity_type: body.entity_type,
      entity_id: body.entity_id,
      content_type: body.content_type || "image/jpeg",
      data_base64: body.data_base64 || "",
      uploaded_by: access.user.id
    });
    return { ok: true, attachment: { id: attachment.id, content_type: attachment.content_type } };
  }

  seedLifecycleDemo(identity) {
    const access = this.resolveAccess(identity);
    this.require(access, "linen.admin.manage");
    return this.buildDemoLifecycle(access);
  }

  buildDemoLifecycle(access = { user: { id: "system", email: "system@aerosparkle.com" }, capabilities: ["*"] }) {
    this.ensureDemo();
    const ids = this.demoIds();
    const existing = this.store.find("linen_lease_contracts", (c) => c.customer_id === ids.customer_id);
    if (existing) return { ok: true, existing: true, contract: this.decorateContract(existing) };

    const created = this.createContract(access.identity || { email: "admin@aerosparkle.com" }, {
      customer_id: ids.customer_id,
      customer_location_id: ids.location_id,
      start_date: todayDateString(),
      billing_cycle: "monthly",
      service_frequency: "weekdays",
      preferred_weekdays: ["Monday", "Wednesday", "Friday"],
      preferred_time: "10:00",
      service_charge_sen: 0,
      deposit_required_sen: 50000,
      items: [
        { product_id: ids.products["BT-WHT-L-PREM"], contracted_qty: 500 },
        { product_id: ids.products["HT-WHT-M-STD"], contracted_qty: 300 },
        { product_id: ids.products["BM-WHT-STD"], contracted_qty: 200 }
      ]
    });
    const activated = this.activateContract({ email: "admin@aerosparkle.com" }, created.contract.id);
    return { ok: true, existing: false, ...activated };
  }

  handle(identity, method, path, body = {}, query = {}, headers = {}) {
    const idem = headers["idempotency-key"] || headers["Idempotency-Key"] || body.idempotency_key || "";
    const parts = String(path || "/").split("/").filter(Boolean);

    if (method === "GET" && path === "/session") return this.session(identity);
    if (method === "GET" && path === "/health") return { ok: true, service: "aerosparkle-linen-lease", feature: this.featureEnabled() };

    if (method === "GET" && path === "/linen/products") return this.listProducts(identity, query);
    if (method === "POST" && path === "/linen/products") return this.createProduct(identity, body, idem);
    if (method === "POST" && parts[0] === "linen" && parts[1] === "products" && parts[3] === "archive") {
      return this.archiveProduct(identity, parts[2], idem);
    }

    if (method === "GET" && path === "/linen/inventory") return this.listInventory(identity, query);
    if (method === "POST" && path === "/linen/inventory/receive") return this.receiveInventory(identity, body, idem);
    if (method === "POST" && path === "/linen/inventory/adjust") return this.adjustInventory(identity, body, idem);
    if (method === "POST" && path === "/linen/inventory/reverse") {
      const access = this.resolveAccess(identity);
      this.require(access, "linen.inventory.manage");
      return this.inventory.reverse(body.transaction_id, access.user.id, body.notes);
    }
    if (method === "POST" && path === "/linen/inventory/retire") {
      const access = this.resolveAccess(identity);
      this.require(access, "linen.inventory.manage");
      return this.inventory.retire({
        productId: body.product_id,
        quantity: body.quantity,
        fromBucket: body.from_bucket || "damaged",
        refs: { location_id: body.location_id || this.demoIds().warehouse_id },
        actorId: access.user.id,
        notes: body.notes,
        idempotencyKey: idem
      });
    }

    if (method === "GET" && path === "/linen/contracts") return this.listContracts(identity, query);
    if (method === "POST" && path === "/linen/contracts") return this.createContract(identity, body, idem);
    if (method === "GET" && parts[0] === "linen" && parts[1] === "contracts" && parts[2] && parts.length === 3) {
      return this.getContract(identity, parts[2]);
    }
    if (method === "POST" && parts[0] === "linen" && parts[1] === "contracts" && parts[3] === "items") {
      return this.addContractItem(identity, parts[2], body, idem);
    }
    if (method === "POST" && parts[0] === "linen" && parts[1] === "contracts" && parts[3] === "activate") {
      return this.activateContract(identity, parts[2], idem);
    }
    if (method === "POST" && parts[0] === "linen" && parts[1] === "contracts" && parts[3] === "pause") {
      return this.pauseContract(identity, parts[2], body, idem);
    }
    if (method === "POST" && parts[0] === "linen" && parts[1] === "contracts" && parts[3] === "resume") {
      return this.resumeContract(identity, parts[2], idem);
    }
    if (method === "POST" && parts[0] === "linen" && parts[1] === "contracts" && parts[3] === "quantity") {
      return this.changeContractQuantity(identity, parts[2], body, idem);
    }
    if (method === "POST" && parts[0] === "linen" && parts[1] === "contracts" && parts[3] === "cancel") {
      return this.beginCancellation(identity, parts[2], body, idem);
    }
    if (method === "POST" && parts[0] === "linen" && parts[1] === "contracts" && parts[3] === "close") {
      return this.completeCancellation(identity, parts[2], body, idem);
    }
    if (method === "POST" && path === "/linen/contract-items/price") return this.changeContractPrice(identity, body.item_id, body, idem);

    if (method === "GET" && path === "/linen/exchanges") return this.listExchanges(identity, query);
    if (method === "POST" && path === "/linen/exchanges") return this.createAdHocExchange(identity, body, idem);
    if (method === "POST" && path === "/linen/exchanges/generate") return this.generateScheduledJobs(identity, body, idem);
    if (method === "GET" && parts[0] === "linen" && parts[1] === "exchanges" && parts[2] && parts.length === 3) {
      return this.getExchange(identity, parts[2]);
    }
    if (method === "POST" && parts[0] === "linen" && parts[1] === "exchanges" && parts[3] === "allocate") {
      return this.allocateExchange(identity, parts[2], idem);
    }
    if (method === "POST" && parts[0] === "linen" && parts[1] === "exchanges" && parts[3] === "start") {
      return this.startExchange(identity, parts[2], body, idem);
    }
    if (method === "POST" && parts[0] === "linen" && parts[1] === "exchanges" && parts[3] === "arrive") {
      return this.arriveExchange(identity, parts[2], idem);
    }
    if (method === "POST" && parts[0] === "linen" && parts[1] === "exchanges" && parts[3] === "collect") {
      return this.recordCollection(identity, parts[2], body, idem);
    }
    if (method === "POST" && parts[0] === "linen" && parts[1] === "exchanges" && parts[3] === "deliver") {
      return this.recordDelivery(identity, parts[2], body, idem);
    }
    if (method === "POST" && parts[0] === "linen" && parts[1] === "exchanges" && parts[3] === "handover") {
      return this.requestHandoverConfirmation(identity, parts[2], body, idem);
    }
    if (method === "POST" && parts[0] === "linen" && parts[1] === "exchanges" && parts[3] === "return") {
      return this.returnToFacility(identity, parts[2], idem);
    }
    if (method === "POST" && parts[0] === "linen" && parts[1] === "exchanges" && parts[3] === "reconcile") {
      return this.reconcileExchange(identity, parts[2], idem);
    }
    if (method === "POST" && parts[0] === "linen" && parts[1] === "exchanges" && parts[3] === "exception") {
      return this.markException(identity, parts[2], body.exception, body.notes, idem);
    }

    if (method === "POST" && path === "/linen/bags/scan") return this.scanBag(identity, body, idem);
    if (method === "POST" && path === "/linen/handover/respond") return this.respondHandover(identity, body.confirmation_id, body, idem);
    if (method === "GET" && path === "/linen/discrepancies") {
      const access = this.resolveAccess(identity);
      this.require(access, "linen.admin.view");
      return { ok: true, discrepancies: this.store.list("linen_discrepancies", () => true) };
    }
    if (method === "POST" && parts[0] === "linen" && parts[1] === "discrepancies" && parts[3] === "resolve") {
      return this.resolveDiscrepancy(identity, parts[2], body, idem);
    }
    if (method === "POST" && path === "/linen/damage") return this.reportDamage(identity, body, idem);
    if (method === "POST" && path === "/linen/laundry/process") return this.processLaundry(identity, body, idem);

    if (method === "GET" && path === "/linen/me") return this.customerOverview(identity);
    if (method === "GET" && path === "/linen/me/billing") return this.customerBilling(identity);
    if (method === "POST" && path === "/linen/requests") return this.createServiceRequest(identity, body, idem);
    if (method === "POST" && parts[0] === "linen" && parts[1] === "requests" && parts[3] === "review") {
      return this.reviewServiceRequest(identity, parts[2], body, idem);
    }

    if (method === "POST" && path === "/linen/billing/generate") return this.generateRecurringCharges(identity, body, idem);
    if (method === "POST" && path === "/linen/charges") return this.createManualCharge(identity, body, idem);
    if (method === "POST" && path === "/linen/credits") return this.applyCredit(identity, body, idem);
    if (method === "POST" && path === "/payments/batches") return this.createPaymentBatch(identity, body, idem);
    if (method === "POST" && path === "/payments/callback") return this.handlePaymentCallback(body, idem);
    if (method === "POST" && path === "/payments/mock-pay") return this.mockPay(identity, body.payment_id);

    if (method === "GET" && path === "/linen/admin/dashboard") return this.adminDashboard(identity);
    if (method === "GET" && path === "/linen/reports") return this.reports(identity);
    if (method === "GET" && path === "/linen/search") return this.search(identity, query);
    if (method === "POST" && path === "/linen/attachments") return this.attachEvidence(identity, body);
    if (method === "POST" && path === "/linen/demo/lifecycle") return this.seedLifecycleDemo(identity);

    throw new AeroError(404, "ERR-HTTP-404", `No route for ${method} ${path}`);
  }
}
