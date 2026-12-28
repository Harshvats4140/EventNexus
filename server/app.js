const fs = require("fs");
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, ".env") });

const express = require("express");
const cors = require("cors");
const crypto = require("crypto");
const { db, ensureSchemaUpgrades, pingDatabase, closePool } = require("./db");
const {
  streamExecutiveReport,
  streamEventRosterReport,
  streamCertificatePdf,
  streamParticipantIdCardPdf
} = require("./pdfReport");
const mailer = require("./mailer");
const { createEnterpriseRouter, hashStaffPassword, verifyStaffPassword } = require("./enterpriseRoutes");
const { createPlatformRouter } = require("./platformRoutes");
const { dispatchEventWebhooks } = require("./webhooks");
const { startReminderScheduler, runReminderCycle } = require("./scheduler");
const { getGatewayConfig } = require("./payments");
const { gzipMiddleware } = require("./compression");
const { apiCache } = require("./cache");

const app = express();
const IS_VERCEL = Boolean(process.env.VERCEL);
const IS_PROD = process.env.NODE_ENV === "production" || IS_VERCEL;
const PORT = Number(process.env.PORT) || 2000;
const HOST = process.env.HOST || "0.0.0.0";
const ADMIN_EMAIL = String(process.env.ADMIN_EMAIL || (IS_PROD ? "" : "ascentcircle.official@gmail.com")).trim().toLowerCase();
const ADMIN_PASSWORD = String(process.env.ADMIN_PASSWORD || "");
const AUTH_SECRET = String(process.env.AUTH_SECRET || "");
if (!ADMIN_EMAIL) throw new Error("Set ADMIN_EMAIL in server/.env before starting EventNexus.");
if (!ADMIN_PASSWORD) throw new Error("Set ADMIN_PASSWORD in server/.env before starting EventNexus.");
if (!AUTH_SECRET) throw new Error("Set AUTH_SECRET in server/.env before starting EventNexus.");
if (IS_PROD && (ADMIN_PASSWORD.length < 12 || /^(replace|change|your_|admin123)/i.test(ADMIN_PASSWORD))) {
  throw new Error("Production requires a unique ADMIN_PASSWORD with at least 12 characters.");
}
if (!IS_PROD && (ADMIN_PASSWORD.length < 12 || /^admin123$/i.test(ADMIN_PASSWORD))) {
  console.warn("[security] WARNING: ADMIN_PASSWORD is weak. Set a strong 12+ character ADMIN_PASSWORD in server/.env.");
}
if (IS_PROD && (Buffer.byteLength(AUTH_SECRET, "utf8") < 32 || /^(replace|change|your_)/i.test(AUTH_SECRET))) {
  throw new Error("Production requires an AUTH_SECRET of at least 32 random bytes.");
}

const ADMIN_SALT = crypto.createHash("sha256").update("eventnexus_salt_v1").digest();
const ADMIN_PASSWORD_KEY = crypto.scryptSync(ADMIN_PASSWORD, ADMIN_SALT, 32);

// Brute-force lockout tracker (5 failed attempts -> 15 min lock per email+IP)
const LOGIN_FAILURES = new Map();
const LOCK_MAX_ATTEMPTS = 5;
const LOCK_DURATION_MS = 15 * 60 * 1000;
const LOGIN_FAILURES_MAX_KEYS = 25000;

function pruneLoginFailures(now = Date.now()) {
  for (const [key, rec] of LOGIN_FAILURES) {
    if (now - Number(rec.lastFailureAt || 0) >= LOCK_DURATION_MS) LOGIN_FAILURES.delete(key);
  }
}

const loginFailureCleanup = setInterval(() => pruneLoginFailures(), 5 * 60 * 1000);
loginFailureCleanup.unref();

function checkLoginLockout(key) {
  const rec = LOGIN_FAILURES.get(key);
  if (!rec) return { locked: false };
  if (Date.now() - Number(rec.lastFailureAt || 0) >= LOCK_DURATION_MS) {
    LOGIN_FAILURES.delete(key);
    return { locked: false };
  }
  if (rec.lockedUntil && Date.now() < rec.lockedUntil) {
    const mins = Math.max(1, Math.ceil((rec.lockedUntil - Date.now()) / 60000));
    return { locked: true, mins };
  }
  if (rec.lockedUntil && Date.now() >= rec.lockedUntil) {
    LOGIN_FAILURES.delete(key);
  }
  return { locked: false };
}

function recordLoginFailure(key, email) {
  pruneLoginFailures();
  if (!LOGIN_FAILURES.has(key) && LOGIN_FAILURES.size >= LOGIN_FAILURES_MAX_KEYS) {
    const oldestKey = LOGIN_FAILURES.keys().next().value;
    if (oldestKey !== undefined) LOGIN_FAILURES.delete(oldestKey);
  }
  const cur = LOGIN_FAILURES.get(key) || { count: 0, lockedUntil: 0 };
  cur.count += 1;
  cur.lastFailureAt = Date.now();
  if (cur.count >= LOCK_MAX_ATTEMPTS) {
    cur.lockedUntil = Date.now() + LOCK_DURATION_MS;
    logAudit("LOGIN_LOCKED", "security", null, `Locked login for ${email} after ${cur.count} failed attempts (15m cooldown)`, email);
  }
  LOGIN_FAILURES.set(key, cur);
  return cur;
}

// Session epoch cache for global "Sign Out All Devices" revocation
let cachedSessionEpoch = { value: 1, checkedAt: 0 };

async function getSessionEpoch() {
  if (Date.now() - cachedSessionEpoch.checkedAt < 5000) return cachedSessionEpoch.value;
  try {
    const [rows] = await db.query("SELECT setting_value FROM platform_settings WHERE setting_key = 'session_epoch' LIMIT 1");
    const val = Math.max(1, Number(rows[0]?.setting_value || 1));
    cachedSessionEpoch = { value: val, checkedAt: Date.now() };
    return val;
  } catch (err) {
    throw new Error("Session revocation state is unavailable.", { cause: err });
  }
}

async function bumpSessionEpoch() {
  const next = (await getSessionEpoch()) + 1;
  await db.query(
    "INSERT INTO platform_settings (setting_key, setting_value) VALUES ('session_epoch', ?) ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)",
    [String(next)]
  );
  cachedSessionEpoch = { value: next, checkedAt: Date.now() };
  return next;
}

// ===============================
// REVERSE PROXY & SECURITY HEADERS
// ===============================
app.set("trust proxy", process.env.TRUST_PROXY === "true" || IS_VERCEL ? 1 : false);
app.set("etag", "strong");
app.disable("x-powered-by");

app.use((req, res, next) => {
  const reqId = req.headers["x-request-id"] || crypto.randomBytes(6).toString("hex");
  req.requestId = String(reqId).slice(0, 64);
  res.setHeader("X-Request-Id", req.requestId);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  // Allow camera on same-origin for live Admin QR Check-In scanner
  res.setHeader("Permissions-Policy", "camera=(self), microphone=(), geolocation=()");
  const connectExtra = IS_PROD ? "" : " http://localhost:* http://127.0.0.1:*";
  res.setHeader(
    "Content-Security-Policy",
    `default-src 'self'; script-src 'self' 'unsafe-inline' https://checkout.razorpay.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob: https: http:; connect-src 'self' https://api.razorpay.com https://lumberjack.razorpay.com https://www.mailpilot.cv https://mailpilot.cv${connectExtra}; frame-src 'self' https://api.razorpay.com https://checkout.stripe.com https://www.mailpilot.cv https://mailpilot.cv; frame-ancestors 'none'; base-uri 'self'`
  );
  if (IS_PROD || req.secure) {
    res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
  next();
});

app.use(gzipMiddleware);

// ===============================
// CORS CONFIGURATION
// ===============================
const ALLOWED_ORIGINS = [
  ...(process.env.CORS_ORIGINS || "").split(",").map((s) => s.trim()),
  process.env.PUBLIC_APP_URL ? String(process.env.PUBLIC_APP_URL).trim().replace(/\/$/, "") : "",
  process.env.VERCEL_URL ? `https://${String(process.env.VERCEL_URL).trim()}` : "",
  process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${String(process.env.VERCEL_PROJECT_PRODUCTION_URL).trim()}` : ""
].filter(Boolean);
const COOKIE_SAME_SITE = IS_PROD && (process.env.CORS_ORIGINS || "").trim().length > 0 ? "None" : "Lax";

function isAllowedOrigin(origin) {
  if (!origin) return true;
  if (ALLOWED_ORIGINS.includes(origin)) return true;
  if (!IS_PROD && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) return true;
  return false;
}

app.use(
  cors({
    origin: (origin, callback) => {
      if (isAllowedOrigin(origin)) return callback(null, true);
      return callback(null, false);
    },
    credentials: true
  })
);

app.use((req, res, next) => {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
  const origin = req.headers.origin;
  const hasSessionCookie = /(?:^|;\s*)(?:eventnexus_session|eventra_session)=/.test(req.headers.cookie || "");
  if (!origin) {
    if (hasSessionCookie) return res.status(403).json({ success: false, error: "We couldn't complete that request. Refresh the page and try again." });
    return next();
  }
  const proto = req.protocol;
  const rawHost = req.get("host");
  const fwdHost = app.get("trust proxy") ? String(req.headers["x-forwarded-host"] || "").split(",")[0].trim() : "";
  const sameOrigin = `${proto}://${rawHost}`;
  const fwdOrigin = fwdHost ? `${proto}://${fwdHost}` : "";
  if (origin === sameOrigin || (fwdOrigin && origin === fwdOrigin) || isAllowedOrigin(origin)) return next();
  return res.status(403).json({ success: false, error: "We couldn't complete that request. Refresh the page and try again." });
});

app.use(express.json({ limit: "3mb" }));
const UPI_PAYMENT_ID = String(process.env.UPI_PAYMENT_ID || "harshvats4140@oksbi").trim();

// Auto-invalidate hot public read cache on any mutating API call
app.use("/api", (req, res, next) => {
  if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) {
    res.on("finish", () => {
      if (res.statusCode >= 200 && res.statusCode < 400) {
        apiCache.invalidatePrefix("public:");
      }
    });
  }
  next();
});

// Structured API request logging
app.use("/api", (req, res, next) => {
  const start = Date.now();
  res.on("finish", () => {
    console.log(
      JSON.stringify({
        ts: new Date().toISOString(),
        req_id: req.requestId,
        method: req.method,
        path: req.originalUrl.split("?")[0],
        status: res.statusCode,
        ms: Date.now() - start
      })
    );
  });
  next();
});

// Serve frontend static files
app.use(
  express.static(path.join(__dirname, "../frontend"), {
    setHeaders: (res, filePath) => {
      if (filePath.endsWith(".html")) {
        res.setHeader("Cache-Control", "no-cache");
      } else if (/\.(css|js|svg|png|jpg|webp|ico)$/i.test(filePath)) {
        res.setHeader("Cache-Control", IS_PROD ? "public, max-age=86400" : "no-cache");
      }
    }
  })
);

// ===============================
// MEMORY-SAFE RATE LIMITER
// ===============================
function createRateLimiter({ windowMs, max, message }) {
  const hits = new Map();
  const maxKeys = 20000;
  const timer = setInterval(() => {
    const now = Date.now();
    for (const [ip, timestamps] of hits.entries()) {
      const fresh = timestamps.filter((ts) => now - ts < windowMs);
      if (fresh.length === 0) hits.delete(ip);
      else hits.set(ip, fresh);
    }
  }, Math.min(windowMs, 10 * 60 * 1000));
  timer.unref();

  return (req, res, next) => {
    const ip = String(req.ip || req.socket?.remoteAddress || "unknown").slice(0, 128);
    const key = hits.has(ip) || hits.size < maxKeys ? ip : "__overflow__";
    const now = Date.now();
    const recent = (hits.get(key) || []).filter((ts) => now - ts < windowMs);
    if (recent.length >= max) {
      return res.status(429).json({
        success: false,
        error: message || "Too many requests. Please try again shortly."
      });
    }
    recent.push(now);
    hits.set(key, recent);
    next();
  };
}

const loginLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 12, message: "Too many sign-in attempts." });
const registerLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 30, message: "Registration rate limit reached." });
const lookupLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 30, message: "Too many lookup requests." });
const noStore = (req, res, next) => {
  res.setHeader("Cache-Control", "no-store, private");
  res.setHeader("Pragma", "no-cache");
  next();
};

// ===============================
// AUDIT LOG HELPER
// ===============================
function logAudit(action, entityType, entityId, details, actor = "organizer") {
  db.query(
    `INSERT INTO audit_logs (action, entity_type, entity_id, details, actor)
     VALUES (?, ?, ?, ?, ?)`,
    [action, entityType, entityId ? String(entityId) : null, String(details || "").slice(0, 300), actor]
  ).catch((err) => console.error("[audit] Write warning:", err.message));
}

// ===============================
// SIGNED TOKEN AUTH HELPERS
// ===============================
function signSessionToken(payloadObj) {
  const payload = Buffer.from(JSON.stringify(payloadObj)).toString("base64url");
  const sig = crypto.createHmac("sha256", AUTH_SECRET).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

function verifySessionToken(token) {
  if (!token || typeof token !== "string" || token.length > 4096) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;

  const [payloadB64, sigB64] = parts;
  const expectedSig = crypto.createHmac("sha256", AUTH_SECRET).update(payloadB64).digest("base64url");

  const sigBuf = Buffer.from(sigB64);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const decoded = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
    if (!Number.isFinite(decoded.exp) || !Number.isFinite(decoded.iat) ||
      decoded.exp <= Date.now() || decoded.iat > Date.now() + 60_000 ||
      decoded.exp <= decoded.iat || decoded.exp - decoded.iat > 7 * 24 * 60 * 60 * 1000) return null;
    return decoded;
  } catch {
    return null;
  }
}

function parseCookies(cookieHeader) {
  const out = {};
  if (!cookieHeader) return out;
  cookieHeader.split(";").forEach((pair) => {
    const idx = pair.indexOf("=");
    if (idx > 0) {
      try {
        out[pair.slice(0, idx).trim()] = decodeURIComponent(pair.slice(idx + 1).trim());
      } catch {
        // Ignore malformed cookies and treat the request as unauthenticated.
      }
    }
  });
  return out;
}

function extractAuthToken(req) {
  const cookies = parseCookies(req.headers.cookie);
  if (cookies.eventnexus_session) return cookies.eventnexus_session;
  if (cookies.eventra_session) return cookies.eventra_session;
  const authHeader = req.headers.authorization || "";
  if (authHeader.startsWith("Bearer ")) return authHeader.slice(7).trim();
  return null;
}

function isSecureRequest(req) {
  return IS_PROD || req.secure;
}

function normalizeRole(role) {
  if (role === "admin" || role === "super_admin") return "super_admin";
  if (role === "organizer" || role === "volunteer" || role === "participant") return role;
  return "";
}

function getEventScopeClause(admin, alias = "e") {
  if (!admin || admin.role === "super_admin") {
    return { clause: "", andClause: "", params: [] };
  }
  const colPrefix = alias ? `${alias}.` : "";
  if (admin.role === "organizer" && admin.staff_id) {
    return {
      clause: `WHERE ${colPrefix}club_id = ? AND (${colPrefix}created_by_staff_id IS NULL OR ${colPrefix}created_by_staff_id = ?)`,
      andClause: `AND ${colPrefix}club_id = ? AND (${colPrefix}created_by_staff_id IS NULL OR ${colPrefix}created_by_staff_id = ?)`,
      params: [admin.club_id, admin.staff_id]
    };
  }
  return {
    clause: `WHERE ${colPrefix}club_id = ?`,
    andClause: `AND ${colPrefix}club_id = ?`,
    params: [admin.club_id]
  };
}

function requireRole(allowedRoles, resolveEventId = null) {
  return async (req, res, next) => {
    res.setHeader("Cache-Control", "no-store, private");
    res.setHeader("Pragma", "no-cache");
    const session = verifySessionToken(extractAuthToken(req));
    if (!session) {
      return res.status(401).json({ success: false, error: "Please sign in to continue." });
    }
    let minEpoch;
    try {
      minEpoch = await getSessionEpoch();
    } catch {
      return res.status(503).json({ success: false, error: "Sign-in is unavailable right now. Please try again shortly." });
    }
    if (Number(session.epoch || 1) < minEpoch) {
      return res.status(401).json({ success: false, error: "Your sign-in has expired. Please sign in again." });
    }

    let role = normalizeRole(session.role);
    let admin = { ...session };
    if (session.staff_id) {
      try {
        const [rows] = await db.query(
          "SELECT staff_id, name, email, role, club_id, active, verified, auth_version FROM staff_users WHERE staff_id = ? LIMIT 1",
          [session.staff_id]
        );
        const staff = rows[0];
        if (!staff || !staff.active) {
          return res.status(401).json({ success: false, error: "This account is no longer active. Please contact your administrator." });
        }
        if (staff.role === "organizer" && !Number(staff.verified)) {
          return res.status(403).json({ success: false, pending_verification: true, error: "Your organizer account is pending verification by the Platform Admin." });
        }
        if (Number(session.auth_version || 1) !== Number(staff.auth_version || 1)) {
          return res.status(401).json({ success: false, error: "Your password was updated. Please sign in again." });
        }
        role = normalizeRole(staff.role);
        admin = { ...session, staff_id: staff.staff_id, name: staff.name, email: staff.email, club_id: staff.club_id || null };
      } catch (err) {
        console.error("[auth] Staff session lookup failed:", err.message);
        return res.status(503).json({ success: false, error: "Sign-in is unavailable right now. Please try again shortly." });
      }
    }
    if (!role) {
      return res.status(401).json({ success: false, error: "Please sign in to continue." });
    }
    if (!allowedRoles.includes(role)) {
      const reqLabel =
        allowedRoles.length === 1 && allowedRoles[0] === "super_admin"
          ? "Website Administrator"
          : "Organizer";
      return res.status(403).json({ success: false, error: reqLabel === "Website Administrator" ? "Only a platform administrator can do that." : "You don't have permission to do that." });
    }

    if (role !== "super_admin" && !admin.club_id) {
      return res.status(403).json({ success: false, error: "This account is not assigned to a workspace." });
    }
    req.admin = { ...admin, role, name: admin.name || "Admin" };

    if (resolveEventId && role !== "super_admin") {
      try {
        const resolvedIds = await resolveEventId(req);
        const eventIds = [...new Set((Array.isArray(resolvedIds) ? resolvedIds : [resolvedIds]).map(Number))];
        if (eventIds.length === 0) {
          req.scopedEventIds = [];
          return next();
        }
        if (eventIds.some((eventId) => !Number.isInteger(eventId) || eventId < 1)) {
          return res.status(404).json({ success: false, error: "Event not found." });
        }
        const placeholders = eventIds.map(() => "?").join(", ");
        const [existsRows] = await db.query(
          `SELECT event_id FROM events WHERE event_id IN (${placeholders})`,
          eventIds
        );
        if (existsRows.length !== eventIds.length) {
          return res.status(404).json({ success: false, error: "This event no longer exists. Please refresh the page." });
        }
        const scope = getEventScopeClause(req.admin, "");
        const [rows] = await db.query(
          `SELECT event_id FROM events WHERE event_id IN (${placeholders}) ${scope.andClause}`,
          [...eventIds, ...scope.params]
        );
        if (rows.length !== eventIds.length) {
          return res.status(403).json({ success: false, error: "You can only manage events organized under your own account." });
        }
        req.scopedEventIds = eventIds;
        req.scopedEventId = eventIds[0];
      } catch (err) {
        console.error("[auth] Workspace scope check failed:", err.message);
      return res.status(503).json({ success: false, error: "We couldn't confirm access to this event. Please try again." });
      }
    }
    next();
  };
}

