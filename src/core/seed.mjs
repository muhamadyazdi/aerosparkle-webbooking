import { randomBytes, scryptSync } from "node:crypto";
import { FEATURE_LINEN_LEASE, ROLES, newId, nowIso, todayDateString } from "./model.mjs";

function hashPassword(password) {
  const salt = randomBytes(16).toString("hex");
  const digest = scryptSync(String(password), salt, 32).toString("hex");
  return `${salt}:${digest}`;
}

function code(store, prefix, width = 6) {
  const n = store.nextSequence(prefix);
  return `${prefix}-${String(n).padStart(width, "0")}`;
}

const PRODUCTS = [
  { sku: "BT-WHT-L-PREM", name: "Bath Towel", category: "towels", size: "Large", colour: "White", grade: "Premium", lease: 180, replace: 2500, damage: 1800 },
  { sku: "HT-WHT-M-STD", name: "Hand Towel", category: "towels", size: "Medium", colour: "White", grade: "Standard", lease: 90, replace: 1200, damage: 800 },
  { sku: "FT-WHT-S-STD", name: "Face Towel", category: "towels", size: "Small", colour: "White", grade: "Standard", lease: 50, replace: 600, damage: 400 },
  { sku: "BM-WHT-STD", name: "Bath Mat", category: "bath", size: "Standard", colour: "White", grade: "Standard", lease: 140, replace: 1800, damage: 1200 },
  { sku: "BS-WHT-Q-PREM", name: "Bedsheet", category: "bedding", size: "Queen", colour: "White", grade: "Premium", lease: 220, replace: 3500, damage: 2500 },
  { sku: "PC-WHT-STD", name: "Pillowcase", category: "bedding", size: "Standard", colour: "White", grade: "Standard", lease: 70, replace: 900, damage: 600 },
  { sku: "DC-WHT-Q-PREM", name: "Duvet Cover", category: "bedding", size: "Queen", colour: "White", grade: "Premium", lease: 280, replace: 4500, damage: 3200 },
  { sku: "TL-WHT-STD", name: "Table Linen", category: "table", size: "Standard", colour: "White", grade: "Standard", lease: 160, replace: 2200, damage: 1500 },
  { sku: "NP-WHT-STD", name: "Napkin", category: "table", size: "Standard", colour: "White", grade: "Standard", lease: 40, replace: 400, damage: 250 }
];

