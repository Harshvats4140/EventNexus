const PDFDocument = require("pdfkit");

const COLORS = {
  ink: "#0f172a",
  slate: "#334155",
  muted: "#64748b",
  border: "#e2e8f0",
  zebra: "#f8fafc",
  headerBg: "#1e293b",
  accent: "#4f46e5",
  success: "#059669",
  warning: "#d97706"
};

const PAGE_MARGIN = 44;
const PAGE_FOOTER_GAP = 76;
const CERTIFICATE_TEMPLATES = new Set([
  "canva_aurora",
  "canva_royal_seal",
  "canva_obsidian",
  "canva_tech_grid",
  "canva_emerald_waves",
  "canva_coral_studio",
  "classic",
  "modern",
  "executive",
  "gold"
]);
const DEFAULT_CERTIFICATE_CONFIG = {
  template: "canva_aurora",
  title: "Certificate of Participation",
  subtitle: "",
  intro: "This certificate is proudly presented to",
  recognition: "for actively participating in",
  orgName: "EventNexus · Powered by Ascent Circle",
  signatoryName: "Event Organizing Committee",
  signatoryTitle: "EventNexus - Powered by Ascent Circle",
  signatory2Name: "",
  signatory2Title: "",
  accentColor: COLORS.accent,
  secondaryColor: "#d97706",
  fontStyle: "sans",
  logoDataUrl: "",
  logoPosition: "center",
  signatureDataUrl: "",
  signatureStyle: "script",
  showSeal: true,
  sealText: "OFFICIAL SEAL",
  showQr: true,
  showOrnaments: true,
  showRibbon: true,
  ribbonText: "VERIFIED ATTENDANCE"
};

function decodeCertImageBuffer(dataUrl) {
  const m = String(dataUrl || "").trim().match(/^data:image\/(png|jpeg|jpg);base64,([A-Za-z0-9+/=]+)$/);
  if (!m) return null;
  try { return Buffer.from(m[2], "base64"); } catch { return null; }
}

function readCertificateConfig(raw) {
  let value = raw;
  if (typeof value === "string") {
    try { value = JSON.parse(value); } catch { value = {}; }
  }
  const config = value && typeof value === "object" ? value : {};
  const cleanText = (input, fallback, maxLength) => {
    const text = String(input ?? "").replace(/[\r\n\t]+/g, " ").trim().slice(0, maxLength);
    return text || fallback;
  };
  const optText = (input, maxLength) =>
    String(input ?? "").replace(/[\r\n\t]+/g, " ").trim().slice(0, maxLength);
  const rawTemplate = String(config.template || "").trim().toLowerCase();
  const accentColor = /^#[0-9a-f]{6}$/i.test(String(config.accentColor || ""))
    ? String(config.accentColor)
    : DEFAULT_CERTIFICATE_CONFIG.accentColor;
  const secondaryColor = /^#[0-9a-f]{6}$/i.test(String(config.secondaryColor || ""))
    ? String(config.secondaryColor)
    : DEFAULT_CERTIFICATE_CONFIG.secondaryColor;
  const fontStyle = ["sans", "serif", "mono"].includes(String(config.fontStyle || "").toLowerCase())
    ? String(config.fontStyle).toLowerCase()
    : "sans";
  const logoPosition = ["center", "left", "right"].includes(String(config.logoPosition || "").toLowerCase())
    ? String(config.logoPosition).toLowerCase()
    : "center";
  const signatureStyle = ["drawn", "script", "none"].includes(String(config.signatureStyle || "").toLowerCase())
    ? String(config.signatureStyle).toLowerCase()
    : "script";
  return {
    template: CERTIFICATE_TEMPLATES.has(rawTemplate) ? rawTemplate : "classic",
    title: cleanText(config.title, DEFAULT_CERTIFICATE_CONFIG.title, 80),
    subtitle: optText(config.subtitle, 100),
    intro: cleanText(config.intro, DEFAULT_CERTIFICATE_CONFIG.intro, 120),
    recognition: cleanText(config.recognition, DEFAULT_CERTIFICATE_CONFIG.recognition, 120),
    orgName: cleanText(config.orgName, DEFAULT_CERTIFICATE_CONFIG.orgName, 90),
    signatoryName: cleanText(config.signatoryName, DEFAULT_CERTIFICATE_CONFIG.signatoryName, 80),
    signatoryTitle: cleanText(config.signatoryTitle, DEFAULT_CERTIFICATE_CONFIG.signatoryTitle, 80),
    signatory2Name: optText(config.signatory2Name, 80),
    signatory2Title: optText(config.signatory2Title, 80),
    accentColor,
    secondaryColor,
    fontStyle,
    logoDataUrl: String(config.logoDataUrl || ""),
    logoPosition,
    signatureDataUrl: String(config.signatureDataUrl || ""),
    signatureStyle,
    showSeal: config.showSeal !== false,
    sealText: cleanText(config.sealText, DEFAULT_CERTIFICATE_CONFIG.sealText, 24),
    showQr: config.showQr !== false,
    showOrnaments: config.showOrnaments !== false,
    showRibbon: config.showRibbon !== false,
    ribbonText: cleanText(config.ribbonText, DEFAULT_CERTIFICATE_CONFIG.ribbonText, 36)
  };
}

function fmtDate(d) {
  if (!d) return "-";
  const raw = String(d).trim();
  const isoDay = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const date = isoDay
    ? new Date(Number(isoDay[1]), Number(isoDay[2]) - 1, Number(isoDay[3]))
    : new Date(d);
  if (Number.isNaN(date.getTime())) return raw;
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

function setPdfHeaders(res, disposition) {
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", disposition);
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
}

function drawSingleLine(doc, value, x, y, width, options = {}) {
  const text = String(value ?? "-");
  const font = options.font || "Helvetica";
  const requestedSize = options.fontSize || 9;
  const minSize = options.minFontSize || Math.min(7, requestedSize);
  doc.save();
  doc.font(font);
  let size = requestedSize;
  doc.fontSize(size);
  while (size > minSize && doc.widthOfString(text) > width) {
    size = Math.max(minSize, size - 0.5);
    doc.fontSize(size);
  }
  let fittedText = text;
  if (doc.widthOfString(fittedText) > width) {
    const suffix = "...";
    while (fittedText.length > 0 && doc.widthOfString(`${fittedText}${suffix}`) > width) {
      fittedText = fittedText.slice(0, -1).trimEnd();
    }
    fittedText = fittedText ? `${fittedText}${suffix}` : suffix;
  }
  doc
    .fontSize(size)
    .fillColor(options.color || COLORS.slate)
    .text(fittedText, x, y, {
      width,
      align: options.align || "left",
      lineBreak: false
    });
  doc.restore();
}

function wrapTextAtWidth(doc, value, width, fontSize) {
  const words = String(value ?? "").trim().split(/\s+/).filter(Boolean);
  const lines = [];
  let line = "";
  doc.fontSize(fontSize);
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (doc.widthOfString(candidate) <= width) {
      line = candidate;
      continue;
    }
    if (line) lines.push(line);
    line = "";
    if (doc.widthOfString(word) <= width) {
      line = word;
      continue;
    }
    let piece = "";
    for (const character of word) {
      if (piece && doc.widthOfString(`${piece}${character}`) > width) {
        lines.push(piece);
        piece = character;
      } else {
        piece += character;
      }
    }
    line = piece;
  }
  if (line) lines.push(line);
  return lines;
}

