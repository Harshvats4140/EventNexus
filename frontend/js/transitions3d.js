/**
 * EventNexus 3D Spatial Page Transitions & Interactive Depth Engine
 * Powered by Ascent Circle
 *
 * Features:
 *  - Directional 3D perspective page transitions between portal, events, booking & console
 *  - Translucent frosted 3D spatial prism veil during navigation
 *  - Hardware-accelerated 3D cursor tilt + specular glare on cards (event delegation)
 *  - 3D scroll depth reveals via IntersectionObserver
 *  - bfcache (pageshow) & prefers-reduced-motion safe
 */
(function () {
  "use strict";

  const REDUCED_MOTION = () =>
    window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const IS_COARSE_POINTER = () =>
    window.matchMedia && window.matchMedia("(pointer: coarse)").matches;

  const PAGE_DEPTH = {
    "index.html": 0,
    "": 0,
    "login.html": 1,
    "my-events.html": 1,
    "events.html": 1,
    "privacy.html": 1,
    "terms.html": 1,
    "invite.html": 1,
    "booking.html": 2,
    "admin.html": 3,
    "platform-admin.html": 3
  };

  const NAV_DIR_KEY = "eventnexus_nav_3d_dir";
  let isNavigating = false;

  function getPageRank(pathname) {
    const clean = String(pathname || "").split("/").pop().toLowerCase();
    if (Object.prototype.hasOwnProperty.call(PAGE_DEPTH, clean)) return PAGE_DEPTH[clean];
    if (String(pathname || "").startsWith("/c/")) return 0;
    return 1;
  }

  function getStageTargets() {
    return Array.from(
      document.querySelectorAll("header.top-nav, section.hero, main, footer.site-footer, .admin-shell")
    );
  }

  function ensureTransitionVeil() {
    let veil = document.getElementById("enxTransitionVeil");
    if (veil) return veil;
    veil = document.createElement("div");
    veil.id = "enxTransitionVeil";
    veil.className = "enx-3d-veil";
    veil.setAttribute("aria-hidden", "true");
    veil.innerHTML = `
      <div class="enx-3d-veil-scene">
        <div class="enx-3d-prism">
          <div class="enx-prism-face enx-f1"></div>
          <div class="enx-prism-face enx-f2"></div>
          <div class="enx-prism-face enx-f3"></div>
          <div class="enx-prism-face enx-f4"></div>
        </div>
        <div class="enx-3d-veil-label">EventNexus</div>
      </div>
    `;
    document.body.appendChild(veil);
    return veil;
  }

  function clearTransitionClasses() {
    isNavigating = false;
    document.documentElement.classList.remove("enx-3d-leaving", "enx-3d-entering");
    getStageTargets().forEach((el) => {
      el.classList.remove(
        "enx-stage-enter-fwd",
        "enx-stage-enter-back",
        "enx-stage-exit-fwd",
        "enx-stage-exit-back"
      );
    });
    const veil = document.getElementById("enxTransitionVeil");
    if (veil) veil.classList.remove("active", "leaving");
  }

  function playPageEnter() {
    if (REDUCED_MOTION()) return;
    const dir = sessionStorage.getItem(NAV_DIR_KEY) || "fwd";
    sessionStorage.removeItem(NAV_DIR_KEY);

    const enterClass = dir === "back" ? "enx-stage-enter-back" : "enx-stage-enter-fwd";
    const targets = getStageTargets();
    if (!targets.length) return;

    document.documentElement.classList.add("enx-3d-entering");
    targets.forEach((el) => {
      el.classList.remove("enx-stage-exit-fwd", "enx-stage-exit-back");
      el.classList.add(enterClass);
    });

    const veil = document.getElementById("enxTransitionVeil");
    if (veil) {
      veil.classList.add("leaving");
      setTimeout(() => veil.classList.remove("active", "leaving"), 320);
    }

    // Remove animation classes cleanly so position:fixed descendants are never affected
    setTimeout(() => {
      document.documentElement.classList.remove("enx-3d-entering");
      targets.forEach((el) => el.classList.remove(enterClass));
    }, 560);
  }

  function normalizePathname(pathname) {
    const p = String(pathname || "/").toLowerCase().replace(/\/+$/, "") || "/";
    if (p === "/" || p === "/index.html" || p === "/discover") return "/index.html";
    return p.endsWith(".html") ? p : `${p}.html`;
  }

  function navigate3D(url, forcedDir) {
    if (!url || isNavigating) return;

    let targetUrl;
    try {
      targetUrl = new URL(url, window.location.href);
    } catch {
      window.location.href = url;
      return;
    }

    // External origin or same-page hash jump: let browser handle natively
    if (targetUrl.origin !== window.location.origin) {
      window.location.href = targetUrl.href;
      return;
    }
    if (
      normalizePathname(targetUrl.pathname) === normalizePathname(window.location.pathname) &&
      targetUrl.search === window.location.search &&
      targetUrl.hash
    ) {
      const targetEl = document.getElementById(targetUrl.hash.slice(1));
      if (targetEl) {
        targetEl.scrollIntoView({ behavior: "smooth", block: "start" });
        window.history.replaceState(null, "", targetUrl.hash);
      } else {
        window.location.hash = targetUrl.hash;
      }
      return;
    }

    if (REDUCED_MOTION()) {
      window.location.href = targetUrl.href;
      return;
    }

    isNavigating = true;
    const curRank = getPageRank(window.location.pathname);
    const nextRank = getPageRank(targetUrl.pathname);
    const dir = forcedDir || (nextRank < curRank ? "back" : "fwd");
    sessionStorage.setItem(NAV_DIR_KEY, dir);

    const exitClass = dir === "back" ? "enx-stage-exit-back" : "enx-stage-exit-fwd";
    document.documentElement.classList.add("enx-3d-leaving");
    getStageTargets().forEach((el) => el.classList.add(exitClass));

    const veil = ensureTransitionVeil();
    // Force layout flush for crisp opacity/3D sweep
    void veil.offsetWidth;
    veil.classList.add("active");

    setTimeout(() => {
      window.location.href = targetUrl.href;
    }, 310);
  }

  window.navigate3D = navigate3D;

  function bindLinkInterception() {
    document.addEventListener("click", (e) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const anchor = e.target.closest("a[href]");
      if (!anchor) return;
      if (anchor.hasAttribute("download") || anchor.target === "_blank") return;

      const rawHref = anchor.getAttribute("href") || "";
      if (
        !rawHref ||
        rawHref.startsWith("#") ||
        rawHref.startsWith("mailto:") ||
        rawHref.startsWith("tel:") ||
        rawHref.startsWith("javascript:")
      ) {
        return;
      }

      let dest;
      try {
        dest = new URL(anchor.href, window.location.href);
      } catch {
        return;
      }
      if (dest.origin !== window.location.origin) return;
      if (dest.pathname.startsWith("/api/")) return;
      if (normalizePathname(dest.pathname) === normalizePathname(window.location.pathname) && dest.search === window.location.search) {
        if (dest.hash) {
          const targetEl = document.getElementById(dest.hash.slice(1));
          if (targetEl) {
            e.preventDefault();
            targetEl.scrollIntoView({ behavior: "smooth", block: "start" });
            window.history.replaceState(null, "", dest.hash);
          }
        }
        return;
      }

      e.preventDefault();
      navigate3D(dest.href);
    });
  }

  /* ==========================================================================
     INTERACTIVE 3D TILT & DYNAMIC SPECULAR GLARE (DELEGATED)
     ========================================================================== */
  const TILT_SELECTOR = [
    ".event-card",
    ".kpi-card",
    ".report-card",
    ".hero-metric-card",
    ".hero-preview-card",
    ".detail-meta-card",
    ".policy-card",
    ".tier-card",
    ".digital-pass-card",
    ".poster-card"
  ].join(", ");

  function init3DTilt() {
    if (REDUCED_MOTION() || IS_COARSE_POINTER()) return;

    let activeCard = null;
    let rafId = null;
    let latestPointer = null;

    function applyTilt() {
      rafId = null;
      if (!activeCard || !latestPointer) return;
      const rect = activeCard.getBoundingClientRect();
      if (!rect.width || !rect.height) return;

      const relX = (latestPointer.x - rect.left) / rect.width;
      const relY = (latestPointer.y - rect.top) / rect.height;
      const clampedX = Math.max(0, Math.min(1, relX));
      const clampedY = Math.max(0, Math.min(1, relY));

      const maxDeg = activeCard.classList.contains("digital-pass-card") ? 6 : 8;
      const rotY = (clampedX - 0.5) * (maxDeg * 2);
      const rotX = (0.5 - clampedY) * (maxDeg * 2);

      activeCard.style.setProperty("--enx-rx", `${rotX.toFixed(2)}deg`);
      activeCard.style.setProperty("--enx-ry", `${rotY.toFixed(2)}deg`);
      activeCard.style.setProperty("--enx-gx", `${(clampedX * 100).toFixed(1)}%`);
      activeCard.style.setProperty("--enx-gy", `${(clampedY * 100).toFixed(1)}%`);
    }

    document.addEventListener(
      "pointermove",
      (e) => {
        const card = e.target.closest ? e.target.closest(TILT_SELECTOR) : null;
        if (card !== activeCard) {
          if (activeCard) {
            activeCard.classList.remove("enx-tilting");
            activeCard.style.removeProperty("--enx-rx");
            activeCard.style.removeProperty("--enx-ry");
          }
          activeCard = card;
          if (activeCard) {
            activeCard.classList.add("enx-tilt-card", "enx-tilting");
          }
        }
        if (!activeCard) return;
        latestPointer = { x: e.clientX, y: e.clientY };
        if (!rafId) rafId = requestAnimationFrame(applyTilt);
      },
      { passive: true }
    );

    document.addEventListener("pointerleave", () => {
      if (activeCard) {
        activeCard.classList.remove("enx-tilting");
        activeCard.style.removeProperty("--enx-rx");
        activeCard.style.removeProperty("--enx-ry");
        activeCard = null;
      }
    });
  }

  /* ==========================================================================
     3D SCROLL DEPTH REVEALS (MUTATION-AWARE FOR DYNAMICALLY LOADED CARDS)
     ========================================================================== */
  function init3DScrollReveal() {
    if (REDUCED_MOTION() || typeof IntersectionObserver === "undefined") return;

    const REVEAL_SELECTOR = ".event-card, .kpi-card, .report-card, .detail-section-card, .policy-card";

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add("enx-3d-visible");
            observer.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.08, rootMargin: "0px 0px -24px 0px" }
    );

    function scan(root) {
      if (!root || !root.querySelectorAll) return;
      const nodes = root.querySelectorAll(REVEAL_SELECTOR);
      nodes.forEach((el, idx) => {
        if (el.dataset.enxRevealBound) return;
        el.dataset.enxRevealBound = "1";
        el.classList.add("enx-3d-reveal");
        el.style.setProperty("--enx-stagger", `${Math.min(idx % 6, 5) * 45}ms`);
        observer.observe(el);
      });
    }

    scan(document);

    const mo = new MutationObserver((mutations) => {
      for (const m of mutations) {
        for (const node of m.addedNodes) {
          if (node.nodeType === 1) {
            if (node.matches && node.matches(REVEAL_SELECTOR)) {
              scan(node.parentElement || document);
            } else {
              scan(node);
            }
          }
        }
      }
    });
    mo.observe(document.body, { childList: true, subtree: true });
  }

  /* ==========================================================================
     INIT & BFCACHE SAFETY
     ========================================================================== */
  document.addEventListener("DOMContentLoaded", () => {
    playPageEnter();
    bindLinkInterception();
    init3DTilt();
    init3DScrollReveal();
  });

  window.addEventListener("pageshow", (event) => {
    if (event.persisted) {
      clearTransitionClasses();
      playPageEnter();
    }
  });
})();
