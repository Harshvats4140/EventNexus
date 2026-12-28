const express = require("express");
const crypto = require("crypto");
const dns = require("node:dns").promises;
const { streamBadgesPdf, streamInvoicePdf, streamParticipantIdCardsPdf, streamCertificatePdf } = require("./pdfReport");
const { isSafeWebhookUrl, sendSingleWebhook, dispatchEventWebhooks } = require("./webhooks");
const payments = require("./payments");
const { runReminderCycle } = require("./scheduler");

function hashStaffPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const key = crypto.scryptSync(String(password), salt, 32).toString("hex");
  return `${salt}:${key}`;
}

function verifyStaffPassword(password, storedHash) {
  const parts = String(storedHash || "").split(":");
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const cand = crypto.scryptSync(String(password), salt, 32);
  const exp = Buffer.from(keyHex, "hex");
  return cand.length === exp.length && crypto.timingSafeEqual(cand, exp);
}

const CERTIFICATE_TEMPLATES = new Set([
  "canva_aurora",
  "canva_royal_seal",
  "canva_obsidian",
  "canva_tech_grid",
  "canva_emerald_waves",
  "canva_coral_studio",
  "classic",
  "modern",
  "executive",
  "gold"
]);
const CERTIFICATE_FONTS = new Set(["sans", "serif", "mono"]);
const CERTIFICATE_LOGO_POS = new Set(["center", "left", "right"]);
const CERTIFICATE_SIG_STYLES = new Set(["drawn", "script", "none"]);

const DEFAULT_CERTIFICATE_CONFIG = Object.freeze({
  template: "canva_aurora",
  title: "Certificate of Participation",
  subtitle: "",
  intro: "This certificate is proudly presented to",
  recognition: "for actively participating in",
  orgName: "EventNexus · Powered by Ascent Circle",
  signatoryName: "Event Organizing Committee",
  signatoryTitle: "EventNexus - Powered by Ascent Circle",
  signatory2Name: "",
  signatory2Title: "",
  accentColor: "#4f46e5",
  secondaryColor: "#d97706",
  fontStyle: "sans",
  logoDataUrl: "",
  logoPosition: "center",
  signatureDataUrl: "",
  signatureStyle: "script",
  showSeal: true,
  sealText: "OFFICIAL SEAL",
  showQr: true,
  showOrnaments: true,
  showRibbon: true,
  ribbonText: "VERIFIED ATTENDANCE"
});

function sanitizeImageDataUrl(raw, maxChars = 480000) {
  const s = String(raw || "").trim();
  if (!s || s.length > maxChars) return "";
  if (!/^data:image\/(png|jpeg|jpg);base64,[A-Za-z0-9+/=]+$/.test(s)) return "";
  return s;
}

function sanitizeCertificateConfig(input = {}) {
  const text = (value, fallback, maxLength) => {
    const clean = String(value ?? "").replace(/[\r\n\t]+/g, " ").trim().slice(0, maxLength);
    return clean || fallback;
  };
  const optText = (value, maxLength) =>
    String(value ?? "").replace(/[\r\n\t]+/g, " ").trim().slice(0, maxLength);
  const rawTemplate = String(input.template || "").trim().toLowerCase();
  const rawFont = String(input.fontStyle || "").trim().toLowerCase();
  const rawLogoPos = String(input.logoPosition || "").trim().toLowerCase();
  const rawSigStyle = String(input.signatureStyle || "").trim().toLowerCase();
  return {
    template: CERTIFICATE_TEMPLATES.has(rawTemplate) ? rawTemplate : DEFAULT_CERTIFICATE_CONFIG.template,
    title: text(input.title, DEFAULT_CERTIFICATE_CONFIG.title, 80),
    subtitle: optText(input.subtitle, 100),
    intro: text(input.intro, DEFAULT_CERTIFICATE_CONFIG.intro, 120),
    recognition: text(input.recognition, DEFAULT_CERTIFICATE_CONFIG.recognition, 120),
    orgName: text(input.orgName, DEFAULT_CERTIFICATE_CONFIG.orgName, 90),
    signatoryName: text(input.signatoryName, DEFAULT_CERTIFICATE_CONFIG.signatoryName, 80),
    signatoryTitle: text(input.signatoryTitle, DEFAULT_CERTIFICATE_CONFIG.signatoryTitle, 80),
    signatory2Name: optText(input.signatory2Name, 80),
    signatory2Title: optText(input.signatory2Title, 80),
    accentColor: /^#[0-9a-f]{6}$/i.test(String(input.accentColor || ""))
      ? String(input.accentColor)
      : DEFAULT_CERTIFICATE_CONFIG.accentColor,
    secondaryColor: /^#[0-9a-f]{6}$/i.test(String(input.secondaryColor || ""))
      ? String(input.secondaryColor)
      : DEFAULT_CERTIFICATE_CONFIG.secondaryColor,
    fontStyle: CERTIFICATE_FONTS.has(rawFont) ? rawFont : DEFAULT_CERTIFICATE_CONFIG.fontStyle,
    logoDataUrl: sanitizeImageDataUrl(input.logoDataUrl, 480000),
    logoPosition: CERTIFICATE_LOGO_POS.has(rawLogoPos) ? rawLogoPos : DEFAULT_CERTIFICATE_CONFIG.logoPosition,
    signatureDataUrl: sanitizeImageDataUrl(input.signatureDataUrl, 360000),
    signatureStyle: CERTIFICATE_SIG_STYLES.has(rawSigStyle) ? rawSigStyle : DEFAULT_CERTIFICATE_CONFIG.signatureStyle,
    showSeal: input.showSeal !== false,
    sealText: text(input.sealText, DEFAULT_CERTIFICATE_CONFIG.sealText, 24),
    showQr: input.showQr !== false,
    showOrnaments: input.showOrnaments !== false,
    showRibbon: input.showRibbon !== false,
    ribbonText: text(input.ribbonText, DEFAULT_CERTIFICATE_CONFIG.ribbonText, 36)
  };
}

function getPublicBaseUrl(req) {
  let raw = String(process.env.PUBLIC_APP_URL || "").trim();
  if (!raw) {
    if (process.env.NODE_ENV === "production") throw new Error("PUBLIC_APP_URL must be configured for production payment redirects.");
    raw = `${req.protocol}://${req.get("host")}`;
  }
  const url = new URL(raw);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
    throw new Error("PUBLIC_APP_URL must be a valid HTTP(S) origin.");
  }
  if (process.env.NODE_ENV === "production" && url.protocol !== "https:") {
    throw new Error("PUBLIC_APP_URL must use HTTPS in production.");
  }
  return url.origin;
}

