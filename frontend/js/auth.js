/**
 * EventNexus Unified Authentication, Account & Event Management Shortcuts
 * Powered by Ascent Circle
 *
 * Provides:
 *  - Public Portal & Event Page Sign In / Create Account / Forgot Password (OTP) modal
 *  - Top-Nav Account Profile Pill & Dropdown (Manage Events, New Event, Change Password, Sign Out)
 *  - Admin Console Auth Gate tabs (Sign In, Create Organizer Account, Forgot Password 2-step reset)
 *  - Change Password modal (available both on Public Portal & Admin Console)
 *  - Live password strength meter & Show/Hide password toggles
 *  - Auto-reveals "Manage Event" buttons on public event cards & detail pages for organizers
 */
(function () {
  "use strict";

  const TOKEN_KEY = "eventnexus_session_token";
  window.eventNexusUser = null;

  function apiBase() {
    if (typeof API_BASE !== "undefined") return API_BASE;
    const { protocol, hostname, port } = window.location;
    if (protocol === "file:") return "http://localhost:2000/api";
    if ((hostname === "localhost" || hostname === "127.0.0.1") && port && port !== "2000") {
      return `http://${hostname}:2000/api`;
    }
    return "/api";
  }

  function storeToken() {
    clearStoredToken();
  }

  function clearStoredToken() {
    try {
      sessionStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(TOKEN_KEY);
    } catch {}
  }

  function readToken() {
    clearStoredToken();
    return "";
  }

  window.setAuthToken = storeToken;
  window.clearAuthToken = clearStoredToken;
  clearStoredToken();

  function goTo(url, dir) {
    if (typeof window.navigate3D === "function") window.navigate3D(url, dir);
    else window.location.href = url;
  }

  function toast(title, msg, type) {
    if (typeof showToast === "function") showToast(title, msg, type);
  }

  function esc(str) {
    if (typeof escapeHtml === "function") return escapeHtml(str);
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function initials(name) {
    const parts = String(name || "U").trim().split(/\s+/);
    return ((parts[0]?.[0] || "U") + (parts[1]?.[0] || "")).toUpperCase();
  }

  function roleLabel(role) {
    if (role === "super_admin") return "Site Owner";
    if (role === "organizer") return "Organizer";
    if (role === "volunteer") return "Event Staff";
    if (role === "participant") return "Participant";
    return "Member";
  }

  function measurePasswordStrength(pw) {
    const s = String(pw || "");
    if (!s) return { pct: 0, label: "", color: "transparent" };
    let score = 0;
    if (s.length >= 8) score++;
    if (s.length >= 12) score++;
    if (/[A-Z]/.test(s) && /[a-z]/.test(s)) score++;
    if (/\d/.test(s)) score++;
    if (/[^A-Za-z0-9]/.test(s)) score++;
    if (score <= 2) return { pct: 32, label: "Weak", color: "var(--danger)" };
    if (score === 3) return { pct: 64, label: "Fair", color: "var(--warning)" };
    return { pct: 100, label: "Strong", color: "var(--success)" };
  }

  function bindStrengthMeter(inputId, fillId, labelId) {
    const input = document.getElementById(inputId);
    const fill = document.getElementById(fillId);
    const label = document.getElementById(labelId);
    if (!input || !fill || !label) return;
    input.addEventListener("input", () => {
      const m = measurePasswordStrength(input.value);
      fill.style.width = `${m.pct}%`;
      fill.style.backgroundColor = m.color;
      label.textContent = m.label;
      label.style.color = m.color === "transparent" ? "var(--text-muted)" : m.color;
    });
  }

  function bindPasswordToggles(root) {
    (root || document).querySelectorAll("[data-toggle-pw]").forEach((btn) => {
      if (btn.dataset.pwBound) return;
      btn.dataset.pwBound = "1";
      btn.addEventListener("click", () => {
        const target = document.getElementById(btn.dataset.togglePw);
        if (!target) return;
        target.type = target.type === "password" ? "text" : "password";
      });
    });
  }

  function setAlert(elId, msg, type) {
    const el = document.getElementById(elId);
    if (!el) return;
    if (!msg) {
      el.className = "form-alert";
      el.innerHTML = "";
      return;
    }
    el.className = `form-alert show ${type || "error"}`;
    el.innerHTML = `<span>${esc(msg)}</span>`;
  }

  /* ==========================================================================
     CHANGE PASSWORD MODAL (SHARED ACROSS PUBLIC PORTAL & ADMIN CONSOLE)
     ========================================================================== */
  function ensureChangePasswordModal() {
    if (document.getElementById("changePasswordModal")) return;
    const modal = document.createElement("div");
    modal.className = "modal-backdrop";
    modal.id = "changePasswordModal";
    modal.setAttribute("role", "dialog");
    modal.setAttribute("aria-modal", "true");
    modal.setAttribute("aria-labelledby", "changePwModalTitle");
    modal.innerHTML = `
      <div class="modal-dialog modal-sm">
        <div class="modal-header">
          <h3 id="changePwModalTitle">Change Account Password</h3>
          <button type="button" class="btn-icon-sm" data-close-modal="changePasswordModal" aria-label="Close">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" x2="6" y1="6" y2="18"></line><line x1="6" x2="18" y1="6" y2="18"></line></svg>
          </button>
        </div>
        <form id="changePasswordForm">
          <div class="modal-body">
            <div class="form-group" style="margin-bottom:12px;">
              <label class="form-label" for="cpCurrent">Current Password <span class="req">*</span></label>
              <div class="password-wrap">
                <input type="password" id="cpCurrent" class="input-control" autocomplete="current-password" required>
                <button type="button" class="password-toggle" data-toggle-pw="cpCurrent" aria-label="Show password">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>
                </button>
              </div>
            </div>
            <div class="form-group" style="margin-bottom:12px;">
              <label class="form-label" for="cpNew">New Password <span class="req">*</span></label>
              <div class="password-wrap">
                <input type="password" id="cpNew" class="input-control" placeholder="At least 12 characters" minlength="12" maxlength="256" autocomplete="new-password" required>
                <button type="button" class="password-toggle" data-toggle-pw="cpNew" aria-label="Show password">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>
                </button>
              </div>
              <div class="pw-strength">
                <div class="pw-strength-bar"><div class="pw-strength-fill" id="cpStrengthFill"></div></div>
                <span class="pw-strength-label" id="cpStrengthLabel"></span>
              </div>
            </div>
            <div class="form-group" style="margin-bottom:6px;">
              <label class="form-label" for="cpConfirm">Confirm New Password <span class="req">*</span></label>
              <input type="password" id="cpConfirm" class="input-control" minlength="12" maxlength="256" autocomplete="new-password" required>
            </div>
            <div id="changePasswordMsg" class="form-alert" role="status"></div>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-secondary" data-close-modal="changePasswordModal">Cancel</button>
            <button type="submit" class="btn btn-primary" id="cpSubmitBtn">Update Password</button>
          </div>
        </form>
      </div>
    `;
    document.body.appendChild(modal);
    bindPasswordToggles(modal);
    bindStrengthMeter("cpNew", "cpStrengthFill", "cpStrengthLabel");

    modal.addEventListener("click", (e) => {
      if (e.target === modal || e.target.closest("[data-close-modal='changePasswordModal']")) {
        modal.classList.remove("open");
      }
    });

    document.getElementById("changePasswordForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      setAlert("changePasswordMsg", "");
      const current_password = document.getElementById("cpCurrent").value;
      const new_password = document.getElementById("cpNew").value;
      const confirm = document.getElementById("cpConfirm").value;
      if (new_password !== confirm) {
        return setAlert("changePasswordMsg", "New passwords do not match.", "error");
      }
      const btn = document.getElementById("cpSubmitBtn");
      const orig = btn.textContent;
      btn.disabled = true;
      btn.innerHTML = `<span class="spinner"></span> Updating...`;
      try {
        const token = readToken();
        const res = await fetch(`${apiBase()}/auth/change-password`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(token ? { Authorization: `Bearer ${token}` } : {})
          },
          credentials: "include",
          body: JSON.stringify({ current_password, new_password })
        });
        const data = await res.json();
        if (res.ok && data.success) {
          e.target.reset();
          setAlert("changePasswordMsg", data.message || "Password changed successfully!", "success");
          toast("Password updated", "Your account password has been changed.", "success");
          setTimeout(() => modal.classList.remove("open"), 1000);
        } else {
          setAlert("changePasswordMsg", data.error || "Could not update password.", "error");
        }
      } catch {
        setAlert("changePasswordMsg", "Unable to reach EventNexus server.", "error");
      } finally {
        btn.disabled = false;
        btn.textContent = orig;
      }
    });
  }

  window.openChangePasswordModal = function () {
    ensureChangePasswordModal();
    setAlert("changePasswordMsg", "");
    document.getElementById("changePasswordForm")?.reset();
    const isParticipant = window.eventNexusUser?.role === "participant";
    const minLen = isParticipant ? 8 : 12;
    const cpNew = document.getElementById("cpNew");
    const cpConfirm = document.getElementById("cpConfirm");
    if (cpNew) {
      cpNew.minLength = minLen;
      cpNew.placeholder = `At least ${minLen} characters`;
    }
    if (cpConfirm) cpConfirm.minLength = minLen;
    document.getElementById("changePasswordModal")?.classList.add("open");
  };

  /* ==========================================================================
     PUBLIC PORTAL AUTH MODAL (SIGN IN / CREATE ACCOUNT / FORGOT PASSWORD)
     ========================================================================== */
  function ensurePortalAuthModal() {
    if (document.getElementById("portalAuthModal")) return;
    const modal = document.createElement("div");
    modal.className = "modal-backdrop";
    modal.id = "portalAuthModal";
    modal.setAttribute("role", "dialog");
    modal.setAttribute("aria-modal", "true");
    modal.setAttribute("aria-labelledby", "portalAuthTitle");
    modal.innerHTML = `
      <div class="modal-dialog modal-sm">
        <div class="modal-header">
          <div>
            <h3 id="portalAuthTitle">Sign in to EventNexus</h3>
            <p style="font-size:12.5px; color:var(--text-muted); margin-top:2px;">Create &amp; manage events, tickets, QR check-ins &amp; analytics</p>
          </div>
          <button type="button" class="btn-icon-sm" data-close-modal="portalAuthModal" aria-label="Close">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" x2="6" y1="6" y2="18"></line><line x1="6" x2="18" y1="6" y2="18"></line></svg>
          </button>
        </div>
        <div class="modal-body">
          <div class="auth-tabs" id="portalAuthTabs">
            <button type="button" class="auth-tab-btn active" data-pauth-mode="login">Sign In</button>
            <button type="button" class="auth-tab-btn" data-pauth-mode="signup">Create Account</button>
          </div>

          <!-- SIGN IN FORM -->
          <form id="portalLoginForm" data-pauth-panel="login">
            <div class="form-group" style="margin-bottom:12px;">
              <label class="form-label" for="pLoginEmail">Email address</label>
              <input type="email" id="pLoginEmail" class="input-control" placeholder="you@example.com" autocomplete="username">
            </div>
            <div class="form-group" style="margin-bottom:8px;">
              <label class="form-label" for="pLoginPass">Password <span class="req">*</span></label>
              <div class="password-wrap">
                <input type="password" id="pLoginPass" class="input-control" placeholder="Enter your password" autocomplete="current-password" required>
                <button type="button" class="password-toggle" data-toggle-pw="pLoginPass" aria-label="Show password">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>
                </button>
              </div>
            </div>
            <div class="auth-row-between">
              <label class="auth-check"><input type="checkbox" id="pLoginRemember" checked> Keep me signed in</label>
              <button type="button" class="auth-link-btn" data-pauth-goto="forgot">Forgot password?</button>
            </div>
            <button type="submit" class="btn btn-primary btn-full" id="pLoginBtn">Sign In &amp; Manage Events</button>
            <div id="pLoginMsg" class="form-alert" role="alert"></div>
          </form>

          <!-- SIGN UP FORM -->
          <form id="portalSignupForm" data-pauth-panel="signup" style="display:none;">
            <div class="form-group" style="margin-bottom:10px;">
              <label class="form-label" for="pSignupName">Full Name <span class="req">*</span></label>
              <input type="text" id="pSignupName" class="input-control" placeholder="Aarav Sharma" required>
            </div>
            <div class="form-group" style="margin-bottom:10px;">
              <label class="form-label" for="pSignupEmail">Work / Campus Email <span class="req">*</span></label>
              <input type="email" id="pSignupEmail" class="input-control" placeholder="you@university.edu" autocomplete="email" required>
            </div>
            <div class="form-group" style="margin-bottom:10px;">
              <label class="form-label" for="pSignupWorkspace">Workspace name <span class="req">*</span></label>
              <input type="text" id="pSignupWorkspace" class="input-control" placeholder="e.g. Northbridge Robotics Club" minlength="2" maxlength="120" autocomplete="organization" required>
              <div class="form-hint" style="display:block; margin-top:5px;">Your events, attendees, and team access stay in this workspace.</div>
            </div>
            <div class="form-group" style="margin-bottom:10px;">
              <label class="form-label" for="pSignupPass">Password <span class="req">*</span></label>
              <div class="password-wrap">
                <input type="password" id="pSignupPass" class="input-control" placeholder="At least 12 characters" minlength="12" maxlength="256" autocomplete="new-password" required>
                <button type="button" class="password-toggle" data-toggle-pw="pSignupPass" aria-label="Show password">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>
                </button>
              </div>
              <div class="pw-strength">
                <div class="pw-strength-bar"><div class="pw-strength-fill" id="pSignupStrengthFill"></div></div>
                <span class="pw-strength-label" id="pSignupStrengthLabel"></span>
              </div>
            </div>
            <div class="form-group" style="margin-bottom:14px;">
              <label class="form-label" for="pSignupConfirm">Confirm Password <span class="req">*</span></label>
              <input type="password" id="pSignupConfirm" class="input-control" minlength="12" maxlength="256" autocomplete="new-password" required>
            </div>
            <button type="submit" class="btn btn-primary btn-full" id="pSignupBtn">Create Workspace &amp; Account</button>
            <div id="pSignupMsg" class="form-alert" role="alert"></div>
          </form>

          <!-- FORGOT / RESET PASSWORD FORM -->
          <div data-pauth-panel="forgot" style="display:none;">
            <form id="portalForgotStep1">
              <p style="font-size:13px; color:var(--text-secondary); margin-bottom:12px;">Enter your registered organizer email to receive a 6-digit verification code.</p>
              <div class="form-group" style="margin-bottom:12px;">
                <label class="form-label" for="pForgotEmail">Account Email <span class="req">*</span></label>
                <input type="email" id="pForgotEmail" class="input-control" placeholder="you@university.edu" required>
              </div>
              <button type="submit" class="btn btn-primary btn-full" id="pForgotSendBtn">Send 6-Digit Reset Code</button>
            </form>

            <div id="pForgotDevBox" style="display:none;" class="dev-code-banner">
              <div>
                <div style="font-size:11px; color:var(--text-muted); font-weight:600; text-transform:uppercase;">Dev Reset Code</div>
                <div class="dev-code-pill" id="pForgotDevCode">------</div>
              </div>
              <button type="button" class="btn btn-secondary btn-sm" id="pForgotAutofillBtn">Auto-fill</button>
            </div>

            <form id="portalForgotStep2" style="display:none; margin-top:14px; padding-top:14px; border-top:1px solid var(--border);">
              <div class="form-group" style="margin-bottom:10px;">
                <label class="form-label" for="pResetCode">6-Digit Code <span class="req">*</span></label>
                <input type="text" id="pResetCode" class="input-control mono" placeholder="123456" maxlength="6" pattern="[0-9]{6}" required>
              </div>
              <div class="form-group" style="margin-bottom:10px;">
                <label class="form-label" for="pResetNewPass">New Password <span class="req">*</span></label>
                <div class="password-wrap">
                  <input type="password" id="pResetNewPass" class="input-control" placeholder="At least 12 characters" minlength="12" maxlength="256" autocomplete="new-password" required>
                  <button type="button" class="password-toggle" data-toggle-pw="pResetNewPass" aria-label="Show password">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>
                  </button>
                </div>
              </div>
              <button type="submit" class="btn btn-primary btn-full" id="pResetSubmitBtn">Reset Password</button>
            </form>

            <div id="pForgotMsg" class="form-alert" role="status"></div>

            <div style="margin-top:14px; text-align:center;">
              <button type="button" class="auth-link-btn" data-pauth-goto="login">&larr; Back to Sign In</button>
            </div>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(modal);
    bindPasswordToggles(modal);
    bindStrengthMeter("pSignupPass", "pSignupStrengthFill", "pSignupStrengthLabel");

    function switchPortalAuthMode(mode) {
      modal.querySelectorAll("[data-pauth-panel]").forEach((p) => {
        p.style.display = p.dataset.pauthPanel === mode ? "block" : "none";
      });
      modal.querySelectorAll("[data-pauth-mode]").forEach((b) => {
        b.classList.toggle("active", b.dataset.pauthMode === mode);
      });
      const tabs = document.getElementById("portalAuthTabs");
      if (tabs) tabs.style.display = mode === "forgot" ? "none" : "grid";
      const title = document.getElementById("portalAuthTitle");
      if (title) {
        title.textContent =
          mode === "signup"
            ? "Create Organizer Account"
            : mode === "forgot"
            ? "Reset Your Password"
            : "Sign in to EventNexus";
      }
      setAlert("pLoginMsg", "");
      setAlert("pSignupMsg", "");
      setAlert("pForgotMsg", "");
    }

    modal._switchMode = switchPortalAuthMode;

    modal.querySelectorAll("[data-pauth-mode]").forEach((b) => {
      b.addEventListener("click", () => switchPortalAuthMode(b.dataset.pauthMode));
    });
    modal.querySelectorAll("[data-pauth-goto]").forEach((b) => {
      b.addEventListener("click", () => switchPortalAuthMode(b.dataset.pauthGoto));
    });
    modal.addEventListener("click", (e) => {
      if (e.target === modal || e.target.closest("[data-close-modal='portalAuthModal']")) {
        modal.classList.remove("open");
      }
    });

    // Portal Login Submit
    document.getElementById("portalLoginForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      setAlert("pLoginMsg", "");
      const btn = document.getElementById("pLoginBtn");
      const orig = btn.textContent;
      btn.disabled = true;
      btn.innerHTML = `<span class="spinner"></span> Signing in...`;
      try {
        const remember = document.getElementById("pLoginRemember").checked;
        const res = await fetch(`${apiBase()}/auth/login`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({
            email: document.getElementById("pLoginEmail").value.trim(),
            password: document.getElementById("pLoginPass").value,
            remember_me: remember
          })
        });
        const data = await res.json();
        if (res.ok && data.success) {
          storeToken(data.token, remember);
          window.eventNexusUser = { authenticated: true, role: data.role, name: data.name, email: data.email, staff_id: data.staff_id };
          modal.classList.remove("open");
          e.target.reset();
          renderNavAccountState();
          revealManageEventButtons();
          toast("Signed in", `Welcome back, ${data.name}! You can now manage events.`, "success");
        } else {
          setAlert("pLoginMsg", data.error || "Invalid credentials.", "error");
        }
      } catch {
        setAlert("pLoginMsg", "Unable to reach EventNexus server.", "error");
      } finally {
        btn.disabled = false;
        btn.textContent = orig;
      }
    });

    // Portal Sign Up Submit
    document.getElementById("portalSignupForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      setAlert("pSignupMsg", "");
      const pw = document.getElementById("pSignupPass").value;
      const cf = document.getElementById("pSignupConfirm").value;
      if (pw.length < 12) return setAlert("pSignupMsg", "Choose a password with at least 12 characters.", "error");
      if (pw !== cf) return setAlert("pSignupMsg", "Passwords do not match.", "error");

      const btn = document.getElementById("pSignupBtn");
      const orig = btn.textContent;
      btn.disabled = true;
      btn.innerHTML = `<span class="spinner"></span> Creating account...`;
      try {
        const res = await fetch(`${apiBase()}/auth/signup`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({
            name: document.getElementById("pSignupName").value.trim(),
            email: document.getElementById("pSignupEmail").value.trim(),
            workspace_name: document.getElementById("pSignupWorkspace").value.trim(),
            password: pw,
            remember_me: true
          })
        });
        const data = await res.json();
        if (res.ok && data.success) {
          storeToken(data.token, true);
          window.eventNexusUser = { authenticated: true, role: data.role, name: data.name, email: data.email, staff_id: data.staff_id };
          modal.classList.remove("open");
          e.target.reset();
          renderNavAccountState();
          revealManageEventButtons();
          toast("Workspace ready", `${data.workspace_slug ? `/c/${data.workspace_slug}` : "Your workspace"} is ready. Open the Console to create your first event.`, "success");
        } else {
          setAlert("pSignupMsg", data.error || "Could not create account.", "error");
        }
      } catch {
        setAlert("pSignupMsg", "Unable to reach EventNexus server.", "error");
      } finally {
        btn.disabled = false;
        btn.textContent = orig;
      }
    });

    // Portal Forgot Step 1 (Send Code)
    document.getElementById("portalForgotStep1").addEventListener("submit", async (e) => {
      e.preventDefault();
      setAlert("pForgotMsg", "");
      const btn = document.getElementById("pForgotSendBtn");
      const orig = btn.textContent;
      btn.disabled = true;
      btn.innerHTML = `<span class="spinner"></span> Sending code...`;
      try {
        const res = await fetch(`${apiBase()}/auth/forgot-password`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: document.getElementById("pForgotEmail").value.trim() })
        });
        const data = await res.json();
        if (res.ok && data.success) {
          setAlert("pForgotMsg", data.message || "Reset code sent.", "success");
          document.getElementById("portalForgotStep2").style.display = "block";
          const devBox = document.getElementById("pForgotDevBox");
          if (data.dev_reset_code && devBox) {
            devBox.style.display = "flex";
            document.getElementById("pForgotDevCode").textContent = data.dev_reset_code;
            document.getElementById("pForgotAutofillBtn").onclick = () => {
              document.getElementById("pResetCode").value = data.dev_reset_code;
              document.getElementById("pResetNewPass").focus();
            };
          } else if (devBox) {
            devBox.style.display = "none";
          }
        } else {
          setAlert("pForgotMsg", data.error || "Could not send code.", "error");
        }
      } catch {
        setAlert("pForgotMsg", "Unable to reach EventNexus server.", "error");
      } finally {
        btn.disabled = false;
        btn.textContent = orig;
      }
    });

    // Portal Forgot Step 2 (Verify Code & Set New Password)
    document.getElementById("portalForgotStep2").addEventListener("submit", async (e) => {
      e.preventDefault();
      setAlert("pForgotMsg", "");
      const btn = document.getElementById("pResetSubmitBtn");
      const orig = btn.textContent;
      btn.disabled = true;
      btn.innerHTML = `<span class="spinner"></span> Resetting...`;
      try {
        const email = document.getElementById("pForgotEmail").value.trim();
        const res = await fetch(`${apiBase()}/auth/reset-password`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            email,
            code: document.getElementById("pResetCode").value.trim(),
            new_password: document.getElementById("pResetNewPass").value
          })
        });
        const data = await res.json();
        if (res.ok && data.success) {
          toast("Password reset", "You can now sign in with your new password.", "success");
          switchPortalAuthMode("login");
          document.getElementById("pLoginEmail").value = email;
          setAlert("pLoginMsg", "Password reset successful! Sign in with your new password.", "success");
        } else {
          setAlert("pForgotMsg", data.error || "Invalid or expired code.", "error");
        }
      } catch {
        setAlert("pForgotMsg", "Unable to reach EventNexus server.", "error");
      } finally {
        btn.disabled = false;
        btn.textContent = orig;
      }
    });
  }

  window.openPortalAuthModal = function (mode = "login", role = "") {
    const params = new URLSearchParams();
    if (mode === "signup") params.set("mode", "signup");
    if (role === "participant" || role === "organizer") params.set("role", role);
    const qs = params.toString();
    goTo(`login.html${qs ? `?${qs}` : ""}`);
  };

  /* ==========================================================================
     TOP NAV ACCOUNT PILL & "MANAGE EVENT" BUTTONS ON PUBLIC PAGES
     ========================================================================== */
  function renderNavAccountState() {
    if (document.body.dataset.page === "admin" || document.body.dataset.page === "login") return;
    const navActions = document.querySelector(".top-nav .nav-actions");
    if (!navActions) return;

    let slot = document.getElementById("navAccountSlot");
    if (!slot) {
      slot = document.createElement("div");
      slot.id = "navAccountSlot";
      slot.className = "nav-account-wrap";
      navActions.appendChild(slot);
    }

    const user = window.eventNexusUser;
    if (user && user.authenticated) {
      const isParticipant = user.role === "participant";
      const isSuperAdmin = user.role === "super_admin";
      const isPlatformOwner = Boolean(
        user.is_platform_owner ||
        (isSuperAdmin && String(user.email || "").toLowerCase() === "ascentcircle.official@gmail.com")
      );
      const isOrganizer = user.role === "organizer";
      const isVolunteer = user.role === "volunteer";
      const canChangePw = Boolean(user.staff_id || user.user_id);

      const primaryCta = isParticipant
        ? `<a href="my-events.html" class="btn btn-dark btn-sm" style="margin-right:6px;">My Events</a>`
        : isPlatformOwner
        ? `<a href="platform-admin.html" class="btn btn-dark btn-sm" style="margin-right:6px;">Platform Admin</a>`
        : `<a href="admin.html" class="btn btn-dark btn-sm" style="margin-right:6px;">${isVolunteer ? "Check-In Console" : "Manage Events"}</a>`;

      const menuItems = isParticipant
        ? `
          <button type="button" class="nav-account-item" id="navMyEventsBtn">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M2 9a3 3 0 0 1 0 6v2a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-2a3 3 0 0 1 0-6V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2Z"/><path d="M13 5v2"/><path d="M13 17v2"/><path d="M13 11v2"/></svg>
            My Registered Events
          </button>
          <button type="button" class="nav-account-item" id="navExploreEventsBtn">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>
            Explore Events
          </button>
        `
        : `
          ${
            isPlatformOwner
              ? `<button type="button" class="nav-account-item" id="navPlatformAdminBtn">
                   <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
                   Platform Admin
                 </button>`
              : ""
          }
          <button type="button" class="nav-account-item" id="navManageEventsBtn">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect width="7" height="9" x="3" y="3" rx="1"/><rect width="7" height="5" x="14" y="3" rx="1"/><rect width="7" height="9" x="14" y="12" rx="1"/><rect width="7" height="5" x="3" y="16" rx="1"/></svg>
            ${isVolunteer ? "Check-In Console" : "Organizer Console"}
          </button>
          ${
            isOrganizer
              ? `<button type="button" class="nav-account-item" id="navCreateEventBtn">
                   <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" x2="12" y1="5" y2="19"/><line x1="5" x2="19" y1="12" y2="12"/></svg>
                   Create New Event
                 </button>`
              : ""
          }
          <button type="button" class="nav-account-item" id="navMyEventsBtn">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M2 9a3 3 0 0 1 0 6v2a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-2a3 3 0 0 1 0-6V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2Z"/></svg>
            My Registered Events
          </button>
        `;

      slot.innerHTML = `
        ${primaryCta}
        <button type="button" class="nav-account-btn" id="navAccountTrigger" aria-expanded="false">
          <span class="nav-account-avatar">${esc(initials(user.name))}</span>
          <span>${esc(user.name)}</span>
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="6 9 12 15 18 9"/></svg>
        </button>
        <div class="nav-account-menu" id="navAccountMenu">
          <div class="nav-account-head">
            <div style="font-size:13.5px; font-weight:700; color:var(--text-primary);">${esc(user.name)}</div>
            <div style="font-size:11.5px; color:var(--text-muted); margin-top:2px;">${esc(user.email || "EventNexus Account")} &bull; ${esc(roleLabel(user.role))}</div>
          </div>
          ${menuItems}
          ${
            canChangePw
              ? `<button type="button" class="nav-account-item" id="navChangePwBtn">
                   <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect width="18" height="11" x="3" y="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>
                   Change Password
                 </button>`
              : ""
          }
          <button type="button" class="nav-account-item danger" id="navSignOutBtn">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" x2="9" y1="12" y2="12"/></svg>
            Sign Out
          </button>
        </div>
      `;

      const trigger = document.getElementById("navAccountTrigger");
      const menu = document.getElementById("navAccountMenu");
      trigger?.addEventListener("click", (e) => {
        e.stopPropagation();
        const isOpen = menu.classList.toggle("open");
        trigger.setAttribute("aria-expanded", String(isOpen));
      });
      document.getElementById("navPlatformAdminBtn")?.addEventListener("click", () => goTo("platform-admin.html"));
      document.getElementById("navManageEventsBtn")?.addEventListener("click", () => goTo(isSuperAdmin ? "admin.html?platformTools=1" : "admin.html#events"));
      document.getElementById("navCreateEventBtn")?.addEventListener("click", () => goTo("admin.html?action=create"));
      document.getElementById("navMyEventsBtn")?.addEventListener("click", () => goTo("my-events.html"));
      document.getElementById("navExploreEventsBtn")?.addEventListener("click", () => goTo("index.html#events-directory"));
      document.getElementById("navChangePwBtn")?.addEventListener("click", () => {
        menu.classList.remove("open");
        window.openChangePasswordModal();
      });
      document.getElementById("navSignOutBtn")?.addEventListener("click", async () => {
        try {
          await fetch(`${apiBase()}/auth/logout`, { method: "POST", credentials: "include" });
        } catch {}
        clearStoredToken();
        try { localStorage.removeItem("eventnexus_my_email"); } catch {}
        window.eventNexusUser = null;
        if (document.body.dataset.page === "my-events") {
          window.location.reload();
          return;
        }
        renderNavAccountState();
        revealManageEventButtons();
        toast("Signed out", "You have been signed out of EventNexus.", "info");
      });
    } else {
      slot.innerHTML = `
        <a href="login.html" class="btn btn-ghost btn-sm" id="openPortalLoginBtn">Sign In</a>
        <a href="login.html?mode=signup" class="btn btn-primary btn-sm" id="openPortalSignupBtn" style="margin-left:4px;">Get Started</a>
      `;
    }
  }

  function prefillPublicFormsFromSession(user) {
    if (!user?.authenticated) return;
    // Auto-fill booking registration form for signed-in participants
    if (document.body.dataset.page === "booking") {
      const fillIfEmpty = (id, val) => {
        const el = document.getElementById(id);
        if (el && val && !el.value.trim()) el.value = val;
      };
      fillIfEmpty("name", user.name);
      fillIfEmpty("email", user.email);
      fillIfEmpty("uid", user.uid);
      fillIfEmpty("phone", user.phone);
      fillIfEmpty("college", user.college);
      if (user.user_type === "student" || user.user_type === "professional") {
        const typeInput = document.getElementById("userType");
        if (typeInput) typeInput.value = user.user_type;
        document.querySelectorAll(".role-card[data-role]").forEach((card) => {
          card.classList.toggle("selected", card.dataset.role === user.user_type);
        });
      }
      const sub = document.getElementById("bookingSubheading");
      if (sub && user.name) {
        sub.textContent = `Signed in as ${user.name} — your profile details are pre-filled below.`;
      }
    }
    // Auto-fill review email on event detail page
    if (document.body.dataset.page === "event-detail") {
      const reviewEmail = document.getElementById("reviewEmail");
      if (reviewEmail && user.email && !reviewEmail.value.trim()) {
        reviewEmail.value = user.email;
      }
    }
  }

  function revealManageEventButtons() {
    const canManage = Boolean(
      window.eventNexusUser?.authenticated &&
        (window.eventNexusUser.role === "super_admin" || window.eventNexusUser.role === "organizer")
    );

    // Event Detail page Manage button
    const detailBtn = document.getElementById("detailManageEventBtn");
    if (detailBtn) {
      const evId = new URLSearchParams(window.location.search).get("id");
      detailBtn.style.display = canManage && evId ? "inline-flex" : "none";
      detailBtn.onclick = () => goTo(`admin.html?manage=${encodeURIComponent(evId)}`);
    }

    // Event Cards Manage buttons on Portal
    document.querySelectorAll(".card-manage-btn").forEach((btn) => {
      btn.style.display = canManage ? "inline-flex" : "none";
    });
  }

  window.revealManageEventButtons = revealManageEventButtons;

  async function syncPortalSession() {
    if (document.body.dataset.page === "admin" || document.body.dataset.page === "invite") return;
    renderNavAccountState();
    try {
      const token = readToken();
      const res = await fetch(`${apiBase()}/auth/me`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        credentials: "include"
      });
      if (!res.ok) return;
      const data = await res.json();
      window.eventNexusUser = data.authenticated ? data : null;
      renderNavAccountState();
      revealManageEventButtons();
      prefillPublicFormsFromSession(window.eventNexusUser);
    } catch {
      // Offline / not logged in
    }
  }

  async function initWorkspaceInvitePage() {
    if (document.body.dataset.page !== "invite") return;
    const params = new URLSearchParams(window.location.search);
    const token = params.get("token") || "";
    const form = document.getElementById("workspaceInviteAcceptForm");
    const errorBox = document.getElementById("workspaceInviteError");
    const workspaceLabel = document.getElementById("inviteWorkspaceName");
    if (!/^[a-f0-9]{64}$/i.test(token)) {
      errorBox.hidden = false;
      errorBox.textContent = "This invitation link is incomplete. Ask the organizer to send a new invitation.";
      workspaceLabel.textContent = "Invitation unavailable";
      return;
    }
    try {
      const previewRes = await fetch(`${apiBase()}/workspace/invitations/preview?token=${encodeURIComponent(token)}`, { cache: "no-store" });
      const invitation = await previewRes.json();
      if (!previewRes.ok) throw new Error(invitation.error || "This invitation is no longer valid.");
      document.getElementById("workspaceInviteToken").value = token;
      document.getElementById("workspaceInviteName").value = invitation.name || "";
      document.getElementById("workspaceInviteEmail").value = invitation.email || "";
      const inviteRole = invitation.role === "organizer" ? "workspace organizer" : "event volunteer";
      workspaceLabel.textContent = `You’ve been invited to join ${invitation.workspace_name} as ${inviteRole}.`;
      form.hidden = false;
    } catch (error) {
      errorBox.hidden = false;
      errorBox.textContent = error.message || "Could not verify this invitation.";
      workspaceLabel.textContent = "Invitation unavailable";
    }

    form?.addEventListener("submit", async (event) => {
      event.preventDefault();
      const password = document.getElementById("workspaceInvitePassword").value;
      const confirm = document.getElementById("workspaceInvitePasswordConfirm").value;
      if (password.length < 12) return setAlert("workspaceInviteMsg", "Choose a password with at least 12 characters.", "error");
      if (password !== confirm) return setAlert("workspaceInviteMsg", "Passwords do not match.", "error");
      const button = document.getElementById("workspaceInviteAcceptBtn");
      button.disabled = true;
      button.textContent = "Creating account…";
      try {
        const res = await fetch(`${apiBase()}/workspace/invitations/accept`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token, password })
        });
        const data = await res.json();
        if (!res.ok || !data.success) throw new Error(data.error || "Could not accept this invitation.");
        form.hidden = true;
        workspaceLabel.textContent = "Your teammate account is ready. Sign in to open the Organizer Console.";
        document.getElementById("workspaceInviteLoginLink").hidden = false;
        errorBox.hidden = false;
        setAlert("workspaceInviteError", data.message || "Invitation accepted.", "success");
      } catch (error) {
        setAlert("workspaceInviteMsg", error.message || "Could not accept this invitation.", "error");
      } finally {
        button.disabled = false;
        button.textContent = "Accept invitation";
      }
    });
  }

  /* ==========================================================================
     ADMIN CONSOLE AUTH GATE (SIGN IN / CREATE ACCOUNT / FORGOT PASSWORD)
     ========================================================================== */
  function initAdminAuthGateExtras() {
    if (document.body.dataset.page !== "admin") return;

    bindPasswordToggles(document);
    bindStrengthMeter("gateSignupPass", "gateStrengthFill", "gateStrengthLabel");

    function switchGateMode(mode) {
      document.querySelectorAll("[data-gate-panel]").forEach((p) => {
        p.style.display = p.dataset.gatePanel === mode ? "block" : "none";
      });
      document.querySelectorAll("[data-gate-tab]").forEach((b) => {
        b.classList.toggle("active", b.dataset.gateTab === mode);
      });
      const tabs = document.getElementById("gateAuthTabs");
      if (tabs) tabs.style.display = mode === "forgot" ? "none" : "grid";
      const heading = document.getElementById("gateHeading");
      const sub = document.getElementById("gateSubheading");
      if (heading && sub) {
        if (mode === "signup") {
          heading.textContent = "Create your account";
          sub.textContent = "Launch events, sell tickets, and welcome attendees in minutes.";
        } else if (mode === "forgot") {
          heading.textContent = "Reset your password";
          sub.textContent = "Enter your email to receive a 6-digit verification code.";
        } else {
          heading.textContent = "Sign in to EventNexus";
          sub.textContent = "Manage your events, tickets, check-ins, and attendees in one workspace.";
        }
      }
      setAlert("authError", "");
      setAlert("gateSignupMsg", "");
      setAlert("gateForgotMsg", "");
    }

    document.querySelectorAll("[data-gate-tab]").forEach((b) => {
      b.addEventListener("click", () => switchGateMode(b.dataset.gateTab));
    });
    document.querySelectorAll("[data-gate-goto]").forEach((b) => {
      b.addEventListener("click", () => switchGateMode(b.dataset.gateGoto));
    });
    if (new URLSearchParams(window.location.search).get("signup") === "1") {
      switchGateMode("signup");
    }

    // Gate Sign Up Form
    document.getElementById("gateSignupForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      setAlert("gateSignupMsg", "");
      const pw = document.getElementById("gateSignupPass").value;
      const cf = document.getElementById("gateSignupConfirm").value;
      if (pw.length < 12) return setAlert("gateSignupMsg", "Choose a password with at least 12 characters.", "error");
      if (pw !== cf) return setAlert("gateSignupMsg", "Passwords do not match.", "error");

      const btn = document.getElementById("gateSignupBtn");
      const orig = btn.textContent;
      btn.disabled = true;
      btn.innerHTML = `<span class="spinner"></span> Creating account...`;
      try {
        const res = await fetch(`${apiBase()}/auth/signup`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({
            name: document.getElementById("gateSignupName").value.trim(),
            email: document.getElementById("gateSignupEmail").value.trim(),
            workspace_name: document.getElementById("gateSignupWorkspace").value.trim(),
            password: pw,
            remember_me: true
          })
        });
        const data = await res.json();
        if (res.ok && data.success) {
          if (data.pending_verification) {
            e.target.reset();
            setAlert("gateSignupMsg", data.message || "Your organizer workspace has been submitted for verification by the Platform Admin. You can sign in once approved.", "success");
            toast("Verification pending", "Your organizer account is awaiting Platform Admin approval.", "info");
            return;
          }
          storeToken(data.token, true);
          e.target.reset();
          if (typeof window.applyStaffRoleUi === "function") window.applyStaffRoleUi(data.role, data.name, data.email);
          if (typeof unlockAdminConsole === "function") unlockAdminConsole();
          else document.getElementById("authGate")?.classList.add("hidden");
          toast("Workspace ready", `${data.workspace_slug ? `/c/${data.workspace_slug}` : "Your workspace"} is ready. Create your first event from the Console.`, "success");
        } else {
          setAlert("gateSignupMsg", data.error || "Could not create account.", "error");
        }
      } catch {
        setAlert("gateSignupMsg", "Unable to reach EventNexus server.", "error");
      } finally {
        btn.disabled = false;
        btn.textContent = orig;
      }
    });

    // Gate Forgot Step 1
    document.getElementById("gateForgotStep1")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      setAlert("gateForgotMsg", "");
      const btn = document.getElementById("gateForgotSendBtn");
      const orig = btn.textContent;
      btn.disabled = true;
      btn.innerHTML = `<span class="spinner"></span> Sending code...`;
      try {
        const res = await fetch(`${apiBase()}/auth/forgot-password`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: document.getElementById("gateForgotEmail").value.trim() })
        });
        const data = await res.json();
        if (res.ok && data.success) {
          setAlert("gateForgotMsg", data.message || "Verification code sent.", "success");
          document.getElementById("gateForgotStep2").style.display = "block";
          const devBox = document.getElementById("gateForgotDevBox");
          if (data.dev_reset_code && devBox) {
            devBox.style.display = "flex";
            document.getElementById("gateForgotDevCode").textContent = data.dev_reset_code;
            document.getElementById("gateForgotAutofillBtn").onclick = () => {
              document.getElementById("gateResetCode").value = data.dev_reset_code;
              document.getElementById("gateResetNewPass").focus();
            };
          } else if (devBox) {
            devBox.style.display = "none";
          }
        } else {
          setAlert("gateForgotMsg", data.error || "Could not send code.", "error");
        }
      } catch {
        setAlert("gateForgotMsg", "Unable to reach EventNexus server.", "error");
      } finally {
        btn.disabled = false;
        btn.textContent = orig;
      }
    });

    // Gate Forgot Step 2
    document.getElementById("gateForgotStep2")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      setAlert("gateForgotMsg", "");
      const btn = document.getElementById("gateResetSubmitBtn");
      const orig = btn.textContent;
      btn.disabled = true;
      btn.innerHTML = `<span class="spinner"></span> Updating...`;
      try {
        const email = document.getElementById("gateForgotEmail").value.trim();
        const res = await fetch(`${apiBase()}/auth/reset-password`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            email,
            code: document.getElementById("gateResetCode").value.trim(),
            new_password: document.getElementById("gateResetNewPass").value
          })
        });
        const data = await res.json();
        if (res.ok && data.success) {
          toast("Password reset", "Sign in with your new password.", "success");
          switchGateMode("login");
          const emailIn = document.getElementById("adminEmailInput");
          if (emailIn) emailIn.value = email;
          setAlert("authError", "Password updated! Enter your new password to unlock the console.", "success");
        } else {
          setAlert("gateForgotMsg", data.error || "Invalid or expired code.", "error");
        }
      } catch {
        setAlert("gateForgotMsg", "Unable to reach EventNexus server.", "error");
      } finally {
        btn.disabled = false;
        btn.textContent = orig;
      }
    });

    // Sidebar Change Password trigger
    document.getElementById("adminChangePwBtn")?.addEventListener("click", () => window.openChangePasswordModal());

    if (new URLSearchParams(window.location.search).get("signup") === "1") {
      switchGateMode("signup");
      document.getElementById("gateSignupName")?.focus();
    }
  }

  document.addEventListener("click", () => {
    const menu = document.getElementById("navAccountMenu");
    if (menu) menu.classList.remove("open");
  });

  document.addEventListener("DOMContentLoaded", () => {
    syncPortalSession();
    initAdminAuthGateExtras();
    initWorkspaceInvitePage();
  });
})();
