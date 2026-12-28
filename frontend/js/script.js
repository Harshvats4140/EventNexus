/* ==========================================================================
   EVENTNEXUS — Full-Stack SaaS Frontend Application (Powered by Ascent Circle)
   Public Portal + Calendar + Pass Manager + Reviews + Promo Checkout +
   Admin Console (Revenue Analytics, Camera QR Scanner, Promos, Broadcasts, Audit Log)
   ========================================================================== */

const API_BASE = (() => {
  const override = window.EVENTNEXUS_API_BASE || window.EVENTRA_API_BASE;
  if (typeof override === "string" && override) {
    return override.replace(/\/$/, "");
  }
  const { protocol, hostname, port } = window.location;
  if (protocol === "file:") return "http://localhost:2000/api";
  const isLocalHost = hostname === "localhost" || hostname === "127.0.0.1";
  if (isLocalHost && port && port !== "2000") return `http://${hostname}:2000/api`;
  return "/api";
})();
const PUBLIC_APP_ORIGIN = API_BASE.replace(/\/api\/?$/, "") || window.location.origin;
window.EVENTNEXUS_PUBLIC_ORIGIN = PUBLIC_APP_ORIGIN;
const footerSystemStatusLink = document.getElementById("footerSystemStatusLink");
if (footerSystemStatusLink) footerSystemStatusLink.href = `${API_BASE}/health`;

// Preserve in-page #hash scrolling when <base href="/"> is active (e.g. /c/:slug portals)
document.addEventListener("click", (e) => {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const a = e.target.closest && e.target.closest('a[href^="#"]');
  if (!a) return;
  const raw = a.getAttribute("href") || "";
  if (raw.length <= 1) return;
  const target = document.getElementById(raw.slice(1));
  if (!target) return;
  e.preventDefault();
  target.scrollIntoView({ behavior: "smooth", block: "start" });
  try {
    window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}${raw}`);
  } catch {}
});

const SESSION_TOKEN_KEY = "eventnexus_session_token";
const REGISTRATION_SOURCE_KEY = "eventnexus_registration_source";
const UPI_PAYMENT_ID = "harshvats4140@oksbi";

function buildUpiPayUri(amount, eventName = "EventNexus", upiId = UPI_PAYMENT_ID) {
  const amt = Math.max(0, Number(amount || 0)).toFixed(2);
  const note = String(eventName || "Event Registration").replace(/[^a-zA-Z0-9 .-]/g, "").slice(0, 40);
  return `upi://pay?pa=${encodeURIComponent(upiId)}&pn=${encodeURIComponent("EventNexus Ascent Circle")}&am=${amt}&cu=INR&tn=${encodeURIComponent(note)}`;
}

window.copyUpiAddress = async function (upiId = UPI_PAYMENT_ID) {
  try {
    await navigator.clipboard.writeText(upiId);
    showToast("UPI ID copied", `Pay via UPI to ${upiId} and enter your Transaction ID to verify.`, "success");
  } catch {
    showToast("UPI ID", upiId, "info");
  }
};

function renderUpiReminderBanner({ passCode, feeAmount, paymentStatus, paymentRef, eventName, upiId = UPI_PAYMENT_ID, inputId, msgId }) {
  const fee = Number(feeAmount || 0);
  if (fee <= 0 || paymentStatus === "not_required") return "";
  if (paymentStatus === "paid") {
    return `<div class="upi-verified-pill">${ICONS.checkCircle} <span><strong>Payment Verified</strong> (${formatFee(fee)}${paymentRef ? ` • Ref: <span class="mono">${escapeHtml(paymentRef)}</span>` : ""}) — Approved by organizer.</span></div>`;
  }
  const isRejected = paymentStatus === "rejected";
  const isPendingReview = paymentStatus === "pending_verification";
  const qrSvg = window.EventNexusQR ? window.EventNexusQR.renderQRSvg(buildUpiPayUri(fee, eventName, upiId), 84) : "";
  const heading = isPendingReview
    ? "Payment Awaiting Organizer Approval"
    : isRejected
    ? "Payment Verification Rejected — Action Required"
    : "Reminder: Payment Not Verified Yet";
  const subtext = isPendingReview
    ? `We received your UPI Transaction ID (<strong class="mono">${escapeHtml(paymentRef || "Submitted")}</strong>). Your payment will be verified once approved from the Organizer Panel. Need to update the Transaction ID? Submit the corrected UTR below.`
    : isRejected
    ? `Your previous Transaction ID (<strong class="mono">${escapeHtml(paymentRef || "—")}</strong>) could not be verified. Please pay <strong>${formatFee(fee)}</strong> on UPI ID <strong class="mono">${escapeHtml(upiId)}</strong> and submit the correct Transaction ID / UTR below.`
    : `Please pay <strong>${formatFee(fee)}</strong> to UPI ID <strong class="mono">${escapeHtml(upiId)}</strong> and submit your UPI Transaction ID / UTR below. Your seat is verified only after organizer approval.`;

  return `
    <div class="upi-reminder-card ${isRejected ? "rejected" : isPendingReview ? "review" : "pending"}">
      <div class="upi-reminder-main">
        <div class="upi-reminder-title">${ICONS.alertCircle} <strong>${heading}</strong></div>
        <p>${subtext}</p>
        <div class="upi-reminder-actions">
          <code class="mono">${escapeHtml(upiId)}</code>
          <button type="button" class="btn btn-secondary btn-sm" onclick="copyUpiAddress('${escapeHtml(upiId)}')">Copy UPI ID</button>
        </div>
        <div class="upi-submit-row">
          <input type="text" id="${escapeHtml(inputId)}" class="input-control mono" maxlength="64" value="${escapeHtml(paymentRef || "")}" placeholder="Enter UPI Transaction ID / UTR (e.g. 436218904512)">
          <button type="button" class="btn btn-primary btn-sm" onclick="submitParticipantUpiTxn('${escapeHtml(passCode)}', '${escapeHtml(inputId)}', '${escapeHtml(msgId)}', this)">${isPendingReview ? "Update UTR" : "Submit Transaction ID"}</button>
        </div>
        <div id="${escapeHtml(msgId)}" class="form-alert" role="status" aria-live="polite" style="margin-top:8px;"></div>
      </div>
      ${qrSvg ? `<div class="upi-qr-box compact">${qrSvg}<span>Scan &amp; pay ${formatFee(fee)}</span></div>` : ""}
    </div>
  `;
}

window.submitParticipantUpiTxn = async function (passCode, inputId, msgId, btnEl) {
  const input = document.getElementById(inputId);
  const txn = (input?.value || "").trim();
  if (txn.length < 6) {
    setInlineMessage(msgId, "Enter a valid UPI Transaction ID / UTR (at least 6 characters).", "error");
    return;
  }
  const orig = btnEl?.textContent || "Submit";
  if (btnEl) { btnEl.disabled = true; btnEl.textContent = "Submitting..."; }
  try {
    const res = await fetch(`${API_BASE}/my-passes/submit-payment`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pass_code: passCode, transaction_id: txn })
    });
    const data = await res.json();
    if (!res.ok || !data.success) {
      throw new Error(data.error || "Could not submit Transaction ID.");
    }
    setInlineMessage(msgId, data.message || "Transaction ID submitted for organizer approval.", "success");
    showToast("Transaction ID submitted", "Your payment is now awaiting approval from the organizer.", "success");
    // Refresh live pass banner if on booking pass or pass lookup
    if (lastDigitalPass && lastDigitalPass.result?.pass_code === passCode) {
      lastDigitalPass.result.payment_status = data.payment_status || "pending_verification";
      lastDigitalPass.result.payment_reference = data.payment_reference || txn;
      renderDigitalPass(lastDigitalPass.payload, lastDigitalPass.result);
    } else if (document.getElementById("passLookupInput")?.value) {
      document.getElementById("passLookupForm")?.dispatchEvent(new Event("submit"));
    }
  } catch (err) {
    setInlineMessage(msgId, err.message || "Could not submit Transaction ID.", "error");
    showToast("Submission failed", err.message || "Please try again.", "error");
  } finally {
    if (btnEl) { btnEl.disabled = false; btnEl.textContent = orig; }
  }
};
try {
  sessionStorage.removeItem(SESSION_TOKEN_KEY);
  localStorage.removeItem(SESSION_TOKEN_KEY);
} catch {}
(() => {
  try {
    const querySource = new URLSearchParams(window.location.search).get("utm_source") || new URLSearchParams(window.location.search).get("ref");
    const referrerHost = document.referrer ? new URL(document.referrer).hostname : "";
    const source = String(querySource || (referrerHost && referrerHost !== window.location.hostname ? referrerHost : "")).trim().replace(/[^a-zA-Z0-9 _.:/-]/g, "").slice(0, 120);
    if (source) sessionStorage.setItem(REGISTRATION_SOURCE_KEY, source);
  } catch {}
})();

const COVER_THEMES = [
  "cover-indigo",
  "cover-emerald",
  "cover-sky",
  "cover-slate",
  "cover-rose",
  "cover-amber"
];

const DEFAULT_EVENT_PHOTOS = {
  Conference: "assets/photos/community-crowd.jpg",
  Hackathon: "assets/photos/hackathon-builders.jpg",
  Workshop: "assets/photos/workshop-design.jpg",
  Seminar: "assets/photos/panel-speakers.jpg",
  Networking: "assets/photos/networking-mixer.jpg",
  General: "assets/photos/summit-keynote.jpg"
};

function getEventCoverPhoto(ev) {
  if (ev && ev.cover_url) return ev.cover_url;
  const cat = ev?.category || "General";
  if (DEFAULT_EVENT_PHOTOS[cat]) return DEFAULT_EVENT_PHOTOS[cat];
  const pool = Object.values(DEFAULT_EVENT_PHOTOS);
  return pool[Math.abs(Number(ev?.event_id) || 0) % pool.length];
}

/* ==========================================================================
   SVG ICON LIBRARY
   ========================================================================== */
const ICONS = {
  calendar: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="18" x="3" y="4" rx="2"/><line x1="16" x2="16" y1="2" y2="6"/><line x1="8" x2="8" y1="2" y2="6"/><line x1="3" x2="21" y1="10" y2="10"/></svg>`,
  mapPin: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg>`,
  users: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>`,
  arrowRight: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></svg>`,
  checkCircle: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><path d="m9 11 3 3L22 4"/></svg>`,
  check: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`,
  alertCircle: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" x2="12" y1="8" y2="12"/><line x1="12" x2="12.01" y1="16" y2="16"/></svg>`,
  info: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>`,
  sun: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/></svg>`,
  moon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>`,
  eye: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>`,
  edit: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/><path d="m15 5 4 4"/></svg>`,
  copy: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect width="14" height="14" x="8" y="8" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>`,
  trash: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/></svg>`,
  search: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>`
};

/* ==========================================================================
   SHARED UTILITIES & AUTH FETCH
   ========================================================================== */
function escapeHtml(str) {
  if (str === null || str === undefined) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function getAuthToken() {
  try {
    sessionStorage.removeItem(SESSION_TOKEN_KEY);
    localStorage.removeItem(SESSION_TOKEN_KEY);
  } catch {}
  return "";
}

async function adminFetch(endpoint, options = {}) {
  const token = getAuthToken();
  const headers = { ...(options.headers || {}) };
  if (token) headers["Authorization"] = `Bearer ${token}`;
  if (options.body && !headers["Content-Type"]) {
    headers["Content-Type"] = "application/json";
  }

  const res = await fetch(`${API_BASE}${endpoint}`, {
    ...options,
    headers,
    credentials: "include"
  });

  if (res.status === 401 && document.body.dataset.page === "admin") {
    sessionStorage.removeItem(SESSION_TOKEN_KEY);
    localStorage.removeItem(SESSION_TOKEN_KEY);
    const gate = document.getElementById("authGate");
    if (gate) gate.classList.remove("hidden");
  }
  return res;
}

function getCoverClass(id) {
  const idx = Math.abs(Number(id) || 0) % COVER_THEMES.length;
  return COVER_THEMES[idx];
}

function formatFee(value) {
  const num = Number(value || 0);
  return num > 0 ? `INR ${num.toFixed(2)}` : "Free";
}

function formatTime12h(timeStr) {
  if (!timeStr) return "";
  const [hRaw, mRaw] = String(timeStr).split(":");
  const h = Number(hRaw);
  const m = Number(mRaw || 0);
  if (Number.isNaN(h)) return timeStr;
  const suffix = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 || 12;
  return `${h12}:${String(m).padStart(2, "0")} ${suffix}`;
}

function parseLocalDate(dateStr) {
  if (!dateStr) return null;
  if (dateStr instanceof Date) return Number.isNaN(dateStr.getTime()) ? null : dateStr;
  const raw = String(dateStr).trim();
  const isoDay = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (isoDay) {
    const d = new Date(Number(isoDay[1]), Number(isoDay[2]) - 1, Number(isoDay[3]));
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? null : d;
}

function getTodayInputDate() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

function getMaxInputDate(yearsAhead = 5) {
  const d = new Date();
  d.setFullYear(d.getFullYear() + yearsAhead);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function formatDateLong(dateStr, timeStr = "") {
  if (!dateStr) return "TBD";
  const d = parseLocalDate(dateStr);
  if (!d) return dateStr;
  const base = d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric" });
  return timeStr ? `${base} • ${formatTime12h(timeStr)}` : base;
}

function formatDateShort(dateStr) {
  if (!dateStr) return "TBD";
  const d = parseLocalDate(dateStr);
  if (!d) return dateStr;
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

function formatDateTime(dateStr) {
  if (!dateStr) return "—";
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return dateStr;
  return d.toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

function getMonthDay(dateStr) {
  const d = parseLocalDate(dateStr);
  if (!d) return { month: "TBD", day: "--" };
  return {
    month: d.toLocaleDateString("en-US", { month: "short" }).toUpperCase(),
    day: String(d.getDate()).padStart(2, "0")
  };
}

function toDateInputValue(dateStr) {
  const d = parseLocalDate(dateStr);
  if (!d) return "";
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function isUpcomingEvent(dateStr) {
  const d = parseLocalDate(dateStr);
  if (!d) return true;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  d.setHours(0, 0, 0, 0);
  return d >= today;
}

function getInitials(name) {
  if (!name) return "?";
  const parts = name.trim().split(/\s+/);
  return (parts[0][0] + (parts[1] ? parts[1][0] : "")).toUpperCase();
}

function getCapacityInfo(event) {
  const registered = Number(event.registered_count || 0);
  const waitlisted = Number(event.waitlist_count || 0);
  const checkedIn = Number(event.checked_in_count || 0);
  if (event.event_type === "limited" && Number(event.max_slots) > 0) {
    const max = Number(event.max_slots);
    const remaining = Math.max(0, max - registered);
    const pct = Math.min(100, Math.round((registered / max) * 100));
    const isFull = remaining === 0;
    const fillClass = isFull ? "full" : pct >= 80 ? "warn" : "";
    return { isLimited: true, registered, waitlisted, checkedIn, max, remaining, pct, isFull, fillClass };
  }
  return { isLimited: false, registered, waitlisted, checkedIn, max: null, remaining: Infinity, pct: 100, isFull: false, fillClass: "open" };
}

function exportToCsv(filename, headers, rows) {
  const escapeCell = (val) => {
    let s = String(val ?? "");
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = "\uFEFF" + [headers.map(escapeCell).join(","), ...rows.map((r) => r.map(escapeCell).join(","))].join("\r\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

function playBeep(success = true) {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.value = success ? 880 : 280;
    gain.gain.value = 0.08;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.14);
  } catch {
    // Audio optional
  }
}

/* ==========================================================================
   CALENDAR INVITE (.ICS)
   ========================================================================== */
function downloadCalendarInvite(ev) {
  if (!ev) return;
  const datePart = toDateInputValue(ev.event_date).replace(/-/g, "");
  if (!datePart) return showToast("Cannot export invite", "Event date missing.", "error");

  const [hhRaw, mmRaw] = String(ev.event_time || "10:00").split(":");
  const hh = String(Number(hhRaw) || 10).padStart(2, "0");
  const mm = String(Number(mmRaw) || 0).padStart(2, "0");
  const endHh = String(Math.min(23, (Number(hhRaw) || 10) + 2)).padStart(2, "0");

  const escIcs = (s) =>
    String(s || "").replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/,/g, "\\,").replace(/;/g, "\\;");

  const uid = `eventnexus-${ev.event_id || Date.now()}@eventnexus.local`;
  const stamp = new Date().toISOString().replace(/[-:]/g, "").split(".")[0] + "Z";

  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//EventNexus//Powered by Ascent Circle//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${uid}`,
    `DTSTAMP:${stamp}`,
    `DTSTART:${datePart}T${hh}${mm}00`,
    `DTEND:${datePart}T${endHh}${mm}00`,
    `SUMMARY:${escIcs(ev.event_name)}`,
    `LOCATION:${escIcs(ev.location)}`,
    `DESCRIPTION:${escIcs(ev.description || "Registered via EventNexus (Powered by Ascent Circle).")}`,
    "END:VEVENT",
    "END:VCALENDAR"
  ].join("\r\n");

  const slug = String(ev.event_name || "event").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
  const blob = new Blob([lines], { type: "text/calendar;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${slug}.ics`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  showToast("Calendar invite saved", `Downloaded ${slug}.ics`, "success");
}
window.downloadCalendarInvite = downloadCalendarInvite;

window.downloadCertificate = function (passCode) {
  if (!passCode) return;
  window.open(`${API_BASE}/certificate?pass_code=${encodeURIComponent(passCode)}`, "_blank", "noopener");
};

window.downloadParticipantIdCard = function (passCode) {
  if (!passCode) return;
  window.open(`${API_BASE}/participant-id-card?pass_code=${encodeURIComponent(passCode)}`, "_blank", "noopener");
};

function getSavedEventIds() {
  try {
    return new Set(JSON.parse(localStorage.getItem("eventnexus_saved_events") || "[]").map(Number));
  } catch {
    return new Set();
  }
}

window.toggleSavedEvent = function (eventId, btnEl) {
  const saved = getSavedEventIds();
  const id = Number(eventId);
  if (saved.has(id)) {
    saved.delete(id);
    showToast("Removed from saved", "Event removed from your watchlist.", "info");
  } else {
    saved.add(id);
    showToast("Event saved", "Bookmarked to your Saved Events filter.", "success");
  }
  localStorage.setItem("eventnexus_saved_events", JSON.stringify([...saved]));
  if (btnEl) btnEl.classList.toggle("saved", saved.has(id));
  if (portalFilter === "saved") renderPortalView();
};

/* ==========================================================================
   THEME, TOASTS & MODALS
   ========================================================================== */
function initTheme() {
  const saved = localStorage.getItem("eventnexus_theme");
  const prefersDark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
  applyTheme(saved || (prefersDark ? "dark" : "light"));
  document.querySelectorAll("[data-theme-toggle]").forEach((btn) => btn.addEventListener("click", toggleTheme));
}

function toggleTheme() {
  const next = (document.documentElement.getAttribute("data-theme") || "light") === "dark" ? "light" : "dark";
  localStorage.setItem("eventnexus_theme", next);
  applyTheme(next);
}

function applyTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme);
  document.querySelectorAll("[data-theme-toggle]").forEach((btn) => {
    const iconSlot = btn.querySelector("[data-theme-icon]") || btn;
    if (btn.querySelector("[data-theme-icon]")) {
      iconSlot.innerHTML = theme === "dark" ? ICONS.sun : ICONS.moon;
      const labelSlot = btn.querySelector("[data-theme-label]");
      if (labelSlot) labelSlot.textContent = theme === "dark" ? "Light Mode" : "Dark Mode";
    } else {
      btn.innerHTML = theme === "dark" ? ICONS.sun : ICONS.moon;
    }
    btn.setAttribute("aria-label", `Switch to ${theme === "dark" ? "light" : "dark"} theme`);
  });
}

function showToast(title, message = "", type = "info") {
  let container = document.getElementById("toast-container");
  if (!container) {
    container = document.createElement("div");
    container.id = "toast-container";
    container.className = "toast-container";
    document.body.appendChild(container);
  }

  const icon = type === "success" ? ICONS.checkCircle : type === "error" ? ICONS.alertCircle : ICONS.info;
  const toast = document.createElement("div");
  toast.className = `toast ${type}`;
  toast.innerHTML = `
    <div class="toast-icon">${icon}</div>
    <div style="flex:1; min-width:0;">
      <div class="toast-title">${escapeHtml(title)}</div>
      ${message ? `<div class="toast-msg">${escapeHtml(message)}</div>` : ""}
    </div>
  `;
  container.appendChild(toast);

  setTimeout(() => {
    toast.style.opacity = "0";
    toast.style.transform = "translateY(8px)";
    toast.style.transition = "all 0.2s ease";
    setTimeout(() => toast.remove(), 220);
  }, 3800);
}

const inlineMsgTimers = {};
function setInlineMessage(id, message, type = "success", autoHideMs = 0) {
  const el = document.getElementById(id);
  if (!el) return;
  if (inlineMsgTimers[id]) {
    clearTimeout(inlineMsgTimers[id]);
    delete inlineMsgTimers[id];
  }
  el.className = `form-alert show ${type === "error" ? "error" : "success"}`;
  el.innerHTML = `${type === "error" ? ICONS.alertCircle : ICONS.checkCircle} <span>${escapeHtml(message)}</span>`;
  if (autoHideMs > 0) {
    inlineMsgTimers[id] = setTimeout(() => clearInlineMessage(id), autoHideMs);
  }
}

function clearInlineMessage(id) {
  const el = document.getElementById(id);
  if (!el) return;
  el.className = "form-alert";
  el.innerHTML = "";
}

function openModal(id) {
  const el = document.getElementById(id);
  if (el) {
    el.querySelectorAll(".form-alert").forEach((a) => {
      a.className = "form-alert";
      a.innerHTML = "";
    });
    el.classList.add("open");
  }
}

function closeModal(id) {
  const el = document.getElementById(id);
  if (el) el.classList.remove("open");
}

function bindGlobalModalDismiss() {
  document.querySelectorAll("[data-close-modal]").forEach((btn) => {
    btn.addEventListener("click", () => closeModal(btn.dataset.closeModal));
  });
  document.querySelectorAll(".modal-backdrop").forEach((backdrop) => {
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) {
        if (backdrop.id === "qrScannerModal") stopQrScanner();
        backdrop.classList.remove("open");
      }
    });
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      stopQrScanner();
      document.querySelectorAll(".modal-backdrop.open").forEach((m) => m.classList.remove("open"));
      closeCommandPalette();
    }
  });
}

/* ==========================================================================
   PAGE 1: PUBLIC EVENT PORTAL + CALENDAR VIEW + SELF-SERVICE PASSES
   ========================================================================== */
let portalEvents = [];
let portalFilter = "all";
let portalCategory = "all";
let portalSearch = "";
let portalSort = "soonest";
let portalDisplayMode = "grid";
let calCursorDate = new Date();

async function initPortalPage() {
  const container = document.getElementById("events-container");
  if (!container) return;

  renderEventSkeletons(container, 6);
  initPassLookupModal();

  const searchInput = document.getElementById("portalSearch");
  if (searchInput) {
    searchInput.addEventListener("input", (e) => {
      portalSearch = e.target.value.trim().toLowerCase();
      renderPortalView();
    });
  }

  document.querySelectorAll("[data-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("[data-filter]").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      portalFilter = btn.dataset.filter;
      renderPortalView();
    });
  });

  const catSelect = document.getElementById("portalCategory");
  if (catSelect) {
    catSelect.addEventListener("change", (e) => {
      portalCategory = e.target.value;
      renderPortalView();
    });
  }

  const sortSelect = document.getElementById("portalSort");
  if (sortSelect) {
    sortSelect.addEventListener("change", (e) => {
      portalSort = e.target.value;
      renderPortalView();
    });
  }

  const gridBtn = document.getElementById("viewGridBtn");
  const calBtn = document.getElementById("viewCalendarBtn");
  if (gridBtn && calBtn) {
    gridBtn.addEventListener("click", () => {
      portalDisplayMode = "grid";
      gridBtn.classList.add("active");
      calBtn.classList.remove("active");
      renderPortalView();
    });
    calBtn.addEventListener("click", () => {
      portalDisplayMode = "calendar";
      calBtn.classList.add("active");
      gridBtn.classList.remove("active");
      renderPortalView();
    });
  }

  const calPrev = document.getElementById("calPrevBtn");
  const calNext = document.getElementById("calNextBtn");
  if (calPrev) {
    calPrev.addEventListener("click", () => {
      calCursorDate = new Date(calCursorDate.getFullYear(), calCursorDate.getMonth() - 1, 1);
      renderPortalCalendar(getFilteredPortalEvents());
    });
  }
  if (calNext) {
    calNext.addEventListener("click", () => {
      calCursorDate = new Date(calCursorDate.getFullYear(), calCursorDate.getMonth() + 1, 1);
      renderPortalCalendar(getFilteredPortalEvents());
    });
  }

  try {
    const res = await fetch(`${API_BASE}/events`);
    if (!res.ok) throw new Error("API status " + res.status);
    const data = await res.json();
    portalEvents = Array.isArray(data) ? data : [];
    updatePortalHeroMetrics(portalEvents);
    updateApiStatus(true);
    renderPortalView();
  } catch (err) {
    console.error("Error loading events:", err);
    updateApiStatus(false);
    const countEl = document.getElementById("portalResultCount");
    if (countEl) countEl.textContent = "Temporarily unavailable";
    container.innerHTML = `
      <div class="empty-state" style="grid-column: 1 / -1;">
        <div class="empty-state-icon">${ICONS.alertCircle}</div>
        <h3>We couldn't load events right now</h3>
        <p>Please check your internet connection and try again in a moment.</p>
        <button class="btn btn-primary" onclick="window.location.reload()">Try Again</button>
      </div>
    `;
  }
}

