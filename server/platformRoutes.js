const express = require("express");
const { hashStaffPassword } = require("./enterpriseRoutes");

function parseIdArray(raw, max = 500) {
  if (!Array.isArray(raw)) return [];
  const clean = [...new Set(raw.map((v) => Number(v)).filter((n) => Number.isInteger(n) && n > 0))];
  return clean.slice(0, max);
}

function createPlatformRouter({ db, requireRole, logAudit, apiCache, bumpSessionEpoch }) {
  const router = express.Router();
  const requireSuperAdmin = requireRole(["super_admin"]);

  // =========================================================================
  // PUBLIC SITE SETTINGS (Banner & Maintenance Status)
  // =========================================================================
  router.get("/platform/settings", async (req, res) => {
    try {
      const [rows] = await db.query(
        `SELECT setting_key, setting_value FROM platform_settings
         WHERE setting_key IN ('site_banner_enabled','site_banner_text','site_banner_tone','maintenance_mode','maintenance_message')`
      );
      const map = Object.fromEntries(rows.map((r) => [r.setting_key, r.setting_value]));
      res.json({
        site_banner_enabled: map.site_banner_enabled === "true",
        site_banner_text: map.site_banner_text || "",
        site_banner_tone: map.site_banner_tone || "info",
        maintenance_mode: map.maintenance_mode === "true",
        maintenance_message: map.maintenance_message || "EventNexus is undergoing scheduled maintenance. Please check back shortly."
      });
    } catch {
      res.json({
        site_banner_enabled: false,
        site_banner_text: "",
        site_banner_tone: "info",
        maintenance_mode: false,
        maintenance_message: ""
      });
    }
  });

  router.put("/platform/settings", requireSuperAdmin, async (req, res) => {
    const entries = [
      ["site_banner_enabled", req.body?.site_banner_enabled ? "true" : "false"],
      ["site_banner_text", String(req.body?.site_banner_text || "").trim().slice(0, 260)],
      ["site_banner_tone", ["info", "success", "warning"].includes(req.body?.site_banner_tone) ? req.body.site_banner_tone : "info"],
      ["maintenance_mode", req.body?.maintenance_mode ? "true" : "false"],
      ["maintenance_message", String(req.body?.maintenance_message || "EventNexus is undergoing scheduled maintenance.").trim().slice(0, 260)]
    ];
    try {
      for (const [k, v] of entries) {
        await db.query(
          "INSERT INTO platform_settings (setting_key, setting_value) VALUES (?, ?) ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)",
          [k, v]
        );
      }
      apiCache?.invalidatePrefix("");
      logAudit(
        "PLATFORM_SETTINGS_UPDATED",
        "platform",
        null,
        `Updated site controls (banner: ${entries[0][1]}, maintenance: ${entries[3][1]})`,
        req.admin.email || req.admin.name
      );
      res.json({ success: true });
    } catch (err) {
      console.error("[platform] Settings update failed:", err.message);
      res.status(500).json({ success: false, error: "Could not save platform settings." });
    }
  });

  // =========================================================================
  // BULK ATTENDEE POWERS
  // =========================================================================
  router.post("/platform/bulk/check-in", requireSuperAdmin, async (req, res) => {
    const ids = parseIdArray(req.body?.reg_ids);
    if (!ids.length) return res.status(400).json({ success: false, error: "Select at least one registration." });
    const ph = ids.map(() => "?").join(",");
    try {
      const [result] = await db.query(
        `UPDATE registrations SET checked_in = 1, checked_in_at = COALESCE(checked_in_at, NOW())
         WHERE reg_id IN (${ph}) AND (status IS NULL OR status = 'confirmed')`,
        ids
      );
      apiCache?.invalidatePrefix("public:");
      logAudit("BULK_CHECKIN", "registration", `${result.affectedRows}`, `Checked in ${result.affectedRows} attendee registration(s) in bulk`, req.admin.email || req.admin.name);
      res.json({ success: true, updated: result.affectedRows });
    } catch {
      res.status(500).json({ success: false, error: "Bulk check-in failed." });
    }
  });

  router.post("/platform/bulk/uncheck-in", requireSuperAdmin, async (req, res) => {
    const ids = parseIdArray(req.body?.reg_ids);
    if (!ids.length) return res.status(400).json({ success: false, error: "Select at least one registration." });
    const ph = ids.map(() => "?").join(",");
    try {
      const [result] = await db.query(
        `UPDATE registrations SET checked_in = 0, checked_in_at = NULL WHERE reg_id IN (${ph})`,
        ids
      );
      apiCache?.invalidatePrefix("public:");
      logAudit("BULK_UNCHECKIN", "registration", `${result.affectedRows}`, `Reverted check-in for ${result.affectedRows} attendee(s)`, req.admin.email || req.admin.name);
      res.json({ success: true, updated: result.affectedRows });
    } catch {
      res.status(500).json({ success: false, error: "Bulk revert check-in failed." });
    }
  });

  router.post("/platform/bulk/delete-registrations", requireSuperAdmin, async (req, res) => {
    const ids = parseIdArray(req.body?.reg_ids);
    if (!ids.length) return res.status(400).json({ success: false, error: "Select at least one registration." });
    const ph = ids.map(() => "?").join(",");
    try {
      const [result] = await db.query(`DELETE FROM registrations WHERE reg_id IN (${ph})`, ids);
      apiCache?.invalidatePrefix("public:");
      logAudit("BULK_REGISTRATIONS_DELETED", "registration", `${result.affectedRows}`, `Removed ${result.affectedRows} attendee registration(s) in bulk`, req.admin.email || req.admin.name);
      res.json({ success: true, deleted: result.affectedRows });
    } catch {
      res.status(500).json({ success: false, error: "Bulk removal failed." });
    }
  });

  // =========================================================================
  // BULK EVENT POWERS
  // =========================================================================
  router.post("/platform/bulk/delete-events", requireSuperAdmin, async (req, res) => {
    const ids = parseIdArray(req.body?.event_ids);
    if (!ids.length) return res.status(400).json({ success: false, error: "Select at least one event." });
    const ph = ids.map(() => "?").join(",");
    try {
      await db.query(`DELETE FROM registrations WHERE event_id IN (${ph})`, ids);
      const [result] = await db.query(`DELETE FROM events WHERE event_id IN (${ph})`, ids);
      apiCache?.invalidatePrefix("public:");
      logAudit("BULK_EVENTS_DELETED", "event", `${result.affectedRows}`, `Deleted ${result.affectedRows} event(s) and their registrations in bulk`, req.admin.email || req.admin.name);
      res.json({ success: true, deleted: result.affectedRows });
    } catch {
      res.status(500).json({ success: false, error: "Bulk event deletion failed." });
    }
  });

  router.post("/platform/bulk/reassign-events", requireSuperAdmin, async (req, res) => {
    const ids = parseIdArray(req.body?.event_ids);
    const clubId = Number(req.body?.club_id);
    if (!ids.length) return res.status(400).json({ success: false, error: "Select at least one event." });
    if (!Number.isInteger(clubId) || clubId < 1) return res.status(400).json({ success: false, error: "Choose a valid target workspace." });
    const ph = ids.map(() => "?").join(",");
    try {
      const [clubs] = await db.query("SELECT club_id, name FROM clubs WHERE club_id = ? LIMIT 1", [clubId]);
      if (!clubs.length) return res.status(404).json({ success: false, error: "Target workspace not found." });
      const [result] = await db.query(`UPDATE events SET club_id = ? WHERE event_id IN (${ph})`, [clubId, ...ids]);
      apiCache?.invalidatePrefix("public:");
      logAudit("BULK_EVENTS_REASSIGNED", "event", `${result.affectedRows}`, `Moved ${result.affectedRows} event(s) into workspace "${clubs[0].name}"`, req.admin.email || req.admin.name);
      res.json({ success: true, updated: result.affectedRows });
    } catch {
      res.status(500).json({ success: false, error: "Could not reassign events." });
    }
  });

  // =========================================================================
  // BULK & ADVANCED STAFF / ORGANIZER POWERS
  // =========================================================================
  router.post("/platform/bulk/staff-status", requireSuperAdmin, async (req, res) => {
    const selfId = Number(req.admin.staff_id || 0);
    const ids = parseIdArray(req.body?.staff_ids).filter((id) => id !== selfId);
    const active = req.body?.active ? 1 : 0;
    if (!ids.length) return res.status(400).json({ success: false, error: "Select at least one other account." });
    const ph = ids.map(() => "?").join(",");
    try {
      const [result] = await db.query(`UPDATE staff_users SET active = ? WHERE staff_id IN (${ph})`, [active, ...ids]);
      logAudit("BULK_STAFF_STATUS", "staff", `${result.affectedRows}`, `${active ? "Enabled" : "Disabled"} ${result.affectedRows} account(s) in bulk`, req.admin.email || req.admin.name);
      res.json({ success: true, updated: result.affectedRows });
    } catch {
      res.status(500).json({ success: false, error: "Bulk status update failed." });
    }
  });

  router.post("/platform/bulk/delete-staff", requireSuperAdmin, async (req, res) => {
    const selfId = Number(req.admin.staff_id || 0);
    const ids = parseIdArray(req.body?.staff_ids).filter((id) => id !== selfId);
    if (!ids.length) return res.status(400).json({ success: false, error: "Select at least one other account." });
    const ph = ids.map(() => "?").join(",");
    try {
      const [result] = await db.query(`DELETE FROM staff_users WHERE staff_id IN (${ph})`, ids);
      logAudit("BULK_STAFF_DELETED", "staff", `${result.affectedRows}`, `Permanently deleted ${result.affectedRows} staff/organizer account(s)`, req.admin.email || req.admin.name);
      res.json({ success: true, deleted: result.affectedRows });
    } catch {
      res.status(500).json({ success: false, error: "Bulk account deletion failed." });
    }
  });

  router.patch("/platform/staff/:id/verify", requireSuperAdmin, async (req, res) => {
    const id = Number(req.params.id);
    const verified = req.body?.verified ? 1 : 0;
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ success: false, error: "Invalid account ID." });
    try {
      const [rows] = await db.query("SELECT staff_id, name, email, role FROM staff_users WHERE staff_id = ? LIMIT 1", [id]);
      if (!rows.length) return res.status(404).json({ success: false, error: "Account not found." });
      if (verified) {
        await db.query("UPDATE staff_users SET verified = 1, verified_at = NOW(), active = 1 WHERE staff_id = ?", [id]);
        logAudit("ORGANIZER_VERIFIED", "staff", id, `Verified organizer ${rows[0].name} (${rows[0].email})`, req.admin.email || req.admin.name);
      } else {
        await db.query("UPDATE staff_users SET verified = 0, verified_at = NULL, auth_version = auth_version + 1 WHERE staff_id = ?", [id]);
        logAudit("ORGANIZER_UNVERIFIED", "staff", id, `Revoked verification for ${rows[0].name} (${rows[0].email})`, req.admin.email || req.admin.name);
      }
      res.json({ success: true, verified: Boolean(verified) });
    } catch {
      res.status(500).json({ success: false, error: "Could not update organizer verification." });
    }
  });

  router.post("/platform/bulk/staff-verify", requireSuperAdmin, async (req, res) => {
    const selfId = Number(req.admin.staff_id || 0);
    const ids = parseIdArray(req.body?.staff_ids).filter((id) => id !== selfId);
    const verified = req.body?.verified ? 1 : 0;
    if (!ids.length) return res.status(400).json({ success: false, error: "Select at least one account." });
    const ph = ids.map(() => "?").join(",");
    try {
      const [result] = verified
        ? await db.query(`UPDATE staff_users SET verified = 1, verified_at = NOW(), active = 1 WHERE staff_id IN (${ph})`, ids)
        : await db.query(`UPDATE staff_users SET verified = 0, verified_at = NULL, auth_version = auth_version + 1 WHERE staff_id IN (${ph})`, ids);
      logAudit(verified ? "ORGANIZER_VERIFIED" : "ORGANIZER_UNVERIFIED", "staff", `${result.affectedRows}`, `${verified ? "Verified" : "Revoked verification for"} ${result.affectedRows} organizer account(s)`, req.admin.email || req.admin.name);
      res.json({ success: true, updated: result.affectedRows });
    } catch {
      res.status(500).json({ success: false, error: "Bulk verification update failed." });
    }
  });

  router.patch("/platform/staff/:id/role", requireSuperAdmin, async (req, res) => {
    const id = Number(req.params.id);
    const role = String(req.body?.role || "").trim();
    const clubId = req.body?.club_id ? Number(req.body.club_id) : null;
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ success: false, error: "Invalid account ID." });
    if (id === Number(req.admin.staff_id || 0)) return res.status(400).json({ success: false, error: "You cannot change your own role." });
    if (!["super_admin", "organizer", "volunteer"].includes(role)) return res.status(400).json({ success: false, error: "Invalid role." });
    if (role !== "super_admin" && (!Number.isInteger(clubId) || clubId < 1)) {
      return res.status(400).json({ success: false, error: "Select a workspace for organizer or volunteer accounts." });
    }
    try {
      const [result] = await db.query("UPDATE staff_users SET role = ?, club_id = ? WHERE staff_id = ?", [role, role === "super_admin" ? null : clubId, id]);
      if (!result.affectedRows) return res.status(404).json({ success: false, error: "Account not found." });
      logAudit("STAFF_ROLE_CHANGED", "staff", id, `Changed account #${id} role to ${role}`, req.admin.email || req.admin.name);
      res.json({ success: true });
    } catch {
      res.status(500).json({ success: false, error: "Could not update account role." });
    }
  });

  router.post("/platform/staff/:id/reset-password", requireSuperAdmin, async (req, res) => {
    const id = Number(req.params.id);
    const newPassword = String(req.body?.new_password || "");
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ success: false, error: "Invalid account ID." });
    if (newPassword.length < 12 || newPassword.length > 256) {
      return res.status(400).json({ success: false, error: "Temporary password must be at least 12 characters." });
    }
    try {
      const hash = hashStaffPassword(newPassword);
      const [result] = await db.query("UPDATE staff_users SET password_hash = ?, auth_version = auth_version + 1 WHERE staff_id = ?", [hash, id]);
      if (!result.affectedRows) return res.status(404).json({ success: false, error: "Account not found." });
      logAudit("ADMIN_PASSWORD_RESET", "staff", id, `Super Admin reset password for account #${id}`, req.admin.email || req.admin.name);
      res.json({ success: true });
    } catch {
      res.status(500).json({ success: false, error: "Could not reset password." });
    }
  });

  // =========================================================================
  // SUPPORT TICKET BULK & DELETE + CACHE + SESSION REVOCATION + BACKUP
  // =========================================================================
  router.delete("/support/:id", requireSuperAdmin, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ success: false, error: "Invalid ticket ID." });
    try {
      await db.query("DELETE FROM support_tickets WHERE ticket_id = ?", [id]);
      logAudit("SUPPORT_DELETED", "support", id, `Deleted support ticket #${id}`, req.admin.email || req.admin.name);
      res.json({ success: true });
    } catch {
      res.status(500).json({ success: false, error: "Could not delete support ticket." });
    }
  });

  router.post("/platform/bulk/resolve-support", requireSuperAdmin, async (req, res) => {
    try {
      const [result] = await db.query("UPDATE support_tickets SET status = 'resolved' WHERE status <> 'resolved'");
      logAudit("SUPPORT_BULK_RESOLVED", "support", `${result.affectedRows}`, `Marked ${result.affectedRows} open support ticket(s) resolved`, req.admin.email || req.admin.name);
      res.json({ success: true, updated: result.affectedRows });
    } catch {
      res.status(500).json({ success: false, error: "Bulk resolve failed." });
    }
  });

  router.post("/platform/cache/clear", requireSuperAdmin, (req, res) => {
    apiCache?.invalidatePrefix("");
    logAudit("CACHE_CLEARED", "platform", null, "Cleared in-memory API response cache", req.admin.email || req.admin.name);
    res.json({ success: true, message: "API cache cleared." });
  });

  router.post("/platform/sessions/revoke-all", requireSuperAdmin, async (req, res) => {
    try {
      const nextEpoch = await bumpSessionEpoch();
      logAudit("SESSIONS_REVOKED", "security", `${nextEpoch}`, "Revoked all active user and admin sessions platform-wide", req.admin.email || req.admin.name);
      res.json({ success: true, session_epoch: nextEpoch, message: "All active sessions have been signed out. Please sign in again." });
    } catch {
      res.status(500).json({ success: false, error: "Could not revoke sessions." });
    }
  });

  router.get("/platform/backup", requireSuperAdmin, async (req, res) => {
    try {
      const [[clubs], [staff], [events], [registrations], [promos], [support], [subscribers], [settings]] = await Promise.all([
        db.query("SELECT * FROM clubs ORDER BY club_id ASC"),
        db.query("SELECT staff_id, name, email, role, club_id, active, created_at FROM staff_users ORDER BY staff_id ASC"),
        db.query("SELECT * FROM events ORDER BY event_id ASC"),
        db.query("SELECT * FROM registrations ORDER BY reg_id ASC"),
        db.query("SELECT * FROM promo_codes ORDER BY promo_id ASC"),
        db.query("SELECT * FROM support_tickets ORDER BY ticket_id ASC"),
        db.query("SELECT * FROM newsletter_subscribers ORDER BY subscriber_id ASC"),
        db.query("SELECT * FROM platform_settings")
      ]);
      logAudit("PLATFORM_BACKUP", "platform", null, "Downloaded full JSON platform backup", req.admin.email || req.admin.name);
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.setHeader("Content-Disposition", `attachment; filename=eventnexus-backup-${new Date().toISOString().slice(0, 10)}.json`);
      res.send(
        JSON.stringify(
          {
            exported_at: new Date().toISOString(),
            platform: "EventNexus (Powered by Ascent Circle)",
            counts: { clubs: clubs.length, staff: staff.length, events: events.length, registrations: registrations.length, promos: promos.length, support: support.length, subscribers: subscribers.length },
            data: { clubs, staff, events, registrations, promos, support, subscribers, settings }
          },
          null,
          2
        )
      );
    } catch (err) {
      console.error("[platform] Backup failed:", err.message);
      res.status(500).json({ success: false, error: "Could not export platform backup." });
    }
  });

  return router;
}

module.exports = { createPlatformRouter };