function createEnterpriseRouter({ db, mailer, requireRole, requireEventRole, lookupLimiter, logAudit }) {
  const router = express.Router();
  const eventAdmin = (resolveEventId) => requireEventRole(["super_admin", "organizer"], resolveEventId);
  const eventStaff = (resolveEventId) => requireEventRole(["super_admin", "organizer", "volunteer"], resolveEventId);
  const eventFromChild = (table, idColumn, paramName) => async (req) => {
    const id = Number(req.params[paramName]);
    if (!Number.isInteger(id) || id < 1) return null;
    const [rows] = await db.query(`SELECT event_id FROM ${table} WHERE ${idColumn} = ? LIMIT 1`, [id]);
    return rows[0]?.event_id ?? null;
  };

  function workspaceInviteUrl(req, token) {
    return `${getPublicBaseUrl(req)}/invite?token=${encodeURIComponent(token)}`;
  }

  function validWorkspaceEmail(value) {
    const email = String(value || "").trim().toLowerCase();
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 120 ? email : "";
  }

  // =========================================================================
  // 1. MULTI-CLUB / WORKSPACES
  // =========================================================================
  router.get("/workspace/by-host", async (req, res) => {
    const host = String(req.hostname || "").toLowerCase().replace(/\.$/, "");
    try {
      const [rows] = await db.query(
        `SELECT slug, name, tagline, accent_color,
                CASE WHEN logo_data IS NOT NULL THEN CONCAT('/api/workspace-logo/', slug) ELSE logo_url END AS logo_url
         FROM clubs WHERE custom_domain = ? AND custom_domain_verified = 1 LIMIT 1`,
        [host]
      );
      if (rows.length === 0) return res.status(404).json({ error: "No verified workspace is connected to this domain." });
      res.setHeader("Cache-Control", "public, max-age=60");
      res.json(rows[0]);
    } catch {
      res.status(500).json({ error: "Could not resolve this workspace domain." });
    }
  });

  router.get("/workspace-logo/:slug", async (req, res) => {
    const slug = String(req.params.slug || "").trim().toLowerCase();
    if (!/^[a-z0-9-]{2,64}$/.test(slug)) return res.status(404).end();
    try {
      const [rows] = await db.query("SELECT logo_data, logo_mime FROM clubs WHERE slug = ? LIMIT 1", [slug]);
      const logo = rows[0];
      if (!logo?.logo_data || !["image/png", "image/jpeg", "image/webp"].includes(logo.logo_mime)) return res.status(404).end();
      res.setHeader("Content-Type", logo.logo_mime);
      res.setHeader("Content-Length", logo.logo_data.length);
      res.setHeader("Cache-Control", "public, max-age=300");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.end(logo.logo_data);
    } catch {
      res.status(500).end();
    }
  });

  router.get("/clubs", async (req, res) => {
    try {
      const [rows] = await db.query(
        `SELECT c.club_id, c.slug, c.name, c.tagline, c.accent_color,
                CASE WHEN c.logo_data IS NOT NULL THEN CONCAT('/api/workspace-logo/', c.slug) ELSE c.logo_url END AS logo_url,
                c.created_at, COUNT(e.event_id) AS event_count
         FROM clubs c
         LEFT JOIN events e ON e.club_id = c.club_id
         GROUP BY c.club_id
         ORDER BY c.club_id ASC`
      );
      res.json(rows);
    } catch (err) {
      res.status(500).json({ error: "Failed to load clubs." });
    }
  });

  router.get("/clubs/:slug", async (req, res) => {
    const slug = String(req.params.slug || "").trim().toLowerCase();
    try {
      const [rows] = await db.query(
        `SELECT club_id, slug, name, tagline, accent_color,
                CASE WHEN logo_data IS NOT NULL THEN CONCAT('/api/workspace-logo/', slug) ELSE logo_url END AS logo_url,
                created_at FROM clubs WHERE LOWER(slug) = ?`,
        [slug]
      );
      if (rows.length === 0) return res.status(404).json({ error: "Club workspace not found." });
      res.json(rows[0]);
    } catch {
      res.status(500).json({ error: "Failed to load club." });
    }
  });

  router.post("/clubs", requireRole(["super_admin"]), async (req, res) => {
    const name = String(req.body?.name || "").trim().slice(0, 120);
    const slug = String(req.body?.slug || name)
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/(^-|-$)/g, "")
      .slice(0, 64);
    const tagline = String(req.body?.tagline || "").trim().slice(0, 200) || null;
    const accent_color = /^#[0-9a-fA-F]{6}$/.test(String(req.body?.accent_color || "")) ? req.body.accent_color : "#4f46e5";

    if (name.length < 2 || slug.length < 2) {
      return res.status(400).json({ success: false, error: "Valid club name and slug are required." });
    }

    try {
      const [result] = await db.query(
        "INSERT INTO clubs (slug, name, tagline, accent_color) VALUES (?, ?, ?, ?)",
        [slug, name, tagline, accent_color]
      );
      logAudit("CLUB_CREATED", "club", result.insertId, `Created workspace "${name}" (/c/${slug})`, req.admin.name);
      res.json({ success: true, club_id: result.insertId, slug });
    } catch (err) {
      if (err.code === "ER_DUP_ENTRY") return res.status(409).json({ success: false, error: `Slug "${slug}" is already taken.` });
      res.status(500).json({ success: false, error: "Failed to create club workspace." });
    }
  });

  router.patch("/clubs/:id", requireRole(["super_admin"]), async (req, res) => {
    const id = Number(req.params.id);
    const name = String(req.body?.name || "").trim().slice(0, 120);
    const slug = String(req.body?.slug || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "").slice(0, 64);
    const tagline = String(req.body?.tagline || "").trim().slice(0, 200) || null;
    const accentColor = /^#[0-9a-fA-F]{6}$/.test(String(req.body?.accent_color || "")) ? req.body.accent_color : "#4f46e5";
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ success: false, error: "Invalid workspace ID." });
    if (name.length < 2 || slug.length < 2) return res.status(400).json({ success: false, error: "Enter a valid workspace name and portal slug." });
    try {
      const [existing] = await db.query("SELECT club_id FROM clubs WHERE club_id = ? LIMIT 1", [id]);
      if (!existing.length) return res.status(404).json({ success: false, error: "Workspace not found." });
      await db.query("UPDATE clubs SET name = ?, slug = ?, tagline = ?, accent_color = ? WHERE club_id = ?", [name, slug, tagline, accentColor, id]);
      logAudit("CLUB_UPDATED", "club", id, `Updated workspace "${name}" (/c/${slug})`, req.admin.name);
      res.json({ success: true, club_id: id, slug });
    } catch (err) {
      if (err.code === "ER_DUP_ENTRY") return res.status(409).json({ success: false, error: `Slug "${slug}" is already taken.` });
      res.status(500).json({ success: false, error: "Failed to update workspace." });
    }
  });

  router.delete("/clubs/:id", requireRole(["super_admin"]), async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ success: false, error: "Invalid club ID." });
    try {
      const [[counts]] = await db.query(
        `SELECT
           (SELECT COUNT(*) FROM events WHERE club_id = ?) AS event_count,
           (SELECT COUNT(*) FROM staff_users WHERE club_id = ?) AS staff_count`,
        [id, id]
      );
      if (Number(counts.event_count) > 0 || Number(counts.staff_count) > 0) {
        return res.status(409).json({
          success: false,
          error: `Workspace still has ${Number(counts.event_count)} event(s) and ${Number(counts.staff_count)} staff account(s). Reassign or remove them before deleting the workspace.`
        });
      }
      await db.query("DELETE FROM clubs WHERE club_id = ?", [id]);
      logAudit("CLUB_DELETED", "club", id, `Deleted club workspace #${id}`, req.admin.name);
      res.json({ success: true });
    } catch {
      res.status(500).json({ success: false, error: "Failed to delete club." });
    }
  });

  router.get("/workspace", requireRole(["organizer"]), async (req, res) => {
    try {
      const [rows] = await db.query(
        `SELECT c.club_id, c.slug, c.name, c.tagline, c.accent_color,
                CASE WHEN c.logo_data IS NOT NULL THEN CONCAT('/api/workspace-logo/', c.slug) ELSE c.logo_url END AS logo_url,
                c.custom_domain, c.custom_domain_verified, c.created_at,
                COUNT(DISTINCT e.event_id) AS event_count,
                COUNT(DISTINCT CASE WHEN s.staff_id <> ? THEN s.staff_id END) AS team_count
         FROM clubs c
         LEFT JOIN events e ON e.club_id = c.club_id
         LEFT JOIN staff_users s ON s.club_id = c.club_id AND s.active = 1
         WHERE c.club_id = ?
         GROUP BY c.club_id
         LIMIT 1`,
        [req.admin.staff_id, req.admin.club_id]
      );
      if (rows.length === 0) return res.status(404).json({ error: "Workspace not found." });
      res.json(rows[0]);
    } catch {
      res.status(500).json({ error: "Could not load workspace settings." });
    }
  });

  router.patch("/workspace", requireRole(["organizer"]), async (req, res) => {
    const name = String(req.body?.name || "").trim();
    const tagline = String(req.body?.tagline || "").trim();
    const accentColor = String(req.body?.accent_color || "");
    const logoUrl = String(req.body?.logo_url || "").trim();
    if (name.length < 2 || name.length > 120) {
      return res.status(400).json({ success: false, error: "Workspace name must be between 2 and 120 characters." });
    }
    if (tagline.length > 200) {
      return res.status(400).json({ success: false, error: "Workspace tagline must be 200 characters or fewer." });
    }
    if (!/^#[0-9a-fA-F]{6}$/.test(accentColor)) {
      return res.status(400).json({ success: false, error: "Choose a valid six-digit accent color." });
    }
    if (logoUrl) {
      try {
        const parsedLogoUrl = new URL(logoUrl);
        if (logoUrl.length > 500 || parsedLogoUrl.protocol !== "https:" || parsedLogoUrl.username || parsedLogoUrl.password) throw new Error("invalid");
      } catch {
        return res.status(400).json({ success: false, error: "Workspace logos must use a valid HTTPS image URL." });
      }
    }
    try {
      const [result] = await db.query(
        `UPDATE clubs SET name = ?, tagline = ?, accent_color = ?, logo_url = ?,
         logo_data = CASE WHEN ? IS NOT NULL THEN NULL ELSE logo_data END,
         logo_mime = CASE WHEN ? IS NOT NULL THEN NULL ELSE logo_mime END
         WHERE club_id = ?`,
        [name, tagline || null, accentColor, logoUrl || null, logoUrl || null, logoUrl || null, req.admin.club_id]
      );
      if (result.affectedRows === 0) {
        const [rows] = await db.query("SELECT club_id FROM clubs WHERE club_id = ? LIMIT 1", [req.admin.club_id]);
        if (rows.length === 0) return res.status(404).json({ success: false, error: "Workspace not found." });
      }
      logAudit("WORKSPACE_UPDATED", "club", req.admin.club_id, `Updated workspace profile for "${name}"`, req.admin.name);
      res.json({ success: true, name, tagline: tagline || null, accent_color: accentColor, logo_url: logoUrl || null });
    } catch {
      res.status(500).json({ success: false, error: "Could not save workspace settings." });
    }
  });

  router.patch("/workspace/slug", requireRole(["organizer"]), async (req, res) => {
    const slug = String(req.body?.slug || "").trim().toLowerCase();
    if (slug.length < 2 || slug.length > 64 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
      return res.status(400).json({ success: false, error: "Use 2–64 lowercase letters or numbers, with single hyphens between words." });
    }
    try {
      const [result] = await db.query("UPDATE clubs SET slug = ? WHERE club_id = ?", [slug, req.admin.club_id]);
      if (result.affectedRows === 0) {
        const [rows] = await db.query("SELECT club_id FROM clubs WHERE club_id = ? LIMIT 1", [req.admin.club_id]);
        if (!rows.length) return res.status(404).json({ success: false, error: "Workspace not found." });
      }
      logAudit("WORKSPACE_SLUG_UPDATED", "club", req.admin.club_id, `Changed public portal slug to ${slug}`, req.admin.name);
      res.json({ success: true, slug });
    } catch (err) {
      if (err.code === "ER_DUP_ENTRY") return res.status(409).json({ success: false, error: "That public portal address is already in use." });
      res.status(500).json({ success: false, error: "Could not update this portal address." });
    }
  });

  router.put("/workspace/logo", requireRole(["organizer"]), express.raw({
    type: ["image/png", "image/jpeg", "image/webp"],
    limit: "1mb"
  }), async (req, res) => {
    const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    const mime = String(req.headers["content-type"] || "").split(";")[0].toLowerCase();
    const valid =
      (mime === "image/png" && body.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) ||
      (mime === "image/jpeg" && body.length > 3 && body[0] === 0xff && body[1] === 0xd8 && body[2] === 0xff) ||
      (mime === "image/webp" && body.length > 12 && body.toString("ascii", 0, 4) === "RIFF" && body.toString("ascii", 8, 12) === "WEBP");
    if (!valid || body.length > 1024 * 1024) {
      return res.status(400).json({ success: false, error: "Upload a PNG, JPEG, or WebP image up to 1 MB." });
    }
    try {
      const [result] = await db.query("UPDATE clubs SET logo_data = ?, logo_mime = ?, logo_url = NULL WHERE club_id = ?", [body, mime, req.admin.club_id]);
      if (result.affectedRows === 0) {
        const [rows] = await db.query("SELECT club_id FROM clubs WHERE club_id = ? LIMIT 1", [req.admin.club_id]);
        if (!rows.length) return res.status(404).json({ success: false, error: "Workspace not found." });
      }
      const [workspaceRows] = await db.query("SELECT slug FROM clubs WHERE club_id = ? LIMIT 1", [req.admin.club_id]);
      logAudit("WORKSPACE_LOGO_UPDATED", "club", req.admin.club_id, `Uploaded ${mime} workspace logo`, req.admin.name);
      res.json({ success: true, logo_url: `/api/workspace-logo/${encodeURIComponent(workspaceRows[0].slug)}` });
    } catch {
      res.status(500).json({ success: false, error: "Could not save this workspace logo." });
    }
  });

  router.delete("/workspace/logo", requireRole(["organizer"]), async (req, res) => {
    try {
      await db.query("UPDATE clubs SET logo_data = NULL, logo_mime = NULL WHERE club_id = ?", [req.admin.club_id]);
      res.json({ success: true });
    } catch {
      res.status(500).json({ success: false, error: "Could not remove this workspace logo." });
    }
  });

  router.patch("/workspace/domain", requireRole(["organizer"]), async (req, res) => {
    const domain = String(req.body?.domain || "").trim().toLowerCase().replace(/\.$/, "");
    if (domain && (domain.length > 253 || /\.(?:local|localhost|internal|test|invalid|example)$/i.test(domain) || !/^(?=.{1,253}$)(?!-)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(domain))) {
      return res.status(400).json({ success: false, error: "Enter a valid domain name without a protocol, path, or port." });
    }
    try {
      if (domain) {
        const appHost = new URL(process.env.PUBLIC_APP_URL || `${req.protocol}://${req.get("host")}`).hostname.toLowerCase();
        if (domain === appHost || domain.endsWith(`.${appHost}`)) return res.status(400).json({ success: false, error: "Choose a custom domain separate from the EventNexus hosting domain." });
        const [dupe] = await db.query("SELECT club_id FROM clubs WHERE custom_domain = ? AND club_id <> ? LIMIT 1", [domain, req.admin.club_id]);
        if (dupe.length) return res.status(409).json({ success: false, error: "That domain is already connected to another workspace." });
      }
      const token = domain ? crypto.randomBytes(18).toString("hex") : null;
      await db.query(
        "UPDATE clubs SET custom_domain = ?, custom_domain_verified = 0, custom_domain_token = ? WHERE club_id = ?",
        [domain || null, token, req.admin.club_id]
      );
      logAudit("WORKSPACE_DOMAIN_UPDATED", "club", req.admin.club_id, domain ? `Started custom-domain verification for ${domain}` : "Removed custom domain", req.admin.name);
      res.json({ success: true, domain: domain || null, verified: false, txt_host: domain ? `_eventnexus-verify.${domain}` : null, txt_value: domain ? `eventnexus-verification=${token}` : null });
    } catch (err) {
      if (err.code === "ER_DUP_ENTRY") return res.status(409).json({ success: false, error: "That domain is already connected to another workspace." });
      res.status(500).json({ success: false, error: "Could not configure this domain." });
    }
  });

  router.get("/workspace/domain-token", requireRole(["organizer"]), async (req, res) => {
    try {
      const [rows] = await db.query("SELECT custom_domain, custom_domain_token FROM clubs WHERE club_id = ? LIMIT 1", [req.admin.club_id]);
      if (!rows[0]?.custom_domain || !rows[0]?.custom_domain_token) return res.status(404).json({ error: "No custom domain is waiting for verification." });
      let cnameTarget = String(process.env.CUSTOM_DOMAIN_TARGET || "").trim().toLowerCase();
      if (!cnameTarget) {
        try { cnameTarget = new URL(process.env.PUBLIC_APP_URL || "").hostname.toLowerCase(); } catch { cnameTarget = ""; }
      }
      res.setHeader("Cache-Control", "no-store");
      res.json({ txt_host: `_eventnexus-verify.${rows[0].custom_domain}`, txt_value: `eventnexus-verification=${rows[0].custom_domain_token}`, cname_target: cnameTarget || null });
    } catch {
      res.status(500).json({ error: "Could not load the DNS verification record." });
    }
  });

  router.post("/workspace/domain/verify", requireRole(["organizer"]), lookupLimiter, async (req, res) => {
    try {
      const [rows] = await db.query("SELECT custom_domain, custom_domain_token FROM clubs WHERE club_id = ? LIMIT 1", [req.admin.club_id]);
      const workspace = rows[0];
      if (!workspace?.custom_domain || !workspace.custom_domain_token) return res.status(400).json({ success: false, error: "Add a custom domain first." });
      const values = await dns.resolveTxt(`_eventnexus-verify.${workspace.custom_domain}`);
      const expected = `eventnexus-verification=${workspace.custom_domain_token}`;
      const verified = values.some((chunks) => chunks.join("") === expected);
      if (!verified) return res.status(400).json({ success: false, error: "The verification TXT record was not found yet. DNS changes can take a few minutes." });
      await db.query("UPDATE clubs SET custom_domain_verified = 1 WHERE club_id = ?", [req.admin.club_id]);
      logAudit("WORKSPACE_DOMAIN_VERIFIED", "club", req.admin.club_id, `Verified ${workspace.custom_domain}`, req.admin.name);
      res.json({ success: true, domain: workspace.custom_domain, verified: true });
    } catch (err) {
      res.status(400).json({ success: false, error: err.code === "ENOTFOUND" || err.code === "ENODATA" ? "The verification TXT record was not found yet." : "Could not verify this domain right now." });
    }
  });

  router.get("/workspace/team", requireRole(["organizer"]), async (req, res) => {
    try {
      const [members] = await db.query(
        `SELECT staff_id, name, email, role, active, created_at
         FROM staff_users WHERE club_id = ? ORDER BY (role = 'organizer') DESC, created_at ASC`,
        [req.admin.club_id]
      );
      const [invitations] = await db.query(
        `SELECT invitation_id, name, email, role, status, delivery_status, delivery_error, expires_at, created_at,
                CASE WHEN expires_at <= NOW() AND status = 'pending' THEN 'expired' ELSE status END AS display_status
         FROM workspace_invitations WHERE club_id = ? AND status <> 'revoked' ORDER BY created_at DESC`,
        [req.admin.club_id]
      );
      res.json({ members, invitations });
    } catch {
      res.status(500).json({ error: "Could not load workspace teammates." });
    }
  });

  router.post("/workspace/invitations", requireRole(["organizer"]), lookupLimiter, async (req, res) => {
    const name = String(req.body?.name || "").trim().slice(0, 100);
    const email = validWorkspaceEmail(req.body?.email);
    const role = String(req.body?.role || "volunteer").trim().toLowerCase();
    if (name.length < 2 || !email) return res.status(400).json({ success: false, error: "Enter a teammate name and valid email address." });
    if (!["organizer", "volunteer"].includes(role)) return res.status(400).json({ success: false, error: "Choose an organizer or volunteer role." });
    if (!mailer.isConfigured() && process.env.NODE_ENV === "production") {
      return res.status(503).json({ success: false, error: "Email delivery is not configured. Set SMTP settings before inviting teammates." });
    }
    const token = crypto.randomBytes(32).toString("hex");
    const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
    const expiresAt = new Date(Date.now() + 48 * 60 * 60 * 1000);
    let invitationId;
    try {
      const [existing] = await db.query("SELECT staff_id FROM staff_users WHERE LOWER(email) = ? LIMIT 1", [email]);
      if (existing.length) return res.status(409).json({ success: false, error: "An EventNexus staff account already uses this email." });
      const [pending] = await db.query(
        "SELECT invitation_id FROM workspace_invitations WHERE club_id = ? AND LOWER(email) = ? AND status = 'pending' AND expires_at > NOW() LIMIT 1",
        [req.admin.club_id, email]
      );
      if (pending.length) return res.status(409).json({ success: false, error: "A current invitation already exists for this email." });
      const [result] = await db.query(
        "INSERT INTO workspace_invitations (club_id, invited_by, name, email, role, token_hash, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
        [req.admin.club_id, req.admin.staff_id, name, email, role, tokenHash, expiresAt]
      );
      invitationId = result.insertId;
      const [rows] = await db.query("SELECT name FROM clubs WHERE club_id = ? LIMIT 1", [req.admin.club_id]);
      const inviteUrl = workspaceInviteUrl(req, token);
      let sent = false;
      try {
        sent = await mailer.sendWorkspaceInvite({ name, inviterName: req.admin.name, workspaceName: rows[0]?.name || "your workspace", email, inviteUrl, expiresAt: expiresAt.toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }), role });
      } catch (err) {
        await db.query("UPDATE workspace_invitations SET delivery_status = 'failed', delivery_error = ? WHERE invitation_id = ?", [String(err.message || "Email delivery failed").slice(0, 300), invitationId]);
        return res.status(202).json({ success: true, invitation_id: invitationId, delivery_status: "failed", error: "The invitation is saved, but email delivery failed. Use Resend after checking SMTP." });
      }
      await db.query("UPDATE workspace_invitations SET delivery_status = ? WHERE invitation_id = ?", [sent ? "sent" : "not_configured", invitationId]);
      logAudit("WORKSPACE_INVITE_CREATED", "staff_invitation", invitationId, `Invited ${email} as volunteer`, req.admin.name);
      res.status(201).json({ success: true, invitation_id: invitationId, delivery_status: sent ? "sent" : "not_configured", ...(sent || process.env.NODE_ENV === "production" ? {} : { invite_url: inviteUrl }) });
    } catch (err) {
      if (err.code === "ER_DUP_ENTRY") return res.status(409).json({ success: false, error: "An invitation already exists for this email." });
      res.status(500).json({ success: false, error: "Could not create the teammate invitation." });
    }
  });

  router.post("/workspace/invitations/:id/resend", requireRole(["organizer"]), lookupLimiter, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ success: false, error: "Invalid invitation ID." });
    if (!mailer.isConfigured()) return res.status(503).json({ success: false, error: "Configure SMTP before resending invitations." });
    const token = crypto.randomBytes(32).toString("hex");
    const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
    const expiresAt = new Date(Date.now() + 48 * 60 * 60 * 1000);
    try {
      const [rows] = await db.query(
        `SELECT i.name, i.email, i.role, c.name AS workspace_name FROM workspace_invitations i
         JOIN clubs c ON c.club_id = i.club_id
         WHERE i.invitation_id = ? AND i.club_id = ? AND i.status = 'pending' LIMIT 1`,
        [id, req.admin.club_id]
      );
      if (!rows.length) return res.status(404).json({ success: false, error: "Pending invitation not found." });
      await db.query("UPDATE workspace_invitations SET token_hash = ?, expires_at = ?, delivery_status = 'not_configured', delivery_error = NULL WHERE invitation_id = ?", [tokenHash, expiresAt, id]);
      await mailer.sendWorkspaceInvite({ ...rows[0], inviterName: req.admin.name, inviteUrl: workspaceInviteUrl(req, token), expiresAt: expiresAt.toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }) });
      await db.query("UPDATE workspace_invitations SET delivery_status = 'sent' WHERE invitation_id = ?", [id]);
      res.json({ success: true, delivery_status: "sent" });
    } catch (err) {
      await db.query("UPDATE workspace_invitations SET delivery_status = 'failed', delivery_error = ? WHERE invitation_id = ? AND club_id = ?", [String(err.message || "Email delivery failed").slice(0, 300), id, req.admin.club_id]).catch(() => {});
      res.status(502).json({ success: false, error: "Invitation email delivery failed. Check SMTP settings and retry." });
    }
  });

  router.delete("/workspace/invitations/:id", requireRole(["organizer"]), async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ success: false, error: "Invalid invitation ID." });
    try {
      const [result] = await db.query("UPDATE workspace_invitations SET status = 'revoked', token_hash = SHA2(CONCAT(token_hash, UUID()), 256) WHERE invitation_id = ? AND club_id = ? AND status = 'pending'", [id, req.admin.club_id]);
      if (!result.affectedRows) return res.status(404).json({ success: false, error: "Pending invitation not found." });
      logAudit("WORKSPACE_INVITE_REVOKED", "staff_invitation", id, "Revoked pending teammate invitation", req.admin.name);
      res.json({ success: true });
    } catch {
      res.status(500).json({ success: false, error: "Could not revoke this invitation." });
    }
  });

  router.get("/workspace/invitations/preview", lookupLimiter, async (req, res) => {
    const token = String(req.query.token || "").trim();
    if (!/^[a-f0-9]{64}$/i.test(token)) return res.status(400).json({ error: "This invitation link is invalid." });
    const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
    try {
      const [rows] = await db.query(
        `SELECT i.name, i.email, i.role, i.expires_at, c.name AS workspace_name
         FROM workspace_invitations i JOIN clubs c ON c.club_id = i.club_id
         WHERE i.token_hash = ? AND i.status = 'pending' AND i.expires_at > NOW() LIMIT 1`,
        [tokenHash]
      );
      if (!rows.length) return res.status(410).json({ error: "This invitation has expired or was already used." });
      res.setHeader("Cache-Control", "no-store");
      res.json(rows[0]);
    } catch {
      res.status(500).json({ error: "Could not load this invitation." });
    }
  });

  router.patch("/workspace/team/:id/toggle", requireRole(["organizer"]), async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id < 1 || id === Number(req.admin.staff_id)) return res.status(400).json({ success: false, error: "Choose a teammate account to update." });
    try {
      const [rows] = await db.query("SELECT active, role, email FROM staff_users WHERE staff_id = ? AND club_id = ? LIMIT 1", [id, req.admin.club_id]);
      if (!rows.length || rows[0].role !== "volunteer") return res.status(404).json({ success: false, error: "Workspace teammate not found." });
      const active = Number(rows[0].active) ? 0 : 1;
      await db.query("UPDATE staff_users SET active = ? WHERE staff_id = ? AND club_id = ? AND role = 'volunteer'", [active, id, req.admin.club_id]);
      logAudit("WORKSPACE_TEAM_ACCESS_CHANGED", "staff", id, `${rows[0].email} set ${active ? "active" : "disabled"}`, req.admin.name);
      res.json({ success: true, active: Boolean(active) });
    } catch {
      res.status(500).json({ success: false, error: "Could not update teammate access." });
    }
  });

  router.post("/workspace/invitations/accept", lookupLimiter, async (req, res) => {
    const token = String(req.body?.token || "").trim();
    const password = String(req.body?.password || "");
    if (!/^[a-f0-9]{64}$/i.test(token)) return res.status(400).json({ success: false, error: "This invitation link is invalid." });
    if (password.length < 12 || password.length > 256) return res.status(400).json({ success: false, error: "Choose a password between 12 and 256 characters." });
    const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
    let conn;
    try {
      conn = await db.getConnection();
      await conn.beginTransaction();
      const [rows] = await conn.query(
        `SELECT invitation_id, club_id, name, email, role, status, expires_at FROM workspace_invitations
         WHERE token_hash = ? LIMIT 1 FOR UPDATE`,
        [tokenHash]
      );
      const invite = rows[0];
      if (!invite || invite.status !== "pending" || new Date(invite.expires_at).getTime() <= Date.now()) {
        await conn.rollback();
        return res.status(410).json({ success: false, error: "This invitation has expired or was already used. Ask the workspace organizer for a new link." });
      }
      const [existing] = await conn.query("SELECT staff_id FROM staff_users WHERE LOWER(email) = ? LIMIT 1", [invite.email.toLowerCase()]);
      if (existing.length) {
        await conn.rollback();
        return res.status(409).json({ success: false, error: "An account already uses this invitation email. Sign in or ask the organizer to revoke the invite." });
      }
      const [created] = await conn.query(
        "INSERT INTO staff_users (name, email, password_hash, role, club_id, active, verified, verified_at) VALUES (?, ?, ?, ?, ?, 1, 1, NOW())",
        [invite.name, invite.email, hashStaffPassword(password), invite.role, invite.club_id]
      );
      await conn.query("UPDATE workspace_invitations SET status = 'accepted', accepted_at = NOW() WHERE invitation_id = ?", [invite.invitation_id]);
      await conn.commit();
      logAudit("WORKSPACE_INVITE_ACCEPTED", "staff", created.insertId, `${invite.email} joined workspace`, invite.email);
      res.json({ success: true, email: invite.email, message: "Invitation accepted. Sign in to the Organizer Console with your new password." });
    } catch (err) {
      if (conn) await conn.rollback().catch(() => {});
      if (err.code === "ER_DUP_ENTRY") return res.status(409).json({ success: false, error: "An account already uses this invitation email." });
      res.status(500).json({ success: false, error: "Could not accept this invitation right now." });
    } finally {
      conn?.release();
    }
  });

  router.get("/workspace/analytics", requireRole(["organizer"]), async (req, res) => {
    const allowedDays = new Set([7, 30, 90]);
    const days = Number(req.query.days || 30);
    if (!allowedDays.has(days)) return res.status(400).json({ error: "Choose a 7, 30, or 90 day reporting period." });
    const periodSql = `DATE_SUB(NOW(), INTERVAL ${days} DAY)`;
    try {
      const [[summary]] = await db.query(
        `SELECT COUNT(DISTINCT r.reg_id) AS registrations,
                COUNT(DISTINCT CASE WHEN r.status = 'confirmed' THEN r.reg_id END) AS confirmed,
                COUNT(DISTINCT CASE WHEN r.checked_in = 1 THEN r.reg_id END) AS checked_in,
                COUNT(DISTINCT CASE WHEN r.payment_status = 'paid' THEN r.reg_id END) AS paid_orders,
                COALESCE(SUM(CASE WHEN r.payment_status = 'paid' THEN r.fee_amount ELSE 0 END), 0) AS revenue
         FROM events e LEFT JOIN registrations r ON r.event_id = e.event_id AND r.reg_date >= ${periodSql}
         WHERE e.club_id = ?`,
        [req.admin.club_id]
      );
      const [[viewSummary]] = await db.query(
        `SELECT COALESCE(SUM(v.view_count), 0) AS views
         FROM event_view_metrics v JOIN events e ON e.event_id = v.event_id
         WHERE e.club_id = ? AND v.view_date >= DATE_SUB(CURDATE(), INTERVAL ${days} DAY)`,
        [req.admin.club_id]
      );
      summary.views = Number(viewSummary.views || 0);
      summary.conversion_rate = summary.views ? Number(((Number(summary.registrations || 0) / summary.views) * 100).toFixed(1)) : 0;
      const [trend] = await db.query(
        `SELECT DATE(r.reg_date) AS day, COUNT(*) AS registrations,
                SUM(r.status = 'confirmed') AS confirmed, SUM(r.checked_in = 1) AS checked_in
         FROM registrations r JOIN events e ON e.event_id = r.event_id
         WHERE e.club_id = ? AND r.reg_date >= ${periodSql}
         GROUP BY DATE(r.reg_date) ORDER BY day ASC`,
        [req.admin.club_id]
      );
      const [sources] = await db.query(
        `SELECT COALESCE(NULLIF(r.registration_source, ''), 'direct') AS source, COUNT(*) AS registrations
         FROM registrations r JOIN events e ON e.event_id = r.event_id
         WHERE e.club_id = ? AND r.reg_date >= ${periodSql}
         GROUP BY COALESCE(NULLIF(r.registration_source, ''), 'direct')
         ORDER BY registrations DESC LIMIT 8`,
        [req.admin.club_id]
      );
      const [events] = await db.query(
        `SELECT e.event_id, e.event_name, e.event_date, e.event_type, e.max_slots,
                COALESCE(MAX(v.views), 0) AS views,
                COUNT(r.reg_id) AS registrations,
                SUM(r.status = 'confirmed') AS confirmed,
                SUM(r.checked_in = 1) AS checked_in,
                COALESCE(SUM(CASE WHEN r.payment_status = 'paid' THEN r.fee_amount ELSE 0 END), 0) AS revenue
         FROM events e
         LEFT JOIN registrations r ON r.event_id = e.event_id AND r.reg_date >= ${periodSql}
         LEFT JOIN (SELECT event_id, SUM(view_count) AS views FROM event_view_metrics WHERE view_date >= DATE_SUB(CURDATE(), INTERVAL ${days} DAY) GROUP BY event_id) v ON v.event_id = e.event_id
         WHERE e.club_id = ? GROUP BY e.event_id ORDER BY e.event_date DESC, e.event_id DESC`,
        [req.admin.club_id]
      );
      res.json({ days, summary, trend, sources, events });
    } catch {
      res.status(500).json({ error: "Could not load workspace analytics." });
    }
  });

  router.get("/workspace/export", requireRole(["organizer"]), async (req, res) => {
    try {
      const [workspaceRows] = await db.query("SELECT club_id, slug, name, tagline, accent_color, logo_url, logo_data, logo_mime, custom_domain, custom_domain_verified, created_at FROM clubs WHERE club_id = ? LIMIT 1", [req.admin.club_id]);
      if (!workspaceRows.length) return res.status(404).json({ error: "Workspace not found." });
      const [events] = await db.query("SELECT * FROM events WHERE club_id = ? ORDER BY event_date, event_id", [req.admin.club_id]);
      const [registrations] = await db.query(
        `SELECT r.reg_id, r.event_id, e.event_name, r.status, r.pass_code, r.checked_in, r.checked_in_at,
                r.fee_amount, r.discount_amount, r.registration_source, r.payment_status, r.payment_method, r.payment_reference, r.paid_at, r.reg_date,
                u.name, u.email, u.uid, u.college, u.phone, u.user_type
         FROM registrations r JOIN events e ON e.event_id = r.event_id JOIN users u ON u.user_id = r.user_id
         WHERE e.club_id = ? ORDER BY r.reg_date DESC`,
        [req.admin.club_id]
      );
      const [team] = await db.query("SELECT name, email, role, active, created_at FROM staff_users WHERE club_id = ? ORDER BY created_at", [req.admin.club_id]);
      logAudit("WORKSPACE_EXPORT_CREATED", "club", req.admin.club_id, `Exported ${events.length} events and ${registrations.length} registrations`, req.admin.name);
      const safeName = String(workspaceRows[0].slug || "workspace").replace(/[^a-z0-9-]/gi, "-");
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.setHeader("Content-Disposition", `attachment; filename=eventnexus-${safeName}-export.json`);
      const workspace = { ...workspaceRows[0], logo_data_base64: workspaceRows[0].logo_data ? Buffer.from(workspaceRows[0].logo_data).toString("base64") : null };
      delete workspace.logo_data;
      res.json({ exported_at: new Date().toISOString(), workspace, events, registrations, team });
    } catch {
      res.status(500).json({ error: "Could not export workspace data." });
    }
  });

  // =========================================================================
  // 2. MULTI-USER RBAC STAFF MANAGEMENT (SUPER ADMIN ONLY)
  // =========================================================================
  router.get("/staff", requireRole(["super_admin"]), async (req, res) => {
    try {
      const [rows] = await db.query(
        `SELECT s.staff_id, s.name, s.email, s.role, s.club_id, s.active, s.verified, s.verified_at, s.created_at, c.name AS club_name
         FROM staff_users s
         LEFT JOIN clubs c ON s.club_id = c.club_id
         ORDER BY (s.role = 'organizer' AND s.verified = 0) DESC, s.created_at DESC`
      );
      res.json(rows);
    } catch {
      res.status(500).json({ error: "Failed to load staff accounts." });
    }
  });

  router.post("/staff", requireRole(["super_admin"]), async (req, res) => {
    const name = String(req.body?.name || "").trim().slice(0, 100);
    const email = String(req.body?.email || "").trim().toLowerCase().slice(0, 120);
    const password = String(req.body?.password || "");
    const role = ["super_admin", "organizer", "volunteer"].includes(req.body?.role) ? req.body.role : "volunteer";
    const club_id = role === "super_admin" ? null : (req.body?.club_id ? Number(req.body.club_id) : null);

    if (name.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ success: false, error: "Valid name and email are required." });
    }
    if (password.length < 12 || password.length > 256) {
      return res.status(400).json({ success: false, error: "Staff passwords must be 12–256 characters." });
    }
    if (role !== "super_admin" && (!Number.isInteger(club_id) || club_id < 1)) {
      return res.status(400).json({ success: false, error: "Choose a club workspace for organizer and volunteer accounts." });
    }

    try {
      if (club_id !== null) {
        const [clubs] = await db.query("SELECT club_id FROM clubs WHERE club_id = ? LIMIT 1", [club_id]);
        if (clubs.length === 0) return res.status(400).json({ success: false, error: "Selected club workspace was not found." });
      }
      const hash = hashStaffPassword(password);
      const [result] = await db.query(
        "INSERT INTO staff_users (name, email, password_hash, role, club_id, verified, verified_at) VALUES (?, ?, ?, ?, ?, 1, NOW())",
        [name, email, hash, role, club_id]
      );
      logAudit("STAFF_CREATED", "staff", result.insertId, `Added ${role} account for ${email}`, req.admin.name);
      res.json({ success: true, staff_id: result.insertId });
    } catch (err) {
      if (err.code === "ER_DUP_ENTRY") return res.status(409).json({ success: false, error: "Email already registered as staff." });
      res.status(500).json({ success: false, error: "Failed to create staff account." });
    }
  });

  router.patch("/staff/:id/toggle", requireRole(["super_admin"]), async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ success: false, error: "Invalid staff ID." });
    try {
      const [rows] = await db.query("SELECT active, email, role FROM staff_users WHERE staff_id = ?", [id]);
      if (rows.length === 0) return res.status(404).json({ success: false, error: "Staff not found." });
      const next = rows[0].active ? 0 : 1;
      if (!next && Number(req.admin.staff_id) === id) {
        return res.status(400).json({ success: false, error: "You cannot disable the account you are using." });
      }
      if (!next && rows[0].role === "super_admin") {
        const [[count]] = await db.query("SELECT COUNT(*) AS active_count FROM staff_users WHERE role = 'super_admin' AND active = 1");
        if (Number(count.active_count) <= 1) {
          return res.status(409).json({ success: false, error: "The last active platform administrator cannot be disabled." });
        }
      }
      await db.query("UPDATE staff_users SET active = ? WHERE staff_id = ?", [next, id]);
      logAudit("STAFF_TOGGLED", "staff", id, `${rows[0].email} set ${next ? "active" : "disabled"}`, req.admin.name);
      res.json({ success: true, active: Boolean(next) });
    } catch {
      res.status(500).json({ success: false, error: "Failed to update staff account." });
    }
  });

  router.delete("/staff/:id", requireRole(["super_admin"]), async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ success: false, error: "Invalid staff ID." });
    try {
      const [rows] = await db.query("SELECT role, active, email FROM staff_users WHERE staff_id = ? LIMIT 1", [id]);
      if (!rows.length) return res.status(404).json({ success: false, error: "Staff account not found." });
      if (Number(req.admin.staff_id) === id) {
        return res.status(400).json({ success: false, error: "You cannot delete the account you are using." });
      }
      if (rows[0].role === "super_admin" && rows[0].active) {
        const [[count]] = await db.query("SELECT COUNT(*) AS active_count FROM staff_users WHERE role = 'super_admin' AND active = 1");
        if (Number(count.active_count) <= 1) {
          return res.status(409).json({ success: false, error: "The last active platform administrator cannot be deleted." });
        }
      }
      await db.query("DELETE FROM staff_users WHERE staff_id = ?", [id]);
      logAudit("STAFF_DELETED", "staff", id, `Deleted ${rows[0].role} account ${rows[0].email}`, req.admin.name);
      res.json({ success: true });
    } catch {
      res.status(500).json({ success: false, error: "Failed to delete staff account." });
    }
  });

  // =========================================================================
  // 3. MULTI-TIER TICKETS
  // =========================================================================
  router.get("/events/:id/tiers", async (req, res) => {
    const eventId = Number(req.params.id);
    if (!Number.isInteger(eventId) || eventId < 1) return res.status(400).json({ error: "Invalid event ID." });
    try {
      const [rows] = await db.query(
        `SELECT t.*,
                COALESCE(SUM(CASE WHEN r.reg_id IS NOT NULL AND (r.status IS NULL OR r.status = 'confirmed') THEN 1 ELSE 0 END), 0) AS sold_count
         FROM ticket_tiers t
         LEFT JOIN registrations r ON r.tier_id = t.tier_id
         WHERE t.event_id = ?
         GROUP BY t.tier_id
         ORDER BY t.sort_order ASC, t.price ASC`,
        [eventId]
      );
      res.json({ tiers: rows });
    } catch {
      res.status(500).json({ error: "Failed to load ticket tiers." });
    }
  });

  router.post("/events/:id/tiers", eventAdmin((req) => req.params.id), async (req, res) => {
    const eventId = Number(req.params.id);
    const name = String(req.body?.name || "").trim().slice(0, 80);
    const price = Math.max(0, Math.round(Number(req.body?.price || 0) * 100) / 100);
    const max_slots = req.body?.max_slots ? Number(req.body.max_slots) : null;
    if (!Number.isInteger(eventId) || eventId < 1 || name.length < 2) {
      return res.status(400).json({ success: false, error: "Event and tier name are required." });
    }
    try {
      const [result] = await db.query(
        "INSERT INTO ticket_tiers (event_id, name, price, max_slots) VALUES (?, ?, ?, ?)",
        [eventId, name, price, max_slots]
      );
      logAudit("TIER_CREATED", "ticket_tier", result.insertId, `Added tier "${name}" (INR ${price}) to event #${eventId}`, req.admin.name);
      res.json({ success: true, tier_id: result.insertId });
    } catch {
      res.status(500).json({ success: false, error: "Failed to create ticket tier." });
    }
  });

  router.delete("/tiers/:tierId", eventAdmin(eventFromChild("ticket_tiers", "tier_id", "tierId")), async (req, res) => {
    const id = Number(req.params.tierId);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ success: false, error: "Invalid tier ID." });
    try {
      await db.query("DELETE FROM ticket_tiers WHERE tier_id = ?", [id]);
      res.json({ success: true });
    } catch {
      res.status(500).json({ success: false, error: "Failed to remove ticket tier." });
    }
  });

  // =========================================================================
  // 4. CUSTOM REGISTRATION FORM BUILDER
  // =========================================================================
  router.get("/events/:id/questions", async (req, res) => {
    const eventId = Number(req.params.id);
    if (!Number.isInteger(eventId) || eventId < 1) return res.status(400).json({ error: "Invalid event ID." });
    try {
      const [rows] = await db.query(
        "SELECT * FROM event_questions WHERE event_id = ? ORDER BY sort_order ASC, question_id ASC",
        [eventId]
      );
      res.json({
        questions: rows.map((q) => ({
          ...q,
          options: q.options_json ? JSON.parse(q.options_json) : []
        }))
      });
    } catch {
      res.status(500).json({ error: "Failed to load registration questions." });
    }
  });

  router.post("/events/:id/questions", eventAdmin((req) => req.params.id), async (req, res) => {
    const eventId = Number(req.params.id);
    const label = String(req.body?.label || "").trim().slice(0, 160);
    const field_type = ["text", "select", "url", "checkbox"].includes(req.body?.field_type) ? req.body.field_type : "text";
    const required = req.body?.required ? 1 : 0;
    const rawOpts = Array.isArray(req.body?.options)
      ? req.body.options
      : String(req.body?.options || "")
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);

    if (!Number.isInteger(eventId) || eventId < 1 || label.length < 2) {
      return res.status(400).json({ success: false, error: "Question label is required." });
    }
    try {
      const [result] = await db.query(
        "INSERT INTO event_questions (event_id, label, field_type, options_json, required) VALUES (?, ?, ?, ?, ?)",
        [eventId, label, field_type, rawOpts.length ? JSON.stringify(rawOpts) : null, required]
      );
      res.json({ success: true, question_id: result.insertId });
    } catch {
      res.status(500).json({ success: false, error: "Failed to add custom question." });
    }
  });

  router.delete("/questions/:questionId", eventAdmin(eventFromChild("event_questions", "question_id", "questionId")), async (req, res) => {
    const id = Number(req.params.questionId);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ success: false, error: "Invalid question ID." });
    try {
      await db.query("DELETE FROM event_questions WHERE question_id = ?", [id]);
      res.json({ success: true });
    } catch {
      res.status(500).json({ success: false, error: "Failed to delete question." });
    }
  });

  // =========================================================================
  // 5. HACKATHON TEAMS
  // =========================================================================
  router.get("/events/:id/teams", eventStaff((req) => req.params.id), async (req, res) => {
    const eventId = Number(req.params.id);
    if (!Number.isInteger(eventId) || eventId < 1) return res.status(400).json({ error: "Invalid event ID." });
    try {
      const [teams] = await db.query(
        `SELECT t.*, COUNT(r.reg_id) AS member_count,
                GROUP_CONCAT(u.name ORDER BY r.reg_id SEPARATOR ', ') AS members
         FROM teams t
         LEFT JOIN registrations r ON r.team_id = t.team_id
         LEFT JOIN users u ON u.user_id = r.user_id
         WHERE t.event_id = ?
         GROUP BY t.team_id
         ORDER BY t.created_at DESC`,
        [eventId]
      );
      res.json({ teams });
    } catch {
      res.status(500).json({ error: "Failed to load teams." });
    }
  });

  router.get("/teams/lookup", lookupLimiter, async (req, res) => {
    const code = String(req.query.code || "").trim().toUpperCase();
    const eventId = Number(req.query.event_id);
    if (!code) return res.status(400).json({ error: "Invite code required." });
    try {
      const [rows] = await db.query(
        `SELECT t.*, COUNT(r.reg_id) AS member_count
         FROM teams t
         LEFT JOIN registrations r ON r.team_id = t.team_id
         WHERE UPPER(t.invite_code) = ? ${Number.isInteger(eventId) && eventId > 0 ? "AND t.event_id = ?" : ""}
         GROUP BY t.team_id`,
        Number.isInteger(eventId) && eventId > 0 ? [code, eventId] : [code]
      );
      if (rows.length === 0) return res.status(404).json({ error: "Team invite code not found for this event." });
      res.json({ team: rows[0] });
    } catch {
      res.status(500).json({ error: "Team lookup failed." });
    }
  });

  // =========================================================================
  // 6. LIVE AUDIENCE POLLS & UPVOTED Q&A (SLIDO-STYLE)
  // =========================================================================
  router.get("/events/:id/engage", async (req, res) => {
    const eventId = Number(req.params.id);
    if (!Number.isInteger(eventId) || eventId < 1) return res.status(400).json({ error: "Invalid event ID." });
    try {
      const [[polls], [qa]] = await Promise.all([
        db.query("SELECT * FROM polls WHERE event_id = ? ORDER BY active DESC, created_at DESC", [eventId]),
        db.query("SELECT * FROM qa_questions WHERE event_id = ? ORDER BY answered ASC, upvotes DESC, created_at DESC", [eventId])
      ]);
      res.json({
        polls: polls.map((p) => ({
          ...p,
          options: JSON.parse(p.options_json || "[]"),
          votes: JSON.parse(p.votes_json || "[]")
        })),
        qa
      });
    } catch {
      res.status(500).json({ error: "Failed to load live engagement." });
    }
  });

  router.post("/events/:id/polls", eventAdmin((req) => req.params.id), async (req, res) => {
    const eventId = Number(req.params.id);
    const question = String(req.body?.question || "").trim().slice(0, 240);
    const options = (Array.isArray(req.body?.options) ? req.body.options : String(req.body?.options || "").split(","))
      .map((s) => String(s).trim())
      .filter(Boolean)
      .slice(0, 6);

    if (!Number.isInteger(eventId) || eventId < 1 || question.length < 3 || options.length < 2) {
      return res.status(400).json({ success: false, error: "Provide a poll question and at least 2 options." });
    }
    try {
      const votes = options.map(() => 0);
      const [result] = await db.query(
        "INSERT INTO polls (event_id, question, options_json, votes_json) VALUES (?, ?, ?, ?)",
        [eventId, question, JSON.stringify(options), JSON.stringify(votes)]
      );
      logAudit("POLL_CREATED", "poll", result.insertId, `Created live poll "${question}"`, req.admin.name);
      res.json({ success: true, poll_id: result.insertId });
    } catch {
      res.status(500).json({ success: false, error: "Failed to create poll." });
    }
  });

  router.post("/polls/:pollId/vote", lookupLimiter, async (req, res) => {
    const pollId = Number(req.params.pollId);
    const optionIndex = Number(req.body?.option_index);
    if (!Number.isInteger(pollId) || pollId < 1 || !Number.isInteger(optionIndex) || optionIndex < 0) {
      return res.status(400).json({ success: false, error: "Invalid vote." });
    }

    const conn = await db.getConnection();
    try {
      await conn.beginTransaction();
      const [rows] = await conn.query("SELECT * FROM polls WHERE poll_id = ? FOR UPDATE", [pollId]);
      if (rows.length === 0 || !rows[0].active) {
        await conn.rollback();
        return res.status(404).json({ success: false, error: "Poll is closed or not found." });
      }
      const votes = JSON.parse(rows[0].votes_json || "[]");
      if (optionIndex >= votes.length) {
        await conn.rollback();
        return res.status(400).json({ success: false, error: "Invalid option." });
      }
      votes[optionIndex] = Number(votes[optionIndex] || 0) + 1;
      await conn.query("UPDATE polls SET votes_json = ? WHERE poll_id = ?", [JSON.stringify(votes), pollId]);
      await conn.commit();
      res.json({ success: true, votes });
    } catch {
      await conn.rollback();
      res.status(500).json({ success: false, error: "Could not record vote." });
    } finally {
      conn.release();
    }
  });

  router.patch("/polls/:pollId/toggle", eventAdmin(eventFromChild("polls", "poll_id", "pollId")), async (req, res) => {
    const id = Number(req.params.pollId);
    try {
      const [rows] = await db.query("SELECT active FROM polls WHERE poll_id = ?", [id]);
      if (rows.length === 0) return res.status(404).json({ success: false, error: "Poll not found." });
      await db.query("UPDATE polls SET active = ? WHERE poll_id = ?", [rows[0].active ? 0 : 1, id]);
      res.json({ success: true });
    } catch {
      res.status(500).json({ success: false, error: "Failed to toggle poll." });
    }
  });

  router.delete("/polls/:pollId", eventAdmin(eventFromChild("polls", "poll_id", "pollId")), async (req, res) => {
    try {
      await db.query("DELETE FROM polls WHERE poll_id = ?", [Number(req.params.pollId)]);
      res.json({ success: true });
    } catch {
      res.status(500).json({ success: false, error: "Failed to delete poll." });
    }
  });

  router.post("/events/:id/qa", lookupLimiter, async (req, res) => {
    const eventId = Number(req.params.id);
    const author_name = String(req.body?.author_name || "Attendee").trim().slice(0, 100) || "Attendee";
    const question = String(req.body?.question || "").trim().slice(0, 400);
    if (!Number.isInteger(eventId) || eventId < 1 || question.length < 4) {
      return res.status(400).json({ success: false, error: "Please enter a question (at least 4 characters)." });
    }
    try {
      const [result] = await db.query(
        "INSERT INTO qa_questions (event_id, author_name, question) VALUES (?, ?, ?)",
        [eventId, author_name, question]
      );
      res.json({ success: true, qa_id: result.insertId });
    } catch {
      res.status(500).json({ success: false, error: "Failed to submit question." });
    }
  });

  router.post("/qa/:qaId/upvote", lookupLimiter, async (req, res) => {
    const id = Number(req.params.qaId);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ success: false, error: "Invalid question." });
    try {
      await db.query("UPDATE qa_questions SET upvotes = upvotes + 1 WHERE qa_id = ?", [id]);
      res.json({ success: true });
    } catch {
      res.status(500).json({ success: false, error: "Could not upvote." });
    }
  });

  router.patch("/qa/:qaId/answer", eventAdmin(eventFromChild("qa_questions", "qa_id", "qaId")), async (req, res) => {
    const id = Number(req.params.qaId);
    try {
      const [rows] = await db.query("SELECT answered FROM qa_questions WHERE qa_id = ?", [id]);
      if (rows.length === 0) return res.status(404).json({ success: false, error: "Question not found." });
      await db.query("UPDATE qa_questions SET answered = ? WHERE qa_id = ?", [rows[0].answered ? 0 : 1, id]);
      res.json({ success: true });
    } catch {
      res.status(500).json({ success: false, error: "Failed to update question." });
    }
  });

  router.delete("/qa/:qaId", eventAdmin(eventFromChild("qa_questions", "qa_id", "qaId")), async (req, res) => {
    try {
      await db.query("DELETE FROM qa_questions WHERE qa_id = ?", [Number(req.params.qaId)]);
      res.json({ success: true });
    } catch {
      res.status(500).json({ success: false, error: "Failed to delete question." });
    }
  });

  // =========================================================================
  // 7. WEBHOOKS (DISCORD / SLACK / GENERIC)
  // =========================================================================
  router.get("/webhooks", requireRole(["super_admin"]), async (req, res) => {
    try {
      const [rows] = await db.query("SELECT webhook_id, name, channel_type, events_csv, active, created_at, url FROM webhooks ORDER BY created_at DESC");
      res.json(rows.map((row) => {
        let url_hint = "URL configured";
        try { url_hint = new URL(row.url).host; } catch { /* Keep a non-secret fallback label. */ }
        return { ...row, url: undefined, url_hint };
      }));
    } catch {
      res.status(500).json({ error: "Failed to load webhooks." });
    }
  });

  router.post("/webhooks", requireRole(["super_admin"]), async (req, res) => {
    const name = String(req.body?.name || "").trim().slice(0, 100);
    const url = String(req.body?.url || "").trim().slice(0, 500);
    const channel_type = ["discord", "slack", "generic"].includes(req.body?.channel_type) ? req.body.channel_type : "discord";
    const events_csv = String(req.body?.events_csv || "registration.created,event.capacity_80,event.capacity_100,payment.recorded").slice(0, 240);

    if (name.length < 2 || !isSafeWebhookUrl(url)) {
      return res.status(400).json({ success: false, error: "A valid name and public HTTPS webhook URL are required." });
    }
    try {
      const [result] = await db.query(
        "INSERT INTO webhooks (name, url, channel_type, events_csv) VALUES (?, ?, ?, ?)",
        [name, url, channel_type, events_csv]
      );
      logAudit("WEBHOOK_CREATED", "webhook", result.insertId, `Added ${channel_type} webhook "${name}"`, req.admin.name);
      res.json({ success: true, webhook_id: result.insertId });
    } catch {
      res.status(500).json({ success: false, error: "Failed to save webhook." });
    }
  });

  router.post("/webhooks/:id/test", requireRole(["super_admin"]), async (req, res) => {
    const id = Number(req.params.id);
    try {
      const [rows] = await db.query("SELECT * FROM webhooks WHERE webhook_id = ?", [id]);
      if (rows.length === 0) return res.status(404).json({ success: false, error: "Webhook not found." });
      const result = await sendSingleWebhook(
        rows[0],
        "webhook.test",
        "EventNexus Webhook Connected",
        "Your Discord/Slack integration is active and receiving live event notifications.",
        { Workspace: "Ascent Circle", Status: "Operational" }
      );
      res.json({ success: result.ok, status: result.status, error: result.ok ? undefined : `Remote responded with HTTP ${result.status}` });
    } catch (err) {
      res.status(502).json({ success: false, error: err.message });
    }
  });

  router.delete("/webhooks/:id", requireRole(["super_admin"]), async (req, res) => {
    try {
      await db.query("DELETE FROM webhooks WHERE webhook_id = ?", [Number(req.params.id)]);
      res.json({ success: true });
    } catch {
      res.status(500).json({ success: false, error: "Failed to delete webhook." });
    }
  });

  // =========================================================================
  // 8. ONLINE PAYMENTS (RAZORPAY / STRIPE) & TAX INVOICE PDF
  // =========================================================================
  router.get("/payments/config", (req, res) => {
    res.json(payments.getGatewayConfig());
  });

  router.post("/payments/create-order", lookupLimiter, async (req, res) => {
    const passCode = String(req.body?.pass_code || "").trim().toUpperCase();
    if (!passCode) return res.status(400).json({ success: false, error: "Pass code required." });

    try {
      const [rows] = await db.query(
        `SELECT r.*, u.name, u.email, e.event_name
         FROM registrations r JOIN users u ON r.user_id = u.user_id JOIN events e ON r.event_id = e.event_id
         WHERE UPPER(r.pass_code) = ?`,
        [passCode]
      );
      if (rows.length === 0) return res.status(404).json({ success: false, error: "Registration not found." });
      const rec = rows[0];
      const amount = Number(rec.fee_amount || 0);
      if (amount <= 0 || rec.payment_status === "paid") {
        return res.status(400).json({ success: false, error: "No balance due for this registration." });
      }

      const cfg = payments.getGatewayConfig();
      if (!cfg.configured || cfg.provider === "sandbox") {
        return res.status(503).json({
          success: false,
          error: "Online payment is not available yet. Your registration is saved and payment is still due. Contact the organiser for payment options."
        });
      }
      if (cfg.provider === "razorpay") {
        const order = await payments.createRazorpayOrder({
          amountInr: amount,
          receipt: rec.pass_code,
          notes: { event_name: rec.event_name, attendee: rec.name }
        });
        const [saved] = await db.query(
          "UPDATE registrations SET gateway_provider = 'razorpay', gateway_order_id = ? WHERE reg_id = ? AND payment_status <> 'paid'",
          [order.id, rec.reg_id]
        );
        if (saved.affectedRows !== 1) return res.status(409).json({ success: false, error: "This registration has already been paid." });
        return res.json({ success: true, provider: "razorpay", key_id: cfg.publicKey, order });
      }

      if (cfg.provider === "stripe") {
        const origin = getPublicBaseUrl(req);
        const session = await payments.createStripeCheckoutSession({
          amountInr: amount,
          eventName: rec.event_name,
          passCode: rec.pass_code,
          customerEmail: rec.email,
          successUrl: `${origin}/booking.html?event_id=${rec.event_id}&session_id={CHECKOUT_SESSION_ID}`,
          cancelUrl: `${origin}/booking.html?event_id=${rec.event_id}&payment_cancelled=1`
        });
        const [saved] = await db.query(
          "UPDATE registrations SET gateway_provider = 'stripe', gateway_order_id = ? WHERE reg_id = ? AND payment_status <> 'paid'",
          [session.id, rec.reg_id]
        );
        if (saved.affectedRows !== 1) return res.status(409).json({ success: false, error: "This registration has already been paid." });
        return res.json({ success: true, provider: "stripe", checkout_url: session.url, session_id: session.id });
      }

      return res.status(503).json({ success: false, error: "Online payment is not available yet. Your registration is saved and payment is still due." });
    } catch (err) {
      console.error("Create payment order error:", err);
      res.status(500).json({ success: false, error: err.message || "Could not initialize payment." });
    }
  });

  router.post("/payments/verify", lookupLimiter, async (req, res) => {
    const passCode = String(req.body?.pass_code || "").trim().toUpperCase();
    const provider = String(req.body?.provider || "");
    const orderId = String(req.body?.order_id || "");
    const sessionId = String(req.body?.session_id || "");
    const paymentId = String(req.body?.payment_id || "");
    const signature = String(req.body?.signature || "");

    if (!passCode || !["razorpay", "stripe"].includes(provider)) {
      return res.status(400).json({ success: false, error: "We couldn't confirm this payment. Please start checkout again or contact the organiser." });
    }

    try {
      const [rows] = await db.query(
        `SELECT r.*, u.name, u.email, e.event_name
         FROM registrations r JOIN users u ON r.user_id = u.user_id JOIN events e ON r.event_id = e.event_id
         WHERE UPPER(r.pass_code) = ?`,
        [passCode]
      );
      if (rows.length === 0) return res.status(404).json({ success: false, error: "Pass not found." });
      const rec = rows[0];
      const expectedOrderId = provider === "stripe" ? sessionId : orderId;
      if (rec.gateway_provider !== provider || !expectedOrderId || rec.gateway_order_id !== expectedOrderId) {
        return res.status(409).json({ success: false, error: "Payment order does not match this registration." });
      }

      const amountMinor = Math.round(Number(rec.fee_amount) * 100);
      if (!Number.isSafeInteger(amountMinor) || amountMinor < 1) {
        return res.status(400).json({ success: false, error: "This registration has no payable balance." });
      }

      let refId;
      if (provider === "razorpay") {
        if (!payments.verifyRazorpaySignature({ orderId, paymentId, signature })) {
          return res.status(400).json({ success: false, error: "Invalid Razorpay payment signature." });
        }
        const payment = await payments.getRazorpayPayment(paymentId);
        if (payment.order_id !== orderId || Number(payment.amount) !== amountMinor || String(payment.currency).toUpperCase() !== "INR" || payment.status !== "captured") {
          return res.status(400).json({ success: false, error: "Razorpay payment is not captured for the expected amount and order." });
        }
        refId = paymentId;
      } else if (provider === "stripe") {
        const session = await payments.getStripeCheckoutSession(sessionId);
        if (
          session.id !== sessionId || session.status !== "complete" || session.payment_status !== "paid" ||
          Number(session.amount_total) !== amountMinor || String(session.currency).toLowerCase() !== "inr" ||
          String(session.metadata?.pass_code || "").toUpperCase() !== rec.pass_code
        ) {
          return res.status(400).json({ success: false, error: "Stripe checkout is not paid for the expected registration and amount." });
        }
        refId = String(session.payment_intent || session.id);
      }

      const conn = await db.getConnection();
      try {
        await conn.beginTransaction();
        const [lockedRows] = await conn.query(
          "SELECT payment_status, gateway_provider, gateway_order_id, gateway_payment_id, pass_code FROM registrations WHERE reg_id = ? FOR UPDATE",
          [rec.reg_id]
        );
        const locked = lockedRows[0];
        if (!locked || locked.gateway_provider !== provider || locked.gateway_order_id !== expectedOrderId) {
          await conn.rollback();
          return res.status(409).json({ success: false, error: "Payment order changed. Start checkout again." });
        }
        if (locked.payment_status === "paid") {
          await conn.rollback();
          if (locked.gateway_payment_id === refId) return res.json({ success: true, payment_reference: refId, already_paid: true });
          return res.status(409).json({ success: false, error: "This registration has already been paid." });
        }
        const [duplicateRows] = await conn.query(
          "SELECT reg_id FROM registrations WHERE gateway_payment_id = ? AND reg_id <> ? LIMIT 1",
          [refId, rec.reg_id]
        );
        if (duplicateRows.length > 0) {
          await conn.rollback();
          return res.status(409).json({ success: false, error: "This payment was already applied to another registration." });
        }
        await conn.query(
          `UPDATE registrations
           SET payment_status = 'paid', payment_method = 'other', payment_reference = ?,
               gateway_payment_id = ?, paid_at = NOW()
           WHERE reg_id = ? AND payment_status <> 'paid'`,
          [refId, refId, rec.reg_id]
        );
        await conn.commit();
      } catch (err) {
        await conn.rollback().catch(() => {});
        if (err.code === "ER_DUP_ENTRY") return res.status(409).json({ success: false, error: "This payment was already applied." });
        throw err;
      } finally {
        conn.release();
      }

      logAudit("ONLINE_PAYMENT_VERIFIED", "registration", rec.reg_id, `Verified ${provider} payment ${refId} (INR ${rec.fee_amount})`, rec.email);
      dispatchEventWebhooks(db, "payment.recorded", "Online Payment Received", `${rec.name} paid INR ${Number(rec.fee_amount).toFixed(2)} for ${rec.event_name}`, {
        Provider: provider.toUpperCase(),
        Reference: refId
      });

      mailer
        .sendPaymentConfirmation({
          attendee: { name: rec.name, email: rec.email },
          event: { event_name: rec.event_name },
          registration: { fee_amount: rec.fee_amount, payment_method: provider }
        })
        .catch(() => {});

      res.json({ success: true, payment_reference: refId });
    } catch (err) {
      console.error("Verify payment error:", err);
      res.status(500).json({ success: false, error: "Payment verification failed." });
    }
  });

  router.get("/invoice", lookupLimiter, async (req, res) => {
    const passCode = String(req.query.pass_code || req.query.code || "").trim().toUpperCase();
    if (!passCode) return res.status(400).json({ error: "Pass code required." });
    try {
      const [rows] = await db.query(
        `SELECT r.*, u.name, u.email, u.uid, u.college, e.event_name, e.event_date, e.location
         FROM registrations r JOIN users u ON r.user_id = u.user_id JOIN events e ON r.event_id = e.event_id
         WHERE UPPER(r.pass_code) = ?`,
        [passCode]
      );
      if (rows.length === 0) return res.status(404).json({ error: "Registration not found." });
      const rec = rows[0];
      streamInvoicePdf(res, {
        attendee: { name: rec.name, email: rec.email, uid: rec.uid, college: rec.college },
        event: { event_name: rec.event_name, event_date: rec.event_date, location: rec.location },
        registration: rec
      });
    } catch (err) {
      console.error("Invoice PDF error:", err);
      res.status(500).json({ error: "Failed to generate invoice PDF." });
    }
  });

  // =========================================================================
  // 9. PRINTABLE LANYARD NAME BADGES PDF (6-UP A4 WITH QR)
  // =========================================================================
  router.get("/events/:id/badges-pdf", eventAdmin((req) => req.params.id), async (req, res) => {
    const eventId = Number(req.params.id);
    if (!Number.isInteger(eventId) || eventId < 1) return res.status(400).json({ error: "Invalid event ID." });
    try {
      const [evRows] = await db.query("SELECT * FROM events WHERE event_id = ?", [eventId]);
      if (evRows.length === 0) return res.status(404).json({ error: "Event not found." });
      const [regs] = await db.query(
        `SELECT r.reg_id, r.pass_code, COALESCE(r.status, 'confirmed') AS status,
                u.name, u.college, u.user_type
         FROM registrations r JOIN users u ON r.user_id = u.user_id
         WHERE r.event_id = ?
         ORDER BY u.name ASC`,
        [eventId]
      );
      streamBadgesPdf(res, { event: evRows[0], registrations: regs });
    } catch (err) {
      console.error("Badges PDF error:", err);
      res.status(500).json({ error: "Failed to generate badges PDF." });
    }
  });

  // =========================================================================
  // EVENT CERTIFICATE DESIGN AND RELEASE
  // =========================================================================
  router.get("/events/:id/certificate-settings", eventAdmin((req) => req.params.id), async (req, res) => {
    const eventId = Number(req.params.id);
    if (!Number.isInteger(eventId) || eventId < 1) return res.status(400).json({ error: "Invalid event ID." });
    try {
      const [rows] = await db.query(
        "SELECT certificate_released, certificate_config_json FROM events WHERE event_id = ? LIMIT 1",
        [eventId]
      );
      if (rows.length === 0) return res.status(404).json({ error: "Event not found." });
      let saved = {};
      try { saved = JSON.parse(rows[0].certificate_config_json || "{}"); } catch {}
      res.json({
        released: Number(rows[0].certificate_released) === 1,
        settings: sanitizeCertificateConfig(saved)
      });
    } catch (err) {
      console.error("Certificate settings load error:", err);
      res.status(500).json({ error: "Could not load certificate settings." });
    }
  });

  router.put("/events/:id/certificate-settings", eventAdmin((req) => req.params.id), async (req, res) => {
    const eventId = Number(req.params.id);
    if (!Number.isInteger(eventId) || eventId < 1) return res.status(400).json({ success: false, error: "Invalid event ID." });
    const settings = sanitizeCertificateConfig(req.body || {});
    try {
      const [result] = await db.query(
        "UPDATE events SET certificate_config_json = ? WHERE event_id = ?",
        [JSON.stringify(settings), eventId]
      );
      if (result.affectedRows === 0) {
        const [exists] = await db.query("SELECT event_id FROM events WHERE event_id = ? LIMIT 1", [eventId]);
        if (exists.length === 0) return res.status(404).json({ success: false, error: "Event not found." });
      }
      logAudit("CERTIFICATE_DESIGN_SAVED", "event", eventId, "Updated the event certificate design", req.admin.name);
      res.json({ success: true, settings });
    } catch (err) {
      console.error("Certificate settings save error:", err);
      res.status(500).json({ success: false, error: "Could not save the certificate design." });
    }
  });

  router.post("/events/:id/certificates/release", eventAdmin((req) => req.params.id), async (req, res) => {
    const eventId = Number(req.params.id);
    if (!Number.isInteger(eventId) || eventId < 1) return res.status(400).json({ success: false, error: "Invalid event ID." });
    const settings = sanitizeCertificateConfig(req.body || {});
    try {
      const [result] = await db.query(
        "UPDATE events SET certificate_config_json = ?, certificate_released = 1, certificate_released_at = NOW() WHERE event_id = ?",
        [JSON.stringify(settings), eventId]
      );
      if (result.affectedRows === 0) {
        const [exists] = await db.query("SELECT event_id FROM events WHERE event_id = ? LIMIT 1", [eventId]);
        if (exists.length === 0) return res.status(404).json({ success: false, error: "Event not found." });
      }
      logAudit("CERTIFICATES_RELEASED", "event", eventId, "Released certificates to confirmed participants", req.admin.name);
      res.json({ success: true, released: true, settings });
    } catch (err) {
      console.error("Certificate release error:", err);
      res.status(500).json({ success: false, error: "Could not release certificates." });
    }
  });

  router.post("/events/:id/certificate-preview-pdf", eventAdmin((req) => req.params.id), async (req, res) => {
    const eventId = Number(req.params.id);
    if (!Number.isInteger(eventId) || eventId < 1) return res.status(400).json({ error: "Invalid event ID." });
    try {
      const [rows] = await db.query(
        "SELECT event_id, event_name, event_date, location, category, certificate_config_json FROM events WHERE event_id = ? LIMIT 1",
        [eventId]
      );
      if (rows.length === 0) return res.status(404).json({ error: "Event not found." });
      const ev = rows[0];
      const draftSettings = sanitizeCertificateConfig(req.body || {});
      streamCertificatePdf(res, {
        attendee: {
          name: "Aarav Sharma",
          college: "Ascent Circle Community",
          uid: "SAMPLE-2026"
        },
        event: {
          ...ev,
          certificate_config_json: JSON.stringify(draftSettings)
        },
        registration: {
          reg_id: 1,
          pass_code: "EVR-SAMPLE2026PREVIEW",
          checked_in: 1
        }
      });
    } catch (err) {
      console.error("Certificate preview PDF error:", err);
      res.status(500).json({ error: "Could not generate sample certificate PDF." });
    }
  });

  router.post("/events/:id/certificates/hide", eventAdmin((req) => req.params.id), async (req, res) => {
    const eventId = Number(req.params.id);
    if (!Number.isInteger(eventId) || eventId < 1) return res.status(400).json({ success: false, error: "Invalid event ID." });
    try {
      const [result] = await db.query(
        "UPDATE events SET certificate_released = 0, certificate_released_at = NULL WHERE event_id = ?",
        [eventId]
      );
      if (result.affectedRows === 0) {
        const [exists] = await db.query("SELECT event_id FROM events WHERE event_id = ? LIMIT 1", [eventId]);
        if (exists.length === 0) return res.status(404).json({ success: false, error: "Event not found." });
      }
      logAudit("CERTIFICATES_HIDDEN", "event", eventId, "Made event certificates unavailable to participants", req.admin.name);
      res.json({ success: true, released: false });
    } catch (err) {
      console.error("Certificate hide error:", err);
      res.status(500).json({ success: false, error: "Could not hide certificates." });
    }
  });

  router.get("/events/:id/participant-id-cards-pdf", eventAdmin((req) => req.params.id), async (req, res) => {
    const eventId = Number(req.params.id);
    if (!Number.isInteger(eventId) || eventId < 1) return res.status(400).json({ error: "Invalid event ID." });
    try {
      const [events] = await db.query("SELECT event_id, event_name FROM events WHERE event_id = ? LIMIT 1", [eventId]);
      if (events.length === 0) return res.status(404).json({ error: "Event not found." });
      const [registrations] = await db.query(
        `SELECT r.reg_id, r.pass_code, COALESCE(r.status, 'confirmed') AS status,
                u.name, u.uid, u.college, u.user_type
         FROM registrations r JOIN users u ON r.user_id = u.user_id
         WHERE r.event_id = ?
         ORDER BY u.name ASC`,
        [eventId]
      );
      streamParticipantIdCardsPdf(res, { event: events[0], registrations });
    } catch (err) {
      console.error("Participant ID card PDF error:", err);
      res.status(500).json({ error: "Could not create participant ID cards." });
    }
  });

  // =========================================================================
  // 10. OFFLINE PWA CHECK-IN BATCH SYNC (VOLUNTEER + ORGANIZER)
  // =========================================================================
  router.post("/registrations/offline-sync", eventStaff(async (req) => {
    const codes = [...new Set((Array.isArray(req.body?.items) ? req.body.items : [])
      .map((item) => String(item?.pass_code || "").trim().toUpperCase())
      .filter(Boolean))];
    if (codes.length === 0) return [];
    const [rows] = await db.query(
      `SELECT DISTINCT event_id FROM registrations WHERE UPPER(pass_code) IN (${codes.map(() => "?").join(", ")})`,
      codes
    );
    return rows.map((row) => row.event_id);
  }), async (req, res) => {
    const items = Array.isArray(req.body?.items) ? req.body.items.slice(0, 200) : [];
    if (items.length === 0) return res.json({ success: true, synced: 0, failed: 0 });

    let synced = 0;
    let failed = 0;
    for (const item of items) {
      const code = String(item.pass_code || "").trim().toUpperCase();
      if (!code) { failed++; continue; }
      try {
        const [result] = await db.query(
          `UPDATE registrations
           SET checked_in = 1, checked_in_at = COALESCE(checked_in_at, NOW())
           WHERE UPPER(pass_code) = ? AND (status IS NULL OR status = 'confirmed')`,
          [code]
        );
        if (result.affectedRows > 0) synced++;
        else failed++;
      } catch {
        failed++;
      }
    }
    logAudit("OFFLINE_SYNC", "check_in", null, `Synced ${synced} offline gate scans (${failed} unmatched)`, req.admin.name);
    res.json({ success: true, synced, failed });
  });

  // =========================================================================
  // 11. AUTOMATED REMINDER DRIP CONTROLS
  // =========================================================================
  router.get("/reminders/stats", requireRole(["super_admin"]), async (req, res) => {
    try {
      const [rows] = await db.query(
        "SELECT reminder_type, COUNT(*) AS count FROM reminder_logs GROUP BY reminder_type"
      );
      res.json({ mailer_configured: mailer.isConfigured(), breakdown: rows });
    } catch {
      res.status(500).json({ error: "Failed to fetch reminder stats." });
    }
  });

  router.post("/reminders/run", requireRole(["super_admin"]), async (req, res) => {
    const origin = getPublicBaseUrl(req);
    const stats = await runReminderCycle(db, mailer, origin);
    logAudit("REMINDERS_RUN", "scheduler", null, `Checked ${stats.checked} registrations (24h:${stats.sent_24h}, 1h:${stats.sent_1h}, post:${stats.sent_post})`, req.admin.name);
    res.json({ success: true, stats });
  });

  return router;
}

module.exports = { createEnterpriseRouter, hashStaffPassword, verifyStaffPassword };
