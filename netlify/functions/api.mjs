import { getMemoryStore } from "../../src/adapters/memory.mjs";
import { asAeroError } from "../../src/core/errors.mjs";
import { identityFromRequest } from "../../src/core/identity.mjs";
import { LinenLeaseService } from "../../src/core/service.mjs";

const service = new LinenLeaseService(getMemoryStore());
service.ensureDemo();
service.buildDemoLifecycle({
  user: { id: "system", email: "admin@aerosparkle.com" },
  capabilities: ["*"],
  identity: { email: "admin@aerosparkle.com" }
});

export default async (req) => {
  try {
    const url = new URL(req.url);
    const apiPath = url.pathname.replace(/^\/api/, "").replace(/\/$/, "") || "/";
    const method = req.method || "GET";
    if (method === "OPTIONS") return new Response(null, { status: 204 });
    if (method === "GET" && apiPath === "/health") {
      return Response.json({ ok: true, service: "aerosparkle-linen-lease" });
    }
    const body = method === "GET" || method === "HEAD" ? {} : await req.json().catch(() => ({}));
    const headers = Object.fromEntries(req.headers.entries());
    const query = Object.fromEntries(url.searchParams.entries());
    if (method === "POST" && apiPath === "/auth/local") return Response.json(service.login(body));
    if (method === "POST" && apiPath === "/payments/callback") {
      return Response.json(service.handlePaymentCallback(body, headers["idempotency-key"] || ""));
    }
    const identity = identityFromRequest({ headers, queryStringParameters: query });
    return Response.json(service.handle(identity, method, apiPath, body, query, headers));
  } catch (error) {
    const aero = asAeroError(error);
    return Response.json(aero.toJSON(), { status: aero.status || 500 });
  }
};
