import { AeroError } from "./errors.mjs";

export function identityFromRequest(event) {
  const localEmail = String(process.env.AEROSPARKLE_LOCAL_DEV_EMAIL || "").trim().toLowerCase();
  const authHeader = String(event.headers?.authorization || event.headers?.Authorization || "");
  const bearer = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";

  if (bearer.startsWith("local:")) {
    return {
      email: bearer.slice(6).toLowerCase(),
      sub: `local:${bearer.slice(6).toLowerCase()}`,
      source: "local-bearer"
    };
  }

  if (localEmail && process.env.NODE_ENV !== "production") {
    const headerEmail = String(
      event.headers?.["x-aerosparkle-dev-email"] || event.headers?.["X-Aerosparkle-Dev-Email"] || ""
    )
      .trim()
      .toLowerCase();
    if (headerEmail) {
      return { email: headerEmail, sub: `dev:${headerEmail}`, source: "dev-header" };
    }
    if (!bearer) {
      return { email: localEmail, sub: `dev:${localEmail}`, source: "dev-env" };
    }
  }

  if (bearer && bearer.includes("@")) {
    return { email: bearer.toLowerCase(), sub: `token:${bearer.toLowerCase()}`, source: "email-bearer" };
  }

  throw new AeroError(401, "ERR-AUTH-001", "Sign in is required.");
}

export function idempotencyKeyFrom(headers = {}, body = {}) {
  return String(headers["idempotency-key"] || headers["Idempotency-Key"] || body.idempotency_key || "").trim();
}