export function seedDemo(store, inventory) {
  if (store.find("settings", (s) => s.key === "seeded")) return { ok: true, existing: true };

  store.insert("settings", { id: newId("set"), key: "seeded", value: true });
  store.insert("feature_flags", {
    id: newId("ff"),
    key: FEATURE_LINEN_LEASE,
    enabled: process.env.LINEN_LEASE_ENABLED !== "false",
    created_at: nowIso()
  });

  const warehouse = store.insert("linen_inventory_locations", {
    id: newId("loc"),
    code: "WH-HQ",
    name: "AeroSparkle HQ Warehouse",
    kind: "warehouse",
    is_active: true
  });
  const laundry = store.insert("linen_inventory_locations", {
    id: newId("loc"),
    code: "LAU-HQ",
    name: "AeroSparkle Laundry Plant",
    kind: "laundry",
    is_active: true
  });

  const categories = {
    towels: store.insert("linen_product_categories", { id: newId("cat"), code: "towels", name: "Towels", is_active: true }),
    bath: store.insert("linen_product_categories", { id: newId("cat"), code: "bath", name: "Bath", is_active: true }),
    bedding: store.insert("linen_product_categories", { id: newId("cat"), code: "bedding", name: "Bedding", is_active: true }),
    table: store.insert("linen_product_categories", { id: newId("cat"), code: "table", name: "Table linen", is_active: true }),
    other: store.insert("linen_product_categories", { id: newId("cat"), code: "other", name: "Other textiles", is_active: true })
  };

  const products = {};
  for (const spec of PRODUCTS) {
    const product = store.insert("linen_products", {
      id: newId("prd"),
      code: code(store, "LP"),
      sku: spec.sku,
      name: spec.name,
      category_id: categories[spec.category].id,
      size: spec.size,
      colour: spec.colour,
      grade: spec.grade,
      default_lease_price_sen: spec.lease,
      replacement_price_sen: spec.replace,
      damage_price_sen: spec.damage,
      is_active: true
    });
    products[spec.sku] = product;
    inventory.receiveStock({
      productId: product.id,
      quantity: spec.sku.startsWith("BT") ? 2000 : spec.sku.startsWith("HT") ? 1200 : spec.sku.startsWith("BM") ? 800 : 600,
      toRefs: { location_id: warehouse.id },
      reason: "receive_purchase",
      notes: "Opening warehouse stock",
      actorId: "system"
    });
  }

  const password = hashPassword("demo1234");
  const users = {
    admin: store.insert("users", {
      id: newId("usr"),
      email: "admin@aerosparkle.com",
      display_name: "AeroSparkle Admin",
      role_name: ROLES.ADMIN,
      is_active: true,
      is_superadmin: true,
      password_hash: password
    }),
    finance: store.insert("users", {
      id: newId("usr"),
      email: "finance@aerosparkle.com",
      display_name: "Finance",
      role_name: ROLES.FINANCE,
      is_active: true,
      password_hash: password
    }),
    rider: store.insert("users", {
      id: newId("usr"),
      email: "rider@aerosparkle.com",
      display_name: "Rider Aisyah",
      role_name: ROLES.RIDER,
      is_active: true,
      password_hash: password
    }),
    laundry: store.insert("users", {
      id: newId("usr"),
      email: "laundry@aerosparkle.com",
      display_name: "Laundry Plant",
      role_name: ROLES.LAUNDRY,
      is_active: true,
      password_hash: password
    }),
    hotel: store.insert("users", {
      id: newId("usr"),
      email: "hotel@demo.aerosparkle.com",
      display_name: "Demo Hotel KLCC",
      role_name: ROLES.CUSTOMER,
      is_active: true,
      password_hash: password
    }),
    outsider: store.insert("users", {
      id: newId("usr"),
      email: "other@demo.aerosparkle.com",
      display_name: "Other Customer",
      role_name: ROLES.CUSTOMER,
      is_active: true,
      password_hash: password
    })
  };

  const hotel = store.insert("customers", {
    id: newId("cus"),
    user_id: users.hotel.id,
    account_name: "Demo Hotel Group ABC",
    phone: "+60123456789",
    linen_lease_eligible: true,
    is_active: true
  });
  store.update("users", users.hotel.id, { customer_id: hotel.id });

  const other = store.insert("customers", {
    id: newId("cus"),
    user_id: users.outsider.id,
    account_name: "Other Customer Sdn Bhd",
    phone: "+60129876543",
    linen_lease_eligible: false,
    is_active: true
  });
  store.update("users", users.outsider.id, { customer_id: other.id });

  const klcc = store.insert("customer_locations", {
    id: newId("cloc"),
    customer_id: hotel.id,
    name: "KLCC",
    address_line: "Jalan Ampang, Kuala Lumpur",
    city: "Kuala Lumpur",
    postcode: "50450",
    is_active: true
  });
  store.insert("customer_locations", {
    id: newId("cloc"),
    customer_id: hotel.id,
    name: "Bukit Bintang",
    address_line: "Jalan Bukit Bintang, Kuala Lumpur",
    city: "Kuala Lumpur",
    postcode: "55100",
    is_active: true
  });

  store.insert("settings", {
    id: newId("set"),
    key: "demo_ids",
    value: {
      warehouse_id: warehouse.id,
      laundry_id: laundry.id,
      customer_id: hotel.id,
      location_id: klcc.id,
      admin_id: users.admin.id,
      rider_id: users.rider.id,
      products: Object.fromEntries(Object.entries(products).map(([sku, p]) => [sku, p.id]))
    }
  });

  return {
    ok: true,
    existing: false,
    warehouse,
    laundry,
    products,
    users,
    hotel,
    klcc,
    today: todayDateString()
  };
}