const requireAdmin = requireRole(["super_admin", "organizer"]);
const requireStaff = requireRole(["super_admin", "organizer", "volunteer"]);
const requireEventAdmin = (resolveEventId) => requireRole(["super_admin", "organizer"], resolveEventId);
const requireEventStaff = (resolveEventId) => requireRole(["super_admin", "organizer", "volunteer"], resolveEventId);
const relatedEventId = (table, idColumn, paramName) => async (req) => {
  const id = Number(req.params[paramName]);
  if (!Number.isInteger(id) || id < 1) return null;
  const [rows] = await db.query(`SELECT event_id FROM ${table} WHERE ${idColumn} = ? LIMIT 1`, [id]);
  return rows[0]?.event_id ?? null;
};

// ===============================
// VALIDATION HELPERS
// ===============================
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ALLOWED_CATEGORIES = new Set(["General", "Workshop", "Hackathon", "Conference", "Seminar", "Networking"]);
const ALLOWED_PAYMENT_METHODS = new Set(["cash", "bank_transfer", "upi", "other"]);
const PASS_CODE_RE = /^EVR-[A-F0-9]{20}$/;

function generatePassCode() {
  return `EVR-${crypto.randomBytes(10).toString("hex").toUpperCase()}`;
}

function calendarDate(value) {
  const date = value instanceof Date ? value : new Date(`${String(value).slice(0, 10)}T00:00:00`);
  if (Number.isNaN(date.getTime())) return "";
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function getTodayDateString() {
  return calendarDate(new Date());
}

function getMaxFutureDateString(yearsAhead = 5) {
  const d = new Date();
  d.setFullYear(d.getFullYear() + yearsAhead);
  return calendarDate(d);
}

function isDateExpired(value) {
  return Boolean(value && calendarDate(value) < getTodayDateString());
}

function isValidDate(value) {
  if (!DATE_RE.test(value)) return false;
  const year = Number(value.slice(0, 4));
  if (!Number.isInteger(year) || year < 1900 || year > 2100) return false;
  const time = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}

function validateEventPayload(body, options = {}) {
  const { existingDate = "" } = options;
  body = body && typeof body === "object" ? body : {};
  const event_name = String(body.event_name || "").trim();
  const location = String(body.location || "").trim();
  const event_date = String(body.event_date || "").trim();
  const rawTime = String(body.event_time || "10:00").trim();
  const event_time = /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(rawTime) ? rawTime : "";
  const description = String(body.description || "").trim();
  const event_type = String(body.event_type || "").trim().toLowerCase();
  const rawCategory = String(body.category || "General").trim();
  const category = ALLOWED_CATEGORIES.has(rawCategory) ? rawCategory : "General";
  const cover_url = body.cover_url ? String(body.cover_url).trim() : null;
  const rawFee = body.fee !== undefined && body.fee !== "" ? Number(body.fee) : 0;
  const club_id = body.club_id ? Number(body.club_id) : null;
  const team_enabled = body.team_enabled ? 1 : 0;
  const max_team_size = Math.min(20, Math.max(2, Number(body.max_team_size) || 4));

  if (event_name.length < 2 || event_name.length > 150) {
    return { error: "Event name must be between 2 and 150 characters." };
  }
  if (location.length < 2 || location.length > 150) {
    return { error: "Location must be between 2 and 150 characters." };
  }
  if (!isValidDate(event_date)) {
    return { error: "Please enter a valid event date (YYYY-MM-DD)." };
  }
  const todayStr = getTodayDateString();
  const maxDateStr = getMaxFutureDateString(5);
  const unchangedValidPast = Boolean(existingDate && event_date === existingDate && Number(event_date.slice(0, 4)) >= 2020);
  if (!unchangedValidPast && event_date < todayStr) {
    return { error: `Event date cannot be in the past. Choose ${todayStr} or a later date.` };
  }
  if (event_date > maxDateStr) {
    return { error: `Event date cannot be more than 5 years ahead (latest allowed: ${maxDateStr}).` };
  }
  if (!event_time) return { error: "Event time must be a valid 24-hour time (HH:MM)." };
  if (event_type !== "limited" && event_type !== "unlimited") {
    return { error: "Event type must be 'limited' or 'unlimited'." };
  }
  let max_slots = null;
  if (event_type === "limited") {
    const parsed = Number(body.max_slots);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 100000) {
      return { error: "Max slots must be a whole number greater than 0 for limited events." };
    }
    max_slots = parsed;
  }
  if (!Number.isFinite(rawFee) || rawFee < 0 || rawFee > 99999999.99) {
    return { error: "Entry fee must be 0 or a valid positive amount." };
  }
  const fee = Math.round(rawFee * 100) / 100;

  if (cover_url && (cover_url.length > 500 || !/^https?:\/\/.+/i.test(cover_url))) {
    return { error: "Cover image URL must start with http:// or https://." };
  }

  return {
    data: { event_name, location, event_date, event_time, description, event_type, max_slots, fee, category, cover_url, club_id, team_enabled, max_team_size }
  };
}

// ===============================
// HEALTH, LIVENESS & READINESS PROBES
// ===============================
const apiBurstLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 240,
  message: "Rate limit exceeded. Please slow down and try again shortly."
});
app.use("/api", (req, res, next) => {
  if (req.path === "/health" || req.path === "/live" || req.path === "/ready") return next();
  return apiBurstLimiter(req, res, next);
});

app.get("/api/live", (req, res) => {
  res.status(200).json({
    status: "alive",
    service: "eventnexus",
    uptime_sec: Math.round(process.uptime()),
    timestamp: new Date().toISOString()
  });
});

async function handleHealthCheck(req, res) {
  const base = {
    service: "eventnexus",
    powered_by: "Ascent Circle",
    version: "2.0.0",
    uptime_sec: Math.round(process.uptime()),
    timestamp: new Date().toISOString()
  };
  if (!IS_PROD) {
    base.env = process.env.NODE_ENV || "development";
    base.node = process.version;
    base.instance_id = process.env.INSTANCE_ID || `worker-${process.pid}`;
    base.worker_pid = process.pid;
    base.memory_mb = Math.round(process.memoryUsage().rss / (1024 * 1024));
    base.mailer = mailer.isConfigured() ? "configured" : "disabled";
    base.payments = getGatewayConfig().provider;
  }

  try {
    await pingDatabase();
    res.status(200).json({ status: "ok", db: "connected", ...base });
  } catch (err) {
    res.status(503).json({
      status: "degraded",
      db: "disconnected",
      error: IS_PROD ? "Database unreachable" : err.message,
      ...base
    });
  }
}

app.get("/api/health", handleHealthCheck);
app.get("/api/ready", handleHealthCheck);

// Vercel Cron / External Scheduler endpoint for automated event reminders
app.get("/api/cron/reminders", async (req, res) => {
  res.setHeader("Cache-Control", "no-store, private");
  const expected = String(process.env.CRON_SECRET || "").trim();
  if (!expected) {
    return res.status(503).json({ success: false, error: "CRON_SECRET is not configured." });
  }
  const authHeader = String(req.headers.authorization || "");
  const provided = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return res.status(401).json({ success: false, error: "Unauthorized cron invocation." });
  }
  try {
    const stats = await runReminderCycle(db, mailer);
    res.json({ success: true, stats });
  } catch (err) {
    console.error("[cron] Reminder sweep failed:", err.message);
    res.status(500).json({ success: false, error: "Reminder sweep failed." });
  }
});

// ===============================
// ADMIN & ORGANIZER AUTH ROUTES (LOGIN, SIGNUP, FORGOT/RESET, CHANGE PASSWORD)
// ===============================
async function issueAuthResponse(req, res, sessionPayload, rememberMe = false) {
  const ttlSec = rememberMe ? 7 * 24 * 60 * 60 : 12 * 60 * 60;
  const epoch = await getSessionEpoch();
  const payload = { ...sessionPayload, epoch, remember_me: rememberMe, iat: Date.now(), exp: Date.now() + ttlSec * 1000 };
  const token = signSessionToken(payload);
  const secureAttr = isSecureRequest(req) ? "; Secure" : "";
  const sameSite = COOKIE_SAME_SITE;
  res.setHeader("Cache-Control", "no-store, private");
  res.setHeader("Pragma", "no-cache");
  res.setHeader(
    "Set-Cookie",
    `eventnexus_session=${encodeURIComponent(token)}; HttpOnly; SameSite=${sameSite}; Path=/; Max-Age=${ttlSec}${secureAttr}`
  );
  return res.json({
    success: true,
    role: payload.role,
    name: payload.name,
    email: payload.email || null,
    staff_id: payload.staff_id || null,
    user_id: payload.user_id || null,
    club_id: payload.club_id || null,
    workspace_slug: payload.workspace_slug || null
  });
}

async function handleParticipantLogin(req, res) {
  const email = String(req.body?.email || "").trim().toLowerCase();
  const password = String(req.body?.password || "");
  const rememberMe = req.body?.remember_me === true;

  if (!email || !EMAIL_RE.test(email)) {
    return res.status(400).json({ success: false, error: "Please enter a valid email address and password." });
  }
  if (!password || password.length > 256) {
    return res.status(400).json({ success: false, error: "Password is required." });
  }

  const lockKey = `${req.ip}|participant|${email}`;
  const lockState = checkLoginLockout(lockKey);
  if (lockState.locked) {
    const waitText = lockState.mins === 1 ? "1 minute" : `${lockState.mins} minutes`;
    return res.status(429).json({
      success: false,
      error: `Too many tries. Please try again in ${waitText}.`
    });
  }

  try {
    const [rows] = await db.query(
      "SELECT user_id, name, email, password_hash, auth_version, uid, college, phone, user_type FROM users WHERE LOWER(email) = ? LIMIT 1",
      [email]
    );
    const participant = rows[0];
    if (participant && participant.password_hash) {
      if (!verifyStaffPassword(password, participant.password_hash)) {
        recordLoginFailure(lockKey, email);
        logAudit("LOGIN_FAILED", "security", null, `Failed participant sign-in for ${email} from ${req.ip}`, email);
        return res.status(401).json({
          success: false,
          error: "The email or password is incorrect. Please check both and try again."
        });
      }
      LOGIN_FAILURES.delete(lockKey);
      logAudit("PARTICIPANT_LOGIN", "session", participant.user_id, `${participant.name} signed in as participant`, participant.email);
      return await issueAuthResponse(req, res, {
        role: "participant",
        user_id: participant.user_id,
        name: participant.name,
        email: participant.email,
        auth_version: Number(participant.auth_version || 1)
      }, rememberMe);
    }

    if (participant && !participant.password_hash) {
      return res.status(401).json({
        success: false,
        needs_signup: true,
        error: "We found your past event registrations under this email, but you haven't set a password yet. Switch to Create Account to activate your Participant Account."
      });
    }

    // Check if this email actually belongs to an organizer/admin account
    const [staffRows] = await db.query("SELECT staff_id FROM staff_users WHERE LOWER(email) = ? AND active = 1 LIMIT 1", [email]);
    if (staffRows.length > 0 || email === ADMIN_EMAIL) {
      return res.status(403).json({
        success: false,
        wrong_portal: "organizer",
        error: "This email belongs to an Organizer account. Switch to 'I'm an Organizer' to sign in."
      });
    }

    recordLoginFailure(lockKey, email);
    return res.status(401).json({
      success: false,
      error: "No participant account was found for that email. Create a free Participant Account to get started."
    });
  } catch (err) {
    console.error("Participant login error:", err);
    return res.status(500).json({ success: false, error: "We couldn't sign you in right now. Please try again." });
  }
}

async function handleLogin(req, res) {
  if (req.body?.account_type === "participant") {
    return handleParticipantLogin(req, res);
  }
  const email = String(req.body?.email || "").trim().toLowerCase();
  const password = String(req.body?.password || "");
  const rememberMe = req.body?.remember_me === true;

  if (!email || !EMAIL_RE.test(email)) {
    return res.status(400).json({ success: false, error: "Please enter a valid email address and password." });
  }
  if (!password || password.length > 256) {
    return res.status(400).json({ success: false, error: "Password is required." });
  }

  const lockKey = `${req.ip}|${email}`;
  const lockState = checkLoginLockout(lockKey);
  if (lockState.locked) {
    const waitText = lockState.mins === 1 ? "1 minute" : `${lockState.mins} minutes`;
    return res.status(429).json({
      success: false,
      error: `Too many tries. Please try again in ${waitText}.`
    });
  }

  let sessionPayload = null;

  try {
    const [rows] = await db.query("SELECT * FROM staff_users WHERE LOWER(email) = ? AND active = 1", [email]);
    if (rows.length > 0 && verifyStaffPassword(password, rows[0].password_hash)) {
      const staff = rows[0];
      if (staff.role === "organizer" && !Number(staff.verified)) {
        LOGIN_FAILURES.delete(lockKey);
        return res.status(403).json({
          success: false,
          pending_verification: true,
          error: "Your organizer account is pending verification from the Platform Admin. You'll be able to sign in once approved, or contact ascentcircle.official@gmail.com."
        });
      }
      sessionPayload = {
        role: staff.role,
        name: staff.name,
        email: staff.email,
        staff_id: staff.staff_id,
        club_id: staff.club_id || null,
        auth_version: Number(staff.auth_version || 1)
      };
    } else if (email === ADMIN_EMAIL) {
      const candidateKey = crypto.scryptSync(password, ADMIN_SALT, 32);
      if (crypto.timingSafeEqual(candidateKey, ADMIN_PASSWORD_KEY)) {
        sessionPayload = {
          role: "super_admin",
          name: "Platform Owner",
          email: ADMIN_EMAIL,
          club_id: null
        };
      }
    } else if (rows.length === 0) {
      // Helpful cross-role guidance if they actually have a Participant account
      const [userRows] = await db.query(
        "SELECT user_id FROM users WHERE LOWER(email) = ? AND password_hash IS NOT NULL LIMIT 1",
        [email]
      );
      if (userRows.length > 0) {
        return res.status(403).json({
          success: false,
          wrong_portal: "participant",
          error: "This email belongs to a Participant account. Switch to 'I'm a Participant' to sign in, or create a new Organizer workspace."
        });
      }
    }
  } catch {
    return res.status(500).json({ success: false, error: "We couldn't sign you in right now. Please try again." });
  }

  if (!sessionPayload) {
    recordLoginFailure(lockKey, email);
    logAudit("LOGIN_FAILED", "security", null, `Failed sign-in attempt for ${email} from ${req.ip}`, email);
    return res.status(401).json({
      success: false,
      error: "The email or password is incorrect. Please check both and try again."
    });
  }

  LOGIN_FAILURES.delete(lockKey);
  logAudit("ADMIN_LOGIN", "session", sessionPayload.staff_id || null, `${sessionPayload.name} (${sessionPayload.role}) signed in`, sessionPayload.email);
  try {
    return await issueAuthResponse(req, res, sessionPayload, rememberMe);
  } catch {
    return res.status(503).json({ success: false, error: "Sign-in is unavailable right now. Please try again shortly." });
  }
}

app.post("/api/admin/login", loginLimiter, noStore, handleLogin);
app.post("/api/auth/login", loginLimiter, noStore, handleLogin);
app.post("/api/participant/login", loginLimiter, noStore, handleParticipantLogin);

app.post("/api/participant/signup", loginLimiter, noStore, async (req, res) => {
  const name = String(req.body?.name || "").trim().slice(0, 100);
  const email = String(req.body?.email || "").trim().toLowerCase().slice(0, 100);
  const password = String(req.body?.password || "");
  const phone = String(req.body?.phone || "").trim().slice(0, 20) || null;
  const college = String(req.body?.college || "").trim().slice(0, 100) || null;
  const uid = String(req.body?.uid || "").trim().slice(0, 50) || null;
  const userType = req.body?.user_type === "professional" ? "professional" : "student";
  const rememberMe = req.body?.remember_me !== false;

  if (name.length < 2) {
    return res.status(400).json({ success: false, error: "Please enter your full name (at least 2 characters)." });
  }
  if (!EMAIL_RE.test(email)) {
    return res.status(400).json({ success: false, error: "Please enter a valid email address." });
  }
  if (password.length < 8 || password.length > 256) {
    return res.status(400).json({ success: false, error: "Please choose a password with at least 8 characters." });
  }

  try {
    const [existing] = await db.query(
      "SELECT user_id, password_hash, auth_version FROM users WHERE LOWER(email) = ? LIMIT 1",
      [email]
    );
    const pwHash = hashStaffPassword(password);
    let userId;
    let authVersion = 1;

    if (existing.length > 0) {
      if (existing[0].password_hash) {
        return res.status(409).json({
          success: false,
          error: "A Participant account with this email already exists. Sign in instead."
        });
      }
      // Seamlessly claim prior guest registration profile so all existing passes appear immediately
      userId = existing[0].user_id;
      authVersion = Number(existing[0].auth_version || 1);
      await db.query(
        `UPDATE users
         SET name = ?, password_hash = ?, uid = COALESCE(?, uid), college = COALESCE(?, college),
             phone = COALESCE(?, phone), user_type = ?
         WHERE user_id = ?`,
        [name, pwHash, uid, college, phone, userType, userId]
      );
    } else {
      const [ins] = await db.query(
        `INSERT INTO users (name, email, password_hash, auth_version, uid, college, phone, user_type)
         VALUES (?, ?, ?, 1, ?, ?, ?, ?)`,
        [name, email, pwHash, uid, college, phone, userType]
      );
      userId = ins.insertId;
    }

    logAudit("PARTICIPANT_SIGNUP", "user", userId, `${name} (${email}) created a participant account`, email);
    return await issueAuthResponse(req, res, {
      role: "participant",
      user_id: userId,
      name,
      email,
      auth_version: authVersion
    }, rememberMe);
  } catch (err) {
    if (err.code === "ER_DUP_ENTRY") {
      return res.status(409).json({ success: false, error: "An account with this email already exists. Sign in instead." });
    }
    console.error("Participant signup error:", err);
    return res.status(500).json({ success: false, error: "We couldn't create your account right now. Please try again." });
  }
});

