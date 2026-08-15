import { NOTIFICATION_EVENTS, newId, nowIso } from "../core/model.mjs";

/**
 * OneSignal adapter. Production AeroSparkle already uses push notifications.
 * When credentials are missing, events are recorded in-process so tests and
 * demo flows stay deterministic and never spam real devices.
 */
export function createNotificationAdapter(store, env = process.env) {
  const appId = String(env.ONESIGNAL_APP_ID || "").trim();
  const apiKey = String(env.ONESIGNAL_REST_API_KEY || "").trim();
  const live = Boolean(appId && apiKey);

  function record(event) {
    if (!NOTIFICATION_EVENTS.includes(event.type)) {
      throw new Error(`Unknown notification event: ${event.type}`);
    }
    return store.insert("notifications", {
      id: newId("ntf"),
      type: event.type,
      audience: event.audience,
      user_id: event.user_id || null,
      customer_id: event.customer_id || null,
      title: event.title,
      body: event.body,
      data: event.data || {},
      channel: live ? "onesignal" : "in_process",
      status: "recorded",
      created_at: nowIso()
    });
  }

  async function send(event) {
    const row = record(event);
    if (!live) return { ok: true, delivered: false, notification: row };
    // Live send is intentionally not performed in this environment.
    return { ok: true, delivered: false, queued: true, notification: row };
  }

  return { live, send, record };
}
