const crypto = require("crypto");

function getGatewayConfig() {
  const razorpayKeyId = process.env.RAZORPAY_KEY_ID || "";
  const razorpaySecret = process.env.RAZORPAY_KEY_SECRET || "";
  const stripeSecret = process.env.STRIPE_SECRET_KEY || "";

  if (razorpayKeyId && razorpaySecret) {
    return { provider: "razorpay", configured: true, publicKey: razorpayKeyId, mode: "live" };
  }
  if (stripeSecret) {
    return { provider: "stripe", configured: true, publicKey: process.env.STRIPE_PUBLISHABLE_KEY || "", mode: "live" };
  }
  return { provider: "sandbox", configured: false, publicKey: "", mode: "sandbox" };
}

async function createRazorpayOrder({ amountInr, receipt, notes = {} }) {
  const keyId = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;
  const auth = Buffer.from(`${keyId}:${keySecret}`).toString("base64");

  const res = await fetch("https://api.razorpay.com/v1/orders", {
    method: "POST",
    headers: {
      Authorization: `Basic ${auth}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      amount: Math.round(Number(amountInr) * 100),
      currency: "INR",
      receipt: String(receipt).slice(0, 40),
      notes
    }),
    signal: AbortSignal.timeout(8000)
  });

  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`Razorpay order error (${res.status}): ${txt.slice(0, 140)}`);
  }
  return res.json();
}

async function getRazorpayPayment(paymentId) {
  const keyId = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;
  if (!keyId || !keySecret || !/^pay_[A-Za-z0-9]+$/.test(String(paymentId || ""))) {
    throw new Error("Razorpay payment lookup is not configured or the payment ID is invalid.");
  }
  const auth = Buffer.from(`${keyId}:${keySecret}`).toString("base64");
  const res = await fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(paymentId)}`, {
    headers: { Authorization: `Basic ${auth}` },
    signal: AbortSignal.timeout(8000)
  });
  if (!res.ok) throw new Error(`Razorpay payment lookup failed (${res.status}).`);
  return res.json();
}

function verifyRazorpaySignature({ orderId, paymentId, signature }) {
  const secret = process.env.RAZORPAY_KEY_SECRET || "";
  if (!secret || !orderId || !paymentId || !signature) return false;
  const expected = crypto.createHmac("sha256", secret).update(`${orderId}|${paymentId}`).digest("hex");
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(String(signature), "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function createStripeCheckoutSession({ amountInr, eventName, passCode, successUrl, cancelUrl, customerEmail }) {
  const secret = process.env.STRIPE_SECRET_KEY;
  const params = new URLSearchParams();
  params.set("mode", "payment");
  params.set("success_url", successUrl);
  params.set("cancel_url", cancelUrl);
  if (customerEmail) params.set("customer_email", customerEmail);
  params.set("line_items[0][price_data][currency]", "inr");
  params.set("line_items[0][price_data][unit_amount]", String(Math.round(Number(amountInr) * 100)));
  params.set("line_items[0][price_data][product_data][name]", `EventNexus Pass — ${eventName}`);
  params.set("line_items[0][quantity]", "1");
  params.set("metadata[pass_code]", passCode);

  const res = await fetch("https://api.stripe.com/v1/checkout/sessions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${secret}`,
      "Content-Type": "application/x-www-form-urlencoded"
    },
    body: params.toString(),
    signal: AbortSignal.timeout(8000)
  });

  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`Stripe checkout error (${res.status}): ${txt.slice(0, 140)}`);
  }
  return res.json();
}

async function getStripeCheckoutSession(sessionId) {
  const secret = process.env.STRIPE_SECRET_KEY;
  if (!secret || !/^cs_(test|live)_[A-Za-z0-9]+$/.test(String(sessionId || ""))) {
    throw new Error("Stripe checkout lookup is not configured or the session ID is invalid.");
  }
  const res = await fetch(`https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(sessionId)}`, {
    headers: { Authorization: `Bearer ${secret}` },
    signal: AbortSignal.timeout(8000)
  });
  if (!res.ok) throw new Error(`Stripe checkout lookup failed (${res.status}).`);
  return res.json();
}

module.exports = {
  getGatewayConfig,
  createRazorpayOrder,
  getRazorpayPayment,
  verifyRazorpaySignature,
  createStripeCheckoutSession,
  getStripeCheckoutSession
};
