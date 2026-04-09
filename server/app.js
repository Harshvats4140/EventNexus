const express = require("express");
const cors = require("cors");
const bodyParser = require("body-parser");
const PDFDocument = require("pdfkit");
const mysql = require("mysql2");

const app = express();
app.use(cors());
app.use(bodyParser.json());

const PORT = 2000;
const ADMIN_PASS = "admin123";

// ===============================
// 🔗 MYSQL CONNECTION
// ===============================
const db = mysql.createConnection({
  host: "localhost",
  user: "root",
  password: "Harsh@4140",
  database: "event_management"
});

db.connect(err => {
  if (err) throw err;
  console.log("✅ MySQL Connected");
});

// ===============================
// 🏠 ROOT
// ===============================
app.get("/", (req, res) => {
  res.send("🚀 Event Management API Running");
});

// ===============================
// ➕ ADD EVENT
// ===============================
app.post("/api/add-event", (req, res) => {
  const { event_name, location, event_date, description, event_type, max_slots } = req.body;

  const sql = `
    INSERT INTO events (event_name, location, event_date, description, event_type, max_slots)
    VALUES (?, ?, ?, ?, ?, ?)
  `;

  db.query(sql, [event_name, location, event_date, description, event_type, max_slots], (err) => {
    if (err) return res.json({ error: err });
    res.json({ success: true });
  });
});

// ===============================
// 📅 GET EVENTS
// ===============================
app.get("/api/events", (req, res) => {
  db.query("SELECT * FROM events", (err, result) => {
    if (err) return res.json({ error: err });
    res.json(result);
  });
});

// ===============================
// 📄 SINGLE EVENT
// ===============================
app.get("/api/events/:id", (req, res) => {
  db.query("SELECT * FROM events WHERE event_id = ?", [req.params.id], (err, result) => {
    if (err) return res.json({ error: err });
    res.json(result[0]);
  });
});

// ===============================
// ✏️ UPDATE EVENT
// ===============================
app.put("/api/update-event/:id", (req, res) => {
  const id = req.params.id;

  const { event_name, location, event_date, description, event_type, max_slots } = req.body;

  const slots = event_type === "limited" ? max_slots : null;

  const sql = `
    UPDATE events 
    SET event_name=?, location=?, event_date=?, description=?, event_type=?, max_slots=?
    WHERE event_id=?
  `;

  db.query(sql, [event_name, location, event_date, description, event_type, slots, id], (err) => {
    if (err) {
      console.error(err);
      return res.json({ success: false });
    }

    res.json({ success: true });
  });
});

// ===============================
// ❌ DELETE EVENT (ADMIN)
// ===============================
function checkAdmin(req, res, next) {
  const pass = req.headers["admin-password"];
  if (pass !== ADMIN_PASS) {
    return res.status(403).json({ error: "Unauthorized" });
  }
  next();
}

app.delete("/api/delete-event/:id", checkAdmin, (req, res) => {
  const id = req.params.id;


  db.query("DELETE FROM registrations WHERE event_id=?", [id], (err) => {
    if (err) return res.json({ error: err });

    db.query("DELETE FROM events WHERE event_id=?", [id], (err) => {
      if (err) return res.json({ error: err });
      res.json({ success: true });
    });
  });
});

// ===============================
// 👤 REGISTER USER + EVENT
// ===============================
app.post("/api/register", (req, res) => {
  const { name, email, uid, college, phone, user_type, event_id } = req.body;

  // 1️⃣ Check event exists
  db.query("SELECT * FROM events WHERE event_id=?", [event_id], (err, eventRes) => {
    if (err) return res.json({ error: err });
    if (eventRes.length === 0) return res.json({ error: "Event not found" });

    const event = eventRes[0];

    // 2️⃣ Check slot limit
    if (event.event_type === "limited") {
      db.query(
        "SELECT COUNT(*) as count FROM registrations WHERE event_id=?",
        [event_id],
        (err, countRes) => {
          if (countRes[0].count >= event.max_slots) {
            return res.json({ error: "Event full" });
          }

          insertUser();
        }
      );
    } else {
      insertUser();
    }

    function insertUser() {
      const userSql = `
        INSERT INTO users (name, email, uid, college, phone, user_type)
        VALUES (?, ?, ?, ?, ?, ?)
      `;

      db.query(userSql, [name, email, uid, college, phone, user_type], (err, userResult) => {
        if (err) return res.json({ error: err });

        const user_id = userResult.insertId;

        const regSql = `
          INSERT INTO registrations (user_id, event_id)
          VALUES (?, ?)
        `;

        db.query(regSql, [user_id, event_id], (err) => {
          if (err) return res.json({ error: err });

          res.json({ success: true });
        });
      });
    }
  });
});

// ===============================
// 📊 ALL DATA (JOIN)
// ===============================
app.get("/api/all-data", (req, res) => {
  const sql = `
    SELECT u.name, u.email, e.event_name,e.event_id, r.reg_date
    FROM registrations r
    JOIN users u ON r.user_id = u.user_id
    JOIN events e ON r.event_id = e.event_id
  `;

  db.query(sql, (err, result) => {
    if (err) return res.json({ error: err });
    res.json(result);
  });
});

// ===============================
// 📄 PDF REPORT (FROM DB)
// ===============================
app.get("/api/report", (req, res) => {
  const doc = new PDFDocument({ margin: 40 });

  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", "inline; filename=report.pdf");

  doc.pipe(res);

  doc.fontSize(22).text("Event Management Report", { align: "center" });
  doc.moveDown(2);

  // USERS
  db.query("SELECT * FROM users", (err, users) => {
    doc.fontSize(16).text("Users", { underline: true });
    doc.moveDown();

    users.forEach(u => {
      doc.fontSize(10).text(
        `${u.name} | ${u.email} | ${u.user_type} | ${u.college} | ${u.phone}`
      );
    });

    doc.moveDown(2);

    // EVENTS
    db.query("SELECT * FROM events", (err, events) => {
      doc.fontSize(16).text("Events", { underline: true });
      doc.moveDown();

      events.forEach(e => {
        doc.fontSize(10).text(
          `${e.event_name} | ${new Date(e.event_date).toLocaleDateString()} | ${e.location} | ${e.event_type}`
        );
      });

      doc.moveDown(2);

      // REGISTRATIONS
      const joinSql = `
        SELECT u.name, u.email, e.event_name
        FROM registrations r
        JOIN users u ON r.user_id = u.user_id
        JOIN events e ON r.event_id = e.event_id
      `;

      db.query(joinSql, (err, rows) => {
        doc.fontSize(16).text("Registrations", { underline: true });
        doc.moveDown();

        rows.forEach(r => {
          doc.fontSize(10).text(
            `${r.name} | ${r.email} | ${r.event_name}`
          );
        });

        doc.end();
      });
    });
  });
});

// ===============================
// 🚀 START SERVER
// ===============================
app.listen(PORT, () => {
  console.log(`🚀 Server running at http://localhost:${PORT}`);
});