app.post("/api/auth/signup", loginLimiter, noStore, async (req, res) => {
  const name = String(req.body?.name || "").trim().slice(0, 100);
  const email = String(req.body?.email || "").trim().toLowerCase().slice(0, 120);
  const password = String(req.body?.password || "");
  const workspaceName = String(req.body?.workspace_name || "").trim().slice(0, 120);
  const rememberMe = req.body?.remember_me === true;

  if (name.length < 2) {
    return res.status(400).json({ success: false, error: "Please enter your full name (at least 2 characters)." });
  }
  if (!EMAIL_RE.test(email)) {
    return res.status(400).json({ success: false, error: "Please enter a valid email address." });
  }
  if (workspaceName.length < 2) {
    return res.status(400).json({ success: false, error: "Enter a workspace name for your club or organization." });
  }
  if (password.length < 12 || password.length > 256) {
    return res.status(400).json({ success: false, error: "Password must be between 12 and 256 characters." });
  }

  let conn;
  try {
    conn = await db.getConnection();
    await conn.beginTransaction();
    const [existing] = await conn.query("SELECT staff_id FROM staff_users WHERE LOWER(email) = ? LIMIT 1", [email]);
    if (existing.length > 0) {
      await conn.rollback();
      return res.status(409).json({ success: false, error: "An account with this email already exists. Try signing in or resetting your password." });
    }

    const baseSlug = workspaceName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "").slice(0, 40) || "workspace";
    const workspaceSlug = `${baseSlug}-${crypto.randomBytes(8).toString("hex")}`;
    const [clubRes] = await conn.query(
      "INSERT INTO clubs (slug, name, tagline, accent_color) VALUES (?, ?, ?, ?)",
      [workspaceSlug, workspaceName, `Managed by ${name}`, "#4f46e5"]
    );
    const passwordHash = hashStaffPassword(password);
    const [ins] = await conn.query(
      "INSERT INTO staff_users (name, email, password_hash, role, club_id, active, verified, verified_at) VALUES (?, ?, ?, 'organizer', ?, 1, 0, NULL)",
      [name, email, passwordHash, clubRes.insertId]
    );
    await conn.commit();

    logAudit("ORGANIZER_SIGNUP", "staff", ins.insertId, `${name} (${email}) registered as organizer (pending platform admin verification)`, email);
    mailer.sendWelcomeOrganizer({ name, email }).catch(() => {});

    return res.json({
      success: true,
      pending_verification: true,
      role: "organizer",
      name,
      email,
      workspace_slug: workspaceSlug,
      message: "Organizer workspace submitted! Your account is pending verification from the Platform Admin. Once approved, you can sign in and publish events."
    });
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    if (err.code === "ER_DUP_ENTRY") {
      return res.status(409).json({ success: false, error: "An account with this email already exists." });
    }
    console.error("Signup error:", err);
    return res.status(500).json({ success: false, error: "Could not create account right now." });
  } finally {
    conn?.release();
  }
});

app.post("/api/participant/forgot-password", loginLimiter, noStore, async (req, res) => {
  const email = String(req.body?.email || "").trim().toLowerCase();
  if (!EMAIL_RE.test(email)) {
    return res.status(400).json({ success: false, error: "Enter a valid email address." });
  }

  try {
    const [rows] = await db.query(
      "SELECT user_id, name, email FROM users WHERE LOWER(email) = ? AND password_hash IS NOT NULL LIMIT 1",
      [email]
    );
    if (rows.length === 0) {
      return res.json({ success: true, message: "If a participant account exists for that email, reset instructions have been sent." });
    }

    const participant = rows[0];
    const code = String(crypto.randomInt(100000, 1000000));
    const codeHash = crypto.createHmac("sha256", AUTH_SECRET).update(`part:${participant.user_id}:${code}`).digest("hex");
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000);

    await db.query("UPDATE participant_password_resets SET used = 1 WHERE user_id = ? AND used = 0", [participant.user_id]);
    await db.query(
      "INSERT INTO participant_password_resets (user_id, email, code_hash, expires_at, used) VALUES (?, ?, ?, ?, 0)",
      [participant.user_id, participant.email, codeHash, expiresAt]
    );

    let emailed = false;
    try {
      emailed = await mailer.sendPasswordResetCode({ name: participant.name, email: participant.email, code });
    } catch (err) {
      console.error("[auth] Failed to email participant reset code:", err.message);
    }

    logAudit("PASSWORD_RESET_REQUESTED", "user", participant.user_id, `Participant reset code issued for ${participant.email}`, participant.email);

    const payload = { success: true, message: "If a participant account exists for that email, reset instructions have been sent." };
    if (!IS_PROD && !emailed) {
      payload.dev_reset_code = code;
      payload.message = "Use the 6-digit verification code shown below to reset your password.";
    }
    return res.json(payload);
  } catch (err) {
    console.error("Participant forgot password error:", err);
    return res.status(500).json({ success: false, error: "Could not process password reset request." });
  }
});

app.post("/api/participant/reset-password", loginLimiter, noStore, async (req, res) => {
  const email = String(req.body?.email || "").trim().toLowerCase();
  const code = String(req.body?.code || "").trim();
  const newPassword = String(req.body?.new_password || "");

  if (!EMAIL_RE.test(email) || !/^\d{6}$/.test(code)) {
    return res.status(400).json({ success: false, error: "Enter your email and the 6-digit reset code." });
  }
  if (newPassword.length < 8 || newPassword.length > 256) {
    return res.status(400).json({ success: false, error: "New password must be between 8 and 256 characters." });
  }

  let conn;
  try {
    conn = await db.getConnection();
    await conn.beginTransaction();
    const [rows] = await conn.query(
      `SELECT * FROM participant_password_resets
       WHERE LOWER(email) = ? AND used = 0 AND expires_at >= NOW()
       ORDER BY reset_id DESC LIMIT 1 FOR UPDATE`,
      [email]
    );
    if (rows.length === 0) {
      await conn.rollback();
      return res.status(400).json({ success: false, error: "Reset code is invalid or has expired. Request a new code." });
    }

    const record = rows[0];
    if (Number(record.attempt_count || 0) >= 5) {
      await conn.query("UPDATE participant_password_resets SET used = 1 WHERE reset_id = ?", [record.reset_id]);
      await conn.commit();
      return res.status(400).json({ success: false, error: "Reset code is invalid or has expired. Request a new code." });
    }
    const candidateHash = Buffer.from(crypto.createHmac("sha256", AUTH_SECRET).update(`part:${record.user_id}:${code}`).digest("hex"), "utf8");
    const expectedHash = Buffer.from(String(record.code_hash), "utf8");
    if (candidateHash.length !== expectedHash.length || !crypto.timingSafeEqual(candidateHash, expectedHash)) {
      const attempts = Number(record.attempt_count || 0) + 1;
      await conn.query("UPDATE participant_password_resets SET attempt_count = ?, used = ? WHERE reset_id = ?", [attempts, attempts >= 5 ? 1 : 0, record.reset_id]);
      await conn.commit();
      return res.status(400).json({ success: false, error: "Reset code is invalid or has expired. Request a new code." });
    }

    const newHash = hashStaffPassword(newPassword);
    await conn.query("UPDATE users SET password_hash = ?, auth_version = auth_version + 1 WHERE user_id = ?", [newHash, record.user_id]);
    await conn.query("UPDATE participant_password_resets SET used = 1 WHERE user_id = ?", [record.user_id]);
    await conn.commit();

    logAudit("PASSWORD_RESET_COMPLETED", "user", record.user_id, `Participant password reset completed for ${email}`, email);
    return res.json({ success: true, message: "Password updated! You can now sign in with your new password." });
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    console.error("Participant reset password error:", err);
    return res.status(500).json({ success: false, error: "Failed to reset password." });
  } finally {
    conn?.release();
  }
});

app.post("/api/auth/forgot-password", loginLimiter, async (req, res) => {
  res.setHeader("Cache-Control", "no-store, private");
  res.setHeader("Pragma", "no-cache");
  const email = String(req.body?.email || "").trim().toLowerCase();
  if (!EMAIL_RE.test(email)) {
    return res.status(400).json({ success: false, error: "Enter a valid email address." });
  }

  try {
    const [rows] = await db.query(
      "SELECT staff_id, name, email FROM staff_users WHERE LOWER(email) = ? AND active = 1 LIMIT 1",
      [email]
    );

    if (rows.length === 0) {
      return res.json({ success: true, message: "If an active account exists for that email, reset instructions have been sent." });
    }

    const staff = rows[0];
    const code = String(crypto.randomInt(100000, 1000000));
    const codeHash = crypto.createHmac("sha256", AUTH_SECRET).update(`${staff.staff_id}:${code}`).digest("hex");
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000);

    await db.query("UPDATE password_resets SET used = 1 WHERE staff_id = ? AND used = 0", [staff.staff_id]);
    await db.query(
      "INSERT INTO password_resets (staff_id, email, code_hash, expires_at, used) VALUES (?, ?, ?, ?, 0)",
      [staff.staff_id, staff.email, codeHash, expiresAt]
    );

    let emailed = false;
    try {
      emailed = await mailer.sendPasswordResetCode({ name: staff.name, email: staff.email, code });
    } catch (err) {
      console.error("[auth] Failed to email reset code:", err.message);
    }

    logAudit("PASSWORD_RESET_REQUESTED", "staff", staff.staff_id, `Reset code issued for ${staff.email}`, staff.email);

    const payload = { success: true, message: "If an active account exists for that email, reset instructions have been sent." };
    if (!IS_PROD && !emailed) {
      payload.dev_reset_code = code;
      payload.message = "Use the 6-digit verification code shown below to reset your password.";
    }
    return res.json(payload);
  } catch (err) {
    console.error("Forgot password error:", err);
    return res.status(500).json({ success: false, error: "Could not process password reset request." });
  }
});

app.post("/api/auth/reset-password", loginLimiter, async (req, res) => {
  res.setHeader("Cache-Control", "no-store, private");
  res.setHeader("Pragma", "no-cache");
  const email = String(req.body?.email || "").trim().toLowerCase();
  const code = String(req.body?.code || "").trim();
  const newPassword = String(req.body?.new_password || "");

  if (!EMAIL_RE.test(email) || !/^\d{6}$/.test(code)) {
    return res.status(400).json({ success: false, error: "Enter your email and the 6-digit reset code." });
  }
  if (newPassword.length < 12 || newPassword.length > 256) {
    return res.status(400).json({ success: false, error: "New password must be between 12 and 256 characters." });
  }

  let conn;
  try {
    conn = await db.getConnection();
    await conn.beginTransaction();
    const [rows] = await conn.query(
      `SELECT * FROM password_resets
       WHERE LOWER(email) = ? AND used = 0 AND expires_at >= NOW()
       ORDER BY reset_id DESC LIMIT 1 FOR UPDATE`,
      [email]
    );
    if (rows.length === 0) {
      await conn.rollback();
      return res.status(400).json({ success: false, error: "Reset code is invalid or has expired. Request a new code." });
    }

    const record = rows[0];
    if (Number(record.attempt_count || 0) >= 5) {
      await conn.query("UPDATE password_resets SET used = 1 WHERE reset_id = ?", [record.reset_id]);
      await conn.commit();
      return res.status(400).json({ success: false, error: "Reset code is invalid or has expired. Request a new code." });
    }
    const candidateHash = Buffer.from(crypto.createHmac("sha256", AUTH_SECRET).update(`${record.staff_id}:${code}`).digest("hex"), "utf8");
    const expectedHash = Buffer.from(String(record.code_hash), "utf8");
    if (candidateHash.length !== expectedHash.length || !crypto.timingSafeEqual(candidateHash, expectedHash)) {
      const attempts = Number(record.attempt_count || 0) + 1;
      await conn.query("UPDATE password_resets SET attempt_count = ?, used = ? WHERE reset_id = ?", [attempts, attempts >= 5 ? 1 : 0, record.reset_id]);
      await conn.commit();
      return res.status(400).json({ success: false, error: "Reset code is invalid or has expired. Request a new code." });
    }

    const newHash = hashStaffPassword(newPassword);
    await conn.query("UPDATE staff_users SET password_hash = ?, auth_version = auth_version + 1 WHERE staff_id = ?", [newHash, record.staff_id]);
    await conn.query("UPDATE password_resets SET used = 1 WHERE staff_id = ?", [record.staff_id]);
    await conn.commit();

    logAudit("PASSWORD_RESET_COMPLETED", "staff", record.staff_id, `Password reset completed for ${email}`, email);
    return res.json({ success: true, message: "Password updated! You can now sign in with your new password." });
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    console.error("Reset password error:", err);
    return res.status(500).json({ success: false, error: "Failed to reset password." });
  } finally {
    conn?.release();
  }
});

app.post("/api/auth/change-password", noStore, async (req, res) => {
  const session = verifySessionToken(extractAuthToken(req));
  if (!session) {
    return res.status(401).json({ success: false, error: "Please sign in to change your password." });
  }
  try {
    if (Number(session.epoch || 1) < await getSessionEpoch()) {
      return res.status(401).json({ success: false, error: "Your sign-in has expired. Please sign in again." });
    }
  } catch {
    return res.status(503).json({ success: false, error: "Sign-in is unavailable right now. Please try again shortly." });
  }

  const currentPassword = String(req.body?.current_password || "");
  const newPassword = String(req.body?.new_password || "");

  // Participant password change
  if (session.user_id && normalizeRole(session.role) === "participant") {
    if (!currentPassword || newPassword.length < 8 || newPassword.length > 256) {
      return res.status(400).json({ success: false, error: "Enter your current password and a new password (at least 8 characters)." });
    }
    try {
      const [rows] = await db.query(
        "SELECT user_id, name, email, password_hash, auth_version FROM users WHERE user_id = ? LIMIT 1",
        [session.user_id]
      );
      const participant = rows[0];
      if (!participant || !participant.password_hash || !verifyStaffPassword(currentPassword, participant.password_hash)) {
        return res.status(401).json({ success: false, error: "Current password is incorrect." });
      }
      const newHash = hashStaffPassword(newPassword);
      const nextVersion = Number(participant.auth_version || 1) + 1;
      await db.query("UPDATE users SET password_hash = ?, auth_version = ? WHERE user_id = ?", [newHash, nextVersion, participant.user_id]);
      logAudit("PASSWORD_CHANGED", "user", participant.user_id, `${participant.email} updated participant password`, participant.email);
      return await issueAuthResponse(req, res, {
        role: "participant",
        user_id: participant.user_id,
        name: participant.name,
        email: participant.email,
        auth_version: nextVersion
      }, Boolean(session.remember_me));
    } catch (err) {
      console.error("Participant change password error:", err);
      return res.status(500).json({ success: false, error: "Could not change password." });
    }
  }

  // Organizer / Staff password change
  if (!session.staff_id) {
    return res.status(400).json({
      success: false,
      error: "Site owner password is managed from the site configuration."
    });
  }
  if (!currentPassword || newPassword.length < 12 || newPassword.length > 256) {
    return res.status(400).json({ success: false, error: "Enter your current password and a new password (12–256 characters)." });
  }

  try {
    const [rows] = await db.query("SELECT staff_id, name, email, role, club_id, password_hash, auth_version, active FROM staff_users WHERE staff_id = ? LIMIT 1", [session.staff_id]);
    const staff = rows[0];
    if (!staff || !staff.active || !verifyStaffPassword(currentPassword, staff.password_hash)) {
      return res.status(401).json({ success: false, error: "Current password is incorrect." });
    }
    const newHash = hashStaffPassword(newPassword);
    const [updated] = await db.query(
      "UPDATE staff_users SET password_hash = ?, auth_version = auth_version + 1 WHERE staff_id = ? AND auth_version = ?",
      [newHash, staff.staff_id, Number(session.auth_version || 1)]
    );
    if (!updated.affectedRows) return res.status(409).json({ success: false, error: "Your account changed during this request. Sign in again and retry." });
    logAudit("PASSWORD_CHANGED", "staff", staff.staff_id, `${staff.email} updated account password`, staff.email);
    return await issueAuthResponse(req, res, {
      role: normalizeRole(staff.role),
      name: staff.name,
      email: staff.email,
      staff_id: staff.staff_id,
      club_id: staff.club_id || null,
      auth_version: Number(session.auth_version || 1) + 1
    }, Boolean(session.remember_me));
  } catch (err) {
    console.error("Change password error:", err);
    return res.status(500).json({ success: false, error: "Could not change password." });
  }
});

