/**
 * EventNexus Outbound Webhook Dispatcher (Discord / Slack / Generic JSON)
 * Non-blocking, SSRF-guarded, 5-second timeout.
 */

function isSafeWebhookUrl(rawUrl) {
  try {
    const u = new URL(String(rawUrl || "").trim());
    if (u.protocol !== "https:" && u.protocol !== "http:") return false;
    const host = u.hostname.toLowerCase();
    if (host === "localhost" || host === "127.0.0.1" || host === "0.0.0.0" || host.startsWith("169.254.")) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function formatWebhookPayload(channelType, eventType, title, summary, fields = {}) {
  const fieldPairs = Object.entries(fields).map(([k, v]) => ({
    name: k,
    value: String(v ?? "-"),
    inline: true
  }));

  if (channelType === "discord") {
    return {
      username: "EventNexus • Ascent Circle",
      embeds: [
        {
          title,
          description: summary,
          color: 0x4f46e5,
          fields: fieldPairs,
          footer: { text: `EventNexus (${eventType}) • Powered by Ascent Circle` },
          timestamp: new Date().toISOString()
        }
      ]
    };
  }

  if (channelType === "slack") {
    const lines = fieldPairs.map((f) => `*${f.name}:* ${f.value}`).join("\n");
    return {
      text: `${title} — ${summary}`,
      blocks: [
        { type: "header", text: { type: "plain_text", text: title } },
        { type: "section", text: { type: "mrkdwn", text: `${summary}${lines ? `\n\n${lines}` : ""}` } },
        { type: "context", elements: [{ type: "mrkdwn", text: `EventNexus • Powered by Ascent Circle • \`${eventType}\`` }] }
      ]
    };
  }

  return {
    source: "eventnexus",
    powered_by: "Ascent Circle",
    event: eventType,
    title,
    summary,
    data: fields,
    timestamp: new Date().toISOString()
  };
}

async function sendSingleWebhook(hook, eventType, title, summary, fields = {}) {
  if (!isSafeWebhookUrl(hook.url)) {
    throw new Error("Webhook URL must be a valid public http(s) URL.");
  }
  const body = formatWebhookPayload(hook.channel_type || "generic", eventType, title, summary, fields);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(hook.url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "User-Agent": "EventNexus-Webhook/2.0" },
      body: JSON.stringify(body),
      signal: controller.signal
    });
    return { ok: res.ok, status: res.status };
  } finally {
    clearTimeout(timer);
  }
}

async function dispatchEventWebhooks(db, eventType, title, summary, fields = {}) {
  try {
    const [hooks] = await db.query("SELECT * FROM webhooks WHERE active = 1");
    for (const h of hooks) {
      const subscribed = String(h.events_csv || "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      if (subscribed.length > 0 && !subscribed.includes(eventType) && !subscribed.includes("*")) continue;
      sendSingleWebhook(h, eventType, title, summary, fields).catch((err) => {
        console.error(`[webhook] Delivery failed (${h.name}):`, err.message);
      });
    }
  } catch (err) {
    console.error("[webhook] Query error:", err.message);
  }
}

module.exports = {
  isSafeWebhookUrl,
  formatWebhookPayload,
  sendSingleWebhook,
  dispatchEventWebhooks
};
