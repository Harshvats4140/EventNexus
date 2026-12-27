USE `event_management`;

-- These are read-only examples. Write operations are intentionally kept out of
-- this script so running it cannot modify or delete application data.

-- users (omit uid and phone unless an admin specifically needs those fields).
SELECT
    user_id,
    name,
    email,
    college,
    user_type,
    created_at
FROM users
ORDER BY user_id;

-- events
SELECT
    event_id,
    event_name,
    description,
    event_date,
    event_time,
    location,
    category,
    cover_url,
    event_type,
    max_slots,
    fee,
    created_at
FROM events
ORDER BY event_date, event_id;

-- registrations
SELECT
    reg_id,
    user_id,
    event_id,
    status,
    pass_code,
    checked_in,
    checked_in_at,
    fee_amount,
    payment_status,
    payment_method,
    payment_reference,
    paid_at,
    reg_date
FROM registrations
ORDER BY reg_date DESC, reg_id DESC;

-- users registered for events
SELECT
    U.user_id,
    U.name,
    U.email,
    U.college,
    E.event_id,
    E.event_name,
    E.location
FROM registrations AS R
JOIN users AS U ON U.user_id = R.user_id
JOIN events AS E ON E.event_id = R.event_id
ORDER BY E.event_name, U.name, U.user_id;

-- Participants per event, including events with no registrations
SELECT
    E.event_id,
    E.event_name,
    COALESCE(SUM(R.status = 'confirmed'), 0) AS confirmed_participants,
    COALESCE(SUM(R.status = 'waitlisted'), 0) AS waitlisted_participants,
    COALESCE(SUM(R.checked_in = 1), 0) AS checked_in_participants
FROM events AS E
LEFT JOIN registrations AS R ON R.event_id = E.event_id
GROUP BY E.event_id, E.event_name
ORDER BY E.event_name, E.event_id;

-- Event type and capacity
SELECT
    event_id,
    event_name,
    event_type,
    max_slots
FROM events
ORDER BY event_name, event_id;

-- Remaining slots for limited events. NULL capacity stays NULL rather than
-- implying that slots are available when the event is misconfigured.
SELECT
    E.event_id,
    E.event_name,
    E.max_slots,
    COALESCE(SUM(R.status = 'confirmed'), 0) AS registered,
    COALESCE(SUM(R.status = 'waitlisted'), 0) AS waitlisted,
    E.max_slots - COALESCE(SUM(R.status = 'confirmed'), 0) AS remaining_slots
FROM events AS E
LEFT JOIN registrations AS R ON R.event_id = E.event_id
WHERE E.event_type = 'limited'
GROUP BY E.event_id, E.event_name, E.max_slots
ORDER BY E.event_name, E.event_id;

-- Number of events per user, including users with no registrations
SELECT
    U.user_id,
    U.name,
    COALESCE(SUM(R.status = 'confirmed'), 0) AS events_registered,
    COALESCE(SUM(R.status = 'waitlisted'), 0) AS events_waitlisted
FROM users AS U
LEFT JOIN registrations AS R ON R.user_id = U.user_id
GROUP BY U.user_id, U.name
ORDER BY events_registered DESC, U.name, U.user_id;

-- Students vs. professionals
SELECT
    user_type,
    COUNT(*) AS total_users
FROM users
GROUP BY user_type
ORDER BY user_type;

-- Upcoming events, including events happening today
SELECT
    event_id,
    event_name,
    event_date,
    event_time,
    location,
    category,
    fee,
    event_type,
    max_slots
FROM events
WHERE event_date >= CURDATE()
ORDER BY event_date, event_id;

-- Past events
SELECT
    event_id,
    event_name,
    event_date,
    location
FROM events
WHERE event_date < CURDATE()
ORDER BY event_date DESC, event_id;

-- Top three events by registrations, with deterministic tie ordering
SELECT
    E.event_id,
    E.event_name,
    COALESCE(SUM(R.status = 'confirmed'), 0) AS total_registrations
FROM events AS E
LEFT JOIN registrations AS R ON R.event_id = E.event_id
GROUP BY E.event_id, E.event_name
ORDER BY total_registrations DESC, E.event_name, E.event_id
LIMIT 3;

-- users registered for more than one event
SELECT
    U.user_id,
    U.name,
    U.email,
    SUM(R.status = 'confirmed') AS total_registrations
FROM users AS U
JOIN registrations AS R ON R.user_id = U.user_id
GROUP BY U.user_id, U.name, U.email
HAVING SUM(R.status = 'confirmed') > 1
ORDER BY total_registrations DESC, U.name, U.user_id;

-- events with no registrations
SELECT
    E.event_id,
    E.event_name
FROM events AS E
LEFT JOIN registrations AS R ON R.event_id = E.event_id
WHERE R.reg_id IS NULL
ORDER BY E.event_name, E.event_id;

-- users registered for one event (change the event_id value as needed)
SELECT
    U.user_id,
    U.name,
    U.email
FROM users AS U
JOIN registrations AS R ON R.user_id = U.user_id
WHERE R.event_id = 1
ORDER BY U.name, U.user_id;

-- Event with the most registrations. Includes a stable result if counts tie,
-- and returns an event with zero registrations if the table is empty.
SELECT
    E.event_id,
    E.event_name,
    COALESCE(SUM(R.status = 'confirmed'), 0) AS total_registrations
FROM events AS E
LEFT JOIN registrations AS R ON R.event_id = E.event_id
GROUP BY E.event_id, E.event_name
ORDER BY total_registrations DESC, E.event_name, E.event_id
LIMIT 1;

-- For intentional writes, preview the target row first, use a WHERE clause on
-- its primary key, and run the change in a transaction that you verify before
-- committing. Do not paste UPDATE or DELETE statements without a WHERE clause.

-- Waitlist position for each event (earliest registration is first)
SELECT
    E.event_id,
    E.event_name,
    U.name,
    U.email,
    R.pass_code,
    ROW_NUMBER() OVER (PARTITION BY R.event_id ORDER BY R.reg_date, R.reg_id) AS queue_position
FROM registrations AS R
JOIN users AS U ON U.user_id = R.user_id
JOIN events AS E ON E.event_id = R.event_id
WHERE R.status = 'waitlisted'
ORDER BY E.event_name, queue_position;

-- Offline payment totals by event
SELECT
    E.event_id,
    E.event_name,
    SUM(CASE WHEN R.payment_status = 'paid' THEN R.fee_amount ELSE 0 END) AS collected_inr,
    SUM(CASE WHEN R.payment_status = 'pending' THEN R.fee_amount ELSE 0 END) AS pending_inr,
    SUM(R.payment_status = 'paid') AS payments_recorded
FROM events AS E
LEFT JOIN registrations AS R ON R.event_id = E.event_id
GROUP BY E.event_id, E.event_name
ORDER BY E.event_name, E.event_id;

-- Confirmed registrations awaiting offline payment
SELECT
    R.reg_id,
    R.pass_code,
    U.name,
    U.email,
    E.event_name,
    R.fee_amount,
    R.reg_date
FROM registrations AS R
JOIN users AS U ON U.user_id = R.user_id
JOIN events AS E ON E.event_id = R.event_id
WHERE R.status = 'confirmed'
  AND R.payment_status = 'pending'
ORDER BY R.reg_date, R.reg_id;