function getFilteredPortalEvents() {
  const savedIds = portalFilter === "saved" ? getSavedEventIds() : null;
  const clubFilter = window._activeClubFilter || "all";
  let list = portalEvents.filter((ev) => {
    if (clubFilter !== "all" && String(ev.club_id || "") !== String(clubFilter)) return false;
    if (portalFilter === "limited" && ev.event_type !== "limited") return false;
    if (portalFilter === "unlimited" && ev.event_type !== "unlimited") return false;
    if (portalFilter === "upcoming" && !isUpcomingEvent(ev.event_date)) return false;
    if (portalFilter === "saved" && !savedIds.has(Number(ev.event_id))) return false;
    if (portalCategory !== "all" && (ev.category || "General") !== portalCategory) return false;
    if (portalSearch) {
      const hay = `${ev.event_name} ${ev.location} ${ev.category || ""} ${ev.description || ""}`.toLowerCase();
      if (!hay.includes(portalSearch)) return false;
    }
    return true;
  });

  if (portalSort === "soonest") list.sort((a, b) => new Date(a.event_date) - new Date(b.event_date));
  else if (portalSort === "latest") list.sort((a, b) => new Date(b.event_date) - new Date(a.event_date));
  else if (portalSort === "name") list.sort((a, b) => a.event_name.localeCompare(b.event_name));
  return list;
}

function renderPortalView() {
  const list = getFilteredPortalEvents();
  const countEl = document.getElementById("portalResultCount");
  const clubFilter = window._activeClubFilter || "all";
  const tenantEventCount = clubFilter === "all"
    ? portalEvents.length
    : portalEvents.filter((event) => String(event.club_id || "") === String(clubFilter)).length;
  if (countEl) countEl.textContent = `Showing ${list.length} of ${tenantEventCount} events`;

  const gridEl = document.getElementById("events-container");
  const calWrap = document.getElementById("portalCalendarWrap");
  if (!gridEl || !calWrap) return;

  if (portalDisplayMode === "calendar") {
    gridEl.style.display = "none";
    calWrap.style.display = "block";
    renderPortalCalendar(list);
  } else {
    calWrap.style.display = "none";
    gridEl.style.display = "grid";
    renderPortalGrid(list, gridEl);
  }
}

function renderPortalCalendar(list) {
  const titleEl = document.getElementById("calMonthTitle");
  const gridEl = document.getElementById("portalCalendarGrid");
  if (!titleEl || !gridEl) return;

  const year = calCursorDate.getFullYear();
  const month = calCursorDate.getMonth();
  titleEl.textContent = calCursorDate.toLocaleDateString("en-US", { month: "long", year: "numeric" });

  const firstDay = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const todayStr = toDateInputValue(new Date());

  const byDate = {};
  list.forEach((ev) => {
    const key = toDateInputValue(ev.event_date);
    if (!byDate[key]) byDate[key] = [];
    byDate[key].push(ev);
  });

  const cells = [];
  for (let i = 0; i < firstDay; i++) {
    cells.push(`<div class="calendar-cell muted"></div>`);
  }
  for (let d = 1; d <= daysInMonth; d++) {
    const key = `${year}-${String(month + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    const dayEvents = byDate[key] || [];
    const isToday = key === todayStr;
    cells.push(`
      <div class="calendar-cell ${isToday ? "today" : ""}">
        <span class="calendar-day-num">${d}</span>
        ${dayEvents
          .map(
            (ev) =>
              `<a href="events.html?id=${ev.event_id}" class="calendar-event-pill" title="${escapeHtml(ev.event_name)}">${escapeHtml(
                ev.event_name
              )}</a>`
          )
          .join("")}
      </div>
    `);
  }

  const rem = cells.length % 7;
  if (rem > 0) {
    for (let i = 0; i < 7 - rem; i++) cells.push(`<div class="calendar-cell muted"></div>`);
  }

  gridEl.innerHTML = cells.join("");
}

function renderPortalGrid(list, container) {
  if (list.length === 0) {
    container.innerHTML = `
      <div class="empty-state" style="grid-column: 1 / -1;">
        <div class="empty-state-icon">${ICONS.search}</div>
        <h3>No matching events found</h3>
        <p>Try adjusting your search keywords, category, or access filters.</p>
        <button class="btn btn-secondary" onclick="resetPortalFilters()">Clear Filters</button>
      </div>
    `;
    return;
  }

  container.innerHTML = list
    .map((ev) => {
      const { month, day } = getMonthDay(ev.event_date);
      const cap = getCapacityInfo(ev);
      const coverClass = getCoverClass(ev.event_id);
      const feeNum = Number(ev.fee || 0);

      const pillText = cap.isLimited
        ? cap.isFull
          ? "Waitlist Open"
          : `${cap.remaining} seats left`
        : "Open Access";

      const coverSrc = getEventCoverPhoto(ev);
      const coverMedia = coverSrc
        ? `<img src="${escapeHtml(coverSrc)}" alt="" class="event-cover-img" loading="lazy" onerror="this.remove()"><div class="event-cover-scrim"></div>`
        : "";

      const ratingTag =
        Number(ev.review_count || 0) > 0
          ? `<span class="rating-pill">★ ${Number(ev.avg_rating).toFixed(1)} (${ev.review_count})</span>`
          : "";

      const capacityMarkup = cap.isLimited
        ? `
          <div class="capacity-block">
            <div class="capacity-header">
              <span>${cap.isFull ? `Waitlist: ${cap.waitlisted}` : "Seat availability"}</span>
              <span class="mono">${cap.registered} / ${cap.max}</span>
            </div>
            <div class="capacity-bar">
              <div class="capacity-fill ${cap.fillClass}" style="width:${cap.pct}%"></div>
            </div>
          </div>
        `
        : `
          <div class="capacity-block">
            <div class="capacity-header">
              <span>Open registration</span>
              <span class="mono">${cap.registered} attending</span>
            </div>
            <div class="capacity-bar">
              <div class="capacity-fill open" style="width:100%; opacity:0.35;"></div>
            </div>
          </div>
        `;

      const isSaved = getSavedEventIds().has(Number(ev.event_id));

      return `
        <article class="event-card">
          <div class="event-cover ${coverClass}">
            ${coverMedia}
            <div class="date-chip">
              <span class="date-chip-month">${month}</span>
              <span class="date-chip-day">${day}</span>
            </div>
            <div style="display:flex; align-items:center; gap:6px;">
              <span class="cover-pill ${!isUpcomingEvent(ev.event_date) ? "sold-out" : cap.isFull ? "sold-out" : ""}">${!isUpcomingEvent(ev.event_date) ? "Event Ended" : pillText}</span>
              <button type="button" class="bookmark-btn ${isSaved ? "saved" : ""}" title="${isSaved ? "Remove bookmark" : "Save event"}" aria-label="Save event" onclick="toggleSavedEvent(${ev.event_id}, this)">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="${isSaved ? "currentColor" : "none"}" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z"/></svg>
              </button>
            </div>
          </div>

          <div class="event-card-body">
            <div style="display:flex; align-items:center; justify-content:space-between; gap:6px; flex-wrap:wrap; margin-bottom:8px;">
              <span class="category-tag" style="margin-bottom:0;">${escapeHtml(ev.category || "General")}</span>
              <div style="display:flex; gap:6px; align-items:center;">
                ${ratingTag}
                <span class="badge ${feeNum > 0 ? "badge-neutral" : "badge-success"}" style="font-size:11px;">${formatFee(feeNum)}</span>
              </div>
            </div>
            <h2 class="event-card-title">${escapeHtml(ev.event_name)}</h2>
            <p class="event-card-desc">${escapeHtml(ev.description || "Join industry peers and builders for an interactive live session.")}</p>

            <div class="event-meta-list">
              <div class="event-meta-item">${ICONS.calendar}<span>${formatDateLong(ev.event_date, ev.event_time)}</span></div>
              <div class="event-meta-item">${ICONS.mapPin}<span>${escapeHtml(ev.location)}</span></div>
            </div>

            ${capacityMarkup}
          </div>

          <div class="event-card-footer">
            <div style="display:flex; gap:6px; align-items:center;">
              <a href="events.html?id=${ev.event_id}" class="btn btn-secondary btn-sm">Details</a>
              <a href="admin.html?manage=${ev.event_id}" class="btn btn-ghost btn-sm card-manage-btn" style="display:none;">Manage</a>
            </div>
            ${
              !isUpcomingEvent(ev.event_date)
                ? `<button type="button" class="btn btn-secondary btn-sm" disabled style="opacity:0.65; cursor:not-allowed;">Event Ended</button>`
                : cap.isFull
                ? `<a href="booking.html?event_id=${ev.event_id}&waitlist=1" class="btn btn-secondary btn-sm">Join Waitlist ${ICONS.arrowRight}</a>`
                : `<a href="booking.html?event_id=${ev.event_id}" class="btn btn-dark btn-sm">Register ${ICONS.arrowRight}</a>`
            }
          </div>
        </article>
      `;
    })
    .join("");
  if (typeof window.revealManageEventButtons === "function") window.revealManageEventButtons();
}

function initPassLookupModal() {
  const openBtn = document.getElementById("openPassLookupBtn");
  const form = document.getElementById("passLookupForm");
  const input = document.getElementById("passLookupInput");
  const resultsEl = document.getElementById("passLookupResults");

  if (openBtn) {
    openBtn.addEventListener("click", () => {
      openModal("passLookupModal");
      setTimeout(() => input && input.focus(), 60);
    });
  }

  // Handle legacy #my-passes / #find-pass / ?openPass=1 deep links
  try {
    const params = new URLSearchParams(window.location.search);
    if (window.location.hash === "#my-passes") {
      const prefill = params.get("code");
      window.location.replace(prefill ? `my-events.html?code=${encodeURIComponent(prefill.trim().toUpperCase())}` : "my-events.html");
      return;
    }
    if (params.get("openPass") === "1" || window.location.hash === "#find-pass") {
      openModal("passLookupModal");
      const prefill = params.get("code");
      if (prefill && input) {
        input.value = prefill.trim().toUpperCase();
        setTimeout(() => runLookup(input.value), 120);
      } else {
        setTimeout(() => input && input.focus(), 100);
      }
    }
  } catch {}

  async function runLookup(q) {
    const cleaned = String(q || "").trim();
    const isEmail = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/i.test(cleaned);
    const isCode = /^EVR-[A-F0-9]{20}$/i.test(cleaned);
    if (!isEmail && !isCode) {
      showToast("Email or pass code required", "Enter the email address you registered with (or your EVR pass code).", "info");
      return;
    }
    const btn = document.getElementById("passLookupSubmitBtn");
    const orig = btn.textContent;
    btn.disabled = true;
    btn.innerHTML = `<span class="spinner"></span> Searching...`;

    try {
      const param = isEmail
        ? `email=${encodeURIComponent(cleaned.toLowerCase())}`
        : `code=${encodeURIComponent(cleaned.toUpperCase())}`;
      if (isEmail) {
        try { localStorage.setItem("eventnexus_my_email", cleaned.toLowerCase()); } catch {}
      }
      const res = await fetch(`${API_BASE}/my-passes?${param}`);
      const data = await res.json();
      const passes = data.passes || [];

      if (passes.length === 0) {
        resultsEl.innerHTML = `
          <div class="empty-state" style="margin-top:16px; padding:28px 16px;">
            <h3>No passes found</h3>
            <p>We couldn't find any registrations matching "${escapeHtml(q)}".</p>
          </div>
        `;
      } else {
        window._lookupPasses = passes;
        resultsEl.innerHTML = `
          <div class="pass-lookup-list">
            ${passes
              .map((p, idx) => {
                const qrSvg = window.EventNexusQR ? window.EventNexusQR.renderQRSvg(p.pass_code, 88) : "";
                const statusBadge =
                  p.status === "waitlisted"
                    ? `<span class="badge badge-warning">Waitlisted</span>`
                    : Number(p.checked_in) === 1
                    ? `<span class="badge badge-success">Checked In</span>`
                    : `<span class="badge badge-accent">Confirmed</span>`;
                const feeAmount = Number(p.fee_amount || 0);
                const upiId = data.upi_id || UPI_PAYMENT_ID;
                const paymentLabel = feeAmount <= 0 || p.payment_status === "not_required"
                  ? "No payment required"
                  : p.payment_status === "paid"
                    ? `Verified & Paid - ${formatFee(feeAmount)}`
                    : p.payment_status === "pending_verification"
                      ? `Awaiting Organizer Approval (${p.payment_reference || "UTR submitted"})`
                      : p.payment_status === "rejected"
                        ? `Payment Rejected - Resubmit UTR (${formatFee(feeAmount)})`
                        : `Payment Unverified - Pay ${formatFee(feeAmount)} to ${upiId}`;
                const upiBannerHtml = p.status !== "waitlisted"
                  ? renderUpiReminderBanner({
                      passCode: p.pass_code,
                      feeAmount,
                      paymentStatus: p.payment_status,
                      paymentRef: p.payment_reference,
                      eventName: p.event_name,
                      upiId,
                      inputId: `lookupUpiInput_${idx}`,
                      msgId: `lookupUpiMsg_${idx}`
                    })
                  : "";
                const eventDescription = String(p.description || "").trim() || "The organizer has not added event details yet.";
                const venue = String(p.location || "").trim();
                const isOnlineVenue = /\b(online|virtual|zoom|google meet|microsoft teams)\b/i.test(venue);
                const directionsUrl = venue && !isOnlineVenue
                  ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(venue)}`
                  : "";

                return `
                  <div class="pass-mini-card">
                    <div style="flex:1; min-width:220px;">
                      <div style="display:flex; align-items:center; gap:8px; margin-bottom:6px; flex-wrap:wrap;">
                        <span class="mono" style="font-size:12.5px; font-weight:700; color:var(--accent);">${escapeHtml(p.pass_code)}</span>
                        ${statusBadge}
                      </div>
                      <div style="font-size:15.5px; font-weight:700; margin-bottom:4px;">${escapeHtml(p.event_name)}</div>
                      <div style="font-size:12.5px; color:var(--text-secondary); margin-bottom:4px;">
                        ${formatDateLong(p.event_date, p.event_time)} • ${escapeHtml(p.location)}
                      </div>
                      <div style="font-size:12px; color:var(--text-muted); margin-bottom:12px;">
                          Registered for ${escapeHtml(p.name)}
                      </div>
                      <details class="pass-event-details">
                        <summary>Event details</summary>
                        <div class="pass-event-details-grid">
                          <div><span>Pass type</span><strong>${escapeHtml(p.tier_name || "General pass")}</strong></div>
                          <div><span>Category</span><strong>${escapeHtml(p.category || "Event")}</strong></div>
                          <div><span>Payment</span><strong>${escapeHtml(paymentLabel)}</strong></div>
                          ${directionsUrl ? `<div><span>Venue</span><a class="pass-directions-link" href="${escapeHtml(directionsUrl)}" target="_blank" rel="noopener noreferrer">Get directions</a></div>` : ""}
                        </div>
                        <p class="pass-event-description">${escapeHtml(eventDescription)}</p>
                      </details>
                      ${upiBannerHtml}
                      ${p.status !== "waitlisted" && Number(p.certificate_released) !== 1 ? `<div class="pass-certificate-status" style="margin:-4px 0 10px;">The organizer has not released certificates yet. Check back later.</div>` : ""}
                      <div style="display:flex; gap:8px; flex-wrap:wrap;">
                        ${
                          p.status !== "waitlisted" && Number(p.certificate_released) === 1
                            ? `<button type="button" class="btn btn-primary btn-sm" onclick="downloadCertificate('${escapeHtml(p.pass_code)}')">Certificate PDF</button>`
                            : ""
                        }
                        ${p.status !== "waitlisted" ? `<button type="button" class="btn btn-secondary btn-sm" onclick="downloadParticipantIdCard('${escapeHtml(p.pass_code)}')">ID card PDF</button>` : ""}
                        <button type="button" class="btn btn-secondary btn-sm" onclick="downloadCalendarInvite(window._lookupPasses[${idx}])">.ics Invite</button>
                        <a href="events.html?id=${p.event_id}" class="btn btn-ghost btn-sm">Event & Review</a>
                        ${
                          Number(p.checked_in) !== 1
                            ? `<button type="button" class="btn btn-danger-soft btn-sm" onclick="selfCancelPass(${idx})">Cancel Pass</button>`
                            : ""
                        }
                      </div>
                    </div>
                    <div class="qr-frame" style="padding:7px;">
                      ${qrSvg}
                      <span class="qr-caption">${escapeHtml(p.pass_code)}</span>
                    </div>
                  </div>
                `;
              })
              .join("")}
          </div>
        `;
        setInlineMessage("passLookupMsg", `Found ${passes.length} ${passes.length === 1 ? "pass" : "passes"}.`, "success", 5000);
      }
    } catch (err) {
      console.error(err);
      setInlineMessage("passLookupMsg", "Unable to reach the server. Please try again.", "error");
      showToast("Lookup failed", "Could not reach the server.", "error");
    } finally {
      btn.disabled = false;
      btn.textContent = orig;
    }
  }

  window.selfCancelPass = async function (idx) {
    const p = (window._lookupPasses || [])[idx];
    if (!p) return;
    const email = window.prompt("Enter the email address used for this registration to confirm cancellation:");
    if (!email) return;
    if (!window.confirm(`Cancel your pass for ${p.event_name}? If you hold a confirmed seat, the next waitlisted attendee may be promoted.`)) return;
    try {
      const res = await fetch(`${API_BASE}/my-passes/cancel`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim(), pass_code: p.pass_code })
      });
      const result = await res.json();
      if (res.ok && result.success) {
        setInlineMessage("passLookupMsg", `Pass ${p.pass_code} for "${p.event_name}" was canceled successfully.`, "success", 6000);
        showToast("Pass canceled", `Released seat for ${p.event_name}.`, "success");
        runLookup(input.value.trim());
      } else {
        setInlineMessage("passLookupMsg", result.error || "Cancellation failed.", "error");
        showToast("Cannot cancel", result.error || "Cancellation failed.", "error");
      }
    } catch {
      setInlineMessage("passLookupMsg", "Server error while canceling pass. Please try again.", "error");
      showToast("Server error", "Could not cancel pass right now.", "error");
    }
  };

  if (form) {
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const q = input.value.trim();
      if (q) runLookup(q);
    });
  }
}

function renderEventSkeletons(container, count) {
  container.innerHTML = Array.from({ length: count })
    .map(
      () => `
      <div class="event-card" style="pointer-events:none;">
        <div class="skeleton" style="height:118px; border-radius:0;"></div>
        <div class="event-card-body" style="gap:10px;">
          <div class="skeleton" style="height:20px; width:75%;"></div>
          <div class="skeleton" style="height:14px; width:95%;"></div>
          <div class="skeleton" style="height:14px; width:60%;"></div>
          <div class="skeleton" style="height:8px; width:100%; margin-top:8px;"></div>
        </div>
      </div>
    `
    )
    .join("");
}

function updatePortalHeroMetrics(events) {
  const totalEl = document.getElementById("metricTotalEvents");
  const regEl = document.getElementById("metricTotalRegs");
  const openEl = document.getElementById("metricUpcoming");
  const totalRegs = events.reduce((acc, ev) => acc + Number(ev.registered_count || 0), 0);
  const upcomingCount = events.filter((ev) => isUpcomingEvent(ev.event_date)).length;
  if (totalEl) totalEl.textContent = events.length;
  if (regEl) regEl.textContent = totalRegs;
  if (openEl) openEl.textContent = upcomingCount;
}

function updateApiStatus(online) {
  const el = document.getElementById("apiStatusBadge");
  if (!el) return;
  el.className = online ? "badge badge-success" : "badge badge-danger";
  el.innerHTML = online
    ? `<span class="badge-dot"></span> All Systems Operational`
    : `<span class="badge-dot"></span> API Offline`;
}

window.resetPortalFilters = function () {
  portalFilter = "all";
  portalCategory = "all";
  portalSearch = "";
  const input = document.getElementById("portalSearch");
  const cat = document.getElementById("portalCategory");
  if (input) input.value = "";
  if (cat) cat.value = "all";
  document.querySelectorAll("[data-filter]").forEach((b) => b.classList.toggle("active", b.dataset.filter === "all"));
  renderPortalView();
};

/* ==========================================================================
   PAGE 2: EVENT DETAILS + ANNOUNCEMENTS + REVIEWS (events.html)
   ========================================================================== */
async function initEventDetailPage() {
  const params = new URLSearchParams(window.location.search);
  let eventId = params.get("id");
  const root = document.getElementById("detailRoot");
  if (!root) return;

  if (!eventId) {
    try {
      const listRes = await fetch(`${API_BASE}/events`);
      const list = listRes.ok ? await listRes.json() : [];
      if (Array.isArray(list) && list.length > 0) {
        eventId = String(list[0].event_id);
        window.history.replaceState({}, "", `events.html?id=${encodeURIComponent(eventId)}`);
      }
    } catch {}
  }

  if (!eventId) {
    root.innerHTML = `
      <div class="empty-state">
        <div class="empty-state-icon">${ICONS.calendar}</div>
        <h3>No event selected</h3>
        <p>Choose an event from the catalog to inspect venue details, capacity, and registration options.</p>
        <a href="index.html" class="btn btn-primary">Explore Events</a>
      </div>
    `;
    return;
  }

  initStarPicker();

  try {
    const [evRes, annRes, revRes, progRes] = await Promise.all([
      fetch(`${API_BASE}/events/${eventId}`),
      fetch(`${API_BASE}/events/${eventId}/announcements`),
      fetch(`${API_BASE}/events/${eventId}/reviews`),
      fetch(`${API_BASE}/events/${eventId}/program`)
    ]);
    if (!evRes.ok) throw new Error("Not found");
    const ev = await evRes.json();
    if (!ev || !ev.event_id) throw new Error("Not found");
    try {
      const dayKey = new Date().toISOString().slice(0, 10);
      const viewKey = `eventnexus_view_${Number(ev.event_id)}_${dayKey}`;
      if (!sessionStorage.getItem(viewKey)) {
        sessionStorage.setItem(viewKey, "1");
        fetch(`${API_BASE}/events/${Number(ev.event_id)}/view`, { method: "POST", keepalive: true }).catch(() => {});
      }
    } catch {}

    const cap = getCapacityInfo(ev);
    const feeNum = Number(ev.fee || 0);
    document.title = `${ev.event_name} — EventNexus`;

    const bcTitle = document.getElementById("breadcrumbEventName");
    if (bcTitle) bcTitle.textContent = ev.event_name;

    const banner = document.getElementById("detailBanner");
    if (banner) {
      banner.className = `detail-banner ${getCoverClass(ev.event_id)}`;
      const coverSrc = getEventCoverPhoto(ev);
      if (coverSrc) {
        banner.insertAdjacentHTML(
          "afterbegin",
          `<img src="${escapeHtml(coverSrc)}" alt="" class="event-cover-img" onerror="this.remove()"><div class="event-cover-scrim"></div>`
        );
      }
    }

    document.getElementById("event-name").textContent = ev.event_name;
    document.getElementById("event-date").textContent = formatDateLong(ev.event_date, ev.event_time);
    document.getElementById("event-location").textContent = ev.location;
    document.getElementById("event-description").textContent = ev.description || "No additional description provided.";
    document.getElementById("bannerCategoryBadge").textContent = ev.category || "General";
    document.getElementById("bannerTypeBadge").textContent = cap.isLimited
      ? cap.isFull
        ? `Capacity Full • Waitlist (${cap.waitlisted})`
        : `Limited Capacity • ${cap.remaining} Left`
      : "Unlimited Open Access";

    document.getElementById("detailTicketPrice").textContent = feeNum > 0 ? formatFee(feeNum) : "Free Pass";
    document.getElementById("summaryFee").textContent = formatFee(feeNum);

    document.getElementById("event-type").innerHTML = cap.isLimited
      ? `<span class="badge badge-accent"><span class="badge-dot"></span> Limited Seating</span>`
      : `<span class="badge badge-success"><span class="badge-dot"></span> Open Access</span>`;

    document.getElementById("event-slots").textContent = cap.isLimited
      ? `${cap.registered} of ${cap.max} seats claimed`
      : `${cap.registered} registered • No limit`;

    const barEl = document.getElementById("detailCapacityFill");
    barEl.style.width = `${cap.isLimited ? cap.pct : 100}%`;
    barEl.className = `capacity-fill ${cap.fillClass}`;
    if (!cap.isLimited) barEl.style.opacity = "0.35";

    document.getElementById("summaryCategory").textContent = ev.category || "General";
    document.getElementById("summaryDate").textContent = `${formatDateShort(ev.event_date)}${
      ev.event_time ? " • " + formatTime12h(ev.event_time) : ""
    }`;
    document.getElementById("summaryLocation").textContent = ev.location;
    document.getElementById("summaryStatus").innerHTML = cap.isFull
      ? `<span class="badge badge-warning">Waitlist Open</span>`
      : isUpcomingEvent(ev.event_date)
      ? `<span class="badge badge-success">Accepting Registrations</span>`
      : `<span class="badge badge-neutral">Completed</span>`;

    const regBtn = document.getElementById("registerBtn");
    const goToUrl = (u) => (typeof window.navigate3D === "function" ? window.navigate3D(u) : (window.location.href = u));
    if (!isUpcomingEvent(ev.event_date)) {
      regBtn.disabled = true;
      regBtn.innerHTML = `Event Ended`;
      regBtn.onclick = null;
    } else if (cap.isFull) {
      regBtn.disabled = false;
      regBtn.innerHTML = `Join Waitlist ${ICONS.arrowRight}`;
      regBtn.onclick = () => goToUrl(`booking.html?event_id=${ev.event_id}&waitlist=1`);
    } else {
      regBtn.disabled = false;
      regBtn.onclick = () => goToUrl(`booking.html?event_id=${ev.event_id}`);
    }

    document.getElementById("addCalendarBtn").onclick = () => downloadCalendarInvite(ev);
    document.getElementById("openPosterBtn")?.addEventListener("click", () => {
      document.getElementById("posterEventTitle").textContent = ev.event_name;
      document.getElementById("posterEventMeta").textContent = `${formatDateLong(ev.event_date, ev.event_time)} • ${ev.location}`;
      const qrBox = document.getElementById("posterQrBox");
      if (qrBox && window.EventNexusQR) {
        qrBox.innerHTML = window.EventNexusQR.renderQRSvg(window.location.href, 168);
      }
      openModal("posterModal");
    });
    document.getElementById("printEventFlyerBtn")?.addEventListener("click", () => {
      document.body.classList.add("print-flyer-ready");
      window.print();
    });
    window.addEventListener("afterprint", () => document.body.classList.remove("print-flyer-ready"));
    startEventCountdown(ev);
    document.getElementById("shareEventBtn").onclick = async () => {
      try {
        await navigator.clipboard.writeText(window.location.href);
        showToast("Link copied", "Share this event URL with attendees.", "success");
      } catch {
        showToast("Event link", window.location.href, "info");
      }
    };

    if (annRes.ok) {
      const annData = await annRes.json();
      renderEventAnnouncements(annData.announcements || []);
    }
    if (revRes.ok) {
      const revData = await revRes.json();
      renderEventReviews(revData);
    }
    if (progRes && progRes.ok) {
      const progData = await progRes.json();
      renderPublicEventProgram(progData);
    }

    const reviewForm = document.getElementById("reviewForm");
    if (reviewForm) {
      reviewForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        const btn = document.getElementById("reviewSubmitBtn");
        const orig = btn.textContent;
        btn.disabled = true;
        btn.textContent = "Submitting...";
        try {
          const res = await fetch(`${API_BASE}/events/${eventId}/reviews`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              email: document.getElementById("reviewEmail").value.trim(),
              pass_code: document.getElementById("reviewPassCode").value.trim().toUpperCase(),
              rating: Number(document.getElementById("reviewRating").value),
              comment: document.getElementById("reviewComment").value.trim()
            })
          });
          const result = await res.json();
          if (res.ok && result.success) {
            setInlineMessage("reviewFormMsg", "Thank you! Your verified review has been published.", "success", 6000);
            showToast("Review published", "Thank you for rating this event!", "success");
            reviewForm.reset();
            setStarSelection(5);
            const refreshed = await fetch(`${API_BASE}/events/${eventId}/reviews`);
            if (refreshed.ok) renderEventReviews(await refreshed.json());
          } else {
            setInlineMessage("reviewFormMsg", result.error || "Could not submit review.", "error");
            showToast("Review blocked", result.error || "Could not submit review.", "error");
          }
        } catch {
          setInlineMessage("reviewFormMsg", "Unable to reach the server. Please try again.", "error");
          showToast("Server error", "Could not submit review.", "error");
        } finally {
          btn.disabled = false;
          btn.textContent = orig;
        }
      });
    }
  } catch (err) {
    console.error(err);
    root.innerHTML = `
      <div class="empty-state">
        <div class="empty-state-icon">${ICONS.alertCircle}</div>
        <h3>Event not found</h3>
        <p>This event may have been removed or the backend server is offline.</p>
        <a href="index.html" class="btn btn-primary">Back to Discover</a>
      </div>
    `;
  }
}

