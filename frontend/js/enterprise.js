/* ==========================================================================
   EVENTNEXUS ENTERPRISE MODULE (Powered by Ascent Circle)
   PWA Offline Sync • Multi-Club Portals • Ticket Tiers • Hackathon Teams •
   Custom Forms • Live Polls & Q&A • Online Payments • Badges PDF • RBAC • Webhooks
   ========================================================================== */
(function () {
  const OFFLINE_QUEUE_KEY = "eventnexus_offline_checkin_queue";

  // 1. Register PWA Service Worker
  if ("serviceWorker" in navigator && window.location.protocol.startsWith("http")) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    });
  }

  // Helper to read/write offline gate check-in queue
  function getOfflineQueue() {
    try {
      return JSON.parse(localStorage.getItem(OFFLINE_QUEUE_KEY) || "[]");
    } catch {
      return [];
    }
  }

  function saveOfflineQueue(list) {
    localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(list));
    updateOfflineSyncUi();
  }

  function updateOfflineSyncUi() {
    const bar = document.getElementById("offlineSyncBar");
    const label = document.getElementById("offlineSyncLabel");
    if (!bar || !label) return;
    const q = getOfflineQueue();
    if (q.length > 0 || !navigator.onLine) {
      bar.style.display = "flex";
      label.textContent = !navigator.onLine
        ? `Offline Mode • ${q.length} queued scans`
        : `Pending Sync • ${q.length} offline scans`;
    } else {
      bar.style.display = "none";
    }
  }

  window.queueOfflineCheckIn = function (passCode) {
    const q = getOfflineQueue();
    if (!q.some((i) => i.pass_code === passCode)) {
      q.push({ pass_code: passCode, scanned_at: new Date().toISOString() });
      saveOfflineQueue(q);
    }
  };

  async function syncOfflineQueueNow() {
    const q = getOfflineQueue();
    if (q.length === 0 || !navigator.onLine) return;
    try {
      const res = await adminFetch("/registrations/offline-sync", {
        method: "POST",
        body: JSON.stringify({ items: q })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        saveOfflineQueue([]);
        if (typeof setInlineMessage === "function") {
          setInlineMessage("checkInStatusMsg", `Synced ${data.synced} offline gate scans successfully.`, "success", 6000);
        }
        if (typeof showToast === "function") {
          showToast("Offline scans synced", `${data.synced} verified (${data.failed} unmatched).`, "success");
        }
        if (typeof refreshAdminData === "function") refreshAdminData();
      }
    } catch {
      // Retry later when online
    }
  }

  window.addEventListener("online", () => {
    updateOfflineSyncUi();
    syncOfflineQueueNow();
  });
  window.addEventListener("offline", updateOfflineSyncUi);

  // =========================================================================
  // PUBLIC PORTAL: MULTI-CLUB / TENANT WORKSPACES
  // =========================================================================
  let activeClubId = "all";

  async function initPortalClubs() {
    const strip = document.getElementById("clubStrip");
    if (!strip) return;

    const pathMatch = window.location.pathname.match(/^\/c\/([a-z0-9-]+)\/?$/i);
    let urlSlug = pathMatch ? pathMatch[1].toLowerCase() : new URLSearchParams(window.location.search).get("club");

    try {
      if (!urlSlug) {
        const hostRes = await fetch(`${API_BASE}/workspace/by-host`).catch(() => null);
        if (hostRes?.ok) {
          const tenant = await hostRes.json();
          urlSlug = tenant.slug;
        }
      }
      const res = await fetch(`${API_BASE}/clubs`);
      if (!res.ok) return;
      const clubs = await res.json();
      if (!Array.isArray(clubs) || clubs.length === 0) return;

      if (urlSlug) {
        const matched = clubs.find((c) => c.slug.toLowerCase() === urlSlug.toLowerCase());
        strip.classList.add("club-strip-portal");
        strip.style.display = "block";
        if (!matched) {
          activeClubId = "workspace-not-found";
          window._activeClubFilter = activeClubId;
          strip.innerHTML = `<div class="club-portal-banner"><div><small>COMMUNITY PORTAL</small><strong>Workspace not found</strong><p>This workspace link may have changed. Browse all public events instead.</p></div><a href="index.html" class="btn btn-secondary btn-sm">Browse all events</a></div>`;
          if (typeof renderPortalView === "function") renderPortalView();
          return;
        }
        activeClubId = String(matched.club_id);
        window._activeClubFilter = activeClubId;
        if (matched.accent_color) document.documentElement.style.setProperty("--accent", matched.accent_color);
        document.title = `${matched.name} — EventNexus`;
        const logo = /^https:\/\//i.test(matched.logo_url || "")
          ? `<img src="${escapeHtml(matched.logo_url)}" alt="" loading="lazy">`
          : `<span class="club-portal-mark" aria-hidden="true">${escapeHtml(String(matched.name || "E").slice(0, 1).toUpperCase())}</span>`;
        strip.innerHTML = `<div class="club-portal-banner"><div class="club-portal-identity">${logo}<div><small>COMMUNITY PORTAL</small><strong>${escapeHtml(matched.name)}</strong><p>${escapeHtml(matched.tagline || "Discover events from this community.")}</p></div></div><span class="club-portal-powered">Powered by <strong>EventNexus</strong></span></div>`;
        if (typeof renderPortalView === "function") renderPortalView();
        return;
      }

      strip.style.display = "flex";
      strip.classList.remove("club-strip-portal");
      const renderChips = () => {
        strip.innerHTML =
          `<button type="button" class="club-chip ${activeClubId === "all" ? "active" : ""}" data-club-id="all">All communities</button>` +
          clubs
            .map(
              (c) => `
              <button type="button" class="club-chip ${String(activeClubId) === String(c.club_id) ? "active" : ""}" data-club-id="${c.club_id}" data-accent="${escapeHtml(c.accent_color || "#4f46e5")}">
                <span class="club-dot" style="background:${escapeHtml(c.accent_color || "#4f46e5")};"></span>
                ${escapeHtml(c.name)}
              </button>`
            )
            .join("");

        strip.querySelectorAll("[data-club-id]").forEach((btn) => {
          btn.addEventListener("click", () => {
            activeClubId = btn.dataset.clubId;
            window._activeClubFilter = activeClubId;
            const color = btn.dataset.accent || "#4f46e5";
            document.documentElement.style.setProperty("--accent", activeClubId === "all" ? "#4f46e5" : color);
            renderChips();
            if (typeof renderPortalView === "function") renderPortalView();
          });
        });
      };

      renderChips();
    } catch {
      // Optional clubs strip
    }
  }

  // =========================================================================
  // EVENT DETAIL: TICKET TIERS + LIVE POLLS + UPVOTED Q&A
  // =========================================================================
  async function initEventDetailEnterprise() {
    const eventId = new URLSearchParams(window.location.search).get("id");
    if (!eventId) return;

    // Ticket Tiers
    try {
      const res = await fetch(`${API_BASE}/events/${eventId}/tiers`);
      if (res.ok) {
        const data = await res.json();
        const tiers = data.tiers || [];
        const card = document.getElementById("eventTiersCard");
        const list = document.getElementById("eventTiersList");
        if (card && list && tiers.length > 0) {
          card.style.display = "block";
          list.innerHTML = tiers
            .map((t) => {
              const rem = t.max_slots ? Math.max(0, Number(t.max_slots) - Number(t.sold_count || 0)) : null;
              return `
                <div class="tier-card" style="cursor:default;">
                  <div style="font-weight:700; font-size:14.5px; margin-bottom:4px;">${escapeHtml(t.name)}</div>
                  <div class="mono" style="font-size:16px; font-weight:800; color:var(--accent); margin-bottom:4px;">${formatFee(t.price)}</div>
                  <div style="font-size:12px; color:var(--text-muted);">${rem === null ? "Open quota" : rem === 0 ? "Sold out" : `${rem} of ${t.max_slots} left`}</div>
                </div>
              `;
            })
            .join("");
        }
      }
    } catch {}

    // Live Polls & Q&A
    async function loadLiveEngage() {
      try {
        const res = await fetch(`${API_BASE}/events/${eventId}/engage`);
        if (!res.ok) return;
        const data = await res.json();
        renderPublicPolls(data.polls || []);
        renderPublicQa(data.qa || []);
      } catch {}
    }

    function renderPublicPolls(polls) {
      const wrap = document.getElementById("livePollsContainer");
      const div = document.getElementById("engageDivider");
      if (!wrap) return;
      const activePolls = polls.filter((p) => p.active);
      if (div) div.style.display = activePolls.length > 0 ? "block" : "none";
      if (activePolls.length === 0) {
        wrap.innerHTML = "";
        return;
      }

      const votedSet = new Set(JSON.parse(localStorage.getItem("eventnexus_voted_polls") || "[]"));
      wrap.innerHTML = activePolls
        .map((p) => {
          const total = (p.votes || []).reduce((s, v) => s + Number(v || 0), 0);
          const alreadyVoted = votedSet.has(p.poll_id);
          return `
            <div class="poll-card">
              <div style="display:flex; justify-content:space-between; gap:8px; margin-bottom:6px;">
                <strong style="font-size:14px;">${escapeHtml(p.question)}</strong>
                <span class="mono" style="font-size:11.5px; color:var(--text-muted);">${total} votes</span>
              </div>
              ${(p.options || [])
                .map((opt, idx) => {
                  const count = Number((p.votes || [])[idx] || 0);
                  const pct = total > 0 ? Math.round((count / total) * 100) : 0;
                  return `
                    <button type="button" class="poll-option-btn" ${alreadyVoted ? "disabled" : ""} onclick="voteLivePoll(${p.poll_id}, ${idx})">
                      <span class="poll-option-fill" style="width:${pct}%;"></span>
                      <span style="position:relative; z-index:1; font-weight:500;">${escapeHtml(opt)}</span>
                      <span class="mono" style="position:relative; z-index:1; font-size:12px; color:var(--text-secondary);">${pct}% (${count})</span>
                    </button>
                  `;
                })
                .join("")}
            </div>
          `;
        })
        .join("");
    }

    function renderPublicQa(items) {
      const list = document.getElementById("liveQaList");
      if (!list) return;
      if (items.length === 0) {
        list.innerHTML = `<p style="font-size:13px; color:var(--text-muted);">No audience questions yet. Be the first to ask!</p>`;
        return;
      }
      list.innerHTML = items
        .map(
          (q) => `
          <div class="qa-item">
            <button type="button" class="upvote-btn" onclick="upvoteQaQuestion(${q.qa_id})" title="Upvote question">
              <span>▲</span>
              <span>${q.upvotes}</span>
            </button>
            <div style="flex:1; min-width:0;">
              <div style="display:flex; align-items:center; gap:8px; margin-bottom:4px; flex-wrap:wrap;">
                <strong style="font-size:13px;">${escapeHtml(q.author_name)}</strong>
                ${q.answered ? `<span class="badge badge-success" style="font-size:10.5px;">Answered</span>` : ""}
              </div>
              <p style="font-size:13.5px; color:var(--text-primary);">${escapeHtml(q.question)}</p>
            </div>
          </div>
        `
        )
        .join("");
    }

    window.voteLivePoll = async function (pollId, optionIndex) {
      const res = await fetch(`${API_BASE}/polls/${pollId}/vote`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ option_index: optionIndex })
      });
      if (res.ok) {
        const voted = JSON.parse(localStorage.getItem("eventnexus_voted_polls") || "[]");
        if (!voted.includes(pollId)) voted.push(pollId);
        localStorage.setItem("eventnexus_voted_polls", JSON.stringify(voted));
        showToast("Vote recorded", "Thanks for participating!", "success");
        loadLiveEngage();
      }
    };

    window.upvoteQaQuestion = async function (qaId) {
      const res = await fetch(`${API_BASE}/qa/${qaId}/upvote`, { method: "POST" });
      if (res.ok) loadLiveEngage();
    };

    async function lockFormSubmit(formEl, task) {
      const btn = formEl?.querySelector('button[type="submit"], button:not([type])');
      if (btn?.disabled) return;
      if (btn) btn.disabled = true;
      try {
        await task();
      } finally {
        if (btn) btn.disabled = false;
      }
    }

    document.getElementById("qaSubmitForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      await lockFormSubmit(e.currentTarget, async () => {
        const qInput = document.getElementById("qaQuestionInput");
        const aInput = document.getElementById("qaAuthorInput");
        const res = await fetch(`${API_BASE}/events/${eventId}/qa`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            author_name: aInput?.value.trim() || "Attendee",
            question: qInput?.value.trim() || ""
          })
        });
        const data = await res.json();
        if (res.ok && data.success) {
          qInput.value = "";
          setInlineMessage("qaFormMsg", "Your question has been added to the live speaker queue.", "success", 4000);
          loadLiveEngage();
        } else {
          setInlineMessage("qaFormMsg", data.error || "Could not submit question.", "error");
        }
      });
    });

    loadLiveEngage();
  }

  // =========================================================================
  // BOOKING CHECKOUT: TIERS + HACKATHON TEAMS + CUSTOM QUESTIONS + ONLINE PAY
  // =========================================================================
  let bookingQuestions = [];

  async function initBookingEnterprise() {
    const params = new URLSearchParams(window.location.search);
    const eventId = params.get("event_id") || params.get("id");
    if (!eventId) return;

    // 1. Ticket Tiers
    try {
      const [evRes, tierRes, qRes] = await Promise.all([
        fetch(`${API_BASE}/events/${eventId}`),
        fetch(`${API_BASE}/events/${eventId}/tiers`),
        fetch(`${API_BASE}/events/${eventId}/questions`)
      ]);

      if (evRes.ok) {
        const ev = await evRes.json();
        if (ev.team_enabled) {
          const teamGroup = document.getElementById("hackathonTeamGroup");
          if (teamGroup) teamGroup.style.display = "flex";
          document.querySelectorAll("[data-team-mode]").forEach((btn) => {
            btn.addEventListener("click", () => {
              document.querySelectorAll("[data-team-mode]").forEach((b) => b.classList.remove("active"));
              btn.classList.add("active");
              const mode = btn.dataset.teamMode;
              document.getElementById("teamModeInput").value = mode;
              document.getElementById("teamCreateWrap").style.display = mode === "create" ? "block" : "none";
              document.getElementById("teamJoinWrap").style.display = mode === "join" ? "block" : "none";
            });
          });
        }
      }

      if (tierRes.ok) {
        const { tiers = [] } = await tierRes.json();
        const group = document.getElementById("ticketTierGroup");
        const cards = document.getElementById("bookingTierCards");
        if (group && cards && tiers.length > 0) {
          group.style.display = "flex";
          cards.innerHTML = tiers
            .map((t, idx) => {
              const rem = t.max_slots ? Math.max(0, Number(t.max_slots) - Number(t.sold_count || 0)) : null;
              return `
                <div class="tier-card ${idx === 0 ? "selected" : ""}" data-tier-id="${t.tier_id}" data-tier-price="${t.price}">
                  <div style="font-weight:700; font-size:14px;">${escapeHtml(t.name)}</div>
                  <div class="mono" style="font-size:15px; font-weight:800; color:var(--accent); margin:3px 0;">${formatFee(t.price)}</div>
                  <div style="font-size:11.5px; color:var(--text-muted);">${rem === null ? "Available" : rem === 0 ? "Sold out" : `${rem} left`}</div>
                </div>
              `;
            })
            .join("");

          const selectTier = (cardEl) => {
            cards.querySelectorAll(".tier-card").forEach((c) => c.classList.remove("selected"));
            cardEl.classList.add("selected");
            document.getElementById("selectedTierId").value = cardEl.dataset.tierId;
            const price = Number(cardEl.dataset.tierPrice || 0);
            document.getElementById("summaryTotalFee").textContent = formatFee(price);
            const promoGroup = document.getElementById("promoCodeGroup");
            if (promoGroup) promoGroup.style.display = price > 0 ? "flex" : "none";
          };

          const first = cards.querySelector(".tier-card");
          if (first) selectTier(first);
          cards.querySelectorAll(".tier-card").forEach((c) => c.addEventListener("click", () => selectTier(c)));
        }
      }

      if (qRes.ok) {
        const { questions = [] } = await qRes.json();
        bookingQuestions = questions;
        const group = document.getElementById("customQuestionsGroup");
        const fields = document.getElementById("customQuestionsFields");
        if (group && fields && questions.length > 0) {
          group.style.display = "flex";
          fields.innerHTML = questions
            .map((q) => {
              const reqStar = q.required ? `<span class="req">*</span>` : "";
              const reqAttr = q.required ? "required" : "";
              if (q.field_type === "select") {
                return `
                  <div class="form-group">
                    <label class="form-label" for="cq_${q.question_id}">${escapeHtml(q.label)} ${reqStar}</label>
                    <select id="cq_${q.question_id}" class="select-control" style="width:100%;" ${reqAttr}>
                      <option value="">Select...</option>
                      ${(q.options || []).map((o) => `<option value="${escapeHtml(o)}">${escapeHtml(o)}</option>`).join("")}
                    </select>
                  </div>`;
              }
              if (q.field_type === "checkbox") {
                return `
                  <div class="form-group full">
                    <label style="display:inline-flex; align-items:center; gap:8px; font-size:13.5px;">
                      <input type="checkbox" id="cq_${q.question_id}" ${reqAttr}>
                      <span>${escapeHtml(q.label)} ${reqStar}</span>
                    </label>
                  </div>`;
              }
              return `
                <div class="form-group">
                  <label class="form-label" for="cq_${q.question_id}">${escapeHtml(q.label)} ${reqStar}</label>
                  <input type="${q.field_type === "url" ? "url" : "text"}" id="cq_${q.question_id}" class="input-control" placeholder="${q.field_type === "url" ? "https://..." : "Your answer"}" ${reqAttr}>
                </div>`;
            })
            .join("");
        }
      }
    } catch {}
  }

  window.getEnterpriseRegistrationExtras = function () {
    const custom_answers = {};
    bookingQuestions.forEach((q) => {
      const el = document.getElementById(`cq_${q.question_id}`);
      if (!el) return;
      custom_answers[q.question_id] = q.field_type === "checkbox" ? (el.checked ? "Yes" : "") : el.value.trim();
    });
    const tierIdVal = document.getElementById("selectedTierId")?.value;
    const teamMode = document.getElementById("teamModeInput")?.value || "solo";
    return {
      tier_id: tierIdVal ? Number(tierIdVal) : null,
      team_mode: teamMode === "solo" ? "" : teamMode,
      team_name: document.getElementById("teamNameInput")?.value.trim() || "",
      team_invite_code: document.getElementById("teamInviteInput")?.value.trim().toUpperCase() || "",
      custom_answers
    };
  };

  window.enhanceDigitalPassEnterprise = function (result) {
    const passCode = result.pass_code || "";
    const fee = Number(result.fee_amount || 0);
    const isWait = result.status === "waitlisted";

    const extraEl = document.getElementById("passExtraMeta");
    if (extraEl && result.team_name) {
      extraEl.innerHTML = `Team: <strong>${escapeHtml(result.team_name)}</strong> &bull; Share Invite Code: <code class="mono" style="color:var(--accent); font-weight:700;">${escapeHtml(result.team_invite_code)}</code>`;
    }

    const invBtn = document.getElementById("passInvoiceBtn");
    if (invBtn && !isWait) {
      invBtn.style.display = "inline-flex";
      invBtn.onclick = () => window.open(`${API_BASE}/invoice?pass_code=${encodeURIComponent(passCode)}`, "_blank", "noopener");
    }

    const payBtn = document.getElementById("passPayOnlineBtn");
    const payStatus = document.getElementById("passPaymentStatus");
    const paymentDue = !isWait && fee > 0 && result.payment_status !== "paid";
    const onlinePaymentUnavailable = result.online_payment_available === false;
    if (payStatus) {
      payStatus.style.display = paymentDue && onlinePaymentUnavailable ? "block" : "none";
      payStatus.textContent = paymentDue && onlinePaymentUnavailable
        ? "Online payment is not available yet. Your registration is saved and payment is still due. Contact the organiser for payment options."
        : "";
    }
    if (payBtn && paymentDue && !onlinePaymentUnavailable) {
      let pendingRazorpayVerification = null;
      const getPendingStripePayment = () => {
        try {
          const pending = JSON.parse(sessionStorage.getItem("eventnexus_pending_payment") || "null");
          return pending?.pass_code === passCode ? pending : null;
        } catch { return null; }
      };
      payBtn.style.display = "inline-flex";
      if (getPendingStripePayment()) payBtn.textContent = "Retry Payment Confirmation";
      payBtn.onclick = async () => {
        payBtn.disabled = true;
        const pendingStripe = getPendingStripePayment();
        payBtn.textContent = pendingStripe || pendingRazorpayVerification ? "Checking payment..." : "Starting checkout...";
        try {
          if (pendingStripe) {
            const response = await fetch(`${API_BASE}/payments/verify`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ provider: "stripe", session_id: pendingStripe.session_id, pass_code: passCode })
            });
            const data = await response.json();
            if (response.ok && data.success) {
              sessionStorage.removeItem("eventnexus_pending_payment");
              result.payment_status = "paid";
              result.payment_reference = data.payment_reference;
              payBtn.style.display = "none";
              document.getElementById("passFeeInfo").textContent = `${formatFee(fee)} • Paid Online (${data.payment_reference})`;
              showToast("Payment settled", "Your registration and invoice are ready.", "success");
            } else {
              showToast("Payment confirmation pending", data.error || "Try confirming again in a moment.", "info");
              payBtn.disabled = false;
              payBtn.textContent = "Retry Payment Confirmation";
            }
            return;
          }

          if (pendingRazorpayVerification) {
            const response = await fetch(`${API_BASE}/payments/verify`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ pass_code: passCode, ...pendingRazorpayVerification })
            });
            const data = await response.json();
            if (response.ok && data.success) {
              pendingRazorpayVerification = null;
              payBtn.style.display = "none";
              document.getElementById("passFeeInfo").textContent = `${formatFee(fee)} • Paid Online (${data.payment_reference})`;
              showToast("Payment settled", "Your invoice PDF is ready.", "success");
            } else {
              showToast("Payment confirmation pending", data.error || "Try confirming again in a moment.", "info");
              payBtn.disabled = false;
              payBtn.textContent = "Retry Payment Confirmation";
            }
            return;
          }

          const orderRes = await fetch(`${API_BASE}/payments/create-order`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ pass_code: passCode })
          });
          const orderData = await orderRes.json();
          if (!orderRes.ok || !orderData.success) {
            showToast("Checkout error", orderData.error || "Could not start payment.", "error");
            payBtn.disabled = false;
            payBtn.textContent = "Pay Online Now";
            return;
          }

          if (orderData.provider === "stripe" && orderData.checkout_url) {
            const state = window.captureDigitalPassState?.();
            if (state && orderData.session_id) {
              sessionStorage.setItem("eventnexus_pending_payment", JSON.stringify({
                state,
                session_id: orderData.session_id,
                pass_code: passCode
              }));
            }
            window.location.href = orderData.checkout_url;
            return;
          }

          const verifyPayment = async (paymentDetails) => {
            const verifyRes = await fetch(`${API_BASE}/payments/verify`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ pass_code: passCode, ...paymentDetails })
            });
            const vData = await verifyRes.json();
            if (verifyRes.ok && vData.success) {
              payBtn.style.display = "none";
              document.getElementById("passFeeInfo").textContent = `${formatFee(fee)} • Paid Online (${vData.payment_reference})`;
              showToast("Payment settled", "Your invoice PDF is ready.", "success");
              return true;
            }
            showToast("Payment pending", vData.error || "Payment has not been confirmed yet.", "error");
            return false;
          };

          if (orderData.provider === "razorpay") {
            if (typeof window.Razorpay !== "function") throw new Error("Razorpay Checkout did not load. Refresh and try again.");
            const checkout = new window.Razorpay({
              key: orderData.key_id,
              amount: orderData.order.amount,
              currency: orderData.order.currency,
              name: "EventNexus",
              description: `Event registration: ${result.event_name || "Event pass"}`,
              order_id: orderData.order.id,
              prefill: { name: result.name || "", email: result.email || "" },
              theme: { color: "#6d5efc" },
              handler: async (response) => {
                pendingRazorpayVerification = {
                  provider: "razorpay",
                  order_id: response.razorpay_order_id,
                  payment_id: response.razorpay_payment_id,
                  signature: response.razorpay_signature
                };
                let verified = false;
                try { verified = await verifyPayment(pendingRazorpayVerification); }
                catch { showToast("Payment confirmation pending", "Retry confirmation from the pass card in a moment.", "info"); }
                if (verified) pendingRazorpayVerification = null;
                if (!verified) {
                  payBtn.disabled = false;
                  payBtn.textContent = "Retry Payment Confirmation";
                }
              },
              modal: {
                ondismiss: () => {
                  payBtn.disabled = false;
                  payBtn.textContent = pendingRazorpayVerification ? "Retry Payment Confirmation" : "Pay Online Now";
                }
              }
            });
            checkout.on("payment.failed", () => {
              payBtn.disabled = false;
              payBtn.textContent = "Pay Online Now";
              showToast("Payment failed", "No payment was recorded. You can try again.", "error");
            });
            checkout.open();
            return;
          }

          const verified = await verifyPayment({ provider: orderData.provider, order_id: orderData.order_id || "" });
          if (!verified) {
            payBtn.disabled = false;
            payBtn.textContent = "Pay Online Now";
          }
        } catch {
          showToast("Checkout error", "Could not start online payment. Please try again.", "error");
          payBtn.disabled = false;
          payBtn.textContent = getPendingStripePayment() || pendingRazorpayVerification ? "Retry Payment Confirmation" : "Pay Online Now";
        }
      };
    }
  };

  async function handleStripePaymentReturn() {
    const sessionId = new URLSearchParams(window.location.search).get("session_id");
    const cancelled = new URLSearchParams(window.location.search).get("payment_cancelled") === "1";
    if (!sessionId && !cancelled) return;
    let pending = null;
    try { pending = JSON.parse(sessionStorage.getItem("eventnexus_pending_payment") || "null"); } catch {}
    let clearPending = cancelled;
    if (pending?.state && window.restoreDigitalPassState?.(pending.state)) {
      if (sessionId && sessionId === pending.session_id) {
        try {
          const response = await fetch(`${API_BASE}/payments/verify`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ provider: "stripe", session_id: sessionId, pass_code: pending.pass_code })
          });
          const data = await response.json();
          if (response.ok && data.success) {
            pending.state.result.payment_status = "paid";
            pending.state.result.payment_reference = data.payment_reference;
            window.restoreDigitalPassState(pending.state);
            showToast("Payment settled", "Your registration and invoice are ready.", "success");
            clearPending = true;
          } else {
            showToast("Payment confirmation pending", data.error || "Refresh this page in a moment to check again.", "info");
          }
        } catch {
          showToast("Payment confirmation pending", "Your checkout returned, but the server could not confirm it yet.", "info");
        }
      } else if (cancelled) {
        showToast("Checkout cancelled", "Your registration is saved and payment is still due.", "info");
      }
      if (clearPending) sessionStorage.removeItem("eventnexus_pending_payment");
    }
    if (clearPending) {
      const cleanUrl = new URL(window.location.href);
      cleanUrl.searchParams.delete("session_id");
      cleanUrl.searchParams.delete("payment_cancelled");
      window.history.replaceState({}, "", cleanUrl.pathname + cleanUrl.search + cleanUrl.hash);
    }
  }

  // =========================================================================
  // ADMIN CONSOLE: RBAC + BADGES PDF + TIERS/QUESTIONS/POLLS/QA/TEAMS + ENTERPRISE TAB
  // =========================================================================
  window.applyStaffRoleUi = function (role, name, email) {
    const cleanRole = role || "super_admin";
    const isPlatformOwner = cleanRole === "super_admin" && String(email || "").toLowerCase() === "ascentcircle.official@gmail.com";
    const qs = new URLSearchParams(window.location.search);
    const platformTools = qs.get("platformTools") === "1" || Boolean(qs.get("manage")) || qs.get("create") === "1" || qs.get("action") === "create";
    if (isPlatformOwner && document.body.dataset.page === "admin" && !platformTools) {
      window.location.replace("platform-admin.html");
      return;
    }
    document.body.classList.remove("role-super_admin", "role-organizer", "role-volunteer");
    document.body.classList.add(`role-${cleanRole}`);
    const sidebarPlatformLink = document.getElementById("sidebarPlatformAdminLink");
    if (sidebarPlatformLink) {
      sidebarPlatformLink.style.display = isPlatformOwner ? "flex" : "none";
    }
    const badge = document.getElementById("staffRoleBadge");
    if (badge) {
      badge.textContent =
        cleanRole === "volunteer" ? "Scanner Mode" : cleanRole === "organizer" ? "Organizer Panel" : platformTools ? "Platform Event Tools" : "Platform Admin";
    }
    if (platformTools) {
      const topbarSubtitle = document.getElementById("topbarSubtitle");
      if (topbarSubtitle) topbarSubtitle.textContent = "Platform-wide event operations. You can manage events across all workspaces.";
    }
    if (cleanRole === "volunteer" && typeof switchAdminView === "function") {
      switchAdminView("attendees");
      if (typeof setInlineMessage === "function") {
        setInlineMessage("adminGlobalBanner", `Signed in as ${name || "Volunteer"} (Scanner-Only Gate Mode).`, "success", 5000);
      }
    }
  };

  window.exportSubscribersCsv = function () {
    const subs = window._cachedNewsletterSubs || [];
    if (subs.length === 0) {
      return showToast("No subscribers yet", "Visitors who subscribe in the footer appear here.", "info");
    }
    if (typeof exportToCsv === "function") {
      exportToCsv(
        "eventnexus-newsletter-subscribers.csv",
        ["Email", "Source", "Subscribed At"],
        subs.map((s) => [s.email, s.source || "footer", s.created_at || ""])
      );
      showToast("Subscribers exported", `Exported ${subs.length} emails — ready to import into mailpilot.cv.`, "success");
    }
  };

  window.updateSupportTicketStatus = async function (ticketId, status) {
    const res = await adminFetch(`/support/${ticketId}`, {
      method: "PATCH",
      body: JSON.stringify({ status })
    });
    if (res.ok) {
      showToast("Ticket updated", `Marked as ${status}.`, "success");
      refreshEnterpriseAdminData();
    } else {
      showToast("Update failed", "Could not update support ticket.", "error");
    }
  };

  window.downloadEventBadgesPdf = function (eventId) {
    if (!eventId) return;
    if (typeof window.downloadAuthenticatedPdf === "function") {
      window.downloadAuthenticatedPdf(`/events/${eventId}/badges-pdf`, `eventnexus-badges-${eventId}.pdf`);
    }
  };

  window.downloadEventIdCardsPdf = function (eventId) {
    if (!eventId) return;
    if (typeof window.downloadAuthenticatedPdf === "function") {
      window.downloadAuthenticatedPdf(`/events/${eventId}/participant-id-cards-pdf`, `eventnexus-participant-id-cards-${eventId}.pdf`);
    }
  };

  async function loadProgramEnterpriseExtras(eventId) {
    if (!eventId) return;
    const [tierRes, qRes, engRes, teamRes] = await Promise.all([
      fetch(`${API_BASE}/events/${eventId}/tiers`).catch(() => null),
      fetch(`${API_BASE}/events/${eventId}/questions`).catch(() => null),
      fetch(`${API_BASE}/events/${eventId}/engage`).catch(() => null),
      adminFetch(`/events/${eventId}/teams`).catch(() => null)
    ]);

    if (tierRes?.ok) {
      const { tiers = [] } = await tierRes.json();
      const el = document.getElementById("adminTiersList");
      if (el) {
        el.innerHTML =
          tiers.length === 0
            ? `<p style="font-size:13px; color:var(--text-muted);">No ticket tiers configured (uses default event fee).</p>`
            : tiers
                .map(
                  (t) => `
                  <div class="agenda-item" style="justify-content:space-between; align-items:center; padding:10px 12px;">
                    <div><strong>${escapeHtml(t.name)}</strong> <span class="mono" style="color:var(--accent); margin-left:6px;">${formatFee(t.price)}</span> <span style="font-size:12px; color:var(--text-muted);">(${t.sold_count || 0}/${t.max_slots || "∞"})</span></div>
                    <button type="button" class="btn-icon-sm danger" onclick="deleteTicketTier(${t.tier_id})">${ICONS.trash}</button>
                  </div>`
                )
                .join("");
      }
    }

    if (qRes?.ok) {
      const { questions = [] } = await qRes.json();
      const el = document.getElementById("adminQuestionsList");
      if (el) {
        el.innerHTML =
          questions.length === 0
            ? `<p style="font-size:13px; color:var(--text-muted);">No custom registration fields added.</p>`
            : questions
                .map(
                  (q) => `
                  <div class="agenda-item" style="justify-content:space-between; align-items:center; padding:10px 12px;">
                    <div><strong>${escapeHtml(q.label)}</strong> <span class="badge badge-neutral" style="font-size:10.5px;">${escapeHtml(q.field_type)}</span> ${q.required ? `<span class="badge badge-accent" style="font-size:10.5px;">Required</span>` : ""}</div>
                    <button type="button" class="btn-icon-sm danger" onclick="deleteCustomQuestion(${q.question_id})">${ICONS.trash}</button>
                  </div>`
                )
                .join("");
      }
    }

    if (engRes?.ok) {
      const { polls = [], qa = [] } = await engRes.json();
      const pEl = document.getElementById("adminPollsList");
      if (pEl) {
        pEl.innerHTML =
          polls.length === 0
            ? `<p style="font-size:13px; color:var(--text-muted);">No live polls created yet.</p>`
            : polls
                .map((p) => {
                  const total = (p.votes || []).reduce((s, v) => s + Number(v || 0), 0);
                  return `
                    <div class="agenda-item" style="justify-content:space-between; align-items:center; padding:10px 12px;">
                      <div><strong>${escapeHtml(p.question)}</strong> <span class="mono" style="font-size:11.5px; color:var(--text-muted);">(${total} votes • ${p.active ? "Open" : "Closed"})</span></div>
                      <div class="table-actions">
                        <button type="button" class="btn btn-secondary btn-sm" onclick="toggleAdminPoll(${p.poll_id})">${p.active ? "Close" : "Reopen"}</button>
                        <button type="button" class="btn-icon-sm danger" onclick="deleteAdminPoll(${p.poll_id})">${ICONS.trash}</button>
                      </div>
                    </div>`;
                })
                .join("");
      }

      const qEl = document.getElementById("adminQaList");
      if (qEl) {
        qEl.innerHTML =
          qa.length === 0
            ? `<p style="font-size:13px; color:var(--text-muted);">No audience questions submitted yet.</p>`
            : qa
                .map(
                  (item) => `
                  <div class="agenda-item" style="justify-content:space-between; align-items:center; padding:10px 12px;">
                    <div style="flex:1; min-width:0;">
                      <span class="mono" style="color:var(--accent); font-weight:700;">▲${item.upvotes}</span>
                      <strong style="margin-left:6px; font-size:13px;">${escapeHtml(item.question)}</strong>
                      <span style="font-size:11.5px; color:var(--text-muted);"> — ${escapeHtml(item.author_name)}</span>
                    </div>
                    <div class="table-actions">
                      <button type="button" class="btn btn-secondary btn-sm" onclick="toggleAdminQaAnswer(${item.qa_id})">${item.answered ? "Answered ✓" : "Mark Answered"}</button>
                      <button type="button" class="btn-icon-sm danger" onclick="deleteAdminQa(${item.qa_id})">${ICONS.trash}</button>
                    </div>
                  </div>`
                )
                .join("");
      }
    }

    if (teamRes?.ok) {
      const { teams = [] } = await teamRes.json();
      const tEl = document.getElementById("adminTeamsList");
      if (tEl) {
        tEl.innerHTML =
          teams.length === 0
            ? `<p style="font-size:13px; color:var(--text-muted);">No hackathon teams registered for this event yet.</p>`
            : `<div style="display:flex; flex-direction:column; gap:10px;">${teams
                .map(
                  (tm) => `
                  <div class="agenda-item" style="justify-content:space-between; align-items:flex-start;">
                    <div>
                      <div style="font-weight:700; font-size:14px;">${escapeHtml(tm.team_name)} <span class="mono" style="font-size:12px; color:var(--accent); margin-left:6px;">${escapeHtml(tm.invite_code)}</span></div>
                      <div style="font-size:12.5px; color:var(--text-secondary); margin-top:3px;">Members (${tm.member_count}/${tm.max_members}): ${escapeHtml(tm.members || "None")}</div>
                    </div>
                  </div>`
                )
                .join("")}</div>`;
      }
    }
  }

  window.loadProgramEnterpriseExtras = loadProgramEnterpriseExtras;

  function formatWorkspaceMoney(value) {
    return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(Number(value || 0));
  }

  function renderWorkspaceLogo(url) {
    const preview = document.getElementById("workspaceLogoPreview");
    const empty = document.getElementById("workspaceLogoPreviewEmpty");
    const remove = document.getElementById("removeWorkspaceLogoBtn");
    if (!preview || !empty || !remove) return;
    if (url) {
      preview.src = url;
      preview.hidden = false;
      empty.hidden = true;
      remove.hidden = !url.startsWith("/api/workspace-logo/");
    } else {
      preview.removeAttribute("src");
      preview.hidden = true;
      empty.hidden = false;
      remove.hidden = true;
    }
  }

  function renderWorkspaceSetup(workspace) {
    const root = document.getElementById("workspaceSetupChecklist");
    if (!root) return;
    const steps = [
      { label: "Name your workspace", detail: "Give your events a clear community identity.", done: Boolean(workspace.name), action: "profile" },
      { label: "Add your brand", detail: "Add a tagline, logo, or accent color.", done: Boolean(workspace.tagline || workspace.logo_url), action: "profile" },
      { label: "Publish your first event", detail: "Create an event to make your portal useful.", done: Number(workspace.event_count) > 0, action: "event" },
      { label: "Bring in your team", detail: "Invite a teammate to help run event day.", done: Number(workspace.team_count) > 0, action: "team" }
    ];
    const complete = steps.filter((step) => step.done).length;
    document.getElementById("workspaceSetupProgress").textContent = `${complete} of ${steps.length} complete`;
    document.getElementById("workspaceSetupSummary").textContent = complete === steps.length ? "You’re set. Your workspace is ready to grow." : "A few quick steps will get your event workspace ready.";
    root.innerHTML = steps.map((step) => `
      <div class="workspace-setup-row ${step.done ? "is-complete" : ""}">
        <span class="workspace-setup-mark" aria-hidden="true">${step.done ? "✓" : ""}</span>
        <div><strong>${escapeHtml(step.label)}</strong><small>${escapeHtml(step.detail)}</small></div>
        ${step.done ? `<span class="workspace-setup-done">Done</span>` : `<button type="button" class="btn btn-ghost btn-sm" data-workspace-setup-action="${step.action}">Set up</button>`}
      </div>`).join("");
    root.querySelectorAll("[data-workspace-setup-action]").forEach((button) => {
      button.addEventListener("click", () => {
        if (button.dataset.workspaceSetupAction === "event") {
          window.switchAdminView?.("events");
          setTimeout(() => document.querySelector("[data-open-create-event]")?.click(), 80);
        } else if (button.dataset.workspaceSetupAction === "team") {
          document.getElementById("workspaceInviteNameInput")?.focus();
        } else {
          document.getElementById("workspaceNameInput")?.focus();
        }
      });
    });
  }

  async function loadWorkspaceTeam() {
    const list = document.getElementById("workspaceTeamList");
    if (!list) return;
    const res = await adminFetch("/workspace/team").catch(() => null);
    if (!res?.ok) {
      list.innerHTML = `<p class="workspace-empty">Could not load team access. Refresh and try again.</p>`;
      return;
    }
    const data = await res.json();
    const members = Array.isArray(data.members) ? data.members : [];
    const invitations = Array.isArray(data.invitations) ? data.invitations : [];
    const countLabel = document.getElementById("workspaceTeamCountLabel");
    if (countLabel) countLabel.textContent = `${members.length} ${members.length === 1 ? "person" : "people"}`;
    const memberRows = members.map((member) => `
      <div class="workspace-team-row">
        <span class="workspace-team-avatar" aria-hidden="true">${escapeHtml(String(member.name || "?").trim().slice(0, 1).toUpperCase())}</span>
        <div class="workspace-team-person"><strong>${escapeHtml(member.name)}</strong><small>${escapeHtml(member.email)} · ${escapeHtml(member.role === "organizer" ? "Workspace organizer" : "Event volunteer")}</small></div>
        <span class="workspace-member-state ${member.active ? "active" : "inactive"}">${member.active ? "Active" : "Access paused"}</span>
        ${member.role === "volunteer" ? `<button type="button" class="btn btn-ghost btn-sm" data-team-toggle="${Number(member.staff_id)}">${member.active ? "Pause" : "Restore"}</button>` : ""}
      </div>`).join("");
    const inviteRows = invitations.map((invite) => {
      const status = invite.display_status || invite.status;
      const delivery = invite.delivery_status === "failed" ? "Delivery failed" : invite.delivery_status === "sent" ? "Email sent" : "Email not configured";
      const resend = status === "pending" ? `<button type="button" class="btn btn-ghost btn-sm" data-invite-resend="${Number(invite.invitation_id)}">Resend</button>` : "";
      const revoke = status === "pending" ? `<button type="button" class="btn btn-ghost btn-sm danger" data-invite-revoke="${Number(invite.invitation_id)}">Revoke</button>` : "";
      return `<div class="workspace-team-row workspace-invite-row"><span class="workspace-team-avatar pending" aria-hidden="true">✉</span><div class="workspace-team-person"><strong>${escapeHtml(invite.name)}</strong><small>${escapeHtml(invite.email)} · ${escapeHtml(invite.role === "organizer" ? "Workspace organizer" : "Event volunteer")} · ${escapeHtml(delivery)}${invite.delivery_error ? ` · ${escapeHtml(invite.delivery_error)}` : ""}</small></div><span class="workspace-member-state ${status === "pending" ? "pending" : "inactive"}">${escapeHtml(status)}</span>${resend}${revoke}</div>`;
    }).join("");
    list.innerHTML = `${memberRows || `<p class="workspace-empty">No teammates yet. Send an invitation to add event-day help.</p>`}${inviteRows}`;
  }

  async function loadWorkspaceAnalytics(days = 30) {
    const chart = document.getElementById("workspaceAnalyticsChart");
    if (!chart) return;
    chart.innerHTML = `<p class="workspace-empty">Loading performance data…</p>`;
    const res = await adminFetch(`/workspace/analytics?days=${encodeURIComponent(days)}`).catch(() => null);
    if (!res?.ok) {
      chart.innerHTML = `<p class="workspace-empty">Could not load performance data. Refresh and try again.</p>`;
      return;
    }
    const data = await res.json();
    const summary = data.summary || {};
    document.getElementById("workspaceAnalyticsKpis").innerHTML = `
      <div>Registrations<strong>${Number(summary.registrations || 0).toLocaleString("en-IN")}</strong></div>
      <div>Event page visits<strong>${Number(summary.views || 0).toLocaleString("en-IN")}</strong></div>
      <div title="Registrations divided by recorded event detail page visits">Visit → registration<strong>${Number(summary.conversion_rate || 0).toFixed(1)}%</strong></div>
      <div>Check-ins<strong>${Number(summary.checked_in || 0).toLocaleString("en-IN")}</strong></div>
      <div>Ticket revenue<strong>${formatWorkspaceMoney(summary.revenue)}</strong></div>`;
    const trend = Array.isArray(data.trend) ? data.trend : [];
    if (!trend.length) chart.innerHTML = `<p class="workspace-empty">No registrations in this period yet. Share your event portal to get started.</p>`;
    else {
      const peak = Math.max(1, ...trend.map((row) => Number(row.registrations || 0)));
      chart.innerHTML = `<div class="workspace-bars" role="img" aria-label="Daily registrations over the last ${Number(data.days)} days">${trend.map((row) => {
        const amount = Number(row.registrations || 0);
        const height = Math.max(amount ? 8 : 3, Math.round((amount / peak) * 100));
        const date = new Date(`${String(row.day).slice(0, 10)}T12:00:00`);
        return `<div class="workspace-bar-item" title="${escapeHtml(date.toLocaleDateString())}: ${amount} registrations"><span class="workspace-bar-value">${amount}</span><i style="height:${height}%"></i><small>${escapeHtml(date.toLocaleDateString("en-IN", { day: "numeric", month: "short" }))}</small></div>`;
      }).join("")}</div>`;
    }
    const sources = Array.isArray(data.sources) ? data.sources : [];
    document.getElementById("workspaceAnalyticsSources").innerHTML = sources.length
      ? `<div class="workspace-source-heading">Top registration sources</div><div class="workspace-source-list">${sources.map((source) => `<div><span>${escapeHtml(source.source)}</span><strong>${Number(source.registrations || 0).toLocaleString("en-IN")}</strong></div>`).join("")}</div>`
      : `<div class="workspace-source-heading">Top registration sources</div><p class="workspace-empty">Source data appears as referrals and UTM links are used.</p>`;
    const eventRows = Array.isArray(data.events) ? data.events : [];
    document.getElementById("workspaceAnalyticsEvents").innerHTML = eventRows.length
      ? `<div class="workspace-analytics-table-wrap"><table class="workspace-analytics-table"><thead><tr><th>Event</th><th>Page views</th><th>Registrations</th><th>Checked in</th><th>Revenue</th></tr></thead><tbody>${eventRows.map((event) => `<tr><td><strong>${escapeHtml(event.event_name)}</strong><small>${escapeHtml(String(event.event_date || "").slice(0, 10))}</small></td><td>${Number(event.views || 0).toLocaleString("en-IN")}</td><td>${Number(event.registrations || 0).toLocaleString("en-IN")}</td><td>${Number(event.checked_in || 0).toLocaleString("en-IN")}</td><td>${formatWorkspaceMoney(event.revenue)}</td></tr>`).join("")}</tbody></table></div>`
      : `<p class="workspace-empty">Create an event to see performance here.</p>`;
  }

  function renderWorkspaceDomain(workspace) {
    const input = document.getElementById("workspaceDomainInput");
    const status = document.getElementById("workspaceDomainStatus");
    const instructions = document.getElementById("workspaceDomainInstructions");
    const verify = document.getElementById("verifyWorkspaceDomainBtn");
    if (!input || !status || !instructions || !verify) return;
    input.value = workspace.custom_domain || "";
    if (!workspace.custom_domain) {
      status.textContent = "No custom domain connected.";
      instructions.hidden = true;
      verify.hidden = true;
      return;
    }
    status.textContent = workspace.custom_domain_verified
      ? `${workspace.custom_domain} ownership is verified. Confirm your hosting provider routes it and HTTPS is enabled before sharing.`
      : `${workspace.custom_domain} is waiting for DNS ownership verification.`;
    instructions.hidden = Boolean(workspace.custom_domain_verified);
    verify.hidden = Boolean(workspace.custom_domain_verified);
    if (!workspace.custom_domain_verified) instructions.innerHTML = `<strong>Verify this domain with DNS:</strong><div><span>TXT host</span><code>_eventnexus-verify.${escapeHtml(workspace.custom_domain)}</code></div><div><span>Value</span><code id="workspaceDomainTokenValue">Requesting verification value…</code></div><div id="workspaceCnameRow" hidden><span>CNAME to</span><code id="workspaceCnameTarget"></code></div><p>Add the TXT ownership record and point the domain to your hosting provider. DNS changes can take a few minutes.</p>`;
    if (!workspace.custom_domain_verified) {
      adminFetch("/workspace/domain-token").then(async (res) => {
        if (!res.ok) return;
        const data = await res.json();
        const token = document.getElementById("workspaceDomainTokenValue");
        if (token && data.txt_value) token.textContent = data.txt_value;
        const cnameRow = document.getElementById("workspaceCnameRow");
        const cnameTarget = document.getElementById("workspaceCnameTarget");
        if (cnameRow && cnameTarget && data.cname_target) {
          cnameTarget.textContent = data.cname_target;
          cnameRow.hidden = false;
        }
      }).catch(() => {});
    }
  }

  async function loadWorkspaceSettings() {
    const nameInput = document.getElementById("workspaceNameInput");
    if (!nameInput) return;
    const res = await adminFetch("/workspace").catch(() => null);
    if (!res?.ok) {
      setInlineMessage("workspaceFormMsg", "Could not load this workspace. Refresh and try again.", "error");
      return;
    }
    const workspace = await res.json();
    nameInput.value = workspace.name || "";
    document.getElementById("workspaceTaglineInput").value = workspace.tagline || "";
    document.getElementById("workspaceLogoInput").value = workspace.logo_url && !workspace.logo_url.startsWith("/api/workspace-logo/") ? workspace.logo_url : "";
    document.getElementById("workspaceColorInput").value = /^#[0-9a-fA-F]{6}$/.test(workspace.accent_color || "") ? workspace.accent_color : "#4f46e5";
    document.getElementById("workspaceSlugInput").value = workspace.slug || "";
    const appOrigin = (window.EVENTNEXUS_PUBLIC_ORIGIN || window.location.origin).replace(/\/$/, "");
    const publicUrl = workspace.custom_domain_verified
      ? `https://${workspace.custom_domain}`
      : `${appOrigin}/c/${encodeURIComponent(workspace.slug)}`;
    document.getElementById("workspacePublicUrl").textContent = publicUrl;
    document.getElementById("openWorkspaceUrlBtn").href = publicUrl;
    document.getElementById("workspaceEventCount").textContent = workspace.event_count ?? 0;
    document.getElementById("workspaceTeamCount").textContent = workspace.team_count ?? 0;
    renderWorkspaceLogo(workspace.logo_url || "");
    renderWorkspaceSetup(workspace);
    renderWorkspaceDomain(workspace);
    const state = document.getElementById("workspaceSaveState");
    if (state) state.textContent = `Workspace created ${new Date(workspace.created_at).toLocaleDateString()}`;
    await Promise.all([loadWorkspaceTeam(), loadWorkspaceAnalytics(document.getElementById("workspaceAnalyticsDays")?.value || 30)]);
  }

  async function refreshEnterpriseAdminData() {
    if (document.body.classList.contains("role-volunteer")) return;

    const isSuperAdmin = document.body.classList.contains("role-super_admin");
    const [clubsRes, hooksRes, remRes, staffRes, supRes, subRes] = await Promise.all([
      adminFetch(isSuperAdmin ? "/clubs" : "/workspace").catch(() => null),
      isSuperAdmin ? adminFetch("/webhooks").catch(() => null) : Promise.resolve(null),
      isSuperAdmin ? adminFetch("/reminders/stats").catch(() => null) : Promise.resolve(null),
      isSuperAdmin ? adminFetch("/staff").catch(() => null) : Promise.resolve(null),
      isSuperAdmin ? adminFetch("/support").catch(() => null) : Promise.resolve(null),
      isSuperAdmin ? adminFetch("/newsletter").catch(() => null) : Promise.resolve(null)
    ]);

    if (supRes?.ok) {
      const tickets = await supRes.json().catch(() => []);
      const supEl = document.getElementById("adminSupportList");
      if (supEl) {
        supEl.innerHTML =
          tickets.length === 0
            ? `<div style="font-size:13px; color:var(--text-muted);">No support requests submitted yet.</div>`
            : tickets
                .map(
                  (t) => `
                  <div class="agenda-item" style="justify-content:space-between; align-items:flex-start; gap:12px; padding:12px 14px;">
                    <div style="flex:1;">
                      <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap; margin-bottom:4px;">
                        <span class="mono" style="font-size:12px; font-weight:700; color:var(--accent);">${escapeHtml(t.ticket_ref)}</span>
                        <span class="badge ${t.status === "resolved" ? "badge-success" : "badge-warning"}">${escapeHtml(t.status)}</span>
                        <span class="badge badge-neutral">${escapeHtml(t.category)}</span>
                      </div>
                      <div style="font-size:13.5px; font-weight:600;">${escapeHtml(t.name)} <span style="font-weight:400; color:var(--text-muted);">(${escapeHtml(t.email)})</span></div>
                      <div style="font-size:13px; color:var(--text-secondary); margin-top:4px;">${escapeHtml(t.message)}</div>
                    </div>
                    <button type="button" class="btn btn-secondary btn-sm" onclick="updateSupportTicketStatus(${t.ticket_id}, '${t.status === "resolved" ? "open" : "resolved"}')">
                      ${t.status === "resolved" ? "Reopen" : "Mark Resolved"}
                    </button>
                  </div>`
                )
                .join("");
      }
    }

    if (subRes?.ok) {
      const subs = await subRes.json().catch(() => []);
      window._cachedNewsletterSubs = subs;
      const countEl = document.getElementById("adminSubscribersCount");
      if (countEl) countEl.textContent = `${subs.length} subscriber${subs.length === 1 ? "" : "s"}`;
      const listEl = document.getElementById("adminSubscribersList");
      if (listEl) {
        listEl.innerHTML =
          subs.length === 0
            ? "No newsletter subscribers yet."
            : `<strong>Recent Event Alert Subscribers:</strong> ${subs.slice(0, 12).map((s) => escapeHtml(s.email)).join(", ")}${subs.length > 12 ? ` (+${subs.length - 12} more)` : ""}`;
      }
    }

    if (clubsRes?.ok) {
      const clubsPayload = await clubsRes.json();
      const clubs = Array.isArray(clubsPayload) ? clubsPayload : [clubsPayload];
      const sel = document.getElementById("eventClubId");
      if (sel) {
        const cur = sel.value;
        sel.innerHTML = isSuperAdmin
          ? `<option value="">Default (Ascent Circle)</option>` + clubs.map((c) => `<option value="${c.club_id}">${escapeHtml(c.name)}</option>`).join("")
          : clubs.map((c) => `<option value="${c.club_id}">Your workspace — ${escapeHtml(c.name)}</option>`).join("");
        if (!isSuperAdmin && clubs[0]) sel.value = String(clubs[0].club_id);
        else if (cur) sel.value = cur;
      }
      const staffClubSel = document.getElementById("staffClubId");
      if (staffClubSel) {
        const cur = staffClubSel.value;
        staffClubSel.innerHTML = `<option value="">Select workspace</option>` + clubs.map((c) => `<option value="${c.club_id}">${escapeHtml(c.name)}</option>`).join("");
        if (cur) staffClubSel.value = cur;
      }
      const list = document.getElementById("adminClubsList");
      if (list) {
        list.innerHTML = clubs
          .map(
            (c) => `
            <div class="agenda-item" style="justify-content:space-between; align-items:center; padding:10px 12px;">
              <div style="display:flex; align-items:center; gap:10px;">
                <span class="club-dot" style="width:12px; height:12px; background:${escapeHtml(c.accent_color)};"></span>
                <div>
                  <strong>${escapeHtml(c.name)}</strong> <a href="${(window.EVENTNEXUS_PUBLIC_ORIGIN || "").replace(/\/$/, "")}/c/${escapeHtml(c.slug)}" target="_blank" rel="noopener noreferrer" class="mono" style="font-size:12px; color:var(--accent); margin-left:6px;">/c/${escapeHtml(c.slug)} ↗</a>
                  <div style="font-size:12px; color:var(--text-muted);">${escapeHtml(c.tagline || "")} (${c.event_count || 0} events)</div>
                </div>
              </div>
              <button type="button" class="btn-icon-sm danger superadmin-only" onclick="deleteClubWorkspace(${c.club_id})">${ICONS.trash}</button>
            </div>`
          )
          .join("");
      }
    }

    if (staffRes?.ok) {
      const staff = await staffRes.json();
      const tbody = document.getElementById("adminStaffBody");
      if (tbody) {
        tbody.innerHTML =
          staff.length === 0
            ? `<tr><td colspan="4" style="text-align:center; color:var(--text-muted); padding:20px;">No additional staff accounts created yet.</td></tr>`
            : staff
                .map(
                  (s) => `
                  <tr>
                    <td><div class="cell-primary">${escapeHtml(s.name)}</div><div class="cell-secondary">${escapeHtml(s.email)}</div></td>
                    <td><span class="badge badge-accent">${escapeHtml(s.role)}</span></td>
                    <td><span class="badge ${s.active ? "badge-success" : "badge-neutral"}">${s.active ? "Active" : "Disabled"}</span></td>
                    <td>
                      <div class="table-actions">
                        <button type="button" class="btn btn-secondary btn-sm" onclick="toggleStaffUser(${s.staff_id})">${s.active ? "Disable" : "Enable"}</button>
                        <button type="button" class="btn-icon-sm danger" onclick="deleteStaffUser(${s.staff_id})">${ICONS.trash}</button>
                      </div>
                    </td>
                  </tr>`
                )
                .join("");
      }
    }

    if (hooksRes?.ok) {
      const hooks = await hooksRes.json();
      const list = document.getElementById("adminWebhooksList");
      if (list) {
        list.innerHTML =
          hooks.length === 0
            ? `<p style="font-size:13px; color:var(--text-muted);">No Discord or Slack webhooks configured yet.</p>`
            : hooks
                .map(
                  (h) => `
                  <div class="agenda-item" style="justify-content:space-between; align-items:center; padding:10px 12px;">
                    <div style="min-width:0; flex:1;">
                      <strong>${escapeHtml(h.name)}</strong> <span class="badge badge-neutral" style="font-size:10.5px;">${escapeHtml(h.channel_type)}</span>
                      <div class="mono" style="font-size:11px; color:var(--text-muted); overflow:hidden; text-overflow:ellipsis;">${escapeHtml(h.url_hint || "URL configured")}</div>
                    </div>
                    <div class="table-actions">
                      <button type="button" class="btn btn-secondary btn-sm" onclick="testAdminWebhook(${h.webhook_id})">Test</button>
                      <button type="button" class="btn-icon-sm danger" onclick="deleteAdminWebhook(${h.webhook_id})">${ICONS.trash}</button>
                    </div>
                  </div>`
                )
                .join("");
      }
    }

    if (remRes?.ok) {
      const data = await remRes.json();
      const box = document.getElementById("reminderStatsBox");
      if (box) {
        const counts = Object.fromEntries((data.breakdown || []).map((r) => [r.reminder_type, r.count]));
        box.innerHTML = `
          <div class="summary-list">
            <div class="summary-row"><span>SMTP Delivery Engine</span><span><span class="badge ${data.mailer_configured ? "badge-success" : "badge-warning"}">${data.mailer_configured ? "Configured" : "SMTP Not Set"}</span></span></div>
            <div class="summary-row"><span>24-Hour Reminders Sent</span><span class="mono">${counts["24h"] || 0}</span></div>
            <div class="summary-row"><span>1-Hour Reminders Sent</span><span class="mono">${counts["1h"] || 0}</span></div>
            <div class="summary-row"><span>Post-Event Certificate Drips</span><span class="mono">${counts["post_event"] || 0}</span></div>
          </div>
        `;
      }
    }
  }

  window.refreshEnterpriseAdminData = refreshEnterpriseAdminData;

  function initAdminEnterpriseBindings() {
    document.getElementById("syncOfflineBtn")?.addEventListener("click", syncOfflineQueueNow);
    updateOfflineSyncUi();

    document.querySelector('[data-admin-view="workspace"]')?.addEventListener("click", loadWorkspaceSettings);
    document.getElementById("workspaceAnalyticsDays")?.addEventListener("change", (event) => loadWorkspaceAnalytics(event.target.value));
    document.getElementById("workspaceLogoFile")?.addEventListener("change", async (event) => {
      const file = event.target.files?.[0];
      if (!file) return;
      if (!["image/png", "image/jpeg", "image/webp"].includes(file.type) || file.size > 1024 * 1024) {
        event.target.value = "";
        setInlineMessage("workspaceFormMsg", "Choose a PNG, JPEG, or WebP image up to 1 MB.", "error");
        return;
      }
      const button = document.getElementById("workspaceSaveBtn");
      button.disabled = true;
      try {
        const res = await adminFetch("/workspace/logo", { method: "PUT", headers: { "Content-Type": file.type }, body: file });
        const data = await res.json();
        if (!res.ok || !data.success) throw new Error(data.error || "Logo upload failed.");
        document.getElementById("workspaceLogoInput").value = "";
        renderWorkspaceLogo(`${data.logo_url}?v=${Date.now()}`);
        setInlineMessage("workspaceFormMsg", "Workspace logo uploaded.", "success", 4000);
      } catch (error) {
        setInlineMessage("workspaceFormMsg", error.message || "Could not upload this logo.", "error");
      } finally {
        button.disabled = false;
        event.target.value = "";
      }
    });
    document.getElementById("removeWorkspaceLogoBtn")?.addEventListener("click", async () => {
      const res = await adminFetch("/workspace/logo", { method: "DELETE" }).catch(() => null);
      if (res?.ok) {
        renderWorkspaceLogo("");
        setInlineMessage("workspaceFormMsg", "Uploaded workspace logo removed.", "success", 4000);
      } else {
        setInlineMessage("workspaceFormMsg", "Could not remove the uploaded logo.", "error");
      }
    });
    document.getElementById("workspaceForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const button = document.getElementById("workspaceSaveBtn");
      button.disabled = true;
      button.textContent = "Saving...";
      try {
        const res = await adminFetch("/workspace", {
          method: "PATCH",
          body: JSON.stringify({
            name: document.getElementById("workspaceNameInput").value.trim(),
            tagline: document.getElementById("workspaceTaglineInput").value.trim(),
            logo_url: document.getElementById("workspaceLogoInput").value.trim(),
            accent_color: document.getElementById("workspaceColorInput").value
          })
        });
        const data = await res.json();
        if (res.ok && data.success) {
          setInlineMessage("workspaceFormMsg", "Workspace profile saved. Your public portal has been updated.", "success", 4500);
          loadWorkspaceSettings();
        } else {
          setInlineMessage("workspaceFormMsg", data.error || "Could not save workspace settings.", "error");
        }
      } catch {
        setInlineMessage("workspaceFormMsg", "Could not reach EventNexus. Try again.", "error");
      } finally {
        button.disabled = false;
        button.textContent = "Save workspace profile";
      }
    });
    document.getElementById("workspaceDomainForm")?.addEventListener("submit", async (event) => {
      event.preventDefault();
      const button = document.getElementById("workspaceDomainSaveBtn");
      button.disabled = true;
      try {
        const res = await adminFetch("/workspace/domain", { method: "PATCH", body: JSON.stringify({ domain: document.getElementById("workspaceDomainInput").value.trim() }) });
        const data = await res.json();
        if (!res.ok || !data.success) throw new Error(data.error || "Could not save this domain.");
        setInlineMessage("workspaceDomainStatus", data.domain ? "Domain saved. Add the TXT record below to verify ownership." : "Custom domain removed.", "success", 6000);
        await loadWorkspaceSettings();
      } catch (error) {
        setInlineMessage("workspaceDomainStatus", error.message || "Could not save this domain.", "error");
      } finally {
        button.disabled = false;
      }
    });
    document.getElementById("workspaceSlugForm")?.addEventListener("submit", async (event) => {
      event.preventDefault();
      const button = document.getElementById("workspaceSlugSaveBtn");
      button.disabled = true;
      try {
        const res = await adminFetch("/workspace/slug", { method: "PATCH", body: JSON.stringify({ slug: document.getElementById("workspaceSlugInput").value.trim().toLowerCase() }) });
        const data = await res.json();
        if (!res.ok || !data.success) throw new Error(data.error || "Could not update portal address.");
        setInlineMessage("workspaceSlugMsg", "Portal address updated. Use the new link when sharing.", "success", 5000);
        await loadWorkspaceSettings();
      } catch (error) {
        setInlineMessage("workspaceSlugMsg", error.message || "Could not update portal address.", "error");
      } finally {
        button.disabled = false;
      }
    });
    document.getElementById("verifyWorkspaceDomainBtn")?.addEventListener("click", async () => {
      const button = document.getElementById("verifyWorkspaceDomainBtn");
      button.disabled = true;
      try {
        const res = await adminFetch("/workspace/domain/verify", { method: "POST", body: JSON.stringify({}) });
        const data = await res.json();
        if (!res.ok || !data.success) throw new Error(data.error || "Domain verification did not complete.");
        setInlineMessage("workspaceDomainStatus", `${data.domain} ownership is verified. Confirm hosting and HTTPS before sharing.`, "success", 8000);
        await loadWorkspaceSettings();
      } catch (error) {
        setInlineMessage("workspaceDomainStatus", error.message || "Could not verify this domain.", "error");
      } finally {
        button.disabled = false;
      }
    });
    document.getElementById("workspaceInviteForm")?.addEventListener("submit", async (event) => {
      event.preventDefault();
      const button = document.getElementById("workspaceInviteSubmitBtn");
      button.disabled = true;
      button.textContent = "Sending invitation…";
      try {
        const res = await adminFetch("/workspace/invitations", { method: "POST", body: JSON.stringify({ name: document.getElementById("workspaceInviteNameInput").value.trim(), email: document.getElementById("workspaceInviteEmailInput").value.trim(), role: document.getElementById("workspaceInviteRoleInput").value }) });
        const data = await res.json();
        if (!res.ok && !data.success) throw new Error(data.error || "Could not create invitation.");
        event.target.reset();
        const message = data.delivery_status === "sent" ? "Secure invitation email sent. The link expires in 48 hours." : data.error || "Invitation created. Email delivery is not configured.";
        setInlineMessage("workspaceTeamMsg", message, data.delivery_status === "failed" ? "error" : "success", 8000);
        if (data.invite_url) {
          const link = document.createElement("a");
          link.href = data.invite_url;
          link.target = "_blank";
          link.rel = "noopener";
          link.textContent = "Open the invitation link";
          link.style.marginLeft = "8px";
          document.getElementById("workspaceTeamMsg")?.append(" ", link);
        }
        await loadWorkspaceTeam();
      } catch (error) {
        setInlineMessage("workspaceTeamMsg", error.message || "Could not send the invitation.", "error");
      } finally {
        button.disabled = false;
        button.textContent = "Invite teammate";
      }
    });
    document.getElementById("workspaceTeamList")?.addEventListener("click", async (event) => {
      const toggle = event.target.closest("[data-team-toggle]");
      const resend = event.target.closest("[data-invite-resend]");
      const revoke = event.target.closest("[data-invite-revoke]");
      try {
        if (toggle) {
          const res = await adminFetch(`/workspace/team/${Number(toggle.dataset.teamToggle)}/toggle`, { method: "PATCH", body: JSON.stringify({}) });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || "Could not change teammate access.");
        } else if (resend) {
          const res = await adminFetch(`/workspace/invitations/${Number(resend.dataset.inviteResend)}/resend`, { method: "POST", body: JSON.stringify({}) });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || "Could not resend invitation.");
          setInlineMessage("workspaceTeamMsg", "Invitation email resent. The previous link has been replaced.", "success", 5000);
        } else if (revoke) {
          const res = await adminFetch(`/workspace/invitations/${Number(revoke.dataset.inviteRevoke)}`, { method: "DELETE" });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || "Could not revoke invitation.");
          setInlineMessage("workspaceTeamMsg", "Invitation revoked. Its link can no longer be used.", "success", 5000);
        } else return;
        await loadWorkspaceTeam();
      } catch (error) {
        setInlineMessage("workspaceTeamMsg", error.message || "Could not update team access.", "error");
      }
    });
    document.getElementById("exportWorkspaceBtn")?.addEventListener("click", async () => {
      const button = document.getElementById("exportWorkspaceBtn");
      button.disabled = true;
      button.textContent = "Preparing export…";
      try {
        const res = await adminFetch("/workspace/export");
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || "Could not export workspace data.");
        }
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = `eventnexus-workspace-${new Date().toISOString().slice(0, 10)}.json`;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        document.getElementById("workspaceExportState").textContent = "Export downloaded securely.";
      } catch (error) {
        document.getElementById("workspaceExportState").textContent = error.message || "Could not prepare export.";
      } finally {
        button.disabled = false;
        button.textContent = "Download workspace data";
      }
    });
    document.getElementById("copyWorkspaceUrlBtn")?.addEventListener("click", async () => {
      const url = document.getElementById("workspacePublicUrl")?.textContent || "";
      if (!url || url === "Loading workspace link...") return;
      try {
        await navigator.clipboard.writeText(url);
        showToast("Portal link copied", "Share it with your community.", "success");
      } catch {
        setInlineMessage("workspaceFormMsg", `Copy this portal link: ${url}`, "info", 7000);
      }
    });

    const progSel = document.getElementById("programEventSelect");
    progSel?.addEventListener("change", () => loadProgramEnterpriseExtras(progSel.value));

    document.getElementById("programBadgesPdfBtn")?.addEventListener("click", () => {
      const id = progSel?.value;
      if (!id) return showToast("Select event", "Choose an event first to print lanyard badges.", "info");
      window.downloadEventBadgesPdf(id);
    });

    async function withSubmitLock(formEl, task) {
      const btn = formEl?.querySelector('button[type="submit"], button:not([type])');
      if (btn?.disabled) return;
      if (btn) btn.disabled = true;
      try {
        await task();
      } finally {
        if (btn) btn.disabled = false;
      }
    }

    // Tier form
    document.getElementById("tierForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      await withSubmitLock(e.currentTarget, async () => {
        const evId = progSel?.value;
        if (!evId) return setInlineMessage("tierFormMsg", "Select an event above first.", "error");
        const res = await adminFetch(`/events/${evId}/tiers`, {
          method: "POST",
          body: JSON.stringify({
            name: document.getElementById("tierName").value.trim(),
            price: Number(document.getElementById("tierPrice").value || 0),
            max_slots: document.getElementById("tierSlots").value ? Number(document.getElementById("tierSlots").value) : null
          })
        });
        const data = await res.json();
        if (res.ok && data.success) {
          e.target.reset();
          setInlineMessage("tierFormMsg", "Ticket tier added.", "success", 4000);
          loadProgramEnterpriseExtras(evId);
        } else {
          setInlineMessage("tierFormMsg", data.error || "Failed to add tier.", "error");
        }
      });
    });

    // Custom question form
    document.getElementById("questionForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      await withSubmitLock(e.currentTarget, async () => {
        const evId = progSel?.value;
        if (!evId) return setInlineMessage("questionFormMsg", "Select an event above first.", "error");
        const res = await adminFetch(`/events/${evId}/questions`, {
          method: "POST",
          body: JSON.stringify({
            label: document.getElementById("qLabel").value.trim(),
            field_type: document.getElementById("qType").value,
            options: document.getElementById("qOptions").value,
            required: document.getElementById("qRequired").checked
          })
        });
        const data = await res.json();
        if (res.ok && data.success) {
          e.target.reset();
          setInlineMessage("questionFormMsg", "Custom field added to checkout form.", "success", 4000);
          loadProgramEnterpriseExtras(evId);
        } else {
          setInlineMessage("questionFormMsg", data.error || "Failed to add field.", "error");
        }
      });
    });

    // Poll form
    document.getElementById("pollForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      await withSubmitLock(e.currentTarget, async () => {
        const evId = progSel?.value;
        if (!evId) return setInlineMessage("pollFormMsg", "Select an event above first.", "error");
        const res = await adminFetch(`/events/${evId}/polls`, {
          method: "POST",
          body: JSON.stringify({
            question: document.getElementById("pollQuestion").value.trim(),
            options: document.getElementById("pollOptions").value
          })
        });
        const data = await res.json();
        if (res.ok && data.success) {
          e.target.reset();
          setInlineMessage("pollFormMsg", "Live poll published to event page.", "success", 4000);
          loadProgramEnterpriseExtras(evId);
        } else {
          setInlineMessage("pollFormMsg", data.error || "Failed to create poll.", "error");
        }
      });
    });

    // Staff RBAC form
    const staffRoleSelect = document.getElementById("staffRole");
    const staffWorkspaceSelect = document.getElementById("staffClubId");
    staffRoleSelect?.addEventListener("change", () => {
      const needsWorkspace = staffRoleSelect.value !== "super_admin";
      if (staffWorkspaceSelect) {
        staffWorkspaceSelect.required = needsWorkspace;
        if (!needsWorkspace) staffWorkspaceSelect.value = "";
      }
    });
    document.getElementById("staffForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      await withSubmitLock(e.currentTarget, async () => {
        const res = await adminFetch("/staff", {
          method: "POST",
          body: JSON.stringify({
            name: document.getElementById("staffName").value.trim(),
            email: document.getElementById("staffEmail").value.trim(),
            password: document.getElementById("staffPassword").value,
            role: document.getElementById("staffRole").value,
            club_id: document.getElementById("staffClubId").value ? Number(document.getElementById("staffClubId").value) : null
          })
        });
        const data = await res.json();
        if (res.ok && data.success) {
          e.target.reset();
          setInlineMessage("staffFormMsg", "Staff account created.", "success", 4000);
          refreshEnterpriseAdminData();
        } else {
          setInlineMessage("staffFormMsg", data.error || "Failed to create staff.", "error");
        }
      });
    });

    // Club workspace form
    document.getElementById("clubForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      await withSubmitLock(e.currentTarget, async () => {
        const res = await adminFetch("/clubs", {
          method: "POST",
          body: JSON.stringify({
            name: document.getElementById("clubName").value.trim(),
            slug: document.getElementById("clubSlug").value.trim(),
            tagline: document.getElementById("clubTagline").value.trim(),
            accent_color: document.getElementById("clubColor").value
          })
        });
        const data = await res.json();
        if (res.ok && data.success) {
          e.target.reset();
          document.getElementById("clubColor").value = "#4f46e5";
          setInlineMessage("clubFormMsg", `Club portal live at /c/${data.slug}`, "success", 5000);
          refreshEnterpriseAdminData();
        } else {
          setInlineMessage("clubFormMsg", data.error || "Failed to create club.", "error");
        }
      });
    });

    // Webhook form
    document.getElementById("webhookForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const res = await adminFetch("/webhooks", {
        method: "POST",
        body: JSON.stringify({
          name: document.getElementById("whName").value.trim(),
          channel_type: document.getElementById("whChannel").value,
          url: document.getElementById("whUrl").value.trim()
        })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        e.target.reset();
        setInlineMessage("webhookFormMsg", "Webhook saved and active.", "success", 4000);
        refreshEnterpriseAdminData();
      } else {
        setInlineMessage("webhookFormMsg", data.error || "Failed to save webhook.", "error");
      }
    });

    // Manual Reminder Cycle Trigger
    document.getElementById("runRemindersNowBtn")?.addEventListener("click", async () => {
      const btn = document.getElementById("runRemindersNowBtn");
      btn.disabled = true;
      btn.textContent = "Running...";
      try {
        const res = await adminFetch("/reminders/run", { method: "POST" });
        const data = await res.json();
        if (res.ok && data.success) {
          const s = data.stats;
          setInlineMessage(
            "reminderRunMsg",
            s.mailerConfigured
              ? `Scanned ${s.checked} bookings — sent ${s.sent_24h} (24h), ${s.sent_1h} (1h), ${s.sent_post} (post-event).`
              : "Scheduler ran, but SMTP is not configured in server/.env yet.",
            s.mailerConfigured ? "success" : "error",
            7000
          );
          refreshEnterpriseAdminData();
        }
      } finally {
        btn.disabled = false;
        btn.textContent = "Run Cycle Now";
      }
    });
  }

  // Global action hooks
  window.deleteTicketTier = async (id) => {
    if ((await adminFetch(`/tiers/${id}`, { method: "DELETE" })).ok) loadProgramEnterpriseExtras(document.getElementById("programEventSelect")?.value);
  };
  window.deleteCustomQuestion = async (id) => {
    if ((await adminFetch(`/questions/${id}`, { method: "DELETE" })).ok) loadProgramEnterpriseExtras(document.getElementById("programEventSelect")?.value);
  };
  window.toggleAdminPoll = async (id) => {
    if ((await adminFetch(`/polls/${id}/toggle`, { method: "PATCH" })).ok) loadProgramEnterpriseExtras(document.getElementById("programEventSelect")?.value);
  };
  window.deleteAdminPoll = async (id) => {
    if ((await adminFetch(`/polls/${id}`, { method: "DELETE" })).ok) loadProgramEnterpriseExtras(document.getElementById("programEventSelect")?.value);
  };
  window.toggleAdminQaAnswer = async (id) => {
    if ((await adminFetch(`/qa/${id}/answer`, { method: "PATCH" })).ok) loadProgramEnterpriseExtras(document.getElementById("programEventSelect")?.value);
  };
  window.deleteAdminQa = async (id) => {
    if ((await adminFetch(`/qa/${id}`, { method: "DELETE" })).ok) loadProgramEnterpriseExtras(document.getElementById("programEventSelect")?.value);
  };
  window.toggleStaffUser = async (id) => {
    if ((await adminFetch(`/staff/${id}/toggle`, { method: "PATCH" })).ok) refreshEnterpriseAdminData();
  };
  window.deleteStaffUser = async (id) => {
    if ((await adminFetch(`/staff/${id}`, { method: "DELETE" })).ok) refreshEnterpriseAdminData();
  };
  window.deleteClubWorkspace = async (id) => {
    if ((await adminFetch(`/clubs/${id}`, { method: "DELETE" })).ok) refreshEnterpriseAdminData();
  };
  window.deleteAdminWebhook = async (id) => {
    if ((await adminFetch(`/webhooks/${id}`, { method: "DELETE" })).ok) refreshEnterpriseAdminData();
  };
  window.testAdminWebhook = async (id) => {
    const res = await adminFetch(`/webhooks/${id}/test`, { method: "POST" });
    const data = await res.json();
    if (res.ok && data.success) {
      setInlineMessage("webhookFormMsg", "Test notification delivered successfully!", "success", 5000);
      showToast("Webhook delivered", "Check your Discord/Slack channel.", "success");
    } else {
      setInlineMessage("webhookFormMsg", data.error || "Webhook delivery failed.", "error");
    }
  };

  document.addEventListener("DOMContentLoaded", () => {
    const page = document.body.dataset.page;
    if (page === "portal") initPortalClubs();
    if (page === "event-detail") initEventDetailEnterprise();
    if (page === "booking") {
      initBookingEnterprise();
      handleStripePaymentReturn();
    }
    if (page === "admin") initAdminEnterpriseBindings();
  });
})();
