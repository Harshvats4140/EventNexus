const express = require("express");
const crypto = require("crypto");
const { streamBadgesPdf, streamInvoicePdf } = require("./pdfReport");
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

  // =========================================================================
  // 1. MULTI-CLUB / WORKSPACES
  // =========================================================================
  router.get("/clubs", async (req, res) => {
    try {
      const [rows] = await db.query(
        `SELECT c.*, COUNT(e.event_id) AS event_count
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
      const [rows] = await db.query("SELECT * FROM clubs WHERE LOWER(slug) = ?", [slug]);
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

  router.delete("/clubs/:id", requireRole(["super_admin"]), async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ success: false, error: "Invalid club ID." });
    try {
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
        `SELECT c.club_id, c.slug, c.name, c.tagline, c.accent_color, c.logo_url, c.created_at,
                COUNT(DISTINCT e.event_id) AS event_count,
                COUNT(DISTINCT s.staff_id) AS team_count
         FROM clubs c
         LEFT JOIN events e ON e.club_id = c.club_id
         LEFT JOIN staff_users s ON s.club_id = c.club_id AND s.active = 1
         WHERE c.club_id = ?
         GROUP BY c.club_id
         LIMIT 1`,
        [req.admin.club_id]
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
        "UPDATE clubs SET name = ?, tagline = ?, accent_color = ?, logo_url = ? WHERE club_id = ?",
        [name, tagline || null, accentColor, logoUrl || null, req.admin.club_id]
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

  // =========================================================================
  // 2. MULTI-USER RBAC STAFF MANAGEMENT (SUPER ADMIN ONLY)
  // =========================================================================
  router.get("/staff", requireRole(["super_admin"]), async (req, res) => {
    try {
      const [rows] = await db.query(
        `SELECT s.staff_id, s.name, s.email, s.role, s.club_id, s.active, s.created_at, c.name AS club_name
         FROM staff_users s
         LEFT JOIN clubs c ON s.club_id = c.club_id
         ORDER BY s.created_at DESC`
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
        "INSERT INTO staff_users (name, email, password_hash, role, club_id) VALUES (?, ?, ?, ?, ?)",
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
      const [rows] = await db.query("SELECT active, email FROM staff_users WHERE staff_id = ?", [id]);
      if (rows.length === 0) return res.status(404).json({ success: false, error: "Staff not found." });
      const next = rows[0].active ? 0 : 1;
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
      await db.query("DELETE FROM staff_users WHERE staff_id = ?", [id]);
      logAudit("STAFF_DELETED", "staff", id, `Deleted staff #${id}`, req.admin.name);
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
      if (cfg.provider === "sandbox" && process.env.NODE_ENV === "production") {
        return res.status(503).json({ success: false, error: "Online payments are not configured for this deployment." });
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

      // Sandbox / Offline mode when no live gateway keys are configured
      const orderId = `SBX_${crypto.randomBytes(6).toString("hex").toUpperCase()}`;
      const [saved] = await db.query(
        "UPDATE registrations SET gateway_provider = 'sandbox', gateway_order_id = ? WHERE reg_id = ? AND payment_status <> 'paid'",
        [orderId, rec.reg_id]
      );
      if (saved.affectedRows !== 1) return res.status(409).json({ success: false, error: "This registration has already been paid." });
      res.json({ success: true, provider: "sandbox", order_id: orderId, amount_inr: amount });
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

    if (!passCode || !["razorpay", "stripe", "sandbox"].includes(provider)) {
      return res.status(400).json({ success: false, error: "Pass code and a supported payment provider are required." });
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
      } else {
        if (process.env.NODE_ENV === "production") {
          return res.status(403).json({ success: false, error: "Sandbox payment verification is disabled in production." });
        }
        refId = orderId;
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
