const zlib = require("zlib");

const COMPRESSIBLE_RE = /^(text\/|application\/(json|javascript|xml|manifest\+json)|image\/svg\+xml)/i;

function shouldCompress(contentType, acceptEncoding) {
  if (!acceptEncoding || !/\bgzip\b/i.test(String(acceptEncoding))) return false;
  if (!contentType) return false;
  return COMPRESSIBLE_RE.test(String(contentType).split(";")[0].trim());
}

/**
 * Lightweight zero-dependency Gzip compression middleware for Express.
 * Compresses JSON, HTML, CSS, JS, and SVG responses >= 1KB; streams PDFs/binaries untouched.
 */
function gzipMiddleware(req, res, next) {
  if (req.method === "HEAD") return next();
  const acceptEncoding = req.headers["accept-encoding"] || "";
  if (!/\bgzip\b/i.test(acceptEncoding)) return next();

  const origSend = res.send.bind(res);
  res.send = function compressedSend(body) {
    if (res.headersSent || res.getHeader("Content-Encoding")) {
      return origSend(body);
    }

    const ct = res.getHeader("Content-Type") || (typeof body === "string" ? "text/html" : "");
    if (!shouldCompress(ct, acceptEncoding)) {
      return origSend(body);
    }

    const buf = Buffer.isBuffer(body) ? body : Buffer.from(String(body ?? ""), "utf8");
    if (buf.length < 1024) {
      return origSend(body);
    }

    try {
      const zipped = zlib.gzipSync(buf, { level: 6 });
      res.setHeader("Content-Encoding", "gzip");
      res.setHeader("Vary", "Accept-Encoding");
      res.setHeader("Content-Length", zipped.length);
      return origSend(zipped);
    } catch {
      return origSend(body);
    }
  };

  next();
}

module.exports = { gzipMiddleware, shouldCompress };