function drawWrappedFitted(doc, value, x, y, width, maxLines, options = {}) {
  const font = options.font || "Helvetica";
  let size = options.fontSize || 9;
  const minSize = options.minFontSize || 6;
  doc.save();
  doc.font(font);
  let lines = [];
  while (size >= minSize) {
    lines = wrapTextAtWidth(doc, value, width, size);
    if (lines.length <= maxLines) break;
    size = Math.max(minSize, size - 0.5);
    if (size === minSize) {
      lines = wrapTextAtWidth(doc, value, width, size);
      break;
    }
  }
  if (lines.length > maxLines) {
    lines = lines.slice(0, maxLines);
    let last = lines[maxLines - 1];
    while (last && doc.widthOfString(`${last}...`) > width) last = last.slice(0, -1).trimEnd();
    lines[maxLines - 1] = `${last || ""}...`;
  }
  const lineGap = options.lineGap ?? 1;
  lines.forEach((line, index) => {
    doc.font(font).fontSize(size).fillColor(options.color || COLORS.slate).text(line, x, y + index * (size + lineGap), {
      width,
      lineBreak: false
    });
  });
  doc.restore();
  return { fontSize: size, lineCount: lines.length };
}

function drawHeaderBanner(doc, title, subtitle) {
  const pageWidth = doc.page.width;
  const contentWidth = pageWidth - PAGE_MARGIN * 2;
  const timestampWidth = 148;
  const titleWidth = contentWidth - timestampWidth - 20;
  doc.save();
  doc.rect(0, 0, pageWidth, 84).fill(COLORS.ink);
  doc.rect(0, 84, pageWidth, 3).fill(COLORS.accent);

  drawSingleLine(doc, "EVENTNEXUS  |  POWERED BY ASCENT CIRCLE", PAGE_MARGIN, 8, contentWidth, {
    font: "Helvetica-Bold", fontSize: 8, minFontSize: 7, color: "#a5b4fc"
  });
  drawSingleLine(doc, title, PAGE_MARGIN, 25, titleWidth, {
    font: "Helvetica-Bold", fontSize: 17.5, minFontSize: 10, color: "#ffffff"
  });
  drawSingleLine(doc, subtitle, PAGE_MARGIN, 52, titleWidth, {
    font: "Helvetica", fontSize: 9.5, minFontSize: 7.5, color: "#cbd5e1"
  });
  drawSingleLine(doc, `Generated ${fmtDate(new Date())}`, pageWidth - PAGE_MARGIN - timestampWidth, 36, timestampWidth, {
    font: "Helvetica", fontSize: 8.5, minFontSize: 7, color: "#94a3b8", align: "right"
  });
  doc.restore();
  doc.y = 104;
}

function drawKpiRow(doc, items) {
  const startX = PAGE_MARGIN;
  const usableWidth = doc.page.width - PAGE_MARGIN * 2;
  const gap = 10;
  const cardW = (usableWidth - gap * (items.length - 1)) / items.length;
  const cardH = 54;
  const y = doc.y;

  items.forEach((item, idx) => {
    const x = startX + idx * (cardW + gap);
    doc.save();
    doc.roundedRect(x, y, cardW, cardH, 6).fillAndStroke("#ffffff", COLORS.border);
    drawSingleLine(doc, item.label.toUpperCase(), x + 10, y + 9, cardW - 20, {
      font: "Helvetica", fontSize: 8, minFontSize: 6.5, color: COLORS.muted
    });
    drawSingleLine(doc, item.value, x + 10, y + 25, cardW - 20, {
      font: "Helvetica-Bold", fontSize: 17, minFontSize: 11, color: item.color || COLORS.ink
    });
    doc.restore();
  });

  doc.y = y + cardH + 20;
}

function drawSectionHeading(doc, title) {
  if (doc.y > doc.page.height - 145) {
    doc.addPage();
    doc.y = 48;
  }
  const y = doc.y;
  drawSingleLine(doc, title, PAGE_MARGIN, y, doc.page.width - PAGE_MARGIN * 2, {
    font: "Helvetica-Bold", fontSize: 12.5, minFontSize: 9.5, color: COLORS.ink
  });
  doc.y = y + 20;
}

function drawTable(doc, columns, rows) {
  const startX = PAGE_MARGIN;
  const usableWidth = doc.page.width - PAGE_MARGIN * 2;
  const headerH = 26;
  const rowH = 25;

  const totalWeight = columns.reduce((s, c) => s + (c.width || 1), 0);
  const colWidths = columns.map((c) => (usableWidth * (c.width || 1)) / totalWeight);

  function drawHeader(y) {
    doc.save();
    doc.rect(startX, y, usableWidth, headerH).fill(COLORS.headerBg);
    let cx = startX;
    columns.forEach((col, i) => {
      drawSingleLine(doc, col.label.toUpperCase(), cx + 7, y + 8.5, colWidths[i] - 14, {
        font: "Helvetica-Bold",
        fontSize: 8,
        minFontSize: 6.5,
        color: "#ffffff",
        align: col.align || "left"
      });
      cx += colWidths[i];
    });
    doc.restore();
    return y + headerH;
  }

  let y = doc.y;
  if (y + headerH + rowH > doc.page.height - PAGE_FOOTER_GAP) {
    doc.addPage();
    y = 48;
  }
  y = drawHeader(y);

  if (rows.length === 0) {
    doc.save();
    doc.rect(startX, y, usableWidth, 28).fillAndStroke(COLORS.zebra, COLORS.border);
    drawSingleLine(doc, "No records available.", startX + 10, y + 9, usableWidth - 20, {
      font: "Helvetica", fontSize: 9, minFontSize: 7.5, color: COLORS.muted
    });
    doc.restore();
    doc.y = y + 40;
    return;
  }

  rows.forEach((row, idx) => {
    if (y + rowH > doc.page.height - PAGE_FOOTER_GAP) {
      doc.addPage();
      y = 48;
      y = drawHeader(y);
    }

    const isBoldRow = Boolean(row._bold);
    doc.save();
    if (isBoldRow) {
      doc.rect(startX, y, usableWidth, rowH).fill("#eef2ff");
    } else if (idx % 2 === 1) {
      doc.rect(startX, y, usableWidth, rowH).fill(COLORS.zebra);
    }
    doc
      .moveTo(startX, y + rowH)
      .lineTo(startX + usableWidth, y + rowH)
      .strokeColor(COLORS.border)
      .lineWidth(0.5)
      .stroke();

    let cx = startX;
    columns.forEach((col, i) => {
      const val = row[col.key] !== undefined && row[col.key] !== null ? String(row[col.key]) : "-";
      const cellFont = isBoldRow
        ? (col.font === "Courier" ? "Courier-Bold" : "Helvetica-Bold")
        : (col.font || "Helvetica");
      const cellColor = typeof col.colorFn === "function"
        ? col.colorFn(val, row)
        : (isBoldRow ? COLORS.ink : (col.color || COLORS.slate));
      drawSingleLine(doc, val, cx + 7, y + 8, colWidths[i] - 14, {
        font: cellFont,
        fontSize: col.fontSize || 8.5,
        minFontSize: col.minFontSize || 6.5,
        color: cellColor,
        align: col.align || "left"
      });
      cx += colWidths[i];
    });
    doc.restore();
    y += rowH;
  });

  doc.y = y + 18;
}

