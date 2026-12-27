-- Run this once against an existing database created from the original schema.
-- Back up the database first. Do not run this after creating tables from schema.sql.
USE `event_management`;

ALTER TABLE Users
    MODIFY phone VARCHAR(20) NULL;

ALTER TABLE Events
    ADD COLUMN event_time VARCHAR(20) NOT NULL DEFAULT '10:00' AFTER event_date,
    ADD COLUMN category VARCHAR(60) NOT NULL DEFAULT 'General' AFTER location,
    ADD COLUMN cover_url VARCHAR(500) DEFAULT NULL AFTER category,
    ADD COLUMN fee DECIMAL(10, 2) NOT NULL DEFAULT 0.00 AFTER max_slots;

ALTER TABLE Registrations
    MODIFY user_id INT NOT NULL,
    MODIFY event_id INT NOT NULL,
    ADD COLUMN status ENUM('confirmed', 'waitlisted') NOT NULL DEFAULT 'confirmed' AFTER event_id,
    ADD COLUMN pass_code VARCHAR(32) DEFAULT NULL AFTER status,
    ADD COLUMN checked_in TINYINT(1) NOT NULL DEFAULT 0 AFTER pass_code,
    ADD COLUMN checked_in_at TIMESTAMP NULL DEFAULT NULL AFTER checked_in,
    ADD COLUMN fee_amount DECIMAL(10, 2) NOT NULL DEFAULT 0.00 AFTER checked_in_at,
    ADD COLUMN promo_code VARCHAR(40) DEFAULT NULL AFTER fee_amount,
    ADD COLUMN discount_amount DECIMAL(10, 2) NOT NULL DEFAULT 0.00 AFTER promo_code,
    ADD COLUMN payment_status ENUM('not_required', 'pending', 'paid') NOT NULL DEFAULT 'not_required' AFTER discount_amount,
    ADD COLUMN payment_method ENUM('cash', 'bank_transfer', 'upi', 'other') DEFAULT NULL AFTER payment_status,
    ADD COLUMN payment_reference VARCHAR(120) DEFAULT NULL AFTER payment_method,
    ADD COLUMN paid_at TIMESTAMP NULL DEFAULT NULL AFTER payment_reference;

UPDATE Registrations
SET pass_code = CONCAT('EVR-', UPPER(HEX(RANDOM_BYTES(10))))
WHERE pass_code IS NULL;

ALTER TABLE Registrations
    MODIFY pass_code VARCHAR(32) NOT NULL,
    ADD CONSTRAINT uq_registrations_pass_code UNIQUE (pass_code),
    ADD CONSTRAINT chk_registrations_checkin CHECK (
        (checked_in = 0 AND checked_in_at IS NULL)
        OR (checked_in = 1 AND checked_in_at IS NOT NULL)
    ),
    ADD CONSTRAINT chk_registrations_paid_fields CHECK (
        (payment_status = 'paid' AND payment_method IS NOT NULL AND paid_at IS NOT NULL)
        OR (payment_status <> 'paid' AND paid_at IS NULL)
    ),
    ADD INDEX idx_registrations_event_status (event_id, status, reg_date, reg_id);

CREATE TABLE promo_codes (
    promo_id INT AUTO_INCREMENT PRIMARY KEY,
    code VARCHAR(40) NOT NULL UNIQUE,
    discount_percent INT NOT NULL,
    max_uses INT DEFAULT NULL,
    used_count INT NOT NULL DEFAULT 0,
    event_id INT DEFAULT NULL,
    active TINYINT(1) NOT NULL DEFAULT 1,
    expires_at DATE DEFAULT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_promo_discount CHECK (discount_percent BETWEEN 1 AND 100),
    FOREIGN KEY (event_id) REFERENCES Events(event_id) ON DELETE CASCADE
);

CREATE TABLE announcements (
    announcement_id INT AUTO_INCREMENT PRIMARY KEY,
    event_id INT NOT NULL,
    title VARCHAR(160) NOT NULL,
    message TEXT NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (event_id) REFERENCES Events(event_id) ON DELETE CASCADE
);

CREATE TABLE reviews (
    review_id INT AUTO_INCREMENT PRIMARY KEY,
    event_id INT NOT NULL,
    user_id INT NOT NULL,
    rating TINYINT UNSIGNED NOT NULL,
    comment TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_reviews_user_event (user_id, event_id),
    CONSTRAINT chk_reviews_rating CHECK (rating BETWEEN 1 AND 5),
    FOREIGN KEY (event_id) REFERENCES Events(event_id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES Users(user_id) ON DELETE CASCADE
);

CREATE TABLE audit_logs (
    log_id BIGINT AUTO_INCREMENT PRIMARY KEY,
    action VARCHAR(64) NOT NULL,
    entity_type VARCHAR(40) NOT NULL,
    entity_id VARCHAR(64) DEFAULT NULL,
    details VARCHAR(300) DEFAULT NULL,
    actor VARCHAR(100) NOT NULL DEFAULT 'organizer',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_audit_created (created_at, log_id)
);
