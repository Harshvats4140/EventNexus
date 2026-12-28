# Deploying EventNexus on Vercel

EventNexus is pre-configured for **Vercel** with:
- **Global Edge CDN** serving `frontend/` static assets & clean page routes (`/login`, `/my-events`, `/admin`, `/events`, `/booking`, etc.)
- **Serverless Express API** at `api/index.js` handling `/api/*` and dynamic `/c/:slug` organizer workspaces
- **Automatic MySQL schema bootstrap** (`ensureSchemaUpgrades()`) on first cold start
- **Daily Vercel Cron** at `/api/cron/reminders` (compatible with both Hobby Free and Pro plans)

## 1. Provision a Managed MySQL 8 Database
Vercel does not host MySQL directly. Create a free/managed MySQL 8 database on any of these providers and copy its `mysql://` connection URL:
- **TiDB Cloud Serverless** (free tier, MySQL 8 compatible, TLS auto-detected)
- **Aiven for MySQL** (free tier, TLS auto-detected)
- **Railway MySQL** or **PlanetScale**

## 2. Import Repo into Vercel
1. Go to https://vercel.com/new and import `Harshvats4140/mysql-dbms-project`.
2. Keep **Framework Preset** as `Other` and **Root Directory** as `./` (`vercel.json` configures `outputDirectory: "frontend"` and `api/index.js` automatically).

## 3. Set Environment Variables in Vercel Project Settings
Add these under **Settings → Environment Variables** (Production & Preview):

| Variable | Required | Example / Notes |
|---|---|---|
| `DATABASE_URL` | **Yes** | `mysql://user:pass@host:4000/event_management` |
| `DB_SSL` | Recommended | `true` (auto-enabled for TiDB Cloud, Aiven, PlanetScale, RDS, Azure) |
| `ADMIN_EMAIL` | **Yes** | `ascentcircle.official@gmail.com` |
| `ADMIN_PASSWORD` | **Yes** | Strong unique password (**12+ characters**) |
| `AUTH_SECRET` | **Yes** | 64-char hex (`node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`) |
| `UPI_PAYMENT_ID` | Optional | `harshvats4140@oksbi` (default) |
| `PUBLIC_APP_URL` | Optional | `https://your-project.vercel.app` (or custom domain) |
| `CRON_SECRET` | Optional | Random secret used by Vercel Cron to authorize `/api/cron/reminders` |
| `SMTP_HOST` / `SMTP_USER` / `SMTP_PASSWORD` / `EMAIL_FROM` | Optional | Enable email confirmations, password reset codes & reminders |

## 4. Deploy & Verify
Click **Deploy**. Once live, verify:
- `https://your-project.vercel.app/` — Public discovery portal
- `https://your-project.vercel.app/api/health` — Should return `{"status":"ok","db":"connected"}`
- `https://your-project.vercel.app/login` — Role-selection Participant / Organizer sign-in
- `https://your-project.vercel.app/my-events` — Participant Registered Events portal
- Sign in as `ascentcircle.official@gmail.com` to access **Platform Admin** and verify organizer signups.