function statusCellColor(val) {
  if (val === "Checked In") return COLORS.success;
  if (val === "Waitlisted") return COLORS.warning;
  if (val === "Confirmed") return COLORS.accent;
  return COLORS.slate;
}

function drawAlignedFooter(doc, label) {
  const range = doc.bufferedPageRange();
  const leftWidth = doc.page.width - PAGE_MARGIN * 2 - 96;
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    const prevBottom = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;
    const y = doc.page.height - 36;
    doc.save();
    doc
      .moveTo(PAGE_MARGIN, y - 9)
      .lineTo(doc.page.width - PAGE_MARGIN, y - 9)
      .strokeColor(COLORS.border)
      .lineWidth(0.6)
      .stroke();
    doc.restore();
    drawSingleLine(doc, `EventNexus  |  Powered by Ascent Circle  |  ${label}`, PAGE_MARGIN, y, leftWidth, {
      font: "Helvetica", fontSize: 8, minFontSize: 6.5, color: COLORS.muted
    });
    drawSingleLine(doc, `Page ${i + 1} of ${range.count}`, doc.page.width - PAGE_MARGIN - 92, y, 92, {
      font: "Helvetica", fontSize: 8, minFontSize: 7, color: COLORS.muted, align: "right"
    });
    doc.page.margins.bottom = prevBottom;
  }
}

function streamExecutiveReport(res, { events, users, registrations }) {
  const doc = new PDFDocument({ margin: 44, size: "A4", bufferPages: true });
  setPdfHeaders(res, "inline; filename=eventnexus-executive-report.pdf");
  doc.pipe(res);

  const confirmedCount = registrations.filter((r) => r.status !== "waitlisted").length;
  const waitlistCount = registrations.filter((r) => r.status === "waitlisted").length;
  const checkedInCount = registrations.filter((r) => Number(r.checked_in) === 1).length;

  drawHeaderBanner(
    doc,
    "EventNexus - Executive Operations Report",
    "Complete catalog, capacity performance, and verified attendee registry"
  );

  drawKpiRow(doc, [
    { label: "Total Events", value: events.length, color: COLORS.accent },
    { label: "Confirmed Seats", value: confirmedCount, color: COLORS.success },
    { label: "Waitlisted", value: waitlistCount, color: COLORS.warning },
    { label: "Checked In", value: checkedInCount, color: COLORS.ink }
  ]);

  drawSectionHeading(doc, `Events Catalog (${events.length})`);
  drawTable(
    doc,
    [
      { label: "Event Name", key: "event_name", width: 2.2 },
      { label: "Category", key: "category", width: 1.05 },
      { label: "Date", key: "date_fmt", width: 1.2 },
      { label: "Venue", key: "location", width: 1.75 },
      { label: "Capacity", key: "cap_fmt", width: 1.1, align: "right" }
    ],
    events.map((e) => ({
      event_name: e.event_name,
      category: e.category || "General",
      date_fmt: fmtDate(e.event_date),
      location: e.location,
      cap_fmt:
        e.event_type === "limited"
          ? `${e.registered_count || 0} / ${e.max_slots || 0}`
          : `${e.registered_count || 0} (Open)`
    }))
  );

  drawSectionHeading(doc, `Event Registrations (${registrations.length})`);
  drawTable(
    doc,
    [
      { label: "Pass Code", key: "pass_code", width: 2.0, font: "Courier", fontSize: 7.3, minFontSize: 6.0, color: COLORS.ink },
      { label: "Attendee", key: "name", width: 1.35 },
      { label: "Email", key: "email", width: 1.85 },
      { label: "Event", key: "event_name", width: 1.35 },
      { label: "Status", key: "status_fmt", width: 0.95, font: "Helvetica-Bold", colorFn: statusCellColor }
    ],
    registrations.map((r) => ({
      pass_code: r.pass_code || "Unavailable",
      name: r.name,
      email: r.email,
      event_name: r.event_name,
      status_fmt:
        r.status === "waitlisted"
          ? "Waitlisted"
          : Number(r.checked_in) === 1
          ? "Checked In"
          : "Confirmed"
    }))
  );

  drawSectionHeading(doc, `Unique Users Directory (${users.length})`);
  drawTable(
    doc,
    [
      { label: "Name", key: "name", width: 1.55 },
      { label: "Email", key: "email", width: 2.1 },
      { label: "UID", key: "uid", width: 1.15, font: "Courier", fontSize: 7.8, minFontSize: 6.5 },
      { label: "Organization", key: "college", width: 1.65 },
      { label: "Role", key: "user_type_fmt", width: 0.95 }
    ],
    users.map((u) => ({
      ...u,
      user_type_fmt: u.user_type ? String(u.user_type).charAt(0).toUpperCase() + String(u.user_type).slice(1) : "-"
    }))
  );

  drawAlignedFooter(doc, "Executive report");
  doc.end();
}

