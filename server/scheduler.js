/**
 * Automated Event Reminder & Post-Event Drip Scheduler
 * Sends deduplicated 24h, 1h, and post-event certificate/review emails.
 */
const crypto = require("crypto");

async function runReminderCycle(db, mailer, publicBaseUrl = "") {
  const stats = { checked: 0, sent_24h: 0, sent_1h: 0, sent_post: 0, mailerConfigured: mailer.isConfigured() };
  if (!mailer.isConfigured()) return stats;

  const vercelUrl = process.env.VERCEL_PROJECT_PRODUCTION_URL
    ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
    : process.env.VERCEL_URL
    ? `https://${process.env.VERCEL_URL}`
    : "";
  const configuredBase = publicBaseUrl || process.env.PUBLIC_APP_URL || vercelUrl || "";
  if (process.env.NODE_ENV === "production" && !configuredBase) {
    console.error("[scheduler] PUBLIC_APP_URL is required in production; reminder links were not sent.");
    return stats;
  }
  const base = (configuredBase || "http://localhost:2000").replace(/\/$/, "");
  const now = Date.now();

  try {
    const [rows] = await db.query(`
      SELECT
        r.reg_id, r.pass_code, r.checked_in,
        u.name, u.email,
        e.event_id, e.event_name, e.event_date, e.event_time, e.location, e.certificate_released
      FROM registrations r
      JOIN users u ON r.user_id = u.user_id
      JOIN events e ON r.event_id = e.event_id
      WHERE (r.status IS NULL OR r.status = 'confirmed')
        AND e.event_date BETWEEN DATE_SUB(CURDATE(), INTERVAL 2 DAY) AND DATE_ADD(CURDATE(), INTERVAL 2 DAY)
    `);

    stats.checked = rows.length;

    for (const row of rows) {
      const d = new Date(row.event_date);
      const ymd = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      const timeStr = row.event_time && /^\d{1,2}:\d{2}/.test(row.event_time) ? row.event_time.slice(0, 5) : "10:00";
      const startMs = new Date(`${ymd}T${timeStr}:00`).getTime();
      if (Number.isNaN(startMs)) continue;

      const hoursUntil = (startMs - now) / 3600000;
      let targetType = null;
      if (hoursUntil > 1.5 && hoursUntil <= 25) targetType = "24h";
      else if (hoursUntil > 0 && hoursUntil <= 1.5) targetType = "1h";
      else if (hoursUntil <= -2 && hoursUntil >= -48) targetType = "post_event";

      if (!targetType) continue;

      // Claim the unique reminder slot before sending so separate app replicas
      // cannot both deliver the same message. A stale claim can be recovered.
      const claimToken = crypto.randomUUID();
      const [claim] = await db.query(
        "INSERT IGNORE INTO reminder_logs (reg_id, reminder_type, status, claimed_at, claim_token) VALUES (?, ?, 'sending', NOW(), ?)",
        [row.reg_id, targetType, claimToken]
      );
      let ownsClaim = claim.affectedRows === 1;
      if (!ownsClaim) {
        const [reclaimed] = await db.query(
          `UPDATE reminder_logs SET claimed_at = NOW(), claim_token = ?
           WHERE reg_id = ? AND reminder_type = ? AND status = 'sending'
             AND claimed_at < DATE_SUB(NOW(), INTERVAL 1 HOUR)`,
          [claimToken, row.reg_id, targetType]
        );
        ownsClaim = reclaimed.affectedRows === 1;
      }
      if (!ownsClaim) continue;

      try {
        if (targetType === "post_event") {
          await mailer.sendPostEventFollowup({
            attendee: { name: row.name, email: row.email },
            event: row,
            registration: row,
            certUrl: Number(row.certificate_released) === 1
              ? `${base}/api/certificate?pass_code=${encodeURIComponent(row.pass_code)}`
              : null,
            reviewUrl: `${base}/events.html?id=${row.event_id}`
          });
          stats.sent_post++;
        } else {
          await mailer.sendEventReminder({
            attendee: { name: row.name, email: row.email },
            event: row,
            registration: row,
            windowLabel: targetType === "1h" ? "in 1 hour" : "tomorrow"
          });
          if (targetType === "1h") stats.sent_1h++;
          else stats.sent_24h++;
        }

      } catch (err) {
        await db.query(
          "DELETE FROM reminder_logs WHERE reg_id = ? AND reminder_type = ? AND status = 'sending' AND claim_token = ?",
          [row.reg_id, targetType, claimToken]
        ).catch((deleteErr) => console.error("[scheduler] Could not release reminder claim:", deleteErr.message));
        console.error(`[scheduler] Failed ${targetType} email for reg #${row.reg_id}:`, err.message);
        continue;
      }

      await db.query(
        `UPDATE reminder_logs SET status = 'sent', sent_at = NOW(), claimed_at = NULL, claim_token = NULL
         WHERE reg_id = ? AND reminder_type = ? AND status = 'sending' AND claim_token = ?`,
        [row.reg_id, targetType, claimToken]
      ).catch((err) => console.error(`[scheduler] Could not mark ${targetType} email as sent for reg #${row.reg_id}:`, err.message));
    }
  } catch (err) {
    console.error("[scheduler] Cycle error:", err.message);
  }

  return stats;
}

function startReminderScheduler(db, mailer) {
  const intervalMs = 15 * 60 * 1000; // Every 15 minutes
  let running = false;
  let activeCycle = null;
  const timer = setInterval(() => {
    if (running) return;
    running = true;
    activeCycle = runReminderCycle(db, mailer)
      .catch((err) => console.error("[scheduler] Scheduled cycle failed:", err.message))
      .finally(() => { running = false; activeCycle = null; });
  }, intervalMs);
  timer.unref();
  timer.stop = async () => {
    clearInterval(timer);
    if (activeCycle) await activeCycle;
  };
  return timer;
}

module.exports = { runReminderCycle, startReminderScheduler };