async function handleAuthMe(req, res) {
  res.setHeader("Cache-Control", "no-store, private");
  res.setHeader("Pragma", "no-cache");
  let session = verifySessionToken(extractAuthToken(req));
  let role = normalizeRole(session?.role);
  if (session) {
    try {
      if (Number(session.epoch || 1) < await getSessionEpoch()) session = null;
    } catch {
      return res.status(503).json({ authenticated: false, error: "Sign-in is unavailable right now. Please try again shortly." });
    }
  }
  if (session?.staff_id) {
    try {
      const [rows] = await db.query(
        "SELECT staff_id, name, email, role, club_id, active, verified, auth_version FROM staff_users WHERE staff_id = ? LIMIT 1",
        [session.staff_id]
      );
      const staff = rows[0];
      if (!staff || !staff.active || (staff.role === "organizer" && !Number(staff.verified)) || Number(session.auth_version || 1) !== Number(staff.auth_version || 1)) {
        session = null;
      } else {
        role = normalizeRole(staff.role);
        session = { ...session, ...staff, role };
      }
    } catch {
      return res.status(503).json({ authenticated: false, error: "Sign-in is unavailable right now. Please try again shortly." });
    }
  } else if (session?.user_id && role === "participant") {
    try {
      const [rows] = await db.query(
        "SELECT user_id, name, email, uid, college, phone, user_type, auth_version FROM users WHERE user_id = ? AND password_hash IS NOT NULL LIMIT 1",
        [session.user_id]
      );
      const participant = rows[0];
      if (!participant || Number(session.auth_version || 1) !== Number(participant.auth_version || 1)) {
        session = null;
      } else {
        session = { ...session, ...participant, role: "participant" };
      }
    } catch {
      return res.status(503).json({ authenticated: false, error: "Sign-in is unavailable right now. Please try again shortly." });
    }
  } else if (session && (role !== "super_admin" || String(session.email || "").toLowerCase() !== ADMIN_EMAIL)) {
    session = null;
  }
  if (!session) role = "";
  const isPlatformOwner = Boolean(session && role === "super_admin" && String(session.email || "").toLowerCase() === ADMIN_EMAIL);
  res.json({
    authenticated: Boolean(session && role),
    role: role || null,
    is_platform_owner: isPlatformOwner,
    name: session?.name || null,
    email: session?.email || null,
    staff_id: session?.staff_id || null,
    user_id: session?.user_id || null,
    club_id: session?.club_id || null,
    uid: session?.uid || null,
    college: session?.college || null,
    phone: session?.phone || null,
    user_type: session?.user_type || null
  });
}

app.get("/api/admin/me", handleAuthMe);
app.get("/api/auth/me", handleAuthMe);

app.post("/api/admin/logout", (req, res) => {
  const secureAttr = isSecureRequest(req) ? "; Secure" : "";
  res.setHeader("Cache-Control", "no-store, private");
  res.setHeader("Set-Cookie", `eventnexus_session=; HttpOnly; SameSite=${COOKIE_SAME_SITE}; Path=/; Max-Age=0${secureAttr}`);
  res.json({ success: true });
});
app.post("/api/auth/logout", (req, res) => {
  const secureAttr = isSecureRequest(req) ? "; Secure" : "";
  res.setHeader("Cache-Control", "no-store, private");
  res.setHeader("Set-Cookie", `eventnexus_session=; HttpOnly; SameSite=${COOKIE_SAME_SITE}; Path=/; Max-Age=0${secureAttr}`);
  res.json({ success: true });
});

// ===============================
// PUBLIC: GET ALL EVENTS (WITH LIVE COUNTS + RATINGS)
// ===============================
app.get("/api/events", async (req, res) => {
  const cached = apiCache.get("public:events");
  if (cached) {
    res.setHeader("X-Cache", "HIT");
    return res.json(cached);
  }
  try {
    const [rows] = await db.query(`
      SELECT
        e.*,
        COALESCE(reg.registered_count, 0) AS registered_count,
        COALESCE(reg.waitlist_count, 0) AS waitlist_count,
        COALESCE(reg.checked_in_count, 0) AS checked_in_count,
        COALESCE(rev.avg_rating, 0) AS avg_rating,
        COALESCE(rev.review_count, 0) AS review_count
      FROM events e
      LEFT JOIN (
        SELECT
          event_id,
          SUM(CASE WHEN status IS NULL OR status = 'confirmed' THEN 1 ELSE 0 END) AS registered_count,
          SUM(CASE WHEN status = 'waitlisted' THEN 1 ELSE 0 END) AS waitlist_count,
          SUM(CASE WHEN checked_in = 1 THEN 1 ELSE 0 END) AS checked_in_count
        FROM registrations
        GROUP BY event_id
      ) reg ON reg.event_id = e.event_id
      LEFT JOIN (
        SELECT event_id, ROUND(AVG(rating), 1) AS avg_rating, COUNT(*) AS review_count
        FROM reviews
        GROUP BY event_id
      ) rev ON rev.event_id = e.event_id
      ORDER BY e.event_date ASC, e.event_id DESC
    `);
    const publicRows = rows.map(({ certificate_config_json, certificate_released_at, ...event }) => event);
    apiCache.set("public:events", publicRows, 4000);
    res.setHeader("X-Cache", "MISS");
    res.json(publicRows);
  } catch (err) {
    console.error("Get events error:", err);
    res.status(500).json({ error: "Failed to load events." });
  }
});

// ===============================
// PUBLIC: SINGLE EVENT
// ===============================
app.post("/api/events/:id/view", lookupLimiter, async (req, res) => {
  const eventId = Number(req.params.id);
  if (!Number.isInteger(eventId) || eventId < 1) return res.status(400).json({ success: false, error: "Invalid event ID." });
  try {
    const [events] = await db.query("SELECT event_id FROM events WHERE event_id = ? LIMIT 1", [eventId]);
    if (!events.length) return res.status(404).json({ success: false, error: "Event not found." });
    await db.query(
      `INSERT INTO event_view_metrics (event_id, view_date, view_count) VALUES (?, CURRENT_DATE(), 1)
       ON DUPLICATE KEY UPDATE view_count = view_count + 1`,
      [eventId]
    );
    res.status(204).end();
  } catch {
    res.status(503).json({ success: false, error: "Could not record this event view." });
  }
});

app.get("/api/events/:id", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) {
    return res.status(400).json({ error: "Invalid event ID." });
  }

  try {
    const [rows] = await db.query(
      `
      SELECT
        e.*,
        COALESCE(reg.registered_count, 0) AS registered_count,
        COALESCE(reg.waitlist_count, 0) AS waitlist_count,
        COALESCE(reg.checked_in_count, 0) AS checked_in_count,
        COALESCE(rev.avg_rating, 0) AS avg_rating,
        COALESCE(rev.review_count, 0) AS review_count
      FROM events e
      LEFT JOIN (
        SELECT
          event_id,
          SUM(CASE WHEN status IS NULL OR status = 'confirmed' THEN 1 ELSE 0 END) AS registered_count,
          SUM(CASE WHEN status = 'waitlisted' THEN 1 ELSE 0 END) AS waitlist_count,
          SUM(CASE WHEN checked_in = 1 THEN 1 ELSE 0 END) AS checked_in_count
        FROM registrations
        WHERE event_id = ?
        GROUP BY event_id
      ) reg ON reg.event_id = e.event_id
      LEFT JOIN (
        SELECT event_id, ROUND(AVG(rating), 1) AS avg_rating, COUNT(*) AS review_count
        FROM reviews
        WHERE event_id = ?
        GROUP BY event_id
      ) rev ON rev.event_id = e.event_id
      WHERE e.event_id = ?
      `,
      [id, id, id]
    );
    if (rows.length === 0) {
      return res.status(404).json({ error: "Event not found." });
    }
    const { certificate_config_json, certificate_released_at, ...publicEvent } = rows[0];
    res.json(publicEvent);
  } catch (err) {
    console.error("Get single event error:", err);
    res.status(500).json({ error: "Failed to load event details." });
  }
});

// ===============================
// PUBLIC: VALIDATE PROMO CODE
// ===============================
app.post("/api/promo-codes/validate", lookupLimiter, async (req, res) => {
  const code = String(req.body?.code || "").trim().toUpperCase();
  const eventId = Number(req.body?.event_id);

  if (!/^[A-Z0-9_-]{3,40}$/.test(code)) return res.status(400).json({ valid: false, error: "Enter a valid promo code." });
  if (!Number.isInteger(eventId) || eventId < 1) return res.status(400).json({ valid: false, error: "Select a valid event." });

  try {
    const [promos] = await db.query("SELECT * FROM promo_codes WHERE UPPER(code) = ?", [code]);
    if (promos.length === 0) {
      return res.status(404).json({ valid: false, error: "Promo code not found." });
    }
    const p = promos[0];
    if (!p.active) return res.status(400).json({ valid: false, error: "This promo code is currently inactive." });
    if (p.event_id && eventId && Number(p.event_id) !== eventId) {
      return res.status(400).json({ valid: false, error: "This promo code is not valid for this event." });
    }
    if (p.max_uses && p.used_count >= p.max_uses) {
      return res.status(400).json({ valid: false, error: "This promo code has reached its redemption limit." });
    }
    if (isDateExpired(p.expires_at)) {
      return res.status(400).json({ valid: false, error: "This promo code has expired." });
    }

    const [evRows] = await db.query("SELECT fee FROM events WHERE event_id = ?", [eventId]);
    if (evRows.length === 0) return res.status(404).json({ valid: false, error: "Event not found." });
    if (Number(evRows[0].fee || 0) <= 0) return res.status(400).json({ valid: false, error: "Promo codes apply only to paid events." });
    const originalFee = Number(evRows[0].fee || 0);

    const discountAmount = Math.round(((originalFee * p.discount_percent) / 100) * 100) / 100;
    const finalFee = Math.max(0, Math.round((originalFee - discountAmount) * 100) / 100);

    res.json({
      valid: true,
      code: p.code,
      discount_percent: p.discount_percent,
      original_fee: originalFee,
      discount_amount: discountAmount,
      final_fee: finalFee
    });
  } catch (err) {
    console.error("Promo validate error:", err);
    res.status(500).json({ valid: false, error: "Could not validate promo code." });
  }
});

