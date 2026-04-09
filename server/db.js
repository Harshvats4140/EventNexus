// ===============================
// 🗄️ MYSQL CONNECTION (POOL)
// ===============================
const mysql = require("mysql2");

// Create connection pool
const pool = mysql.createPool({
    host: "localhost",
    user: "root",
    password: "Harsh@4140",   // 👉 put your MySQL password
    database: "event_management",
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0
});

// Convert to promise-based
const db = pool.promise();


// ===============================
// ✅ TEST CONNECTION
// ===============================
async function testConnection() {
    try {
        const conn = await db.getConnection();
        console.log("✅ MySQL Connected Successfully");
        conn.release();
    } catch (err) {
        console.error("❌ Database Connection Failed:", err.message);
    }
}

testConnection();


// ===============================
module.exports = db;