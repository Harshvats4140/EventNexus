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

  const $ = (id) => document.getElementById(id);
  const state = { role: "", mode: "login" };

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, (ch) => (
      { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]
    ));
  }

  function safeNextUrl(fallback) {
    const next = new URLSearchParams(window.location.search).get("next") || "";
    if (/^[a-zA-Z0-9._/-]+(\?[a-zA-Z0-9=&._%-]+)?(#[a-zA-Z0-9._-]+)?$/.test(next) && !next.startsWith("//")) {
      return next;
    }
    return fallback;
  }

  function setAlert(id, message, type = "error", actionHtml = "") {
    const el = $(id);
    if (!el) return;
    if (!message) {
      el.className = "form-alert";
      el.innerHTML = "";
      return;
    }
    el.className = `form-alert show ${type}`;
    el.innerHTML = `<div style="display:flex; flex-direction:column; gap:8px; width:100%;"><span>${escapeHtml(message)}</span>${actionHtml}</div>`;
  }

  function clearAllAlerts() {
    ["partLoginMsg", "partSignupMsg", "partForgotMsg", "orgLoginMsg", "orgSignupMsg", "orgForgotMsg"].forEach((id) => setAlert(id, ""));
  }

  function measurePasswordStrength(pw, minLen) {
    const s = String(pw || "");
    if (!s) return { pct: 0, label: "", color: "transparent" };
    let score = 0;
    if (s.length >= minLen) score++;
    if (s.length >= minLen + 4) score++;
    if (/[A-Z]/.test(s) && /[a-z]/.test(s)) score++;
    if (/\d/.test(s)) score++;
    if (/[^A-Za-z0-9]/.test(s)) score++;
    if (score <= 2) return { pct: 32, label: "Weak", color: "var(--danger)" };
    if (score === 3) return { pct: 64, label: "Fair", color: "var(--warning)" };
    return { pct: 100, label: "Strong", color: "var(--success)" };
  }

  function bindStrength(inputId, fillId, labelId, minLen) {
    const input = $(inputId);
    const fill = $(fillId);
    const label = $(labelId);
    if (!input || !fill || !label) return;
    input.addEventListener("input", () => {
      const m = measurePasswordStrength(input.value, minLen);
      fill.style.width = `${m.pct}%`;
      fill.style.backgroundColor = m.color;
      label.textContent = m.label;
      label.style.color = m.color === "transparent" ? "var(--text-muted)" : m.color;
    });
  }

  function initTheme() {
    const sunSvg = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"></circle><path d="M12 2v2"></path><path d="M12 20v2"></path><path d="m4.93 4.93 1.41 1.41"></path><path d="m17.66 17.66 1.41 1.41"></path><path d="M2 12h2"></path><path d="M20 12h2"></path><path d="m6.34 17.66-1.41 1.41"></path><path d="m19.07 4.93-1.41 1.41"></path></svg>`;
    const moonSvg = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"></path></svg>`;
    const apply = (theme) => {
      document.documentElement.setAttribute("data-theme", theme);
      document.querySelectorAll("[data-theme-toggle]").forEach((btn) => {
        btn.innerHTML = theme === "dark" ? sunSvg : moonSvg;
      });
    };
    const saved = (() => { try { return localStorage.getItem("eventnexus_theme"); } catch { return null; } })();
    const prefersDark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
    apply(saved || (prefersDark ? "dark" : "light"));
    document.querySelectorAll("[data-theme-toggle]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
        try { localStorage.setItem("eventnexus_theme", next); } catch {}
        apply(next);
      });
    });
  }

  function selectRoleAndMode(role, mode = state.mode || "login", prefillEmail = "") {
    if (role !== "participant" && role !== "organizer") return;
    state.role = role;
    state.mode = mode;
    clearAllAlerts();

    document.querySelectorAll("[data-role-choice]").forEach((btn) => {
      const selected = btn.dataset.roleChoice === role;
      btn.classList.toggle("active", selected);
      btn.setAttribute("aria-pressed", String(selected));
    });

    const card = $("roleAuthCard");
    if (card) card.hidden = false;

    const pill = $("activeRolePill");
    const title = $("roleFormTitle");
    const sub = $("roleFormSubtitle");
    const switchBtn = $("switchRoleQuickBtn");
    const tabs = $("roleAuthTabs");

    if (role === "participant") {
      pill.textContent = "Participant Account";
      pill.className = "role-active-pill participant";
      switchBtn.textContent = "Switch to Organizer →";
      title.textContent = state.mode === "signup"
        ? "Create your Participant account"
        : state.mode === "forgot"
        ? "Reset your Participant password"
        : "Sign in as a Participant";
      sub.textContent = state.mode === "signup"
        ? "One free account to access all your registered events, QR entry passes, and certificates."
        : state.mode === "forgot"
        ? "Enter your registered email to receive a 6-digit verification code."
        : "Sign in to view your registered events, verify UPI payments, and download certificates.";
    } else {
      pill.textContent = "Organizer Workspace";
      pill.className = "role-active-pill organizer";
      switchBtn.textContent = "Switch to Participant →";
      title.textContent = state.mode === "signup"
        ? "Create your free Organizer workspace"
        : state.mode === "forgot"
        ? "Reset your Organizer password"
        : "Sign in as an Organizer";
      sub.textContent = state.mode === "signup"
        ? "Publish events, accept registrations, approve payments, and run live QR check-in."
        : state.mode === "forgot"
        ? "Enter your organizer email to receive a 6-digit password reset code."
        : "Sign in to manage your events, attendee rosters, payments, and certificates.";
    }

    if (tabs) tabs.style.display = state.mode === "forgot" ? "none" : "grid";
    document.querySelectorAll("[data-auth-mode]").forEach((tab) => {
      tab.classList.toggle("active", tab.dataset.authMode === state.mode);
    });

    const targetPanel = `${role}-${state.mode}`;
    document.querySelectorAll(".role-auth-panel").forEach((panel) => {
      panel.hidden = panel.dataset.panel !== targetPanel;
    });

    if (prefillEmail) {
      if (targetPanel === "participant-login") $("partLoginEmail").value = prefillEmail;
      if (targetPanel === "participant-signup") $("partSignupEmail").value = prefillEmail;
      if (targetPanel === "organizer-login") $("orgLoginEmail").value = prefillEmail;
      if (targetPanel === "organizer-signup") $("orgSignupEmail").value = prefillEmail;
    }

    // Update URL cleanly without page reload
    try {
      const url = new URL(window.location.href);
      url.searchParams.set("role", role);
      if (state.mode !== "forgot") url.searchParams.set("mode", state.mode);
      window.history.replaceState({}, "", url.toString());
    } catch {}
  }

  async function checkExistingSession() {
    try {
      const res = await fetch(`${API_BASE}/auth/me`, { credentials: "include" });
      if (!res.ok) return;
      const user = await res.json().catch(() => ({}));
      if (!user?.authenticated) return;

      const banner = $("alreadySignedInBanner");
      const title = $("alreadySignedInTitle");
      const desc = $("alreadySignedInDesc");
      const dashBtn = $("alreadySignedInDashBtn");
      if (!banner) return;

      const roleText = user.role === "super_admin"
        ? "Site Owner"
        : user.role === "organizer"
        ? "Organizer"
        : user.role === "volunteer"
        ? "Event Staff"
        : "Participant";
      const isOwner = Boolean(user.is_platform_owner || (user.role === "super_admin" && String(user.email || "").toLowerCase() === "ascentcircle.official@gmail.com"));
      title.textContent = `Signed in as ${user.name || user.email} (${roleText})`;
      desc.textContent = "Jump straight to your dashboard, or sign in below to switch accounts.";
      if (isOwner) {
        dashBtn.href = "platform-admin.html";
        dashBtn.textContent = "Open Platform Admin";
      } else if (user.role === "organizer" || user.role === "volunteer" || user.role === "super_admin") {
        dashBtn.href = "admin.html";
        dashBtn.textContent = "Open Organizer Console";
      } else {
        dashBtn.href = "my-events.html";
        dashBtn.textContent = "Open My Events";
      }
      banner.hidden = false;
    } catch {}
  }

  document.addEventListener("DOMContentLoaded", () => {
    initTheme();
    checkExistingSession();

    document.querySelectorAll("[data-toggle-pw]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const inp = $(btn.dataset.togglePw);
        if (inp) inp.type = inp.type === "password" ? "text" : "password";
      });
    });

    bindStrength("partSignupPass", "partStrengthFill", "partStrengthLabel", 8);
    bindStrength("orgSignupPass", "orgStrengthFill", "orgStrengthLabel", 12);

    document.querySelectorAll("[data-role-choice]").forEach((btn) => {
      btn.addEventListener("click", () => {
        selectRoleAndMode(btn.dataset.roleChoice, state.mode === "forgot" ? "login" : state.mode);
        $("roleAuthCard")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      });
    });

    document.querySelectorAll("[data-auth-mode]").forEach((tab) => {
      tab.addEventListener("click", () => {
        selectRoleAndMode(state.role || "participant", tab.dataset.authMode);
      });
    });

    $("switchRoleQuickBtn")?.addEventListener("click", () => {
      const nextRole = state.role === "participant" ? "organizer" : "participant";
      selectRoleAndMode(nextRole, state.mode === "forgot" ? "login" : state.mode);
    });

    $("partGotoForgotBtn")?.addEventListener("click", () => selectRoleAndMode("participant", "forgot"));
    $("partBackToLoginBtn")?.addEventListener("click", () => selectRoleAndMode("participant", "login"));
    $("orgGotoForgotBtn")?.addEventListener("click", () => selectRoleAndMode("organizer", "forgot"));
    $("orgBackToLoginBtn")?.addEventListener("click", () => selectRoleAndMode("organizer", "login"));

    $("alreadySignedInLogoutBtn")?.addEventListener("click", async () => {
      try { await fetch(`${API_BASE}/auth/logout`, { method: "POST", credentials: "include" }); } catch {}
      try { localStorage.removeItem("eventnexus_my_email"); } catch {}
      $("alreadySignedInBanner").hidden = true;
    });

    // 1b. Participant Forgot Password
    $("partForgotStep1")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      setAlert("partForgotMsg", "");
      const btn = $("partForgotSendBtn");
      const orig = btn.textContent;
      btn.disabled = true;
      btn.textContent = "Sending code…";
      try {
        const res = await fetch(`${API_BASE}/participant/forgot-password`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: $("partForgotEmail").value.trim() })
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.success) {
          setAlert("partForgotMsg", data.message || "Verification code sent.", "success");
          $("partForgotStep2").style.display = "block";
          if (data.dev_reset_code) {
            $("partForgotDevBox").style.display = "flex";
            $("partForgotDevCode").textContent = data.dev_reset_code;
            $("partForgotAutofillBtn").onclick = () => {
              $("partResetCode").value = data.dev_reset_code;
              $("partResetNewPass").focus();
            };
          } else {
            $("partForgotDevBox").style.display = "none";
          }
        } else {
          setAlert("partForgotMsg", data.error || "Could not send code.");
        }
      } catch {
        setAlert("partForgotMsg", "We couldn't reach EventNexus right now. Please try again.");
      } finally {
        btn.disabled = false;
        btn.textContent = orig;
      }
    });

    $("partForgotStep2")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      setAlert("partForgotMsg", "");
      const btn = $("partResetSubmitBtn");
      const orig = btn.textContent;
      btn.disabled = true;
      btn.textContent = "Updating…";
      try {
        const email = $("partForgotEmail").value.trim().toLowerCase();
        const res = await fetch(`${API_BASE}/participant/reset-password`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            email,
            code: $("partResetCode").value.trim(),
            new_password: $("partResetNewPass").value
          })
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.success) {
          selectRoleAndMode("participant", "login", email);
          setAlert("partLoginMsg", "Password updated! Sign in with your new password.", "success");
        } else {
          setAlert("partForgotMsg", data.error || "Invalid or expired code.");
        }
      } catch {
        setAlert("partForgotMsg", "We couldn't reach EventNexus right now. Please try again.");
      } finally {
        btn.disabled = false;
        btn.textContent = orig;
      }
    });

    // 1. Participant Sign In
    $("participantLoginForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      setAlert("partLoginMsg", "");
      const email = $("partLoginEmail").value.trim().toLowerCase();
      const password = $("partLoginPass").value;
      const remember_me = Boolean($("partLoginRemember").checked);
      const btn = $("partLoginSubmitBtn");
      const orig = btn.textContent;
      btn.disabled = true;
      btn.textContent = "Signing in…";
      try {
        const res = await fetch(`${API_BASE}/participant/login`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({ email, password, remember_me })
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.success) {
          try { localStorage.setItem("eventnexus_my_email", data.email || email); } catch {}
          window.location.href = safeNextUrl("my-events.html");
          return;
        }
        let actionHtml = "";
        if (data.needs_signup) {
          actionHtml = `<div><button type="button" class="btn btn-secondary btn-sm" id="partAutoSignupSwitchBtn">Activate Participant Account &rarr;</button></div>`;
        } else if (data.wrong_portal === "organizer") {
          actionHtml = `<div><button type="button" class="btn btn-secondary btn-sm" id="partSwitchToOrgBtn">Switch to Organizer Sign In &rarr;</button></div>`;
        }
        setAlert("partLoginMsg", data.error || "Sign in failed.", "error", actionHtml);
        $("partAutoSignupSwitchBtn")?.addEventListener("click", () => selectRoleAndMode("participant", "signup", email));
        $("partSwitchToOrgBtn")?.addEventListener("click", () => selectRoleAndMode("organizer", "login", email));
      } catch {
        setAlert("partLoginMsg", "We couldn't reach EventNexus right now. Please try again.");
      } finally {
        btn.disabled = false;
        btn.textContent = orig;
      }
    });

    // 2. Participant Sign Up
    $("participantSignupForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      setAlert("partSignupMsg", "");
      const pw = $("partSignupPass").value;
      const cf = $("partSignupConfirm").value;
      if (pw.length < 8) return setAlert("partSignupMsg", "Please choose a password with at least 8 characters.");
      if (pw !== cf) return setAlert("partSignupMsg", "Passwords do not match.");

      const email = $("partSignupEmail").value.trim().toLowerCase();
      const btn = $("partSignupSubmitBtn");
      const orig = btn.textContent;
      btn.disabled = true;
      btn.textContent = "Creating account…";
      try {
        const res = await fetch(`${API_BASE}/participant/signup`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({
            name: $("partSignupName").value.trim(),
            email,
            user_type: $("partSignupType").value,
            college: $("partSignupCollege").value.trim(),
            phone: $("partSignupPhone").value.trim(),
            uid: $("partSignupUid").value.trim(),
            password: pw,
            remember_me: true
          })
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.success) {
          try { localStorage.setItem("eventnexus_my_email", data.email || email); } catch {}
          window.location.href = safeNextUrl("my-events.html");
          return;
        }
        setAlert("partSignupMsg", data.error || "Could not create your participant account.");
      } catch {
        setAlert("partSignupMsg", "We couldn't reach EventNexus right now. Please try again.");
      } finally {
        btn.disabled = false;
        btn.textContent = orig;
      }
    });

    // 3. Organizer Sign In
    $("orgLoginForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      setAlert("orgLoginMsg", "");
      const email = $("orgLoginEmail").value.trim().toLowerCase();
      const password = $("orgLoginPass").value;
      const remember_me = Boolean($("orgLoginRemember").checked);
      const btn = $("orgLoginSubmitBtn");
      const orig = btn.textContent;
      btn.disabled = true;
      btn.textContent = "Signing in…";
      try {
        const res = await fetch(`${API_BASE}/admin/login`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({ email, password, remember_me, account_type: "organizer" })
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.success) {
          if (data.role === "super_admin" && String(data.email || "").toLowerCase() === "ascentcircle.official@gmail.com") {
            window.location.href = safeNextUrl("platform-admin.html");
          } else {
            window.location.href = safeNextUrl("admin.html");
          }
          return;
        }
        let actionHtml = "";
        if (data.wrong_portal === "participant") {
          actionHtml = `<div><button type="button" class="btn btn-secondary btn-sm" id="orgSwitchToPartBtn">Switch to Participant Sign In &rarr;</button></div>`;
        }
        setAlert("orgLoginMsg", data.error || "Sign in failed.", "error", actionHtml);
        $("orgSwitchToPartBtn")?.addEventListener("click", () => selectRoleAndMode("participant", "login", email));
      } catch {
        setAlert("orgLoginMsg", "We couldn't reach EventNexus right now. Please try again.");
      } finally {
        btn.disabled = false;
        btn.textContent = orig;
      }
    });

    // 4. Organizer Sign Up
    $("orgSignupForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      setAlert("orgSignupMsg", "");
      const pw = $("orgSignupPass").value;
      const cf = $("orgSignupConfirm").value;
      if (pw.length < 12) return setAlert("orgSignupMsg", "Choose a password with at least 12 characters.");
      if (pw !== cf) return setAlert("orgSignupMsg", "Passwords do not match.");

      const btn = $("orgSignupSubmitBtn");
      const orig = btn.textContent;
      btn.disabled = true;
      btn.textContent = "Creating workspace…";
      try {
        const res = await fetch(`${API_BASE}/auth/signup`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({
            name: $("orgSignupName").value.trim(),
            email: $("orgSignupEmail").value.trim().toLowerCase(),
            workspace_name: $("orgSignupWorkspace").value.trim(),
            password: pw,
            remember_me: true
          })
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.success) {
          if (data.pending_verification) {
            e.target.reset();
            setAlert("orgSignupMsg", data.message || "Your organizer workspace has been submitted for verification by the Platform Admin. You can sign in once approved.", "success");
            return;
          }
          window.location.href = safeNextUrl("admin.html");
          return;
        }
        setAlert("orgSignupMsg", data.error || "Could not create organizer workspace.");
      } catch {
        setAlert("orgSignupMsg", "We couldn't reach EventNexus right now. Please try again.");
      } finally {
        btn.disabled = false;
        btn.textContent = orig;
      }
    });

    // 5. Organizer Forgot Password
    $("orgForgotStep1")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      setAlert("orgForgotMsg", "");
      const btn = $("orgForgotSendBtn");
      const orig = btn.textContent;
      btn.disabled = true;
      btn.textContent = "Sending code…";
      try {
        const res = await fetch(`${API_BASE}/auth/forgot-password`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: $("orgForgotEmail").value.trim() })
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.success) {
          setAlert("orgForgotMsg", data.message || "Verification code sent.", "success");
          $("orgForgotStep2").style.display = "block";
          if (data.dev_reset_code) {
            $("orgForgotDevBox").style.display = "flex";
            $("orgForgotDevCode").textContent = data.dev_reset_code;
            $("orgForgotAutofillBtn").onclick = () => {
              $("orgResetCode").value = data.dev_reset_code;
              $("orgResetNewPass").focus();
            };
          } else {
            $("orgForgotDevBox").style.display = "none";
          }
        } else {
          setAlert("orgForgotMsg", data.error || "Could not send code.");
        }
      } catch {
        setAlert("orgForgotMsg", "We couldn't reach EventNexus right now. Please try again.");
      } finally {
        btn.disabled = false;
        btn.textContent = orig;
      }
    });

    $("orgForgotStep2")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      setAlert("orgForgotMsg", "");
      const btn = $("orgResetSubmitBtn");
      const orig = btn.textContent;
      btn.disabled = true;
      btn.textContent = "Updating…";
      try {
        const email = $("orgForgotEmail").value.trim().toLowerCase();
        const res = await fetch(`${API_BASE}/auth/reset-password`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            email,
            code: $("orgResetCode").value.trim(),
            new_password: $("orgResetNewPass").value
          })
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.success) {
          selectRoleAndMode("organizer", "login", email);
          setAlert("orgLoginMsg", "Password updated! Sign in with your new password.", "success");
        } else {
          setAlert("orgForgotMsg", data.error || "Invalid or expired code.");
        }
      } catch {
        setAlert("orgForgotMsg", "We couldn't reach EventNexus right now. Please try again.");
      } finally {
        btn.disabled = false;
        btn.textContent = orig;
      }
    });

    // Honor query parameters (?role=participant|organizer&mode=login|signup)
    const params = new URLSearchParams(window.location.search);
    const paramRole = params.get("role");
    const paramMode = params.get("mode") === "signup" || window.location.pathname === "/signup" ? "signup" : "login";
    if (paramRole === "participant" || paramRole === "organizer") {
      selectRoleAndMode(paramRole, paramMode);
    } else if (paramMode === "signup") {
      state.mode = "signup";
      $("loginPageHeading").textContent = "Create your free EventNexus account";
      $("loginPageSub").textContent = "First, tell us whether you're joining events as a participant or hosting events as an organizer.";
    }
  });
})();