// ===============================
// PUBLIC: REGISTER USER + EVENT (TRANSACTIONAL + WAITLIST + PROMO)
// ===============================
app.post("/api/register", registerLimiter, async (req, res) => {
  try {
    const [mRows] = await db.query(
      "SELECT setting_key, setting_value FROM platform_settings WHERE setting_key IN ('maintenance_mode', 'maintenance_message')"
    );
    const mMap = Object.fromEntries((mRows || []).map((r) => [r.setting_key, r.setting_value]));
    if (String(mMap.maintenance_mode || "").toLowerCase() === "true") {
      return res.status(503).json({
        success: false,
        maintenance: true,
        error: mMap.maintenance_message || "EventNexus is temporarily paused for maintenance. New registrations will reopen shortly."
      });
    }
  } catch { /* ignore if platform_settings table is not yet initialized */ }

  const name = String(req.body?.name || "").trim();
  const email = String(req.body?.email || "").trim().toLowerCase();
  const uid = String(req.body?.uid || "").trim();
  const college = String(req.body?.college || "").trim();
  const phone = String(req.body?.phone || "").trim();
  const user_type = String(req.body?.user_type || "").trim().toLowerCase();
  const registrationSource = String(req.body?.registration_source || "").trim().replace(/[^a-zA-Z0-9 _.:/-]/g, "").slice(0, 120) || "direct";
  const event_id = Number(req.body?.event_id);
  const allow_waitlist = req.body?.allow_waitlist === true;
  const rawPromo = String(req.body?.promo_code || "").trim().toUpperCase();
  const tier_id = req.body?.tier_id ? Number(req.body.tier_id) : null;
  const team_mode = String(req.body?.team_mode || "").trim().toLowerCase();
  const team_name = String(req.body?.team_name || "").trim().slice(0, 120);
  const team_invite_code = String(req.body?.team_invite_code || "").trim().toUpperCase();
  const custom_answers = req.body?.custom_answers && typeof req.body.custom_answers === "object" ? req.body.custom_answers : null;
  const rawPaymentRef = String(req.body?.payment_reference || "").trim().replace(/[^a-zA-Z0-9 _.-]/g, "").slice(0, 64);

  if (name.length < 2 || name.length > 100) {
    return res.status(400).json({ success: false, error: "Please enter a valid full name." });
  }
  if (!EMAIL_RE.test(email)) {
    return res.status(400).json({ success: false, error: "Please enter a valid email address." });
  }
  if (!uid || uid.length > 50 || !college || college.length > 100 || !phone || phone.length > 20 || email.length > 100) {
    return res.status(400).json({ success: false, error: "UID, organization, and phone number are required." });
  }
  if (user_type !== "student" && user_type !== "professional") {
    return res.status(400).json({ success: false, error: "Participant type must be student or professional." });
  }
  if (!Number.isInteger(event_id) || event_id < 1) {
    return res.status(400).json({ success: false, error: "Invalid event selected." });
  }

  let conn;
  try {
    conn = await db.getConnection();
    await conn.beginTransaction();

    const [eventRows] = await conn.query("SELECT * FROM events WHERE event_id = ? FOR UPDATE", [event_id]);
    if (eventRows.length === 0) {
      await conn.rollback();
      return res.status(404).json({ success: false, error: "Event not found." });
    }
    const event = eventRows[0];

    if (isDateExpired(event.event_date)) {
      await conn.rollback();
      return res.status(400).json({
        success: false,
        ended: true,
        error: "Registration has closed because this event has already ended."
      });
    }

    let regStatus = "confirmed";
    let confirmedBefore = 0;
    if (event.event_type === "limited" && Number(event.max_slots) > 0) {
      const [countRows] = await conn.query(
        "SELECT COUNT(*) AS count FROM registrations WHERE event_id = ? AND (status IS NULL OR status = 'confirmed')",
        [event_id]
      );
      confirmedBefore = Number(countRows[0].count || 0);
      if (confirmedBefore >= event.max_slots) {
        if (!allow_waitlist) {
          await conn.rollback();
          return res.status(409).json({
            success: false,
            full: true,
            error: "This event has reached maximum capacity. You can join the waitlist."
          });
        }
        regStatus = "waitlisted";
      }
    }

    // Validate selected ticket tier (if any)
    let baseFee = Number(event.fee || 0);
    let resolvedTierId = null;
    if (tier_id && Number.isInteger(tier_id)) {
      const [tierRows] = await conn.query("SELECT * FROM ticket_tiers WHERE tier_id = ? AND event_id = ? FOR UPDATE", [tier_id, event_id]);
      if (tierRows.length === 0) {
        await conn.rollback();
        return res.status(400).json({ success: false, error: "Selected ticket tier is invalid." });
      }
      const tier = tierRows[0];
      if (tier.max_slots) {
        const [tCount] = await conn.query(
          "SELECT COUNT(*) AS count FROM registrations WHERE tier_id = ? AND (status IS NULL OR status = 'confirmed')",
          [tier_id]
        );
        if (tCount[0].count >= tier.max_slots && regStatus === "confirmed") {
          await conn.rollback();
          return res.status(409).json({ success: false, error: `Ticket tier "${tier.name}" is sold out.` });
        }
      }
      baseFee = Number(tier.price || 0);
      resolvedTierId = tier.tier_id;
    }

    // Handle Hackathon Team create / join
    let resolvedTeamId = null;
    let resolvedTeamCode = null;
    let resolvedTeamName = null;
    if (event.team_enabled && (team_mode === "create" || team_mode === "join")) {
      if (team_mode === "create") {
        if (team_name.length < 2) {
          await conn.rollback();
          return res.status(400).json({ success: false, error: "Enter a team name (at least 2 characters)." });
        }
        resolvedTeamCode = `TM-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
        const [tRes] = await conn.query(
          "INSERT INTO teams (event_id, team_name, invite_code, max_members) VALUES (?, ?, ?, ?)",
          [event_id, team_name, resolvedTeamCode, Number(event.max_team_size) || 4]
        );
        resolvedTeamId = tRes.insertId;
        resolvedTeamName = team_name;
      } else if (team_mode === "join") {
        const [tRows] = await conn.query("SELECT * FROM teams WHERE UPPER(invite_code) = ? AND event_id = ? FOR UPDATE", [team_invite_code, event_id]);
        if (tRows.length === 0) {
          await conn.rollback();
          return res.status(404).json({ success: false, error: `Team invite code "${team_invite_code}" not found for this event.` });
        }
        const team = tRows[0];
        const [mCount] = await conn.query("SELECT COUNT(*) AS count FROM registrations WHERE team_id = ?", [team.team_id]);
        if (mCount[0].count >= team.max_members) {
          await conn.rollback();
          return res.status(409).json({ success: false, error: `Team "${team.team_name}" is already full (${team.max_members} members).` });
        }
        resolvedTeamId = team.team_id;
        resolvedTeamCode = team.invite_code;
        resolvedTeamName = team.team_name;
      }
    }

    // Validate required custom event questions
    const [qRows] = await conn.query("SELECT question_id, label, required FROM event_questions WHERE event_id = ?", [event_id]);
    const cleanedAnswers = {};
    for (const q of qRows) {
      const val = custom_answers ? String(custom_answers[q.question_id] ?? custom_answers[q.label] ?? "").trim().slice(0, 300) : "";
      if (q.required && !val) {
        await conn.rollback();
        return res.status(400).json({ success: false, error: `Please answer required field: "${q.label}".` });
      }
      if (val) cleanedAnswers[q.label] = val;
    }
    const answersJson = Object.keys(cleanedAnswers).length > 0 ? JSON.stringify(cleanedAnswers) : null;

    // Apply promo code atomically if provided
    let appliedPromo = null;
    let discountAmount = 0;

    if (rawPromo && baseFee > 0) {
      const [promoRows] = await conn.query("SELECT * FROM promo_codes WHERE UPPER(code) = ? FOR UPDATE", [rawPromo]);
      if (promoRows.length === 0) {
        await conn.rollback();
        return res.status(400).json({ success: false, error: "Invalid promo code." });
      }
      const p = promoRows[0];
      const expired = isDateExpired(p.expires_at);
      if (!p.active || expired || (p.event_id && Number(p.event_id) !== event_id) || (p.max_uses && p.used_count >= p.max_uses)) {
        await conn.rollback();
        return res.status(400).json({ success: false, error: "Promo code is expired, inactive, or fully redeemed." });
      }
      discountAmount = Math.round(((baseFee * p.discount_percent) / 100) * 100) / 100;
      appliedPromo = p.code;
      await conn.query("UPDATE promo_codes SET used_count = used_count + 1 WHERE promo_id = ?", [p.promo_id]);
    }

    const finalFee = Math.max(0, Math.round((baseFee - discountAmount) * 100) / 100);
    const submittedTxn = finalFee > 0 && rawPaymentRef.length >= 6 ? rawPaymentRef : null;
    const paymentStatus = regStatus === "confirmed" && finalFee > 0
      ? (submittedTxn ? "pending_verification" : "pending")
      : "not_required";
    const paymentMethod = submittedTxn ? "upi" : null;

    const [existingUsers] = await conn.query("SELECT user_id FROM users WHERE email = ?", [email]);
    let userId;
    if (existingUsers.length > 0) {
      userId = existingUsers[0].user_id;
      await conn.query(
        `UPDATE users
         SET uid = COALESCE(NULLIF(uid, ''), ?),
             college = COALESCE(NULLIF(college, ''), ?),
             phone = COALESCE(NULLIF(phone, ''), ?)
         WHERE user_id = ?`,
        [uid, college, phone, userId]
      );
    } else {
      const [userRes] = await conn.query(
        `INSERT INTO users (name, email, uid, college, phone, user_type)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [name, email, uid, college, phone, user_type]
      );
      userId = userRes.insertId;
    }

    const passCode = generatePassCode();
    const [regRes] = await conn.query(
      `INSERT INTO registrations (user_id, event_id, tier_id, team_id, custom_answers_json, status, pass_code, fee_amount, promo_code, discount_amount, registration_source, payment_status, payment_method, payment_reference)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [userId, event_id, resolvedTierId, resolvedTeamId, answersJson, regStatus, passCode, finalFee, appliedPromo, discountAmount, registrationSource, paymentStatus, paymentMethod, submittedTxn]
    );
    const regId = regRes.insertId;

    await conn.commit();

    // Non-blocking webhooks (new registration + 80%/100% capacity milestones)
    dispatchEventWebhooks(db, "registration.created", `New Registration: ${event.event_name}`, `${name} (${user_type}) registered with status ${regStatus}.`, {
      Attendee: name,
      Status: regStatus.toUpperCase(),
      Fee: finalFee > 0 ? `INR ${finalFee.toFixed(2)}` : "Free",
      ...(resolvedTeamName ? { Team: `${resolvedTeamName} (${resolvedTeamCode})` } : {})
    });
    if (regStatus === "confirmed" && event.event_type === "limited" && Number(event.max_slots) > 0) {
      const newCount = confirmedBefore + 1;
      const pct = (newCount / event.max_slots) * 100;
      const prevPct = (confirmedBefore / event.max_slots) * 100;
      if (newCount >= event.max_slots) {
        dispatchEventWebhooks(db, "event.capacity_100", `Capacity Reached (100%): ${event.event_name}`, `All ${event.max_slots} seats are now filled. Waitlist is active.`, { Filled: `${newCount}/${event.max_slots}` });
      } else if (pct >= 80 && prevPct < 80) {
        dispatchEventWebhooks(db, "event.capacity_80", `80% Capacity Alert: ${event.event_name}`, `${newCount} of ${event.max_slots} seats are now claimed.`, { Filled: `${newCount}/${event.max_slots}` });
      }
    }

    mailer
      .sendRegistrationConfirmation({
        attendee: { name, email },
        event,
        registration: { reg_id: regId, pass_code: passCode, status: regStatus, fee_amount: finalFee }
      })
      .catch((mailErr) => console.error("[mailer] Confirmation email error:", mailErr.message));

    res.json({
      success: true,
      reg_id: regId,
      user_id: userId,
      pass_code: passCode,
      status: regStatus,
      fee_amount: finalFee,
      promo_code: appliedPromo,
      discount_amount: discountAmount,
      payment_status: paymentStatus,
      payment_reference: submittedTxn,
      upi_id: UPI_PAYMENT_ID,
      online_payment_available: getGatewayConfig().configured,
      team_name: resolvedTeamName,
      team_invite_code: resolvedTeamCode
    });
  } catch (err) {
    if (conn) {
      try { await conn.rollback(); } catch { /* connection may already be closed */ }
    }
    if (err.code === "ER_DUP_ENTRY") {
      return res.status(409).json({
        success: false,
        error: "This email is already registered for this event."
      });
    }
    console.error("Register error:", err);
    res.status(500).json({ success: false, error: "Registration failed due to a server error." });
  } finally {
    conn?.release();
  }
});

// ===============================
// PUBLIC: MY REGISTERED EVENTS & PASSES (BY EMAIL OR PASS CODE)
// ===============================
async function handleMyEventsLookup(req, res) {
  let email = String(req.query.email || "").trim().toLowerCase();
  const code = String(req.query.code || "").trim().toUpperCase();

  // If signed in and no explicit email/code was passed, load the signed-in user's events directly
  if (!email && !code) {
    const session = verifySessionToken(extractAuthToken(req));
    if (session?.email && EMAIL_RE.test(String(session.email).toLowerCase())) {
      email = String(session.email).toLowerCase();
    }
  }

  let whereSql = "";
  let params = [];
  let queryType = "";

  if (email) {
    if (!EMAIL_RE.test(email) || email.length > 100) {
      return res.status(400).json({ error: "Please enter a valid email address." });
    }
    whereSql = "LOWER(u.email) = ?";
    params = [email];
    queryType = "email";
  } else if (code) {
    if (!PASS_CODE_RE.test(code)) {
      return res.status(400).json({ error: "Please enter a valid email address or pass code." });
    }
    whereSql = "r.pass_code = ?";
    params = [code];
    queryType = "code";
  } else {
    return res.status(400).json({ error: "Please enter the email address you used to register." });
  }

  try {
    const [rows] = await db.query(`
      SELECT
        r.reg_id,
        r.pass_code,
        COALESCE(r.status, 'confirmed') AS status,
        r.checked_in,
        r.checked_in_at,
        r.fee_amount,
        r.promo_code,
        r.discount_amount,
        r.payment_status,
        r.payment_method,
        r.payment_reference,
        r.paid_at,
        r.reg_date,
        t.name AS tier_name,
        u.name,
        u.email,
        u.college,
        e.event_id,
        e.event_name,
        e.event_date,
        e.event_time,
        e.location,
        e.category,
        e.fee,
        e.description,
        e.certificate_released,
        c.name AS club_name,
        c.slug AS club_slug
      FROM registrations r
      JOIN users u ON r.user_id = u.user_id
      JOIN events e ON r.event_id = e.event_id
      LEFT JOIN ticket_tiers t ON t.tier_id = r.tier_id
      LEFT JOIN clubs c ON c.club_id = e.club_id
      WHERE ${whereSql}
      ORDER BY e.event_date DESC, r.reg_date DESC
      LIMIT 100
    `, params);
    const participantName = rows.length ? rows[0].name : null;
    const resolvedEmail = email || (rows.length ? rows[0].email : null);
    res.json({
      query_type: queryType,
      email: resolvedEmail,
      participant_name: participantName,
      passes: rows,
      upi_id: UPI_PAYMENT_ID
    });
  } catch (err) {
    console.error("My events lookup error:", err);
    res.status(500).json({ error: "We couldn't load your registered events right now. Please try again." });
  }
}

app.get("/api/my-events", lookupLimiter, noStore, handleMyEventsLookup);
app.get("/api/my-passes", lookupLimiter, noStore, handleMyEventsLookup);

app.post("/api/my-passes/submit-payment", lookupLimiter, async (req, res) => {
  const passCode = String(req.body?.pass_code || "").trim().toUpperCase();
  const transactionId = String(req.body?.transaction_id || "").trim().replace(/[^a-zA-Z0-9 _.-]/g, "").slice(0, 64);

  if (!PASS_CODE_RE.test(passCode)) {
    return res.status(400).json({ success: false, error: "Enter a valid pass code." });
  }
  if (transactionId.length < 6) {
    return res.status(400).json({ success: false, error: "Please enter a valid UPI Transaction ID / UTR number (at least 6 characters)." });
  }

  try {
    const [rows] = await db.query(
      `SELECT r.reg_id, r.fee_amount, r.payment_status, r.status, u.name, u.email, e.event_name
       FROM registrations r
       JOIN users u ON r.user_id = u.user_id
       JOIN events e ON r.event_id = e.event_id
       WHERE r.pass_code = ?
       LIMIT 1`,
      [passCode]
    );
    if (rows.length === 0) {
      return res.status(404).json({ success: false, error: "Registration pass not found." });
    }
    const rec = rows[0];
    if (rec.status === "waitlisted") {
      return res.status(400).json({ success: false, error: "Payment is only needed once your waitlist spot is confirmed." });
    }
    if (Number(rec.fee_amount || 0) <= 0) {
      return res.status(400).json({ success: false, error: "This event is free — no payment is required." });
    }
    if (rec.payment_status === "paid") {
      return res.json({ success: true, already_verified: true, payment_status: "paid", message: "Your payment is already verified!" });
    }

    await db.query(
      `UPDATE registrations
       SET payment_status = 'pending_verification', payment_method = 'upi', payment_reference = ?, paid_at = NULL
       WHERE reg_id = ?`,
      [transactionId, rec.reg_id]
    );
    logAudit("PAYMENT_PROOF_SUBMITTED", "registration", rec.reg_id, `${rec.name} submitted UPI Transaction ID ${transactionId} for ${rec.event_name}`, rec.email);
    res.json({
      success: true,
      payment_status: "pending_verification",
      payment_reference: transactionId,
      upi_id: UPI_PAYMENT_ID,
      message: "Transaction ID submitted! Your registration will be verified once approved by the organizer."
    });
  } catch (err) {
    console.error("Submit UPI payment error:", err);
    res.status(500).json({ success: false, error: "Could not submit transaction ID right now. Please try again." });
  }
});

app.post("/api/my-passes/cancel", lookupLimiter, async (req, res) => {
  const email = String(req.body?.email || "").trim().toLowerCase();
  const passCode = String(req.body?.pass_code || "").trim().toUpperCase();

  if (!EMAIL_RE.test(email) || email.length > 100 || !PASS_CODE_RE.test(passCode)) {
    return res.status(400).json({ success: false, error: "Email and pass code are required." });
  }

  let conn;
  try {
    conn = await db.getConnection();
    await conn.beginTransaction();

    const [candidateRows] = await conn.query(
      `SELECT r.event_id FROM registrations r JOIN users u ON r.user_id = u.user_id
       WHERE LOWER(u.email) = ? AND r.pass_code = ? LIMIT 1`,
      [email, passCode]
    );
    if (candidateRows.length === 0) {
      await conn.rollback();
      return res.status(404).json({ success: false, error: "Matching registration not found." });
    }
    await conn.query("SELECT event_id FROM events WHERE event_id = ? FOR UPDATE", [candidateRows[0].event_id]);

    const [rows] = await conn.query(
      `SELECT r.reg_id, r.event_id, COALESCE(r.status, 'confirmed') AS status, r.checked_in, u.name, e.event_name
       FROM registrations r
       JOIN users u ON r.user_id = u.user_id
       JOIN events e ON r.event_id = e.event_id
       WHERE LOWER(u.email) = ? AND r.pass_code = ?
       FOR UPDATE`,
      [email, passCode]
    );

    if (rows.length === 0) {
      await conn.rollback();
      return res.status(404).json({ success: false, error: "Matching registration not found." });
    }
    const target = rows[0];
    if (Number(target.checked_in) === 1) {
      await conn.rollback();
      return res.status(400).json({ success: false, error: "Cannot cancel after check-in." });
    }

    await conn.query("DELETE FROM registrations WHERE reg_id = ?", [target.reg_id]);

    let promoted = null;
    if (target.status === "confirmed") {
      const [waitRows] = await conn.query(
        `SELECT r.reg_id, r.pass_code, r.fee_amount, u.name, u.email, e.event_name
         FROM registrations r
         JOIN users u ON r.user_id = u.user_id
         JOIN events e ON r.event_id = e.event_id
         WHERE r.event_id = ? AND r.status = 'waitlisted'
         ORDER BY r.reg_date ASC, r.reg_id ASC
         LIMIT 1 FOR UPDATE`,
        [target.event_id]
      );
      if (waitRows.length > 0) {
        const w = waitRows[0];
        const nextPay = Number(w.fee_amount || 0) > 0 ? "pending" : "not_required";
        await conn.query("UPDATE registrations SET status = 'confirmed', payment_status = ? WHERE reg_id = ?", [nextPay, w.reg_id]);
        promoted = w;
      }
    }

    await conn.commit();

    logAudit("SELF_CANCEL", "registration", target.reg_id, `${target.name} self-canceled pass ${passCode} (${target.event_name})`, email);
    if (promoted) {
      mailer
        .sendWaitlistPromotion({
          attendee: { name: promoted.name, email: promoted.email },
          event: { event_name: promoted.event_name },
          registration: { pass_code: promoted.pass_code, fee_amount: promoted.fee_amount }
        })
        .catch(() => {});
    }

    res.json({ success: true });
  } catch (err) {
    if (conn) {
      try { await conn.rollback(); } catch { /* connection may already be closed */ }
    }
    console.error("Self-cancel error:", err);
    res.status(500).json({ success: false, error: "Could not cancel registration." });
  } finally {
    conn?.release();
  }
});

// ===============================
// PUBLIC: EVENT REVIEWS & ANNOUNCEMENTS
// ===============================
app.get("/api/events/:id/reviews", async (req, res) => {
  const eventId = Number(req.params.id);
  if (!Number.isInteger(eventId) || eventId < 1) return res.status(400).json({ error: "Invalid event ID." });

  try {
    const [rows] = await db.query(
      `SELECT rv.review_id, rv.rating, rv.comment, rv.created_at, u.name, u.user_type
       FROM reviews rv
       JOIN users u ON rv.user_id = u.user_id
       WHERE rv.event_id = ?
       ORDER BY rv.created_at DESC`,
      [eventId]
    );
    const avg = rows.length ? Number((rows.reduce((s, r) => s + Number(r.rating), 0) / rows.length).toFixed(1)) : 0;
    res.json({ reviews: rows, avg_rating: avg, count: rows.length });
  } catch (err) {
    console.error("Reviews fetch error:", err);
    res.status(500).json({ error: "Failed to load reviews." });
  }
});

app.post("/api/events/:id/reviews", lookupLimiter, async (req, res) => {
  const eventId = Number(req.params.id);
  const email = String(req.body?.email || "").trim().toLowerCase();
  const passCode = String(req.body?.pass_code || "").trim().toUpperCase();
  const rating = Number(req.body?.rating);
  const comment = String(req.body?.comment || "").trim().slice(0, 600);

  if (!Number.isInteger(eventId) || eventId < 1) return res.status(400).json({ success: false, error: "Invalid event ID." });
  if (!EMAIL_RE.test(email) || email.length > 100 || !PASS_CODE_RE.test(passCode)) {
    return res.status(400).json({ success: false, error: "Enter your registration email and pass code." });
  }
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    return res.status(400).json({ success: false, error: "Rating must be between 1 and 5 stars." });
  }

  try {
    const [regRows] = await db.query(
      `SELECT u.user_id FROM registrations r
       JOIN users u ON r.user_id = u.user_id
       JOIN events e ON e.event_id = r.event_id
       WHERE r.event_id = ? AND LOWER(u.email) = ? AND r.pass_code = ?
         AND (r.status = 'confirmed') AND (e.event_date <= CURDATE() OR r.checked_in = 1)`,
      [eventId, email, passCode]
    );
    if (regRows.length === 0) {
      return res.status(403).json({
        success: false,
        error: "Only registered attendees of this event can submit a verified review."
      });
    }

    const userId = regRows[0].user_id;
    await db.query(
      `INSERT INTO reviews (event_id, user_id, rating, comment)
       VALUES (?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE rating = VALUES(rating), comment = VALUES(comment), created_at = CURRENT_TIMESTAMP`,
      [eventId, userId, rating, comment]
    );

    res.json({ success: true });
  } catch (err) {
    console.error("Review submit error:", err);
    res.status(500).json({ success: false, error: "Could not save review." });
  }
});

app.get("/api/events/:id/announcements", async (req, res) => {
  const eventId = Number(req.params.id);
  if (!Number.isInteger(eventId) || eventId < 1) return res.status(400).json({ error: "Invalid event ID." });

  try {
    const [rows] = await db.query(
      "SELECT announcement_id, event_id, title, message, created_at FROM announcements WHERE event_id = ? ORDER BY created_at DESC",
      [eventId]
    );
    res.json({ announcements: rows });
  } catch (err) {
    console.error("Announcements fetch error:", err);
    res.status(500).json({ error: "Failed to load announcements." });
  }
});

// ===============================
// ADMIN & ORGANIZER: SCOPED EVENTS LIST + CRUD
// ===============================
app.get("/api/admin/events", requireAdmin, async (req, res) => {
  const scope = getEventScopeClause(req.admin, "e");
  try {
    const [rows] = await db.query(
      `
      SELECT
        e.*,
        c.name AS club_name,
        c.slug AS club_slug,
        COALESCE(reg.registered_count, 0) AS registered_count,
        COALESCE(reg.waitlist_count, 0) AS waitlist_count,
        COALESCE(reg.checked_in_count, 0) AS checked_in_count,
        COALESCE(rev.avg_rating, 0) AS avg_rating,
        COALESCE(rev.review_count, 0) AS review_count
      FROM events e
      LEFT JOIN clubs c ON c.club_id = e.club_id
      LEFT JOIN (
        SELECT
          event_id,
          SUM(CASE WHEN status IS NULL OR status = 'confirmed' THEN 1 ELSE 0 END) AS registered_count,
          SUM(CASE WHEN status = 'waitlisted' THEN 1 ELSE 0 END) AS waitlist_count,
          SUM(CASE WHEN checked_in = 1 THEN 1 ELSE 0 END) AS checked_in_count
        FROM registrations
        GROUP BY event_id
      ) reg ON reg.event_id = e.event_id
      LEFT JOIN (
        SELECT event_id, ROUND(AVG(rating), 1) AS avg_rating, COUNT(*) AS review_count
        FROM reviews
        GROUP BY event_id
      ) rev ON rev.event_id = e.event_id
      ${scope.clause}
      ORDER BY e.event_date ASC, e.event_id DESC
      `,
      scope.params
    );
    res.json(rows);
  } catch (err) {
    console.error("Scoped admin events error:", err);
    res.status(500).json({ error: "Failed to load managed events." });
  }
});

app.post("/api/add-event", requireAdmin, async (req, res) => {
  const { data, error } = validateEventPayload(req.body);
  if (error) return res.status(400).json({ success: false, error });

  if (req.admin.role !== "super_admin") data.club_id = req.admin.club_id;
  const createdByStaffId = req.admin.staff_id || null;

  try {
    if (data.club_id === null) {
      const [defaults] = await db.query("SELECT club_id FROM clubs WHERE slug = 'ascent-circle' LIMIT 1");
      data.club_id = defaults[0]?.club_id ?? null;
    }
    if (data.club_id !== null) {
      const [clubRows] = await db.query("SELECT club_id FROM clubs WHERE club_id = ? LIMIT 1", [data.club_id]);
      if (clubRows.length === 0) return res.status(400).json({ success: false, error: "Select a valid club workspace." });
    }
    const [result] = await db.query(
      `INSERT INTO events (event_name, location, event_date, event_time, description, event_type, max_slots, fee, category, cover_url, club_id, created_by_staff_id, team_enabled, max_team_size)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [data.event_name, data.location, data.event_date, data.event_time, data.description, data.event_type, data.max_slots, data.fee, data.category, data.cover_url, data.club_id, createdByStaffId, data.team_enabled, data.max_team_size]
    );
    logAudit("EVENT_CREATED", "event", result.insertId, `Created "${data.event_name}" (${data.event_date})`, req.admin.name);
    res.json({ success: true, event_id: result.insertId });
  } catch (err) {
    console.error("Add event error:", err);
    res.status(500).json({ success: false, error: "Failed to create event." });
  }
});

app.put("/api/update-event/:id", requireEventAdmin((req) => req.params.id), async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return res.status(400).json({ success: false, error: "Invalid event ID." });

  try {
    const [existingRows] = await db.query("SELECT event_date FROM events WHERE event_id = ? LIMIT 1", [id]);
    const existingDate = existingRows[0]?.event_date ? calendarDate(existingRows[0].event_date) : "";
    const { data, error } = validateEventPayload(req.body, { existingDate });
    if (error) return res.status(400).json({ success: false, error });
    if (req.admin.role !== "super_admin") data.club_id = req.admin.club_id;

    if (data.club_id === null) {
      const [defaults] = await db.query("SELECT club_id FROM clubs WHERE slug = 'ascent-circle' LIMIT 1");
      data.club_id = defaults[0]?.club_id ?? null;
    }
    if (data.club_id !== null) {
      const [clubRows] = await db.query("SELECT club_id FROM clubs WHERE club_id = ? LIMIT 1", [data.club_id]);
      if (clubRows.length === 0) return res.status(400).json({ success: false, error: "Select a valid club workspace." });
    }
    await db.query(
      `UPDATE events
       SET event_name = ?, location = ?, event_date = ?, event_time = ?, description = ?, event_type = ?, max_slots = ?, fee = ?, category = ?, cover_url = ?, club_id = ?, team_enabled = ?, max_team_size = ?
       WHERE event_id = ?${req.admin.role === "super_admin" ? "" : " AND club_id = ?"}`,
      [data.event_name, data.location, data.event_date, data.event_time, data.description, data.event_type, data.max_slots, data.fee, data.category, data.cover_url, data.club_id, data.team_enabled, data.max_team_size, id, ...(req.admin.role === "super_admin" ? [] : [req.admin.club_id])]
    );
    logAudit("EVENT_UPDATED", "event", id, `Updated "${data.event_name}"`, req.admin.name);
    res.json({ success: true });
  } catch (err) {
    console.error("Update event error:", err);
    res.status(500).json({ success: false, error: "Failed to update event." });
  }
});

