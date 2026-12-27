<div align="center">

<table><tr><td align="center" bgcolor="#070b1d">
<img src="frontend/eventnexus-logo.png" alt="EventNexus — Discover. Register. Experience." width="880" />
</td></tr></table>

<br/>

![Powered by Ascent Circle](https://img.shields.io/badge/Powered_by-Ascent_Circle-4F46E5?style=for-the-badge)

[![Node.js](https://img.shields.io/badge/Node.js-20%2B-339933?style=for-the-badge&logo=node.js&logoColor=white)](https://nodejs.org)
[![Express](https://img.shields.io/badge/Express-4.x-09090B?style=for-the-badge&logo=express&logoColor=white)](https://expressjs.com)
[![MySQL](https://img.shields.io/badge/MySQL-8.0_ACID-4479A1?style=for-the-badge&logo=mysql&logoColor=white)](https://www.mysql.com)
[![Docker](https://img.shields.io/badge/Docker-Deploy_Ready-2496ED?style=for-the-badge&logo=docker&logoColor=white)](Dockerfile)
[![QR Passes](https://img.shields.io/badge/QR_Check--In-Offline_ISO-4F46E5?style=for-the-badge)](frontend/js/qr.js)
[![PDF Reports](https://img.shields.io/badge/PDFKit-Executive_Reports-7C3AED?style=for-the-badge)](server/pdfReport.js)

<p><strong>EventNexus</strong> — Discover. Register. Experience.<br/>
Event operations SaaS for campus and community organizers &bull; Powered by <strong>Ascent Circle</strong>.</p>

<p align="center">
  <a href="#flagship-features"><strong>Features</strong></a> &nbsp;•&nbsp;
  <a href="#3d-system-architecture"><strong>Architecture</strong></a> &nbsp;•&nbsp;
  <a href="#quick-start"><strong>Quick Start</strong></a> &nbsp;•&nbsp;
  <a href="#deploy-anywhere"><strong>Deploy</strong></a> &nbsp;•&nbsp;
  <a href="#api-reference"><strong>API</strong></a> &nbsp;•&nbsp;
  <a href="#environment-variables"><strong>Config</strong></a>
</p>

</div>

---

<div align="center">

![EventNexus 3D event operations product tour](assets/hero-3d.svg)

</div>

## Flagship Features

<div align="center">

![EventNexus 3D Floating Feature Cards](assets/features-3d.svg)

</div>

| Module | What Ships Out of the Box |
| :--- | :--- |
| **Public Discovery Portal** | Instant search, category & capacity filters, sorting, **Grid + Interactive Monthly Calendar** toggle, light/dark themes, live seat meters, and average star ratings. |
| **Self-Service Workspaces** | Organizers create an isolated workspace, set its public name, tagline, logo and accent, then share a dedicated `/c/slug` event portal. |
| **Free Workspace Plan** | Workspace portals, events, teammate access, analytics, custom domains, exports, and attendee features are available without a SaaS subscription charge. |
| **Workspace Operations** | Secure 48-hour teammate invitations, owner-managed access, guided setup, uploaded logos, editable portal links, DNS-verified custom domains, and workspace-scoped exports. |
| **Workspace Analytics** | Event page visits, registrations, visit-to-registration ratio, attendance, ticket revenue, daily trends, and UTM/referrer source reporting. |
| **Self-Service Attendee Hub** | **Find My Pass** by private random pass code, offline ISO/IEC 18004 QR pass display, one-click `.ics` calendar export, verified attendee reviews, and self-service cancellation with email confirmation and automatic waitlist promotion. |
| **Transactional Checkout** | MySQL `SELECT ... FOR UPDATE` row-level seat locks, live **Promo / Coupon Code** validation & redemption caps, automatic waitlist queueing when full, and printable QR Digital Passes. |
| **Live Camera QR Desk** | Built-in **Camera QR Scanner** (`getUserMedia` + `BarcodeDetector`) with animated laser viewfinder, audio verification chimes, express manual check-in, and **Bulk Check-In All** per event. |
| **Organizer SaaS Console** | Signed `scrypt` + HMAC-SHA256 `HttpOnly` auth, **Revenue Collected vs Pending** KPIs, **14-Day Registration Trend** chart, audience & rating mix, 1-click **Event Clone**, offline payment tracking, announcements + SMTP broadcast, `Ctrl+K` Command Palette, pagination, and an **Activity Audit Log**. |
| **Executive Reporting** | Branded **Executive PDF** and **Per-Event Roster PDF** tables with KPI summary cards and page footers, plus one-click CSV exports for events, rosters, and filtered CRM directories. |

---

## 3D System Architecture

<div align="center">

![EventNexus 3D Isometric System Architecture](assets/architecture-3d.svg)

</div>

<details>
<summary><strong>📂 View Repository Structure</strong></summary>

```text
.
├── assets/                  # Animated 3D product tour, feature & architecture SVGs
├── Dockerfile               # Non-root Node 24 Alpine container + /api/health probe
├── docker-compose.yml       # Full stack: EventNexus app + MySQL 8.0 + named volume
├── render.yaml              # One-click Render Blueprint manifest
├── railway.json             # Railway Dockerfile + healthcheck manifest
├── database/
│   ├── schema.sql           # Complete MySQL schema (7 relational tables)
│   ├── migrate.sql          # Upgrade script for pre-existing databases
│   └── queries.sql          # Analytical SQL reference queries
├── frontend/
│   ├── index.html           # Discovery Portal, Monthly Calendar & Pass Manager
│   ├── events.html          # Event Details, Organizer Updates & Verified Reviews
│   ├── booking.html         # Promo Checkout, Waitlist & Scannable QR Pass
│   ├── admin.html           # Workspace-scoped event organizer console
│   ├── platform-admin.html  # Super-admin console for platform-wide management
│   ├── eventnexus-logo.png  # Official transparent calendar-ticket logo lockup
│   ├── favicon.svg          # Compact calendar-ticket app icon
│   ├── brand-mark.svg       # Calendar-ticket emblem for compact surfaces
│   ├── css/styles.css       # Light/Dark SaaS token design system
│   └── js/
│       ├── qr.js            # Zero-dependency ISO/IEC 18004 QR SVG encoder
│       └── script.js        # Unified application logic
└── server/
    ├── app.js               # Hardened Express API, rate limiters & graceful drain
    ├── db.js                # MySQL pool, DATABASE_URL/TLS & zero-touch auto-migrate
    ├── mailer.js            # Optional SMTP confirmations, receipts & broadcasts
    ├── pdfReport.js         # Branded PDFKit executive & roster table generator
    └── .env.example         # Production environment template
```

</details>

<details>
<summary><strong>🗄️ View Relational Database Schema (7 Tables)</strong></summary>

- **`users`** — Unique attendee profiles (`email` unique, `uid`, `college`, `phone`, `user_type`).
- **`events`** — Schedules (`event_date`, `event_time`), `category`, `cover_url`, `event_type` (`limited`/`unlimited`), `max_slots`, and `fee`.
- **`registrations`** — Transactional seat ledger with `status` (`confirmed`/`waitlisted`), unique cryptographically random pass codes, `checked_in`/`checked_in_at`, `promo_code`, `discount_amount`, and offline `payment_status`/`payment_method`/`payment_reference`/`paid_at`.
- **`promo_codes`** — Global or event-scoped percentage discounts with `max_uses`, atomic `used_count`, `active` toggle, and `expires_at`.
- **`announcements`** — Live organizer event updates displayed on event pages and optionally emailed via SMTP.
- **`reviews`** — Verified attendee 1–5 star ratings and comments (1 per attendee per event).
- **`audit_logs`** — Organizer activity trail across console logins, event CRUD, check-ins, payments, promos, and cancellations.

</details>

---

## Quick Start

### 1. Configure Environment
```bash
cp server/.env.example server/.env
```
Set your MySQL credentials, `ADMIN_PASSWORD`, and a strong random `AUTH_SECRET` inside `server/.env`.

### 2. Install & Launch
```bash
cd server
npm install
npm start
```

> **Zero-Touch Bootstrap:** On startup, EventNexus automatically creates any missing tables and columns in your MySQL database and serves both the API and frontend at `http://localhost:2000`.

- **Public Portal:** `http://localhost:2000/`
- **Event Organizer Console:** `http://localhost:2000/admin.html` (workspace-scoped event operations)
- **Platform Admin:** `http://localhost:2000/platform-admin.html` (super-admin control across workspaces, organizers, events, attendees, support, and activity)
- **Deep Health Probe:** `http://localhost:2000/api/health`

---

## Deploy Anywhere

### Option 1 — Docker Compose (VPS / Self-Hosted)
Spin up both EventNexus and MySQL 8.0 with persistent storage and healthchecks in a single command:

```bash
export DB_ROOT_PASSWORD="strong_root_password"
export DB_PASSWORD="strong_db_password"
export ADMIN_PASSWORD="strong_admin_password"
export AUTH_SECRET="$(openssl rand -hex 32)"

docker compose up -d --build
```

### Option 2 — Railway (Auto-Detected)
1. Create a new Railway project from this repository and attach a **MySQL** service.
2. Railway automatically uses [`railway.json`](railway.json) and [`Dockerfile`](Dockerfile).
3. Add these variables to the web service:
   - `NODE_ENV=production`
   - `DATABASE_URL=${{MySQL.MYSQL_URL}}`
   - `ADMIN_PASSWORD=<strong-password>`
   - `AUTH_SECRET=<64-char-random-hex>`

### Option 3 — Render (Blueprint)
1. Create a **New Blueprint Instance** in Render — [`render.yaml`](render.yaml) is pre-configured.
2. Connect any managed MySQL database (Aiven, TiDB Cloud, PlanetScale, DigitalOcean) via `DATABASE_URL` with `DB_SSL=true`.
3. Set `ADMIN_PASSWORD` (`AUTH_SECRET` is auto-generated).

---

## API Reference

<details>
<summary><strong>Explore Public & Protected REST Endpoints</strong></summary>

| Access | Method | Endpoint | Description |
| :---: | :---: | :--- | :--- |
| Public | `GET` | `/api/health` | Deep MySQL connectivity + uptime probe |
| Public | `GET` | `/api/events` & `/api/events/:id` | Events catalog with live counts & average ratings |
| Public | `POST` | `/api/events/:id/view` | Privacy-light daily event view counter for workspace conversion reporting |
| Public | `POST` | `/api/promo-codes/validate` | Live promo code validation & discount preview |
| Public | `POST` | `/api/register` | Transactional booking with seat lock, promo & waitlist |
| Public | `GET` | `/api/my-passes` | Lookup a pass by its private random code |
| Public | `POST` | `/api/my-passes/cancel` | Self-service cancellation + waitlist auto-promotion |
| Public | `GET/POST` | `/api/events/:id/reviews` | List or submit verified attendee star reviews |
| Public | `GET` | `/api/events/:id/announcements` | Live organizer updates for an event |
| Auth | `POST/GET` | `/api/admin/login`, `/me`, `/logout` | Signed `HttpOnly` session cookie, same-origin write checks, and server-validated staff roles |
| Admin | `POST/PUT/DELETE` | `/api/add-event`, `/update-event/:id`, `/delete-event/:id` | Event lifecycle management |
| Admin | `GET` | `/api/all-data` | Full CRM directory (payments, promos, check-ins) |
| Organizer | `GET/PATCH` | `/api/workspace` | Update workspace branding and retrieve its public portal link |
| Organizer | `PUT/DELETE` | `/api/workspace/logo` | Store or remove a PNG, JPEG, or WebP workspace logo |
| Organizer | `GET/POST/PATCH/DELETE` | `/api/workspace/team`, `/invitations`, `/domain`, `/slug` | Tenant-scoped team roles, expiring invites, domain verification, and public link management |
| Organizer | `GET` | `/api/workspace/analytics`, `/api/workspace/export` | Workspace-only performance metrics and downloadable JSON snapshot |
| Admin | `PATCH/POST` | `/api/registrations/:id/check-in`, `/check-in-by-code`, `/bulk-check-in` | Individual, QR/code, and bulk check-in |
| Admin | `PUT/DELETE` | `/api/registrations/:id/payment`, `/registrations/:id` | Record offline payment or cancel + promote waitlist |
| Admin | `CRUD` | `/api/promo-codes`, `/api/announcements`, `/api/audit-logs` | Promo engine, email broadcasts & audit trail |
| Admin | `GET` | `/api/report`, `/api/report/:eventId` | Branded Executive & Per-Event PDF reports |

</details>

---

## Environment Variables

| Variable | Required | Description |
| :--- | :---: | :--- |
| `NODE_ENV` | Prod | Set `production` to enforce HSTS, Secure cookies, and static asset caching |
| `PORT` | No | HTTP port (default `2000`) |
| `DATABASE_URL` / `MYSQL_URL` | Cloud | Full `mysql://user:pass@host:port/db` connection URI |
| `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME` | Local | Individual MySQL credentials (used when `DATABASE_URL` is unset) |
| `DB_SSL` | Cloud | Set `true` for TLS-required managed MySQL databases |
| `DB_POOL_LIMIT`, `DB_QUEUE_LIMIT` | No | Database connection count and bounded request queue (defaults `10` and `100`) |
| `TRUST_PROXY` | No | Set `true` only when traffic always passes through one trusted reverse proxy |
| `PUBLIC_APP_URL` | Stripe | Canonical HTTPS site origin used for production checkout redirects and reminder links |
| `CUSTOM_DOMAIN_TARGET` | No | Optional CNAME destination displayed when workspaces configure a custom portal domain |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` | No | Enable verified Razorpay checkout |
| `STRIPE_SECRET_KEY`, `STRIPE_PUBLISHABLE_KEY` | No | Enable verified Stripe Checkout |
| `ADMIN_PASSWORD` | Yes | Organizer Console sign-in password |
| `AUTH_SECRET` | Yes | 64-character random hex secret used to sign the `HttpOnly` session cookie and protect reset-code hashes |
| `CORS_ORIGINS` | No | Comma-separated allowed origins for split frontend/backend hosting |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `EMAIL_FROM` | No | Optional SMTP credentials for transactional emails & announcements |

### Workspace Data & Backups

Workspace owners can download an authenticated JSON snapshot containing workspace settings, events, registrations, payment records, and team roster. EventNexus keeps no payment secrets in this export. For full recovery, enable scheduled backups on the managed MySQL service or take encrypted `mysqldump` snapshots of the application database; keep those backups outside the app container and periodically verify that a snapshot can be restored.

---

<div align="center">

![EventNexus 3D Animated Aurora Footer](assets/wave-footer.svg)

<p align="center"><sub><strong>EventNexus</strong> &mdash; Powered by <strong>Ascent Circle</strong></sub></p>

</div>
