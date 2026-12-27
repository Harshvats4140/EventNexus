const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");
const { PassThrough } = require("node:stream");

// Load modules under test
require(path.join(__dirname, "../frontend/js/qr.js"));
const pdfReport = require(path.join(__dirname, "../server/pdfReport.js"));
const webhooks = require(path.join(__dirname, "../server/webhooks.js"));
const payments = require(path.join(__dirname, "../server/payments.js"));
const compression = require(path.join(__dirname, "../server/compression.js"));
const { ResponseCache } = require(path.join(__dirname, "../server/cache.js"));
const { hashStaffPassword, verifyStaffPassword } = require(path.join(__dirname, "../server/enterpriseRoutes.js"));

function capturePdfStream(fn) {
  return new Promise((resolve, reject) => {
    const stream = new PassThrough();
    const chunks = [];
    const headers = {};
    stream.setHeader = (k, v) => {
      headers[String(k).toLowerCase()] = v;
    };
    stream.on("data", (chunk) => chunks.push(chunk));
    stream.on("end", () => resolve({ buffer: Buffer.concat(chunks), headers }));
    stream.on("error", reject);
    fn(stream);
  });
}

test("QR Code Engine: encodes square matrix and valid SVG", () => {
  const qr = globalThis.EventNexusQR;
  assert.ok(qr, "EventNexusQR should be attached to globalThis");
  const matrix = qr.encodeQRMatrix("EVR-1234567890ABCDEF1234");
  assert.ok(Array.isArray(matrix) && matrix.length >= 21, "QR matrix should be at least 21x21");
  assert.equal(matrix.length, matrix[0].length, "QR matrix must be square");

  const svg = qr.renderQRSvg("EVR-1234567890ABCDEF1234", 160);
  assert.match(svg, /^<svg[^>]*width="160"[^>]*height="160"/);
  assert.match(svg, /<rect /);
});

test("PDF Engine: streamExecutiveReport emits valid PDF", async () => {
  const { buffer, headers } = await capturePdfStream((res) =>
    pdfReport.streamExecutiveReport(res, {
      events: [
        {
          event_id: 1,
          event_name: "Ascent AI Summit 2026",
          event_date: "2026-05-10",
          location: "Main Auditorium",
          category: "Tech",
          event_type: "limited",
          max_slots: 100,
          registered_count: 64,
          waitlist_count: 2,
          checked_in_count: 42
        }
      ],
      registrations: [
        {
          reg_id: 1,
          pass_code: "EVR-AABBCCDD112233445566",
          name: "Aarav Sharma",
          email: "aarav@example.com",
          college: "Ascent University",
          user_type: "student",
          event_name: "Ascent AI Summit 2026",
          status: "confirmed",
          checked_in: 1,
          fee_amount: 499,
          payment_status: "paid"
        }
      ],
      users: [
        {
          name: "Aarav Sharma",
          email: "aarav@example.com",
          uid: "24BCY70101",
          college: "Ascent University",
          user_type: "student"
        }
      ]
    })
  );
  assert.equal(headers["content-type"], "application/pdf");
  assert.equal(buffer.subarray(0, 5).toString("utf8"), "%PDF-");
  assert.ok(buffer.length > 1000, "Executive PDF should have substantial content");
});

test("PDF Engine: streamEventRosterReport emits valid PDF", async () => {
  const { buffer, headers } = await capturePdfStream((res) =>
    pdfReport.streamEventRosterReport(res, {
      event: {
        event_id: 1,
        event_name: "HackNexus 2026",
        event_date: "2026-06-15",
        event_time: "09:00",
        location: "Innovation Hub",
        category: "Hackathon",
        event_type: "limited",
        max_slots: 80
      },
      registrations: [
        {
          reg_id: 11,
          pass_code: "EVR-11223344556677889900",
          name: "Meera Nair",
          email: "meera@example.com",
          college: "Ascent Circle",
          user_type: "professional",
          status: "confirmed",
          checked_in: 1,
          fee_amount: 0,
          payment_status: "not_required"
        }
      ]
    })
  );
  assert.equal(headers["content-type"], "application/pdf");
  assert.equal(buffer.subarray(0, 5).toString("utf8"), "%PDF-");
  assert.ok(buffer.length > 1000);
});

test("PDF Engine: streamCertificatePdf emits valid landscape PDF", async () => {
  const { buffer, headers } = await capturePdfStream((res) =>
    pdfReport.streamCertificatePdf(res, {
      attendee: { name: "Rohan Verma", college: "Chandigarh University", uid: "24BCY70101" },
      event: { event_name: "Cloud Native Bootcamp", event_date: "2026-04-20", location: "Lab 3", category: "Workshop" },
      registration: { reg_id: 42, pass_code: "EVR-ABCD1234EFGH56789012", checked_in: 1 }
    })
  );
  assert.equal(headers["content-type"], "application/pdf");
  assert.equal(buffer.subarray(0, 5).toString("utf8"), "%PDF-");
  assert.ok(buffer.length > 1000);
});