app.delete("/api/delete-event/:id", requireEventAdmin((req) => req.params.id), async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return res.status(400).json({ success: false, error: "Invalid event ID." });

  let conn;
  try {
    conn = await db.getConnection();
    await conn.beginTransaction();
    const [evRows] = await conn.query("SELECT event_name FROM events WHERE event_id = ? FOR UPDATE", [id]);
    if (evRows.length === 0) {
      await conn.rollback();
      return res.status(404).json({ success: false, error: "Event not found." });
    }
    await conn.query("DELETE FROM registrations WHERE event_id = ?", [id]);
    await conn.query("DELETE FROM events WHERE event_id = ?", [id]);
    await conn.commit();
    logAudit("EVENT_DELETED", "event", id, `Deleted event "${evRows[0]?.event_name || id}"`);
    res.json({ success: true });
  } catch (err) {
    if (conn) {
      try { await conn.rollback(); } catch { /* connection may already be closed */ }
    }
    console.error("Delete event error:", err);
    res.status(500).json({ success: false, error: "Failed to delete event." });
  } finally {
    conn?.release();
  }
});

// ===============================
// ADMIN: CRM DIRECTORY, PAYMENTS & CHECK-IN
// ===============================
app.get("/api/all-data", requireAdmin, async (req, res) => {
  const scope = getEventScopeClause(req.admin, "e");
  try {
    const [rows] = await db.query(`
      SELECT
        r.reg_id,
        r.pass_code,
        COALESCE(r.status, 'confirmed') AS status,
        r.checked_in,
        r.checked_in_at,
        r.fee_amount,
        r.promo_code,
        r.discount_amount,
        r.custom_answers_json,
        r.gateway_provider,
        r.gateway_payment_id,
        COALESCE(r.payment_status, 'not_required') AS payment_status,
        r.payment_method,
        r.payment_reference,
        r.paid_at,
        t.name AS tier_name,
        tm.team_name,
        tm.invite_code AS team_invite_code,
        u.user_id,
        u.name,
        u.email,
        u.uid,
        u.college,
        u.phone,
        u.user_type,
        e.event_name,
        e.event_id,
        e.event_date,
        e.event_time,
        e.location,
        e.category,
        e.fee,
        e.certificate_released,
        c.name AS club_name,
        c.slug AS club_slug,
        r.reg_date
      FROM registrations r
      JOIN users u ON r.user_id = u.user_id
      JOIN events e ON r.event_id = e.event_id
      LEFT JOIN clubs c ON e.club_id = c.club_id
      LEFT JOIN ticket_tiers t ON r.tier_id = t.tier_id
      LEFT JOIN teams tm ON r.team_id = tm.team_id
      ${scope.clause}
      ORDER BY r.reg_date DESC, r.reg_id DESC
    `, scope.params);
    res.json(rows);
  } catch (err) {
    console.error("All data error:", err);
    res.status(500).json({ error: "Failed to load attendee directory." });
  }
});

app.put("/api/registrations/:regId/payment", requireEventAdmin((req) => relatedEventId("registrations", "reg_id", "regId")(req)), async (req, res) => {
  const regId = Number(req.params.regId);
  if (!Number.isInteger(regId) || regId < 1) return res.status(400).json({ success: false, error: "Invalid registration ID." });

  const payment_status = String(req.body?.payment_status || "paid").trim().toLowerCase();
  const payment_method = req.body?.payment_method ? String(req.body.payment_method).trim().toLowerCase() : null;
  const payment_reference = req.body?.payment_reference ? String(req.body.payment_reference).trim().slice(0, 120) : null;

  if (!["pending", "pending_verification", "paid", "rejected", "not_required"].includes(payment_status)) {
    return res.status(400).json({ success: false, error: "Invalid payment status." });
  }
  if (payment_status === "paid" && payment_method && !ALLOWED_PAYMENT_METHODS.has(payment_method)) {
    return res.status(400).json({ success: false, error: "Please select a valid payment method." });
  }

  let conn;
  let rec;
  let sendReceipt = false;
  try {
    conn = await db.getConnection();
    await conn.beginTransaction();
    const [rows] = await conn.query(
      `SELECT r.*, u.name, u.email, e.event_name
       FROM registrations r
       JOIN users u ON r.user_id = u.user_id
       JOIN events e ON r.event_id = e.event_id
       WHERE r.reg_id = ? FOR UPDATE`,
      [regId]
    );
    if (rows.length === 0) {
      await conn.rollback();
      return res.status(404).json({ success: false, error: "Registration not found." });
    }
    rec = rows[0];
    if (rec.status === "waitlisted") {
      await conn.rollback();
      return res.status(400).json({ success: false, error: "Cannot record payment while attendee is waitlisted." });
    }
    if (Number(rec.fee_amount) <= 0 && payment_status !== "not_required") {
      await conn.rollback();
      return res.status(400).json({ success: false, error: "This registration has no payment due." });
    }
    if (payment_status === "not_required" && Number(rec.fee_amount) > 0) {
      await conn.rollback();
      return res.status(400).json({ success: false, error: "A paid event cannot be marked as payment not required." });
    }

    const resolvedMethod = payment_method || rec.payment_method || (payment_status === "paid" ? "upi" : null);
    const resolvedRef = payment_reference !== null ? payment_reference : (rec.payment_reference || null);
    const shouldSendReceipt = payment_status === "paid" && rec.payment_status !== "paid";
    const paidAt = payment_status === "paid" ? (rec.paid_at || new Date()) : null;
    await conn.query(
      `UPDATE registrations SET payment_status = ?, payment_method = ?, payment_reference = ?, paid_at = ? WHERE reg_id = ?`,
      [payment_status, payment_status === "not_required" ? null : resolvedMethod, resolvedRef, paidAt, regId]
    );
    await conn.commit();
    sendReceipt = shouldSendReceipt;

    const auditAction = payment_status === "paid" ? "PAYMENT_RECORDED" : payment_status === "rejected" ? "PAYMENT_REJECTED" : "PAYMENT_UPDATED";
    const auditDetail = payment_status === "rejected"
      ? `Rejected UPI payment proof (${resolvedRef || "no ref"}) for ${rec.name}`
      : `Approved INR ${Number(rec.fee_amount || 0).toFixed(2)} (${resolvedMethod || "upi"}${resolvedRef ? `, ref ${resolvedRef}` : ""}) for ${rec.name}`;
    logAudit(auditAction, "registration", regId, auditDetail, req.admin.email || req.admin.name);
    res.json({ success: true, payment_status, payment_reference: resolvedRef });
  } catch (err) {
    if (conn) {
      try { await conn.rollback(); } catch { /* connection may already be committed */ }
    }
    console.error("Record payment error:", err);
    res.status(500).json({ success: false, error: "Failed to record payment." });
  } finally {
    conn?.release();
  }

  if (sendReceipt) {
    mailer
      .sendPaymentConfirmation({
        attendee: { name: rec.name, email: rec.email },
        event: { event_name: rec.event_name },
        registration: { fee_amount: rec.fee_amount, payment_method, payment_reference }
      })
      .catch((err) => console.error("[mailer] Payment receipt error:", err.message));
  }
});

app.patch("/api/registrations/:regId/check-in", requireEventStaff((req) => relatedEventId("registrations", "reg_id", "regId")(req)), async (req, res) => {
  const regId = Number(req.params.regId);
  if (!Number.isInteger(regId) || regId < 1) return res.status(400).json({ success: false, error: "Invalid registration ID." });

  let conn;
  try {
    conn = await db.getConnection();
    await conn.beginTransaction();
    const [rows] = await conn.query(
      `SELECT r.reg_id, r.status, r.checked_in, r.pass_code, r.fee_amount, r.payment_status, u.name
       FROM registrations r JOIN users u ON r.user_id = u.user_id
       WHERE r.reg_id = ? FOR UPDATE`,
      [regId]
    );
    if (rows.length === 0) {
      await conn.rollback();
      return res.status(404).json({ success: false, error: "Registration not found." });
    }
    const registration = rows[0];
    if (registration.status === "waitlisted") {
      await conn.rollback();
      return res.status(400).json({ success: false, error: "Waitlisted attendees cannot be checked in until confirmed." });
    }
    if (Number(registration.fee_amount) > 0 && registration.payment_status !== "paid") {
      await conn.rollback();
      return res.status(400).json({ success: false, error: "Record the offline payment before checking in this attendee." });
    }

    const nextState = typeof req.body?.checked_in === "boolean" ? (req.body.checked_in ? 1 : 0) : registration.checked_in ? 0 : 1;
    await conn.query("UPDATE registrations SET checked_in = ?, checked_in_at = ? WHERE reg_id = ?", [
      nextState,
      nextState ? new Date() : null,
      regId
    ]);
    await conn.commit();
    logAudit(nextState ? "CHECK_IN" : "CHECK_IN_REVERT", "registration", regId, `${registration.name} (${registration.pass_code})`);
    res.json({ success: true, checked_in: Boolean(nextState) });
  } catch (err) {
    if (conn) {
      try { await conn.rollback(); } catch { /* connection may already be committed */ }
    }
    console.error("Check-in error:", err);
    res.status(500).json({ success: false, error: "Failed to update check-in status." });
  } finally {
    conn?.release();
  }
});

app.post("/api/registrations/check-in-by-code", requireEventStaff(async (req) => {
  const passCode = String(req.body?.pass_code || "").trim().toUpperCase();
  const [rows] = await db.query("SELECT event_id FROM registrations WHERE pass_code = ? LIMIT 1", [passCode]);
  return rows[0]?.event_id ?? null;
}), async (req, res) => {
  const rawCode = String(req.body?.pass_code || "").trim().toUpperCase();
  if (!PASS_CODE_RE.test(rawCode)) return res.status(400).json({ success: false, error: "Please enter a valid pass code." });

  let conn;
  try {
    conn = await db.getConnection();
    await conn.beginTransaction();
    const [rows] = await conn.query(
      `SELECT r.reg_id, r.pass_code,
              COALESCE(r.status, 'confirmed') AS status, r.checked_in, r.fee_amount, r.payment_status, u.name, u.email, e.event_name
       FROM registrations r
       JOIN users u ON r.user_id = u.user_id
       JOIN events e ON r.event_id = e.event_id
       WHERE r.pass_code = ? FOR UPDATE`,
      [rawCode]
    );

    if (rows.length === 0) {
      await conn.rollback();
      return res.status(404).json({ success: false, error: `No pass found matching "${rawCode}".` });
    }
    const rec = rows[0];
    if (rec.status === "waitlisted") {
      await conn.rollback();
      return res.status(400).json({ success: false, error: `${rec.name} is currently waitlisted for ${rec.event_name}.` });
    }
    if (Number(rec.fee_amount) > 0 && rec.payment_status !== "paid") {
      await conn.rollback();
      return res.status(400).json({ success: false, error: `${rec.name} has a pending offline payment. Record it before check-in.` });
    }
    if (Number(rec.checked_in) === 1) {
      await conn.rollback();
      return res.json({ success: true, already_checked_in: true, attendee: rec });
    }

    await conn.query("UPDATE registrations SET checked_in = 1, checked_in_at = NOW() WHERE reg_id = ?", [rec.reg_id]);
    await conn.commit();
    logAudit("QR_CHECK_IN", "registration", rec.reg_id, `Verified ${rec.pass_code} — ${rec.name} (${rec.event_name})`);
    res.json({ success: true, already_checked_in: false, attendee: { ...rec, checked_in: 1 } });
  } catch (err) {
    if (conn) {
      try { await conn.rollback(); } catch { /* connection may already be committed */ }
    }
    console.error("Code check-in error:", err);
    res.status(500).json({ success: false, error: "Check-in lookup failed." });
  } finally {
    conn?.release();
  }
});

app.post("/api/registrations/bulk-check-in", requireEventAdmin((req) => req.body?.event_id), async (req, res) => {
  const eventId = Number(req.body?.event_id);
  if (!Number.isInteger(eventId) || eventId < 1) {
    return res.status(400).json({ success: false, error: "Valid event_id required." });
  }
  try {
    const [result] = await db.query(
      `UPDATE registrations
       SET checked_in = 1, checked_in_at = COALESCE(checked_in_at, NOW())
       WHERE event_id = ? AND (status IS NULL OR status = 'confirmed') AND checked_in = 0
         AND (fee_amount <= 0 OR payment_status = 'paid')`,
      [eventId]
    );
    logAudit("BULK_CHECK_IN", "event", eventId, `Checked in ${result.affectedRows} attendees for event #${eventId}`);
    res.json({ success: true, updated: result.affectedRows });
  } catch (err) {
    console.error("Bulk check-in error:", err);
    res.status(500).json({ success: false, error: "Bulk check-in failed." });
  }
});

app.delete("/api/registrations/:regId", requireEventAdmin((req) => relatedEventId("registrations", "reg_id", "regId")(req)), async (req, res) => {
  const regId = Number(req.params.regId);
  if (!Number.isInteger(regId) || regId < 1) return res.status(400).json({ success: false, error: "Invalid registration ID." });

  let conn;
  try {
    conn = await db.getConnection();
    await conn.beginTransaction();
    const [candidateRows] = await conn.query("SELECT event_id FROM registrations WHERE reg_id = ?", [regId]);
    if (candidateRows.length === 0) {
      await conn.rollback();
      return res.status(404).json({ success: false, error: "Registration not found." });
    }
    await conn.query("SELECT event_id FROM events WHERE event_id = ? FOR UPDATE", [candidateRows[0].event_id]);
    const [rows] = await conn.query(
      `SELECT r.reg_id, r.event_id, COALESCE(r.status, 'confirmed') AS status, u.name, e.event_name
       FROM registrations r JOIN users u ON r.user_id = u.user_id JOIN events e ON r.event_id = e.event_id
       WHERE r.reg_id = ? FOR UPDATE`,
      [regId]
    );
    if (rows.length === 0) {
      await conn.rollback();
      return res.status(404).json({ success: false, error: "Registration not found." });
    }

    const target = rows[0];
    await conn.query("DELETE FROM registrations WHERE reg_id = ?", [regId]);

    let promoted = null;
    if (target.status === "confirmed") {
      const [waitlistRows] = await conn.query(
        `SELECT r.reg_id, r.pass_code, r.fee_amount, u.name, u.email, e.event_name
         FROM registrations r JOIN users u ON r.user_id = u.user_id JOIN events e ON r.event_id = e.event_id
         WHERE r.event_id = ? AND r.status = 'waitlisted'
         ORDER BY r.reg_date ASC, r.reg_id ASC LIMIT 1 FOR UPDATE`,
        [target.event_id]
      );
      if (waitlistRows.length > 0) {
        const w = waitlistRows[0];
        const nextPay = Number(w.fee_amount || 0) > 0 ? "pending" : "not_required";
        await conn.query("UPDATE registrations SET status = 'confirmed', payment_status = ? WHERE reg_id = ?", [nextPay, w.reg_id]);
        promoted = w;
      }
    }

    await conn.commit();
    logAudit("REGISTRATION_CANCELED", "registration", regId, `Removed ${target.name} from ${target.event_name}`);

    if (promoted) {
      mailer
        .sendWaitlistPromotion({
          attendee: { name: promoted.name, email: promoted.email },
          event: { event_name: promoted.event_name },
          registration: { pass_code: promoted.pass_code, fee_amount: promoted.fee_amount }
        })
        .catch(() => {});
    }

    res.json({ success: true, promoted });
  } catch (err) {
    if (conn) {
      try { await conn.rollback(); } catch { /* connection may already be closed */ }
    }
    console.error("Cancel registration error:", err);
    res.status(500).json({ success: false, error: "Failed to cancel registration." });
  } finally {
    conn?.release();
  }
});

