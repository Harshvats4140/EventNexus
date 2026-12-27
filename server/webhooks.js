/**
 * EventNexus Outbound Webhook Dispatcher (Discord / Slack / Generic JSON)
 * Non-blocking, SSRF-guarded, 5-second timeout.
 */
const dns = require("dns").promises;
const net = require("net");
const https = require("https");

function isPublicAddress(address) {
  const value = String(address || "").toLowerCase().replace(/^\[|\]$/g, "");
  const family = net.isIP(value);
  if (family === 4) {
    const octets = value.split(".").map(Number);
    const [a, b, c] = octets;
    if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
    if (a === 100 && b >= 64 && b <= 127) return false;
    if (a === 169 && b === 254) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && (b === 168 || (b === 0 && c === 0) || (b === 0 && c === 2) || (b === 88 && c === 99) || (b === 168 && c === 0))) return false;
    if (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) return false;
    if (a === 203 && b === 0 && c === 113) return false;
    return true;
  }
  if (family === 6) {
    if (value.startsWith("::ffff:")) return isPublicAddress(value.slice(7));
    const first = Number.parseInt(value.split(":")[0] || "0", 16);
    // Only global unicast (2000::/3) is accepted. This excludes unspecified,
    // loopback, link-local, unique-local, multicast, and most special ranges.
    return first >= 0x2000 && first <= 0x3fff && !value.startsWith("2001:db8:");
  }
  return false;
}

function isSafeWebhookUrl(rawUrl) {
  try {
    const text = String(rawUrl || "").trim();
    if (!text || text.length > 500) return false;
    const u = new URL(text);
    if (u.protocol !== "https:" || u.username || u.password || u.port && Number(u.port) > 65535) return false;
    const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    if (!host || !host.includes(".") || /(^|\.)(localhost|local|internal|test|invalid|home\.arpa)$/.test(host)) return false;
    if (net.isIP(host)) return isPublicAddress(host);
    return /^[a-z0-9.-]+$/.test(host) && !host.startsWith(".") && !host.endsWith(".");
  } catch {
    return false;
  }
}

async function assertSafeWebhookDestination(rawUrl) {
  if (!isSafeWebhookUrl(rawUrl)) throw new Error("Webhook URL must be a valid public HTTPS URL.");
  const hostname = new URL(String(rawUrl).trim()).hostname.replace(/^\[|\]$/g, "");
  if (net.isIP(hostname)) return { address: hostname, family: net.isIP(hostname) };
  let addresses;
  try {
    addresses = await dns.lookup(hostname, { all: true, verbatim: true });
  } catch {
    throw new Error("Webhook host could not be resolved.");
  }
  if (!addresses.length || addresses.some(({ address }) => !isPublicAddress(address))) {
    throw new Error("Webhook host must resolve only to public IP addresses.");
  }
  return addresses[0];
}

function postWebhook(rawUrl, payload, destination) {
  return new Promise((resolve, reject) => {
    const url = new URL(rawUrl);
    const hostname = url.hostname.replace(/^\[|\]$/g, "");
    const request = https.request({
      hostname,
      port: Number(url.port) || 443,
      path: `${url.pathname}${url.search}`,
      method: "POST",
      servername: net.isIP(hostname) ? undefined : hostname,
      headers: { "Content-Type": "application/json", "User-Agent": "EventNexus-Webhook/2.0" },
      lookup: (_name, _options, callback) => callback(null, destination.address, destination.family)
    }, (response) => {
      response.resume();
      resolve({ ok: response.statusCode >= 200 && response.statusCode < 300, status: response.statusCode });
    });
    request.setTimeout(5000, () => request.destroy(new Error("Webhook request timed out.")));
    request.on("error", reject);
    request.end(payload);
  });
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
  const destination = await assertSafeWebhookDestination(hook.url);
  const body = formatWebhookPayload(hook.channel_type || "generic", eventType, title, summary, fields);
  return postWebhook(hook.url, JSON.stringify(body), destination);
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
  assertSafeWebhookDestination,
  formatWebhookPayload,
  sendSingleWebhook,
  dispatchEventWebhooks
};