function initStarPicker() {
  const picker = document.getElementById("starPicker");
  if (!picker) return;
  picker.querySelectorAll("[data-star]").forEach((btn) => {
    btn.addEventListener("click", () => setStarSelection(Number(btn.dataset.star)));
  });
}

function setStarSelection(val) {
  const input = document.getElementById("reviewRating");
  if (input) input.value = val;
  document.querySelectorAll("#starPicker [data-star]").forEach((b) => {
    b.classList.toggle("active", Number(b.dataset.star) <= val);
  });
}

function renderEventAnnouncements(list) {
  const card = document.getElementById("eventAnnouncementsCard");
  const wrap = document.getElementById("eventAnnouncementsList");
  if (!card || !wrap) return;
  if (list.length === 0) {
    card.style.display = "none";
    return;
  }
  card.style.display = "block";
  wrap.innerHTML = list
    .map(
      (a) => `
      <div class="announcement-item">
        <div style="display:flex; justify-content:space-between; gap:8px; margin-bottom:4px;">
          <strong style="font-size:14px;">${escapeHtml(a.title)}</strong>
          <span style="font-size:11.5px; color:var(--text-muted);">${formatDateTime(a.created_at)}</span>
        </div>
        <p style="font-size:13.5px; color:var(--text-secondary); white-space:pre-line;">${escapeHtml(a.message)}</p>
      </div>
    `
    )
    .join("");
}

function renderEventReviews(data) {
  const listEl = document.getElementById("eventReviewsList");
  const summaryEl = document.getElementById("reviewSummaryText");
  const pillEl = document.getElementById("reviewAvgPill");
  const bannerPill = document.getElementById("bannerRatingBadge");
  if (!listEl) return;

  const reviews = data.reviews || [];
  if (reviews.length === 0) {
    listEl.innerHTML = "";
    if (summaryEl) summaryEl.textContent = "No reviews yet — registered attendees can share feedback below.";
    if (pillEl) pillEl.style.display = "none";
    return;
  }

  if (summaryEl) summaryEl.textContent = `${reviews.length} verified attendee ${reviews.length === 1 ? "review" : "reviews"}`;
  if (pillEl) {
    pillEl.style.display = "inline-flex";
    pillEl.textContent = `★ ${Number(data.avg_rating).toFixed(1)} / 5.0`;
  }
  if (bannerPill) {
    bannerPill.style.display = "inline-flex";
    bannerPill.textContent = `★ ${Number(data.avg_rating).toFixed(1)} (${reviews.length})`;
  }

  listEl.innerHTML = reviews
    .map(
      (r) => `
      <div class="review-card">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; margin-bottom:6px;">
          <div style="display:flex; align-items:center; gap:8px;">
            <div class="avatar" style="width:28px; height:28px; font-size:11px;">${getInitials(r.name)}</div>
            <strong style="font-size:13.5px;">${escapeHtml(r.name)}</strong>
            <span class="badge badge-neutral" style="font-size:10.5px;">${r.user_type === "professional" ? "Pro" : "Student"}</span>
          </div>
          <span style="color:#f59e0b; font-size:13px; letter-spacing:1px;">${"★".repeat(r.rating)}${"☆".repeat(5 - r.rating)}</span>
        </div>
        ${r.comment ? `<p style="font-size:13.5px; color:var(--text-secondary); line-height:1.5;">${escapeHtml(r.comment)}</p>` : ""}
      </div>
    `
    )
    .join("");
}

/* ==========================================================================
   PAGE 3: REGISTRATION CHECKOUT + PROMO CODES + QR PASS (booking.html)
   ========================================================================== */
let bookingEvent = null;
let bookingWaitlistMode = false;
let appliedPromoData = null;
let lastDigitalPass = null;

async function initBookingPage() {
  const params = new URLSearchParams(window.location.search);
  const eventId = params.get("event_id") || params.get("id");
  bookingWaitlistMode = params.get("waitlist") === "1";

  const form = document.getElementById("regForm");
  if (!form) return;

  const roleCards = document.querySelectorAll(".role-card");
  const hiddenType = document.getElementById("userType");
  roleCards.forEach((card) => {
    const selectCard = () => {
      roleCards.forEach((c) => c.classList.remove("selected"));
      card.classList.add("selected");
      if (hiddenType) hiddenType.value = card.dataset.role;
    };
    card.addEventListener("click", selectCard);
    card.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        selectCard();
      }
    });
  });

  if (eventId) {
    const backLink = document.getElementById("backToEventLink");
    if (backLink) backLink.href = `events.html?id=${eventId}`;
    try {
      const res = await fetch(`${API_BASE}/events/${eventId}`);
      if (res.ok) {
        bookingEvent = await res.json();
        populateBookingSummary(bookingEvent);
      } else {
        const box = document.getElementById("formAlert");
        if (box) {
          box.className = "form-alert show error";
          box.innerHTML = `${ICONS.alertCircle} <span>This event could not be found or is no longer available. <a href="index.html" style="text-decoration:underline; font-weight:600;">Browse upcoming events</a>.</span>`;
        }
        const sumName = document.getElementById("summaryEventName");
        if (sumName) sumName.textContent = "Event unavailable";
        ["summaryEventDate", "summaryEventLocation", "summaryEventCapacity"].forEach((id) => {
          const el = document.getElementById(id);
          if (el) el.textContent = "—";
        });
        const submitBtn = document.getElementById("regSubmitBtn");
        if (submitBtn) {
          submitBtn.disabled = true;
          submitBtn.textContent = "Event Unavailable";
        }
      }
    } catch (err) {
      console.error("Failed to load booking summary:", err);
    }
  } else {
    const box = document.getElementById("formAlert");
    if (box) {
      box.className = "form-alert show error";
      box.innerHTML = `${ICONS.alertCircle} <span>No event selected. <a href="index.html" style="text-decoration:underline; font-weight:600;">Browse events</a> to choose one first.</span>`;
    }
    document.getElementById("regSubmitBtn").disabled = true;
  }

  // Promo Code Validation
  const applyPromoBtn = document.getElementById("applyPromoBtn");
  if (applyPromoBtn) {
    const promoInput = document.getElementById("promoCodeInput");
    promoInput?.addEventListener("input", () => {
      if (!appliedPromoData) return;
      appliedPromoData = null;
      document.getElementById("promoStatusMsg").textContent = "";
      document.getElementById("summaryDiscountRow").style.display = "none";
      if (bookingEvent) document.getElementById("summaryTotalFee").textContent = formatFee(bookingEvent.fee);
    });
    applyPromoBtn.addEventListener("click", async () => {
      const code = document.getElementById("promoCodeInput").value.trim().toUpperCase();
      const statusEl = document.getElementById("promoStatusMsg");
      if (!code || !eventId) return;

      applyPromoBtn.disabled = true;
      applyPromoBtn.textContent = "Checking...";
      try {
        const res = await fetch(`${API_BASE}/promo-codes/validate`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ code, event_id: Number(eventId) })
        });
        const data = await res.json();
        if (res.ok && data.valid) {
          appliedPromoData = data;
          statusEl.innerHTML = `<span class="promo-applied-pill">${ICONS.check} ${escapeHtml(data.code)} applied (${data.discount_percent}% off)</span>`;
          document.getElementById("summaryDiscountRow").style.display = "flex";
          document.getElementById("summaryDiscountVal").textContent = `-INR ${Number(data.discount_amount).toFixed(2)}`;
          document.getElementById("summaryTotalFee").textContent = formatFee(data.final_fee);
          updateUpiCheckoutBox(data.final_fee, bookingEvent?.event_name);
          showToast("Promo applied", `Saved INR ${Number(data.discount_amount).toFixed(2)} with ${data.code}.`, "success");
        } else {
          appliedPromoData = null;
          statusEl.innerHTML = `<div style="font-size:12.5px; color:var(--danger); margin-top:6px;">${escapeHtml(data.error || "Invalid promo code.")}</div>`;
          document.getElementById("summaryDiscountRow").style.display = "none";
          if (bookingEvent) {
            document.getElementById("summaryTotalFee").textContent = formatFee(bookingEvent.fee);
            updateUpiCheckoutBox(bookingEvent.fee, bookingEvent.event_name);
          }
        }
      } catch {
        showToast("Error", "Could not validate promo code.", "error");
      } finally {
        applyPromoBtn.disabled = false;
        applyPromoBtn.textContent = "Apply";
      }
    });
  }

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!eventId) return;

    const payload = {
      name: document.getElementById("name").value.trim(),
      email: document.getElementById("email").value.trim(),
      uid: document.getElementById("uid").value.trim(),
      college: document.getElementById("college").value.trim(),
      phone: document.getElementById("phone").value.trim(),
      user_type: (document.getElementById("userType").value || "").toLowerCase(),
      event_id: eventId,
      registration_source: sessionStorage.getItem(REGISTRATION_SOURCE_KEY) || "direct",
      allow_waitlist: bookingWaitlistMode,
      promo_code: appliedPromoData ? appliedPromoData.code : "",
      payment_reference: (document.getElementById("upiTxnInput")?.value || "").trim(),
      ...(typeof window.getEnterpriseRegistrationExtras === "function" ? window.getEnterpriseRegistrationExtras() : {})
    };

    const submitBtn = document.getElementById("regSubmitBtn");
    const originalText = submitBtn.innerHTML;
    submitBtn.disabled = true;
    submitBtn.innerHTML = `<span class="spinner"></span> ${bookingWaitlistMode ? "Joining waitlist..." : "Confirming seat..."}`;
    hideFormAlert();

    try {
      const res = await fetch(`${API_BASE}/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
      const result = await res.json();

      if (result.success) {
        const isWait = result.status === "waitlisted";
        showToast(
          isWait ? "Added to waitlist" : "Registration confirmed",
          isWait ? "You will be promoted automatically if a seat opens." : "Your scannable QR pass is ready.",
          "success"
        );
        renderDigitalPass(payload, result);
      } else if (result.full) {
        enableWaitlistMode();
        showFormAlert("The last confirmed seat was just taken! Submit again to join the waitlist.", "error");
        submitBtn.disabled = false;
        submitBtn.textContent = "Join Waitlist & Get Queue Pass";
      } else {
        showFormAlert(result.error || "Registration could not be completed.", "error");
        submitBtn.disabled = false;
        submitBtn.innerHTML = originalText;
      }
    } catch {
      showFormAlert("Unable to connect to the registration server.", "error");
      submitBtn.disabled = false;
      submitBtn.innerHTML = originalText;
    }
  });
}

function enableWaitlistMode() {
  bookingWaitlistMode = true;
  document.getElementById("waitlistBanner")?.classList.add("show");
  const h = document.getElementById("bookingHeading");
  if (h) h.textContent = "Join the event waitlist";
  const btn = document.getElementById("regSubmitBtn");
  if (btn) btn.textContent = "Join Waitlist & Get Queue Pass";
}

function populateBookingSummary(ev) {
  const cap = getCapacityInfo(ev);
  const feeNum = Number(ev.fee || 0);
  const coverEl = document.getElementById("summaryCover");
  if (coverEl) {
    coverEl.className = `event-cover ${getCoverClass(ev.event_id)}`;
    coverEl.querySelectorAll(".event-cover-img, .event-cover-scrim").forEach((n) => n.remove());
    const coverSrc = getEventCoverPhoto(ev);
    if (coverSrc) {
      coverEl.insertAdjacentHTML(
        "afterbegin",
        `<img src="${escapeHtml(coverSrc)}" alt="" class="event-cover-img" onerror="this.remove()"><div class="event-cover-scrim"></div>`
      );
    }
  }
  const { month, day } = getMonthDay(ev.event_date);
  document.getElementById("summaryMonth").textContent = month;
  document.getElementById("summaryDay").textContent = day;
  document.getElementById("summaryEventName").textContent = ev.event_name;
  document.getElementById("summaryEventDate").textContent = formatDateLong(ev.event_date, ev.event_time);
  document.getElementById("summaryEventLocation").textContent = ev.location;
  document.getElementById("summaryEventCapacity").textContent = cap.isLimited
    ? cap.isFull
      ? `Full (${cap.waitlisted} on waitlist)`
      : `${cap.remaining} of ${cap.max} seats left`
    : "Unlimited open access";
  document.getElementById("summaryTotalFee").textContent = formatFee(feeNum);

  const pill = document.getElementById("summaryCoverPill");
  if (pill) pill.textContent = feeNum > 0 ? formatFee(feeNum) : "Free Entry";

  const promoGroup = document.getElementById("promoCodeGroup");
  if (promoGroup) promoGroup.style.display = feeNum > 0 ? "flex" : "none";
  updateUpiCheckoutBox(feeNum, ev.event_name);
  document.getElementById("copyUpiIdBtn")?.addEventListener("click", () => window.copyUpiAddress(UPI_PAYMENT_ID));

  if (!isUpcomingEvent(ev.event_date)) {
    if (pill) pill.textContent = "Event Ended";
    const box = document.getElementById("formAlert");
    if (box) {
      box.className = "form-alert show error";
      box.innerHTML = `${ICONS.alertCircle} <span>Registration has closed because this event has already ended. <a href="index.html" style="text-decoration:underline; font-weight:600;">Browse upcoming events</a>.</span>`;
    }
    const submitBtn = document.getElementById("regSubmitBtn");
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = "Event Ended";
    }
  } else if (cap.isFull) {
    if (pill) pill.textContent = "Waitlist Open";
    enableWaitlistMode();
  }
}

function updateUpiCheckoutBox(amount, eventName) {
  const box = document.getElementById("upiCheckoutBox");
  if (!box) return;
  const num = Number(amount || 0);
  if (num <= 0 || bookingWaitlistMode) {
    box.style.display = "none";
    return;
  }
  box.style.display = "block";
  const amtEl = document.getElementById("upiCheckoutAmount");
  if (amtEl) amtEl.textContent = formatFee(num);
  const idEl = document.getElementById("upiIdDisplay");
  if (idEl) idEl.textContent = UPI_PAYMENT_ID;
  const qrEl = document.getElementById("upiCheckoutQr");
  if (qrEl && window.EventNexusQR) {
    qrEl.innerHTML = window.EventNexusQR.renderQRSvg(buildUpiPayUri(num, eventName, UPI_PAYMENT_ID), 108);
  }
}

function showFormAlert(msg, type = "error") {
  const box = document.getElementById("formAlert");
  if (!box) return;
  box.className = `form-alert show ${type}`;
  box.innerHTML = `${type === "error" ? ICONS.alertCircle : ICONS.checkCircle} <span>${escapeHtml(msg)}</span>`;
}

function hideFormAlert() {
  const box = document.getElementById("formAlert");
  if (box) box.className = "form-alert";
}

function renderDigitalPass(payload, result) {
  if (payload?.email) {
    try { localStorage.setItem("eventnexus_my_email", String(payload.email).trim().toLowerCase()); } catch {}
  }
  lastDigitalPass = {
    payload: { ...payload },
    result: { ...result },
    event: bookingEvent ? { ...bookingEvent } : null
  };
  const formCard = document.getElementById("bookingFormCard");
  const passCard = document.getElementById("digitalPassCard");
  const passCode = String(result.pass_code || "");
  const isWaitlist = result.status === "waitlisted";

  const notice = document.getElementById("passSuccessNotice");
  if (notice) {
    notice.innerHTML = `${ICONS.checkCircle} <span>${
      isWaitlist
        ? "Added to the event waitlist! You will be promoted automatically if a confirmed seat opens."
        : "Registration confirmed successfully! Present this QR code at event check-in."
    }</span>`;
  }
  document.getElementById("passHeader").className = `pass-header ${isWaitlist ? "waitlist" : ""}`;
  document.getElementById("passStatusBanner").textContent = isWaitlist ? "Waitlist Queue Pass" : "Confirmed Attendee Pass";
  document.getElementById("passCode").textContent = passCode;
  document.getElementById("passEventName").textContent = bookingEvent ? bookingEvent.event_name : `Event #${payload.event_id}`;
  document.getElementById("passEventDate").textContent = bookingEvent ? formatDateLong(bookingEvent.event_date, bookingEvent.event_time) : "Confirmed";
  document.getElementById("passEventLocation").textContent = bookingEvent ? bookingEvent.location : "-";
  document.getElementById("passAttendeeName").textContent = payload.name;
  document.getElementById("passAttendeeEmail").textContent = payload.email;
  document.getElementById("passAttendeeUid").textContent = payload.uid;
  document.getElementById("passAttendeeOrg").textContent = payload.college;
  document.getElementById("passAttendeeRole").textContent = payload.user_type === "professional" ? "Professional" : "Student";

  const feeVal = Number(result.fee_amount || 0);
  const payStatus = result.payment_status || (feeVal > 0 ? "pending" : "not_required");
  document.getElementById("passFeeInfo").textContent = feeVal > 0
    ? payStatus === "paid"
      ? `${formatFee(feeVal)} • Verified & Paid${result.payment_reference ? ` (${result.payment_reference})` : ""}`
      : payStatus === "pending_verification"
      ? `${formatFee(feeVal)} • Awaiting Organizer Approval (${result.payment_reference || "UTR Submitted"})`
      : payStatus === "rejected"
      ? `${formatFee(feeVal)} • Payment Rejected — Resubmit UTR`
      : `${formatFee(feeVal)}${result.promo_code ? ` (${result.promo_code})` : ""} • Unverified (Pay via UPI)`
    : "Free Pass";

  const upiRemBox = document.getElementById("passUpiReminderBox");
  if (upiRemBox) {
    if (!isWaitlist && feeVal > 0) {
      upiRemBox.innerHTML = renderUpiReminderBanner({
        passCode,
        feeAmount: feeVal,
        paymentStatus: payStatus,
        paymentRef: result.payment_reference || "",
        eventName: bookingEvent ? bookingEvent.event_name : `Event #${payload.event_id}`,
        upiId: result.upi_id || UPI_PAYMENT_ID,
        inputId: "passUpiTxnInput",
        msgId: "passUpiTxnMsg"
      });
      upiRemBox.style.display = "block";
    } else {
      upiRemBox.innerHTML = "";
      upiRemBox.style.display = "none";
    }
  }

  const qrBox = document.getElementById("passQrContainer");
  if (qrBox && window.EventNexusQR) qrBox.innerHTML = window.EventNexusQR.renderQRSvg(passCode, 118);
  document.getElementById("passQrLabel").textContent = isWaitlist ? "WAITLIST PASS" : "SCAN AT CHECK-IN";
  document.getElementById("passCalendarBtn").onclick = () => downloadCalendarInvite(bookingEvent);
  const certBtn = document.getElementById("passCertBtn");
  const idCardBtn = document.getElementById("passIdCardBtn");
  const certReady = Number(bookingEvent?.certificate_released) === 1;
  if (certBtn) {
    certBtn.style.display = !isWaitlist && certReady ? "inline-flex" : "none";
    certBtn.onclick = () => downloadCertificate(passCode);
  }
  if (idCardBtn) {
    idCardBtn.style.display = isWaitlist ? "none" : "inline-flex";
    idCardBtn.onclick = () => downloadParticipantIdCard(passCode);
  }
  const certStatus = document.getElementById("passCertificateStatus");
  if (certStatus) {
    certStatus.textContent = !isWaitlist && !certReady
      ? "Your certificate will appear here after the organizer releases it."
      : "";
  }

  formCard.style.display = "none";
  passCard.style.display = "block";
  document.body.classList.add("print-pass-ready");
  if (typeof window.enhanceDigitalPassEnterprise === "function") {
    window.enhanceDigitalPassEnterprise(result);
  }
}

window.captureDigitalPassState = () => lastDigitalPass ? JSON.parse(JSON.stringify(lastDigitalPass)) : null;
window.restoreDigitalPassState = (state) => {
  if (!state?.payload || !state?.result || !state?.event) return false;
  bookingEvent = state.event;
  renderDigitalPass(state.payload, state.result);
  return true;
};

/* ==========================================================================
   PAGE 4: ADMIN SAAS CONSOLE (admin.html)
   ========================================================================== */
const adminState = {
  events: [],
  registrations: [],
  promos: [],
  announcements: [],
  auditLogs: [],
  activeView: "overview",
  eventSearch: "",
  eventTypeFilter: "all",
  eventsPage: 1,
  eventsPageSize: 8,
  attendeeSearch: "",
  attendeeEventFilter: "all",
  attendeeRoleFilter: "all",
  attendeeStatusFilter: "all",
  attendeesPage: 1,
  attendeesPageSize: 10,
  editingEventId: null,
  deletingEventId: null,
  cancelingRegId: null,
  payingRegId: null,
  openRosterEventId: null
};

async function initAdminPage() {
  initAdminAuth();
  bindAdminNavigation();
  bindAdminModals();
  bindAdminFilters();
  bindCertificateManager();
  initQuickCheckIn();
  initQrScanner();
  initPaymentTracking();
  initPromoForm();
  initAnnouncementForm();
  initProgramBuilder();
  initBulkCsvImport();
  initCommandPalette();

  try {
    const res = await adminFetch("/admin/me");
    const data = await res.json();
    if (data.authenticated) {
      if (data.role === "participant") {
        const errBox = document.getElementById("authError");
        if (errBox) {
          const who = data.email ? `${data.name || "Participant"} (${data.email})` : (data.name || "a Participant");
          errBox.className = "form-alert show info";
          errBox.innerHTML = `<span>You are currently signed in as Participant <strong>${escapeHtml(who)}</strong>. Sign in with an Organizer account below, or <a href="my-events.html" style="text-decoration:underline; font-weight:600;">open My Events</a>.</span>`;
        }
      } else {
        if (typeof window.applyStaffRoleUi === "function") window.applyStaffRoleUi(data.role, data.name, data.email);
        unlockAdminConsole();
      }
    }
  } catch {
    // Wait for sign-in
  }
}

function initAdminAuth() {
  const gate = document.getElementById("authGate");
  const form = document.getElementById("adminAuthForm");
  const passInput = document.getElementById("adminPassInput");
  const toggleBtn = document.getElementById("togglePassBtn");
  const errBox = document.getElementById("authError");
  const submitBtn = document.getElementById("adminAuthSubmitBtn");

  if (toggleBtn && passInput) {
    toggleBtn.addEventListener("click", () => {
      passInput.type = passInput.type === "password" ? "text" : "password";
    });
  }

  if (form) {
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (errBox) errBox.className = "form-alert";
      const orig = submitBtn.textContent;
      submitBtn.disabled = true;
      submitBtn.innerHTML = `<span class="spinner"></span> Signing you in...`;

      try {
        const emailVal = document.getElementById("adminEmailInput")?.value.trim() || "";
        const rememberMe = Boolean(document.getElementById("adminRememberMe")?.checked);
        const res = await fetch(`${API_BASE}/admin/login`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({ email: emailVal, password: passInput.value, remember_me: rememberMe, account_type: "organizer" })
        });
        const result = await res.json();

        if (res.ok && result.success) {
          if (typeof window.clearAuthToken === "function") window.clearAuthToken();
          passInput.value = "";
          if (typeof window.applyStaffRoleUi === "function") window.applyStaffRoleUi(result.role, result.name, result.email);
          unlockAdminConsole();
          showToast("Welcome back", "Signed in to EventNexus Console.", "success");
        } else {
          errBox.className = "form-alert show error";
          errBox.innerHTML = `${ICONS.alertCircle} <span>${escapeHtml(result.error || "Invalid password.")}</span>`;
          const card = gate.querySelector(".auth-card");
          card.classList.remove("shake");
          void card.offsetWidth;
          card.classList.add("shake");
          passInput.focus();
        }
      } catch {
        errBox.className = "form-alert show error";
        errBox.innerHTML = `${ICONS.alertCircle} <span>We couldn't sign you in just now. Check your connection and try again.</span>`;
      } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = orig;
      }
    });
  }

  document.getElementById("adminSignOutBtn")?.addEventListener("click", async () => {
    try {
      await adminFetch("/admin/logout", { method: "POST" });
    } catch {}
    sessionStorage.removeItem(SESSION_TOKEN_KEY);
    localStorage.removeItem(SESSION_TOKEN_KEY);
    if (typeof window.navigate3D === "function") window.navigate3D("index.html", "back");
    else window.location.href = "index.html";
  });
}