function streamEventRosterReport(res, { event, registrations }) {
  const doc = new PDFDocument({ margin: 44, size: "A4", bufferPages: true });
  const slug = String(event.event_name || "event")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");

  setPdfHeaders(res, `inline; filename=${slug}-roster.pdf`);
  doc.pipe(res);

  const confirmed = registrations.filter((r) => r.status !== "waitlisted");
  const waitlisted = registrations.filter((r) => r.status === "waitlisted");
  const checkedIn = confirmed.filter((r) => Number(r.checked_in) === 1);
  const checkInPct = confirmed.length > 0 ? Math.round((checkedIn.length / confirmed.length) * 100) : 0;

  drawHeaderBanner(
    doc,
    event.event_name,
    `${fmtDate(event.event_date)} ${event.event_time ? "- " + event.event_time : ""} - ${event.location} - ${event.category || "General"}`
  );

  drawKpiRow(doc, [
    {
      label: "Capacity",
      value: event.event_type === "limited" ? `${confirmed.length}/${event.max_slots}` : `${confirmed.length} (Open)`,
      color: COLORS.accent
    },
    { label: "Confirmed", value: confirmed.length, color: COLORS.success },
    { label: "Waitlisted", value: waitlisted.length, color: COLORS.warning },
    { label: "Check-In Rate", value: `${checkInPct}%`, color: COLORS.ink }
  ]);

  drawSectionHeading(doc, `Attendee Roster (${registrations.length})`);
  drawTable(
    doc,
    [
      { label: "Pass Code", key: "pass_code", width: 2.0, font: "Courier", fontSize: 7.2, minFontSize: 5.9, color: COLORS.ink },
      { label: "Attendee", key: "name", width: 1.35 },
      { label: "UID", key: "uid", width: 1.05, font: "Courier", fontSize: 7.6, minFontSize: 6.2 },
      { label: "Organization", key: "college", width: 1.4 },
      { label: "Phone", key: "phone", width: 1.05 },
      { label: "Status", key: "status_fmt", width: 0.95, font: "Helvetica-Bold", colorFn: statusCellColor }
    ],
    registrations.map((r) => ({
      pass_code: r.pass_code || "Unavailable",
      name: r.name,
      uid: r.uid || "-",
      college: r.college || "-",
      phone: r.phone || "-",
      status_fmt:
        r.status === "waitlisted"
          ? "Waitlisted"
          : Number(r.checked_in) === 1
          ? "Checked In"
          : "Confirmed"
    }))
  );

  drawAlignedFooter(doc, "Event roster");
  doc.end();
}

function drawCertificateSeal(doc, cx, cy, r, primary, secondary, labelText, isDark = false) {
  doc.save();
  // Ribbon tails behind seal
  doc.fillColor(primary);
  doc.polygon([cx - 14, cy + r - 8], [cx - 20, cy + r + 24], [cx - 8, cy + r + 17], [cx - 2, cy + r + 24], [cx - 2, cy + r - 6]).fill();
  doc.fillColor(secondary);
  doc.polygon([cx + 2, cy + r - 6], [cx + 2, cy + r + 24], [cx + 8, cy + r + 17], [cx + 20, cy + r + 24], [cx + 14, cy + r - 8]).fill();
  // Scalloped starburst outer ring
  const spikes = 24;
  const pts = [];
  for (let i = 0; i < spikes * 2; i++) {
    const rad = i % 2 === 0 ? r + 3 : r - 1.5;
    const angle = (i * Math.PI) / spikes;
    pts.push([cx + Math.cos(angle) * rad, cy + Math.sin(angle) * rad]);
  }
  doc.polygon(...pts).fill(secondary);
  doc.circle(cx, cy, r - 4).fill(isDark ? "#0f172a" : "#ffffff");
  doc.lineWidth(1.5).strokeColor(primary).circle(cx, cy, r - 7).stroke();
  // Crisp 5-point vector star inside seal (no Unicode glyph fallback!)
  const starPts = [];
  const sy = cy - 13;
  for (let i = 0; i < 10; i++) {
    const sr = i % 2 === 0 ? 5.2 : 2.3;
    const sa = -Math.PI / 2 + (i * Math.PI) / 5;
    starPts.push([cx + Math.cos(sa) * sr, sy + Math.sin(sa) * sr]);
  }
  doc.polygon(...starPts).fill(secondary);
  drawSingleLine(doc, String(labelText || "VERIFIED").toUpperCase(), cx - (r - 8), cy - 2, (r - 8) * 2, {
    font: "Helvetica-Bold", fontSize: 6.4, minFontSize: 5, color: isDark ? "#f8fafc" : "#0f172a", align: "center"
  });
  drawSingleLine(doc, String(new Date().getFullYear()), cx - (r - 8), cy + 8, (r - 8) * 2, {
    font: "Helvetica-Bold", fontSize: 6.5, minFontSize: 5.5, color: primary, align: "center"
  });
  doc.restore();
}

function getCertFontSet(fontStyle, template) {
  if (fontStyle === "serif" || template === "canva_royal_seal" || template === "gold") {
    return { bold: "Times-Bold", regular: "Times-Roman", italic: "Times-Italic" };
  }
  if (fontStyle === "mono" || template === "canva_tech_grid") {
    return { bold: "Helvetica-Bold", regular: "Helvetica", italic: "Courier-Oblique" };
  }
  return { bold: "Helvetica-Bold", regular: "Helvetica", italic: "Helvetica-Oblique" };
}

