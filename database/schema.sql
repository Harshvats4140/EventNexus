-- ==========================================================================
-- EventNexus (Powered by Ascent Circle) — Production MySQL 8 Schema
-- Fully lowercase snake_case table names (Linux & Windows MySQL 8 compatible)
-- ==========================================================================

CREATE DATABASE IF NOT EXISTS event_management
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;
USE event_management;

CREATE TABLE IF NOT EXISTS clubs (
  club_id INT AUTO_INCREMENT PRIMARY KEY,
  slug VARCHAR(64) NOT NULL,
  name VARCHAR(120) NOT NULL,
  tagline VARCHAR(200) DEFAULT NULL,
  accent_color VARCHAR(20) NOT NULL DEFAULT '#4f46e5',
  logo_url VARCHAR(500) DEFAULT NULL,
  logo_data MEDIUMBLOB DEFAULT NULL,
  logo_mime VARCHAR(32) DEFAULT NULL,
  custom_domain VARCHAR(253) DEFAULT NULL,
  custom_domain_verified TINYINT(1) NOT NULL DEFAULT 0,
  custom_domain_token VARCHAR(64) DEFAULT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_clubs_slug (slug),
  UNIQUE KEY uq_clubs_custom_domain (custom_domain)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS staff_users (
  staff_id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  email VARCHAR(120) NOT NULL,
  password_hash VARCHAR(200) NOT NULL,
  role ENUM('super_admin', 'organizer', 'volunteer') NOT NULL DEFAULT 'volunteer',
  club_id INT DEFAULT NULL,
  active TINYINT(1) NOT NULL DEFAULT 1,
  verified TINYINT(1) NOT NULL DEFAULT 1,
  verified_at TIMESTAMP NULL DEFAULT NULL,
  auth_version INT UNSIGNED NOT NULL DEFAULT 1,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_staff_email (email),
  CONSTRAINT fk_staff_club FOREIGN KEY (club_id) REFERENCES clubs(club_id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS workspace_invitations (
  invitation_id INT AUTO_INCREMENT PRIMARY KEY,
  club_id INT NOT NULL,
  invited_by INT NOT NULL,
  name VARCHAR(100) NOT NULL,
  email VARCHAR(120) NOT NULL,
  role ENUM('organizer', 'volunteer') NOT NULL DEFAULT 'volunteer',
  token_hash CHAR(64) NOT NULL,
  status ENUM('pending', 'accepted', 'revoked', 'expired') NOT NULL DEFAULT 'pending',
  delivery_status ENUM('not_configured', 'sent', 'failed') NOT NULL DEFAULT 'not_configured',
  delivery_error VARCHAR(300) DEFAULT NULL,
  expires_at DATETIME NOT NULL,
  accepted_at DATETIME DEFAULT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_workspace_invites_club_status (club_id, status, expires_at),
  INDEX idx_workspace_invites_email (email, status),
  UNIQUE KEY uq_workspace_invites_token_hash (token_hash),
  CONSTRAINT fk_workspace_invites_club FOREIGN KEY (club_id) REFERENCES clubs(club_id) ON DELETE CASCADE,
  CONSTRAINT fk_workspace_invites_staff FOREIGN KEY (invited_by) REFERENCES staff_users(staff_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS users (
  user_id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  email VARCHAR(100) NOT NULL,
  password_hash VARCHAR(200) DEFAULT NULL,
  auth_version INT UNSIGNED NOT NULL DEFAULT 1,
  uid VARCHAR(50),
  college VARCHAR(100),
  phone VARCHAR(20),
  user_type ENUM('student', 'professional') NOT NULL DEFAULT 'student',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_users_email (email)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS events (
  event_id INT AUTO_INCREMENT PRIMARY KEY,
  event_name VARCHAR(150) NOT NULL,
  description TEXT,
  event_date DATE NOT NULL,
  event_time VARCHAR(20) NOT NULL DEFAULT '10:00',
  location VARCHAR(150) NOT NULL,
  category VARCHAR(60) NOT NULL DEFAULT 'General',
  cover_url VARCHAR(500) DEFAULT NULL,
  event_type ENUM('limited', 'unlimited') NOT NULL,
  max_slots INT DEFAULT NULL,
  fee DECIMAL(10, 2) NOT NULL DEFAULT 0.00,
  certificate_released TINYINT(1) NOT NULL DEFAULT 0,
  certificate_config_json MEDIUMTEXT DEFAULT NULL,
  certificate_released_at TIMESTAMP NULL DEFAULT NULL,
  club_id INT DEFAULT NULL,
  created_by_staff_id INT DEFAULT NULL,
  team_enabled TINYINT(1) NOT NULL DEFAULT 0,
  max_team_size INT NOT NULL DEFAULT 4,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_events_date (event_date, event_id),
  CONSTRAINT chk_events_capacity CHECK (
    (event_type = 'unlimited' AND max_slots IS NULL)
    OR (event_type = 'limited' AND max_slots > 0)
  ),
  CONSTRAINT chk_events_fee CHECK (fee >= 0),
  CONSTRAINT fk_events_club FOREIGN KEY (club_id) REFERENCES clubs(club_id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS ticket_tiers (
  tier_id INT AUTO_INCREMENT PRIMARY KEY,
  event_id INT NOT NULL,
  name VARCHAR(80) NOT NULL,
  price DECIMAL(10, 2) NOT NULL DEFAULT 0.00,
  max_slots INT DEFAULT NULL,
  sort_order INT NOT NULL DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_tiers_event (event_id, sort_order),
  CONSTRAINT fk_tiers_event FOREIGN KEY (event_id) REFERENCES events(event_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS teams (
  team_id INT AUTO_INCREMENT PRIMARY KEY,
  event_id INT NOT NULL,
  team_name VARCHAR(120) NOT NULL,
  invite_code VARCHAR(24) NOT NULL,
  max_members INT NOT NULL DEFAULT 4,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_teams_invite_code (invite_code),
  INDEX idx_teams_event (event_id),
  CONSTRAINT fk_teams_event FOREIGN KEY (event_id) REFERENCES events(event_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS registrations (
  reg_id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  event_id INT NOT NULL,
  tier_id INT DEFAULT NULL,
  team_id INT DEFAULT NULL,
  custom_answers_json TEXT DEFAULT NULL,
  status ENUM('confirmed', 'waitlisted') NOT NULL DEFAULT 'confirmed',
  pass_code VARCHAR(32) NOT NULL,
  checked_in TINYINT(1) NOT NULL DEFAULT 0,
  checked_in_at TIMESTAMP NULL DEFAULT NULL,
  fee_amount DECIMAL(10, 2) NOT NULL DEFAULT 0.00,
  promo_code VARCHAR(40) DEFAULT NULL,
  discount_amount DECIMAL(10, 2) NOT NULL DEFAULT 0.00,
  registration_source VARCHAR(120) DEFAULT NULL,
  payment_status ENUM('not_required', 'pending', 'pending_verification', 'paid', 'rejected') NOT NULL DEFAULT 'not_required',
  payment_method ENUM('cash', 'bank_transfer', 'upi', 'other') DEFAULT NULL,
  payment_reference VARCHAR(120) DEFAULT NULL,
  paid_at TIMESTAMP NULL DEFAULT NULL,
  gateway_provider VARCHAR(30) DEFAULT NULL,
  gateway_order_id VARCHAR(120) DEFAULT NULL,
  gateway_payment_id VARCHAR(120) DEFAULT NULL,
  reg_date TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_registrations_user_event (user_id, event_id),
  UNIQUE KEY uq_registrations_pass_code (pass_code),
  INDEX idx_registrations_event_status (event_id, status, reg_date, reg_id),
  CONSTRAINT chk_registrations_checkin CHECK (
    (checked_in = 0 AND checked_in_at IS NULL)
    OR (checked_in = 1 AND checked_in_at IS NOT NULL)
  ),
  CONSTRAINT chk_registrations_fee CHECK (fee_amount >= 0),
  CONSTRAINT chk_registrations_discount CHECK (discount_amount >= 0),
  CONSTRAINT fk_registrations_user FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE,
  CONSTRAINT fk_registrations_event FOREIGN KEY (event_id) REFERENCES events(event_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS event_view_metrics (
  event_id INT NOT NULL,
  view_date DATE NOT NULL,
  view_count INT UNSIGNED NOT NULL DEFAULT 0,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (event_id, view_date),
  INDEX idx_event_views_date (view_date, event_id),
  CONSTRAINT fk_event_views_event FOREIGN KEY (event_id) REFERENCES events(event_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS promo_codes (
  promo_id INT AUTO_INCREMENT PRIMARY KEY,
  code VARCHAR(40) NOT NULL,
  discount_percent TINYINT UNSIGNED NOT NULL,
  max_uses INT UNSIGNED DEFAULT NULL,
  used_count INT UNSIGNED NOT NULL DEFAULT 0,
  event_id INT DEFAULT NULL,
  active TINYINT(1) NOT NULL DEFAULT 1,
  expires_at DATE DEFAULT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_promo_codes_code (code),
  INDEX idx_promo_codes_event_active (event_id, active),
  CONSTRAINT chk_promo_discount CHECK (discount_percent BETWEEN 1 AND 100),
  CONSTRAINT fk_promo_event FOREIGN KEY (event_id) REFERENCES events(event_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS announcements (
  announcement_id INT AUTO_INCREMENT PRIMARY KEY,
  event_id INT NOT NULL,
  title VARCHAR(160) NOT NULL,
  message TEXT NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_announcements_event_created (event_id, created_at),
  CONSTRAINT fk_announcements_event FOREIGN KEY (event_id) REFERENCES events(event_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS reviews (
  review_id INT AUTO_INCREMENT PRIMARY KEY,
  event_id INT NOT NULL,
  user_id INT NOT NULL,
  rating TINYINT UNSIGNED NOT NULL,
  comment TEXT,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_reviews_user_event (user_id, event_id),
  INDEX idx_reviews_event_created (event_id, created_at),
  CONSTRAINT chk_reviews_rating CHECK (rating BETWEEN 1 AND 5),
  CONSTRAINT fk_reviews_event FOREIGN KEY (event_id) REFERENCES events(event_id) ON DELETE CASCADE,
  CONSTRAINT fk_reviews_user FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS audit_logs (
  log_id BIGINT AUTO_INCREMENT PRIMARY KEY,
  action VARCHAR(64) NOT NULL,
  entity_type VARCHAR(40) NOT NULL,
  entity_id VARCHAR(64) DEFAULT NULL,
  details VARCHAR(300) DEFAULT NULL,
  actor VARCHAR(100) NOT NULL DEFAULT 'organizer',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_audit_created (created_at, log_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS event_sessions (
  session_id INT AUTO_INCREMENT PRIMARY KEY,
  event_id INT NOT NULL,
  start_time VARCHAR(20) NOT NULL,
  end_time VARCHAR(20) DEFAULT NULL,
  title VARCHAR(180) NOT NULL,
  speaker_name VARCHAR(120) DEFAULT NULL,
  track VARCHAR(60) DEFAULT 'Main Stage',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_sessions_event (event_id, start_time),
  CONSTRAINT fk_sessions_event FOREIGN KEY (event_id) REFERENCES events(event_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS event_speakers (
  speaker_id INT AUTO_INCREMENT PRIMARY KEY,
  event_id INT NOT NULL,
  name VARCHAR(120) NOT NULL,
  role_title VARCHAR(140) DEFAULT NULL,
  organization VARCHAR(140) DEFAULT NULL,
  bio TEXT,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_speakers_event (event_id),
  CONSTRAINT fk_speakers_event FOREIGN KEY (event_id) REFERENCES events(event_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS event_questions (
  question_id INT AUTO_INCREMENT PRIMARY KEY,
  event_id INT NOT NULL,
  label VARCHAR(160) NOT NULL,
  field_type ENUM('text', 'select', 'url', 'checkbox') NOT NULL DEFAULT 'text',
  options_json TEXT DEFAULT NULL,
  required TINYINT(1) NOT NULL DEFAULT 0,
  sort_order INT NOT NULL DEFAULT 0,
  INDEX idx_questions_event (event_id, sort_order),
  CONSTRAINT fk_questions_event FOREIGN KEY (event_id) REFERENCES events(event_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS polls (
  poll_id INT AUTO_INCREMENT PRIMARY KEY,
  event_id INT NOT NULL,
  question VARCHAR(240) NOT NULL,
  options_json TEXT NOT NULL,
  votes_json TEXT NOT NULL,
  active TINYINT(1) NOT NULL DEFAULT 1,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_polls_event (event_id, active),
  CONSTRAINT fk_polls_event FOREIGN KEY (event_id) REFERENCES events(event_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS qa_questions (
  qa_id INT AUTO_INCREMENT PRIMARY KEY,
  event_id INT NOT NULL,
  author_name VARCHAR(100) NOT NULL DEFAULT 'Attendee',
  question VARCHAR(400) NOT NULL,
  upvotes INT NOT NULL DEFAULT 1,
  answered TINYINT(1) NOT NULL DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_qa_event (event_id, upvotes),
  CONSTRAINT fk_qa_event FOREIGN KEY (event_id) REFERENCES events(event_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS webhooks (
  webhook_id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  url VARCHAR(500) NOT NULL,
  channel_type ENUM('discord', 'slack', 'generic') NOT NULL DEFAULT 'discord',
  events_csv VARCHAR(240) NOT NULL DEFAULT 'registration.created,event.capacity_80,event.capacity_100,payment.recorded',
  active TINYINT(1) NOT NULL DEFAULT 1,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS reminder_logs (
  reminder_id INT AUTO_INCREMENT PRIMARY KEY,
  reg_id INT NOT NULL,
  reminder_type ENUM('24h', '1h', 'post_event') NOT NULL,
  status ENUM('sending', 'sent') NOT NULL DEFAULT 'sent',
  claimed_at TIMESTAMP NULL DEFAULT NULL,
  claim_token VARCHAR(64) DEFAULT NULL,
  sent_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_reminder_reg_type (reg_id, reminder_type),
  CONSTRAINT fk_reminders_reg FOREIGN KEY (reg_id) REFERENCES registrations(reg_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS password_resets (
  reset_id INT AUTO_INCREMENT PRIMARY KEY,
  staff_id INT NOT NULL,
  email VARCHAR(120) NOT NULL,
  code_hash VARCHAR(128) NOT NULL,
  expires_at DATETIME NOT NULL,
  used TINYINT(1) NOT NULL DEFAULT 0,
  attempt_count TINYINT UNSIGNED NOT NULL DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_password_resets_email (email, used, expires_at),
  CONSTRAINT fk_password_resets_staff FOREIGN KEY (staff_id) REFERENCES staff_users(staff_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS participant_password_resets (
  reset_id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  email VARCHAR(100) NOT NULL,
  code_hash VARCHAR(128) NOT NULL,
  expires_at DATETIME NOT NULL,
  used TINYINT(1) NOT NULL DEFAULT 0,
  attempt_count TINYINT UNSIGNED NOT NULL DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_part_pw_resets_email (email, used, expires_at),
  CONSTRAINT fk_part_pw_resets_user FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS support_tickets (
  ticket_id INT AUTO_INCREMENT PRIMARY KEY,
  ticket_ref VARCHAR(24) NOT NULL,
  name VARCHAR(100) NOT NULL,
  email VARCHAR(120) NOT NULL,
  category VARCHAR(60) NOT NULL DEFAULT 'General',
  reference_code VARCHAR(64) DEFAULT NULL,
  message TEXT NOT NULL,
  status ENUM('open', 'in_progress', 'resolved') NOT NULL DEFAULT 'open',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_support_ticket_ref (ticket_ref),
  INDEX idx_support_status_created (status, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS newsletter_subscribers (
  subscriber_id INT AUTO_INCREMENT PRIMARY KEY,
  email VARCHAR(120) NOT NULL,
  source VARCHAR(40) NOT NULL DEFAULT 'footer',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_newsletter_email (email)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS platform_settings (
  setting_key VARCHAR(64) PRIMARY KEY,
  setting_value TEXT DEFAULT NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Default flagship workspace
INSERT IGNORE INTO clubs (slug, name, tagline, accent_color)
VALUES ('ascent-circle', 'Ascent Circle', 'Flagship Campus & Tech Community Events', '#4f46e5');