function unlockAdminConsole() {
  document.getElementById("authGate")?.classList.add("hidden");
  refreshAdminData();
}

const ADMIN_VIEW_META = {
  overview: { title: "Overview", subtitle: "Real-time event performance, revenue analytics, and check-in velocity" },
  events: { title: "Events", subtitle: "Create, clone, schedule, edit, and monitor capacity across all events" },
  attendees: { title: "Attendees & Check-In", subtitle: "Live camera QR scanner, pass-code check-in, CSV import, payments, and CRM" },
  program: { title: "Program & Speakers", subtitle: "Build event schedules, tracks, and featured speaker lineups" },
  promos: { title: "Promo Codes", subtitle: "Manage percentage discounts, usage caps, and redemption tracking" },
  announcements: { title: "Announcements", subtitle: "Publish live event updates and broadcast emails to confirmed attendees" },
  reports: { title: "Reports & Exports", subtitle: "Generate branded executive PDFs, per-event PDFs, and CSV datasets" },
  audit: { title: "Activity Log", subtitle: "Enterprise audit trail of console sign-ins, edits, check-ins, and payments" },
  enterprise: { title: "Enterprise & RBAC", subtitle: "Manage staff roles, multi-club portals, Discord/Slack webhooks, and automated reminders" },
  workspace: { title: "Workspace settings", subtitle: "Manage your public portal identity and share your community events" }
};

window.switchAdminView = function (target) {
  adminState.activeView = target;
  document.querySelectorAll("[data-admin-view]").forEach((b) => b.classList.toggle("active", b.dataset.adminView === target));
  document.querySelectorAll(".admin-view").forEach((v) => v.classList.toggle("active", v.id === `view-${target}`));
  const meta = ADMIN_VIEW_META[target];
  if (meta) {
    document.getElementById("topbarTitle").textContent = meta.title;
    document.getElementById("topbarSubtitle").textContent = meta.subtitle;
  }
  closeMobileSidebar();
};

function bindAdminNavigation() {
  document.querySelectorAll("[data-admin-view]").forEach((btn) => {
    btn.addEventListener("click", () => switchAdminView(btn.dataset.adminView));
  });
  document.getElementById("mobileMenuBtn")?.addEventListener("click", () => {
    document.getElementById("adminSidebar").classList.add("open");
    document.getElementById("sidebarBackdrop").classList.add("open");
  });
  document.getElementById("sidebarBackdrop")?.addEventListener("click", closeMobileSidebar);
}

function closeMobileSidebar() {
  document.getElementById("adminSidebar")?.classList.remove("open");
  document.getElementById("sidebarBackdrop")?.classList.remove("open");
}

function bindAdminFilters() {
  document.getElementById("adminEventSearch")?.addEventListener("input", (e) => {
    adminState.eventSearch = e.target.value.trim().toLowerCase();
    adminState.eventsPage = 1;
    renderAdminEventsTable();
  });
  document.querySelectorAll("[data-ev-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("[data-ev-filter]").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      adminState.eventTypeFilter = btn.dataset.evFilter;
      adminState.eventsPage = 1;
      renderAdminEventsTable();
    });
  });
  document.getElementById("attendeeSearch")?.addEventListener("input", (e) => {
    adminState.attendeeSearch = e.target.value.trim().toLowerCase();
    adminState.attendeesPage = 1;
    renderAttendeesTable();
  });
  document.getElementById("attendeeEventFilter")?.addEventListener("change", (e) => {
    adminState.attendeeEventFilter = e.target.value;
    adminState.attendeesPage = 1;
    renderAttendeesTable();
  });
  document.getElementById("attendeeRoleFilter")?.addEventListener("change", (e) => {
    adminState.attendeeRoleFilter = e.target.value;
    adminState.attendeesPage = 1;
    renderAttendeesTable();
  });
  document.getElementById("attendeeStatusFilter")?.addEventListener("change", (e) => {
    adminState.attendeeStatusFilter = e.target.value;
    adminState.attendeesPage = 1;
    renderAttendeesTable();
  });
}

/* ==========================================================================
   EXPRESS PASS-CODE CHECK-IN + LIVE CAMERA QR SCANNER
   ========================================================================== */
async function performCodeCheckIn(code) {
  const cleanCode = code.trim().toUpperCase();
  if (!navigator.onLine && typeof window.queueOfflineCheckIn === "function") {
    window.queueOfflineCheckIn(cleanCode);
    playBeep(true);
    setInlineMessage("checkInStatusMsg", `Offline: queued ${cleanCode} for automatic sync when connection returns.`, "success", 6000);
    return { ok: true, offline: true };
  }
  let res;
  try {
    res = await adminFetch("/registrations/check-in-by-code", {
      method: "POST",
      body: JSON.stringify({ pass_code: cleanCode })
    });
  } catch {
    if (typeof window.queueOfflineCheckIn === "function") {
      window.queueOfflineCheckIn(cleanCode);
      setInlineMessage("checkInStatusMsg", `Connection lost — queued ${cleanCode} offline for auto-sync.`, "success", 6000);
      return { ok: true, offline: true };
    }
    throw new Error("Offline");
  }
  const result = await res.json();
  if (res.ok && result.success) {
    playBeep(true);
    if (result.already_checked_in) {
      setInlineMessage("checkInStatusMsg", `Already checked in: ${result.attendee.name} (${result.attendee.event_name}).`, "success", 6000);
      showToast("Already checked in", `${result.attendee.name} (${result.attendee.event_name}) was already scanned.`, "info");
    } else {
      setInlineMessage("checkInStatusMsg", `Checked in: ${result.attendee.name} — ${result.attendee.event_name}.`, "success", 6000);
      showToast("Verified & Checked In", `${result.attendee.name} — ${result.attendee.event_name}`, "success");
      await refreshAdminData();
    }
    return { ok: true, result };
  }
  playBeep(false);
  setInlineMessage("checkInStatusMsg", result.error || "Invalid pass code.", "error");
  showToast("Check-in blocked", result.error || "Invalid pass code.", "error");
  return { ok: false, error: result.error };
}

function initQuickCheckIn() {
  const form = document.getElementById("quickCheckInForm");
  const input = document.getElementById("quickCheckInInput");
  const btn = document.getElementById("quickCheckInBtn");
  if (!form || !input) return;

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const code = input.value.trim().toUpperCase();
    if (!code) return;
    const orig = btn.textContent;
    btn.disabled = true;
    btn.innerHTML = `<span class="spinner"></span>`;
    try {
      const outcome = await performCodeCheckIn(code);
      if (outcome.ok) input.value = "";
    } finally {
      btn.disabled = false;
      btn.textContent = orig;
      input.focus();
    }
  });
}

let qrStream = null;
let qrScanTimer = null;
let qrLastScanned = "";
let qrLastScannedAt = 0;

function stopQrScanner() {
  if (qrScanTimer) {
    clearInterval(qrScanTimer);
    qrScanTimer = null;
  }
  if (qrStream) {
    qrStream.getTracks().forEach((t) => t.stop());
    qrStream = null;
  }
  const vid = document.getElementById("qrVideo");
  if (vid) vid.srcObject = null;
}

async function startQrScanner() {
  openModal("qrScannerModal");
  const statusEl = document.getElementById("qrScannerStatus");
  const video = document.getElementById("qrVideo");

  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    statusEl.textContent = "Camera access requires HTTPS or localhost. Use manual pass-code check-in instead.";
    return;
  }

  try {
    statusEl.textContent = "Starting camera...";
    qrStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
    video.srcObject = qrStream;
    await video.play();

    if (!("BarcodeDetector" in window)) {
      statusEl.textContent = "Camera active, but this browser doesn't support native BarcodeDetector QR decoding. Use Chrome/Edge or enter pass code manually.";
      return;
    }

    const detector = new window.BarcodeDetector({ formats: ["qr_code"] });
    statusEl.textContent = "Camera live — point at an EventNexus QR pass...";

    qrScanTimer = setInterval(async () => {
      if (!video || video.readyState < 2) return;
      try {
        const codes = await detector.detect(video);
        if (codes.length > 0) {
          const val = String(codes[0].rawValue || "").trim().toUpperCase();
          const now = Date.now();
          if (val && (val !== qrLastScanned || now - qrLastScannedAt > 3500)) {
            qrLastScanned = val;
            qrLastScannedAt = now;
            statusEl.textContent = `Scanned ${val} — verifying...`;
            const res = await performCodeCheckIn(val);
            statusEl.textContent = res.ok
              ? `Verified ${val}! Ready for next pass...`
              : `Rejected ${val}: ${res.error || "Invalid"}`;
          }
        }
      } catch {
        // Ignore transient frame decode error
      }
    }, 350);
  } catch (err) {
    console.error("Camera error:", err);
    statusEl.textContent = "Camera permission denied or no camera available.";
  }
}

function initQrScanner() {
  document.getElementById("openQrScannerBtn")?.addEventListener("click", startQrScanner);
  document.getElementById("closeQrScannerBtn")?.addEventListener("click", () => {
    stopQrScanner();
    closeModal("qrScannerModal");
  });
  document.getElementById("stopQrScannerBtn")?.addEventListener("click", () => {
    stopQrScanner();
    closeModal("qrScannerModal");
  });
}

/* ==========================================================================
   OFFLINE PAYMENTS, PROMO CODES & ANNOUNCEMENTS FORMS
   ========================================================================== */
function initPaymentTracking() {
  const form = document.getElementById("paymentForm");
  const button = document.getElementById("recordPaymentBtn");
  if (!form || !button) return;

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!adminState.payingRegId) return;
    const orig = button.textContent;
    button.disabled = true;
    button.innerHTML = `<span class="spinner"></span> Saving...`;

    try {
      const res = await adminFetch(`/registrations/${adminState.payingRegId}/payment`, {
        method: "PUT",
        body: JSON.stringify({
          payment_status: "paid",
          payment_method: document.getElementById("paymentMethod").value,
          payment_reference: document.getElementById("paymentReference").value.trim()
        })
      });
      const result = await res.json();
      if (res.ok && result.success) {
        clearInlineMessage("paymentFormMsg");
        closeModal("paymentModal");
        form.reset();
        setInlineMessage("adminGlobalBanner", "Offline payment recorded successfully.", "success", 5000);
        showToast("Payment recorded", "Registration marked as paid.", "success");
        await refreshAdminData();
      } else {
        setInlineMessage("paymentFormMsg", result.error || "Could not record payment.", "error");
        showToast("Payment not saved", result.error || "Could not record payment.", "error");
      }
    } catch {
      setInlineMessage("paymentFormMsg", "Server error while recording payment.", "error");
      showToast("Server error", "Could not record offline payment.", "error");
    } finally {
      button.disabled = false;
      button.textContent = orig;
      adminState.payingRegId = null;
    }
  });
}

window.openPaymentModal = function (regId) {
  const reg = adminState.registrations.find((r) => Number(r.reg_id) === Number(regId));
  if (!reg) return;
  adminState.payingRegId = reg.reg_id;
  document.getElementById("paymentAmountLabel").textContent = `Approving ${formatFee(reg.fee_amount)} for ${reg.name} (${reg.event_name}).`;
  const methodEl = document.getElementById("paymentMethodInput");
  if (methodEl) methodEl.value = reg.payment_method || "upi";
  const refEl = document.getElementById("paymentRefInput");
  if (refEl) refEl.value = reg.payment_reference || "";
  openModal("paymentModal");
};

window.approveAttendeePayment = async function (regId) {
  const reg = adminState.registrations.find((r) => Number(r.reg_id) === Number(regId));
  if (!reg) return;
  if (!window.confirm(`Approve UPI payment of ${formatFee(reg.fee_amount)} for ${reg.name}${reg.payment_reference ? ` (UTR: ${reg.payment_reference})` : ""}?`)) return;
  try {
    const res = await adminFetch(`/registrations/${regId}/payment`, {
      method: "PUT",
      body: JSON.stringify({
        payment_status: "paid",
        payment_method: reg.payment_method || "upi",
        payment_reference: reg.payment_reference || ""
      })
    });
    const data = await res.json();
    if (!res.ok || !data.success) throw new Error(data.error || "Could not approve payment.");
    showToast("Payment approved", `${reg.name}'s payment is now verified.`, "success");
    await refreshAdminData();
  } catch (err) {
    showToast("Approval failed", err.message || "Could not approve payment.", "error");
  }
};

window.rejectAttendeePayment = async function (regId) {
  const reg = adminState.registrations.find((r) => Number(r.reg_id) === Number(regId));
  if (!reg) return;
  if (!window.confirm(`Reject submitted Transaction ID (${reg.payment_reference || "none"}) for ${reg.name}? They will see a reminder to resubmit.`)) return;
  try {
    const res = await adminFetch(`/registrations/${regId}/payment`, {
      method: "PUT",
      body: JSON.stringify({
        payment_status: "rejected",
        payment_method: reg.payment_method || "upi",
        payment_reference: reg.payment_reference || ""
      })
    });
    const data = await res.json();
    if (!res.ok || !data.success) throw new Error(data.error || "Could not reject payment.");
    showToast("Payment rejected", `${reg.name} will be reminded to submit a valid Transaction ID.`, "info");
    await refreshAdminData();
  } catch (err) {
    showToast("Update failed", err.message || "Could not reject payment.", "error");
  }
};

function initPromoForm() {
  const form = document.getElementById("promoForm");
  if (!form) return;
  const promoExpiresInput = document.getElementById("promoExpires");
  if (promoExpiresInput) {
    promoExpiresInput.min = getTodayInputDate();
    promoExpiresInput.max = getMaxInputDate(5);
  }
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const expVal = promoExpiresInput?.value || "";
    if (expVal && expVal < getTodayInputDate()) {
      setInlineMessage("promoFormMsg", "Promo expiry date cannot be in the past.", "error");
      return;
    }
    if (expVal && expVal > getMaxInputDate(5)) {
      setInlineMessage("promoFormMsg", "Promo expiry date cannot be more than 5 years ahead.", "error");
      return;
    }
    const btn = document.getElementById("promoSubmitBtn");
    const orig = btn.textContent;
    btn.disabled = true;
    btn.textContent = "Creating...";
    try {
      const res = await adminFetch("/promo-codes", {
        method: "POST",
        body: JSON.stringify({
          code: document.getElementById("promoCode").value.trim().toUpperCase(),
          discount_percent: Number(document.getElementById("promoDiscount").value),
          max_uses: document.getElementById("promoMaxUses").value ? Number(document.getElementById("promoMaxUses").value) : null,
          event_id: document.getElementById("promoEventId").value ? Number(document.getElementById("promoEventId").value) : null,
          expires_at: document.getElementById("promoExpires").value || null
        })
      });
      const result = await res.json();
      if (res.ok && result.success) {
        form.reset();
        document.getElementById("promoDiscount").value = "25";
        setInlineMessage("promoFormMsg", "Promo code created and activated.", "success", 5000);
        showToast("Promo created", "Discount code is now live.", "success");
        await refreshAdminData();
      } else {
        setInlineMessage("promoFormMsg", result.error || "Could not create promo code.", "error");
        showToast("Promo error", result.error || "Could not create promo code.", "error");
      }
    } catch {
      setInlineMessage("promoFormMsg", "Server error while creating promo code.", "error");
      showToast("Server error", "Could not create promo code.", "error");
    } finally {
      btn.disabled = false;
      btn.textContent = orig;
    }
  });
}

function initAnnouncementForm() {
  const form = document.getElementById("announcementForm");
  if (!form) return;
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = document.getElementById("annSubmitBtn");
    const orig = btn.textContent;
    btn.disabled = true;
    btn.textContent = "Publishing...";
    try {
      const titleVal = document.getElementById("annTitle").value.trim();
      const messageVal = document.getElementById("annMessage").value.trim();
      if (titleVal.length < 2) {
        setInlineMessage("annFormMsg", "Headline must be at least 2 characters.", "error");
        return;
      }
      if (messageVal.length < 4) {
        setInlineMessage("annFormMsg", "Message must be at least 4 characters.", "error");
        return;
      }
      const res = await adminFetch("/announcements", {
        method: "POST",
        body: JSON.stringify({
          event_id: Number(document.getElementById("annEventId").value),
          title: titleVal,
          message: messageVal,
          send_email: document.getElementById("annSendEmail").checked
        })
      });
      const result = await res.json();
      if (res.ok && result.success) {
        form.reset();
        document.getElementById("annSendEmail").checked = true;
        const msg = result.emailed
          ? `Announcement published and emailed to ${result.emailed} attendees.`
          : "Announcement published live on the event page.";
        setInlineMessage("annFormMsg", msg, "success", 6000);
        showToast("Announcement published", msg, "success");
        await refreshAdminData();
      } else {
        if (res.status === 404) await refreshAdminData();
        setInlineMessage("annFormMsg", result.error || "Could not publish update.", "error");
        showToast("Publish failed", result.error || "Could not publish update.", "error");
      }
    } catch {
      setInlineMessage("annFormMsg", "We couldn't connect right now. Please try again in a moment.", "error");
      showToast("Connection issue", "Could not publish update right now.", "error");
    } finally {
      btn.disabled = false;
      btn.textContent = orig;
    }
  });
}

/* ==========================================================================
   EVENT CRUD MODALS + CLONE + BULK CHECK-IN
   ========================================================================== */
function bindAdminModals() {
  const typeSelect = document.getElementById("eventType");
  const slotsWrap = document.getElementById("maxSlotsGroup");
  const slotsInput = document.getElementById("maxSlots");

  function syncSlotsVisibility() {
    if (!typeSelect || !slotsWrap) return;
    const isLimited = typeSelect.value === "limited";
    slotsWrap.style.display = isLimited ? "flex" : "none";
    if (slotsInput) slotsInput.required = isLimited;
  }

  if (typeSelect) {
    typeSelect.addEventListener("change", syncSlotsVisibility);
    syncSlotsVisibility();
  }

  window.openCreateEventModal = function () {
    adminState.editingEventId = null;
    adminState.editingOriginalDate = "";
    document.getElementById("eventModalTitle").textContent = "Create New Event";
    document.getElementById("eventSubmitBtn").textContent = "Create Event";
    document.getElementById("eventForm").reset();
    clearInlineMessage("eventFormMsg");
    const dateInput = document.getElementById("eventDate");
    if (dateInput) {
      dateInput.min = getTodayInputDate();
      dateInput.max = getMaxInputDate(5);
    }
    document.getElementById("eventTime").value = "10:00";
    document.getElementById("eventCategory").value = "General";
    document.getElementById("eventFee").value = "0";
    const clubSel = document.getElementById("eventClubId");
    if (clubSel) clubSel.value = "";
    const teamChk = document.getElementById("eventTeamEnabled");
    if (teamChk) teamChk.checked = false;
    const teamSz = document.getElementById("eventMaxTeamSize");
    if (teamSz) teamSz.value = "4";
    syncSlotsVisibility();
    openModal("eventModal");
  };

  document.querySelectorAll("[data-open-create-event]").forEach((btn) => {
    btn.addEventListener("click", window.openCreateEventModal);
  });

  document.getElementById("eventForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const chosenDate = document.getElementById("eventDate").value;
    const todayStr = getTodayInputDate();
    const maxDateStr = getMaxInputDate(5);
    const unchangedValidPast = Boolean(
      adminState.editingEventId !== null &&
      adminState.editingOriginalDate &&
      chosenDate === adminState.editingOriginalDate &&
      Number(chosenDate.slice(0, 4)) >= 2020
    );
    if (!chosenDate || !/^\d{4}-\d{2}-\d{2}$/.test(chosenDate)) {
      setInlineMessage("eventFormMsg", "Please choose a valid event date.", "error");
      return;
    }
    if (!unchangedValidPast && chosenDate < todayStr) {
      setInlineMessage("eventFormMsg", `Event date cannot be in the past. Pick ${todayStr} or later.`, "error");
      return;
    }
    if (chosenDate > maxDateStr) {
      setInlineMessage("eventFormMsg", `Event date cannot be more than 5 years ahead (max ${maxDateStr}).`, "error");
      return;
    }
    const payload = {
      event_name: document.getElementById("eventName").value.trim(),
      location: document.getElementById("location").value.trim(),
      event_date: document.getElementById("eventDate").value,
      event_time: document.getElementById("eventTime").value || "10:00",
      category: document.getElementById("eventCategory").value || "General",
      cover_url: document.getElementById("coverUrl").value.trim() || null,
      fee: Number(document.getElementById("eventFee").value || 0),
      club_id: document.getElementById("eventClubId")?.value ? Number(document.getElementById("eventClubId").value) : null,
      team_enabled: Boolean(document.getElementById("eventTeamEnabled")?.checked),
      max_team_size: Number(document.getElementById("eventMaxTeamSize")?.value || 4),
      description: document.getElementById("description").value.trim(),
      event_type: document.getElementById("eventType").value,
      max_slots: document.getElementById("eventType").value === "limited" ? Number(document.getElementById("maxSlots").value) || null : null
    };

    const btn = document.getElementById("eventSubmitBtn");
    const orig = btn.textContent;
    btn.disabled = true;
    btn.innerHTML = `<span class="spinner"></span> Saving...`;

    try {
      const isEdit = adminState.editingEventId !== null;
      const res = await adminFetch(isEdit ? `/update-event/${adminState.editingEventId}` : "/add-event", {
        method: isEdit ? "PUT" : "POST",
        body: JSON.stringify(payload)
      });
      const result = await res.json();
      if (res.ok && result.success) {
        clearInlineMessage("eventFormMsg");
        closeModal("eventModal");
        setInlineMessage("adminGlobalBanner", `${isEdit ? "Updated" : "Created"} event "${payload.event_name}" successfully.`, "success", 5000);
        showToast(isEdit ? "Event updated" : "Event created", `"${payload.event_name}" saved.`, "success");
        await refreshAdminData();
      } else {
        setInlineMessage("eventFormMsg", result.error || "Could not save event.", "error");
        showToast("Save failed", result.error || "Could not save event.", "error");
      }
    } catch {
      setInlineMessage("eventFormMsg", "We couldn't connect right now. Please try again in a moment.", "error");
      showToast("Connection issue", "Please check your connection and try again.", "error");
    } finally {
      btn.disabled = false;
      btn.textContent = orig;
    }
  });

  document.getElementById("confirmDeleteBtn")?.addEventListener("click", async () => {
    if (!adminState.deletingEventId) return;
    const btn = document.getElementById("confirmDeleteBtn");
    const orig = btn.textContent;
    btn.disabled = true;
    btn.innerHTML = `<span class="spinner"></span> Deleting...`;
    try {
      const res = await adminFetch(`/delete-event/${adminState.deletingEventId}`, { method: "DELETE" });
      const result = await res.json();
      if (res.ok && result.success) {
        clearInlineMessage("deleteEventMsg");
        closeModal("deleteModal");
        setInlineMessage("adminGlobalBanner", "Event and associated registrations deleted.", "success", 5000);
        showToast("Event deleted", "Event and registrations removed.", "success");
        await refreshAdminData();
      } else {
        setInlineMessage("deleteEventMsg", result.error || "Could not delete event.", "error");
        showToast("Delete failed", result.error || "Could not delete.", "error");
      }
    } finally {
      btn.disabled = false;
      btn.textContent = orig;
      adminState.deletingEventId = null;
    }
  });

  document.getElementById("confirmCancelRegBtn")?.addEventListener("click", async () => {
    if (!adminState.cancelingRegId) return;
    const btn = document.getElementById("confirmCancelRegBtn");
    const orig = btn.textContent;
    btn.disabled = true;
    btn.innerHTML = `<span class="spinner"></span> Removing...`;
    try {
      const res = await adminFetch(`/registrations/${adminState.cancelingRegId}`, { method: "DELETE" });
      const result = await res.json();
      if (res.ok && result.success) {
        clearInlineMessage("cancelRegMsg");
        closeModal("cancelRegModal");
        if (result.promoted) {
          setInlineMessage("adminGlobalBanner", `Registration canceled. Promoted ${result.promoted.name} from waitlist to Confirmed.`, "success", 6000);
          showToast("Waitlist promoted", `Promoted ${result.promoted.name} to Confirmed.`, "success");
        } else {
          setInlineMessage("adminGlobalBanner", "Attendee registration canceled successfully.", "success", 5000);
          showToast("Registration canceled", "Attendee removed from roster.", "success");
        }
        await refreshAdminData();
        if (adminState.openRosterEventId) renderRosterModalBody(adminState.openRosterEventId);
      } else {
        setInlineMessage("cancelRegMsg", result.error || "Could not remove attendee.", "error");
        showToast("Cancel failed", result.error || "Could not remove attendee.", "error");
      }
    } finally {
      btn.disabled = false;
      btn.textContent = orig;
      adminState.cancelingRegId = null;
    }
  });
}