function streamCertificatePdf(res, { attendee, event, registration }) {
  const doc = new PDFDocument({ size: "A4", layout: "landscape", margin: 0 });
  const config = readCertificateConfig(event.certificate_config_json);
  const slug = String(attendee.name || "attendee")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");

  setPdfHeaders(res, `inline; filename=eventnexus-certificate-${slug}.pdf`);
  doc.pipe(res);

  const W = doc.page.width;
  const H = doc.page.height;
  const tpl = config.template || "canva_aurora";
  const accent = config.accentColor || COLORS.accent;
  const secondary = config.secondaryColor || "#d97706";
  const fonts = getCertFontSet(config.fontStyle, tpl);
  const isDark = tpl === "canva_obsidian" || tpl === "executive" || tpl === "canva_tech_grid";
  const isLeftAligned = tpl === "modern" || tpl === "canva_coral_studio";
  const verifiedText = config.ribbonText || (Number(registration.checked_in) === 1 ? "VERIFIED ATTENDANCE" : "CONFIRMED PARTICIPANT");
  const passCodeStr = String(registration.pass_code || `EVR-${registration.reg_id}`);
  const eventMetaLine = `Held on ${fmtDate(event.event_date)} at ${event.location || "Campus Venue"}${event.category ? ` • ${event.category}` : ""}`;

  // Palette by template
  const theme = {
    bg: isDark ? (tpl === "canva_tech_grid" ? "#0b1120" : "#0f172a") : (tpl === "canva_royal_seal" || tpl === "gold" ? "#fffdf6" : tpl === "canva_coral_studio" ? "#fffaf5" : tpl === "canva_emerald_waves" ? "#f7fdf9" : "#fafafe"),
    ink: isDark ? "#ffffff" : "#0f172a",
    nameInk: isDark ? "#ffffff" : (tpl === "canva_royal_seal" || tpl === "gold" ? "#1c1917" : "#1e1b4b"),
    body: isDark ? "#cbd5e1" : "#475569",
    muted: isDark ? "#94a3b8" : "#64748b",
    line: isDark ? "#475569" : "#cbd5e1"
  };

  // 1. Canvas Background & Template Architecture (8 Canva-grade layouts)
  doc.rect(0, 0, W, H).fill(theme.bg);

  if (tpl === "canva_aurora") {
    // Diagonal geometric corner polygons + soft floating circles
    if (config.showOrnaments) {
      doc.save();
      doc.polygon([0, 0], [220, 0], [0, 175]).fill(accent);
      doc.polygon([0, 0], [160, 0], [0, 120]).fillOpacity(0.35).fill("#ffffff");
      doc.fillOpacity(1).polygon([W, H], [W - 230, H], [W, H - 175]).fill(accent);
      doc.polygon([W, H], [W - 140, H], [W, H - 105]).fill(secondary);
      doc.fillOpacity(0.12).circle(W - 95, 95, 62).fill(accent);
      doc.fillOpacity(0.14).circle(92, H - 90, 48).fill(secondary);
      doc.restore();
    }
    doc.lineWidth(2).strokeColor(accent).rect(26, 26, W - 52, H - 52).stroke();
    doc.lineWidth(0.8).strokeColor(secondary).rect(34, 34, W - 68, H - 68).stroke();
  } else if (tpl === "canva_royal_seal" || tpl === "gold") {
    const goldA = secondary || "#b45309";
    doc.lineWidth(6).strokeColor(goldA).rect(22, 22, W - 44, H - 44).stroke();
    doc.lineWidth(1.2).strokeColor(accent).rect(34, 34, W - 68, H - 68).stroke();
    if (config.showOrnaments) {
      [[22, 22], [W - 42, 22], [22, H - 42], [W - 42, H - 42]].forEach(([cx, cy]) => {
        doc.rect(cx, cy, 20, 20).fill(goldA);
        doc.rect(cx + 5, cy + 5, 10, 10).fill("#fffdf6");
      });
      doc.rect(W / 2 - 140, 22, 280, 10).fill(accent);
    }
  } else if (tpl === "canva_obsidian" || tpl === "executive") {
    doc.lineWidth(2.5).strokeColor(secondary).rect(22, 22, W - 44, H - 44).stroke();
    doc.lineWidth(0.9).strokeColor("#334155").rect(34, 34, W - 68, H - 68).stroke();
    if (config.showOrnaments) {
      doc.rect(34, 34, W - 68, 7).fill(accent);
      doc.rect(34, H - 41, W - 68, 7).fill(secondary);
      // Gold corner brackets
      doc.save().lineWidth(4).strokeColor(secondary);
      doc.moveTo(22, 68).lineTo(22, 22).lineTo(68, 22).stroke();
      doc.moveTo(W - 68, 22).lineTo(W - 22, 22).lineTo(W - 22, 68).stroke();
      doc.moveTo(22, H - 68).lineTo(22, H - 22).lineTo(68, H - 22).stroke();
      doc.moveTo(W - 68, H - 22).lineTo(W - 22, H - 22).lineTo(W - 22, H - 68).stroke();
      doc.restore();
    }
  } else if (tpl === "canva_tech_grid") {
    // Subtle engineering dot-grid + glowing accent pillars
    if (config.showOrnaments) {
      doc.save().fillColor("#1e293b");
      for (let gx = 40; gx < W - 30; gx += 28) {
        for (let gy = 40; gy < H - 30; gy += 28) {
          doc.circle(gx, gy, 1).fill();
        }
      }
      doc.restore();
      doc.rect(0, 0, 14, H).fill(accent);
      doc.rect(W - 14, 0, 14, H).fill(secondary);
    }
    doc.lineWidth(1.5).strokeColor(accent).rect(28, 24, W - 56, H - 48).stroke();
  } else if (tpl === "canva_emerald_waves") {
    if (config.showOrnaments) {
      doc.save();
      doc.polygon([0, 0], [W, 0], [W, 44], [0, 82]).fill(accent);
      doc.polygon([0, H], [W, H], [W, H - 72], [0, H - 34]).fill(accent);
      doc.fillOpacity(0.22).polygon([0, 0], [W, 0], [W, 66], [0, 102]).fill(secondary);
      doc.restore();
    }
    doc.lineWidth(1.2).strokeColor(accent).rect(26, 26, W - 52, H - 52).stroke();
  } else if (tpl === "canva_coral_studio") {
    // Editorial right geometric art block + warm canvas
    if (config.showOrnaments) {
      doc.rect(0, 0, 18, H).fill(accent);
      doc.save().fillOpacity(0.14).circle(W - 70, 90, 95).fill(accent).restore();
      doc.save().fillOpacity(0.18).circle(W - 55, H - 80, 75).fill(secondary).restore();
    }
    doc.lineWidth(1).strokeColor("#e7e5e4").rect(32, 22, W - 54, H - 44).stroke();
  } else if (tpl === "modern") {
    doc.rect(0, 0, 26, H).fill(accent);
    doc.rect(26, 0, 4, H).fill("#e2e8f0");
    doc.lineWidth(1).strokeColor("#e2e8f0").rect(42, 24, W - 66, H - 48).stroke();
  } else {
    // Classic
    doc.lineWidth(6).strokeColor("#1e1b4b").rect(24, 24, W - 48, H - 48).stroke();
    doc.lineWidth(1.5).strokeColor(accent).rect(34, 34, W - 68, H - 68).stroke();
    doc.rect(34, 34, W - 68, 10).fill(accent);
  }

  // 2. Organization Logo (uploaded PNG/JPEG)
  const logoBuf = decodeCertImageBuffer(config.logoDataUrl);
  let topOffset = 62;
  if (logoBuf) {
    try {
      const logoH = 44;
      const logoW = 130;
      const logoX = isLeftAligned
        ? 74
        : config.logoPosition === "left"
        ? 62
        : config.logoPosition === "right"
        ? W - 62 - logoW
        : (W - logoW) / 2;
      doc.image(logoBuf, logoX, 46, { fit: [logoW, logoH], align: isLeftAligned ? "left" : config.logoPosition === "left" ? "left" : config.logoPosition === "right" ? "right" : "center", valign: "center" });
      if (isLeftAligned || config.logoPosition === "center") topOffset = 100;
    } catch { /* ignore unreadable image */ }
  }

  // 3. Main Certificate Typography
  const lx = isLeftAligned ? 74 : 64;
  const lw = isLeftAligned ? W - 150 : W - 128;
  const align = isLeftAligned ? "left" : "center";

  drawSingleLine(doc, String(config.orgName || "EVENTNEXUS • ASCENT CIRCLE").toUpperCase(), lx, topOffset, lw, {
    font: fonts.bold, fontSize: 10.5, minFontSize: 8, color: accent, align
  });

  const titleY = topOffset + 24;
  drawSingleLine(doc, isLeftAligned ? config.title : config.title.toUpperCase(), lx, titleY, lw, {
    font: fonts.bold, fontSize: 31, minFontSize: 17, color: theme.ink, align
  });

  const subY = titleY + 38;
  if (config.subtitle) {
    drawSingleLine(doc, config.subtitle, lx, subY, lw, {
      font: fonts.italic, fontSize: 12, minFontSize: 8.5, color: secondary, align
    });
  }

  const divY = config.subtitle ? subY + 18 : titleY + 42;
  if (isLeftAligned) {
    doc.rect(lx, divY, 108, 3).fill(accent);
  } else {
    doc.rect(W / 2 - 95, divY, 190, 2.5).fill(accent);
  }

  const introY = divY + 18;
  drawSingleLine(doc, config.intro, lx, introY, lw, {
    font: fonts.italic, fontSize: 13, minFontSize: 9, color: theme.body, align
  });

  const nameY = introY + 24;
  drawSingleLine(doc, attendee.name || "Participant", lx, nameY, lw, {
    font: fonts.bold, fontSize: 31, minFontSize: 17, color: theme.nameInk, align
  });

  let nextY = nameY + 40;
  if (attendee.college) {
    drawSingleLine(doc, `${attendee.college}${attendee.uid ? `  •  ID: ${attendee.uid}` : ""}`, lx, nextY, lw, {
      font: fonts.regular, fontSize: 11.5, minFontSize: 8, color: theme.muted, align
    });
    nextY += 24;
  } else {
    nextY += 8;
  }

  drawSingleLine(doc, config.recognition, lx, nextY, lw, {
    font: fonts.italic, fontSize: 12.5, minFontSize: 9, color: theme.body, align
  });
  drawSingleLine(doc, event.event_name || "Event", lx, nextY + 22, lw, {
    font: fonts.bold, fontSize: 21, minFontSize: 13, color: accent, align
  });
  drawSingleLine(doc, eventMetaLine, lx, nextY + 50, lw, {
    font: fonts.regular, fontSize: 11.5, minFontSize: 8, color: theme.muted, align
  });

  // 4. Attendance Ribbon Pill
  if (config.showRibbon) {
    const pillW = 204;
    const pillX = isLeftAligned ? lx : W / 2 - pillW / 2;
    const pillY = nextY + 76;
    doc.roundedRect(pillX, pillY, pillW, 22, 11).fill(isDark ? "#1e293b" : "#ecfdf5");
    if (isDark) doc.lineWidth(1).strokeColor(accent).roundedRect(pillX, pillY, pillW, 22, 11).stroke();
    drawSingleLine(doc, verifiedText.toUpperCase(), pillX, pillY + 6.5, pillW, {
      font: "Helvetica-Bold", fontSize: 8.8, minFontSize: 7, color: isDark ? "#34d399" : "#059669", align: "center"
    });
  }

  // 5. Decorative Official Seal Medallion
  if (config.showSeal) {
    const sealX = isLeftAligned ? W - 115 : W - 112;
    const sealY = isLeftAligned ? 148 : 138;
    drawCertificateSeal(doc, sealX, sealY, 34, accent, secondary, config.sealText, isDark);
  }

  // 6. Signature Row (Primary Signatory + Optional 2nd Signatory + Verification QR/Code)
  const sigY = H - 104;
  const sigBuf = decodeCertImageBuffer(config.signatureDataUrl);
  const hasSig2 = Boolean(config.signatory2Name);

  // Primary signatory
  const sig1X = 78;
  const sig1W = hasSig2 ? 175 : 200;
  if (config.signatureStyle === "drawn" && sigBuf) {
    try {
      doc.image(sigBuf, sig1X + 20, sigY - 40, { fit: [sig1W - 40, 36], align: "center", valign: "bottom" });
    } catch {}
  } else if (config.signatureStyle === "script") {
    drawSingleLine(doc, config.signatoryName, sig1X, sigY - 26, sig1W, {
      font: "Times-Italic", fontSize: 17, minFontSize: 11, color: accent, align: "center"
    });
  }
  doc.moveTo(sig1X, sigY).lineTo(sig1X + sig1W, sigY).strokeColor(theme.line).lineWidth(1).stroke();
  drawSingleLine(doc, config.signatoryName, sig1X, sigY + 7, sig1W, {
    font: fonts.bold, fontSize: 10.5, minFontSize: 8, color: theme.ink, align: "center"
  });
  drawSingleLine(doc, config.signatoryTitle, sig1X, sigY + 22, sig1W, {
    font: fonts.regular, fontSize: 8.8, minFontSize: 7, color: theme.muted, align: "center"
  });

  // Optional 2nd signatory (centered)
  if (hasSig2) {
    const sig2W = 175;
    const sig2X = (W - sig2W) / 2 - (config.showQr ? 26 : 0);
    if (config.signatureStyle !== "none") {
      drawSingleLine(doc, config.signatory2Name, sig2X, sigY - 26, sig2W, {
        font: "Times-Italic", fontSize: 16, minFontSize: 10, color: secondary, align: "center"
      });
    }
    doc.moveTo(sig2X, sigY).lineTo(sig2X + sig2W, sigY).strokeColor(theme.line).lineWidth(1).stroke();
    drawSingleLine(doc, config.signatory2Name, sig2X, sigY + 7, sig2W, {
      font: fonts.bold, fontSize: 10.5, minFontSize: 8, color: theme.ink, align: "center"
    });
    if (config.signatory2Title) {
      drawSingleLine(doc, config.signatory2Title, sig2X, sigY + 22, sig2W, {
        font: fonts.regular, fontSize: 8.8, minFontSize: 7, color: theme.muted, align: "center"
      });
    }
  }

  // Verification Code + Optional Scannable QR Code (bottom-right)
  const qrSize = config.showQr ? 54 : 0;
  const verW = 188;
  const verX = W - 78 - verW - (config.showQr ? qrSize + 14 : 0);
  doc.moveTo(verX, sigY).lineTo(verX + verW, sigY).strokeColor(theme.line).lineWidth(1).stroke();
  drawSingleLine(doc, passCodeStr, verX, sigY - 15, verW, {
    font: "Courier-Bold", fontSize: 8.8, minFontSize: 6.5, color: theme.ink, align: "center"
  });
  drawSingleLine(doc, "Verification Code", verX, sigY + 7, verW, {
    font: fonts.bold, fontSize: 10, minFontSize: 8, color: theme.ink, align: "center"
  });
  drawSingleLine(doc, `Issued ${fmtDate(new Date())}`, verX, sigY + 22, verW, {
    font: fonts.regular, fontSize: 8.8, minFontSize: 7, color: theme.muted, align: "center"
  });

  if (config.showQr) {
    drawMiniQrInPdf(doc, passCodeStr, W - 74 - qrSize, sigY - 22, qrSize);
  }

  doc.end();
}

