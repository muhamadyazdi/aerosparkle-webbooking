import { createMemoryStore } from "../src/core/memoryStore.mjs";
import { LinenLeaseService } from "../src/core/service.mjs";

export function setup() {
  const store = createMemoryStore();
  const service = new LinenLeaseService(store);
  service.ensureDemo();
  const ids = service.demoIds();
  const admin = { email: "admin@aerosparkle.com" };
  const finance = { email: "finance@aerosparkle.com" };
  const rider = { email: "rider@aerosparkle.com" };
  const laundry = { email: "laundry@aerosparkle.com" };
  const hotel = { email: "hotel@demo.aerosparkle.com" };
  const other = { email: "other@demo.aerosparkle.com" };
  return { store, service, ids, admin, finance, rider, laundry, hotel, other };
}

export function activateDemoContract(ctx) {
  return ctx.service.buildDemoLifecycle({
    user: { id: "system", email: "admin@aerosparkle.com" },
    capabilities: ["*"],
    identity: ctx.admin
  });
}

export function productId(ctx, sku = "BT-WHT-L-PREM") {
  return ctx.ids.products[sku];
}

export function runInitialDelivery(ctx, jobId, quantities = null) {
  const { service, admin, rider } = ctx;
  const job = service.getExchange(admin, jobId).job;
  service.allocateExchange(admin, jobId);
  service.startExchange(rider, jobId, {});
  service.arriveExchange(rider, jobId);
  const items = job.items.map((item) => ({
    product_id: item.product_id,
    quantity: quantities?.[item.sku] ?? item.expected_deliver
  }));
  service.recordDelivery(rider, jobId, { items });
  const handover = service.requestHandoverConfirmation(rider, jobId, { notes: "left at loading bay" });
  service.returnToFacility(rider, jobId);
  service.reconcileExchange(admin, jobId);
  return handover;
}
