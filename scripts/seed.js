#!/usr/bin/env node
/**
 * EventNexus Idempotent Demo Seeder (Powered by Ascent Circle)
 * Safe to run on fresh cloud / Docker MySQL deployments:
 *   npm run seed
 */
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "../server/.env") });
const { db, ensureSchemaUpgrades, closePool } = require("../server/db");

function futureDate(daysFromNow) {
  const d = new Date(Date.now() + daysFromNow * 86400000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

async function seed() {
  await ensureSchemaUpgrades();

  await db.query(
    `INSERT IGNORE INTO clubs (slug, name, tagline, accent_color)
     VALUES ('ascent-circle', 'Ascent Circle', 'Flagship Campus & Tech Community Events', '#4f46e5')`
  );
  const [[club]] = await db.query("SELECT club_id FROM clubs WHERE slug = 'ascent-circle' LIMIT 1");
  const clubId = club.club_id;

  const [[{ cnt }]] = await db.query("SELECT COUNT(*) AS cnt FROM events");
  if (cnt > 0) {
    console.log(`[seed] Database already has ${cnt} event(s). Skipping demo event creation.`);
    return;
  }

  const sampleEvents = [
    {
      event_name: "Ascent AI & Cloud Systems Summit 2026",
      description: "Full-day technical summit featuring architecture deep dives, live AI agent demos, and hands-on cloud labs hosted by Ascent Circle.",
      event_date: futureDate(14),
      event_time: "09:30",
      location: "Main Innovation Auditorium",
      category: "Conference",
      event_type: "limited",
      max_slots: 120,
      fee: 499,
      team_enabled: 0,
      max_team_size: 4
    },
    {
      event_name: "HackNexus 24-Hour Buildathon",
      description: "Form a squad of up to 4 builders, ship a production-ready prototype in 24 hours, and pitch live to founders and mentors.",
      event_date: futureDate(28),
      event_time: "10:00",
      location: "Engineering Block B • Labs 1–4",
      category: "Hackathon",
      event_type: "limited",
      max_slots: 80,
      fee: 0,
      team_enabled: 1,
      max_team_size: 4
    },
    {
      event_name: "Design Systems & Modern SaaS Workshop",
      description: "Interactive hands-on session covering component tokens, responsive layouts, accessibility, and real-world frontend polish.",
      event_date: futureDate(7),
      event_time: "14:00",
      location: "Seminar Hall 2",
      category: "Workshop",
      event_type: "unlimited",
      max_slots: null,
      fee: 0,
      team_enabled: 0,
      max_team_size: 4
    }
  ];

  const insertedIds = [];
  for (const ev of sampleEvents) {
    const [res] = await db.query(
      `INSERT INTO events (event_name, description, event_date, event_time, location, category, event_type, max_slots, fee, club_id, team_enabled, max_team_size)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [ev.event_name, ev.description, ev.event_date, ev.event_time, ev.location, ev.category, ev.event_type, ev.max_slots, ev.fee, clubId, ev.team_enabled, ev.max_team_size]
    );
    insertedIds.push(res.insertId);
  }

  const summitId = insertedIds[0];
  await db.query(
    `INSERT INTO ticket_tiers (event_id, name, price, max_slots, sort_order) VALUES
     (?, 'Early Bird Student', 299, 50, 1),
     (?, 'Standard Pass', 499, 50, 2),
     (?, 'VIP All-Access + Workshop', 999, 20, 3)`,
    [summitId, summitId, summitId]
  );

  await db.query(
    `INSERT INTO event_sessions (event_id, start_time, end_time, title, speaker_name, track) VALUES
     (?, '09:30', '10:15', 'Opening Keynote: Shipping Production SaaS', 'Rohan Mehta', 'Main Stage'),
     (?, '10:30', '11:30', 'Scaling MySQL 8 & High-Throughput APIs', 'Ananya Verma', 'Systems Track'),
     (?, '13:30', '15:00', 'Hands-On AI Workflow Lab', 'Devika Nair', 'Builder Lab')`,
    [summitId, summitId, summitId]
  );

  await db.query(
    `INSERT INTO event_speakers (event_id, name, role_title, organization, bio) VALUES
     (?, 'Rohan Mehta', 'Principal Architect', 'Ascent Circle', 'Leads distributed systems and developer tooling teams.'),
     (?, 'Ananya Verma', 'Staff Database Engineer', 'CloudScale', 'Specializes in MySQL 8 tuning and zero-downtime migrations.')`,
    [summitId, summitId]
  );

  await db.query(
    `INSERT IGNORE INTO promo_codes (code, discount_percent, max_uses, event_id, active)
     VALUES ('ASCENT25', 25, 100, ?, 1)`,
    [summitId]
  );

  await db.query(
    `INSERT INTO polls (event_id, question, options_json, votes_json, active)
     VALUES (?, ?, ?, ?, 1)`,
    [
      summitId,
      "Which session track are you most excited for?",
      JSON.stringify(["AI & Agents", "Cloud & Databases", "Design & Frontend", "Startup Networking"]),
      JSON.stringify([12, 9, 7, 5])
    ]
  );

  console.log(`[seed] Seeded ${insertedIds.length} flagship events, ticket tiers, sessions, speakers, promo code (ASCENT25), and live poll!`);
}

seed()
  .catch((err) => {
    console.error("[seed] Failed:", err.message);
    process.exitCode = 1;
  })
  .finally(() => closePool().catch(() => {}));