function drawMiniQrInPdf(doc, text, x, y, boxSize) {
  // Reuse our zero-dependency ISO QR matrix encoder from frontend/js/qr.js!
  const path = require("path");
  const qrMod = (() => {
    const prev = global.EventNexusQR;
    require(path.join(__dirname, "../frontend/js/qr.js"));
    return global.EventNexusQR || prev;
  })();

  if (!qrMod || !qrMod.encodeQRMatrix) return;
  const grid = qrMod.encodeQRMatrix(String(text));
  const n = grid.length;
  const cell = boxSize / n;
  doc.save();
  doc.rect(x - 3, y - 3, boxSize + 6, boxSize + 6).fill("#ffffff");
  doc.fillColor("#09090b");
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (grid[r][c] === 1) {
        doc.rect(x + c * cell, y + r * cell, cell + 0.15, cell + 0.15).fill();
      }
    }
  }
  doc.restore();
}

function streamBadgesPdf(res, { event, registrations }) {
  const doc = new PDFDocument({ size: "A4", margin: 28 });
  const slug = String(event.event_name || "event")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");

  setPdfHeaders(res, `inline; filename=eventnexus-badges-${slug}.pdf`);
  doc.pipe(res);

  const list = (registrations || []).filter((r) => r.status !== "waitlisted");
  if (list.length === 0) {
    drawHeaderBanner(doc, event.event_name || "Name badges", "Attendee badges");
    const boxW = doc.page.width - PAGE_MARGIN * 2;
    doc.roundedRect(PAGE_MARGIN, 132, boxW, 88, 8).fillAndStroke("#ffffff", COLORS.border);
    drawSingleLine(doc, "No confirmed attendees to print yet.", PAGE_MARGIN + 14, 166, boxW - 28, {
      font: "Helvetica-Bold", fontSize: 13, minFontSize: 10, color: COLORS.ink, align: "center"
    });
    doc.end();
    return;
  }

  const cols = 2;
  const rows = 3;
  const perPage = cols * rows;
  const marginX = 32;
  const marginY = 30;
  const gapX = 18;
  const gapY = 18;
  const badgeW = (doc.page.width - marginX * 2 - gapX) / cols;
  const badgeH = (doc.page.height - marginY * 2 - gapY * 2) / rows;

  list.forEach((att, idx) => {
    const slot = idx % perPage;
    if (idx > 0 && slot === 0) doc.addPage();

    const col = slot % cols;
    const row = Math.floor(slot / cols);
    const x = marginX + col * (badgeW + gapX);
    const y = marginY + row * (badgeH + gapY);

    doc.save();
    // Dashed cut border
    doc.dash(4, { space: 3 }).lineWidth(0.8).strokeColor("#94a3b8").roundedRect(x, y, badgeW, badgeH, 10).stroke();
    doc.undash();

    // Header band
    doc.roundedRect(x, y, badgeW, 52, 10).fill("#1e1b4b");
    doc.rect(x, y + 40, badgeW, 12).fill("#1e1b4b");
    // Lanyard punch hole
    doc.circle(x + badgeW / 2, y + 12, 4.5).fill("#ffffff");

    drawSingleLine(doc, "EVENTNEXUS  |  ASCENT CIRCLE", x + 12, y + 23, badgeW - 24, {
      font: "Helvetica-Bold", fontSize: 7.2, minFontSize: 6, color: "#c7d2fe", align: "center"
    });
    drawSingleLine(doc, event.event_name || "Event", x + 12, y + 35, badgeW - 24, {
      font: "Helvetica-Bold", fontSize: 10, minFontSize: 6.5, color: "#ffffff", align: "center"
    });

    // Attendee Name & Org
    drawSingleLine(doc, att.name || "Attendee", x + 14, y + 66, badgeW - 28, {
      font: "Helvetica-Bold", fontSize: 16, minFontSize: 9, color: "#0f172a", align: "center"
    });
    drawSingleLine(doc, att.college || "Participant", x + 14, y + 88, badgeW - 28, {
      font: "Helvetica", fontSize: 9.5, minFontSize: 7, color: "#64748b", align: "center"
    });

    // Role pill
    const roleLabel = att.user_type === "professional" ? "PROFESSIONAL" : "STUDENT";
    const pillW = 96;
    doc.roundedRect(x + (badgeW - pillW) / 2, y + 106, pillW, 17, 8).fill(att.user_type === "professional" ? "#eff6ff" : "#eef2ff");
    drawSingleLine(doc, roleLabel, x + (badgeW - pillW) / 2, y + 111, pillW, {
      font: "Helvetica-Bold", fontSize: 7.8, minFontSize: 6.5, color: "#4f46e5", align: "center"
    });

    // QR Code centered
    const qrSize = 78;
    drawMiniQrInPdf(doc, att.pass_code || `EVR-${att.reg_id}`, x + (badgeW - qrSize) / 2, y + 134, qrSize);

    // Pass Code footer
    drawSingleLine(doc, att.pass_code || "", x + 12, y + badgeH - 22, badgeW - 24, {
      font: "Courier-Bold", fontSize: 8.2, minFontSize: 6.2, color: "#334155", align: "center"
    });
    doc.restore();
  });

  doc.end();
}

