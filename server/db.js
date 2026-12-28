const path = require("path");
require("dotenv").config({ path: path.join(__dirname, ".env") });
const mysql = require("mysql2");
const crypto = require("crypto");

function buildPoolConfig() {
  const isVercel = Boolean(process.env.VERCEL);
  const positiveInt = (rawValue, fallback, max) => {
    const value = Number(rawValue);
    return Number.isInteger(value) && value > 0 ? Math.min(value, max) : fallback;
  };
  const base = {
    waitForConnections: true,
    connectionLimit: positiveInt(process.env.DB_POOL_LIMIT, isVercel ? 3 : 10, 100),
    queueLimit: positiveInt(process.env.DB_QUEUE_LIMIT, 100, 10000),
    enableKeepAlive: true,
    keepAliveInitialDelay: 0,
    dateStrings: ["DATE"]
  };

  const connUrl = process.env.DATABASE_URL || process.env.MYSQL_URL;
  if (connUrl) {
    const parsed = new URL(connUrl);
    const config = {
      ...base,
      host: parsed.hostname,
      port: Number(parsed.port) || 3306,
      user: decodeURIComponent(parsed.username),
      password: decodeURIComponent(parsed.password),
      database: parsed.pathname.replace(/^\//, "")
    };
    const isManagedCloudHost = /(tidbcloud\.com|aivencloud\.com|psdb\.cloud|azure\.com|rds\.amazonaws\.com)$/i.test(parsed.hostname);
    if (
      process.env.DB_SSL === "true" ||
      parsed.searchParams.get("ssl") === "true" ||
      parsed.searchParams.get("ssl-mode") === "REQUIRED" ||
      isManagedCloudHost
    ) {
      config.ssl = {
        rejectUnauthorized: process.env.DB_SSL_REJECT_UNAUTHORIZED !== "false"
      };
    }
    return config;
  }

  const config = {
    ...base,
    host: process.env.DB_HOST || "localhost",
    port: Number(process.env.DB_PORT) || 3306,
    user: process.env.DB_USER || "root",
    password: process.env.DB_PASSWORD || "",
    database: process.env.DB_NAME || "event_management"
  };

  if (process.env.DB_SSL === "true") {
    config.ssl = {
      rejectUnauthorized: process.env.DB_SSL_REJECT_UNAUTHORIZED !== "false"
    };
  }

  return config;
}

const poolConfig = buildPoolConfig();
const pool = mysql.createPool(poolConfig);
const db = pool.promise();

async function normalizeLegacyTableNames(conn, dbName) {
  const [[settings]] = await conn.query("SELECT @@lower_case_table_names AS value");
  if (Number(settings.value) !== 0) return;

  const names = ["users", "events", "registrations"];
  const [tables] = await conn.query(
    `SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES
     WHERE TABLE_SCHEMA = ? AND LOWER(TABLE_NAME) IN ('users', 'events', 'registrations')`,
    [dbName]
  );
  for (const name of names) {
    const matches = tables
      .map((row) => row.TABLE_NAME)
      .filter((tableName) => String(tableName).toLowerCase() === name);
    if (matches.length > 1) {
      throw new Error(`Both case variants of the ${name} table exist. Resolve them manually before startup.`);
    }
    const actualName = matches[0];
    if (!actualName || actualName === name) continue;
    const legacyName = name[0].toUpperCase() + name.slice(1);
    if (actualName !== legacyName) throw new Error(`Unexpected table name ${actualName}; expected ${legacyName}.`);
    await conn.query(`RENAME TABLE \`${legacyName}\` TO \`${name}\``);
    console.log(`[db] Normalized legacy table name ${legacyName} to ${name}`);
  }
}

async function ensureIndex(conn, dbName, tableName, indexName, columns, unique = false) {
  const [indexes] = await conn.query(
    `SELECT INDEX_NAME, NON_UNIQUE, GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) AS columns_used
     FROM INFORMATION_SCHEMA.STATISTICS
     WHERE TABLE_SCHEMA = ? AND LOWER(TABLE_NAME) = ?
     GROUP BY INDEX_NAME, NON_UNIQUE`,
    [dbName, String(tableName).toLowerCase()]
  );
  const desiredColumns = columns.join(",").toLowerCase();
  const desiredName = String(indexName).toLowerCase();
  if (
    indexes.some(
      (idx) =>
        String(idx.INDEX_NAME || "").toLowerCase() === desiredName ||
        (String(idx.columns_used || "").toLowerCase() === desiredColumns && (!unique || Number(idx.NON_UNIQUE) === 0))
    )
  ) {
    return;
  }
  const uniqueSql = unique ? "UNIQUE " : "";
  try {
    await conn.query(`ALTER TABLE \`${tableName}\` ADD ${uniqueSql}INDEX \`${indexName}\` (${columns.map((c) => `\`${c}\``).join(", ")})`);
  } catch (err) {
    if (err.code === "ER_DUP_KEYNAME") return;
    throw err;
  }
}

/**
 * Zero-touch database bootstrap:
 * Creates all core & SaaS tables if missing, and safely adds newer columns
 * to pre-existing MySQL databases without breaking existing data.
 */
async function ensureSchemaUpgrades() {
  const dbName = poolConfig.database;

  const baseTables = [
    `CREATE TABLE IF NOT EXISTS users (
      user_id INT AUTO_INCREMENT PRIMARY KEY,
      name VARCHAR(100) NOT NULL,
      email VARCHAR(100) NOT NULL UNIQUE,
      password_hash VARCHAR(200) DEFAULT NULL,
      auth_version INT UNSIGNED NOT NULL DEFAULT 1,
      uid VARCHAR(50),
      college VARCHAR(100),
      phone VARCHAR(20),
      user_type ENUM('student','professional') NOT NULL DEFAULT 'student',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    `CREATE TABLE IF NOT EXISTS events (
      event_id INT AUTO_INCREMENT PRIMARY KEY,
      event_name VARCHAR(150) NOT NULL,
      description TEXT,
      event_date DATE NOT NULL,
      event_time VARCHAR(20) NOT NULL DEFAULT '10:00',
      location VARCHAR(150) NOT NULL,
      category VARCHAR(60) NOT NULL DEFAULT 'General',
      cover_url VARCHAR(500) DEFAULT NULL,
      event_type ENUM('limited','unlimited') NOT NULL,
      max_slots INT DEFAULT NULL,
      fee DECIMAL(10, 2) NOT NULL DEFAULT 0.00,
      certificate_released TINYINT(1) NOT NULL DEFAULT 0,
      certificate_config_json TEXT DEFAULT NULL,
      certificate_released_at TIMESTAMP NULL DEFAULT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_events_date (event_date, event_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    `CREATE TABLE IF NOT EXISTS registrations (
      reg_id INT AUTO_INCREMENT PRIMARY KEY,
      user_id INT NOT NULL,
      event_id INT NOT NULL,
      status ENUM('confirmed','waitlisted') NOT NULL DEFAULT 'confirmed',
      pass_code VARCHAR(32) NOT NULL,
      checked_in TINYINT(1) NOT NULL DEFAULT 0,
      checked_in_at TIMESTAMP NULL DEFAULT NULL,
      fee_amount DECIMAL(10, 2) NOT NULL DEFAULT 0.00,
      promo_code VARCHAR(40) DEFAULT NULL,
      discount_amount DECIMAL(10, 2) NOT NULL DEFAULT 0.00,
      registration_source VARCHAR(120) DEFAULT NULL,
      payment_status ENUM('not_required','pending','paid') NOT NULL DEFAULT 'not_required',
      payment_method ENUM('cash','bank_transfer','upi','other') DEFAULT NULL,
      payment_reference VARCHAR(120) DEFAULT NULL,
      paid_at TIMESTAMP NULL DEFAULT NULL,
      reg_date TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uniq_user_event (user_id, event_id),
      UNIQUE KEY uniq_pass_code (pass_code),
      INDEX idx_registrations_event_status (event_id, status, reg_date, reg_id),
      FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE,
      FOREIGN KEY (event_id) REFERENCES events(event_id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    `CREATE TABLE IF NOT EXISTS event_view_metrics (
      event_id INT NOT NULL,
      view_date DATE NOT NULL,
      view_count INT UNSIGNED NOT NULL DEFAULT 0,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (event_id, view_date),
      INDEX idx_event_views_date (view_date, event_id),
      FOREIGN KEY (event_id) REFERENCES events(event_id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    `CREATE TABLE IF NOT EXISTS promo_codes (
      promo_id INT AUTO_INCREMENT PRIMARY KEY,
      code VARCHAR(40) NOT NULL UNIQUE,
      discount_percent INT NOT NULL,
      max_uses INT DEFAULT NULL,
      used_count INT NOT NULL DEFAULT 0,
      event_id INT DEFAULT NULL,
      active TINYINT(1) NOT NULL DEFAULT 1,
      expires_at DATE DEFAULT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_promo_codes_event_active (event_id, active),
      FOREIGN KEY (event_id) REFERENCES events(event_id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    `CREATE TABLE IF NOT EXISTS announcements (
      announcement_id INT AUTO_INCREMENT PRIMARY KEY,
      event_id INT NOT NULL,
      title VARCHAR(160) NOT NULL,
      message TEXT NOT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_announcements_event_created (event_id, created_at),
      FOREIGN KEY (event_id) REFERENCES events(event_id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    `CREATE TABLE IF NOT EXISTS reviews (
      review_id INT AUTO_INCREMENT PRIMARY KEY,
      event_id INT NOT NULL,
      user_id INT NOT NULL,
      rating TINYINT NOT NULL,
      comment TEXT,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uniq_review_user_event (user_id, event_id),
      INDEX idx_reviews_event_created (event_id, created_at),
      FOREIGN KEY (event_id) REFERENCES events(event_id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    `CREATE TABLE IF NOT EXISTS audit_logs (
      log_id INT AUTO_INCREMENT PRIMARY KEY,
      action VARCHAR(64) NOT NULL,
      entity_type VARCHAR(40) NOT NULL,
      entity_id VARCHAR(64) DEFAULT NULL,
      details VARCHAR(300) DEFAULT NULL,
      actor VARCHAR(100) NOT NULL DEFAULT 'organizer',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_audit_created (created_at, log_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    `CREATE TABLE IF NOT EXISTS event_sessions (
      session_id INT AUTO_INCREMENT PRIMARY KEY,
      event_id INT NOT NULL,
      start_time VARCHAR(20) NOT NULL,
      end_time VARCHAR(20) DEFAULT NULL,
      title VARCHAR(180) NOT NULL,
      speaker_name VARCHAR(120) DEFAULT NULL,
      track VARCHAR(60) DEFAULT 'Main Stage',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_sessions_event (event_id, start_time),
      FOREIGN KEY (event_id) REFERENCES events(event_id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    `CREATE TABLE IF NOT EXISTS event_speakers (
      speaker_id INT AUTO_INCREMENT PRIMARY KEY,
      event_id INT NOT NULL,
      name VARCHAR(120) NOT NULL,
      role_title VARCHAR(140) DEFAULT NULL,
      organization VARCHAR(140) DEFAULT NULL,
      bio TEXT,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_speakers_event (event_id),
      FOREIGN KEY (event_id) REFERENCES events(event_id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    `CREATE TABLE IF NOT EXISTS clubs (
      club_id INT AUTO_INCREMENT PRIMARY KEY,
      slug VARCHAR(64) NOT NULL UNIQUE,
      name VARCHAR(120) NOT NULL,
      tagline VARCHAR(200) DEFAULT NULL,
      accent_color VARCHAR(20) NOT NULL DEFAULT '#4f46e5',
      logo_url VARCHAR(500) DEFAULT NULL,
      logo_data MEDIUMBLOB DEFAULT NULL,
      logo_mime VARCHAR(32) DEFAULT NULL,
      custom_domain VARCHAR(253) DEFAULT NULL,
      custom_domain_verified TINYINT(1) NOT NULL DEFAULT 0,
      custom_domain_token VARCHAR(64) DEFAULT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    `CREATE TABLE IF NOT EXISTS staff_users (
      staff_id INT AUTO_INCREMENT PRIMARY KEY,
      name VARCHAR(100) NOT NULL,
      email VARCHAR(120) NOT NULL UNIQUE,
      password_hash VARCHAR(200) NOT NULL,
      role ENUM('super_admin','organizer','volunteer') NOT NULL DEFAULT 'volunteer',
      club_id INT DEFAULT NULL,
      active TINYINT(1) NOT NULL DEFAULT 1,
      verified TINYINT(1) NOT NULL DEFAULT 1,
      verified_at TIMESTAMP NULL DEFAULT NULL,
      auth_version INT UNSIGNED NOT NULL DEFAULT 1,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (club_id) REFERENCES clubs(club_id) ON DELETE SET NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    `CREATE TABLE IF NOT EXISTS workspace_invitations (
      invitation_id INT AUTO_INCREMENT PRIMARY KEY,
      club_id INT NOT NULL,
      invited_by INT NOT NULL,
      name VARCHAR(100) NOT NULL,
      email VARCHAR(120) NOT NULL,
      role ENUM('organizer','volunteer') NOT NULL DEFAULT 'volunteer',
      token_hash CHAR(64) NOT NULL,
      status ENUM('pending','accepted','revoked','expired') NOT NULL DEFAULT 'pending',
      delivery_status ENUM('not_configured','sent','failed') NOT NULL DEFAULT 'not_configured',
      delivery_error VARCHAR(300) DEFAULT NULL,
      expires_at DATETIME NOT NULL,
      accepted_at DATETIME DEFAULT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_workspace_invites_club_status (club_id, status, expires_at),
      INDEX idx_workspace_invites_email (email, status),
      UNIQUE KEY uq_workspace_invites_token_hash (token_hash),
      FOREIGN KEY (club_id) REFERENCES clubs(club_id) ON DELETE CASCADE,
      FOREIGN KEY (invited_by) REFERENCES staff_users(staff_id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    `CREATE TABLE IF NOT EXISTS ticket_tiers (
      tier_id INT AUTO_INCREMENT PRIMARY KEY,
      event_id INT NOT NULL,
      name VARCHAR(80) NOT NULL,
      price DECIMAL(10, 2) NOT NULL DEFAULT 0.00,
      max_slots INT DEFAULT NULL,
      sort_order INT NOT NULL DEFAULT 0,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_tiers_event (event_id, sort_order),
      FOREIGN KEY (event_id) REFERENCES events(event_id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    `CREATE TABLE IF NOT EXISTS teams (
      team_id INT AUTO_INCREMENT PRIMARY KEY,
      event_id INT NOT NULL,
      team_name VARCHAR(120) NOT NULL,
      invite_code VARCHAR(24) NOT NULL UNIQUE,
      max_members INT NOT NULL DEFAULT 4,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_teams_event (event_id),
      FOREIGN KEY (event_id) REFERENCES events(event_id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    `CREATE TABLE IF NOT EXISTS event_questions (
      question_id INT AUTO_INCREMENT PRIMARY KEY,
      event_id INT NOT NULL,
      label VARCHAR(160) NOT NULL,
      field_type ENUM('text','select','url','checkbox') NOT NULL DEFAULT 'text',
      options_json TEXT DEFAULT NULL,
      required TINYINT(1) NOT NULL DEFAULT 0,
      sort_order INT NOT NULL DEFAULT 0,
      INDEX idx_questions_event (event_id, sort_order),
      FOREIGN KEY (event_id) REFERENCES events(event_id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    `CREATE TABLE IF NOT EXISTS polls (
      poll_id INT AUTO_INCREMENT PRIMARY KEY,
      event_id INT NOT NULL,
      question VARCHAR(240) NOT NULL,
      options_json TEXT NOT NULL,
      votes_json TEXT NOT NULL,
      active TINYINT(1) NOT NULL DEFAULT 1,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_polls_event (event_id, active),
      FOREIGN KEY (event_id) REFERENCES events(event_id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    `CREATE TABLE IF NOT EXISTS qa_questions (
      qa_id INT AUTO_INCREMENT PRIMARY KEY,
      event_id INT NOT NULL,
      author_name VARCHAR(100) NOT NULL DEFAULT 'Attendee',
      question VARCHAR(400) NOT NULL,
      upvotes INT NOT NULL DEFAULT 1,
      answered TINYINT(1) NOT NULL DEFAULT 0,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_qa_event (event_id, upvotes),
      FOREIGN KEY (event_id) REFERENCES events(event_id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    `CREATE TABLE IF NOT EXISTS webhooks (
      webhook_id INT AUTO_INCREMENT PRIMARY KEY,
      name VARCHAR(100) NOT NULL,
      url VARCHAR(500) NOT NULL,
      channel_type ENUM('discord','slack','generic') NOT NULL DEFAULT 'discord',
      events_csv VARCHAR(240) NOT NULL DEFAULT 'registration.created,event.capacity_80,event.capacity_100,payment.recorded',
      active TINYINT(1) NOT NULL DEFAULT 1,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    `CREATE TABLE IF NOT EXISTS reminder_logs (
      reminder_id INT AUTO_INCREMENT PRIMARY KEY,
      reg_id INT NOT NULL,
      reminder_type ENUM('24h','1h','post_event') NOT NULL,
      sent_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      status ENUM('sending','sent') NOT NULL DEFAULT 'sent',
      claimed_at DATETIME DEFAULT NULL,
      claim_token VARCHAR(64) DEFAULT NULL,
      UNIQUE KEY uq_reminder_reg_type (reg_id, reminder_type),
      FOREIGN KEY (reg_id) REFERENCES registrations(reg_id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    `CREATE TABLE IF NOT EXISTS password_resets (
      reset_id INT AUTO_INCREMENT PRIMARY KEY,
      staff_id INT NOT NULL,
      email VARCHAR(120) NOT NULL,
      code_hash VARCHAR(128) NOT NULL,
      expires_at DATETIME NOT NULL,
      used TINYINT(1) NOT NULL DEFAULT 0,
      attempt_count TINYINT UNSIGNED NOT NULL DEFAULT 0,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_password_resets_email (email, used, expires_at),
      FOREIGN KEY (staff_id) REFERENCES staff_users(staff_id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    `CREATE TABLE IF NOT EXISTS participant_password_resets (
      reset_id INT AUTO_INCREMENT PRIMARY KEY,
      user_id INT NOT NULL,
      email VARCHAR(100) NOT NULL,
      code_hash VARCHAR(128) NOT NULL,
      expires_at DATETIME NOT NULL,
      used TINYINT(1) NOT NULL DEFAULT 0,
      attempt_count TINYINT UNSIGNED NOT NULL DEFAULT 0,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_part_pw_resets_email (email, used, expires_at),
      FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    `CREATE TABLE IF NOT EXISTS support_tickets (
      ticket_id INT AUTO_INCREMENT PRIMARY KEY,
      ticket_ref VARCHAR(24) NOT NULL UNIQUE,
      name VARCHAR(100) NOT NULL,
      email VARCHAR(120) NOT NULL,
      category VARCHAR(60) NOT NULL DEFAULT 'General',
      reference_code VARCHAR(64) DEFAULT NULL,
      message TEXT NOT NULL,
      status ENUM('open','in_progress','resolved') NOT NULL DEFAULT 'open',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_support_status_created (status, created_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    `CREATE TABLE IF NOT EXISTS newsletter_subscribers (
      subscriber_id INT AUTO_INCREMENT PRIMARY KEY,
      email VARCHAR(120) NOT NULL UNIQUE,
      source VARCHAR(40) NOT NULL DEFAULT 'footer',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    `CREATE TABLE IF NOT EXISTS platform_settings (
      setting_key VARCHAR(64) PRIMARY KEY,
      setting_value TEXT DEFAULT NULL,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`
  ];

  const migrations = [
    { table: "clubs", column: "logo_data", ddl: "ALTER TABLE clubs ADD COLUMN logo_data MEDIUMBLOB DEFAULT NULL AFTER logo_url" },
    { table: "clubs", column: "logo_mime", ddl: "ALTER TABLE clubs ADD COLUMN logo_mime VARCHAR(32) DEFAULT NULL AFTER logo_data" },
    { table: "clubs", column: "custom_domain", ddl: "ALTER TABLE clubs ADD COLUMN custom_domain VARCHAR(253) DEFAULT NULL AFTER logo_mime" },
    { table: "clubs", column: "custom_domain_verified", ddl: "ALTER TABLE clubs ADD COLUMN custom_domain_verified TINYINT(1) NOT NULL DEFAULT 0 AFTER custom_domain" },
    { table: "clubs", column: "custom_domain_token", ddl: "ALTER TABLE clubs ADD COLUMN custom_domain_token VARCHAR(64) DEFAULT NULL AFTER custom_domain_verified" },
    { table: "staff_users", column: "auth_version", ddl: "ALTER TABLE staff_users ADD COLUMN auth_version INT UNSIGNED NOT NULL DEFAULT 1 AFTER active" },
    { table: "password_resets", column: "attempt_count", ddl: "ALTER TABLE password_resets ADD COLUMN attempt_count TINYINT UNSIGNED NOT NULL DEFAULT 0 AFTER used" },
    { table: "staff_users", column: "verified", ddl: "ALTER TABLE staff_users ADD COLUMN verified TINYINT(1) NOT NULL DEFAULT 1 AFTER active" },
    { table: "staff_users", column: "verified_at", ddl: "ALTER TABLE staff_users ADD COLUMN verified_at TIMESTAMP NULL DEFAULT NULL AFTER verified" },
    { table: "users", column: "password_hash", ddl: "ALTER TABLE users ADD COLUMN password_hash VARCHAR(200) DEFAULT NULL AFTER email" },
    { table: "users", column: "auth_version", ddl: "ALTER TABLE users ADD COLUMN auth_version INT UNSIGNED NOT NULL DEFAULT 1 AFTER password_hash" },
    { table: "events", column: "event_time", ddl: "ALTER TABLE events ADD COLUMN event_time VARCHAR(20) NOT NULL DEFAULT '10:00' AFTER event_date" },
    { table: "events", column: "category", ddl: "ALTER TABLE events ADD COLUMN category VARCHAR(60) NOT NULL DEFAULT 'General' AFTER location" },
    { table: "events", column: "cover_url", ddl: "ALTER TABLE events ADD COLUMN cover_url VARCHAR(500) DEFAULT NULL AFTER category" },
    { table: "events", column: "fee", ddl: "ALTER TABLE events ADD COLUMN fee DECIMAL(10, 2) NOT NULL DEFAULT 0.00 AFTER max_slots" },
    { table: "events", column: "certificate_released", ddl: "ALTER TABLE events ADD COLUMN certificate_released TINYINT(1) NOT NULL DEFAULT 0 AFTER fee" },
    { table: "events", column: "certificate_config_json", ddl: "ALTER TABLE events ADD COLUMN certificate_config_json TEXT DEFAULT NULL AFTER certificate_released" },
    { table: "events", column: "certificate_released_at", ddl: "ALTER TABLE events ADD COLUMN certificate_released_at TIMESTAMP NULL DEFAULT NULL AFTER certificate_config_json" },
    { table: "events", column: "club_id", ddl: "ALTER TABLE events ADD COLUMN club_id INT DEFAULT NULL AFTER fee" },
    { table: "events", column: "created_by_staff_id", ddl: "ALTER TABLE events ADD COLUMN created_by_staff_id INT DEFAULT NULL AFTER club_id" },
    { table: "events", column: "team_enabled", ddl: "ALTER TABLE events ADD COLUMN team_enabled TINYINT(1) NOT NULL DEFAULT 0 AFTER club_id" },
    { table: "events", column: "max_team_size", ddl: "ALTER TABLE events ADD COLUMN max_team_size INT NOT NULL DEFAULT 4 AFTER team_enabled" },
    { table: "registrations", column: "status", ddl: "ALTER TABLE registrations ADD COLUMN status ENUM('confirmed','waitlisted') NOT NULL DEFAULT 'confirmed' AFTER event_id" },
    { table: "registrations", column: "pass_code", ddl: "ALTER TABLE registrations ADD COLUMN pass_code VARCHAR(32) DEFAULT NULL AFTER status" },
    { table: "registrations", column: "checked_in", ddl: "ALTER TABLE registrations ADD COLUMN checked_in TINYINT(1) NOT NULL DEFAULT 0 AFTER pass_code" },
    { table: "registrations", column: "checked_in_at", ddl: "ALTER TABLE registrations ADD COLUMN checked_in_at TIMESTAMP NULL DEFAULT NULL AFTER checked_in" },
    { table: "registrations", column: "fee_amount", ddl: "ALTER TABLE registrations ADD COLUMN fee_amount DECIMAL(10, 2) NOT NULL DEFAULT 0.00 AFTER checked_in_at" },
    { table: "registrations", column: "promo_code", ddl: "ALTER TABLE registrations ADD COLUMN promo_code VARCHAR(40) DEFAULT NULL AFTER fee_amount" },
    { table: "registrations", column: "discount_amount", ddl: "ALTER TABLE registrations ADD COLUMN discount_amount DECIMAL(10, 2) NOT NULL DEFAULT 0.00 AFTER promo_code" },
    { table: "registrations", column: "registration_source", ddl: "ALTER TABLE registrations ADD COLUMN registration_source VARCHAR(120) DEFAULT NULL AFTER discount_amount" },
    { table: "registrations", column: "payment_status", ddl: "ALTER TABLE registrations ADD COLUMN payment_status ENUM('not_required','pending','paid') NOT NULL DEFAULT 'not_required' AFTER discount_amount" },
    { table: "registrations", column: "payment_method", ddl: "ALTER TABLE registrations ADD COLUMN payment_method ENUM('cash','bank_transfer','upi','other') DEFAULT NULL AFTER payment_status" },
    { table: "registrations", column: "payment_reference", ddl: "ALTER TABLE registrations ADD COLUMN payment_reference VARCHAR(120) DEFAULT NULL AFTER payment_method" },
    { table: "registrations", column: "paid_at", ddl: "ALTER TABLE registrations ADD COLUMN paid_at TIMESTAMP NULL DEFAULT NULL AFTER payment_reference" },
    { table: "registrations", column: "tier_id", ddl: "ALTER TABLE registrations ADD COLUMN tier_id INT DEFAULT NULL AFTER event_id" },
    { table: "registrations", column: "team_id", ddl: "ALTER TABLE registrations ADD COLUMN team_id INT DEFAULT NULL AFTER tier_id" },
    { table: "registrations", column: "custom_answers_json", ddl: "ALTER TABLE registrations ADD COLUMN custom_answers_json TEXT DEFAULT NULL AFTER team_id" },
    { table: "registrations", column: "gateway_provider", ddl: "ALTER TABLE registrations ADD COLUMN gateway_provider VARCHAR(30) DEFAULT NULL AFTER paid_at" },
    { table: "registrations", column: "gateway_order_id", ddl: "ALTER TABLE registrations ADD COLUMN gateway_order_id VARCHAR(120) DEFAULT NULL AFTER gateway_provider" },
    { table: "registrations", column: "gateway_payment_id", ddl: "ALTER TABLE registrations ADD COLUMN gateway_payment_id VARCHAR(120) DEFAULT NULL AFTER gateway_order_id" },
    { table: "reminder_logs", column: "status", ddl: "ALTER TABLE reminder_logs ADD COLUMN status ENUM('sending','sent') NOT NULL DEFAULT 'sent' AFTER sent_at" },
    { table: "reminder_logs", column: "claimed_at", ddl: "ALTER TABLE reminder_logs ADD COLUMN claimed_at DATETIME DEFAULT NULL AFTER status" },
    { table: "reminder_logs", column: "claim_token", ddl: "ALTER TABLE reminder_logs ADD COLUMN claim_token VARCHAR(64) DEFAULT NULL AFTER claimed_at" }
  ];

  try {
    const conn = await db.getConnection();
    let schemaLockAcquired = false;
    try {
      const [lockRows] = await conn.query("SELECT GET_LOCK('eventnexus_schema_upgrade', 60) AS acquired");
      schemaLockAcquired = Number(lockRows[0]?.acquired) === 1;
      if (!schemaLockAcquired) throw new Error("Timed out waiting for the database schema upgrade lock.");

      await normalizeLegacyTableNames(conn, dbName);
      for (const ddl of baseTables) {
        await conn.query(ddl);
      }

      for (const m of migrations) {
        const [rows] = await conn.query(
          `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
           WHERE TABLE_SCHEMA = ? AND LOWER(TABLE_NAME) = ? AND LOWER(COLUMN_NAME) = ?`,
          [dbName, m.table, m.column]
        );
        if (rows.length === 0) {
          await conn.query(m.ddl);
          console.log(`[db] Schema upgraded: added ${m.table}.${m.column}`);
        }
      }

      const [legacyRows] = await conn.query(
        `SELECT reg_id FROM registrations
         WHERE pass_code IS NULL OR pass_code = '' OR pass_code NOT REGEXP '^EVR-[A-F0-9]{20}$'`
      );
      for (const row of legacyRows) {
        let updated = false;
        for (let attempt = 0; attempt < 5 && !updated; attempt += 1) {
          const passCode = `EVR-${crypto.randomBytes(10).toString("hex").toUpperCase()}`;
          try {
            await conn.query("UPDATE registrations SET pass_code = ? WHERE reg_id = ?", [passCode, row.reg_id]);
            updated = true;
          } catch (err) {
            if (err.code !== "ER_DUP_ENTRY" || attempt === 4) throw err;
          }
        }
      }

      const [passColumn] = await conn.query(
        `SELECT IS_NULLABLE FROM INFORMATION_SCHEMA.COLUMNS
         WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'registrations' AND COLUMN_NAME = 'pass_code'`,
        [dbName]
      );
      if (passColumn[0]?.IS_NULLABLE === "YES") {
        await conn.query("ALTER TABLE registrations MODIFY pass_code VARCHAR(32) NOT NULL");
      }

      const [payStatusCol] = await conn.query(
        `SELECT COLUMN_TYPE FROM INFORMATION_SCHEMA.COLUMNS
         WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'registrations' AND COLUMN_NAME = 'payment_status'`,
        [dbName]
      );
      if (payStatusCol[0] && !String(payStatusCol[0].COLUMN_TYPE || "").includes("pending_verification")) {
        await conn.query(
          "ALTER TABLE registrations MODIFY payment_status ENUM('not_required','pending','pending_verification','paid','rejected') NOT NULL DEFAULT 'not_required'"
        );
        console.log("[db] Schema upgraded: expanded registrations.payment_status enum for UPI verification");
      }

      const [certCfgCol] = await conn.query(
        `SELECT DATA_TYPE FROM INFORMATION_SCHEMA.COLUMNS
         WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'events' AND COLUMN_NAME = 'certificate_config_json'`,
        [dbName]
      );
      if (certCfgCol[0] && String(certCfgCol[0].DATA_TYPE || "").toLowerCase() === "text") {
        await conn.query("ALTER TABLE events MODIFY certificate_config_json MEDIUMTEXT DEFAULT NULL");
        console.log("[db] Schema upgraded: expanded events.certificate_config_json to MEDIUMTEXT");
      }

      await ensureIndex(conn, dbName, "users", "uq_users_email", ["email"], true);
      await ensureIndex(conn, dbName, "registrations", "uq_registrations_user_event", ["user_id", "event_id"], true);
      await ensureIndex(conn, dbName, "registrations", "uq_registrations_pass_code", ["pass_code"], true);
      await ensureIndex(conn, dbName, "registrations", "idx_registrations_event_status", ["event_id", "status", "reg_date", "reg_id"]);
      await ensureIndex(conn, dbName, "events", "idx_events_date", ["event_date", "event_id"]);
      await ensureIndex(conn, dbName, "clubs", "uq_clubs_custom_domain", ["custom_domain"], true);
      await ensureIndex(conn, dbName, "promo_codes", "idx_promo_codes_event_active", ["event_id", "active"]);
      await ensureIndex(conn, dbName, "announcements", "idx_announcements_event_created", ["event_id", "created_at"]);
      await ensureIndex(conn, dbName, "reviews", "idx_reviews_event_created", ["event_id", "created_at"]);
      await ensureIndex(conn, dbName, "audit_logs", "idx_audit_created", ["created_at", "log_id"]);
      await conn.query("UPDATE registrations SET gateway_payment_id = NULL WHERE gateway_payment_id = ''");
      const [duplicateGatewayPayments] = await conn.query(
        `SELECT gateway_payment_id, MIN(reg_id) AS keep_reg_id
         FROM registrations
         WHERE gateway_payment_id IS NOT NULL
         GROUP BY gateway_payment_id
         HAVING COUNT(*) > 1`
      );
      for (const duplicate of duplicateGatewayPayments) {
        await conn.query(
          "UPDATE registrations SET gateway_payment_id = NULL WHERE gateway_payment_id = ? AND reg_id <> ?",
          [duplicate.gateway_payment_id, duplicate.keep_reg_id]
        );
      }
      await ensureIndex(conn, dbName, "registrations", "uq_registrations_gateway_payment", ["gateway_payment_id"], true);
    } finally {
      if (schemaLockAcquired) {
        try {
          await conn.query("SELECT RELEASE_LOCK('eventnexus_schema_upgrade')");
        } catch (err) {
          console.error("[db] Could not release schema upgrade lock:", err.message);
        }
      }
      conn.release();
    }
    console.log(`[db] MySQL pool connected (${poolConfig.host}:${poolConfig.port}/${dbName})`);
  } catch (err) {
    console.error("[db] Schema initialization failed:", err.message);
    throw err;
  }
}

async function pingDatabase() {
  await db.query("SELECT 1");
}

async function closePool() {
  await db.end();
}

module.exports = { db, ensureSchemaUpgrades, pingDatabase, closePool };