// ===============================
// ADMIN: PROMO CODES CRUD
// ===============================
app.get("/api/promo-codes", requireAdmin, async (req, res) => {
  const scope = getEventScopeClause(req.admin, "e");
  try {
    const [rows] = await db.query(`
      SELECT p.*, e.event_name
      FROM promo_codes p
      LEFT JOIN events e ON p.event_id = e.event_id
      ${scope.clause}
      ORDER BY p.created_at DESC
    `, scope.params);
    res.json(rows);
  } catch (err) {
    console.error("Promo list error:", err);
    res.status(500).json({ error: "Failed to load promo codes." });
  }
});

app.post("/api/promo-codes", requireAdmin, async (req, res) => {
  const code = String(req.body?.code || "").trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "");
  const discount_percent = Number(req.body?.discount_percent);
  const rawMaxUses = req.body?.max_uses;
  const max_uses = rawMaxUses !== null && rawMaxUses !== undefined && rawMaxUses !== "" ? Number(rawMaxUses) : null;
  const rawEventId = req.body?.event_id;
  const event_id = rawEventId !== null && rawEventId !== undefined && rawEventId !== "" ? Number(rawEventId) : null;
  const expires_at = req.body?.expires_at ? String(req.body.expires_at).trim() : null;

  if (code.length < 3 || code.length > 40) {
    return res.status(400).json({ success: false, error: "Code must be 3–40 alphanumeric characters." });
  }
  if (!Number.isInteger(discount_percent) || discount_percent < 1 || discount_percent > 100) {
    return res.status(400).json({ success: false, error: "Discount must be between 1% and 100%." });
  }
  if (max_uses !== null && (!Number.isInteger(max_uses) || max_uses < 1 || max_uses > 10000000)) {
    return res.status(400).json({ success: false, error: "Maximum uses must be a positive whole number." });
  }
  if (event_id !== null && (!Number.isInteger(event_id) || event_id < 1)) {
    return res.status(400).json({ success: false, error: "Select a valid event scope." });
  }
  if (req.admin.role !== "super_admin" && event_id === null) {
    return res.status(400).json({ success: false, error: "Organizers must scope promo codes to one of their events." });
  }
  if (expires_at && !isValidDate(expires_at)) {
    return res.status(400).json({ success: false, error: "Expiry must be a valid date." });
  }
  if (expires_at && expires_at < getTodayDateString()) {
    return res.status(400).json({ success: false, error: "Promo expiry date cannot be in the past." });
  }
  if (expires_at && expires_at > getMaxFutureDateString(5)) {
    return res.status(400).json({ success: false, error: "Promo expiry date cannot be more than 5 years in the future." });
  }

  try {
    if (event_id !== null) {
      const eventScope = getEventScopeClause(req.admin, "");
      const [eventRows] = await db.query(
        `SELECT event_id FROM events WHERE event_id = ? ${eventScope.andClause}`,
        [event_id, ...eventScope.params]
      );
      if (eventRows.length === 0) return res.status(404).json({ success: false, error: "Event not found." });
    }
    const [result] = await db.query(
      `INSERT INTO promo_codes (code, discount_percent, max_uses, event_id, expires_at)
       VALUES (?, ?, ?, ?, ?)`,
      [code, discount_percent, max_uses, event_id, expires_at || null]
    );
    logAudit("PROMO_CREATED", "promo_code", result.insertId, `Created ${code} (${discount_percent}% off)`);
    res.json({ success: true, promo_id: result.insertId });
  } catch (err) {
    if (err.code === "ER_DUP_ENTRY") {
      return res.status(409).json({ success: false, error: `Promo code "${code}" already exists.` });
    }
    console.error("Promo create error:", err);
    res.status(500).json({ success: false, error: "Failed to create promo code." });
  }
});

app.patch("/api/promo-codes/:id/toggle", requireEventAdmin((req) => relatedEventId("promo_codes", "promo_id", "id")(req)), async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return res.status(400).json({ success: false, error: "Invalid promo ID." });

  try {
    const [rows] = await db.query("SELECT code, active FROM promo_codes WHERE promo_id = ?", [id]);
    if (rows.length === 0) return res.status(404).json({ success: false, error: "Promo code not found." });
    const next = rows[0].active ? 0 : 1;
    await db.query("UPDATE promo_codes SET active = ? WHERE promo_id = ?", [next, id]);
    logAudit("PROMO_TOGGLED", "promo_code", id, `${rows[0].code} set to ${next ? "Active" : "Paused"}`);
    res.json({ success: true, active: Boolean(next) });
  } catch (err) {
    res.status(500).json({ success: false, error: "Failed to toggle promo code." });
  }
});

app.delete("/api/promo-codes/:id", requireEventAdmin((req) => relatedEventId("promo_codes", "promo_id", "id")(req)), async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return res.status(400).json({ success: false, error: "Invalid promo ID." });

  try {
    await db.query("DELETE FROM promo_codes WHERE promo_id = ?", [id]);
    logAudit("PROMO_DELETED", "promo_code", id, `Deleted promo code #${id}`);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ success: false, error: "Failed to delete promo code." });
  }
});

// ===============================
// ADMIN: ANNOUNCEMENTS & BROADCAST
// ===============================
app.get("/api/announcements", requireAdmin, async (req, res) => {
  const scope = getEventScopeClause(req.admin, "e");
  try {
    const [rows] = await db.query(`
      SELECT a.*, e.event_name
      FROM announcements a
      JOIN events e ON a.event_id = e.event_id
      ${scope.clause}
      ORDER BY a.created_at DESC
    `, scope.params);
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: "Failed to load announcements." });
  }
});

app.post("/api/announcements", requireEventAdmin((req) => req.body?.event_id), async (req, res) => {
  const event_id = Number(req.body?.event_id);
  const title = String(req.body?.title || "").trim();
  const message = String(req.body?.message || "").trim();
  const send_email = req.body?.send_email === true;

  if (!Number.isInteger(event_id) || event_id < 1) {
    return res.status(400).json({ success: false, error: "Please select an event." });
  }
  if (title.length < 2 || title.length > 160) {
    return res.status(400).json({ success: false, error: "Headline must be between 2 and 160 characters." });
  }
  if (message.length < 4 || message.length > 10000) {
    return res.status(400).json({ success: false, error: "Message must be at least 4 characters long." });
  }

  try {
    const [evRows] = await db.query("SELECT * FROM events WHERE event_id = ?", [event_id]);
    if (evRows.length === 0) return res.status(404).json({ success: false, error: "Event not found." });

    const [result] = await db.query(
      "INSERT INTO announcements (event_id, title, message) VALUES (?, ?, ?)",
      [event_id, title, message]
    );

    let emailed = 0;
    if (send_email && mailer.isConfigured()) {
      const [recipients] = await db.query(
        `SELECT u.name, u.email FROM registrations r
         JOIN users u ON r.user_id = u.user_id
         WHERE r.event_id = ? AND (r.status IS NULL OR r.status = 'confirmed')`,
        [event_id]
      );
      emailed = await mailer.sendEventAnnouncement({
        recipients,
        event: evRows[0],
        announcement: { title, message }
      });
    }

    logAudit("ANNOUNCEMENT_POSTED", "announcement", result.insertId, `"${title}" for ${evRows[0].event_name}${emailed ? ` (${emailed} emailed)` : ""}`);
    res.json({ success: true, announcement_id: result.insertId, emailed });
  } catch (err) {
    console.error("Announcement error:", err);
    res.status(500).json({ success: false, error: "Failed to post announcement." });
  }
});

app.delete("/api/announcements/:id", requireEventAdmin((req) => relatedEventId("announcements", "announcement_id", "id")(req)), async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return res.status(400).json({ success: false, error: "Invalid ID." });
  try {
    await db.query("DELETE FROM announcements WHERE announcement_id = ?", [id]);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ success: false, error: "Failed to delete announcement." });
  }
});

// ===============================
// ADMIN: AUDIT LOGS
// ===============================
app.get("/api/audit-logs", requireRole(["super_admin"]), async (req, res) => {
  try {
    const [rows] = await db.query("SELECT * FROM audit_logs ORDER BY created_at DESC, log_id DESC LIMIT 120");
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: "Failed to load audit logs." });
  }
});

// ===============================
// ADMIN: PDF REPORTS
// ===============================
app.get("/api/report", requireAdmin, async (req, res) => {
  const scope = getEventScopeClause(req.admin, "e");
  try {
    const [[events], [users], [registrations]] = await Promise.all([
      db.query(`
        SELECT e.*,
          SUM(CASE WHEN r.reg_id IS NOT NULL AND (r.status IS NULL OR r.status = 'confirmed') THEN 1 ELSE 0 END) AS registered_count
        FROM events e
        LEFT JOIN registrations r ON e.event_id = r.event_id
        ${scope.clause}
        GROUP BY e.event_id
        ORDER BY e.event_date ASC
      `, scope.params),
      req.admin.role === "super_admin"
        ? db.query("SELECT * FROM users ORDER BY created_at DESC")
        : db.query(`SELECT DISTINCT u.* FROM users u JOIN registrations r ON u.user_id = r.user_id JOIN events e ON r.event_id = e.event_id ${scope.clause} ORDER BY u.created_at DESC`, scope.params),
      db.query(`
        SELECT r.reg_id, r.pass_code,
               COALESCE(r.status, 'confirmed') AS status, r.checked_in, u.name, u.email, e.event_name
        FROM registrations r
        JOIN users u ON r.user_id = u.user_id
        JOIN events e ON r.event_id = e.event_id
        ${scope.clause}
        ORDER BY r.reg_date DESC
      `, scope.params)
    ]);
    streamExecutiveReport(res, { events, users, registrations });
  } catch (err) {
    console.error("PDF report error:", err);
    res.status(500).json({ error: "Failed to generate PDF report." });
  }
});

app.get("/api/report/:eventId", requireEventAdmin((req) => req.params.eventId), async (req, res) => {
  const eventId = Number(req.params.eventId);
  if (!Number.isInteger(eventId) || eventId < 1) return res.status(400).json({ error: "Invalid event ID." });

  try {
    const [events] = await db.query("SELECT * FROM events WHERE event_id = ?", [eventId]);
    if (events.length === 0) return res.status(404).json({ error: "Event not found." });

    const [registrations] = await db.query(
      `SELECT r.reg_id, r.pass_code,
              COALESCE(r.status, 'confirmed') AS status, r.checked_in, u.name, u.email, u.uid, u.college, u.phone, u.user_type
       FROM registrations r JOIN users u ON r.user_id = u.user_id
       WHERE r.event_id = ?
       ORDER BY r.status ASC, r.reg_date ASC`,
      [eventId]
    );
    streamEventRosterReport(res, { event: events[0], registrations });
  } catch (err) {
    console.error("Event PDF report error:", err);
    res.status(500).json({ error: "Failed to generate event PDF report." });
  }
});

// ===============================
// PUBLIC: VERIFIED PDF CERTIFICATE OF PARTICIPATION
// ===============================
app.get("/api/certificate", lookupLimiter, async (req, res) => {
  const passCode = String(req.query.pass_code || req.query.code || "").trim().toUpperCase();
  if (!passCode) {
    return res.status(400).json({ error: "Pass code is required to generate a certificate." });
  }

  try {
    const [rows] = await db.query(
      `SELECT r.reg_id, r.pass_code, COALESCE(r.status, 'confirmed') AS status, r.checked_in,
              u.name, u.email, u.uid, u.college,
              e.event_name, e.event_date, e.location, e.category, e.certificate_released, e.certificate_config_json
       FROM registrations r
       JOIN users u ON r.user_id = u.user_id
       JOIN events e ON r.event_id = e.event_id
       WHERE UPPER(r.pass_code) = ?`,
      [passCode]
    );

    if (rows.length === 0) {
      return res.status(404).json({ error: "No matching pass found for this certificate." });
    }
    const rec = rows[0];
    if (rec.status === "waitlisted") {
      return res.status(400).json({ error: "Certificates are only available for confirmed participants." });
    }
    if (Number(rec.certificate_released) !== 1) {
      return res.status(403).json({ error: "The organizer has not released certificates for this event yet. Please check again later." });
    }

    res.setHeader("Cache-Control", "private, no-store");
    streamCertificatePdf(res, {
      attendee: { name: rec.name, email: rec.email, uid: rec.uid, college: rec.college },
      event: {
        event_name: rec.event_name,
        event_date: rec.event_date,
        location: rec.location,
        category: rec.category,
        certificate_config_json: rec.certificate_config_json
      },
      registration: { reg_id: rec.reg_id, pass_code: rec.pass_code, checked_in: rec.checked_in }
    });
  } catch (err) {
    console.error("Certificate generation error:", err);
    res.status(500).json({ error: "Failed to generate PDF certificate." });
  }
});

app.get("/api/participant-id-card", lookupLimiter, async (req, res) => {
  const passCode = String(req.query.pass_code || req.query.code || "").trim().toUpperCase();
  if (!PASS_CODE_RE.test(passCode)) {
    return res.status(400).json({ error: "Enter a valid pass code to open the participant ID card." });
  }
  try {
    const [rows] = await db.query(
      `SELECT r.reg_id, r.pass_code, COALESCE(r.status, 'confirmed') AS status,
              u.name, u.uid, u.college, u.user_type,
              e.event_id, e.event_name, e.event_date
       FROM registrations r
       JOIN users u ON r.user_id = u.user_id
       JOIN events e ON r.event_id = e.event_id
       WHERE UPPER(r.pass_code) = ?
       LIMIT 1`,
      [passCode]
    );
    if (rows.length === 0) return res.status(404).json({ error: "No participant was found for this pass." });
    const rec = rows[0];
    if (rec.status === "waitlisted") {
      return res.status(400).json({ error: "ID cards are available after a place is confirmed." });
    }
    res.setHeader("Cache-Control", "private, no-store");
    streamParticipantIdCardPdf(res, {
      attendee: { name: rec.name, uid: rec.uid, college: rec.college, user_type: rec.user_type },
      event: { event_id: rec.event_id, event_name: rec.event_name, event_date: rec.event_date },
      registration: { reg_id: rec.reg_id, pass_code: rec.pass_code }
    });
  } catch (err) {
    console.error("Participant ID card generation error:", err);
    res.status(500).json({ error: "Could not create the participant ID card." });
  }
});

// ===============================
// PUBLIC & ADMIN: EVENT PROGRAM (AGENDA SESSIONS + SPEAKERS)
// ===============================
app.get("/api/events/:id/program", async (req, res) => {
  const eventId = Number(req.params.id);
  if (!Number.isInteger(eventId) || eventId < 1) return res.status(400).json({ error: "Invalid event ID." });

  try {
    const [[sessions], [speakers]] = await Promise.all([
      db.query(
        "SELECT session_id, event_id, start_time, end_time, title, speaker_name, track FROM event_sessions WHERE event_id = ? ORDER BY start_time ASC, session_id ASC",
        [eventId]
      ),
      db.query(
        "SELECT speaker_id, event_id, name, role_title, organization, bio FROM event_speakers WHERE event_id = ? ORDER BY speaker_id ASC",
        [eventId]
      )
    ]);
    res.json({ sessions, speakers });
  } catch (err) {
    console.error("Program load error:", err);
    res.status(500).json({ error: "Failed to load event program." });
  }
});

app.post("/api/events/:id/sessions", requireEventAdmin((req) => req.params.id), async (req, res) => {
  const eventId = Number(req.params.id);
  const start_time = String(req.body?.start_time || "").trim().slice(0, 20);
  const end_time = String(req.body?.end_time || "").trim().slice(0, 20) || null;
  const title = String(req.body?.title || "").trim().slice(0, 180);
  const speaker_name = String(req.body?.speaker_name || "").trim().slice(0, 120) || null;
  const track = String(req.body?.track || "Main Stage").trim().slice(0, 60) || "Main Stage";

  if (!Number.isInteger(eventId) || eventId < 1) return res.status(400).json({ success: false, error: "Select a valid event." });
  if (!start_time || title.length < 2) return res.status(400).json({ success: false, error: "Start time and session title are required." });

  try {
    const [result] = await db.query(
      "INSERT INTO event_sessions (event_id, start_time, end_time, title, speaker_name, track) VALUES (?, ?, ?, ?, ?, ?)",
      [eventId, start_time, end_time, title, speaker_name, track]
    );
    logAudit("SESSION_ADDED", "event_session", result.insertId, `Added "${title}" (${start_time}) to event #${eventId}`);
    res.json({ success: true, session_id: result.insertId });
  } catch (err) {
    console.error("Add session error:", err);
    res.status(500).json({ success: false, error: "Failed to add agenda session." });
  }
});

app.delete("/api/sessions/:sessionId", requireEventAdmin((req) => relatedEventId("event_sessions", "session_id", "sessionId")(req)), async (req, res) => {
  const id = Number(req.params.sessionId);
  if (!Number.isInteger(id) || id < 1) return res.status(400).json({ success: false, error: "Invalid session ID." });
  try {
    await db.query("DELETE FROM event_sessions WHERE session_id = ?", [id]);
    logAudit("SESSION_REMOVED", "event_session", id, `Removed agenda session #${id}`);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ success: false, error: "Failed to remove session." });
  }
});

app.post("/api/events/:id/speakers", requireEventAdmin((req) => req.params.id), async (req, res) => {
  const eventId = Number(req.params.id);
  const name = String(req.body?.name || "").trim().slice(0, 120);
  const role_title = String(req.body?.role_title || "").trim().slice(0, 140) || null;
  const organization = String(req.body?.organization || "").trim().slice(0, 140) || null;
  const bio = String(req.body?.bio || "").trim().slice(0, 600) || null;

  if (!Number.isInteger(eventId) || eventId < 1) return res.status(400).json({ success: false, error: "Select a valid event." });
  if (name.length < 2) return res.status(400).json({ success: false, error: "Speaker name is required." });

  try {
    const [result] = await db.query(
      "INSERT INTO event_speakers (event_id, name, role_title, organization, bio) VALUES (?, ?, ?, ?, ?)",
      [eventId, name, role_title, organization, bio]
    );
    logAudit("SPEAKER_ADDED", "event_speaker", result.insertId, `Added speaker "${name}" to event #${eventId}`);
    res.json({ success: true, speaker_id: result.insertId });
  } catch (err) {
    console.error("Add speaker error:", err);
    res.status(500).json({ success: false, error: "Failed to add speaker." });
  }
});