function drawParticipantIdCard(doc, x, y, width, height, { attendee, event, registration }) {
  const accentColor = "#4f46e5";
  const headerHeight = 34;
  const qrSize = Math.min(72, height - headerHeight - 18);
  const qrX = x + width - qrSize - 11;
  const qrY = y + headerHeight + 8;
  const textX = x + 11;
  const textWidth = Math.max(80, qrX - textX - 8);

  doc.save();
  doc.roundedRect(x, y, width, height, 8).fillAndStroke("#ffffff", COLORS.border);
  doc.roundedRect(x, y, width, headerHeight, 8).fill(accentColor);
  doc.rect(x, y + headerHeight - 8, width, 8).fill(accentColor);
  drawSingleLine(doc, "EVENTNEXUS  |  POWERED BY ASCENT CIRCLE", textX, y + 7, width - 22, {
    font: "Helvetica-Bold", fontSize: 8, minFontSize: 6, color: "#ffffff"
  });
  drawSingleLine(doc, event.event_name || "Event", textX, y + 20, width - 22, {
    font: "Helvetica", fontSize: 7.5, minFontSize: 6, color: "#e0e7ff"
  });

  drawMiniQrInPdf(doc, registration.pass_code || `EVR-${registration.reg_id}`, qrX, qrY, qrSize);
  drawWrappedFitted(doc, attendee.name || "Participant", textX, y + headerHeight + 7, textWidth, 3, {
    font: "Helvetica-Bold", fontSize: 10, minFontSize: 6.5, color: COLORS.ink, lineGap: 1
  });
  drawWrappedFitted(doc, attendee.college || "Community participant", textX, y + headerHeight + 43, textWidth, 2, {
    font: "Helvetica", fontSize: 7.5, minFontSize: 6, color: COLORS.slate, lineGap: 1
  });
  drawSingleLine(doc, `${attendee.user_type === "professional" ? "Professional" : "Student"}${attendee.uid ? `  |  ID: ${attendee.uid}` : ""}`, textX, y + headerHeight + 66, textWidth, {
    font: "Helvetica", fontSize: 7.5, minFontSize: 6, color: COLORS.muted
  });
  drawSingleLine(doc, registration.pass_code || `EVR-${registration.reg_id}`, textX, y + height - 15, textWidth, {
    font: "Helvetica-Bold", fontSize: 7, minFontSize: 5.5, color: COLORS.ink
  });
  doc.restore();
}

