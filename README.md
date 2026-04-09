# 🎯 DBMS Event Management System

## 📌 Description

This is a full-stack **DBMS-based Event Management System** that allows users to view and book events, while administrators can manage event details. The system uses a relational database to store and organize data efficiently.

---

## 🚀 Features

* 👤 User Event Booking System
* 📅 View Available Events
* 🛠️ Admin Panel to Manage Events
* 🔗 Backend API using Node.js
* 🗄️ MySQL Database Integration

---

## 🛠️ Tech Stack

* Frontend: HTML, CSS, JavaScript
* Backend: Node.js (Express)
* Database: MySQL

---

## 📂 Project Structure

```
DBMS/
│── database/
│   ├── schema.sql
│   ├── insert_data.sql
│   ├── queries.sql
│
│── frontend/
│   ├── css/
│   ├── js/
│   ├── index.html
│   ├── events.html
│   ├── booking.html
│   ├── admin.html
│
│── server/
│   ├── app.js
│   ├── db.js
│   ├── .env
│
│── README.md
```

---

## 🗄️ Database Concepts Used

* Primary Key & Foreign Key
* SQL Queries
* Joins (INNER JOIN, LEFT JOIN)
* Normalization

---

## ⚙️ How to Run

1. Clone the repository:

```bash
git clone https://github.com/Harshvats4140/mysql-dbms-project.git
```

2. Setup Database:

* Open MySQL
* Run `schema.sql`
* Run `insert_data.sql`

3. Start Backend:

```bash
cd server
npm install
node app.js
```

4. Open Frontend:

* Open `index.html` in browser

---

## 📸 Screenshots

### 🏠 Home Page
![Home](screenshots/index.png)

### 📅 Events Page
![Events](screenshots/events.png)

### 📝 Booking Page
![Booking](screenshots/booking.png)

### 🛠️ Admin Panel
![Admin](screenshots/admin.png)
![Admin](screenshots/add-event.png)

---

## 👨‍💻 Author

Harshvardhan
CSE (Cybersecurity), Chandigarh University

---

## ⭐ Future Improvements

* User Authentication System
* Payment Integration
* Email Notifications
* Responsive UI
