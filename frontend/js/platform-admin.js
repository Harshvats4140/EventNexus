(() => {
  const API_BASE = (() => {
    const override = window.EVENTNEXUS_API_BASE || window.EVENTRA_API_BASE;
    if (typeof override === "string" && override) return override.replace(/\/$/, "");
    const { protocol, hostname, port } = window.location;
    if (protocol === "file:") return "http://localhost:2000/api";
    if ((hostname === "localhost" || hostname === "127.0.0.1") && port && port !== "2000") return `http://${hostname}:2000/api`;
    return "/api";
  })();
  const PUBLIC_ORIGIN = API_BASE.replace(/\/api\/?$/, "");
  const TOKEN_KEY = "eventnexus_session_token";
  const state = {
    events: [],
    attendees: [],
    staff: [],
    workspaces: [],
    support: [],
    audit: [],
    webhooks: [],
    newsletter: [],
    reminders: null,
    settings: null,
    health: null,
    selectedAttendees: new Set(),
    selectedEvents: new Set(),
    selectedStaff: new Set(),
    view: "overview"
  };

  const meta = {
    overview: ["Platform overview", "Everything happening across EventNexus."],
    workspaces: ["Workspaces", "Set up and manage organizer portals."],
    organizers: ["Organizers & Staff", "Manage team accounts and access."],
    events: ["All Events", "Review, move, download, or remove events."],
    attendees: ["Attendees", "Manage attendee lists and arrivals."],
    support: ["Support", "Handle, resolve, or remove public support requests."],
    operations: ["Site settings", "Manage public notices, sign-ins, backups, and event alerts."],
    activity: ["Recent activity", "See who signed in and what changed."]
  };

  const $ = (id) => document.getElementById(id);
  const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
  const clearLegacyTokens = () => {
    try {
      sessionStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(TOKEN_KEY);
    } catch {}
  };

  const formatDate = (value) => {
    if (!value) return "—";
    const date = new Date(String(value).replace(" ", "T"));
    return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  };

  const formatEventSchedule = (dateVal, timeVal) => {
    if (!dateVal) return "TBD";
    const raw = String(dateVal).trim();
    const m = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    const d = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date(raw);
    if (Number.isNaN(d.getTime())) return raw;
    const datePart = d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
    if (!timeVal) return datePart;
    const [hRaw, minRaw] = String(timeVal).split(":");
    const h = Number(hRaw);
    const min = Number(minRaw || 0);
    if (Number.isNaN(h)) return `${datePart} • ${timeVal}`;
    const suffix = h >= 12 ? "PM" : "AM";
    const h12 = h % 12 || 12;
    return `${datePart} • ${h12}:${String(min).padStart(2, "0")} ${suffix}`;
  };

  const isPastEventDate = (dateVal) => {
    if (!dateVal) return false;
    const m = String(dateVal).trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
    const d = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date(dateVal);
    if (Number.isNaN(d.getTime())) return false;
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    d.setHours(0, 0, 0, 0);
    return d < today;
  };

  const timeAgo = (value) => {
    if (!value) return "—";
    const d = new Date(String(value).replace(" ", "T"));
    if (Number.isNaN(d.getTime())) return String(value);
    const sec = Math.max(0, Math.round((Date.now() - d.getTime()) / 1000));
    if (sec < 60) return "Just now";
    if (sec < 3600) return `${Math.floor(sec / 60)}m ago`;
    if (sec < 86400) return `${Math.floor(sec / 3600)}h ago`;
    return `${Math.floor(sec / 86400)}d ago`;
  };

  function friendlyError(message) {
    const text = String(message || "").trim();
    if (!text) return "We couldn't complete that. Please try again.";
    if (/\b(api|json|sql|database|backend|server|http|webhook|smtp|endpoint|cache|internal|exception|token|stack trace|unauthorized|forbidden|csrf)\b/i.test(text)) {
      return "We couldn't complete that. Please try again.";
    }
    return text;
  }

  const setMessage = (message, type = "info") => {
    const el = $("platformGlobalMessage");
    if (!el) return;
    el.hidden = !message;
    el.className = `platform-global-message ${type}`;
    el.textContent = message && type === "error" ? friendlyError(message) : (message || "");
  };

  function downloadCsv(filename, headers, rows) {
    const safeCell = (v) => {
      let s = String(v ?? "");
      if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
      return `"${s.replaceAll('"', '""')}"`;
    };
    const all = [headers, ...rows];
    const csv = "\uFEFF" + all.map((r) => r.map(safeCell).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  async function withSubmitLock(formEl, task) {
    const btn = formEl?.querySelector('button[type="submit"]');
    if (btn?.disabled) return;
    if (btn) btn.disabled = true;
    try {
      await task();
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  // Plain-English Activity Log Translator
  function humanizeAuditEntry(entry) {
    const action = String(entry.action || "").toUpperCase();
    const actor = entry.actor || "System";
    const rawDetails = String(entry.details || "").trim();

    const map = {
      ADMIN_LOGIN: { cat: "security", label: "Sign In", tone: "badge-success", summary: `${actor} signed in to their account.` },
      PARTICIPANT_LOGIN: { cat: "security", label: "Participant Sign In", tone: "badge-success", summary: rawDetails || `${actor} signed in to their participant account.` },
      PARTICIPANT_SIGNUP: { cat: "security", label: "New Participant", tone: "badge-accent", summary: rawDetails || `${actor} created a participant account.` },
      LOGIN_FAILED: { cat: "security", label: "Sign-In Didn't Work", tone: "badge-warning", summary: "Someone entered the wrong email or password." },
      LOGIN_LOCKED: { cat: "security", label: "Sign-In Paused", tone: "badge-danger", summary: "Sign-in was paused after several incorrect tries." },
      PASSWORD_RESET_REQUESTED: { cat: "security", label: "Password Help", tone: "badge-warning", summary: `${actor} asked to reset their password.` },
      PASSWORD_RESET_COMPLETED: { cat: "security", label: "Password Changed", tone: "badge-success", summary: `${actor} successfully reset their password.` },
      PASSWORD_CHANGED: { cat: "security", label: "Password Updated", tone: "badge-success", summary: `${actor} changed their account password.` },
      ADMIN_PASSWORD_RESET: { cat: "security", label: "Password Changed", tone: "badge-warning", summary: "A team member's password was changed by the platform owner." },
      SESSIONS_REVOKED: { cat: "security", label: "Everyone Signed Out", tone: "badge-danger", summary: `${actor} signed everyone out of EventNexus.` },
      ORGANIZER_SIGNUP: { cat: "security", label: "New Organizer", tone: "badge-accent", summary: rawDetails || `${actor} created a new organizer account.` },
      ORGANIZER_VERIFIED: { cat: "security", label: "Organizer Verified", tone: "badge-success", summary: rawDetails || `${actor} verified an organizer account.` },
      ORGANIZER_UNVERIFIED: { cat: "security", label: "Verification Revoked", tone: "badge-warning", summary: rawDetails || `${actor} revoked organizer verification.` },
      STAFF_CREATED: { cat: "admin", label: "Staff Added", tone: "badge-success", summary: rawDetails || `${actor} created a new team account.` },
      STAFF_TOGGLED: { cat: "admin", label: "Account Status", tone: "badge-neutral", summary: rawDetails || `${actor} enabled or disabled a team account.` },
      STAFF_DELETED: { cat: "admin", label: "Account Deleted", tone: "badge-danger", summary: rawDetails || `${actor} removed a team account.` },
      STAFF_ROLE_CHANGED: { cat: "admin", label: "Role Changed", tone: "badge-accent", summary: rawDetails || `Updated a team member's role.` },
      BULK_STAFF_STATUS: { cat: "admin", label: "Bulk Account Update", tone: "badge-accent", summary: rawDetails || `Updated status for multiple accounts.` },
      BULK_STAFF_DELETED: { cat: "admin", label: "Accounts Deleted", tone: "badge-danger", summary: rawDetails || `Removed multiple staff accounts.` },
      CLUB_CREATED: { cat: "admin", label: "Workspace Created", tone: "badge-success", summary: rawDetails || `${actor} created a new workspace.` },
      CLUB_UPDATED: { cat: "admin", label: "Workspace Updated", tone: "badge-neutral", summary: rawDetails || `${actor} updated workspace details.` },
      CLUB_DELETED: { cat: "admin", label: "Workspace Deleted", tone: "badge-danger", summary: rawDetails || `${actor} deleted a workspace.` },
      WORKSPACE_UPDATED: { cat: "admin", label: "Workspace Settings", tone: "badge-neutral", summary: rawDetails || `${actor} updated workspace profile settings.` },
      WORKSPACE_SLUG_UPDATED: { cat: "admin", label: "Portal Address", tone: "badge-accent", summary: rawDetails || `${actor} updated the workspace portal address.` },
      WORKSPACE_LOGO_UPDATED: { cat: "admin", label: "Workspace Logo", tone: "badge-neutral", summary: rawDetails || `${actor} updated the workspace logo.` },
      WORKSPACE_DOMAIN_UPDATED: { cat: "admin", label: "Custom Domain", tone: "badge-accent", summary: rawDetails || `${actor} configured a custom domain.` },
      WORKSPACE_DOMAIN_VERIFIED: { cat: "admin", label: "Domain Verified", tone: "badge-success", summary: rawDetails || `${actor} verified a custom workspace domain.` },
      WORKSPACE_INVITE_CREATED: { cat: "security", label: "Teammate Invited", tone: "badge-accent", summary: rawDetails || `${actor} sent a workspace team invitation.` },
      WORKSPACE_INVITE_ACCEPTED: { cat: "security", label: "Invite Accepted", tone: "badge-success", summary: rawDetails || `${actor} accepted a workspace invitation.` },
      WORKSPACE_INVITE_REVOKED: { cat: "security", label: "Invite Revoked", tone: "badge-warning", summary: rawDetails || `${actor} revoked a pending invitation.` },
      WORKSPACE_TEAM_ACCESS_CHANGED: { cat: "security", label: "Team Access", tone: "badge-accent", summary: rawDetails || `${actor} updated a teammate's access.` },
      WORKSPACE_EXPORT_CREATED: { cat: "admin", label: "Workspace Export", tone: "badge-neutral", summary: rawDetails || `${actor} exported workspace data.` },
      EVENT_CREATED: { cat: "events", label: "Event Created", tone: "badge-success", summary: rawDetails || `${actor} created a new event.` },
      EVENT_UPDATED: { cat: "events", label: "Event Edited", tone: "badge-neutral", summary: rawDetails || `${actor} updated event details.` },
      EVENT_DELETED: { cat: "events", label: "Event Deleted", tone: "badge-danger", summary: rawDetails || `${actor} deleted an event.` },
      BULK_EVENTS_DELETED: { cat: "events", label: "Bulk Events Deleted", tone: "badge-danger", summary: rawDetails || `Deleted multiple events in bulk.` },
      BULK_EVENTS_REASSIGNED: { cat: "events", label: "Events Moved", tone: "badge-accent", summary: rawDetails || `Moved multiple events to another workspace.` },
      SESSION_ADDED: { cat: "events", label: "Session Added", tone: "badge-success", summary: rawDetails || `${actor} added an agenda session.` },
      SESSION_REMOVED: { cat: "events", label: "Session Removed", tone: "badge-warning", summary: rawDetails || `${actor} removed an agenda session.` },
      SPEAKER_ADDED: { cat: "events", label: "Speaker Added", tone: "badge-success", summary: rawDetails || `${actor} added an event speaker.` },
      SPEAKER_REMOVED: { cat: "events", label: "Speaker Removed", tone: "badge-warning", summary: rawDetails || `${actor} removed an event speaker.` },
      POLL_CREATED: { cat: "events", label: "Live Poll Created", tone: "badge-accent", summary: rawDetails || `${actor} created a live event poll.` },
      TIER_CREATED: { cat: "events", label: "Ticket Tier Added", tone: "badge-accent", summary: rawDetails || `${actor} added a ticket tier.` },
      CERTIFICATE_DESIGN_SAVED: { cat: "events", label: "Certificate Design", tone: "badge-accent", summary: rawDetails || `${actor} saved certificate template settings.` },
      CERTIFICATES_RELEASED: { cat: "events", label: "Certificates Released", tone: "badge-success", summary: rawDetails || `${actor} released participant certificates.` },
      CERTIFICATES_HIDDEN: { cat: "events", label: "Certificates Hidden", tone: "badge-warning", summary: rawDetails || `${actor} hid participant certificates.` },
      REGISTRATION_CREATED: { cat: "attendees", label: "New Registration", tone: "badge-success", summary: rawDetails || `A participant registered for an event.` },
      REGISTRATION_CANCELED: { cat: "attendees", label: "Registration Canceled", tone: "badge-warning", summary: rawDetails || `${actor} canceled an attendee registration.` },
      SELF_CANCEL: { cat: "attendees", label: "Self Canceled", tone: "badge-warning", summary: rawDetails || `An attendee canceled their own registration.` },
      WAITLIST_PROMOTED: { cat: "attendees", label: "Waitlist Promoted", tone: "badge-success", summary: rawDetails || `A waitlisted attendee was promoted to confirmed.` },
      ATTENDEE_CHECKED_IN: { cat: "attendees", label: "Checked In", tone: "badge-success", summary: rawDetails || `An attendee was checked in at the venue.` },
      QR_CHECK_IN: { cat: "attendees", label: "QR Check-In", tone: "badge-success", summary: rawDetails || `An attendee was checked in via QR scan.` },
      BULK_CHECKIN: { cat: "attendees", label: "Arrivals Marked", tone: "badge-success", summary: rawDetails || `Marked several attendees as arrived.` },
      BULK_CHECK_IN: { cat: "attendees", label: "Arrivals Marked", tone: "badge-success", summary: rawDetails || `Marked several attendees as arrived.` },
      BULK_UNCHECKIN: { cat: "attendees", label: "Check-In Reverted", tone: "badge-warning", summary: rawDetails || `Reverted check-in for multiple attendees.` },
      BULK_REGISTRATIONS_DELETED: { cat: "attendees", label: "Bulk Removed", tone: "badge-danger", summary: rawDetails || `Removed multiple registrations in bulk.` },
      ATTENDEES_IMPORTED: { cat: "attendees", label: "Attendees Added", tone: "badge-accent", summary: rawDetails || `Added attendees from a spreadsheet.` },
      OFFLINE_SYNC: { cat: "attendees", label: "Check-In Synced", tone: "badge-success", summary: rawDetails || `Synced offline venue check-ins.` },
      PAYMENT_RECORDED: { cat: "payments", label: "Payment Updated", tone: "badge-success", summary: rawDetails || `Updated an attendee ticket payment status.` },
      PAYMENT_PROOF_SUBMITTED: { cat: "payments", label: "UPI UTR Submitted", tone: "badge-warning", summary: rawDetails || `A participant submitted a UPI Transaction ID for verification.` },
      ONLINE_PAYMENT_VERIFIED: { cat: "payments", label: "Payment Verified", tone: "badge-success", summary: rawDetails || `Verified an attendee payment.` },
      PROMO_CREATED: { cat: "payments", label: "Promo Created", tone: "badge-accent", summary: rawDetails || `Created a new discount promo code.` },
      PROMO_TOGGLED: { cat: "payments", label: "Promo Updated", tone: "badge-neutral", summary: rawDetails || `Paused or activated a promo code.` },
      PROMO_DELETED: { cat: "payments", label: "Promo Deleted", tone: "badge-danger", summary: rawDetails || `Deleted a promo code.` },
      ANNOUNCEMENT_POSTED: { cat: "events", label: "Announcement", tone: "badge-accent", summary: rawDetails || `Published a live event update.` },
      SUPPORT_TICKET: { cat: "support", label: "Support Request", tone: "badge-warning", summary: rawDetails || `A visitor submitted a help ticket.` },
      SUPPORT_UPDATED: { cat: "support", label: "Ticket Updated", tone: "badge-success", summary: rawDetails || `Updated a support ticket status.` },
      SUPPORT_DELETED: { cat: "support", label: "Ticket Deleted", tone: "badge-danger", summary: rawDetails || `Deleted a support ticket.` },
      SUPPORT_BULK_RESOLVED: { cat: "support", label: "Tickets Resolved", tone: "badge-success", summary: rawDetails || `Marked open support tickets resolved.` },
      NEWSLETTER_SUBSCRIBED: { cat: "support", label: "New Subscriber", tone: "badge-success", summary: rawDetails || `A visitor subscribed to Event Alerts.` },
      REMINDERS_RUN: { cat: "support", label: "Reminders Checked", tone: "badge-neutral", summary: rawDetails || `Ran event reminder email check.` },
      WEBHOOK_CREATED: { cat: "admin", label: "Event Alert Added", tone: "badge-accent", summary: rawDetails || `${actor} added an event alert channel.` },
      PLATFORM_SETTINGS_UPDATED: { cat: "admin", label: "Site Controls", tone: "badge-accent", summary: rawDetails || `Updated site banner or maintenance settings.` },
      CACHE_CLEARED: { cat: "admin", label: "Public Pages Refreshed", tone: "badge-neutral", summary: `Refreshed information shown on public pages.` },
      PLATFORM_BACKUP: { cat: "admin", label: "Backup Downloaded", tone: "badge-accent", summary: `${actor} downloaded a complete platform backup.` }
    };

    const hit = map[action];
    if (hit) return hit;
    return {
      cat: "admin",
      label: action.replaceAll("_", " ").toLowerCase().replace(/^\w/, (c) => c.toUpperCase()) || "Activity",
      tone: "badge-neutral",
      summary: rawDetails || `${actor} performed ${action.toLowerCase().replaceAll("_", " ")}.`
    };
  }

  async function api(path, options = {}) {
    const headers = { ...(options.headers || {}) };
    if (options.body && !headers["Content-Type"]) headers["Content-Type"] = "application/json";
    const response = await fetch(`${API_BASE}${path}`, { ...options, headers, credentials: "include" });
    if (response.status === 401 && path !== "/admin/login") {
      clearLegacyTokens();
      $("platformApp").hidden = true;
      $("platformAuthGate").classList.remove("hidden");
      throw new Error("Your session ended. Sign in again to continue.");
    }
    return response;
  }

  async function readJson(response) {
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "The request could not be completed.");
    return data;
  }

  function switchView(view) {
    if (!meta[view]) return;
    state.view = view;
    document.querySelectorAll("[data-platform-view]").forEach((button) => button.classList.toggle("active", button.dataset.platformView === view));
    document.querySelectorAll(".platform-view").forEach((section) => section.classList.toggle("active", section.id === `platformView${view[0].toUpperCase()}${view.slice(1)}`));
    $("platformTitle").textContent = meta[view][0];
    $("platformSubtitle").textContent = meta[view][1];
  }

  function syncBulkBars() {
    const attBar = $("attendeesBulkBar");
    if (attBar) {
      attBar.hidden = state.selectedAttendees.size === 0;
      $("attendeesBulkCount").textContent = `${state.selectedAttendees.size} selected`;
    }
    const evBar = $("eventsBulkBar");
    if (evBar) {
      evBar.hidden = state.selectedEvents.size === 0;
      $("eventsBulkCount").textContent = `${state.selectedEvents.size} selected`;
    }
    const stBar = $("staffBulkBar");
    if (stBar) {
      stBar.hidden = state.selectedStaff.size === 0;
      $("staffBulkCount").textContent = `${state.selectedStaff.size} selected`;
    }
  }

  function renderAll() {
    const organizerCount = state.staff.filter((person) => person.role === "organizer").length;
    const checked = state.attendees.filter((record) => Number(record.checked_in) === 1).length;
    $("platformWorkspaceCount").textContent = state.workspaces.length.toLocaleString();
    $("platformOrganizerCount").textContent = organizerCount.toLocaleString();
    $("platformStaffCount").textContent = `${state.staff.length.toLocaleString()} accounts including event staff`;
    $("platformEventCount").textContent = state.events.length.toLocaleString();
    $("platformRegistrationCount").textContent = state.attendees.length.toLocaleString();
    $("platformCheckedInCount").textContent = `${checked.toLocaleString()} checked in`;

    if (state.health) {
      const platformReady = state.health.status === "ok";
      const eventDataReady = state.health.db === "connected";
      const uptimeMinutes = Math.max(0, Math.round(Number(state.health.uptime_sec || 0) / 60));
      const hours = Math.floor(uptimeMinutes / 60);
      const minutes = uptimeMinutes % 60;
      $("platformHealthStrip").innerHTML = `
        <div><span>Platform</span><strong class="badge ${platformReady ? "badge-success" : "badge-warning"}">${platformReady ? "Running smoothly" : "Needs attention"}</strong></div>
        <div><span>Event information</span><strong class="badge ${eventDataReady ? "badge-success" : "badge-warning"}">${eventDataReady ? "Available" : "Unavailable"}</strong></div>
        <div><span>Running for</span><strong>${hours ? `${hours} hr ` : ""}${minutes} min</strong></div>
      `;
    } else {
      $("platformHealthStrip").innerHTML = `<div><span>Platform</span><strong class="badge badge-warning">Status unavailable</strong></div>`;
    }

    const recent = [...state.events].sort((a, b) => new Date(b.event_date) - new Date(a.event_date)).slice(0, 10);
    $("platformOverviewEvents").innerHTML = recent.length
      ? recent.map((event) => `<tr><td><strong>${escapeHtml(event.event_name)}</strong></td><td>${escapeHtml(event.club_name || "Ascent Circle")}</td><td>${escapeHtml(formatEventSchedule(event.event_date, event.event_time))}${isPastEventDate(event.event_date) ? ' <span class="badge badge-neutral" style="margin-left:4px;">Ended</span>' : ""}</td><td>${Number(event.registered_count || 0).toLocaleString()}</td><td>${Number(event.checked_in_count || 0).toLocaleString()}</td></tr>`).join("")
      : `<tr><td colspan="5" class="platform-empty">No events found.</td></tr>`;

    const wsOptions = state.workspaces.map((w) => `<option value="${Number(w.club_id)}">${escapeHtml(w.name)}</option>`).join("");
    const workspaceSelect = $("platformStaffWorkspace");
    const previous = workspaceSelect.value;
    workspaceSelect.innerHTML = `<option value="">Select workspace</option>${wsOptions}`;
    if (state.workspaces.some((w) => String(w.club_id) === previous)) workspaceSelect.value = previous;

    const bulkWsSel = $("bulkReassignWorkspaceSel");
    if (bulkWsSel) bulkWsSel.innerHTML = `<option value="">Move to workspace…</option>${wsOptions}`;

    const workspaceStaff = new Map();
    state.staff.forEach((p) => workspaceStaff.set(Number(p.club_id), (workspaceStaff.get(Number(p.club_id)) || 0) + 1));
    $("platformWorkspacesBody").innerHTML = state.workspaces.length
      ? state.workspaces.map((w) => {
          const events = Number(w.event_count || 0);
          const staff = workspaceStaff.get(Number(w.club_id)) || 0;
          const canDelete = events === 0 && staff === 0;
          return `<tr><td><strong>${escapeHtml(w.name)}</strong><div class="cell-secondary">${escapeHtml(w.tagline || "")}</div></td><td><a href="${PUBLIC_ORIGIN}/c/${encodeURIComponent(w.slug)}" target="_blank" rel="noopener noreferrer">/c/${escapeHtml(w.slug)} ↗</a></td><td>${events.toLocaleString()}</td><td>${staff.toLocaleString()}</td><td>${escapeHtml(formatDate(w.created_at))}</td><td><div class="table-actions"><button class="btn btn-secondary btn-sm" type="button" data-edit-workspace="${Number(w.club_id)}">Edit</button>${canDelete ? `<button class="btn btn-secondary btn-sm danger" type="button" data-delete-workspace="${Number(w.club_id)}">Delete</button>` : ""}</div></td></tr>`;
        }).join("")
      : `<tr><td colspan="6" class="platform-empty">No workspaces found.</td></tr>`;

    renderStaff();
    renderEvents();
    renderAttendees();
    renderSupport();
    renderOperations();
    renderAudit();
    syncBulkBars();
  }

  function renderStaff() {
    const pendingCount = state.staff.filter((p) => p.role === "organizer" && Number(p.verified ?? 1) === 0).length;
    const badgeEl = $("platformPendingOrgBadge");
    if (badgeEl) {
      badgeEl.textContent = String(pendingCount);
      badgeEl.style.display = pendingCount > 0 ? "inline-flex" : "none";
    }
    const bannerEl = $("platformPendingOrgBanner");
    if (bannerEl) {
      bannerEl.hidden = pendingCount === 0;
      const titleEl = $("platformPendingOrgBannerTitle");
      if (titleEl) {
        titleEl.textContent = `${pendingCount} organizer ${pendingCount === 1 ? "account awaits" : "accounts await"} verification`;
      }
    }

    $("platformStaffBody").innerHTML = state.staff.length
      ? state.staff.map((person) => {
          const id = Number(person.staff_id);
          const active = Boolean(Number(person.active));
          const isOrganizer = person.role === "organizer";
          const verified = isOrganizer ? Boolean(Number(person.verified ?? 1)) : true;
          const isSelf = id === Number(window.platformStaffId || 0);
          const checked = state.selectedStaff.has(id) ? "checked" : "";
          const verifyBadge = isOrganizer
            ? (verified
                ? `<span class="badge badge-success">Verified</span>`
                : `<span class="badge badge-warning">Pending Verification</span>`)
            : "";
          return `<tr>
            <td><input type="checkbox" data-select-staff="${id}" ${checked} ${isSelf ? "disabled" : ""} aria-label="Select ${escapeHtml(person.name)}"></td>
            <td><strong>${escapeHtml(person.name)}</strong></td>
            <td>${escapeHtml(person.email)}</td>
            <td>${escapeHtml(person.club_name || (person.role === "super_admin" ? "Platform-wide" : "Unassigned"))}</td>
            <td><span class="badge badge-accent">${escapeHtml(person.role.replaceAll("_", " "))}</span></td>
            <td><div style="display:flex; gap:5px; flex-wrap:wrap;">${verifyBadge}<span class="badge ${active ? "badge-success" : "badge-neutral"}">${active ? "Active" : "Disabled"}</span></div></td>
            <td><div class="table-actions">
              ${isOrganizer && !verified ? `<button class="btn btn-primary btn-sm" type="button" data-verify-staff="${id}">Verify &amp; Approve</button>` : ""}
              ${isOrganizer && verified ? `<button class="btn btn-secondary btn-sm" type="button" data-unverify-staff="${id}">Revoke</button>` : ""}
              <button class="btn btn-secondary btn-sm" type="button" data-reset-staff-pw="${id}">Reset PW</button>
              <button class="btn btn-secondary btn-sm" type="button" data-change-staff-role="${id}" ${isSelf ? "disabled" : ""}>Role</button>
              <button class="btn btn-secondary btn-sm" type="button" data-toggle-staff="${id}" ${isSelf ? "disabled" : ""}>${active ? "Disable" : "Enable"}</button>
              <button class="btn btn-secondary btn-sm danger" type="button" data-delete-staff="${id}" ${isSelf ? "disabled" : ""}>Delete</button>
            </div></td>
          </tr>`;
        }).join("")
      : `<tr><td colspan="7" class="platform-empty">No staff accounts found.</td></tr>`;
  }

  function renderEvents() {
    const query = ($("platformEventSearch").value || "").trim().toLowerCase();
    const events = state.events.filter((e) => `${e.event_name} ${e.club_name} ${e.location}`.toLowerCase().includes(query));
    $("platformEventsBody").innerHTML = events.length
      ? events.map((e) => {
          const id = Number(e.event_id);
          const checked = state.selectedEvents.has(id) ? "checked" : "";
          return `<tr>
            <td><input type="checkbox" data-select-event="${id}" ${checked} aria-label="Select ${escapeHtml(e.event_name)}"></td>
            <td><strong>${escapeHtml(e.event_name)}</strong><div class="cell-secondary">${escapeHtml(e.category || "General")} · ${Number(e.fee || 0) > 0 ? `INR ${Number(e.fee).toFixed(0)}` : "Free"}</div></td>
            <td>${escapeHtml(e.club_name || "Ascent Circle")}</td>
            <td>${escapeHtml(formatEventSchedule(e.event_date, e.event_time))}${isPastEventDate(e.event_date) ? '<div class="cell-secondary"><span class="badge badge-neutral">Ended</span></div>' : ""}</td>
            <td>${escapeHtml(e.location)}</td>
            <td>${Number(e.registered_count || 0).toLocaleString()} / ${Number(e.max_slots || 0) || "Open"}</td>
            <td>${Number(e.checked_in_count || 0).toLocaleString()}</td>
            <td><div class="table-actions"><a class="btn btn-secondary btn-sm" href="events.html?id=${id}" target="_blank" rel="noopener noreferrer">View</a><button class="btn btn-secondary btn-sm danger" type="button" data-delete-event="${id}">Delete</button></div></td>
          </tr>`;
        }).join("")
      : `<tr><td colspan="8" class="platform-empty">No matching events found.</td></tr>`;
  }

  function renderAttendees() {
    const query = ($("platformAttendeeSearch").value || "").trim().toLowerCase();
    const attendees = state.attendees.filter((r) => `${r.name} ${r.email} ${r.phone || ""} ${r.uid || ""} ${r.event_name} ${r.club_name || ""} ${r.pass_code}`.toLowerCase().includes(query));
    $("platformAttendeesBody").innerHTML = attendees.length
      ? attendees.map((r) => {
          const id = Number(r.reg_id);
          const checked = state.selectedAttendees.has(id) ? "checked" : "";
          const feeInfo = Number(r.fee_amount || 0) > 0 ? `INR ${Number(r.fee_amount).toFixed(0)} (${r.payment_status})` : "Free";
          return `<tr>
            <td><input type="checkbox" data-select-att="${id}" ${checked} aria-label="Select ${escapeHtml(r.name)}"></td>
            <td><strong>${escapeHtml(r.name)}</strong><div class="cell-secondary">${escapeHtml(r.email)}${r.phone ? ` · ${escapeHtml(r.phone)}` : ""}</div></td>
            <td><strong>${escapeHtml(r.event_name)}</strong><div class="cell-secondary">${escapeHtml(r.club_name || "Ascent Circle")}</div></td>
            <td><div class="mono" style="font-size:12px;">${escapeHtml(r.pass_code)}</div><div class="cell-secondary">${escapeHtml(feeInfo)}</div></td>
            <td><span class="badge ${r.status === "waitlisted" ? "badge-warning" : "badge-success"}">${escapeHtml(r.status || "confirmed")}</span></td>
            <td>${Number(r.checked_in) === 1 ? `<span class="badge badge-success">Checked in</span>` : `<span class="badge badge-neutral">Pending</span>`}</td>
            <td><div class="table-actions">
              <button class="btn btn-secondary btn-sm" type="button" data-view-attendee="${id}">Details</button>
              <button class="btn btn-secondary btn-sm danger" type="button" data-delete-registration="${id}">Remove</button>
            </div></td>
          </tr>`;
        }).join("")
      : `<tr><td colspan="7" class="platform-empty">No matching attendee registrations found.</td></tr>`;
  }

  function openAttendeeDetail(regId) {
    const r = state.attendees.find((x) => Number(x.reg_id) === Number(regId));
    if (!r) return;
    $("platformAttendeeDialogTitle").textContent = r.name || "Attendee Details";
    $("platformAttendeeDialogSub").textContent = `${r.event_name} · ${r.club_name || "Ascent Circle"}`;
    let customAnswersHtml = "None";
    if (r.custom_answers_json) {
      try {
        const parsed = typeof r.custom_answers_json === "string" ? JSON.parse(r.custom_answers_json) : r.custom_answers_json;
        const pairs = Object.entries(parsed || {});
        if (pairs.length) customAnswersHtml = pairs.map(([k, v]) => `<div><strong>${escapeHtml(k)}:</strong> ${escapeHtml(String(v))}</div>`).join("");
      } catch {}
    }
    const items = [
      ["Full Name", r.name],
      ["Email", r.email],
      ["Phone", r.phone || "—"],
      ["College / Org", r.college || "—"],
      ["Student / Employee ID", r.uid || "—"],
      ["Participant Type", r.user_type || "—"],
      ["Pass Code", r.pass_code],
      ["Seat Status", r.status || "confirmed"],
      ["Check-In", Number(r.checked_in) === 1 ? `Checked in (${formatDate(r.checked_in_at)})` : "Not checked in"],
      ["Ticket Tier", r.tier_name || "Standard"],
      ["Team", r.team_name ? `${r.team_name} (${r.team_invite_code || ""})` : "Individual"],
      ["Fee & Payment", Number(r.fee_amount || 0) > 0 ? `INR ${Number(r.fee_amount).toFixed(2)} — ${r.payment_status} (${r.gateway_provider || r.payment_method || "desk"})` : "Free Pass"],
      ["Promo Discount", r.promo_code ? `${r.promo_code} (-INR ${Number(r.discount_amount || 0).toFixed(2)})` : "None"],
      ["Payment Ref", r.gateway_payment_id || r.payment_reference || "—"],
      ["Registered At", formatDate(r.reg_date)]
    ];
    $("platformAttendeeDialogBody").innerHTML =
      items.map(([k, v]) => `<div class="platform-detail-item"><span>${escapeHtml(k)}</span><strong>${escapeHtml(v)}</strong></div>`).join("") +
      `<div class="platform-detail-item" style="grid-column:1 / -1;"><span>Custom Form Answers</span><div>${customAnswersHtml}</div></div>`;
    $("platformAttendeeDialog").showModal();
  }

  function renderSupport() {
    $("platformSupportList").innerHTML = state.support.length
      ? state.support.map((t) => `<article class="platform-support-item"><div class="platform-support-main"><div class="platform-support-meta"><strong>${escapeHtml(t.ticket_ref)}</strong><span class="badge ${t.status === "resolved" ? "badge-success" : "badge-warning"}">${escapeHtml(t.status)}</span><span class="badge badge-neutral">${escapeHtml(t.category)}</span></div><h3>${escapeHtml(t.name)} <small>${escapeHtml(t.email)}</small></h3><p>${escapeHtml(t.message)}</p><small>${escapeHtml(formatDate(t.created_at))}</small></div><div class="table-actions"><button class="btn btn-secondary btn-sm" type="button" data-ticket-id="${Number(t.ticket_id)}" data-ticket-next="${t.status === "resolved" ? "open" : "resolved"}">${t.status === "resolved" ? "Reopen" : "Mark resolved"}</button><button class="btn btn-secondary btn-sm danger" type="button" data-delete-ticket="${Number(t.ticket_id)}">Delete</button></div></article>`).join("")
      : `<p class="platform-empty">No support requests found.</p>`;
  }

  function renderOperations() {
    if (state.settings) {
      $("siteBannerEnabled").checked = Boolean(state.settings.site_banner_enabled);
      $("siteBannerText").value = state.settings.site_banner_text || "";
      $("siteBannerTone").value = state.settings.site_banner_tone || "info";
      $("maintenanceModeToggle").checked = Boolean(state.settings.maintenance_mode);
      $("maintenanceMessageInput").value = state.settings.maintenance_message || "";
    }

    $("platformWebhookList").innerHTML = state.webhooks.length
      ? state.webhooks.map((h) => `<article class="platform-support-item"><div class="platform-support-main"><div class="platform-support-meta"><strong>${escapeHtml(h.name)}</strong><span class="badge badge-neutral">${escapeHtml(h.channel_type)}</span><span class="badge ${Number(h.active) ? "badge-success" : "badge-neutral"}">${Number(h.active) ? "Active" : "Disabled"}</span></div><p>${escapeHtml(h.url_hint || "Secure destination saved")} · ${"Regular event updates"}</p></div><div class="table-actions"><button class="btn btn-secondary btn-sm" type="button" data-test-webhook="${Number(h.webhook_id)}">Test</button><button class="btn btn-secondary btn-sm danger" type="button" data-delete-webhook="${Number(h.webhook_id)}">Delete</button></div></article>`).join("")
      : `<p class="platform-empty">No event alerts set up.</p>`;

    if (state.reminders) {
      const counts = Object.fromEntries((state.reminders.breakdown || []).map((i) => [i.reminder_type, Number(i.count || 0)]));
      $("platformReminderStats").innerHTML = `<div><span>Email reminders</span><strong class="badge ${state.reminders.mailer_configured ? "badge-success" : "badge-warning"}">${state.reminders.mailer_configured ? "Ready" : "Not set up"}</strong></div><div><span>Day-before reminders sent</span><strong>${counts["24h"] || 0}</strong></div><div><span>Hour-before reminders sent</span><strong>${counts["1h"] || 0}</strong></div><div><span>After-event messages sent</span><strong>${counts.post_event || 0}</strong></div>`;
    }

    $("platformNewsletterList").innerHTML = state.newsletter.length
      ? `<div class="platform-newsletter-summary">${state.newsletter.length} subscriber${state.newsletter.length === 1 ? "" : "s"}</div><div class="platform-newsletter-items">${state.newsletter.slice(0, 12).map((s) => `<span>${escapeHtml(s.email)} <small>${escapeHtml(formatDate(s.created_at))}</small></span>`).join("")}${state.newsletter.length > 12 ? `<span class="platform-newsletter-more">and ${state.newsletter.length - 12} more</span>` : ""}</div>`
      : "No event alert subscribers yet.";
  }

  function renderAudit() {
    const q = ($("platformAuditSearch")?.value || "").trim().toLowerCase();
    const cat = $("platformAuditCategory")?.value || "all";
    const rows = state.audit
      .map((entry) => ({ entry, h: humanizeAuditEntry(entry) }))
      .filter(({ entry, h }) => {
        if (cat !== "all" && h.cat !== cat) return false;
        if (q && !`${h.label} ${h.summary} ${entry.actor || ""}`.toLowerCase().includes(q)) return false;
        return true;
      });

    $("platformAuditBody").innerHTML = rows.length
      ? rows.map(({ entry, h }) => `<tr>
          <td title="${escapeHtml(formatDate(entry.created_at))}"><strong>${escapeHtml(timeAgo(entry.created_at))}</strong><div class="cell-secondary">${escapeHtml(formatDate(entry.created_at))}</div></td>
          <td><span class="badge ${h.tone}">${escapeHtml(h.label)}</span></td>
          <td class="platform-audit-detail">${escapeHtml(h.summary)}</td>
          <td>${escapeHtml(entry.actor || "System")}</td>
        </tr>`).join("")
      : `<tr><td colspan="4" class="platform-empty">No matching activity recorded.</td></tr>`;
  }

  async function loadData() {
    setMessage("Refreshing platform data…", "info");
    const paths = ["/admin/events", "/all-data", "/staff", "/clubs", "/audit-logs", "/support", "/webhooks", "/reminders/stats", "/newsletter", "/platform/settings", "/health"];
    const results = await Promise.allSettled(paths.map(async (p) => readJson(await api(p))));
    const failedCount = results.filter((result) => result.status === "rejected").length;
    results.forEach((result, i) => {
      if (result.status !== "fulfilled") return;
      const v = result.value;
      if (i === 0) state.events = Array.isArray(v) ? v : [];
      if (i === 1) state.attendees = Array.isArray(v) ? v : [];
      if (i === 2) state.staff = Array.isArray(v) ? v : [];
      if (i === 3) state.workspaces = Array.isArray(v) ? v : [];
      if (i === 4) state.audit = Array.isArray(v) ? v : [];
      if (i === 5) state.support = Array.isArray(v) ? v : [];
      if (i === 6) state.webhooks = Array.isArray(v) ? v : [];
      if (i === 7) state.reminders = v;
      if (i === 8) state.newsletter = Array.isArray(v) ? v : [];
      if (i === 9) state.settings = v;
      if (i === 10) state.health = v;
    });
    state.selectedAttendees.clear();
    state.selectedEvents.clear();
    state.selectedStaff.clear();
    if ($("attendeesSelectAll")) $("attendeesSelectAll").checked = false;
    if ($("eventsSelectAll")) $("eventsSelectAll").checked = false;
    if ($("staffSelectAll")) $("staffSelectAll").checked = false;
    renderAll();
    const statusMessage = failedCount
      ? "Some information couldn't be loaded. Refresh the page and try again."
      : "Everything is up to date.";
    setMessage(statusMessage, failedCount ? "error" : "success");
    setTimeout(() => { if ($("platformGlobalMessage").textContent === statusMessage) setMessage(""); }, 4000);
    return failedCount;
  }

  async function openPlatformConsole(user) {
    window.platformStaffId = user.staff_id;
    $("platformAdminName").textContent = user.name || user.email || "Platform Owner";
    $("platformAuthGate").classList.add("hidden");
    $("platformApp").hidden = false;
    const failedCount = await loadData();
    if (!failedCount) setMessage(`Welcome back, ${user.name || "administrator"}. You're signed in.`, "success");
  }

  async function checkExistingSession() {
    try {
      const user = await readJson(await api("/admin/me"));
      if (!user.authenticated) return;
      if (user.role !== "super_admin") {
        const who = user.email ? `${user.name || "Organizer"} (${user.email})` : (user.name || "an organizer");
        setLoginMessage(`You are currently signed in as ${who}. Sign in below with your Site Owner account to open Platform Admin.`, "info");
        return;
      }
      await openPlatformConsole(user);
    } catch {}
  }

  function setLoginMessage(message, type) {
    const el = $("platformLoginMessage");
    el.textContent = message && type === "error" ? friendlyError(message) : (message || "");
    el.className = message ? `form-alert show ${type}` : "form-alert";
  }

  async function handleLogin(event) {
    event.preventDefault();
    setLoginMessage("");
    const button = $("platformLoginButton");
    button.disabled = true;
    const original = button.textContent;
    button.textContent = "Signing you in...";
    try {
      const response = await api("/admin/login", {
        method: "POST",
        body: JSON.stringify({
          email: $("platformAdminEmail").value.trim(),
          password: $("platformAdminPassword").value,
          remember_me: $("platformAdminRemember").checked
        })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.success) throw new Error(data.error || "Sign in failed.");
      if (data.role !== "super_admin") {
        window.location.replace("admin.html");
        return;
      }
      clearLegacyTokens();
      $("platformAdminPassword").value = "";
      await openPlatformConsole(data);
    } catch (error) {
      const isConnectionIssue = error instanceof TypeError || error instanceof SyntaxError || error.message === "Failed to fetch";
      setLoginMessage(isConnectionIssue ? "We couldn't sign you in just now. Check your connection and try again." : friendlyError(error.message || "We couldn't sign you in. Please try again."), "error");
    } finally {
      button.disabled = false;
      button.textContent = original;
    }
  }

  async function handleTableAction(event) {
    const cb = event.target.closest("input[type='checkbox']");
    if (cb) {
      if (cb.dataset.selectAtt) {
        const id = Number(cb.dataset.selectAtt);
        if (cb.checked) state.selectedAttendees.add(id); else state.selectedAttendees.delete(id);
        syncBulkBars();
      } else if (cb.dataset.selectEvent) {
        const id = Number(cb.dataset.selectEvent);
        if (cb.checked) state.selectedEvents.add(id); else state.selectedEvents.delete(id);
        syncBulkBars();
      } else if (cb.dataset.selectStaff) {
        const id = Number(cb.dataset.selectStaff);
        if (cb.checked) state.selectedStaff.add(id); else state.selectedStaff.delete(id);
        syncBulkBars();
      }
      return;
    }

    const button = event.target.closest("button[data-view-attendee], button[data-verify-staff], button[data-unverify-staff], button[data-reset-staff-pw], button[data-change-staff-role], button[data-toggle-staff], button[data-delete-staff], button[data-edit-workspace], button[data-delete-workspace], button[data-delete-event], button[data-delete-registration], button[data-ticket-id], button[data-delete-ticket], button[data-test-webhook], button[data-delete-webhook]");
    if (!button) return;
    try {
      if (button.dataset.viewAttendee) {
        openAttendeeDetail(Number(button.dataset.viewAttendee));
        return;
      } else if (button.dataset.verifyStaff) {
        await readJson(await api(`/platform/staff/${Number(button.dataset.verifyStaff)}/verify`, { method: "PATCH", body: JSON.stringify({ verified: true }) }));
        setMessage("Organizer verified and approved! They can now sign in and publish events.", "success");
      } else if (button.dataset.unverifyStaff) {
        if (!window.confirm("Revoke verification for this organizer? They will be signed out and blocked until verified again.")) return;
        await readJson(await api(`/platform/staff/${Number(button.dataset.unverifyStaff)}/verify`, { method: "PATCH", body: JSON.stringify({ verified: false }) }));
        setMessage("Organizer verification revoked.", "info");
      } else if (button.dataset.resetStaffPw) {
        const pw = window.prompt("Enter a new temporary password (minimum 12 characters):");
        if (!pw) return;
        if (pw.length < 12) return setMessage("Temporary password must be at least 12 characters.", "error");
        await readJson(await api(`/platform/staff/${Number(button.dataset.resetStaffPw)}/reset-password`, { method: "POST", body: JSON.stringify({ new_password: pw }) }));
        setMessage("Password updated for the selected account.", "success");
      } else if (button.dataset.changeStaffRole) {
        const id = Number(button.dataset.changeStaffRole);
        const person = state.staff.find((s) => Number(s.staff_id) === id);
        const nextRole = window.prompt(`Enter new role for ${person?.name || "user"} (organizer, volunteer, or super_admin):`, person?.role || "organizer");
        if (!nextRole) return;
        const cleanRole = nextRole.trim().toLowerCase();
        const fallbackClubId = person?.club_id || state.workspaces[0]?.club_id || 1;
        await readJson(await api(`/platform/staff/${id}/role`, { method: "PATCH", body: JSON.stringify({ role: cleanRole, club_id: cleanRole === "super_admin" ? null : fallbackClubId }) }));
        setMessage(`Updated role to ${cleanRole}.`, "success");
      } else if (button.dataset.toggleStaff) {
        await readJson(await api(`/staff/${Number(button.dataset.toggleStaff)}/toggle`, { method: "PATCH" }));
      } else if (button.dataset.deleteStaff) {
        if (!window.confirm("Permanently delete this account?")) return;
        await readJson(await api(`/staff/${Number(button.dataset.deleteStaff)}`, { method: "DELETE" }));
      } else if (button.dataset.editWorkspace) {
        const w = state.workspaces.find((i) => Number(i.club_id) === Number(button.dataset.editWorkspace));
        if (!w) return;
        $("platformEditWorkspaceId").value = w.club_id;
        $("platformEditWorkspaceName").value = w.name || "";
        $("platformEditWorkspaceSlug").value = w.slug || "";
        $("platformEditWorkspaceTagline").value = w.tagline || "";
        $("platformEditWorkspaceColor").value = /^#[0-9a-fA-F]{6}$/.test(w.accent_color || "") ? w.accent_color : "#4f46e5";
        $("platformWorkspaceEditMessage").textContent = "";
        $("platformWorkspaceDialog").showModal();
        return;
      } else if (button.dataset.deleteWorkspace) {
        if (!window.confirm("Delete this empty workspace?")) return;
        await readJson(await api(`/clubs/${Number(button.dataset.deleteWorkspace)}`, { method: "DELETE" }));
      } else if (button.dataset.deleteEvent) {
        if (!window.confirm("Delete this event and all its registrations?")) return;
        await readJson(await api(`/delete-event/${Number(button.dataset.deleteEvent)}`, { method: "DELETE" }));
      } else if (button.dataset.deleteRegistration) {
        if (!window.confirm("Remove this attendee registration?")) return;
        await readJson(await api(`/registrations/${Number(button.dataset.deleteRegistration)}`, { method: "DELETE" }));
      } else if (button.dataset.ticketId) {
        await readJson(await api(`/support/${Number(button.dataset.ticketId)}`, { method: "PATCH", body: JSON.stringify({ status: button.dataset.ticketNext }) }));
      } else if (button.dataset.deleteTicket) {
        if (!window.confirm("Delete this support ticket?")) return;
        await readJson(await api(`/support/${Number(button.dataset.deleteTicket)}`, { method: "DELETE" }));
      } else if (button.dataset.testWebhook) {
        const result = await readJson(await api(`/webhooks/${Number(button.dataset.testWebhook)}/test`, { method: "POST" }));
        setMessage(result.success ? "Event alert sent." : "We could not send that alert. Please try again.", result.success ? "success" : "error");
      } else if (button.dataset.deleteWebhook) {
        if (!window.confirm("Remove this event alert?")) return;
        await readJson(await api(`/webhooks/${Number(button.dataset.deleteWebhook)}`, { method: "DELETE" }));
      }
      await loadData();
    } catch (error) {
      setMessage(error.message, "error");
    }
  }

  document.addEventListener("DOMContentLoaded", () => {
    clearLegacyTokens();
    $("platformLoginForm").addEventListener("submit", handleLogin);
    $("platformTogglePass")?.addEventListener("click", () => {
      const inp = $("platformAdminPassword");
      if (inp) inp.type = inp.type === "password" ? "text" : "password";
    });
    $("platformRefreshBtn").addEventListener("click", loadData);
    $("platformLogoutBtn").addEventListener("click", async () => {
      try { await api("/admin/logout", { method: "POST" }); } catch {}
      clearLegacyTokens();
      window.location.replace("index.html");
    });

    // Forms (double-submit protected)
    $("platformWorkspaceForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      await withSubmitLock(e.currentTarget, async () => {
        try {
          await readJson(await api("/clubs", { method: "POST", body: JSON.stringify({ name: $("platformWorkspaceName").value.trim(), slug: $("platformWorkspaceSlug").value.trim(), tagline: $("platformWorkspaceTagline").value.trim(), accent_color: $("platformWorkspaceColor").value }) }));
          $("platformWorkspaceForm").reset();
          $("platformWorkspaceColor").value = "#4f46e5";
          setMessage("Workspace created.", "success");
          await loadData();
        } catch (err) { setMessage(err.message, "error"); }
      });
    });

    $("platformEditWorkspaceForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      await withSubmitLock(e.currentTarget, async () => {
        try {
          await readJson(await api(`/clubs/${Number($("platformEditWorkspaceId").value)}`, { method: "PATCH", body: JSON.stringify({ name: $("platformEditWorkspaceName").value.trim(), slug: $("platformEditWorkspaceSlug").value.trim(), tagline: $("platformEditWorkspaceTagline").value.trim(), accent_color: $("platformEditWorkspaceColor").value }) }));
          $("platformWorkspaceDialog").close();
          setMessage("Workspace updated.", "success");
          await loadData();
        } catch (err) { $("platformWorkspaceEditMessage").textContent = friendlyError(err.message); }
      });
    });
    $("platformWorkspaceDialogClose").addEventListener("click", () => $("platformWorkspaceDialog").close());
    $("platformWorkspaceDialogCancel").addEventListener("click", () => $("platformWorkspaceDialog").close());
    $("platformAttendeeDialogClose").addEventListener("click", () => $("platformAttendeeDialog").close());
    $("platformAttendeeDialogOk").addEventListener("click", () => $("platformAttendeeDialog").close());

    $("platformStaffForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      await withSubmitLock(e.currentTarget, async () => {
        const role = $("platformStaffRole").value;
        try {
          await readJson(await api("/staff", { method: "POST", body: JSON.stringify({ name: $("platformStaffName").value.trim(), email: $("platformStaffEmail").value.trim(), password: $("platformStaffPassword").value, role, club_id: role === "super_admin" ? null : Number($("platformStaffWorkspace").value) }) }));
          $("platformStaffForm").reset();
          $("platformStaffWorkspace").disabled = false;
          $("platformStaffWorkspace").required = true;
          setMessage("Account created successfully.", "success");
          await loadData();
        } catch (err) { setMessage(err.message, "error"); }
      });
    });
    $("platformStaffRole").addEventListener("change", () => {
      const isSuper = $("platformStaffRole").value === "super_admin";
      $("platformStaffWorkspace").disabled = isSuper;
      $("platformStaffWorkspace").required = !isSuper;
      if (isSuper) $("platformStaffWorkspace").value = "";
    });

    $("platformWebhookForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      await withSubmitLock(e.currentTarget, async () => {
        try {
          await readJson(await api("/webhooks", { method: "POST", body: JSON.stringify({ name: $("platformWebhookName").value.trim(), channel_type: $("platformWebhookType").value, url: $("platformWebhookUrl").value.trim() }) }));
          $("platformWebhookForm").reset();
          setMessage("Event alert saved.", "success");
          await loadData();
        } catch (err) { setMessage(err.message, "error"); }
      });
    });

    $("platformSettingsForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      await withSubmitLock(e.currentTarget, async () => {
        try {
          await readJson(await api("/platform/settings", {
            method: "PUT",
            body: JSON.stringify({
              site_banner_enabled: $("siteBannerEnabled").checked,
              site_banner_text: $("siteBannerText").value.trim(),
              site_banner_tone: $("siteBannerTone").value,
              maintenance_mode: $("maintenanceModeToggle").checked,
              maintenance_message: $("maintenanceMessageInput").value.trim()
            })
          }));
          setMessage("Sitewide controls saved and applied live.", "success");
          await loadData();
        } catch (err) { setMessage(err.message, "error"); }
      });
    });

    // Select-All Checkboxes
    $("attendeesSelectAll")?.addEventListener("change", (e) => {
      document.querySelectorAll("input[data-select-att]").forEach((cb) => {
        cb.checked = e.target.checked;
        const id = Number(cb.dataset.selectAtt);
        if (e.target.checked) state.selectedAttendees.add(id); else state.selectedAttendees.delete(id);
      });
      syncBulkBars();
    });
    $("eventsSelectAll")?.addEventListener("change", (e) => {
      document.querySelectorAll("input[data-select-event]").forEach((cb) => {
        cb.checked = e.target.checked;
        const id = Number(cb.dataset.selectEvent);
        if (e.target.checked) state.selectedEvents.add(id); else state.selectedEvents.delete(id);
      });
      syncBulkBars();
    });
    $("staffSelectAll")?.addEventListener("change", (e) => {
      document.querySelectorAll("input[data-select-staff]:not(:disabled)").forEach((cb) => {
        cb.checked = e.target.checked;
        const id = Number(cb.dataset.selectStaff);
        if (e.target.checked) state.selectedStaff.add(id); else state.selectedStaff.delete(id);
      });
      syncBulkBars();
    });

    // Bulk Attendee Actions
    $("bulkAttCheckInBtn")?.addEventListener("click", async () => {
      try {
        const res = await readJson(await api("/platform/bulk/check-in", { method: "POST", body: JSON.stringify({ reg_ids: [...state.selectedAttendees] }) }));
        setMessage(`Checked in ${res.updated} attendee(s).`, "success");
        await loadData();
      } catch (err) { setMessage(err.message, "error"); }
    });
    $("bulkAttUncheckBtn")?.addEventListener("click", async () => {
      try {
        const res = await readJson(await api("/platform/bulk/uncheck-in", { method: "POST", body: JSON.stringify({ reg_ids: [...state.selectedAttendees] }) }));
        setMessage(`Reverted check-in for ${res.updated} attendee(s).`, "success");
        await loadData();
      } catch (err) { setMessage(err.message, "error"); }
    });
    $("bulkAttDeleteBtn")?.addEventListener("click", async () => {
      if (!window.confirm(`Permanently remove ${state.selectedAttendees.size} selected registration(s)?`)) return;
      try {
        const res = await readJson(await api("/platform/bulk/delete-registrations", { method: "POST", body: JSON.stringify({ reg_ids: [...state.selectedAttendees] }) }));
        setMessage(`Removed ${res.deleted} registration(s).`, "success");
        await loadData();
      } catch (err) { setMessage(err.message, "error"); }
    });
    $("bulkAttExportBtn")?.addEventListener("click", () => {
      const picked = state.attendees.filter((r) => state.selectedAttendees.has(Number(r.reg_id)));
      downloadCsv("eventnexus-selected-attendees.csv", ["Name", "Email", "Phone", "College", "Event", "Workspace", "Pass Code", "Status", "Checked In"], picked.map((r) => [r.name, r.email, r.phone || "", r.college || "", r.event_name, r.club_name || "", r.pass_code, r.status, Number(r.checked_in) ? "Yes" : "No"]));
    });
    $("platformExportAttendeesBtn")?.addEventListener("click", () => {
      if (!state.attendees.length) return setMessage("No attendee records to export.", "info");
      downloadCsv("eventnexus-all-attendees.csv", ["Name", "Email", "Phone", "UID", "College", "Event", "Workspace", "Pass Code", "Fee", "Payment", "Status", "Checked In"], state.attendees.map((r) => [r.name, r.email, r.phone || "", r.uid || "", r.college || "", r.event_name, r.club_name || "", r.pass_code, r.fee_amount || 0, r.payment_status, r.status, Number(r.checked_in) ? "Yes" : "No"]));
    });

    // Bulk Event Actions
    $("bulkEventsReassignBtn")?.addEventListener("click", async () => {
      const clubId = Number($("bulkReassignWorkspaceSel").value);
      if (!clubId) return setMessage("Choose a target workspace first.", "error");
      try {
        const res = await readJson(await api("/platform/bulk/reassign-events", { method: "POST", body: JSON.stringify({ event_ids: [...state.selectedEvents], club_id: clubId }) }));
        setMessage(`Moved ${res.updated} event(s) to the selected workspace.`, "success");
        await loadData();
      } catch (err) { setMessage(err.message, "error"); }
    });
    $("bulkEventsDeleteBtn")?.addEventListener("click", async () => {
      if (!window.confirm(`Permanently delete ${state.selectedEvents.size} selected event(s) and all their registrations?`)) return;
      try {
        const res = await readJson(await api("/platform/bulk/delete-events", { method: "POST", body: JSON.stringify({ event_ids: [...state.selectedEvents] }) }));
        setMessage(`Deleted ${res.deleted} event(s).`, "success");
        await loadData();
      } catch (err) { setMessage(err.message, "error"); }
    });
    $("platformExportEventsBtn")?.addEventListener("click", () => {
      if (!state.events.length) return setMessage("No events to export.", "info");
      downloadCsv("eventnexus-all-events.csv", ["Event", "Workspace", "Category", "Date", "Time", "Location", "Fee", "Registered", "Checked In"], state.events.map((e) => [e.event_name, e.club_name || "", e.category || "", e.event_date, e.event_time, e.location, e.fee || 0, e.registered_count || 0, e.checked_in_count || 0]));
    });

    // Bulk Staff Actions
    $("bulkStaffVerifyBtn")?.addEventListener("click", async () => {
      try {
        const res = await readJson(await api("/platform/bulk/staff-verify", { method: "POST", body: JSON.stringify({ staff_ids: [...state.selectedStaff], verified: 1 }) }));
        setMessage(`Verified ${res.updated} organizer account(s).`, "success");
        await loadData();
      } catch (err) { setMessage(err.message, "error"); }
    });
    $("bulkStaffEnableBtn")?.addEventListener("click", async () => {
      try {
        const res = await readJson(await api("/platform/bulk/staff-status", { method: "POST", body: JSON.stringify({ staff_ids: [...state.selectedStaff], active: 1 }) }));
        setMessage(`Enabled ${res.updated} account(s).`, "success");
        await loadData();
      } catch (err) { setMessage(err.message, "error"); }
    });
    $("bulkStaffDisableBtn")?.addEventListener("click", async () => {
      try {
        const res = await readJson(await api("/platform/bulk/staff-status", { method: "POST", body: JSON.stringify({ staff_ids: [...state.selectedStaff], active: 0 }) }));
        setMessage(`Disabled ${res.updated} account(s).`, "success");
        await loadData();
      } catch (err) { setMessage(err.message, "error"); }
    });
    $("bulkStaffDeleteBtn")?.addEventListener("click", async () => {
      if (!window.confirm(`Permanently delete ${state.selectedStaff.size} selected account(s)?`)) return;
      try {
        const res = await readJson(await api("/platform/bulk/delete-staff", { method: "POST", body: JSON.stringify({ staff_ids: [...state.selectedStaff] }) }));
        setMessage(`Deleted ${res.deleted} account(s).`, "success");
        await loadData();
      } catch (err) { setMessage(err.message, "error"); }
    });

    // Bulk Support, Cache, Session Revocation & Backup
    $("bulkResolveSupportBtn")?.addEventListener("click", async () => {
      try {
        const res = await readJson(await api("/platform/bulk/resolve-support", { method: "POST" }));
        setMessage(`Marked ${res.updated} open ticket(s) resolved.`, "success");
        await loadData();
      } catch (err) { setMessage(err.message, "error"); }
    });
    const doClearCache = async () => {
      try {
        await readJson(await api("/platform/cache/clear", { method: "POST" }));
        setMessage("Public page information refreshed.", "success");
      } catch (err) { setMessage(err.message, "error"); }
    };
    $("platformClearCacheBtn")?.addEventListener("click", doClearCache);
    $("platformOverviewCacheClearBtn")?.addEventListener("click", doClearCache);

    const themeBtn = $("platformThemeToggle");
    if (themeBtn) {
      const syncThemeIcon = () => {
        const dark = document.documentElement.getAttribute("data-theme") === "dark";
        themeBtn.textContent = dark ? "☀" : "☾";
        themeBtn.title = dark ? "Switch to light mode" : "Switch to dark mode";
      };
      syncThemeIcon();
      themeBtn.addEventListener("click", () => {
        const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
        document.documentElement.setAttribute("data-theme", next);
        try { localStorage.setItem("eventnexus_theme", next); } catch {}
        syncThemeIcon();
      });
    }

    $("platformRevokeSessionsBtn")?.addEventListener("click", async () => {
      if (!window.confirm("Sign out EVERY active user and admin session across all devices right now?")) return;
      try {
        const res = await readJson(await api("/platform/sessions/revoke-all", { method: "POST" }));
        setMessage(res.message || "All active sessions revoked.", "success");
        clearLegacyTokens();
        setTimeout(() => window.location.reload(), 1200);
      } catch (err) { setMessage(err.message, "error"); }
    });

    $("platformDownloadBackupBtn")?.addEventListener("click", async (event) => {
      const btn = event.currentTarget;
      if (btn.disabled) return;
      btn.disabled = true;
      try {
        const res = await api("/platform/backup");
        if (!res.ok) throw new Error("Backup failed.");
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `eventnexus-backup-${new Date().toISOString().slice(0, 10)}.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
        setMessage("Complete platform backup downloaded.", "success");
      } catch (err) { setMessage(err.message, "error"); }
      finally { btn.disabled = false; }
    });

    // Sync Platform Control silently when switching back to this tab
    let lastPlatformTabSync = 0;
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState !== "visible") return;
      if ($("platformApp")?.hidden) return;
      if (document.querySelector("dialog[open]")) return;
      const now = Date.now();
      if (now - lastPlatformTabSync < 15000) return;
      lastPlatformTabSync = now;
      loadData().catch(() => {});
    });

    $("platformRunReminders").addEventListener("click", async () => {
      try {
        const res = await readJson(await api("/reminders/run", { method: "POST" }));
        const s = res.stats || {};
        setMessage(s.mailerConfigured ? `Sent ${s.sent_24h || 0} day-before, ${s.sent_1h || 0} hour-before, and ${s.sent_post || 0} after-event reminders.` : "Email reminders aren't set up yet. Use MailPilot to send participant updates.", s.mailerConfigured ? "success" : "info");
        await loadData();
      } catch (err) { setMessage(err.message, "error"); }
    });

    $("platformExportSubscribers").addEventListener("click", () => {
      if (!state.newsletter.length) return setMessage("No subscribers to export.", "info");
      downloadCsv("eventnexus-newsletter-subscribers.csv", ["Email", "Source", "Subscribed At"], state.newsletter.map((s) => [s.email, s.source || "footer", s.created_at || ""]));
    });

    $("platformExportLogsBtn")?.addEventListener("click", () => {
      if (!state.audit.length) return setMessage("No activity to download.", "info");
      downloadCsv("eventnexus-activity-log.csv", ["Time", "Category", "Summary", "Actor"], state.audit.map((e) => { const h = humanizeAuditEntry(e); return [formatDate(e.created_at), h.label, h.summary, e.actor || "System"]; }));
    });

    $("platformEventSearch").addEventListener("input", renderEvents);
    $("platformAttendeeSearch").addEventListener("input", renderAttendees);
    $("platformAuditSearch")?.addEventListener("input", renderAudit);
    $("platformAuditCategory")?.addEventListener("change", renderAudit);
    document.querySelectorAll("[data-platform-view]").forEach((b) => b.addEventListener("click", () => switchView(b.dataset.platformView)));
    document.querySelectorAll("[data-platform-jump]").forEach((b) => b.addEventListener("click", () => switchView(b.dataset.platformJump)));
    document.querySelector(".platform-main").addEventListener("click", handleTableAction);
    checkExistingSession();
  });
})();
