/**
 * Vercel Serverless Function Entrypoint for EventNexus (Powered by Ascent Circle)
 * Handles all /api/* endpoints and dynamic /c/:slug workspace portals.
 */
let appModule = null;
let loadError = null;

try {
  appModule = require("../server/app");
} catch (err) {
  loadError = err;
  console.error("[vercel] Failed to boot EventNexus server module:", err.message);
}

module.exports = async function handler(req, res) {
  if (loadError || !appModule) {
    res.statusCode = 500;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(
      JSON.stringify({
        success: false,
        error: "Server configuration is incomplete. Check required environment variables in Vercel Project Settings."
      })
    );
    return;
  }

  try {
    await appModule.ensureReady();
  } catch (err) {
    console.error("[vercel] Database initialization failed:", err.message);
    res.statusCode = 503;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(
      JSON.stringify({
        success: false,
        error: "Database is temporarily unavailable. Check DATABASE_URL / DB_SSL settings in Vercel."
      })
    );
    return;
  }

  return appModule.app(req, res);
};
