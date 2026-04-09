USE event_management;

-- =============================
-- 👤 USERS DATA
-- =============================
INSERT INTO Users (name, email, uid, college, phone, user_type) VALUES
('Aman Sharma', 'aman@gmail.com', 'UID001', 'VIPS', '9876543210', 'student'),
('Priya Verma', 'priya@gmail.com', 'UID002', 'DU', '9876543211', 'student'),
('Rahul Singh', 'rahul@gmail.com', 'UID003', 'IPU', '9876543212', 'professional'),
('Neha Gupta', 'neha@gmail.com', 'UID004', 'DTU', '9876543213', 'student'),
('Karan Mehta', 'karan@gmail.com', 'UID005', 'NSUT', '9876543214', 'professional');


-- =============================
-- 🎉 EVENTS DATA
-- =============================
INSERT INTO Events (event_name, description, event_date, location, event_type, max_slots) VALUES
('Tech Royale', 'Hackathon and eSports competition', '2026-04-08', 'VIPS Delhi', 'limited', 100),
('Hackathon 2026', '24-hour coding competition', '2026-04-15', 'Delhi University', 'limited', 50),
('AI Workshop', 'Hands-on AI and ML workshop', '2026-05-10', 'Noida Tech Park', 'unlimited', NULL),
('Gaming Fest', 'eSports tournament', '2026-06-01', 'Noida Stadium', 'limited', 200),
('Startup Summit', 'Entrepreneurship event', '2026-06-15', 'Gurgaon', 'unlimited', NULL);


-- =============================
-- 📝 REGISTRATIONS DATA
-- =============================
INSERT INTO Registrations (user_id, event_id) VALUES
(1, 1),
(2, 1),
(3, 2),
(4, 3),
(5, 4);