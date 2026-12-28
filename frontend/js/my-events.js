(() => {
  "use strict";

  const API_BASE = (() => {
    const override = window.EVENTNEXUS_API_BASE || window.EVENTRA_API_BASE;
    if (typeof override === "string" && override) return override.replace(/\/$/, "");
    const { protocol, hostname, port } = window.location;
    if (protocol === "file:") return "http://localhost:2000/api";
    if ((hostname === "localhost" || hostname === "127.0.0.1") && port && port !== "2000") {
      return `http://${hostname}:2000/api`;
    }
    return "/api";
  })();

  const STORAGE_EMAIL_KEY = "eventnexus_my_email";
  const PUBLIC_ORIGIN = API_BASE.replace(/\/api\/?$/, "");
  const DEFAULT_UPI_ID = "harshvats4140@oksbi";
  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

  const state = {
    query: "",
    queryType: "email",
    resolvedEmail: "",
    participantName: "",
    upiId: DEFAULT_UPI_ID,
    passes: [],
    filter: "all",
    search: "",
    expandedQrCodes: new Set()
  };

  const $ = (id) => document.getElementById(id);

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, (ch) => (
      { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]
    ));
  }

  function showToast(title, message, type = "info") {
    const container = $("toastContainer");
    if (!container) return;
    const toast = document.createElement("div");
    toast.className = `toast ${type}`;
    toast.innerHTML = `<div class="toast-content"><div class="toast-title">${escapeHtml(title)}</div><div class="toast-msg">${escapeHtml(message)}</div></div>`;
    container.appendChild(toast);
    setTimeout(() => {
      toast.style.opacity = "0";
      toast.style.transform = "translateY(8px)";
      setTimeout(() => toast.remove(), 220);
    }, 3600);
  }

  function setStatus(message, type = "") {
    const el = $("myEventsStatusMsg");
    if (!el) return;
    if (!message) {
      el.className = "form-alert";
      el.textContent = "";
      return;
    }
    el.className = `form-alert show ${type || "info"}`;
    el.textContent = message;
  }

  function parseEventDate(dateStr) {
    if (!dateStr) return null;
    const m = String(dateStr).trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    const d = new Date(dateStr);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  function getEventTimingState(dateStr) {
    const d = parseEventDate(dateStr);
    if (!d) return "upcoming";
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    d.setHours(0, 0, 0, 0);
    if (d.getTime() === today.getTime()) return "today";
    return d > today ? "upcoming" : "past";
  }

  function formatDateLong(dateStr, timeStr) {
    const d = parseEventDate(dateStr);
    if (!d) return String(dateStr || "TBD");
    const datePart = d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric" });
    if (!timeStr) return datePart;
    const [hRaw, minRaw] = String(timeStr).split(":");
    const h = Number(hRaw);
    const min = Number(minRaw || 0);
    if (Number.isNaN(h)) return `${datePart} • ${timeStr}`;
    const suffix = h >= 12 ? "PM" : "AM";
    const h12 = h % 12 || 12;
    return `${datePart} • ${h12}:${String(min).padStart(2, "0")} ${suffix}`;
  }

  function getMonthDay(dateStr) {
    const d = parseEventDate(dateStr);
    if (!d) return { month: "TBD", day: "--" };
    return {
      month: d.toLocaleDateString(undefined, { month: "short" }).toUpperCase(),
      day: String(d.getDate()).padStart(2, "0")
    };
  }

  function formatFee(amount) {
    const n = Number(amount || 0);
    return n > 0 ? `INR ${n.toFixed(2)}` : "Free";
  }

  function buildUpiPayUri(amount, eventName, upiId = DEFAULT_UPI_ID) {
    const amt = Number(amount || 0);
    const params = new URLSearchParams({
      pa: upiId || DEFAULT_UPI_ID,
      pn: "EventNexus - Ascent Circle",
      cu: "INR",
      tn: `Event Registration - ${String(eventName || "Event").slice(0, 42)}`
    });
    if (amt > 0) params.set("am", amt.toFixed(2));
    return `upi://pay?${params.toString()}`;
  }

  function needsPaymentAction(p) {
    return Number(p.fee_amount || 0) > 0 && p.status !== "waitlisted" && p.payment_status !== "paid";
  }

  function isCertReady(p) {
    return Number(p.certificate_released || 0) === 1 && p.status !== "waitlisted";
  }

  function downloadIcs(p) {
    const d = parseEventDate(p.event_date) || new Date();
    const parts = String(p.event_time || "10:00").split(":");
    const start = new Date(d.getFullYear(), d.getMonth(), d.getDate(), Number(parts[0]) || 10, Number(parts[1]) || 0);
    const end = new Date(start.getTime() + 2 * 60 * 60 * 1000);
    const fmt = (dt) => dt.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
    const safe = (s) => String(s || "").replace(/\r?\n/g, "\\n").replace(/([,;])/g, "\\$1");
    const ics = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//EventNexus//Ascent Circle//EN",
      "BEGIN:VEVENT",
      `UID:${p.pass_code}@eventnexus`,
      `DTSTAMP:${fmt(new Date())}`,
      `DTSTART:${fmt(start)}`,
      `DTEND:${fmt(end)}`,
      `SUMMARY:${safe(p.event_name)}`,
      `LOCATION:${safe(p.location)}`,
      `DESCRIPTION:${safe(`Pass Code: ${p.pass_code}\\nOrganizer: ${p.club_name || "EventNexus"}`)}`,
      "END:VEVENT",
      "END:VCALENDAR"
    ].join("\r\n");
    const url = URL.createObjectURL(new Blob([ics], { type: "text/calendar;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${String(p.event_name || "event").toLowerCase().replace(/[^a-z0-9]+/g, "-")}.ics`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  async function copyText(text, label) {
    try {
      await navigator.clipboard.writeText(text);
      showToast("Copied", `${label} copied to clipboard.`, "success");
    } catch {
      showToast(label, text, "info");
    }
  }

  function initThemeAndMobileNav() {
    const sunSvg = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"></circle><path d="M12 2v2"></path><path d="M12 20v2"></path><path d="m4.93 4.93 1.41 1.41"></path><path d="m17.66 17.66 1.41 1.41"></path><path d="M2 12h2"></path><path d="M20 12h2"></path><path d="m6.34 17.66-1.41 1.41"></path><path d="m19.07 4.93-1.41 1.41"></path></svg>`;
    const moonSvg = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"></path></svg>`;

    const applyTheme = (theme) => {
      document.documentElement.setAttribute("data-theme", theme);
      document.querySelectorAll("[data-theme-toggle]").forEach((btn) => {
        btn.innerHTML = theme === "dark" ? sunSvg : moonSvg;
        btn.setAttribute("aria-label", theme === "dark" ? "Switch to light mode" : "Switch to dark mode");
      });
    };

    const saved = (() => { try { return localStorage.getItem("eventnexus_theme"); } catch { return null; } })();
    const prefersDark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
    applyTheme(saved || (prefersDark ? "dark" : "light"));

    document.querySelectorAll("[data-theme-toggle]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
        try { localStorage.setItem("eventnexus_theme", next); } catch {}
        applyTheme(next);
      });
    });

    const menuBtn = $("mobilePublicMenuBtn");
    const drawer = $("mobilePublicNav");
    if (menuBtn && drawer) {
      menuBtn.addEventListener("click", () => {
        const open = drawer.classList.toggle("open");
        menuBtn.setAttribute("aria-expanded", String(open));
      });
    }
  }

  function renderUpiCardSection(p) {
    const feeVal = Number(p.fee_amount || 0);
    if (feeVal <= 0 || p.status === "waitlisted") return "";

    const upi = state.upiId || DEFAULT_UPI_ID;
    const status = p.payment_status || "pending";
    const ref = p.payment_reference || "";

    if (status === "paid") {
      return `
        <div class="my-event-payment-strip paid">
          <div class="my-event-payment-strip-head">
            <span class="badge badge-success">Payment Verified</span>
            <strong>${escapeHtml(formatFee(feeVal))} paid</strong>
            ${ref ? `<span class="mono" style="font-size:12px; color:var(--text-secondary);">Ref: ${escapeHtml(ref)}</span>` : ""}
          </div>
        </div>
      `;
    }

    const isPendingApproval = status === "pending_verification";
    const isRejected = status === "rejected";
    const qrSvg = window.EventNexusQR ? window.EventNexusQR.renderQRSvg(buildUpiPayUri(feeVal, p.event_name, upi), 92) : "";
    const toneClass = isRejected ? "rejected" : isPendingApproval ? "pending-review" : "action-needed";
    const title = isRejected
      ? "Payment Verification Rejected — Resubmit Transaction ID"
      : isPendingApproval
      ? "Payment Submitted — Awaiting Organizer Approval"
      : "Payment Reminder — Complete UPI Payment to Verify Seat";
    const desc = isRejected
      ? `Your previous Transaction ID${ref ? ` (${ref})` : ""} could not be matched. Please pay ${formatFee(feeVal)} to ${upi} and enter the correct 12-digit UPI UTR / Transaction ID.`
      : isPendingApproval
      ? `We received Transaction ID "${ref || "submitted"}". Your seat will show as Verified & Paid as soon as the organizer approves it.`
      : `Please pay ${formatFee(feeVal)} via any UPI app to ${upi}, then submit your UPI Transaction ID / UTR below. Verification completes only after organizer approval.`;

    return `
      <div class="my-event-payment-box ${toneClass}">
        <div class="my-event-payment-top">
          <div class="my-event-payment-copy">
            <strong>${escapeHtml(title)}</strong>
            <p>${escapeHtml(desc)}</p>
            <div class="my-event-upi-row">
              <span class="my-event-upi-chip mono">${escapeHtml(upi)}</span>
              <button type="button" class="btn btn-secondary btn-xs" data-copy-upi="${escapeHtml(upi)}">Copy UPI ID</button>
              <span class="my-event-upi-amt mono">${escapeHtml(formatFee(feeVal))}</span>
            </div>
          </div>
          ${qrSvg ? `<div class="my-event-upi-qr" title="Scan with any UPI app">${qrSvg}<span>Scan to Pay</span></div>` : ""}
        </div>
        <form class="my-event-upi-form" data-upi-form="${escapeHtml(p.pass_code)}">
          <input type="text" class="input-control mono" name="txn_id" value="${escapeHtml(ref)}" placeholder="Enter UPI Transaction ID / 12-digit UTR" minlength="6" maxlength="64" required>
          <button type="submit" class="btn btn-primary btn-sm">${isPendingApproval ? "Update UTR" : "Submit for Verification"}</button>
        </form>
        <div class="my-event-upi-msg" data-upi-msg="${escapeHtml(p.pass_code)}"></div>
      </div>
    `;
  }

  function renderCards() {
    const listEl = $("myEventsList");
    const passes = state.passes;

    const total = passes.length;
    const upcomingCount = passes.filter((p) => getEventTimingState(p.event_date) !== "past").length;
    const pastCount = passes.filter((p) => getEventTimingState(p.event_date) === "past").length;
    const paymentCount = passes.filter(needsPaymentAction).length;
    const certsCount = passes.filter(isCertReady).length;

    $("kpiTotalEvents").textContent = String(total);
    $("kpiUpcomingEvents").textContent = String(upcomingCount);
    $("kpiPendingPayments").textContent = String(paymentCount);
    $("kpiCertsReady").textContent = String(certsCount);

    $("countAll").textContent = String(total);
    $("countUpcoming").textContent = String(upcomingCount);
    $("countPast").textContent = String(pastCount);
    $("countPayment").textContent = String(paymentCount);
    $("countCerts").textContent = String(certsCount);

    $("kpiPaymentCard")?.classList.toggle("warn", paymentCount > 0);
    $("kpiCertCard")?.classList.toggle("good", certsCount > 0);

    const noticeEl = $("myEventsPaymentNotice");
    if (noticeEl) {
      if (paymentCount > 0) {
        noticeEl.hidden = false;
        noticeEl.innerHTML = `
          <div>
            <strong>Action needed: ${paymentCount} ${paymentCount === 1 ? "event has" : "events have"} an unverified payment</strong>
            <p>Pay to <code class="mono">${escapeHtml(state.upiId)}</code> and submit your UPI Transaction ID / UTR below. Your registration is verified once the organizer approves it.</p>
          </div>
          <button type="button" class="btn btn-secondary btn-sm" id="jumpToPendingPaymentsBtn">Show Pending Payments</button>
        `;
        $("jumpToPendingPaymentsBtn")?.addEventListener("click", () => {
          state.filter = "payment";
          syncFilterPills();
          renderCards();
        });
      } else {
        noticeEl.hidden = true;
      }
    }

    const q = state.search.trim().toLowerCase();
    const filtered = passes.filter((p) => {
      if (state.filter === "upcoming" && getEventTimingState(p.event_date) === "past") return false;
      if (state.filter === "past" && getEventTimingState(p.event_date) !== "past") return false;
      if (state.filter === "payment" && !needsPaymentAction(p)) return false;
      if (state.filter === "certificates" && !isCertReady(p)) return false;
      if (q) {
        const hay = `${p.event_name || ""} ${p.location || ""} ${p.club_name || ""} ${p.category || ""} ${p.pass_code || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (!passes.length) {
      listEl.innerHTML = `
        <div class="my-events-empty-state">
          <div class="my-events-empty-icon" aria-hidden="true">
            <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
              <rect x="3" y="4" width="18" height="18" rx="2"></rect>
              <line x1="16" y1="2" x2="16" y2="6"></line>
              <line x1="8" y1="2" x2="8" y2="6"></line>
              <line x1="3" y1="10" x2="21" y2="10"></line>
            </svg>
          </div>
          <h2>No registered events found</h2>
          <p>We couldn't find any registrations for <strong>${escapeHtml(state.query)}</strong>. Double-check the email address you used when registering, or explore upcoming events.</p>
          <div style="display:flex; gap:10px; justify-content:center; flex-wrap:wrap; margin-top:16px;">
            <a href="index.html#events-directory" class="btn btn-primary">Explore Upcoming Events</a>
          </div>
        </div>
      `;
      return;
    }

    if (!filtered.length) {
      listEl.innerHTML = `
        <div class="my-events-empty-state compact">
          <h3>No events match this filter</h3>
          <p>Try switching back to <strong>All</strong> or clearing your search query.</p>
          <button type="button" class="btn btn-secondary btn-sm" id="resetMyEventsFilterBtn" style="margin-top:10px;">Show All My Events</button>
        </div>
      `;
      $("resetMyEventsFilterBtn")?.addEventListener("click", () => {
        state.filter = "all";
        state.search = "";
        if ($("myEventsFilterSearch")) $("myEventsFilterSearch").value = "";
        syncFilterPills();
        renderCards();
      });
      return;
    }

    listEl.innerHTML = filtered.map((p) => {
      const timing = getEventTimingState(p.event_date);
      const { month, day } = getMonthDay(p.event_date);
      const isWaitlist = p.status === "waitlisted";
      const isCheckedIn = Number(p.checked_in) === 1;
      const certOpen = isCertReady(p);
      const feeNum = Number(p.fee_amount || 0);
      const qrExpanded = state.expandedQrCodes.has(p.pass_code);
      const entryQrSvg = qrExpanded && window.EventNexusQR
        ? window.EventNexusQR.renderQRSvg(p.pass_code, 160)
        : "";

      const timingBadge = timing === "today"
        ? `<span class="badge badge-accent">Happening Today</span>`
        : timing === "upcoming"
        ? `<span class="badge badge-success">Upcoming</span>`
        : `<span class="badge badge-neutral">Ended</span>`;

      const seatBadge = isCheckedIn
        ? `<span class="badge badge-success">Checked In</span>`
        : isWaitlist
        ? `<span class="badge badge-warning">Waitlisted</span>`
        : `<span class="badge badge-accent">Confirmed Seat</span>`;

      const payBadge = feeNum <= 0
        ? `<span class="badge badge-neutral">Free</span>`
        : p.payment_status === "paid"
        ? `<span class="badge badge-success">Paid &amp; Verified</span>`
        : p.payment_status === "pending_verification"
        ? `<span class="badge badge-warning">Awaiting Approval</span>`
        : p.payment_status === "rejected"
        ? `<span class="badge badge-danger">Payment Rejected</span>`
        : `<span class="badge badge-warning">Payment Unverified</span>`;

      const organizerLink = p.club_slug
        ? `<a href="${PUBLIC_ORIGIN}/c/${encodeURIComponent(p.club_slug)}" class="my-event-org-link">${escapeHtml(p.club_name || "EventNexus")}</a>`
        : `<span>${escapeHtml(p.club_name || "Ascent Circle")}</span>`;

      const canCancel = !isCheckedIn && timing !== "past";

      return `
        <article class="my-event-card ${timing === "past" ? "is-past" : ""}" data-pass-card="${escapeHtml(p.pass_code)}">
          <div class="my-event-card-main">
            <div class="my-event-date-box">
              <span class="my-event-date-month">${escapeHtml(month)}</span>
              <strong class="my-event-date-day">${escapeHtml(day)}</strong>
            </div>

            <div class="my-event-card-body">
              <div class="my-event-badges">
                ${timingBadge}
                ${seatBadge}
                ${payBadge}
                ${p.category ? `<span class="badge badge-neutral">${escapeHtml(p.category)}</span>` : ""}
              </div>

              <h2 class="my-event-title">
                <a href="events.html?id=${Number(p.event_id)}">${escapeHtml(p.event_name)}</a>
              </h2>

              <div class="my-event-meta-grid">
                <div><span>When</span><strong>${escapeHtml(formatDateLong(p.event_date, p.event_time))}</strong></div>
                <div><span>Venue</span><strong>${escapeHtml(p.location || "TBD")}</strong></div>
                <div><span>Organizer</span><strong>${organizerLink}</strong></div>
                <div>
                  <span>Pass Code</span>
                  <div class="my-event-code-row">
                    <code class="mono">${escapeHtml(p.pass_code)}</code>
                    <button type="button" class="btn-link-xs" data-copy-code="${escapeHtml(p.pass_code)}">Copy</button>
                  </div>
                </div>
              </div>

              ${p.tier_name ? `<div class="my-event-tier-pill">Ticket tier: <strong>${escapeHtml(p.tier_name)}</strong></div>` : ""}
            </div>
          </div>

          ${renderUpiCardSection(p)}

          <div class="my-event-qr-drawer" data-qr-drawer="${escapeHtml(p.pass_code)}" ${qrExpanded ? "" : "hidden"}>
            <div class="my-event-qr-box">
              <div class="my-event-qr-svg" data-qr-slot="${escapeHtml(p.pass_code)}">${entryQrSvg}</div>
              <div class="my-event-qr-details">
                <span class="section-kicker">ENTRY CHECK-IN PASS</span>
                <h3>${escapeHtml(p.name || state.participantName || "Participant")}</h3>
                <p>Show this QR code at the venue desk for instant check-in.</p>
                <div class="mono my-event-qr-code-val">${escapeHtml(p.pass_code)}</div>
              </div>
            </div>
          </div>

          <div class="my-event-actions">
            <button type="button" class="btn ${qrExpanded ? "btn-dark" : "btn-primary"} btn-sm" data-toggle-qr="${escapeHtml(p.pass_code)}">
              ${qrExpanded ? "Hide Entry QR" : "Show Entry QR"}
            </button>
            <a href="events.html?id=${Number(p.event_id)}" class="btn btn-secondary btn-sm">Event Page</a>
            ${!isWaitlist ? `<a href="${API_BASE}/participant-id-card?pass_code=${encodeURIComponent(p.pass_code)}" target="_blank" rel="noopener" class="btn btn-secondary btn-sm">ID Card PDF</a>` : ""}
            ${!isWaitlist && feeNum > 0 ? `<a href="${API_BASE}/invoice?pass_code=${encodeURIComponent(p.pass_code)}" target="_blank" rel="noopener" class="btn btn-secondary btn-sm">Invoice PDF</a>` : ""}
            ${certOpen
              ? `<a href="${API_BASE}/certificate?pass_code=${encodeURIComponent(p.pass_code)}" target="_blank" rel="noopener" class="btn btn-primary btn-sm">Download Certificate</a>`
              : `<span class="my-event-cert-hint">${isWaitlist ? "Waitlist pass" : "Certificate available once organizer releases it"}</span>`
            }
            <button type="button" class="btn btn-ghost btn-sm" data-ics-code="${escapeHtml(p.pass_code)}">Add to Calendar</button>
            ${canCancel ? `<button type="button" class="btn btn-danger-soft btn-sm" data-cancel-code="${escapeHtml(p.pass_code)}" style="margin-left:auto;">Cancel Registration</button>` : ""}
          </div>
        </article>
      `;
    }).join("");
  }

  function syncFilterPills() {
    document.querySelectorAll(".my-events-filter-pills .filter-pill").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.filter === state.filter);
    });
  }

  async function fetchMyEvents(rawInput, { silent = false } = {}) {
    const query = String(rawInput || "").trim();
    if (!query) {
      setStatus("Please enter the email address you used to register.", "error");
      return;
    }

    const isEmail = EMAIL_RE.test(query.toLowerCase());
    const param = isEmail
      ? `email=${encodeURIComponent(query.toLowerCase())}`
      : `code=${encodeURIComponent(query.toUpperCase())}`;

    const btn = $("myEventsSubmitBtn");
    const origLabel = btn ? btn.textContent : "View My Events";
    if (btn) {
      btn.disabled = true;
      btn.textContent = "Loading…";
    }
    if (!silent) setStatus("");

    try {
      const res = await fetch(`${API_BASE}/my-events?${param}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setStatus(data.error || "Please enter a valid registered email address.", "error");
        return;
      }

      state.query = isEmail ? query.toLowerCase() : query.toUpperCase();
      state.queryType = data.query_type || (isEmail ? "email" : "code");
      state.resolvedEmail = data.email || (isEmail ? query.toLowerCase() : "");
      state.participantName = data.participant_name || "";
      state.upiId = data.upi_id || DEFAULT_UPI_ID;
      state.passes = Array.isArray(data.passes) ? data.passes : [];

      if (state.resolvedEmail) {
        try { localStorage.setItem(STORAGE_EMAIL_KEY, state.resolvedEmail); } catch {}
      }

      $("myEventsKpis").hidden = false;
      $("myEventsToolbar").hidden = state.passes.length === 0;
      $("myEventsIdentityBar").hidden = false;
      const label = state.participantName && state.resolvedEmail
        ? `${state.participantName} (${state.resolvedEmail})`
        : (state.resolvedEmail || state.query);
      $("myEventsActiveLabel").textContent = label;

      renderCards();
      if (!silent && state.passes.length > 0) {
        setStatus(`Found ${state.passes.length} registered ${state.passes.length === 1 ? "event" : "events"}.`, "success");
        setTimeout(() => {
          if ($("myEventsStatusMsg")?.classList.contains("success")) setStatus("");
        }, 4000);
      }
    } catch {
      setStatus("We couldn't reach EventNexus right now. Please try again in a moment.", "error");
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = origLabel;
      }
    }
  }

  async function handleCardInteractions(e) {
    const copyUpiBtn = e.target.closest("[data-copy-upi]");
    if (copyUpiBtn) {
      await copyText(copyUpiBtn.dataset.copyUpi, "UPI ID");
      return;
    }

    const copyCodeBtn = e.target.closest("[data-copy-code]");
    if (copyCodeBtn) {
      await copyText(copyCodeBtn.dataset.copyCode, "Pass code");
      return;
    }

    const qrBtn = e.target.closest("[data-toggle-qr]");
    if (qrBtn) {
      const code = qrBtn.dataset.toggleQr;
      if (state.expandedQrCodes.has(code)) state.expandedQrCodes.delete(code);
      else state.expandedQrCodes.add(code);
      renderCards();
      return;
    }

    const icsBtn = e.target.closest("[data-ics-code]");
    if (icsBtn) {
      const pass = state.passes.find((p) => p.pass_code === icsBtn.dataset.icsCode);
      if (pass) {
        downloadIcs(pass);
        showToast("Calendar invite downloaded", `Saved .ics invite for ${pass.event_name}.`, "success");
      }
      return;
    }

    const cancelBtn = e.target.closest("[data-cancel-code]");
    if (cancelBtn) {
      const code = cancelBtn.dataset.cancelCode;
      const pass = state.passes.find((p) => p.pass_code === code);
      if (!pass) return;
      let email = state.resolvedEmail || pass.email || "";
      if (!EMAIL_RE.test(email)) {
        email = window.prompt(`Enter your registered email to cancel "${pass.event_name}":`) || "";
      } else if (!window.confirm(`Cancel your registration for "${pass.event_name}"? Your seat will be released.`)) {
        return;
      }
      if (!EMAIL_RE.test(email.trim())) return;

      cancelBtn.disabled = true;
      cancelBtn.textContent = "Canceling…";
      try {
        const res = await fetch(`${API_BASE}/my-passes/cancel`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: email.trim().toLowerCase(), pass_code: code })
        });
        const result = await res.json().catch(() => ({}));
        if (!res.ok || !result.success) {
          showToast("Could not cancel", result.error || "Please try again.", "error");
          cancelBtn.disabled = false;
          cancelBtn.textContent = "Cancel Registration";
          return;
        }
        showToast("Registration canceled", `Your seat for ${pass.event_name} has been released.`, "success");
        await fetchMyEvents(state.resolvedEmail || state.query, { silent: true });
      } catch {
        showToast("Connection error", "Could not cancel registration right now.", "error");
        cancelBtn.disabled = false;
        cancelBtn.textContent = "Cancel Registration";
      }
    }
  }

  async function handleUpiSubmit(e) {
    const form = e.target.closest("form[data-upi-form]");
    if (!form) return;
    e.preventDefault();
    const passCode = form.dataset.upiForm;
    const input = form.querySelector("input[name='txn_id']");
    const btn = form.querySelector("button[type='submit']");
    const msgEl = form.parentElement?.querySelector(`[data-upi-msg="${CSS.escape(passCode)}"]`);
    const txn = String(input?.value || "").trim();

    if (txn.length < 6) {
      if (msgEl) {
        msgEl.className = "my-event-upi-msg error";
        msgEl.textContent = "Please enter a valid UPI Transaction ID / UTR (at least 6 characters).";
      }
      return;
    }

    const orig = btn.textContent;
    btn.disabled = true;
    btn.textContent = "Submitting…";
    try {
      const res = await fetch(`${API_BASE}/my-passes/submit-payment`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pass_code: passCode, transaction_id: txn })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        if (msgEl) {
          msgEl.className = "my-event-upi-msg error";
          msgEl.textContent = data.error || "Could not submit Transaction ID.";
        }
        return;
      }
      showToast("Transaction ID submitted", "Your payment is now pending organizer verification.", "success");
      await fetchMyEvents(state.resolvedEmail || state.query, { silent: true });
    } catch {
      if (msgEl) {
        msgEl.className = "my-event-upi-msg error";
        msgEl.textContent = "Could not reach server. Please try again.";
      }
    } finally {
      btn.disabled = false;
      btn.textContent = orig;
    }
  }

  async function autoDetectEmail() {
    const params = new URLSearchParams(window.location.search);
    const paramEmail = params.get("email");
    const paramCode = params.get("code");
    if (paramEmail) {
      $("myEventsInput").value = paramEmail.trim();
      await fetchMyEvents(paramEmail.trim());
      return;
    }
    if (paramCode) {
      $("myEventsInput").value = paramCode.trim().toUpperCase();
      await fetchMyEvents(paramCode.trim().toUpperCase());
      return;
    }

    // Prefer the signed-in account's email when logged in
    try {
      const meRes = await fetch(`${API_BASE}/auth/me`, { credentials: "include" });
      if (meRes.ok) {
        const me = await meRes.json().catch(() => ({}));
        if (me?.authenticated && me.email && EMAIL_RE.test(me.email)) {
          $("myEventsInput").value = me.email;
          await fetchMyEvents(me.email, { silent: true });
          return;
        }
      }
    } catch {}

    let savedEmail = "";
    try { savedEmail = localStorage.getItem(STORAGE_EMAIL_KEY) || ""; } catch {}
    if (savedEmail && EMAIL_RE.test(savedEmail)) {
      $("myEventsInput").value = savedEmail;
      await fetchMyEvents(savedEmail, { silent: true });
    }
  }

  document.addEventListener("DOMContentLoaded", () => {
    initThemeAndMobileNav();

    $("myEventsLookupForm")?.addEventListener("submit", (e) => {
      e.preventDefault();
      fetchMyEvents($("myEventsInput").value);
    });

    $("myEventsRefreshBtn")?.addEventListener("click", () => {
      if (state.resolvedEmail || state.query) {
        fetchMyEvents(state.resolvedEmail || state.query);
      }
    });

    $("myEventsSwitchBtn")?.addEventListener("click", () => {
      try { localStorage.removeItem(STORAGE_EMAIL_KEY); } catch {}
      $("myEventsInput").value = "";
      $("myEventsInput").focus();
      $("myEventsInput").select();
    });

    document.querySelectorAll(".my-events-filter-pills .filter-pill").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.filter = btn.dataset.filter || "all";
        syncFilterPills();
        renderCards();
      });
    });

    $("myEventsFilterSearch")?.addEventListener("input", (e) => {
      state.search = e.target.value || "";
      renderCards();
    });

    $("myEventsList")?.addEventListener("click", handleCardInteractions);
    $("myEventsList")?.addEventListener("submit", handleUpiSubmit);

    autoDetectEmail();
  });
})();
