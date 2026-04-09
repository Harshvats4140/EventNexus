USE event_management;


-- View all users
SELECT * FROM Users;

-- View all events
SELECT * FROM Events;

-- View all registrations
SELECT * FROM Registrations;



-- Users registered for events
SELECT 
    U.name,
    U.email,
    U.college,
    E.event_name,
    E.location
FROM Registrations R
JOIN Users U ON R.user_id = U.user_id
JOIN Events E ON R.event_id = E.event_id;


-- Participants per event
SELECT 
    E.event_name,
    COUNT(R.reg_id) AS total_participants
FROM Events E
LEFT JOIN Registrations R ON E.event_id = R.event_id
GROUP BY E.event_id;

-- Show event type with slots
SELECT 
    event_name,
    event_type,
    max_slots
FROM Events;


-- Remaining slots (for limited events)
SELECT 
    E.event_name,
    E.max_slots,
    COUNT(R.reg_id) AS registered,
    (E.max_slots - COUNT(R.reg_id)) AS remaining_slots
FROM Events E
LEFT JOIN Registrations R ON E.event_id = R.event_id
WHERE E.event_type = 'limited'
GROUP BY E.event_id;


-- Number of events per user
SELECT 
    U.name,
    COUNT(R.event_id) AS events_registered
FROM Users U
LEFT JOIN Registrations R ON U.user_id = R.user_id
GROUP BY U.user_id;


-- Students vs Professionals
SELECT 
    user_type,
    COUNT(*) AS total
FROM Users
GROUP BY user_type;


-- =============================
-- 📅 DATE QUERIES
-- =============================

-- Upcoming events
SELECT * FROM Events
WHERE event_date > CURDATE();

-- Past events
SELECT * FROM Events
WHERE event_date < CURDATE();



-- Top 3 events with most registrations
SELECT 
    E.event_name,
    COUNT(R.reg_id) AS total
FROM Events E
JOIN Registrations R ON E.event_id = R.event_id
GROUP BY E.event_id
ORDER BY total DESC
LIMIT 3;


-- Users registered in more than 1 event
SELECT 
    U.name,
    COUNT(R.event_id) AS total
FROM Users U
JOIN Registrations R ON U.user_id = R.user_id
GROUP BY U.user_id
HAVING COUNT(R.event_id) > 1;


-- Events with no registrations
SELECT 
    E.event_name
FROM Events E
LEFT JOIN Registrations R ON E.event_id = R.event_id
WHERE R.reg_id IS NULL;



-- Users who registered in a specific event (event_id = 1)
SELECT name
FROM Users
WHERE user_id IN (
    SELECT user_id FROM Registrations WHERE event_id = 1
);


-- Event with maximum registrations
SELECT event_name
FROM Events
WHERE event_id = (
    SELECT event_id
    FROM Registrations
    GROUP BY event_id
    ORDER BY COUNT(*) DESC
    LIMIT 1
);



-- Update event location
UPDATE Events
SET location = 'New Delhi'
WHERE event_id = 1;

-- Delete a registration
DELETE FROM Registrations
WHERE reg_id = 1;


CREATE INDEX idx_email ON Users(email);
CREATE INDEX idx_event_date ON Events(event_date);
CREATE INDEX idx_reg_event ON Registrations(event_id);