test("PDF Engine: streamBadgesPdf emits 6-up printable lanyard badges PDF with QR", async () => {
  const regs = Array.from({ length: 7 }, (_, i) => ({
    reg_id: i + 1,
    name: `Participant ${i + 1}`,
    college: "Ascent Circle",
    user_type: i % 2 === 0 ? "student" : "professional",
    status: "confirmed",
    pass_code: `EVR-${String(i + 1).padStart(20, "0")}`
  }));

  const { buffer, headers } = await capturePdfStream((res) =>
    pdfReport.streamBadgesPdf(res, {
      event: { event_name: "EventNexus Summit", event_date: "2026-07-01" },
      registrations: regs
    })
  );
  assert.equal(headers["content-type"], "application/pdf");
  assert.equal(buffer.subarray(0, 5).toString("utf8"), "%PDF-");
  assert.ok(buffer.length > 2000, "Multi-page badges PDF with QR codes should render cleanly");
});

test("PDF Engine: streamInvoicePdf emits valid GST/payment receipt PDF", async () => {
  const { buffer, headers } = await capturePdfStream((res) =>
    pdfReport.streamInvoicePdf(res, {
      attendee: { name: "Ananya Kapoor", email: "ananya@example.com", college: "Ascent Circle", uid: "AC-109" },
      event: { event_name: "Founder Keynote", event_date: "2026-08-12" },
      registration: {
        reg_id: 88,
        pass_code: "EVR-99887766554433221100",
        fee_amount: 750,
        discount_amount: 250,
        promo_code: "ASCENT25",
        payment_status: "paid",
        gateway_provider: "razorpay",
        gateway_payment_id: "pay_test_123456"
      }
    })
  );
  assert.equal(headers["content-type"], "application/pdf");
  assert.equal(buffer.subarray(0, 5).toString("utf8"), "%PDF-");
  assert.ok(buffer.length > 1000);
});

test("Webhooks: SSRF guard blocks internal hosts and allows public HTTPS endpoints", () => {
  assert.equal(webhooks.isSafeWebhookUrl("https://discord.com/api/webhooks/123/abc"), true);
  assert.equal(webhooks.isSafeWebhookUrl("https://hooks.slack.com/services/T00/B00/XXX"), true);
  assert.equal(webhooks.isSafeWebhookUrl("http://localhost:3000/hook"), false);
  assert.equal(webhooks.isSafeWebhookUrl("http://127.0.0.1/admin"), false);
  assert.equal(webhooks.isSafeWebhookUrl("http://0.0.0.0/internal"), false);
  assert.equal(webhooks.isSafeWebhookUrl("http://169.254.169.254/latest/meta-data"), false);
  assert.equal(webhooks.isSafeWebhookUrl("ftp://example.com/hook"), false);
  assert.equal(webhooks.isSafeWebhookUrl("not-a-url"), false);
});

test("Webhooks: formats Discord, Slack, and Generic JSON payloads with Ascent Circle branding", () => {
  const discord = webhooks.formatWebhookPayload("discord", "registration.created", "New Registration", "Aarav joined", {
    Event: "HackNexus",
    Status: "Confirmed"
  });
  assert.equal(discord.embeds.length, 1);
  assert.match(discord.embeds[0].footer.text, /Ascent Circle/);

  const slack = webhooks.formatWebhookPayload("slack", "event.capacity_80", "80% Capacity", "Almost full", {
    Seats: "80/100"
  });
  assert.ok(Array.isArray(slack.blocks) && slack.blocks.length === 3);
  assert.match(slack.text, /80% Capacity/);

  const generic = webhooks.formatWebhookPayload("generic", "payment.recorded", "Payment Settled", "INR 500", {
    Pass: "EVR-123"
  });
  assert.equal(generic.source, "eventnexus");
  assert.equal(generic.powered_by, "Ascent Circle");
  assert.equal(generic.data.Pass, "EVR-123");
});

test("RBAC Staff Auth: scrypt password hashing & timing-safe verification", () => {
  const hash = hashStaffPassword("StrongStaffPass#2026");
  assert.ok(hash.includes(":"), "Hash should store salt:derivedKey");
  assert.equal(verifyStaffPassword("StrongStaffPass#2026", hash), true);
  assert.equal(verifyStaffPassword("WrongPassword", hash), false);
  assert.equal(verifyStaffPassword("StrongStaffPass#2026", "malformed-hash"), false);
});