/* ==========================================================================
   DATA LOADING, SKELETON LOADERS & ANALYTICS RENDERING
   ========================================================================== */
function renderAdminSkeletons() {
  ["kpiTotalEvents", "kpiTotalRegs", "kpiRevenueCollected", "kpiCheckInRate"].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.innerHTML = `<span class="sk sk-kpi-val"></span>`;
  });
  const trendEl = document.getElementById("overviewTrendChart");
  if (trendEl) {
    trendEl.innerHTML = `<div class="sk-chart-bars">${[38, 62, 48, 80, 56, 92, 70, 44, 76, 84, 60, 96, 68, 86]
      .map((h) => `<span class="sk" style="height:${h}%;"></span>`)
      .join("")}</div>`;
  }
  const makeRows = (cols) =>
    Array.from({ length: 4 }, () =>
      `<tr>${Array.from({ length: cols }, (_, i) => `<td><span class="sk sk-table-cell" style="width:${i === 0 ? 78 : 56}%;"></span></td>`).join("")}</tr>`
    ).join("");
  const evBody = document.getElementById("adminEventsBody");
  if (evBody && adminState.events.length === 0) evBody.innerHTML = makeRows(6);
  const attBody = document.getElementById("adminAttendeesBody");
  if (attBody && adminState.registrations.length === 0) attBody.innerHTML = makeRows(7);
  const promoBody = document.getElementById("adminPromosBody");
  if (promoBody && adminState.promos.length === 0) promoBody.innerHTML = makeRows(6);
  const auditBody = document.getElementById("adminAuditBody");
  if (auditBody && adminState.auditLogs.length === 0) auditBody.innerHTML = makeRows(4);
}

let adminDeepLinkHandled = false;