function streamParticipantIdCardPdf(res, { attendee, event, registration }) {
  const width = 243;
  const height = 153;
  const doc = new PDFDocument({ size: [width, height], margin: 0 });
  const slug = String(attendee.name || "participant")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");
  setPdfHeaders(res, `inline; filename=eventnexus-participant-id-${slug}.pdf`);
  doc.pipe(res);
  drawParticipantIdCard(doc, 0, 0, width, height, { attendee, event, registration });
  doc.end();
}

function streamParticipantIdCardsPdf(res, { event, registrations }) {
  const doc = new PDFDocument({ size: "A4", margin: 0 });
  const slug = String(event.event_name || "event")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");
  setPdfHeaders(res, `inline; filename=eventnexus-participant-id-cards-${slug}.pdf`);
  doc.pipe(res);

  const list = (registrations || []).filter((row) => row.status !== "waitlisted");
  if (list.length === 0) {
    drawHeaderBanner(doc, event.event_name || "Participant ID cards", "EventNexus - Powered by Ascent Circle");
    drawSingleLine(doc, "No confirmed participants to print yet.", PAGE_MARGIN, 150, doc.page.width - PAGE_MARGIN * 2, {
      font: "Helvetica-Bold", fontSize: 14, minFontSize: 11, color: COLORS.ink, align: "center"
    });
    doc.end();
    return;
  }

  const cardWidth = 243;
  const cardHeight = 153;
  const gapX = 18;
  const gapY = 18;
  const columns = 2;
  const rows = 4;
  const perPage = columns * rows;
  const startX = (doc.page.width - (columns * cardWidth + (columns - 1) * gapX)) / 2;
  const startY = (doc.page.height - (rows * cardHeight + (rows - 1) * gapY)) / 2;

  list.forEach((registration, index) => {
    const slot = index % perPage;
    if (index > 0 && slot === 0) doc.addPage();
    const x = startX + (slot % columns) * (cardWidth + gapX);
    const y = startY + Math.floor(slot / columns) * (cardHeight + gapY);
    drawParticipantIdCard(doc, x, y, cardWidth, cardHeight, {
      attendee: registration,
      event,
      registration
    });
  });
  doc.end();
}

function streamInvoicePdf(res, { attendee, event, registration }) {
  const doc = new PDFDocument({ size: "A4", margin: PAGE_MARGIN, bufferPages: true });
  const invNum = `INV-${String(registration.reg_id || 1).padStart(6, "0")}`;

  setPdfHeaders(res, `inline; filename=eventnexus-${invNum.toLowerCase()}.pdf`);
  doc.pipe(res);

  drawHeaderBanner(
    doc,
    `Payment Receipt & Tax Invoice (${invNum})`,
    "EventNexus - Powered by Ascent Circle"
  );

  const feePaid = Number(registration.fee_amount || 0);
  const discount = Number(registration.discount_amount || 0);
  const subtotal = feePaid + discount;
  const isPaid = registration.payment_status === "paid" || feePaid === 0;

  const billX = PAGE_MARGIN;
  const billY = doc.y;
  const billW = doc.page.width - PAGE_MARGIN * 2;
  const billColumnW = (billW - 36) / 2;
  doc.roundedRect(billX, billY, billW, 58, 6).fillAndStroke("#ffffff", COLORS.border);
  drawSingleLine(doc, "BILLED TO", billX + 12, billY + 9, billW - 24, {
    font: "Helvetica-Bold", fontSize: 8, minFontSize: 7, color: COLORS.muted
  });
  drawSingleLine(doc, attendee.name || "Attendee", billX + 12, billY + 23, billColumnW, {
    font: "Helvetica-Bold", fontSize: 10.5, minFontSize: 8, color: COLORS.ink
  });
  drawSingleLine(doc, attendee.email || "", billX + 24 + billColumnW, billY + 23, billColumnW, {
    font: "Helvetica", fontSize: 9.5, minFontSize: 7, color: COLORS.slate
  });
  if (attendee.college) {
    drawSingleLine(doc, `${attendee.college}${attendee.uid ? ` - ID: ${attendee.uid}` : ""}`, billX + 12, billY + 42, billW - 24, {
      font: "Helvetica", fontSize: 8.5, minFontSize: 7, color: COLORS.muted
    });
  }
  doc.y = billY + 74;

  drawKpiRow(doc, [
    { label: "Invoice #", value: invNum, color: COLORS.ink },
    { label: "Payment Status", value: isPaid ? "PAID" : "PENDING", color: isPaid ? COLORS.success : COLORS.warning },
    { label: "Method", value: String(registration.gateway_provider || registration.payment_method || (feePaid === 0 ? "Free" : "Desk")).toUpperCase(), color: COLORS.accent },
    { label: "Total Payable", value: `INR ${feePaid.toFixed(2)}`, color: COLORS.ink }
  ]);

  drawSectionHeading(doc, "Itemized Summary");
  drawTable(
    doc,
    [
      { label: "Description", key: "desc", width: 2.9 },
      { label: "Pass Code", key: "code", width: 2.0, font: "Courier", fontSize: 7.4, minFontSize: 6.0, color: COLORS.ink },
      { label: "Amount (INR)", key: "amt", width: 1.2, align: "right" }
    ],
    [
      { desc: `${event.event_name} (${fmtDate(event.event_date)})`, code: registration.pass_code || "-", amt: subtotal.toFixed(2) },
      ...(discount > 0
        ? [{ desc: `Promo Discount (${registration.promo_code || "PROMO"})`, code: "DISCOUNT", amt: `-${discount.toFixed(2)}` }]
        : []),
      { desc: "Net Payable Total", code: isPaid ? "SETTLED" : "DUE", amt: feePaid.toFixed(2), _bold: true }
    ]
  );

  if (registration.payment_reference || registration.gateway_payment_id) {
    drawSingleLine(doc, `Payment reference: ${registration.gateway_payment_id || registration.payment_reference}`, PAGE_MARGIN, doc.y, doc.page.width - PAGE_MARGIN * 2, {
      font: "Helvetica", fontSize: 9, minFontSize: 7.5, color: COLORS.muted
    });
    doc.y += 18;
  }

  drawSingleLine(
    doc,
    "This is a computer-generated receipt issued by EventNexus (Powered by Ascent Circle).",
    PAGE_MARGIN,
    doc.y + 8,
    doc.page.width - PAGE_MARGIN * 2,
    { font: "Helvetica", fontSize: 8.5, minFontSize: 7, color: COLORS.muted }
  );

  drawAlignedFooter(doc, "Payment receipt");
  doc.end();
}

module.exports = {
  streamExecutiveReport,
  streamEventRosterReport,
  streamCertificatePdf,
  streamBadgesPdf,
  streamParticipantIdCardPdf,
  streamParticipantIdCardsPdf,
  streamInvoicePdf
};