app.delete("/api/speakers/:speakerId", requireEventAdmin((req) => relatedEventId("event_speakers", "speaker_id", "speakerId")(req)), async (req, res) => {
  const id = Number(req.params.speakerId);
  if (!Number.isInteger(id) || id < 1) return res.status(400).json({ success: false, error: "Invalid speaker ID." });
  try {
    await db.query("DELETE FROM event_speakers WHERE speaker_id = ?", [id]);
    logAudit("SPEAKER_REMOVED", "event_speaker", id, `Removed speaker #${id}`);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ success: false, error: "Failed to remove speaker." });
  }
});

// ===============================
// ADMIN: MANUAL WAITLIST PROMOTE
// ===============================
app.post("/api/registrations/:regId/promote", requireEventAdmin((req) => relatedEventId("registrations", "reg_id", "regId")(req)), async (req, res) => {
  const regId = Number(req.params.regId);
  if (!Number.isInteger(regId) || regId < 1) return res.status(400).json({ success: false, error: "Invalid registration ID." });

  try {
    const [rows] = await db.query(
      `SELECT r.reg_id, r.pass_code, r.status, r.fee_amount, u.name, u.email, e.event_name
       FROM registrations r
       JOIN users u ON r.user_id = u.user_id
       JOIN events e ON r.event_id = e.event_id
       WHERE r.reg_id = ?`,
      [regId]
    );
    if (rows.length === 0) return res.status(404).json({ success: false, error: "Registration not found." });
    const rec = rows[0];
    if (rec.status !== "waitlisted") {
      return res.status(400).json({ success: false, error: "Attendee is already confirmed." });
    }

    const nextPay = Number(rec.fee_amount || 0) > 0 ? "pending" : "not_required";
    await db.query("UPDATE registrations SET status = 'confirmed', payment_status = ? WHERE reg_id = ?", [nextPay, regId]);
    logAudit("WAITLIST_PROMOTED", "registration", regId, `Manually promoted ${rec.name} (${rec.event_name})`);

    mailer
      .sendWaitlistPromotion({
        attendee: { name: rec.name, email: rec.email },
        event: { event_name: rec.event_name },
        registration: { pass_code: rec.pass_code, fee_amount: rec.fee_amount }
      })
      .catch(() => {});

    res.json({ success: true });
  } catch (err) {
    console.error("Manual promote error:", err);
    res.status(500).json({ success: false, error: "Failed to promote attendee." });
  }
});

// ===============================
// ADMIN: BULK CSV ATTENDEE IMPORT
// ===============================
app.post("/api/events/:id/import-attendees", requireEventAdmin((req) => req.params.id), async (req, res) => {
  const eventId = Number(req.params.id);
  const attendees = Array.isArray(req.body?.attendees) ? req.body.attendees : [];

  if (!Number.isInteger(eventId) || eventId < 1) {
    return res.status(400).json({ success: false, error: "Please select a valid target event." });
  }
  if (attendees.length === 0) {
    return res.status(400).json({ success: false, error: "No attendee rows found to import." });
  }
  if (attendees.length > 500) {
    return res.status(400).json({ success: false, error: "Maximum 500 attendees per CSV import batch." });
  }

  const conn = await db.getConnection();
  let imported = 0;
  let waitlisted = 0;
  let skipped = 0;

  try {
    await conn.beginTransaction();
    const [evRows] = await conn.query("SELECT * FROM events WHERE event_id = ? FOR UPDATE", [eventId]);
    if (evRows.length === 0) {
      await conn.rollback();
      return res.status(404).json({ success: false, error: "Event not found." });
    }
    const event = evRows[0];
    const [countRows] = await conn.query(
      "SELECT COUNT(*) AS count FROM registrations WHERE event_id = ? AND (status IS NULL OR status = 'confirmed')",
      [eventId]
    );
    let confirmedCount = Number(countRows[0].count || 0);
    const feeAmount = Number(event.fee || 0);

    for (const raw of attendees) {
      const name = String(raw.name || "").trim().slice(0, 100);
      const email = String(raw.email || "").trim().toLowerCase().slice(0, 100);
      const uid = String(raw.uid || "").trim().slice(0, 50) || "IMPORTED";
      const college = String(raw.college || "").trim().slice(0, 100) || "Guest Organization";
      const phone = String(raw.phone || "").trim().slice(0, 20) || "N/A";
      const userType = String(raw.user_type || "student").trim().toLowerCase() === "professional" ? "professional" : "student";

      if (name.length < 2 || !EMAIL_RE.test(email)) {
        skipped++;
        continue;
      }

      const [existingUsers] = await conn.query("SELECT user_id FROM users WHERE email = ?", [email]);
      let userId;
      if (existingUsers.length > 0) {
        userId = existingUsers[0].user_id;
      } else {
        const [uRes] = await conn.query(
          "INSERT INTO users (name, email, uid, college, phone, user_type) VALUES (?, ?, ?, ?, ?, ?)",
          [name, email, uid, college, phone, userType]
        );
        userId = uRes.insertId;
      }

      const [dup] = await conn.query("SELECT reg_id FROM registrations WHERE user_id = ? AND event_id = ?", [userId, eventId]);
      if (dup.length > 0) {
        skipped++;
        continue;
      }

      const isLimited = event.event_type === "limited" && Number(event.max_slots) > 0;
      const status = isLimited && confirmedCount >= Number(event.max_slots) ? "waitlisted" : "confirmed";
      if (status === "confirmed") confirmedCount++;
      else waitlisted++;

      const payStatus = status === "confirmed" && feeAmount > 0 ? "pending" : "not_required";
      const passCode = generatePassCode();

      await conn.query(
        `INSERT INTO registrations (user_id, event_id, status, pass_code, fee_amount, payment_status)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [userId, eventId, status, passCode, feeAmount, payStatus]
      );
      imported++;
    }

    await conn.commit();
    logAudit("ATTENDEES_IMPORTED", "event", eventId, `Imported ${imported} attendees (${waitlisted} waitlisted, ${skipped} skipped) into ${event.event_name}`);
    res.json({ success: true, imported, waitlisted, skipped });
  } catch (err) {
    await conn.rollback();
    console.error("Bulk import error:", err);
    res.status(500).json({ success: false, error: "CSV bulk import failed." });
  } finally {
    conn.release();
  }
});

// ===============================
// PUBLIC: SUPPORT TICKETS & NEWSLETTER ALERTS
// ===============================
app.post("/api/support", lookupLimiter, async (req, res) => {
  const name = String(req.body?.name || "").trim().slice(0, 100);
  const email = String(req.body?.email || "").trim().toLowerCase().slice(0, 120);
  const category = String(req.body?.category || "General").trim().slice(0, 60);
  const referenceCode = String(req.body?.reference_code || "").trim().slice(0, 64) || null;
  const message = String(req.body?.message || "").trim().slice(0, 2000);

  if (name.length < 2) {
    return res.status(400).json({ success: false, error: "Please enter your name." });
  }
  if (!EMAIL_RE.test(email)) {
    return res.status(400).json({ success: false, error: "Please enter a valid email address." });
  }
  if (message.length < 10) {
    return res.status(400).json({ success: false, error: "Please describe your request (at least 10 characters)." });
  }

  const ticketRef = `SUP-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
  try {
    await db.query(
      `INSERT INTO support_tickets (ticket_ref, name, email, category, reference_code, message)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [ticketRef, name, email, category, referenceCode, message]
    );
    logAudit("SUPPORT_TICKET", "support", ticketRef, `[${category}] ${name} (${email}) submitted a support request`, email);
    res.status(201).json({
      success: true,
      ticket_ref: ticketRef,
      message: `Support request ${ticketRef} received! Our Ascent Circle team will respond to ${email} shortly.`
    });
  } catch (err) {
    console.error("Support ticket error:", err);
    res.status(500).json({ success: false, error: "Could not submit your support request. Please try again." });
  }
});

app.get("/api/support", requireRole(["super_admin"]), async (req, res) => {
  try {
    const [rows] = await db.query("SELECT * FROM support_tickets ORDER BY created_at DESC LIMIT 100");
    res.json(rows);
  } catch {
    res.status(500).json({ error: "Failed to load support tickets." });
  }
});

app.patch("/api/support/:id", requireRole(["super_admin"]), async (req, res) => {
  const id = Number(req.params.id);
  const status = String(req.body?.status || "").trim();
  if (!Number.isInteger(id) || id < 1 || !["open", "in_progress", "resolved"].includes(status)) {
    return res.status(400).json({ success: false, error: "Invalid ticket ID or status." });
  }
  try {
    const [result] = await db.query("UPDATE support_tickets SET status = ? WHERE ticket_id = ?", [status, id]);
    if (result.affectedRows === 0) return res.status(404).json({ success: false, error: "Support ticket not found." });
    logAudit("SUPPORT_UPDATED", "support", id, `Ticket #${id} marked ${status}`, req.admin.name);
    res.json({ success: true, status });
  } catch {
    res.status(500).json({ success: false, error: "Failed to update support ticket." });
  }
});

app.get("/api/newsletter", requireRole(["super_admin"]), async (req, res) => {
  try {
    const [rows] = await db.query("SELECT * FROM newsletter_subscribers ORDER BY created_at DESC LIMIT 200");
    res.json(rows);
  } catch {
    res.status(500).json({ error: "Failed to load subscribers." });
  }
});

const MAILPILOT_JOIN_URL =
  process.env.MAILPILOT_JOIN_URL ||
  "https://www.mailpilot.cv/api/join/50e7405c-ba62-4fc3-9833-a952f53aef76";

async function syncSubscriberToMailpilot({ email, name = "" }) {
  if (!MAILPILOT_JOIN_URL) return false;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    const form = new URLSearchParams();
    form.set("name", String(name || "").slice(0, 100));
    form.set("email", email);
    form.set("website", "");
    form.set("consent", "yes");

    const res = await fetch(MAILPILOT_JOIN_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "User-Agent": "EventNexus-MailPilotSync/2.0"
      },
      body: form.toString(),
      redirect: "follow",
      signal: controller.signal
    });
    return res.ok;
  } catch (err) {
    console.error("[mailpilot] Subscriber sync failed:", err.message);
    return false;
  } finally {
    clearTimeout(timer);
  }
}

app.post("/api/newsletter", lookupLimiter, async (req, res) => {
  const email = String(req.body?.email || "").trim().toLowerCase().slice(0, 120);
  const name = String(req.body?.name || "").trim().slice(0, 100);
  if (!EMAIL_RE.test(email)) {
    return res.status(400).json({ success: false, error: "Enter a valid email address to subscribe." });
  }
  try {
    const [result] = await db.query(
      "INSERT IGNORE INTO newsletter_subscribers (email, source) VALUES (?, 'footer')",
      [email]
    );
    const alreadySubscribed = result.affectedRows === 0;
    const syncedToMailpilot = await syncSubscriberToMailpilot({ email, name });
    if (!alreadySubscribed) {
      logAudit(
        "NEWSLETTER_SUBSCRIBED",
        "newsletter",
        result.insertId || null,
        `${email} subscribed to event alerts${syncedToMailpilot ? " (synced to MailPilot)" : ""}`,
        email
      );
      mailer.sendNewsletterWelcome({ email }).catch(() => {});
    }
    res.json({
      success: true,
      already_subscribed: alreadySubscribed,
      mailpilot_synced: syncedToMailpilot,
      message: alreadySubscribed
        ? "You're already subscribed! We'll notify you as soon as new events open."
        : "Subscribed! You're on the EventNexus event alert list."
    });
  } catch (err) {
    console.error("Newsletter subscribe error:", err);
    res.status(500).json({ success: false, error: "Could not subscribe right now." });
  }
});

// Mount Enterprise & Platform Control Routers
app.use("/api", createEnterpriseRouter({ db, mailer, requireRole, requireEventRole: requireRole, lookupLimiter, logAudit }));
app.use("/api", createPlatformRouter({ db, requireRole, logAudit, apiCache, bumpSessionEpoch }));

// Clean extensionless & multi-club workspace page routes
app.get("/admin", (req, res) => res.sendFile(path.join(__dirname, "../frontend/admin.html")));
app.get("/login", (req, res) => res.sendFile(path.join(__dirname, "../frontend/login.html")));
app.get("/signup", (req, res) => res.sendFile(path.join(__dirname, "../frontend/login.html")));
app.get("/platform-admin", (req, res) => res.sendFile(path.join(__dirname, "../frontend/platform-admin.html")));
app.get("/invite", (req, res) => res.sendFile(path.join(__dirname, "../frontend/invite.html")));
app.get("/events", (req, res) => res.sendFile(path.join(__dirname, "../frontend/events.html")));
app.get("/my-events", (req, res) => res.sendFile(path.join(__dirname, "../frontend/my-events.html")));
app.get("/booking", (req, res) => res.sendFile(path.join(__dirname, "../frontend/booking.html")));
app.get("/privacy", (req, res) => res.sendFile(path.join(__dirname, "../frontend/privacy.html")));
app.get("/terms", (req, res) => res.sendFile(path.join(__dirname, "../frontend/terms.html")));
app.get("/discover", (req, res) => res.sendFile(path.join(__dirname, "../frontend/index.html")));
app.get("/c/:slug", (req, res) => {
  // Inject <base href="/"> so relative CSS, JS, logo, and gallery asset paths resolve cleanly under /c/:slug
  try {
    const html = fs.readFileSync(path.join(__dirname, "../frontend/index.html"), "utf8");
    const withBase = html.replace("<head>", '<head>\n  <base href="/">');
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache");
    res.send(withBase);
  } catch {
    res.sendFile(path.join(__dirname, "../frontend/index.html"));
  }
});

// ===============================
// 404 & CENTRALIZED ERROR HANDLERS
// ===============================
app.use("/api", (req, res) => {
  res.status(404).json({ success: false, error: "API endpoint not found." });
});

app.use((req, res, next) => {
  if (req.method === "GET" && req.accepts("html")) {
    return res.redirect("/");
  }
  next();
});

app.use((err, req, res, next) => {
  console.error("[error]", err.message);
  if (res.headersSent) return next(err);
  res.status(err.status || 500).json({
    success: false,
    error: IS_PROD ? "Internal server error." : err.message
  });
});

// ===============================
// START SERVER, SERVERLESS INIT & GRACEFUL SHUTDOWN
// ===============================
let server;
let schedulerTimer;
let shuttingDown = false;
let readyPromise = null;

async function ensureSchemaWithRetry(maxAttempts = IS_VERCEL ? 2 : 5) {
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      await ensureSchemaUpgrades();
      return;
    } catch (err) {
      if (attempt === maxAttempts) throw err;
      const delayMs = attempt * (IS_VERCEL ? 500 : 2000);
      console.warn(`[startup] DB init attempt ${attempt}/${maxAttempts} failed (${err.message}). Retrying in ${delayMs}ms...`);
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
}

async function ensureReady() {
  if (readyPromise) return readyPromise;
  readyPromise = (async () => {
    await ensureSchemaWithRetry();
    // Ensure default Ascent Circle club workspace exists on fresh DBs
    await db.query(
      `INSERT IGNORE INTO clubs (slug, name, tagline, accent_color)
       VALUES ('ascent-circle', 'Ascent Circle', 'Flagship Campus & Tech Community Events', '#4f46e5')`
    );
    const [defaultClubRows] = await db.query("SELECT club_id FROM clubs WHERE slug = 'ascent-circle' LIMIT 1");
    const defaultClubId = defaultClubRows[0]?.club_id;
    if (defaultClubId) {
      const [eventBackfill] = await db.query("UPDATE events SET club_id = ? WHERE club_id IS NULL", [defaultClubId]);
      const [staffBackfill] = await db.query(
        "UPDATE staff_users SET club_id = ? WHERE club_id IS NULL AND role IN ('organizer', 'volunteer')",
        [defaultClubId]
      );
      if (eventBackfill.affectedRows || staffBackfill.affectedRows) {
        console.log(`[startup] Assigned ${eventBackfill.affectedRows} unscoped events and ${staffBackfill.affectedRows} staff accounts to the Ascent Circle workspace.`);
      }
    }
  })().catch((err) => {
    readyPromise = null;
    throw err;
  });
  return readyPromise;
}

function startServer() {
  ensureReady().then(() => {
    const shouldRunScheduler =
      process.env.ENABLE_SCHEDULER !== "false" &&
      (!process.env.NODE_APP_INSTANCE || process.env.NODE_APP_INSTANCE === "0");
    if (shouldRunScheduler) {
      schedulerTimer = startReminderScheduler(db, mailer);
    } else {
      console.log(`[server] Reminder scheduler delegated to primary worker (PID ${process.pid}).`);
    }

    server = app.listen(PORT, HOST, () => {
      console.log(`[server] EventNexus (Powered by Ascent Circle) worker PID ${process.pid} listening on http://${HOST}:${PORT} (${IS_PROD ? "production" : "development"})`);
    });
    // Prevent 502s behind cloud load balancers (Render, AWS ALB, Nginx, Cloudflare)
    server.keepAliveTimeout = 65000;
    server.headersTimeout = 66000;
  }).catch(async (err) => {
    console.error("[server] Startup stopped because database initialization failed:", err.message);
    try {
      await closePool();
    } catch (closeErr) {
      console.error("[server] Could not close the database pool:", closeErr.message);
    }
    process.exitCode = 1;
  });

  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}

if (!IS_VERCEL && require.main === module) {
  startServer();
}

async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[server] Received ${signal}. Shutting down gracefully...`);
  const forceTimer = server ? setTimeout(() => {
    server.closeAllConnections?.();
    process.exit(1);
  }, 10000) : null;
  forceTimer?.unref();
  if (schedulerTimer?.stop) await schedulerTimer.stop().catch((err) => console.error("[server] Reminder scheduler did not stop cleanly:", err.message));
  if (server) {
    server.close(async () => {
      clearTimeout(forceTimer);
      try {
        await closePool();
        console.log("[server] Database pool closed cleanly.");
      } catch (err) {
        console.error("[server] Error closing DB pool:", err.message);
      }
      process.exit(0);
    });
    server.closeIdleConnections?.();
  } else {
    if (forceTimer) clearTimeout(forceTimer);
    process.exit(0);
  }
}

module.exports = { app, ensureReady, startServer };
