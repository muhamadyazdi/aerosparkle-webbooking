import test from "node:test";
import assert from "node:assert/strict";
import { setup, activateDemoContract } from "./helpers.mjs";

test("customer cannot read another customer's contract", () => {
  const ctx = setup();
  const { contract } = activateDemoContract(ctx);
  assert.throws(() => ctx.service.getContract(ctx.other, contract.id), /own lease account|not enrolled|Missing capability/i);
});

test("unenrolled customer cannot open linen lease", () => {
  const ctx = setup();
  assert.throws(() => ctx.service.customerOverview(ctx.other), /not enrolled/i);
});

test("rider cannot access an unrelated assigned job", () => {
  const ctx = setup();
  const { contract } = activateDemoContract(ctx);
  const otherRider = ctx.store.insert("users", {
    id: "usr_other_rider",
    email: "rider2@aerosparkle.com",
    display_name: "Rider Two",
    role_name: "rider",
    is_active: true,
    password_hash: ctx.service.hashPassword("demo1234")
  });
  const job = ctx.service.createAdHocExchange(ctx.admin, {
    contract_id: contract.id,
    type: "emergency",
    scheduled_date: "2026-09-10",
    scheduled_time: "11:00",
    assigned_rider_id: ctx.ids.rider_id,
    items: []
  }).job;
  assert.throws(
    () => ctx.service.getExchange({ email: otherRider.email }, job.id),
    /not assigned/
  );
});

test("unauthorized user cannot adjust inventory", () => {
  const ctx = setup();
  assert.throws(
    () =>
      ctx.service.adjustInventory(ctx.hotel, {
        product_id: ctx.ids.products["BT-WHT-L-PREM"],
        quantity: 1,
        from_bucket: "warehouse_clean",
        to_bucket: "retired",
        notes: "nope"
      }),
    /Missing capability/
  );
  assert.throws(
    () =>
      ctx.service.adjustInventory(ctx.rider, {
        product_id: ctx.ids.products["BT-WHT-L-PREM"],
        quantity: 1,
        from_bucket: "warehouse_clean",
        to_bucket: "retired",
        notes: "nope"
      }),
    /Missing capability/
  );
});

test("customer cannot modify server-calculated prices", () => {
  const ctx = setup();
  const { contract } = activateDemoContract(ctx);
  assert.throws(
    () => ctx.service.changeContractPrice(ctx.hotel, contract.items[0].id, { unit_lease_price_sen: 1 }),
    /Missing capability/
  );
  assert.throws(
    () => ctx.service.createManualCharge(ctx.hotel, { contract_id: contract.id, type: "discount", amount_sen: -99999 }),
    /Missing capability/
  );
});

test("feature flag hides linen lease", () => {
  const ctx = setup();
  process.env.LINEN_LEASE_ENABLED = "false";
  try {
    assert.equal(ctx.service.featureEnabled(), false);
    assert.throws(() => ctx.service.customerOverview(ctx.hotel), /not enabled/i);
  } finally {
    process.env.LINEN_LEASE_ENABLED = "true";
  }
});
