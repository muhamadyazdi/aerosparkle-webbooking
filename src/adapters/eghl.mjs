import { createHash } from "node:crypto";

/**
 * eGHL Payment Gateway adapter.
 *
 * Production AeroSparkle already takes payments through eGHL (webview).
 * This adapter matches that contract: server-authoritative amount, merchant
 * hash, and idempotent callback handling. When merchant credentials are
 * absent the adapter runs in mock mode for demo and tests.
 */
export function createEghlAdapter(env = process.env) {
  const merchantCode = String(env.EGHL_MERCHANT_CODE || "").trim();
  const password = String(env.EGHL_MERCHANT_PASSWORD || "").trim();
  const currency = env.EGHL_CURRENCY || "MYR";
  const paymentUrl = env.EGHL_PAYMENT_URL || "https://pay.e-ghl.com/IPGSG/Payment.aspx";
  const mock = !merchantCode || !password;

  function amountString(senAmount) {
    return (Number(senAmount) / 100).toFixed(2);
  }

  function hashPayload(parts) {
    const raw = parts.join("");
    return createHash("sha256").update(raw).digest("hex").toUpperCase();
  }

  function requestHash({ paymentId, amountSen }) {
    if (mock) return `MOCK-${paymentId}`;
    return hashPayload([password, merchantCode, paymentId, amountString(amountSen), currency]);
  }

  function callbackHash({ paymentId, amountSen, status }) {
    if (mock) return `MOCK-CB-${paymentId}-${status}`;
    return hashPayload([password, merchantCode, paymentId, amountString(amountSen), currency, status]);
  }

  function startPayment({ paymentId, amountSen, customerName, customerEmail, description, returnUrl, callbackUrl }) {
    const amount = amountString(amountSen);
    const hash = requestHash({ paymentId, amountSen });
    return {
      mock,
      gateway: "eghl",
      payment_url: mock ? "/pay/mock" : paymentUrl,
      fields: {
        TransactionType: "SALE",
        PymtMethod: "ANY",
        ServiceID: merchantCode || "MOCK",
        PaymentID: paymentId,
        OrderNumber: paymentId,
        PaymentDesc: description || "AeroSparkle linen lease",
        MerchantReturnURL: returnUrl || env.EGHL_RETURN_URL || "",
        MerchantCallbackURL: callbackUrl || env.EGHL_CALLBACK_URL || "",
        Amount: amount,
        CurrencyCode: currency,
        CustIP: "127.0.0.1",
        CustName: customerName || "AeroSparkle customer",
        CustEmail: customerEmail || "",
        CustPhone: "",
        HashValue: hash
      }
    };
  }

  function verifyCallback(payload = {}) {
    const paymentId = String(payload.PaymentID || payload.payment_id || "");
    const status = String(payload.TxnStatus ?? payload.status ?? "");
    const amountSen = Math.round(Number(payload.Amount || payload.amount || 0) * 100);
    const provided = String(payload.HashValue || payload.hash || "");
    const expected = callbackHash({ paymentId, amountSen, status });
    const valid = mock ? Boolean(paymentId) : provided.toUpperCase() === expected;
    return {
      valid,
      mock,
      payment_id: paymentId,
      txn_id: payload.TxnID || payload.txn_id || paymentId,
      status,
      amount_sen: amountSen,
      success: String(status) === "0" || String(status).toLowerCase() === "paid"
    };
  }

  return { mock, startPayment, verifyCallback, requestHash, callbackHash, amountString };
}
