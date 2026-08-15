import { getMemoryStore } from "../src/adapters/memory.mjs";
import { LinenLeaseService } from "../src/core/service.mjs";

const service = new LinenLeaseService(getMemoryStore());
service.ensureDemo();
const result = service.buildDemoLifecycle({
  user: { id: "system", email: "admin@aerosparkle.com" },
  capabilities: ["*"],
  identity: { email: "admin@aerosparkle.com" }
});
console.log(JSON.stringify({ ok: true, contract: result.contract?.code, initial: result.initial_delivery?.job?.code }, null, 2));