function handleAdminDeepLinks() {
  if (adminDeepLinkHandled) return;
  adminDeepLinkHandled = true;
  const params = new URLSearchParams(window.location.search);
  const manageId = params.get("manage");
  const action = params.get("action");
  const hashView = window.location.hash.replace(/^#/, "");

  if (hashView && ADMIN_VIEW_META[hashView]) {
    switchAdminView(hashView);
  }
  if (manageId) {
    switchAdminView("events");
    const target = adminState.events.find((e) => Number(e.event_id) === Number(manageId));
    if (target) openEditEventModal(target.event_id);
  } else if (action === "create") {
    switchAdminView("events");
    if (typeof window.openCreateEventModal === "function") window.openCreateEventModal();
  }
}

async function refreshAdminData() {
  if (adminState.events.length === 0 && adminState.registrations.length === 0) {
    renderAdminSkeletons();
  }
  const isSuperAdmin = document.body.classList.contains("role-super_admin");
  const scannerOnly = document.body.classList.contains("role-volunteer");
  try {
    const [evRes, regRes, promoRes, annRes, auditRes] = await Promise.all([
      scannerOnly ? Promise.resolve(null) : adminFetch("/admin/events"),
      scannerOnly ? Promise.resolve(null) : adminFetch("/all-data"),
      scannerOnly ? Promise.resolve(null) : adminFetch("/promo-codes"),
      scannerOnly ? Promise.resolve(null) : adminFetch("/announcements"),
      isSuperAdmin ? adminFetch("/audit-logs") : Promise.resolve({ ok: false })
    ]);
    if (regRes?.status === 401 || evRes?.status === 401) return;

    adminState.events = evRes?.ok ? await evRes.json().catch(() => []) : [];
    adminState.registrations = regRes?.ok ? await regRes.json().catch(() => []) : [];
    adminState.promos = promoRes?.ok ? await promoRes.json().catch(() => []) : [];
    adminState.announcements = annRes?.ok ? await annRes.json().catch(() => []) : [];
    adminState.auditLogs = auditRes.ok ? await auditRes.json().catch(() => []) : [];

    document.getElementById("sidebarEventCount").textContent = adminState.events.length;
    document.getElementById("sidebarAttendeeCount").textContent = adminState.registrations.length;
    document.getElementById("sidebarPromoCount").textContent = adminState.promos.filter((p) => p.active).length;

    populateEventDropdowns();
    renderAdminOverview();
    renderAdminEventsTable();
    renderAttendeesTable();
    renderPromosTable();
    renderAdminAnnouncements();
    renderReportsView();
    renderAuditLogs();
    if (typeof window.refreshEnterpriseAdminData === "function") window.refreshEnterpriseAdminData();
    const progEvId = document.getElementById("programEventSelect")?.value;
    if (progEvId && typeof window.loadProgramEnterpriseExtras === "function") window.loadProgramEnterpriseExtras(progEvId);
    handleAdminDeepLinks();
  } catch (err) {
    console.error("Admin data refresh failed:", err);
    showToast("Connection error", "Could not load live metrics.", "error");
  }
}

function populateEventDropdowns() {
  const optionsHtml = adminState.events
    .map((ev) => `<option value="${ev.event_id}">${escapeHtml(ev.event_name)}</option>`)
    .join("");

  const attSel = document.getElementById("attendeeEventFilter");
  if (attSel) {
    const cur = attSel.value;
    attSel.innerHTML = `<option value="all">All Events</option>${optionsHtml}`;
    if (cur) attSel.value = cur;
  }
  const promoSel = document.getElementById("promoEventId");
  if (promoSel) {
    promoSel.innerHTML = `<option value="">All Events (Global)</option>${optionsHtml}`;
  }
  const annSel = document.getElementById("annEventId");
  if (annSel) {
    annSel.innerHTML = `<option value="">Select an event...</option>${optionsHtml}`;
  }
  const progSel = document.getElementById("programEventSelect");
  if (progSel) {
    const cur = progSel.value;
    progSel.innerHTML = `<option value="">Choose an event...</option>${optionsHtml}`;
    if (cur) progSel.value = cur;
    else if (adminState.events.length > 0) {
      progSel.value = String(adminState.events[0].event_id);
      loadAdminProgram(adminState.events[0].event_id);
    }
  }
  const impSel = document.getElementById("importCsvEventId");
  if (impSel) {
    const cur = impSel.value;
    impSel.innerHTML = `<option value="">Select an event...</option>${optionsHtml}`;
    if (cur) impSel.value = cur;
  }
}

function renderAdminOverview() {
  const events = adminState.events;
  const regs = adminState.registrations;

  const limitedEvents = events.filter((e) => e.event_type === "limited" && Number(e.max_slots) > 0);
  const confirmedRegs = regs.filter((r) => r.status !== "waitlisted");
  const waitlistRegs = regs.filter((r) => r.status === "waitlisted");
  const checkedInRegs = confirmedRegs.filter((r) => Number(r.checked_in) === 1);

  const collectedRev = confirmedRegs
    .filter((r) => r.payment_status === "paid")
    .reduce((sum, r) => sum + Number(r.fee_amount || 0), 0);
  const pendingRev = confirmedRegs
    .filter((r) => r.payment_status === "pending")
    .reduce((sum, r) => sum + Number(r.fee_amount || 0), 0);

  const avgFill = limitedEvents.length
    ? Math.round(limitedEvents.reduce((s, e) => s + getCapacityInfo(e).pct, 0) / limitedEvents.length)
    : 0;
  const checkInPct = confirmedRegs.length ? Math.round((checkedInRegs.length / confirmedRegs.length) * 100) : 0;

  document.getElementById("kpiTotalEvents").textContent = events.length;
  document.getElementById("kpiEventsSub").textContent = `${limitedEvents.length} limited • ${events.length - limitedEvents.length} open`;
  document.getElementById("kpiTotalRegs").textContent = confirmedRegs.length;
  document.getElementById("kpiRegsSub").textContent = `${waitlistRegs.length} waitlisted • ${regs.length} total`;
  document.getElementById("kpiRevenueCollected").textContent = `INR ${collectedRev.toFixed(0)}`;
  document.getElementById("kpiRevenueSub").textContent = `INR ${pendingRev.toFixed(0)} pending collection`;
  document.getElementById("kpiCheckInRate").textContent = `${checkInPct}%`;
  document.getElementById("kpiCheckInSub").textContent = `${checkedInRegs.length} of ${confirmedRegs.length} checked in`;
  document.getElementById("kpiFillRate").textContent = `${avgFill}% avg fill`;

  // 14-Day Registration Trend Bar Chart
  const trendEl = document.getElementById("overviewTrendChart");
  if (trendEl) {
    const days = [];
    for (let i = 13; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const key = toDateInputValue(d);
      days.push({ key, label: `${d.getDate()}/${d.getMonth() + 1}`, count: 0 });
    }
    const dayMap = Object.fromEntries(days.map((d) => [d.key, d]));
    regs.forEach((r) => {
      const k = toDateInputValue(r.reg_date);
      if (dayMap[k]) dayMap[k].count++;
    });
    const maxDay = Math.max(1, ...days.map((d) => d.count));

    trendEl.innerHTML = `
      <div class="trend-chart">
        ${days
          .map((d) => {
            const h = Math.max(5, Math.round((d.count / maxDay) * 100));
            return `
              <div class="trend-col" title="${d.key}: ${d.count} registrations">
                <div class="trend-bar" style="height:${h}%;"></div>
                <span class="trend-label">${d.label}</span>
              </div>
            `;
          })
          .join("")}
      </div>
    `;
  }

  // Audience & Rating Mix
  const mixEl = document.getElementById("overviewAudienceMix");
  if (mixEl) {
    const students = regs.filter((r) => r.user_type === "student").length;
    const pros = regs.filter((r) => r.user_type === "professional").length;
    const total = Math.max(1, students + pros);
    const stuPct = Math.round((students / total) * 100);
    const proPct = 100 - stuPct;

    const ratedEvents = events.filter((e) => Number(e.review_count || 0) > 0);
    const avgSatisfaction = ratedEvents.length
      ? (ratedEvents.reduce((s, e) => s + Number(e.avg_rating || 0), 0) / ratedEvents.length).toFixed(1)
      : "—";
    const totalReviews = ratedEvents.reduce((s, e) => s + Number(e.review_count || 0), 0);

    mixEl.innerHTML = `
      <div style="display:flex; justify-content:space-between; font-size:13px;">
        <span><strong>Students</strong> (${students})</span>
        <span><strong>Professionals</strong> (${pros})</span>
      </div>
      <div class="mix-bar">
        <div class="mix-seg-a" style="width:${stuPct}%"></div>
        <div class="mix-seg-b" style="width:${proPct}%"></div>
      </div>
      <div class="divider"></div>
      <div class="summary-list">
        <div class="summary-row"><span>Average Event Rating</span><span class="mono">★ ${avgSatisfaction} (${totalReviews} reviews)</span></div>
        <div class="summary-row"><span>Active Promo Codes</span><span class="mono">${adminState.promos.filter((p) => p.active).length}</span></div>
        <div class="summary-row"><span>Published Updates</span><span class="mono">${adminState.announcements.length}</span></div>
      </div>
    `;
  }

  // Event Capacity Chart
  const chartContainer = document.getElementById("overviewCapacityChart");
  if (chartContainer) {
    if (events.length === 0) {
      chartContainer.innerHTML = `<p style="font-size:13.5px; color:var(--text-muted);">Create your first event to track live velocity.</p>`;
    } else {
      const top = [...events].sort((a, b) => Number(b.registered_count || 0) - Number(a.registered_count || 0)).slice(0, 6);
      const maxVal = Math.max(1, ...top.map((e) => Number(e.registered_count || 0)));
      chartContainer.innerHTML = `
        <div class="chart-list">
          ${top
            .map((ev) => {
              const cap = getCapacityInfo(ev);
              const barPct = cap.isLimited ? cap.pct : Math.max(8, Math.round((cap.registered / maxVal) * 100));
              const meta = cap.isLimited ? `${cap.registered} / ${cap.max} (${cap.pct}%)` : `${cap.registered} registered`;
              return `
                <div>
                  <div class="chart-row-top">
                    <span class="chart-row-name">${escapeHtml(ev.event_name)}</span>
                    <span class="chart-row-meta">${meta}</span>
                  </div>
                  <div class="capacity-bar" style="height:8px;">
                    <div class="capacity-fill ${cap.fillClass}" style="width:${barPct}%"></div>
                  </div>
                </div>
              `;
            })
            .join("")}
        </div>
      `;
    }
  }

  // Recent Activity
  const feedEl = document.getElementById("overviewRecentActivity");
  if (feedEl) {
    if (regs.length === 0) {
      feedEl.innerHTML = `<p style="font-size:13.5px; color:var(--text-muted);">No registrations recorded yet.</p>`;
    } else {
      feedEl.innerHTML = `
        <div class="activity-list">
          ${regs
            .slice(0, 6)
            .map((r) => {
              const badge =
                r.status === "waitlisted"
                  ? `<span class="badge badge-warning">Waitlist</span>`
                  : Number(r.checked_in) === 1
                  ? `<span class="badge badge-success">Checked In</span>`
                  : `<span class="badge badge-accent">Confirmed</span>`;
              return `
                <div class="activity-item">
                  <div class="avatar">${getInitials(r.name)}</div>
                  <div class="activity-info">
                    <div class="activity-name">${escapeHtml(r.name)}</div>
                    <div class="activity-sub">${escapeHtml(r.event_name)} • <span class="mono">${escapeHtml(r.pass_code)}</span></div>
                  </div>
                  ${badge}
                </div>
              `;
            })
            .join("")}
        </div>
      `;
    }
  }
}

/* ==========================================================================
   PAGINATION & TABLES
   ========================================================================== */
function renderPaginationBar(containerId, totalItems, page, pageSize, onPageChangeFnName) {
  const bar = document.getElementById(containerId);
  if (!bar) return;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const start = totalItems === 0 ? 0 : (safePage - 1) * pageSize + 1;
  const end = Math.min(totalItems, safePage * pageSize);

  const pageButtons = [];
  for (let p = 1; p <= totalPages; p++) {
    if (totalPages <= 7 || p === 1 || p === totalPages || Math.abs(p - safePage) <= 1) {
      pageButtons.push(`<button type="button" class="page-btn ${p === safePage ? "active" : ""}" onclick="${onPageChangeFnName}(${p})">${p}</button>`);
    } else if (pageButtons[pageButtons.length - 1] !== "...") {
      pageButtons.push("...");
    }
  }

  bar.innerHTML = `
    <span class="tabular">Showing <strong>${start}–${end}</strong> of <strong>${totalItems}</strong></span>
    <div class="pagination-controls">
      <button type="button" class="page-btn" ${safePage <= 1 ? "disabled" : ""} onclick="${onPageChangeFnName}(${safePage - 1})">Prev</button>
      ${pageButtons.map((i) => (i === "..." ? `<span style="padding:0 4px;">…</span>` : i)).join("")}
      <button type="button" class="page-btn" ${safePage >= totalPages ? "disabled" : ""} onclick="${onPageChangeFnName}(${safePage + 1})">Next</button>
    </div>
  `;
}

window.setAdminEventsPage = (p) => {
  adminState.eventsPage = p;
  renderAdminEventsTable();
};
window.setAdminAttendeesPage = (p) => {
  adminState.attendeesPage = p;
  renderAttendeesTable();
};

function renderAdminEventsTable() {
  const tbody = document.getElementById("adminEventsBody");
  if (!tbody) return;

  const filtered = adminState.events.filter((ev) => {
    if (adminState.eventTypeFilter !== "all" && ev.event_type !== adminState.eventTypeFilter) return false;
    if (adminState.eventSearch) {
      const hay = `${ev.event_name} ${ev.location} ${ev.category || ""} ${ev.description || ""}`.toLowerCase();
      if (!hay.includes(adminState.eventSearch)) return false;
    }
    return true;
  });

  const totalPages = Math.max(1, Math.ceil(filtered.length / adminState.eventsPageSize));
  if (adminState.eventsPage > totalPages) adminState.eventsPage = totalPages;
  const startIdx = (adminState.eventsPage - 1) * adminState.eventsPageSize;
  const pageItems = filtered.slice(startIdx, startIdx + adminState.eventsPageSize);

  renderPaginationBar("eventsPagination", filtered.length, adminState.eventsPage, adminState.eventsPageSize, "setAdminEventsPage");

  if (pageItems.length === 0) {
    tbody.innerHTML = `<tr><td colspan="6" style="text-align:center; padding:40px 20px; color:var(--text-muted);">No events match your current filters.</td></tr>`;
    return;
  }

  tbody.innerHTML = pageItems
    .map((ev) => {
      const cap = getCapacityInfo(ev);
      const upcoming = isUpcomingEvent(ev.event_date);
      return `
        <tr>
          <td>
            <div class="cell-primary"><a href="events.html?id=${ev.event_id}" target="_blank" rel="noopener" style="text-decoration:none;">${escapeHtml(ev.event_name)} ↗</a></div>
            <div class="cell-secondary">${escapeHtml((ev.description || "").slice(0, 62))}${(ev.description || "").length > 62 ? "…" : ""}</div>
          </td>
          <td>
            <div class="tabular" style="font-weight:500;">${formatDateShort(ev.event_date)}</div>
            <div class="cell-secondary">${ev.event_time ? formatTime12h(ev.event_time) : "10:00 AM"} • ${upcoming ? "Upcoming" : "Past"}</div>
          </td>
          <td>
            <div>${escapeHtml(ev.location)}</div>
            <div class="cell-secondary mono">${formatFee(ev.fee)}</div>
          </td>
          <td>
            <div style="display:flex; gap:6px; flex-wrap:wrap;">
              <span class="badge ${cap.isLimited ? "badge-accent" : "badge-success"}">${cap.isLimited ? "Limited" : "Open"}</span>
              <span class="badge badge-neutral">${escapeHtml(ev.category || "General")}</span>
            </div>
          </td>
          <td style="min-width:165px;">
            <div style="display:flex; justify-content:space-between; font-size:12px; margin-bottom:5px;">
              <span class="mono">${cap.isLimited ? `${cap.registered}/${cap.max}` : `${cap.registered} joined`}</span>
              <span class="mono" style="color:var(--text-muted);">${cap.checkedIn} in${cap.waitlisted > 0 ? ` • ${cap.waitlisted} WL` : ""}</span>
            </div>
            <div class="capacity-bar">
              <div class="capacity-fill ${cap.fillClass}" style="width:${cap.isLimited ? cap.pct : 100}%; ${!cap.isLimited ? "opacity:0.35;" : ""}"></div>
            </div>
          </td>
          <td>
            <div class="table-actions">
              <button class="btn-icon-sm" title="Inspect Roster" onclick="openEventAttendeesModal(${ev.event_id})">${ICONS.eye}</button>
              <button class="btn-icon-sm" title="Clone Event" onclick="cloneEvent(${ev.event_id})">${ICONS.copy}</button>
              <button class="btn-icon-sm" title="Edit Event" onclick="openEditEventModal(${ev.event_id})">${ICONS.edit}</button>
              <button class="btn-icon-sm danger" title="Delete Event" onclick="openDeleteEventModal(${ev.event_id})">${ICONS.trash}</button>
            </div>
          </td>
        </tr>
      `;
    })
    .join("");
}

function getFilteredAttendees() {
  return adminState.registrations.filter((r) => {
    if (adminState.attendeeEventFilter !== "all" && String(r.event_id) !== String(adminState.attendeeEventFilter)) return false;
    if (adminState.attendeeRoleFilter !== "all" && String(r.user_type).toLowerCase() !== adminState.attendeeRoleFilter) return false;
    if (adminState.attendeeStatusFilter === "waitlisted" && r.status !== "waitlisted") return false;
    if (adminState.attendeeStatusFilter === "confirmed" && r.status === "waitlisted") return false;
    if (adminState.attendeeStatusFilter === "checked_in" && Number(r.checked_in) !== 1) return false;
    if (adminState.attendeeSearch) {
      const hay = `${r.name} ${r.email} ${r.pass_code || ""} ${r.uid || ""} ${r.college || ""} ${r.phone || ""} ${r.event_name}`.toLowerCase();
      if (!hay.includes(adminState.attendeeSearch)) return false;
    }
    return true;
  });
}

function renderAttendeesTable() {
  const tbody = document.getElementById("adminAttendeesBody");
  if (!tbody) return;

  const list = getFilteredAttendees();
  document.getElementById("attendeeFilterCount").textContent = `${list.length} attendees`;

  const totalPages = Math.max(1, Math.ceil(list.length / adminState.attendeesPageSize));
  if (adminState.attendeesPage > totalPages) adminState.attendeesPage = totalPages;
  const startIdx = (adminState.attendeesPage - 1) * adminState.attendeesPageSize;
  const pageItems = list.slice(startIdx, startIdx + adminState.attendeesPageSize);

  renderPaginationBar("attendeesPagination", list.length, adminState.attendeesPage, adminState.attendeesPageSize, "setAdminAttendeesPage");

  if (pageItems.length === 0) {
    tbody.innerHTML = `<tr><td colspan="7" style="text-align:center; padding:40px 20px; color:var(--text-muted);">No matching attendee registrations found.</td></tr>`;
    return;
  }

  tbody.innerHTML = pageItems
    .map((r) => {
      const isWait = r.status === "waitlisted";
      const isChecked = Number(r.checked_in) === 1;
      const fee = Number(r.fee_amount || 0);

      const statusCell = isWait
        ? `<div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;"><span class="badge badge-warning">Waitlisted</span><button type="button" class="btn btn-secondary btn-sm" style="padding:3px 8px; font-size:11.5px;" onclick="promoteWaitlistAttendee(${r.reg_id})">Promote</button></div>`
        : `<button type="button" class="checkin-toggle-btn ${isChecked ? "checked" : ""}" onclick="toggleRegistrationCheckIn(${r.reg_id})">${
            isChecked ? `${ICONS.check} Checked In` : "Check In"
          }</button>`;

      const paymentCell =
        fee <= 0
          ? `<span class="badge badge-neutral">Free</span>`
          : r.payment_status === "paid"
          ? `<span class="badge badge-success">Verified ✓</span><div class="cell-secondary">${escapeHtml((r.payment_method || "upi").replaceAll("_", " "))}${r.payment_reference ? ` • <span class="mono">${escapeHtml(r.payment_reference)}</span>` : ""}</div>`
          : isWait
          ? `<span class="badge badge-neutral">After promotion</span>`
          : r.payment_status === "pending_verification"
          ? `<span class="badge badge-accent">Verify UPI (${formatFee(fee)})</span><div class="cell-secondary mono" style="margin-top:2px;">UTR: ${escapeHtml(r.payment_reference || "—")}</div><div style="margin-top:6px; display:flex; gap:5px; flex-wrap:wrap;"><button type="button" class="btn btn-primary btn-sm" style="padding:3px 9px; font-size:11.5px;" onclick="approveAttendeePayment(${r.reg_id})">Approve</button><button type="button" class="btn btn-danger-soft btn-sm" style="padding:3px 9px; font-size:11.5px;" onclick="rejectAttendeePayment(${r.reg_id})">Reject</button></div>`
          : r.payment_status === "rejected"
          ? `<span class="badge badge-danger">Rejected (${formatFee(fee)})</span><div class="cell-secondary mono">${escapeHtml(r.payment_reference || "Awaiting new UTR")}</div><div style="margin-top:5px;"><button type="button" class="btn btn-secondary btn-sm" onclick="openPaymentModal(${r.reg_id})">Approve</button></div>`
          : `<span class="badge badge-warning">Unverified (${formatFee(fee)})</span><div class="cell-secondary">No UTR submitted yet</div><div style="margin-top:5px;"><button type="button" class="btn btn-secondary btn-sm" onclick="openPaymentModal(${r.reg_id})">Verify / Record</button></div>`;

      return `
        <tr>
          <td>
            <div class="cell-user">
              <div class="avatar">${getInitials(r.name)}</div>
              <div>
                <div class="cell-primary">${escapeHtml(r.name)}</div>
                <div class="cell-secondary">${escapeHtml(r.email)}</div>
              </div>
            </div>
          </td>
          <td>
            <div class="mono" style="font-weight:600; font-size:12.5px; color:var(--accent);">${escapeHtml(r.pass_code)}</div>
            <div class="cell-secondary mono">${escapeHtml(r.uid || "—")}</div>
          </td>
          <td>
            <div>${escapeHtml(r.college || "—")}</div>
            <div class="cell-secondary">
              <span class="badge ${r.user_type === "professional" ? "badge-info" : "badge-neutral"}" style="font-size:11px; padding:1px 7px;">${
                r.user_type === "professional" ? "Pro" : "Student"
              }</span>
              <span class="mono" style="margin-left:6px;">${escapeHtml(r.phone || "")}</span>
            </div>
          </td>
          <td>
            <span class="badge badge-neutral">${escapeHtml(r.event_name)}</span>
            <div class="cell-secondary tabular">${formatDateShort(r.reg_date)}${r.promo_code ? ` • ${escapeHtml(r.promo_code)}` : ""}</div>
          </td>
          <td>${statusCell}</td>
          <td>${paymentCell}</td>
          <td>
            <div class="table-actions">
              ${
                !isWait && Number(r.certificate_released) === 1
                  ? `<button type="button" class="btn-icon-sm" title="Download Certificate PDF" onclick="downloadCertificate('${escapeHtml(r.pass_code)}')">
                       <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="6"/><path d="M15.477 12.89 17 22l-5-3-5 3 1.523-9.11"/></svg>
                     </button>`
                  : ""
              }
              ${!isWait ? `<button type="button" class="btn-icon-sm" title="Download participant ID card" onclick="downloadParticipantIdCard('${escapeHtml(r.pass_code)}')">ID</button>` : ""}
              <button type="button" class="btn-icon-sm danger" title="Cancel Registration" onclick="openCancelRegModal(${r.reg_id})">${ICONS.trash}</button>
            </div>
          </td>
        </tr>
      `;
    })
    .join("");
}

function renderPromosTable() {
  const tbody = document.getElementById("adminPromosBody");
  if (!tbody) return;
  if (adminState.promos.length === 0) {
    tbody.innerHTML = `<tr><td colspan="7" style="text-align:center; padding:32px; color:var(--text-muted);">No promo codes created yet.</td></tr>`;
    return;
  }
  tbody.innerHTML = adminState.promos
    .map(
      (p) => `
      <tr>
        <td class="mono" style="font-weight:700; color:var(--accent);">${escapeHtml(p.code)}</td>
        <td class="mono">${p.discount_percent}% off</td>
        <td>${p.event_name ? escapeHtml(p.event_name) : `<span class="badge badge-neutral">All Events</span>`}</td>
        <td class="mono">${p.used_count} / ${p.max_uses || "∞"}</td>
        <td class="tabular">${p.expires_at ? formatDateShort(p.expires_at) : "Never"}</td>
        <td><span class="badge ${p.active ? "badge-success" : "badge-neutral"}">${p.active ? "Active" : "Paused"}</span></td>
        <td>
          <div class="table-actions">
            <button type="button" class="btn btn-secondary btn-sm" onclick="togglePromoCode(${p.promo_id})">${p.active ? "Pause" : "Resume"}</button>
            <button type="button" class="btn-icon-sm danger" onclick="deletePromoCode(${p.promo_id})">${ICONS.trash}</button>
          </div>
        </td>
      </tr>
    `
    )
    .join("");
}

function renderAdminAnnouncements() {
  const wrap = document.getElementById("adminAnnouncementsList");
  if (!wrap) return;
  if (adminState.announcements.length === 0) {
    wrap.innerHTML = `<p style="font-size:13.5px; color:var(--text-muted);">No announcements published yet.</p>`;
    return;
  }
  wrap.innerHTML = `
    <div style="display:flex; flex-direction:column; gap:12px;">
      ${adminState.announcements
        .map(
          (a) => `
          <div class="announcement-item">
            <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:12px;">
              <div>
                <div style="display:flex; align-items:center; gap:8px; margin-bottom:4px; flex-wrap:wrap;">
                  <strong>${escapeHtml(a.title)}</strong>
                  <span class="badge badge-neutral">${escapeHtml(a.event_name)}</span>
                  <span style="font-size:11.5px; color:var(--text-muted);">${formatDateTime(a.created_at)}</span>
                </div>
                <p style="font-size:13.5px; color:var(--text-secondary); white-space:pre-line;">${escapeHtml(a.message)}</p>
              </div>
              <button type="button" class="btn-icon-sm danger" title="Delete announcement" onclick="deleteAnnouncement(${a.announcement_id})">${ICONS.trash}</button>
            </div>
          </div>
        `
        )
        .join("")}
    </div>
  `;
}

function renderReportsView() {
  const listEl = document.getElementById("eventReportsList");
  if (!listEl) return;
  syncCertificateEventSelect();
  if (adminState.events.length === 0) {
    listEl.innerHTML = `<tr><td colspan="5" style="text-align:center; padding:32px; color:var(--text-muted);">No events available.</td></tr>`;
    return;
  }
  listEl.innerHTML = adminState.events
    .map((ev) => {
      const cap = getCapacityInfo(ev);
      return `
        <tr>
          <td class="cell-primary">${escapeHtml(ev.event_name)}</td>
          <td class="tabular">${formatDateShort(ev.event_date)} ${ev.event_time ? "• " + formatTime12h(ev.event_time) : ""}</td>
          <td>${escapeHtml(ev.location)}</td>
          <td class="mono">${cap.isLimited ? `${cap.registered}/${cap.max}` : `${cap.registered} (Open)`} • ${cap.checkedIn} checked in</td>
          <td>
            <div class="table-actions">
              <button class="btn btn-secondary btn-sm" onclick="openEventAttendeesModal(${ev.event_id})">Roster</button>
              <button class="btn btn-ghost btn-sm" onclick="downloadEventPdfReport(${ev.event_id})">PDF</button>
              <button class="btn btn-ghost btn-sm" onclick="downloadEventIdCardsPdf(${ev.event_id})">ID cards</button>
              <button class="btn btn-ghost btn-sm" onclick="exportEventRosterCsv(${ev.event_id})">CSV</button>
            </div>
          </td>
        </tr>
      `;
    })
    .join("");
}

function syncCertificateEventSelect() {
  const select = document.getElementById("certificateEventSelect");
  if (!select) return;
  const current = select.value;
  select.innerHTML = `<option value="">Select an event...</option>${adminState.events
    .map((event) => `<option value="${Number(event.event_id)}">${escapeHtml(event.event_name)}</option>`)
    .join("")}`;
  const selected = adminState.events.find((event) => String(event.event_id) === current) || adminState.events[0];
  select.value = selected ? String(selected.event_id) : "";
  const disabled = !selected;
  ["saveCertificateSettingsBtn", "releaseCertificatesBtn", "hideCertificatesBtn", "downloadParticipantIdCardsBtn", "previewCertificatePdfBtn"]
    .forEach((id) => { const button = document.getElementById(id); if (button) button.disabled = disabled; });
  if (selected && select.dataset.loadedEventId !== String(selected.event_id)) {
    loadCertificateSettings(selected.event_id);
  } else if (!selected) {
    const status = document.getElementById("certificateReleaseStatus");
    if (status) { status.textContent = "No events"; status.className = "badge badge-neutral"; }
  }
  updateCertificateLivePreview();
}

function setCertificateTemplateSelection(templateName, updateColor = false) {
  const allowed = [
    "canva_aurora", "canva_royal_seal", "canva_obsidian", "canva_tech_grid",
    "canva_emerald_waves", "canva_coral_studio", "classic", "modern", "executive", "gold"
  ];
  const raw = String(templateName || "").toLowerCase();
  const clean = allowed.includes(raw) ? raw : "canva_aurora";
  const hidden = document.getElementById("certificateTemplateInput");
  if (hidden) hidden.value = clean;
  document.querySelectorAll("[data-cert-template]").forEach((btn) => {
    const isMatch = btn.dataset.certTemplate === clean;
    btn.classList.toggle("active", isMatch);
    btn.setAttribute("aria-pressed", String(isMatch));
    if (isMatch && updateColor) {
      if (btn.dataset.defaultAccent) {
        const c1 = document.getElementById("certificateAccentColorInput");
        if (c1) c1.value = btn.dataset.defaultAccent;
      }
      if (btn.dataset.defaultSecondary) {
        const c2 = document.getElementById("certificateSecondaryColorInput");
        if (c2) c2.value = btn.dataset.defaultSecondary;
      }
    }
  });
  updateCertificateLivePreview();
}

function normalizeImageFileToPngDataUrl(file, maxW = 360, maxH = 140) {
  return new Promise((resolve, reject) => {
    if (!file || !/^image\/(png|jpeg|webp)$/i.test(file.type)) {
      return reject(new Error("Please upload a PNG, JPEG, or WebP image."));
    }
    if (file.size > 2 * 1024 * 1024) {
      return reject(new Error("Image must be 2 MB or smaller."));
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read image file."));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("Invalid image file."));
      img.onload = () => {
        const ratio = Math.min(1, maxW / img.width, maxH / img.height);
        const w = Math.max(1, Math.round(img.width * ratio));
        const h = Math.max(1, Math.round(img.height * ratio));
        const c = document.createElement("canvas");
        c.width = w;
        c.height = h;
        const ctx = c.getContext("2d");
        ctx.drawImage(img, 0, 0, w, h);
        resolve(c.toDataURL("image/png"));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

function updateCertificateLivePreview() {
  const preview = document.getElementById("certificateLivePreview");
  if (!preview) return;
  const cfg = readCertificateSettingsForm();
  const isLeft = cfg.template === "modern" || cfg.template === "canva_coral_studio";
  preview.className = `cert-live-preview tpl-${cfg.template || "canva_aurora"} font-${cfg.fontStyle || "sans"}`;
  preview.style.setProperty("--cert-accent", /^#[0-9a-f]{6}$/i.test(cfg.accentColor) ? cfg.accentColor : "#4f46e5");
  preview.style.setProperty("--cert-secondary", /^#[0-9a-f]{6}$/i.test(cfg.secondaryColor) ? cfg.secondaryColor : "#f59e0b");

  const setText = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
  setText("certPvOrgName", (cfg.orgName || "EVENTNEXUS · POWERED BY ASCENT CIRCLE").toUpperCase());
  const titleStr = (cfg.title || "Certificate of Participation").trim();
  setText("certPvTitle", isLeft ? titleStr : titleStr.toUpperCase());

  const subEl = document.getElementById("certPvSubtitle");
  if (subEl) {
    subEl.textContent = cfg.subtitle || "";
    subEl.hidden = !cfg.subtitle;
  }
  setText("certPvIntro", (cfg.intro || "This certificate is proudly presented to").trim());
  setText("certPvRecognition", (cfg.recognition || "for actively participating in").trim());
  setText("certPvSigner", (cfg.signatoryName || "Event Organizing Committee").trim());
  setText("certPvSignerTitle", (cfg.signatoryTitle || "EventNexus - Powered by Ascent Circle").trim());

  const logoEl = document.getElementById("certPvLogo");
  if (logoEl) {
    if (cfg.logoDataUrl) {
      logoEl.src = cfg.logoDataUrl;
      logoEl.className = `cert-pv-logo pos-${cfg.logoPosition || "center"}`;
      logoEl.hidden = false;
    } else {
      logoEl.hidden = true;
    }
  }
  const logoThumbWrap = document.getElementById("certificateLogoThumbWrap");
  const logoThumb = document.getElementById("certificateLogoThumb");
  const logoRemoveBtn = document.getElementById("certificateLogoRemoveBtn");
  if (logoThumbWrap && logoThumb) {
    logoThumbWrap.hidden = !cfg.logoDataUrl;
    if (cfg.logoDataUrl) logoThumb.src = cfg.logoDataUrl;
  }
  if (logoRemoveBtn) logoRemoveBtn.hidden = !cfg.logoDataUrl;

  const sigImg = document.getElementById("certPvSigImg");
  const sigScript = document.getElementById("certPvSigScript");
  const sigRemoveBtn = document.getElementById("certificateSigRemoveBtn");
  if (sigRemoveBtn) sigRemoveBtn.hidden = !cfg.signatureDataUrl;
  if (sigImg && sigScript) {
    if (cfg.signatureStyle === "drawn" && cfg.signatureDataUrl) {
      sigImg.src = cfg.signatureDataUrl;
      sigImg.hidden = false;
      sigScript.hidden = true;
    } else if (cfg.signatureStyle === "script") {
      sigImg.hidden = true;
      sigScript.textContent = cfg.signatoryName || "Event Organizing Committee";
      sigScript.hidden = false;
    } else {
      sigImg.hidden = true;
      sigScript.hidden = true;
    }
  }

  const sig2Wrap = document.getElementById("certPvSig2Wrap");
  if (sig2Wrap) {
    const has2 = Boolean(cfg.signatory2Name);
    sig2Wrap.hidden = !has2;
    if (has2) {
      setText("certPvSigner2", cfg.signatory2Name);
      setText("certPvSigner2Title", cfg.signatory2Title || "");
      const s2Script = document.getElementById("certPvSig2Script");
      if (s2Script) {
        s2Script.textContent = cfg.signatory2Name;
        s2Script.hidden = cfg.signatureStyle === "none";
      }
    }
  }

  const sealEl = document.getElementById("certPvSeal");
  if (sealEl) sealEl.hidden = !cfg.showSeal;
  setText("certPvSealText", (cfg.sealText || "OFFICIAL SEAL").toUpperCase());

  const ornEl = document.getElementById("certPvOrnaments");
  if (ornEl) ornEl.hidden = !cfg.showOrnaments;

  const pillEl = document.getElementById("certPvPill");
  if (pillEl) {
    pillEl.hidden = !cfg.showRibbon;
    pillEl.textContent = (cfg.ribbonText || "VERIFIED ATTENDANCE").toUpperCase();
  }

  const qrEl = document.getElementById("certPvQr");
  if (qrEl) {
    qrEl.hidden = !cfg.showQr;
    if (cfg.showQr && window.EventNexusQR && !qrEl.dataset.rendered) {
      qrEl.innerHTML = window.EventNexusQR.renderQRSvg("EVR-SAMPLE2026PREVIEW", 46);
      qrEl.dataset.rendered = "1";
    }
  }

  const selectedId = Number(document.getElementById("certificateEventSelect")?.value || 0);
  const ev = adminState.events.find((e) => Number(e.event_id) === selectedId);
  setText("certPvEvent", ev ? ev.event_name : "Your Event Name");
  setText(
    "certPvMeta",
    ev
      ? `Held on ${formatDateShort(ev.event_date)} at ${ev.location || "Campus Venue"}${ev.category ? ` • ${ev.category}` : ""}`
      : "Held on Upcoming Date at Campus Venue"
  );
}

function setCertificateReleaseUi(released) {
  const status = document.getElementById("certificateReleaseStatus");
  const releaseBtn = document.getElementById("releaseCertificatesBtn");
  const hideBtn = document.getElementById("hideCertificatesBtn");
  if (status) {
    status.textContent = released ? "Available to participants" : "Not released";
    status.className = released ? "badge badge-success" : "badge badge-warning";
  }
  if (releaseBtn) releaseBtn.style.display = released ? "none" : "inline-flex";
  if (hideBtn) hideBtn.style.display = released ? "inline-flex" : "none";
}

async function loadCertificateSettings(eventId) {
  const select = document.getElementById("certificateEventSelect");
  const id = Number(eventId);
  if (!select || !id) return;
  select.dataset.loadedEventId = "";
  try {
    const response = await adminFetch(`/events/${id}/certificate-settings`);
    const data = await response.json();
    if (!response.ok || Number(select.value) !== id) throw new Error(data.error || "Could not load certificate details.");
    const s = data.settings || {};
    setCertificateTemplateSelection(s.template || "canva_aurora", false);
    const setVal = (elId, val) => { const el = document.getElementById(elId); if (el) el.value = val; };
    const setChk = (elId, val) => { const el = document.getElementById(elId); if (el) el.checked = Boolean(val); };
    setVal("certificateOrgNameInput", s.orgName || "EventNexus · Powered by Ascent Circle");
    setVal("certificateTitleInput", s.title || "Certificate of Participation");
    setVal("certificateSubtitleInput", s.subtitle || "");
    setVal("certificateIntroInput", s.intro || "This certificate is proudly presented to");
    setVal("certificateRecognitionInput", s.recognition || "for actively participating in");
    setVal("certificateRibbonTextInput", s.ribbonText || "VERIFIED ATTENDANCE");
    setVal("certificateSignerInput", s.signatoryName || "Event Organizing Committee");
    setVal("certificateSignerTitleInput", s.signatoryTitle || "EventNexus - Powered by Ascent Circle");
    setVal("certificateSigner2Input", s.signatory2Name || "");
    setVal("certificateSigner2TitleInput", s.signatory2Title || "");
    setVal("certificateAccentColorInput", /^#[0-9a-f]{6}$/i.test(s.accentColor || "") ? s.accentColor : "#4f46e5");
    setVal("certificateSecondaryColorInput", /^#[0-9a-f]{6}$/i.test(s.secondaryColor || "") ? s.secondaryColor : "#f59e0b");
    setVal("certificateFontStyleInput", s.fontStyle || "sans");
    setVal("certificateLogoPosInput", s.logoPosition || "center");
    setVal("certificateSigStyleInput", s.signatureStyle || "script");
    setVal("certificateLogoDataInput", s.logoDataUrl || "");
    setVal("certificateSigDataInput", s.signatureDataUrl || "");
    setVal("certificateSealTextInput", s.sealText || "OFFICIAL SEAL");
    setChk("certificateShowSealInput", s.showSeal !== false);
    setChk("certificateShowQrInput", s.showQr !== false);
    setChk("certificateShowOrnamentsInput", s.showOrnaments !== false);
    setChk("certificateShowRibbonInput", s.showRibbon !== false);
    select.dataset.loadedEventId = String(id);
    setCertificateReleaseUi(Boolean(data.released));
    updateCertificateLivePreview();
  } catch (error) {
    if (Number(select.value) === id) setInlineMessage("certificateManagerMessage", error.message || "Could not load certificate details.", "error");
  }
}

function readCertificateSettingsForm() {
  const val = (id, fb = "") => document.getElementById(id)?.value ?? fb;
  const chk = (id, fb = true) => document.getElementById(id) ? Boolean(document.getElementById(id).checked) : fb;
  return {
    template: val("certificateTemplateInput", "canva_aurora"),
    orgName: val("certificateOrgNameInput", "EventNexus · Powered by Ascent Circle"),
    title: val("certificateTitleInput", "Certificate of Participation"),
    subtitle: val("certificateSubtitleInput", ""),
    intro: val("certificateIntroInput", "This certificate is proudly presented to"),
    recognition: val("certificateRecognitionInput", "for actively participating in"),
    ribbonText: val("certificateRibbonTextInput", "VERIFIED ATTENDANCE"),
    signatoryName: val("certificateSignerInput", "Event Organizing Committee"),
    signatoryTitle: val("certificateSignerTitleInput", "EventNexus - Powered by Ascent Circle"),
    signatory2Name: val("certificateSigner2Input", ""),
    signatory2Title: val("certificateSigner2TitleInput", ""),
    accentColor: val("certificateAccentColorInput", "#4f46e5"),
    secondaryColor: val("certificateSecondaryColorInput", "#f59e0b"),
    fontStyle: val("certificateFontStyleInput", "sans"),
    logoPosition: val("certificateLogoPosInput", "center"),
    logoDataUrl: val("certificateLogoDataInput", ""),
    signatureStyle: val("certificateSigStyleInput", "script"),
    signatureDataUrl: val("certificateSigDataInput", ""),
    sealText: val("certificateSealTextInput", "OFFICIAL SEAL"),
    showSeal: chk("certificateShowSealInput", true),
    showQr: chk("certificateShowQrInput", true),
    showOrnaments: chk("certificateShowOrnamentsInput", true),
    showRibbon: chk("certificateShowRibbonInput", true)
  };
}

function bindSignatureDrawingPad() {
  const canvas = document.getElementById("certificateSignaturePad");
  if (!canvas || canvas.dataset.bound) return;
  canvas.dataset.bound = "1";
  const ctx = canvas.getContext("2d");
  ctx.strokeStyle = "#1e1b4b";
  ctx.lineWidth = 2.4;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  let drawing = false;
  const getPos = (e) => {
    const rect = canvas.getBoundingClientRect();
    const pt = e.touches ? e.touches[0] : e;
    return {
      x: ((pt.clientX - rect.left) / rect.width) * canvas.width,
      y: ((pt.clientY - rect.top) / rect.height) * canvas.height
    };
  };
  const start = (e) => {
    e.preventDefault();
    drawing = true;
    const p = getPos(e);
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
  };
  const move = (e) => {
    if (!drawing) return;
    e.preventDefault();
    const p = getPos(e);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
  };
  const finish = () => {
    if (!drawing) return;
    drawing = false;
    const dataUrl = canvas.toDataURL("image/png");
    const hidden = document.getElementById("certificateSigDataInput");
    if (hidden) hidden.value = dataUrl;
    const styleSel = document.getElementById("certificateSigStyleInput");
    if (styleSel) styleSel.value = "drawn";
    updateCertificateLivePreview();
  };

  canvas.addEventListener("mousedown", start);
  canvas.addEventListener("mousemove", move);
  window.addEventListener("mouseup", finish);
  canvas.addEventListener("touchstart", start, { passive: false });
  canvas.addEventListener("touchmove", move, { passive: false });
  canvas.addEventListener("touchend", finish);

  document.getElementById("clearSignaturePadBtn")?.addEventListener("click", () => {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const hidden = document.getElementById("certificateSigDataInput");
    if (hidden) hidden.value = "";
    updateCertificateLivePreview();
  });
}

function bindCertificateManager() {
  const select = document.getElementById("certificateEventSelect");
  select?.addEventListener("change", () => {
    loadCertificateSettings(select.value);
    updateCertificateLivePreview();
  });

  document.querySelectorAll("[data-cert-tab]").forEach((tabBtn) => {
    tabBtn.addEventListener("click", () => {
      const target = tabBtn.dataset.certTab;
      document.querySelectorAll("[data-cert-tab]").forEach((b) => b.classList.toggle("active", b === tabBtn));
      document.querySelectorAll("[data-cert-panel]").forEach((p) => p.classList.toggle("active", p.dataset.certPanel === target));
    });
  });

  document.querySelectorAll("[data-cert-preset]").forEach((chip) => {
    chip.addEventListener("click", () => {
      const titleInput = document.getElementById("certificateTitleInput");
      if (titleInput) titleInput.value = chip.dataset.certPreset;
      updateCertificateLivePreview();
    });
  });

  document.querySelectorAll("[data-cert-template]").forEach((btn) => {
    btn.addEventListener("click", () => {
      setCertificateTemplateSelection(btn.dataset.certTemplate, true);
    });
  });

  document.getElementById("certificateLogoFile")?.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await normalizeImageFileToPngDataUrl(file, 360, 140);
      document.getElementById("certificateLogoDataInput").value = dataUrl;
      updateCertificateLivePreview();
      showToast("Logo added", "Organization logo applied to the certificate preview.", "success");
    } catch (err) {
      setInlineMessage("certificateManagerMessage", err.message, "error");
    }
  });
  document.getElementById("certificateLogoRemoveBtn")?.addEventListener("click", () => {
    document.getElementById("certificateLogoDataInput").value = "";
    const f = document.getElementById("certificateLogoFile");
    if (f) f.value = "";
    updateCertificateLivePreview();
  });

  bindSignatureDrawingPad();
  document.getElementById("certificateSigFile")?.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await normalizeImageFileToPngDataUrl(file, 360, 110);
      document.getElementById("certificateSigDataInput").value = dataUrl;
      const styleSel = document.getElementById("certificateSigStyleInput");
      if (styleSel) styleSel.value = "drawn";
      updateCertificateLivePreview();
      showToast("Signature uploaded", "Custom signature applied to the certificate.", "success");
    } catch (err) {
      setInlineMessage("certificateManagerMessage", err.message, "error");
    }
  });
  document.getElementById("certificateSigRemoveBtn")?.addEventListener("click", () => {
    document.getElementById("certificateSigDataInput").value = "";
    const f = document.getElementById("certificateSigFile");
    if (f) f.value = "";
    const pad = document.getElementById("certificateSignaturePad");
    if (pad) pad.getContext("2d")?.clearRect(0, 0, pad.width, pad.height);
    updateCertificateLivePreview();
  });

  [
    "certificateOrgNameInput",
    "certificateTitleInput",
    "certificateSubtitleInput",
    "certificateIntroInput",
    "certificateRecognitionInput",
    "certificateRibbonTextInput",
    "certificateSignerInput",
    "certificateSignerTitleInput",
    "certificateSigner2Input",
    "certificateSigner2TitleInput",
    "certificateAccentColorInput",
    "certificateSecondaryColorInput",
    "certificateFontStyleInput",
    "certificateLogoPosInput",
    "certificateSigStyleInput",
    "certificateSealTextInput",
    "certificateShowSealInput",
    "certificateShowQrInput",
    "certificateShowOrnamentsInput",
    "certificateShowRibbonInput"
  ].forEach((inputId) => {
    const el = document.getElementById(inputId);
    el?.addEventListener("input", updateCertificateLivePreview);
    el?.addEventListener("change", updateCertificateLivePreview);
  });
  updateCertificateLivePreview();

  // Real Sample PDF Preview using live draft design (pre-open tab synchronously to avoid popup blockers)
  document.getElementById("previewCertificatePdfBtn")?.addEventListener("click", async (event) => {
    const id = Number(select?.value);
    if (!id) {
      showToast("Select an event", "Choose an event first to preview its sample certificate PDF.", "info");
      return;
    }
    const button = event.currentTarget;
    const orig = button.textContent;
    button.disabled = true;
    button.textContent = "Generating PDF...";
    const popup = window.open("", "_blank");
    if (popup) {
      try {
        popup.document.write(
          "<!doctype html><title>Generating Certificate Preview...</title><body style='margin:0;height:100vh;display:grid;place-items:center;font-family:system-ui,sans-serif;background:#0f172a;color:#e2e8f0;'><p>Generating sample certificate PDF...</p></body>"
        );
      } catch {}
    }
    try {
      const res = await adminFetch(`/events/${id}/certificate-preview-pdf`, {
        method: "POST",
        body: JSON.stringify(readCertificateSettingsForm())
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || "Could not generate sample PDF.");
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      if (popup && !popup.closed) {
        popup.location.href = url;
      } else {
        const a = document.createElement("a");
        a.href = url;
        a.target = "_blank";
        a.rel = "noopener";
        a.download = `eventnexus-certificate-preview-${id}.pdf`;
        document.body.appendChild(a);
        a.click();
        a.remove();
      }
      setTimeout(() => URL.revokeObjectURL(url), 120000);
    } catch (error) {
      if (popup && !popup.closed) popup.close();
      const msg = error.message || "Could not preview sample PDF.";
      setInlineMessage("certificateManagerMessage", msg, "error");
      showToast("Preview failed", msg, "error");
    } finally {
      button.disabled = false;
      button.textContent = orig;
    }
  });

  // Copy direct participant My Events & certificate download link
  document.getElementById("copyParticipantCertLinkBtn")?.addEventListener("click", async () => {
    const baseOrigin = (window.EVENTNEXUS_PUBLIC_ORIGIN || window.location.origin).replace(/\/$/, "");
    const shareUrl = `${baseOrigin}/my-events.html`;
    try {
      await navigator.clipboard.writeText(shareUrl);
      showToast("Link copied", "Share this link so participants can open My Events with their email and download their certificate.", "success");
    } catch {
      showToast("Participant download link", shareUrl, "info");
    }
  });
  document.getElementById("saveCertificateSettingsBtn")?.addEventListener("click", async (event) => {
    const id = Number(select?.value);
    if (!id) return;
    const button = event.currentTarget;
    button.disabled = true;
    try {
      const response = await adminFetch(`/events/${id}/certificate-settings`, {
        method: "PUT",
        body: JSON.stringify(readCertificateSettingsForm())
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not save the certificate design.");
      setInlineMessage("certificateManagerMessage", "Certificate design saved.", "success", 5000);
    } catch (error) {
      setInlineMessage("certificateManagerMessage", error.message || "Could not save the certificate design.", "error");
    } finally {
      button.disabled = false;
    }
  });
  document.getElementById("releaseCertificatesBtn")?.addEventListener("click", async (event) => {
    const id = Number(select?.value);
    if (!id || !window.confirm("Release certificates for this event? Confirmed participants will be able to download them.")) return;
    const button = event.currentTarget;
    button.disabled = true;
    try {
      const response = await adminFetch(`/events/${id}/certificates/release`, {
        method: "POST",
        body: JSON.stringify(readCertificateSettingsForm())
      });
      const data = await response.json();
      if (!response.ok || !data.success) throw new Error(data.error || "Could not release certificates.");
      select.dataset.loadedEventId = String(id);
      setCertificateReleaseUi(true);
      setInlineMessage("certificateManagerMessage", "Certificates are now available to confirmed participants.", "success", 7000);
      showToast("Certificates released", "Participants can download them from Find My Pass.", "success");
      await refreshAdminData();
    } catch (error) {
      setInlineMessage("certificateManagerMessage", error.message || "Could not release certificates.", "error");
    } finally {
      button.disabled = false;
    }
  });
  document.getElementById("hideCertificatesBtn")?.addEventListener("click", async (event) => {
    const id = Number(select?.value);
    if (!id || !window.confirm("Hide certificates from participants? They will no longer be able to download them.")) return;
    const button = event.currentTarget;
    button.disabled = true;
    try {
      const response = await adminFetch(`/events/${id}/certificates/hide`, { method: "POST", body: JSON.stringify({}) });
      const data = await response.json();
      if (!response.ok || !data.success) throw new Error(data.error || "Could not hide certificates.");
      setCertificateReleaseUi(false);
      setInlineMessage("certificateManagerMessage", "Certificates are hidden from participants.", "success", 5000);
      showToast("Certificates hidden", "Participants can no longer download these certificates.", "success");
      await refreshAdminData();
    } catch (error) {
      setInlineMessage("certificateManagerMessage", error.message || "Could not hide certificates.", "error");
    } finally {
      button.disabled = false;
    }
  });
  document.getElementById("downloadParticipantIdCardsBtn")?.addEventListener("click", () => {
    const id = Number(select?.value);
    if (id) window.downloadEventIdCardsPdf?.(id);
  });
}

function renderAuditLogs() {
  const tbody = document.getElementById("adminAuditBody");
  if (!tbody) return;
  if (adminState.auditLogs.length === 0) {
    tbody.innerHTML = `<tr><td colspan="5" style="text-align:center; padding:32px; color:var(--text-muted);">No activity recorded yet.</td></tr>`;
    return;
  }
  const formatActionBadge = (raw) => {
    const code = String(raw || "").toUpperCase();
    const label = code
      .replaceAll("_", " ")
      .toLowerCase()
      .replace(/\b\w/g, (c) => c.toUpperCase()) || "Activity";
    const tone = /(DELETED|LOCKED|REVOKED|REJECTED)/.test(code)
      ? "badge-danger"
      : /(FAILED|CANCELED|CANCEL|HIDDEN|PROOF|RESET|UNCHECK)/.test(code)
      ? "badge-warning"
      : /(LOGIN|CREATED|VERIFIED|RELEASED|CHECK|PAID|PROMOTED|ACCEPTED)/.test(code)
      ? "badge-success"
      : "badge-accent";
    return `<span class="badge ${tone}" style="font-size:11px;">${escapeHtml(label)}</span>`;
  };
  tbody.innerHTML = adminState.auditLogs
    .map(
      (l) => `
      <tr>
        <td class="mono" style="font-size:12px; color:var(--text-muted);">${formatDateTime(l.created_at)}</td>
        <td>${formatActionBadge(l.action)}</td>
        <td style="font-size:12.5px; color:var(--text-secondary);">${escapeHtml(String(l.entity_type || "").replaceAll("_", " "))}${l.entity_id ? ` #${escapeHtml(l.entity_id)}` : ""}</td>
        <td style="font-size:13px;">${escapeHtml(l.details || "—")}</td>
        <td style="font-size:12.5px; color:var(--text-secondary);">${escapeHtml(l.actor || "System")}</td>
      </tr>
    `
    )
    .join("");
}

/* ==========================================================================
   GLOBAL ADMIN ACTION HANDLERS
   ========================================================================== */
window.togglePromoCode = async function (id) {
  const res = await adminFetch(`/promo-codes/${id}/toggle`, { method: "PATCH" });
  if (res.ok) {
    showToast("Promo updated", "Status toggled.", "success");
    await refreshAdminData();
  }
};

window.deletePromoCode = async function (id) {
  const res = await adminFetch(`/promo-codes/${id}`, { method: "DELETE" });
  if (res.ok) {
    showToast("Promo deleted", "Removed discount code.", "success");
    await refreshAdminData();
  }
};

window.deleteAnnouncement = async function (id) {
  const res = await adminFetch(`/announcements/${id}`, { method: "DELETE" });
  if (res.ok) {
    showToast("Announcement deleted", "Removed update.", "success");
    await refreshAdminData();
  }
};

window.cloneEvent = function (id) {
  const ev = adminState.events.find((e) => Number(e.event_id) === Number(id));
  if (!ev) return;
  adminState.editingEventId = null;
  adminState.editingOriginalDate = "";
  clearInlineMessage("eventFormMsg");
  document.getElementById("eventModalTitle").textContent = "Clone Event";
  document.getElementById("eventSubmitBtn").textContent = "Create Cloned Event";
  document.getElementById("eventName").value = `${ev.event_name} (Copy)`;
  document.getElementById("location").value = ev.location || "";
  const cloneDateInput = document.getElementById("eventDate");
  const todayStr = getTodayInputDate();
  const clonedDate = toDateInputValue(ev.event_date);
  if (cloneDateInput) {
    cloneDateInput.min = todayStr;
    cloneDateInput.max = getMaxInputDate(5);
    cloneDateInput.value = clonedDate && clonedDate >= todayStr ? clonedDate : todayStr;
  }
  document.getElementById("eventTime").value = ev.event_time || "10:00";
  document.getElementById("eventCategory").value = ev.category || "General";
  document.getElementById("eventFee").value = Number(ev.fee || 0);
  const cloneClubSel = document.getElementById("eventClubId");
  if (cloneClubSel) cloneClubSel.value = ev.club_id ? String(ev.club_id) : "";
  const cloneTeamChk = document.getElementById("eventTeamEnabled");
  if (cloneTeamChk) cloneTeamChk.checked = Boolean(Number(ev.team_enabled));
  const cloneTeamSz = document.getElementById("eventMaxTeamSize");
  if (cloneTeamSz) cloneTeamSz.value = Number(ev.max_team_size || 4);
  document.getElementById("coverUrl").value = ev.cover_url || "";
  document.getElementById("description").value = ev.description || "";
  document.getElementById("eventType").value = ev.event_type || "unlimited";
  document.getElementById("maxSlots").value = ev.max_slots || "";
  const isLim = ev.event_type === "limited";
  document.getElementById("maxSlotsGroup").style.display = isLim ? "flex" : "none";
  document.getElementById("maxSlots").required = isLim;
  openModal("eventModal");
};

window.toggleRegistrationCheckIn = async function (regId) {
  const res = await adminFetch(`/registrations/${regId}/check-in`, { method: "PATCH", body: JSON.stringify({}) });
  const result = await res.json();
  if (res.ok && result.success) {
    showToast(result.checked_in ? "Checked in" : "Check-in reverted", "", "success");
    await refreshAdminData();
    if (adminState.openRosterEventId) renderRosterModalBody(adminState.openRosterEventId);
  } else {
    showToast("Check-in failed", result.error || "Error.", "error");
  }
};

window.openCancelRegModal = function (regId) {
  const reg = adminState.registrations.find((r) => Number(r.reg_id) === Number(regId));
  if (!reg) return;
  adminState.cancelingRegId = reg.reg_id;
  document.getElementById("cancelRegNameLabel").textContent = reg.name;
  document.getElementById("cancelRegEventLabel").textContent = reg.event_name;
  openModal("cancelRegModal");
};

window.openEditEventModal = function (id) {
  const ev = adminState.events.find((e) => Number(e.event_id) === Number(id));
  if (!ev) return;
  adminState.editingEventId = ev.event_id;
  clearInlineMessage("eventFormMsg");
  document.getElementById("eventModalTitle").textContent = "Edit Event";
  document.getElementById("eventSubmitBtn").textContent = "Save Changes";
  document.getElementById("eventName").value = ev.event_name || "";
  document.getElementById("location").value = ev.location || "";
  const editDateInput = document.getElementById("eventDate");
  const origDate = toDateInputValue(ev.event_date);
  adminState.editingOriginalDate = origDate;
  if (editDateInput) {
    const todayStr = getTodayInputDate();
    editDateInput.min = origDate && Number(origDate.slice(0, 4)) >= 2020 && origDate < todayStr ? origDate : todayStr;
    editDateInput.max = getMaxInputDate(5);
    editDateInput.value = origDate;
  }
  document.getElementById("eventTime").value = ev.event_time || "10:00";
  document.getElementById("eventCategory").value = ev.category || "General";
  document.getElementById("eventFee").value = Number(ev.fee || 0);
  const editClubSel = document.getElementById("eventClubId");
  if (editClubSel) editClubSel.value = ev.club_id ? String(ev.club_id) : "";
  const editTeamChk = document.getElementById("eventTeamEnabled");
  if (editTeamChk) editTeamChk.checked = Boolean(Number(ev.team_enabled));
  const editTeamSz = document.getElementById("eventMaxTeamSize");
  if (editTeamSz) editTeamSz.value = Number(ev.max_team_size || 4);
  document.getElementById("coverUrl").value = ev.cover_url || "";
  document.getElementById("description").value = ev.description || "";
  document.getElementById("eventType").value = ev.event_type || "unlimited";
  document.getElementById("maxSlots").value = ev.max_slots || "";
  const isLim = ev.event_type === "limited";
  document.getElementById("maxSlotsGroup").style.display = isLim ? "flex" : "none";
  document.getElementById("maxSlots").required = isLim;
  openModal("eventModal");
};

window.openDeleteEventModal = function (id) {
  const ev = adminState.events.find((e) => Number(e.event_id) === Number(id));
  if (!ev) return;
  adminState.deletingEventId = ev.event_id;
  document.getElementById("deleteEventNameLabel").textContent = ev.event_name;
  openModal("deleteModal");
};

function renderRosterModalBody(id) {
  const ev = adminState.events.find((e) => Number(e.event_id) === Number(id));
  const regs = adminState.registrations.filter((r) => Number(r.event_id) === Number(id));

  document.getElementById("rosterModalTitle").textContent = ev
    ? `${ev.event_name} — Roster (${regs.length})`
    : `Event Roster (${regs.length})`;

  document.getElementById("rosterModalExportBtn").onclick = () => exportEventRosterCsv(id);
  document.getElementById("rosterModalPdfBtn").onclick = () => downloadEventPdfReport(id);
  const badgesBtn = document.getElementById("rosterBadgesPdfBtn");
  if (badgesBtn) badgesBtn.onclick = () => window.downloadEventBadgesPdf(id);
  const idCardsBtn = document.getElementById("rosterIdCardsPdfBtn");
  if (idCardsBtn) idCardsBtn.onclick = () => window.downloadEventIdCardsPdf?.(id);
  document.getElementById("rosterBulkCheckInBtn").onclick = async () => {
    const res = await adminFetch("/registrations/bulk-check-in", {
      method: "POST",
      body: JSON.stringify({ event_id: Number(id) })
    });
    const data = await res.json();
    if (res.ok && data.success) {
      showToast("Bulk check-in complete", `Checked in ${data.updated} attendees.`, "success");
      await refreshAdminData();
      renderRosterModalBody(id);
    }
  };

  const body = document.getElementById("rosterModalBody");
  if (regs.length === 0) {
    body.innerHTML = `<div class="empty-state" style="border:none; padding:32px 12px;"><div class="empty-state-icon">${ICONS.users}</div><h3>No attendees yet</h3></div>`;
    return;
  }

  body.innerHTML = `
    <div class="table-responsive">
      <table class="data-table">
        <thead>
          <tr><th>Attendee</th><th>Pass Code</th><th>Organization</th><th>Check-In / Status</th><th style="width:54px;"></th></tr>
        </thead>
        <tbody>
          ${regs
            .map((r) => {
              const isWait = r.status === "waitlisted";
              const isChecked = Number(r.checked_in) === 1;
              return `
                <tr>
                  <td><div class="cell-primary">${escapeHtml(r.name)}</div><div class="cell-secondary">${escapeHtml(r.email)}</div></td>
                  <td class="mono" style="font-size:12.5px;">${escapeHtml(r.pass_code)}</td>
                  <td>${escapeHtml(r.college || "—")}</td>
                  <td>${
                    isWait
                      ? `<span class="badge badge-warning">Waitlisted</span>`
                      : `<button type="button" class="checkin-toggle-btn ${isChecked ? "checked" : ""}" onclick="toggleRegistrationCheckIn(${r.reg_id})">${
                          isChecked ? `${ICONS.check} Checked In` : "Check In"
                        }</button>`
                  }</td>
                  <td><button type="button" class="btn-icon-sm danger" onclick="openCancelRegModal(${r.reg_id})">${ICONS.trash}</button></td>
                </tr>
              `;
            })
            .join("")}
        </tbody>
      </table>
    </div>
  `;
}

window.openEventAttendeesModal = function (id) {
  adminState.openRosterEventId = id;
  renderRosterModalBody(id);
  openModal("rosterModal");
};

window.downloadAuthenticatedPdf = async function (endpoint, fallbackFilename = "eventnexus-report.pdf") {
  // Pre-open tab synchronously on user click so Edge/Chrome popup blockers never block async PDF opens
  const popup = window.open("", "_blank");
  if (popup) {
    try {
      popup.document.write(
        "<!doctype html><title>Preparing PDF...</title><body style='margin:0;height:100vh;display:grid;place-items:center;font-family:system-ui,sans-serif;background:#0f172a;color:#e2e8f0;'><p>Generating PDF document...</p></body>"
      );
    } catch {}
  }
  try {
    const res = await adminFetch(endpoint);
    if (!res.ok) {
      if (popup && !popup.closed) popup.close();
      const err = await res.json().catch(() => ({}));
      showToast("PDF export failed", err.error || "Please sign in again to download reports.", "error");
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    if (popup && !popup.closed) {
      popup.location.href = url;
    } else {
      const a = document.createElement("a");
      a.href = url;
      a.download = fallbackFilename;
      document.body.appendChild(a);
      a.click();
      a.remove();
    }
    setTimeout(() => URL.revokeObjectURL(url), 120000);
  } catch {
    if (popup && !popup.closed) popup.close();
    showToast("PDF export failed", "We couldn't connect right now. Please try again in a moment.", "error");
  }
};

// Keep multi-tab Organizer Console sessions in sync when returning to a tab
let _lastAdminTabSync = 0;
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible") return;
  if (document.body?.dataset?.page !== "admin") return;
  const gate = document.getElementById("authGate");
  if (gate && !gate.classList.contains("hidden")) return;
  if (document.querySelector(".modal-backdrop.open")) return;
  const now = Date.now();
  if (now - _lastAdminTabSync < 15000) return;
  _lastAdminTabSync = now;
  if (typeof refreshAdminData === "function") refreshAdminData().catch(() => {});
});

window.downloadReport = function () {
  window.downloadAuthenticatedPdf("/report", "eventnexus-executive-report.pdf");
};

window.downloadEventPdfReport = function (eventId) {
  window.downloadAuthenticatedPdf(`/report/${eventId}`, `eventnexus-event-${eventId}-roster.pdf`);
};

window.exportParticipantEmailsCsv = function () {
  const seen = new Set();
  const rows = [];
  adminState.registrations.forEach((r) => {
    const key = `${(r.email || "").toLowerCase()}|${r.event_id}`;
    if (!r.email || seen.has(key)) return;
    seen.add(key);
    rows.push([r.name || "", r.email, r.event_name || "", r.pass_code || "", r.status || "confirmed"]);
  });
  if (rows.length === 0) {
    return showToast("No participants yet", "Participants registered for your events will appear here for Mailpilot export.", "info");
  }
  exportToCsv("eventnexus-mailpilot-participants.csv", ["Name", "Email", "Event", "Pass Code", "Status"], rows);
  showToast("Ready for Mailpilot", `Exported ${rows.length} participant emails — upload to mailpilot.cv to send your campaign.`, "success");
};

window.exportFilteredAttendeesCsv = function () {
  const rows = getFilteredAttendees();
  if (rows.length === 0) return showToast("Nothing to export", "No matching attendees.", "info");
  exportToCsv(
    "eventnexus-attendees.csv",
    ["Pass Code", "Name", "Email", "UID", "Organization", "Phone", "Role", "Event", "Fee", "Promo", "Payment", "Status", "Checked In", "Registered On"],
    rows.map((r) => [
      r.pass_code, r.name, r.email, r.uid || "", r.college || "", r.phone || "", r.user_type || "",
      r.event_name, r.fee_amount || 0, r.promo_code || "", r.payment_status || "", r.status || "confirmed",
      Number(r.checked_in) === 1 ? "Yes" : "No", formatDateShort(r.reg_date)
    ])
  );
  showToast("CSV exported", `Exported ${rows.length} records.`, "success");
};

window.exportEventsCsv = function () {
  if (adminState.events.length === 0) return showToast("Nothing to export", "No events found.", "info");
  exportToCsv(
    "eventnexus-events.csv",
    ["Event ID", "Event Name", "Category", "Date", "Time", "Location", "Fee", "Type", "Max Slots", "Confirmed", "Waitlisted", "Checked In"],
    adminState.events.map((e) => [
      e.event_id, e.event_name, e.category || "General", toDateInputValue(e.event_date), e.event_time || "10:00",
      e.location, e.fee || 0, e.event_type, e.max_slots || "Unlimited", e.registered_count || 0, e.waitlist_count || 0, e.checked_in_count || 0
    ])
  );
  showToast("CSV exported", `Exported ${adminState.events.length} events.`, "success");
};

window.exportEventRosterCsv = function (eventId) {
  const ev = adminState.events.find((e) => Number(e.event_id) === Number(eventId));
  const regs = adminState.registrations.filter((r) => Number(r.event_id) === Number(eventId));
  if (regs.length === 0) return showToast("Empty roster", "No attendees yet.", "info");
  const slug = (ev ? ev.event_name : `event-${eventId}`).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
  exportToCsv(
    `${slug}-roster.csv`,
    ["Pass Code", "Name", "Email", "UID", "Organization", "Phone", "Role", "Status", "Checked In", "Registered On"],
    regs.map((r) => [
      r.pass_code, r.name, r.email, r.uid || "", r.college || "", r.phone || "", r.user_type || "",
      r.status || "confirmed", Number(r.checked_in) === 1 ? "Yes" : "No", formatDateShort(r.reg_date)
    ])
  );
  showToast("Roster exported", `Downloaded ${regs.length} records.`, "success");
};

/* ==========================================================================
   COMMAND PALETTE (CTRL+K)
   ========================================================================== */
let cmdSelectedIndex = 0;
let cmdFilteredActions = [];

function getCommandPaletteItems() {
  const base = [
    { group: "Actions", label: "Create New Event", sub: "Open event creation modal", run: () => window.openCreateEventModal() },
    { group: "Actions", label: "Open Camera QR Scanner", sub: "Live pass verification desk", run: () => startQrScanner() },
    { group: "Actions", label: "Import Attendees (CSV)", sub: "Bulk register from spreadsheet", run: () => openModal("importCsvModal") },
    { group: "Actions", label: "Generate Executive PDF Report", sub: "Download full formatted PDF", run: () => downloadReport() },
    { group: "Actions", label: "Export Attendees CSV", sub: "Download filtered directory", run: () => exportFilteredAttendeesCsv() },
    { group: "Actions", label: "Toggle Light / Dark Theme", sub: "Switch console appearance", run: () => toggleTheme() },
    { group: "Navigation", label: "Go to Overview", sub: "Revenue, trends & KPIs", run: () => switchAdminView("overview") },
    { group: "Navigation", label: "Go to Events", sub: "Manage & clone events", run: () => switchAdminView("events") },
    { group: "Navigation", label: "Go to Attendees & Check-In", sub: "QR check-in & CRM", run: () => switchAdminView("attendees") },
    { group: "Navigation", label: "Go to Program & Speakers", sub: "Event schedule & speaker lineup", run: () => switchAdminView("program") },
    { group: "Navigation", label: "Go to Promo Codes", sub: "Discounts & redemptions", run: () => switchAdminView("promos") },
    { group: "Navigation", label: "Go to Announcements", sub: "Publish updates & email broadcast", run: () => switchAdminView("announcements") },
    { group: "Navigation", label: "Go to Reports & Exports", sub: "PDF & CSV reports", run: () => switchAdminView("reports") },
    ...(document.body.classList.contains("role-super_admin")
      ? [
          { group: "Navigation", label: "Go to Website Admin", sub: "Workspaces, staff, support tickets & webhooks", run: () => switchAdminView("enterprise") },
          { group: "Navigation", label: "Go to Activity Log", sub: "Global audit trail", run: () => switchAdminView("audit") }
        ]
      : []),
    { group: "Navigation", label: "Open Public Portal", sub: "View attendee site", run: () => { if (typeof window.navigate3D === "function") window.navigate3D("index.html", "back"); else window.location.href = "index.html"; } }
  ];

  const eventItems = adminState.events.slice(0, 10).map((ev) => ({
    group: "Events",
    label: ev.event_name,
    sub: `${formatDateShort(ev.event_date)} • ${ev.location} (Inspect Roster)`,
    run: () => openEventAttendeesModal(ev.event_id)
  }));

  return base.concat(eventItems);
}

function openCommandPalette() {
  const backdrop = document.getElementById("cmdPaletteBackdrop");
  const input = document.getElementById("cmdPaletteInput");
  if (!backdrop || !input) return;
  backdrop.classList.add("open");
  input.value = "";
  cmdSelectedIndex = 0;
  renderCommandPalette("");
  setTimeout(() => input.focus(), 20);
}

function closeCommandPalette() {
  document.getElementById("cmdPaletteBackdrop")?.classList.remove("open");
}

function renderCommandPalette(query) {
  const listEl = document.getElementById("cmdPaletteList");
  if (!listEl) return;
  const q = query.trim().toLowerCase();
  const items = getCommandPaletteItems();
  cmdFilteredActions = q ? items.filter((i) => `${i.label} ${i.sub} ${i.group}`.toLowerCase().includes(q)) : items;
  if (cmdSelectedIndex >= cmdFilteredActions.length) cmdSelectedIndex = 0;

  if (cmdFilteredActions.length === 0) {
    listEl.innerHTML = `<div style="padding:24px; text-align:center; font-size:13.5px; color:var(--text-muted);">No matching commands.</div>`;
    return;
  }

  let html = "";
  let currentGroup = "";
  cmdFilteredActions.forEach((item, idx) => {
    if (item.group !== currentGroup) {
      currentGroup = item.group;
      html += `<div class="cmd-group-label">${escapeHtml(currentGroup)}</div>`;
    }
    html += `
      <button type="button" class="cmd-item ${idx === cmdSelectedIndex ? "selected" : ""}" data-cmd-idx="${idx}">
        <span>${escapeHtml(item.label)}</span>
        <span class="cmd-item-sub">${escapeHtml(item.sub)}</span>
      </button>
    `;
  });
  listEl.innerHTML = html;
  listEl.querySelectorAll("[data-cmd-idx]").forEach((btn) => {
    btn.addEventListener("click", () => executeCommand(Number(btn.dataset.cmdIdx)));
  });
}

function executeCommand(idx) {
  const item = cmdFilteredActions[idx];
  if (!item) return;
  closeCommandPalette();
  item.run();
}

function initCommandPalette() {
  const trigger = document.getElementById("openCmdPaletteBtn");
  const backdrop = document.getElementById("cmdPaletteBackdrop");
  const input = document.getElementById("cmdPaletteInput");

  trigger?.addEventListener("click", openCommandPalette);
  backdrop?.addEventListener("click", (e) => {
    if (e.target === backdrop) closeCommandPalette();
  });

  if (input) {
    input.addEventListener("input", (e) => {
      cmdSelectedIndex = 0;
      renderCommandPalette(e.target.value);
    });
    input.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        cmdSelectedIndex = (cmdSelectedIndex + 1) % Math.max(1, cmdFilteredActions.length);
        renderCommandPalette(input.value);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        cmdSelectedIndex = (cmdSelectedIndex - 1 + Math.max(1, cmdFilteredActions.length)) % Math.max(1, cmdFilteredActions.length);
        renderCommandPalette(input.value);
      } else if (e.key === "Enter") {
        e.preventDefault();
        executeCommand(cmdSelectedIndex);
      }
    });
  }

  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
      const gate = document.getElementById("authGate");
      if (gate && !gate.classList.contains("hidden")) return;
      e.preventDefault();
      if (backdrop?.classList.contains("open")) closeCommandPalette();
      else openCommandPalette();
    }
  });
}

/* ==========================================================================
   V4 FEATURES: LIVE COUNTDOWN, AGENDA/SPEAKERS, MANUAL PROMOTE, CSV IMPORT
   ========================================================================== */
function startEventCountdown(ev) {
  const wrap = document.getElementById("eventCountdownWrap");
  if (!wrap || !ev?.event_date) return;

  const datePart = toDateInputValue(ev.event_date);
  const timePart = ev.event_time && /^\d{1,2}:\d{2}/.test(ev.event_time) ? ev.event_time.slice(0, 5) : "10:00";
  const targetMs = new Date(`${datePart}T${timePart}:00`).getTime();
  if (Number.isNaN(targetMs) || targetMs <= Date.now()) {
    wrap.style.display = "none";
    return;
  }

  wrap.style.display = "block";
  const tick = () => {
    const diff = Math.max(0, targetMs - Date.now());
    const d = Math.floor(diff / 86400000);
    const h = Math.floor((diff % 86400000) / 3600000);
    const m = Math.floor((diff % 3600000) / 60000);
    const s = Math.floor((diff % 60000) / 1000);
    document.getElementById("cdDays").textContent = String(d).padStart(2, "0");
    document.getElementById("cdHours").textContent = String(h).padStart(2, "0");
    document.getElementById("cdMins").textContent = String(m).padStart(2, "0");
    document.getElementById("cdSecs").textContent = String(s).padStart(2, "0");
  };
  tick();
  setInterval(tick, 1000);
}

function renderPublicEventProgram(data) {
  const sessions = data?.sessions || [];
  const speakers = data?.speakers || [];

  const agendaCard = document.getElementById("eventAgendaCard");
  const agendaList = document.getElementById("eventAgendaList");
  const countBadge = document.getElementById("agendaCountBadge");
  if (agendaCard && agendaList && sessions.length > 0) {
    agendaCard.style.display = "block";
    if (countBadge) countBadge.textContent = `${sessions.length} ${sessions.length === 1 ? "session" : "sessions"}`;
    agendaList.innerHTML = sessions
      .map(
        (s) => `
        <div class="agenda-item">
          <div class="agenda-time">${formatTime12h(s.start_time)}${s.end_time ? ` – ${formatTime12h(s.end_time)}` : ""}</div>
          <div style="flex:1; min-width:0;">
            <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap; margin-bottom:4px;">
              <strong style="font-size:14.5px;">${escapeHtml(s.title)}</strong>
              <span class="badge badge-neutral" style="font-size:11px;">${escapeHtml(s.track || "Main Stage")}</span>
            </div>
            ${s.speaker_name ? `<div style="font-size:12.5px; color:var(--text-secondary);">Speaker: ${escapeHtml(s.speaker_name)}</div>` : ""}
          </div>
        </div>
      `
      )
      .join("");
  }

  const speakersCard = document.getElementById("eventSpeakersCard");
  const speakersList = document.getElementById("eventSpeakersList");
  if (speakersCard && speakersList && speakers.length > 0) {
    speakersCard.style.display = "block";
    speakersList.innerHTML = speakers
      .map(
        (sp) => `
        <div class="speaker-card">
          <div class="speaker-avatar">${getInitials(sp.name)}</div>
          <div style="min-width:0;">
            <div style="font-weight:700; font-size:14.5px;">${escapeHtml(sp.name)}</div>
            <div style="font-size:12.5px; color:var(--accent); font-weight:500;">
              ${escapeHtml([sp.role_title, sp.organization].filter(Boolean).join(" • ") || "Featured Speaker")}
            </div>
            ${sp.bio ? `<p style="font-size:12.5px; color:var(--text-secondary); margin-top:6px; line-height:1.5;">${escapeHtml(sp.bio)}</p>` : ""}
          </div>
        </div>
      `
      )
      .join("");
  }
}

async function loadAdminProgram(eventId) {
  const sessList = document.getElementById("adminSessionsList");
  const spkList = document.getElementById("adminSpeakersList");
  if (!sessList || !spkList) return;
  if (!eventId) {
    sessList.innerHTML = `<p style="font-size:13px; color:var(--text-muted);">Select an event above to manage its schedule.</p>`;
    spkList.innerHTML = `<p style="font-size:13px; color:var(--text-muted);">Select an event above to manage its speakers.</p>`;
    return;
  }

  try {
    const res = await fetch(`${API_BASE}/events/${eventId}/program`);
    const data = await res.json();
    const sessions = data.sessions || [];
    const speakers = data.speakers || [];

    sessList.innerHTML =
      sessions.length === 0
        ? `<p style="font-size:13px; color:var(--text-muted);">No sessions added yet.</p>`
        : sessions
            .map(
              (s) => `
            <div class="agenda-item" style="justify-content:space-between; align-items:center;">
              <div style="display:flex; gap:12px; align-items:flex-start; flex:1; min-width:0;">
                <span class="agenda-time">${formatTime12h(s.start_time)}${s.end_time ? `–${formatTime12h(s.end_time)}` : ""}</span>
                <div style="min-width:0;">
                  <div style="font-weight:600; font-size:13.5px;">${escapeHtml(s.title)}</div>
                  <div style="font-size:12px; color:var(--text-muted);">${escapeHtml(s.track || "Main Stage")}${s.speaker_name ? ` • ${escapeHtml(s.speaker_name)}` : ""}</div>
                </div>
              </div>
              <button type="button" class="btn-icon-sm danger" title="Remove session" onclick="deleteEventSession(${s.session_id})">${ICONS.trash}</button>
            </div>
          `
            )
            .join("");

    spkList.innerHTML =
      speakers.length === 0
        ? `<p style="font-size:13px; color:var(--text-muted);">No speakers added yet.</p>`
        : speakers
            .map(
              (sp) => `
            <div class="speaker-card" style="justify-content:space-between; align-items:center;">
              <div style="display:flex; gap:12px; align-items:flex-start; flex:1; min-width:0;">
                <div class="speaker-avatar">${getInitials(sp.name)}</div>
                <div style="min-width:0;">
                  <div style="font-weight:600; font-size:13.5px;">${escapeHtml(sp.name)}</div>
                  <div style="font-size:12px; color:var(--text-muted);">${escapeHtml([sp.role_title, sp.organization].filter(Boolean).join(" • ") || "Speaker")}</div>
                </div>
              </div>
              <button type="button" class="btn-icon-sm danger" title="Remove speaker" onclick="deleteEventSpeaker(${sp.speaker_id})">${ICONS.trash}</button>
            </div>
          `
            )
            .join("");
  } catch (err) {
    console.error("Load admin program failed:", err);
  }
}

function initProgramBuilder() {
  const selectEl = document.getElementById("programEventSelect");
  selectEl?.addEventListener("change", () => loadAdminProgram(selectEl.value));

  document.getElementById("sessionForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const eventId = selectEl?.value;
    if (!eventId) return setInlineMessage("sessionFormMsg", "Please select an event first.", "error");

    const btn = document.getElementById("sessionSubmitBtn");
    const orig = btn.textContent;
    btn.disabled = true;
    btn.textContent = "Adding...";
    try {
      const res = await adminFetch(`/events/${eventId}/sessions`, {
        method: "POST",
        body: JSON.stringify({
          start_time: document.getElementById("sessionStart").value,
          end_time: document.getElementById("sessionEnd").value,
          title: document.getElementById("sessionTitle").value.trim(),
          speaker_name: document.getElementById("sessionSpeaker").value.trim(),
          track: document.getElementById("sessionTrack").value.trim() || "Main Stage"
        })
      });
      const result = await res.json();
      if (res.ok && result.success) {
        document.getElementById("sessionForm").reset();
        document.getElementById("sessionTrack").value = "Main Stage";
        setInlineMessage("sessionFormMsg", "Session added to event agenda.", "success", 4000);
        showToast("Session added", "Live on the public event page.", "success");
        await loadAdminProgram(eventId);
      } else {
        setInlineMessage("sessionFormMsg", result.error || "Could not add session.", "error");
      }
    } finally {
      btn.disabled = false;
      btn.textContent = orig;
    }
  });

  document.getElementById("speakerForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const eventId = selectEl?.value;
    if (!eventId) return setInlineMessage("speakerFormMsg", "Please select an event first.", "error");

    const btn = document.getElementById("speakerSubmitBtn");
    const orig = btn.textContent;
    btn.disabled = true;
    btn.textContent = "Adding...";
    try {
      const res = await adminFetch(`/events/${eventId}/speakers`, {
        method: "POST",
        body: JSON.stringify({
          name: document.getElementById("speakerName").value.trim(),
          role_title: document.getElementById("speakerRole").value.trim(),
          organization: document.getElementById("speakerOrg").value.trim(),
          bio: document.getElementById("speakerBio").value.trim()
        })
      });
      const result = await res.json();
      if (res.ok && result.success) {
        document.getElementById("speakerForm").reset();
        setInlineMessage("speakerFormMsg", "Speaker added to event lineup.", "success", 4000);
        showToast("Speaker added", "Live on the public event page.", "success");
        await loadAdminProgram(eventId);
      } else {
        setInlineMessage("speakerFormMsg", result.error || "Could not add speaker.", "error");
      }
    } finally {
      btn.disabled = false;
      btn.textContent = orig;
    }
  });
}

window.deleteEventSession = async function (sessionId) {
  const res = await adminFetch(`/sessions/${sessionId}`, { method: "DELETE" });
  if (res.ok) {
    showToast("Session removed", "", "success");
    const evId = document.getElementById("programEventSelect")?.value;
    if (evId) loadAdminProgram(evId);
  }
};

window.deleteEventSpeaker = async function (speakerId) {
  const res = await adminFetch(`/speakers/${speakerId}`, { method: "DELETE" });
  if (res.ok) {
    showToast("Speaker removed", "", "success");
    const evId = document.getElementById("programEventSelect")?.value;
    if (evId) loadAdminProgram(evId);
  }
};

window.promoteWaitlistAttendee = async function (regId) {
  const res = await adminFetch(`/registrations/${regId}/promote`, { method: "POST" });
  const result = await res.json();
  if (res.ok && result.success) {
    setInlineMessage("adminGlobalBanner", "Waitlisted attendee promoted to Confirmed.", "success", 5000);
    showToast("Attendee promoted", "Seat confirmed and notification sent.", "success");
    await refreshAdminData();
    if (adminState.openRosterEventId) renderRosterModalBody(adminState.openRosterEventId);
  } else {
    showToast("Promotion failed", result.error || "Could not promote attendee.", "error");
  }
};

function parseCsvText(text) {
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];
  const parseLine = (line) => {
    const out = [];
    let cur = "";
    let inQ = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQ && line[i + 1] === '"') { cur += '"'; i++; }
        else inQ = !inQ;
      } else if (ch === "," && !inQ) {
        out.push(cur.trim());
        cur = "";
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  };

  const headers = parseLine(lines[0]).map((h) => h.toLowerCase().replace(/\s+/g, "_"));
  return lines.slice(1).map((line) => {
    const cols = parseLine(line);
    const obj = {};
    headers.forEach((h, i) => (obj[h] = cols[i] || ""));
    return {
      name: obj.name || obj.full_name || "",
      email: obj.email || "",
      uid: obj.uid || obj.id || "",
      college: obj.college || obj.organization || "",
      phone: obj.phone || "",
      user_type: obj.user_type || obj.role || "student"
    };
  });
}

function initBulkCsvImport() {
  let parsedRows = [];
  const openBtn = document.getElementById("openImportCsvBtn");
  const fileInput = document.getElementById("importCsvFile");
  const previewEl = document.getElementById("importCsvPreview");
  const form = document.getElementById("importCsvForm");

  openBtn?.addEventListener("click", () => {
    parsedRows = [];
    if (fileInput) fileInput.value = "";
    if (previewEl) previewEl.textContent = "No file loaded yet.";
    openModal("importCsvModal");
  });

  document.getElementById("downloadSampleCsvBtn")?.addEventListener("click", () => {
    exportToCsv(
      "eventnexus-sample-import.csv",
      ["name", "email", "uid", "college", "phone", "user_type"],
      [
        ["Aarav Sharma", "aarav.sharma@university.edu", "24BCY70101", "Chandigarh University", "9876543210", "student"],
        ["Meera Nair", "meera.nair@ascentcircle.io", "AC-204", "Ascent Circle", "9811223344", "professional"]
      ]
    );
  });

  fileInput?.addEventListener("change", async () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    const text = await file.text();
    parsedRows = parseCsvText(text);
    if (previewEl) {
      previewEl.textContent = parsedRows.length > 0
        ? `Ready to import ${parsedRows.length} attendee rows from ${file.name}.`
        : "No valid data rows detected below the CSV header.";
    }
  });

  form?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const eventId = document.getElementById("importCsvEventId")?.value;
    if (!eventId) return setInlineMessage("importCsvMsg", "Please choose a target event.", "error");
    if (parsedRows.length === 0) return setInlineMessage("importCsvMsg", "Please upload a CSV with at least one attendee row.", "error");

    const btn = document.getElementById("importCsvSubmitBtn");
    const orig = btn.textContent;
    btn.disabled = true;
    btn.innerHTML = `<span class="spinner"></span> Importing...`;
    try {
      const res = await adminFetch(`/events/${eventId}/import-attendees`, {
        method: "POST",
        body: JSON.stringify({ attendees: parsedRows })
      });
      const result = await res.json();
      if (res.ok && result.success) {
        const msg = `Imported ${result.imported} attendees (${result.waitlisted} waitlisted, ${result.skipped} skipped).`;
        setInlineMessage("importCsvMsg", msg, "success");
        setInlineMessage("adminGlobalBanner", msg, "success", 7000);
        showToast("Bulk import complete", msg, "success");
        await refreshAdminData();
      } else {
        setInlineMessage("importCsvMsg", result.error || "Import failed.", "error");
      }
    } catch {
      setInlineMessage("importCsvMsg", "Server error during CSV import.", "error");
    } finally {
      btn.disabled = false;
      btn.textContent = orig;
    }
  });
}

/* ==========================================================================
   V8 PUBLIC PORTAL: MOBILE NAV, PHOTO LIGHTBOX, FAQ ACCORDION, SUPPORT & NEWSLETTER
   ========================================================================== */
function initPublicPortalShowcase() {
  const healthLink = document.getElementById("supportHealthLink");
  if (healthLink) healthLink.href = `${API_BASE}/health`;
  const adminHealthLink = document.getElementById("footerSystemStatusLink");
  if (adminHealthLink) adminHealthLink.href = `${API_BASE}/health`;

  // Load live Sitewide Announcement / Maintenance Banner from Platform Control
  if (document.body.dataset.page !== "admin") {
    fetch(`${API_BASE}/platform/settings`)
      .then((r) => (r.ok ? r.json() : null))
      .then((cfg) => {
        if (!cfg) return;
        const text = cfg.maintenance_mode
          ? cfg.maintenance_message || "EventNexus is undergoing scheduled maintenance."
          : cfg.site_banner_enabled && cfg.site_banner_text
          ? cfg.site_banner_text
          : "";
        if (!text) return;
        const tone = cfg.maintenance_mode ? "warning" : cfg.site_banner_tone || "info";
        const bar = document.createElement("div");
        bar.className = `site-global-banner ${tone}`;
        bar.innerHTML = `<span>${escapeHtml(text)}</span>`;
        const header = document.querySelector("header.top-nav");
        if (header) header.insertAdjacentElement("afterend", bar);
        else document.body.prepend(bar);
      })
      .catch(() => {});
  }

  // 1. Mobile Header Navigation Drawer
  const mobBtn = document.getElementById("mobilePublicMenuBtn");
  const mobNav = document.getElementById("mobilePublicNav");
  if (mobBtn && mobNav) {
    mobBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const open = mobNav.classList.toggle("open");
      mobBtn.setAttribute("aria-expanded", String(open));
    });
    mobNav.querySelectorAll("a, button").forEach((link) => {
      link.addEventListener("click", () => {
        mobNav.classList.remove("open");
        mobBtn.setAttribute("aria-expanded", "false");
      });
    });
    document.addEventListener("click", (e) => {
      if (!mobNav.contains(e.target) && !mobBtn.contains(e.target)) {
        mobNav.classList.remove("open");
        mobBtn.setAttribute("aria-expanded", "false");
      }
    });
  }

  // 2. Photo Gallery Filters + Full-Screen Lightbox
  const galleryTiles = Array.from(document.querySelectorAll("#eventGalleryGrid .gallery-tile"));
  const lightbox = document.getElementById("photoLightbox");
  const lbImg = document.getElementById("lightboxImg");
  const lbTitle = document.getElementById("lightboxTitle");
  const lbDesc = document.getElementById("lightboxDesc");
  const lbCounter = document.getElementById("lightboxCounter");
  let activePhotoIdx = 0;

  const photos = galleryTiles.map((tile) => ({
    src: tile.querySelector("img")?.getAttribute("src") || "",
    alt: tile.querySelector("img")?.getAttribute("alt") || "",
    title: tile.querySelector(".gallery-caption h3")?.textContent || "EventNexus Moment",
    desc: tile.querySelector(".gallery-caption p")?.textContent || ""
  }));

  function renderLightbox(idx) {
    if (!lightbox || photos.length === 0) return;
    activePhotoIdx = (idx + photos.length) % photos.length;
    const item = photos[activePhotoIdx];
    if (lbImg) {
      lbImg.src = item.src;
      lbImg.alt = item.alt;
    }
    if (lbTitle) lbTitle.textContent = item.title;
    if (lbDesc) lbDesc.textContent = item.desc;
    if (lbCounter) lbCounter.textContent = `${activePhotoIdx + 1} / ${photos.length}`;
    lightbox.classList.add("open");
    document.body.style.overflow = "hidden";
  }

  function closeLightbox() {
    if (!lightbox) return;
    lightbox.classList.remove("open");
    document.body.style.overflow = "";
  }

  galleryTiles.forEach((tile, idx) => {
    tile.addEventListener("click", () => renderLightbox(idx));
    tile.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        renderLightbox(idx);
      }
    });
  });

  document.getElementById("lightboxCloseBtn")?.addEventListener("click", closeLightbox);
  document.getElementById("lightboxPrevBtn")?.addEventListener("click", () => renderLightbox(activePhotoIdx - 1));
  document.getElementById("lightboxNextBtn")?.addEventListener("click", () => renderLightbox(activePhotoIdx + 1));
  lightbox?.addEventListener("click", (e) => {
    if (e.target === lightbox) closeLightbox();
  });
  document.addEventListener("keydown", (e) => {
    if (!lightbox?.classList.contains("open")) return;
    if (e.key === "Escape") closeLightbox();
    if (e.key === "ArrowLeft") renderLightbox(activePhotoIdx - 1);
    if (e.key === "ArrowRight") renderLightbox(activePhotoIdx + 1);
  });

  document.querySelectorAll("[data-gallery-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const cat = btn.dataset.galleryFilter;
      document.querySelectorAll("[data-gallery-filter]").forEach((b) => b.classList.toggle("active", b === btn));
      galleryTiles.forEach((tile) => {
        tile.classList.toggle("hidden", cat !== "all" && tile.dataset.galleryCat !== cat);
      });
    });
  });

  // 3. Interactive FAQ Accordion & Category Filters
  const faqItems = Array.from(document.querySelectorAll("#faqAccordion .faq-item"));
  faqItems.forEach((item) => {
    const trigger = item.querySelector(".faq-trigger");
    if (!trigger) return;
    trigger.addEventListener("click", () => {
      const willOpen = !item.classList.contains("open");
      faqItems.forEach((other) => {
        other.classList.remove("open");
        other.querySelector(".faq-trigger")?.setAttribute("aria-expanded", "false");
      });
      if (willOpen) {
        item.classList.add("open");
        trigger.setAttribute("aria-expanded", "true");
      }
    });
  });

  document.querySelectorAll("[data-faq-cat]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const cat = btn.dataset.faqCat;
      document.querySelectorAll("[data-faq-cat]").forEach((b) => b.classList.toggle("active", b === btn));
      let openedFirst = false;
      faqItems.forEach((item) => {
        const match = cat === "all" || item.dataset.faqGroup === cat;
        item.classList.toggle("hidden", !match);
        item.classList.remove("open");
        item.querySelector(".faq-trigger")?.setAttribute("aria-expanded", "false");
        if (match && !openedFirst) {
          item.classList.add("open");
          item.querySelector(".faq-trigger")?.setAttribute("aria-expanded", "true");
          openedFirst = true;
        }
      });
    });
  });

  // 4. Support Ticket Form -> POST /api/support
  const supForm = document.getElementById("supportTicketForm");
  if (supForm) {
    supForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      clearInlineMessage("supportFormMsg");
      const btn = document.getElementById("supSubmitBtn");
      const orig = btn.textContent;
      btn.disabled = true;
      btn.innerHTML = `<span class="spinner"></span> Sending...`;
      try {
        const res = await fetch(`${API_BASE}/support`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: document.getElementById("supName").value.trim(),
            email: document.getElementById("supEmail").value.trim(),
            category: document.getElementById("supCategory").value,
            reference_code: document.getElementById("supRef").value.trim(),
            message: document.getElementById("supMessage").value.trim()
          })
        });
        const data = await res.json();
        if (res.ok && data.success) {
          supForm.reset();
          setInlineMessage("supportFormMsg", data.message || `Ticket ${data.ticket_ref} received!`, "success");
          showToast("Support ticket created", `Reference ID: ${data.ticket_ref}`, "success");
        } else {
          setInlineMessage("supportFormMsg", data.error || "Could not send support request.", "error");
        }
      } catch {
        setInlineMessage("supportFormMsg", "Unable to reach EventNexus server. Please email ascentcircle.official@gmail.com or call +91 8708083952.", "error");
      } finally {
        btn.disabled = false;
        btn.textContent = orig;
      }
    });
  }

  // 5. Footer Event Alerts Subscription -> POST /api/newsletter
  const nlForm = document.getElementById("footerNewsletterForm");
  if (nlForm) {
    nlForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      clearInlineMessage("footerNewsletterMsg");
      const btn = document.getElementById("footerNewsletterBtn");
      const orig = btn.textContent;
      btn.disabled = true;
      btn.textContent = "Joining...";
      try {
        const res = await fetch(`${API_BASE}/newsletter`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: document.getElementById("footerNewsletterEmail").value.trim() })
        });
        const data = await res.json();
        if (res.ok && data.success) {
          nlForm.reset();
          setInlineMessage("footerNewsletterMsg", data.message || "Subscribed!", "success", 6000);
          showToast("Subscribed", "You're on the EventNexus event alert list.", "success");
        } else {
          setInlineMessage("footerNewsletterMsg", data.error || "Please enter a valid email.", "error");
        }
      } catch {
        setInlineMessage("footerNewsletterMsg", "Unable to connect right now.", "error");
      } finally {
        btn.disabled = false;
        btn.textContent = orig;
      }
    });
  }
}

/* ==========================================================================
   BOOTSTRAP
   ========================================================================== */
document.addEventListener("DOMContentLoaded", () => {
  initTheme();
  bindGlobalModalDismiss();
  initPublicPortalShowcase();
  const page = document.body.dataset.page;
  if (page === "portal") initPortalPage();
  if (page === "event-detail") initEventDetailPage();
  if (page === "booking") initBookingPage();
  if (page === "admin") initAdminPage();
});