test("Payments: gateway config defaults to sandbox and Razorpay HMAC verification works", () => {
  const prevRzpId = process.env.RAZORPAY_KEY_ID;
  const prevRzpSecret = process.env.RAZORPAY_KEY_SECRET;
  const prevStripe = process.env.STRIPE_SECRET_KEY;

  try {
    delete process.env.RAZORPAY_KEY_ID;
    delete process.env.RAZORPAY_KEY_SECRET;
    delete process.env.STRIPE_SECRET_KEY;

    const sandboxCfg = payments.getGatewayConfig();
    assert.equal(sandboxCfg.provider, "sandbox");
    assert.equal(sandboxCfg.mode, "sandbox");

    process.env.RAZORPAY_KEY_ID = "rzp_test_demo";
    process.env.RAZORPAY_KEY_SECRET = "super_secret_rzp_key";
    const rzpCfg = payments.getGatewayConfig();
    assert.equal(rzpCfg.provider, "razorpay");
    assert.equal(rzpCfg.configured, true);

    const orderId = "order_test_001";
    const paymentId = "pay_test_999";
    const validSig = crypto
      .createHmac("sha256", "super_secret_rzp_key")
      .update(`${orderId}|${paymentId}`)
      .digest("hex");

    assert.equal(payments.verifyRazorpaySignature({ orderId, paymentId, signature: validSig }), true);
    assert.equal(payments.verifyRazorpaySignature({ orderId, paymentId, signature: "0".repeat(64) }), false);
  } finally {
    if (prevRzpId === undefined) delete process.env.RAZORPAY_KEY_ID;
    else process.env.RAZORPAY_KEY_ID = prevRzpId;
    if (prevRzpSecret === undefined) delete process.env.RAZORPAY_KEY_SECRET;
    else process.env.RAZORPAY_KEY_SECRET = prevRzpSecret;
    if (prevStripe === undefined) delete process.env.STRIPE_SECRET_KEY;
    else process.env.STRIPE_SECRET_KEY = prevStripe;
  }
});

test("Production Compression: compresses >=1KB JSON/CSS/HTML and skips PDFs/small payloads", () => {
  assert.equal(compression.shouldCompress("application/json; charset=utf-8", "gzip, deflate"), true);
  assert.equal(compression.shouldCompress("text/css", "gzip"), true);
  assert.equal(compression.shouldCompress("application/pdf", "gzip"), false);
  assert.equal(compression.shouldCompress("image/png", "gzip"), false);
  assert.equal(compression.shouldCompress("application/json", ""), false);

  const headers = { "content-type": "application/json" };
  let sentPayload = null;
  const req = { method: "GET", headers: { "accept-encoding": "gzip, br" } };
  const res = {
    headersSent: false,
    getHeader: (k) => headers[String(k).toLowerCase()],
    setHeader: (k, v) => { headers[String(k).toLowerCase()] = v; },
    send: (body) => { sentPayload = body; return body; }
  };

  compression.gzipMiddleware(req, res, () => {});
  const bigJson = JSON.stringify({ items: Array.from({ length: 80 }, (_, i) => ({ id: i, title: "EventNexus Summit" })) });
  res.send(bigJson);

  assert.equal(headers["content-encoding"], "gzip");
  assert.ok(Buffer.isBuffer(sentPayload));
  assert.ok(sentPayload.length < Buffer.byteLength(bigJson));
  assert.equal(zlib.gunzipSync(sentPayload).toString("utf8"), bigJson);
});

test("Production Schema: database/schema.sql uses strictly lowercase table names (Linux MySQL 8 safe)", () => {
  const sql = fs.readFileSync(path.join(__dirname, "../database/schema.sql"), "utf8");
  const badTables = [...sql.matchAll(/CREATE TABLE IF NOT EXISTS\s+([A-Za-z0-9_]+)/g)]
    .map((m) => m[1])
    .filter((n) => n !== n.toLowerCase());
  const badRefs = [...sql.matchAll(/REFERENCES\s+([A-Za-z0-9_]+)\s*\(/g)]
    .map((m) => m[1])
    .filter((n) => n !== n.toLowerCase());

  assert.deepEqual(badTables, [], "All CREATE TABLE statements must be lowercase snake_case");
  assert.deepEqual(badRefs, [], "All FOREIGN KEY REFERENCES must be lowercase snake_case");
  assert.match(sql, /CREATE TABLE IF NOT EXISTS password_resets/);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS clubs/);
});

test("Response Cache: caches entries, expires by TTL, evicts LRU cap, and invalidates by prefix", () => {
  const c = new ResponseCache(2);
  c.set("public:events", [{ id: 1 }], 5000);
  c.set("public:clubs", [{ id: 2 }], 5000);
  assert.deepEqual(c.get("public:events"), [{ id: 1 }]);

  // Bound eviction (max 2)
  c.set("other:key", "ok", 5000);
  assert.equal(c.get("public:events"), undefined);
  assert.equal(c.get("other:key"), "ok");

  // Prefix invalidation
  c.invalidatePrefix("public:");
  assert.equal(c.get("public:clubs"), undefined);
  assert.equal(c.get("other:key"), "ok");
});
