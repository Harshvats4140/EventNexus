#!/usr/bin/env node
/**
 * EventNexus Production Pre-Flight Check (Powered by Ascent Circle)
 * Verifies Node runtime, JS syntax, JSON configs, static assets, Linux MySQL schema casing,
 * and optional environment security readiness before deploying.
 */
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const ROOT = path.resolve(__dirname, "..");
const errors = [];
const warnings = [];

function ok(msg) {
  console.log(`  [OK]   ${msg}`);
}
function warn(msg) {
  warnings.push(msg);
  console.log(`  [WARN] ${msg}`);
}
function fail(msg) {
  errors.push(msg);
  console.log(`  [FAIL] ${msg}`);
}

console.log("\nEventNexus — Production Deployment Pre-Flight Check\n");

// 1. Node.js Version
const major = Number(process.versions.node.split(".")[0]);
if (major >= 20) ok(`Node.js runtime v${process.versions.node} (>= 20 required)`);
else fail(`Node.js v${process.versions.node} is too old; Node >= 20 is required.`);

// 2. Required files & static assets
const requiredFiles = [
  "Dockerfile",
  "docker-compose.yml",
  ".dockerignore",
  "render.yaml",
  "railway.json",
  "vercel.json",
  "api/index.js",
  "ecosystem.config.cjs",
  ".env.example",
  "server/.env.example",
  "database/schema.sql",
  "frontend/index.html",
  "frontend/login.html",
  "frontend/my-events.html",
  "frontend/events.html",
  "frontend/booking.html",
  "frontend/admin.html",
  "frontend/css/styles.css",
  "frontend/manifest.json",
  "frontend/sw.js",
  "frontend/robots.txt",
  "frontend/eventnexus-logo.png",
  "frontend/eventnexus-logo-light.png",
  "frontend/favicon.svg"
];

let missingAssets = 0;
for (const rel of requiredFiles) {
  if (!fs.existsSync(path.join(ROOT, rel))) {
    fail(`Missing required deploy file: ${rel}`);
    missingAssets++;
  }
}
if (missingAssets === 0) ok(`All ${requiredFiles.length} required deployment & frontend assets present`);

// 3. JSON files
for (const rel of ["package.json", "server/package.json", "frontend/manifest.json", "railway.json", "vercel.json"]) {
  try {
    JSON.parse(fs.readFileSync(path.join(ROOT, rel), "utf8"));
    ok(`Valid JSON: ${rel}`);
  } catch (err) {
    fail(`Invalid JSON in ${rel}: ${err.message}`);
  }
}

// 4. JavaScript syntax checks
const jsFiles = [
  "api/index.js",
  ...fs.readdirSync(path.join(ROOT, "server")).filter((f) => f.endsWith(".js")).map((f) => path.join("server", f)),
  ...fs.readdirSync(path.join(ROOT, "frontend/js")).filter((f) => f.endsWith(".js")).map((f) => path.join("frontend/js", f)),
  "frontend/sw.js",
  "scripts/preflight.js",
  "scripts/seed.js"
];

let syntaxErrors = 0;
for (const rel of jsFiles) {
  try {
    execFileSync(process.execPath, ["--check", path.join(ROOT, rel)], { stdio: "pipe" });
  } catch (err) {
    syntaxErrors++;
    fail(`Syntax error in ${rel}: ${err.stderr?.toString() || err.message}`);
  }
}
if (syntaxErrors === 0) ok(`Passed JS syntax checks across ${jsFiles.length} backend, frontend & script files`);

// 5. Linux MySQL schema casing consistency check
const schemaSql = fs.readFileSync(path.join(ROOT, "database/schema.sql"), "utf8");
const pascalTables = [...schemaSql.matchAll(/CREATE TABLE IF NOT EXISTS\s+([A-Za-z0-9_]+)/g)]
  .map((m) => m[1])
  .filter((name) => name !== name.toLowerCase());
const pascalRefs = [...schemaSql.matchAll(/REFERENCES\s+([A-Za-z0-9_]+)\s*\(/g)]
  .map((m) => m[1])
  .filter((name) => name !== name.toLowerCase());

if (pascalTables.length === 0 && pascalRefs.length === 0) {
  ok("database/schema.sql uses 100% lowercase snake_case tables (Linux MySQL 8 safe)");
} else {
  fail(`Mixed-case SQL identifiers found: tables=[${pascalTables.join(",")}] refs=[${pascalRefs.join(",")}]`);
}

// 6. Optional local/prod env readiness check
const envPath = path.join(ROOT, "server/.env");
if (fs.existsSync(envPath)) {
  const envText = fs.readFileSync(envPath, "utf8");
  const getVal = (key) => {
    const m = envText.match(new RegExp(`^${key}=(.*)$`, "m"));
    return m ? m[1].trim().replace(/^["']|["']$/g, "") : "";
  };
  const adminPw = getVal("ADMIN_PASSWORD");
  const authSec = getVal("AUTH_SECRET");
  if (adminPw.length >= 12 && !/^(replace|change|your_|admin123)/i.test(adminPw)) {
    ok("server/.env ADMIN_PASSWORD meets production length (>= 12 chars)");
  } else {
    warn("server/.env ADMIN_PASSWORD is short or placeholder — set >= 12 strong chars in production.");
  }
  if (Buffer.byteLength(authSec, "utf8") >= 32 && !/^(replace|change|your_)/i.test(authSec)) {
    ok("server/.env AUTH_SECRET meets production entropy (>= 32 bytes)");
  } else {
    warn("server/.env AUTH_SECRET is short or placeholder — generate 64-char hex for production.");
  }
} else {
  warn("server/.env not present locally (expected in CI/Docker where env vars are injected).");
}

console.log(`\nSummary: ${errors.length} error(s), ${warnings.length} warning(s).`);
if (errors.length > 0) {
  process.exit(1);
}
console.log("EventNexus is ready for deployment.\n");
