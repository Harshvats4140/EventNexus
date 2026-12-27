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

function fmtDate(d) {
  if (!d) return "-";
  const date = new Date(d);
  if (Number.isNaN(date.getTime())) return String(d);
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

function drawHeaderBanner(doc, title, subtitle) {
  const pageWidth = doc.page.width;
  doc.save();
  doc.rect(0, 0, pageWidth, 84).fill(COLORS.ink);
  doc.rect(0, 84, pageWidth, 3).fill(COLORS.accent);

  doc.fillColor("#ffffff").font("Helvetica-Bold").fontSize(19).text(title, 44, 24);
  doc.fillColor("#cbd5e1").font("Helvetica").fontSize(9.5).text(subtitle, 44, 50);

  doc
    .fillColor("#94a3b8")
    .font("Helvetica")
    .fontSize(8.5)
    .text(`Generated ${new Date().toLocaleString()}`, pageWidth - 220, 34, {
      width: 176,
      align: "right"
    });
  doc.restore();
  doc.y = 104;
}

function drawKpiRow(doc, items) {
  const startX = 44;
  const usableWidth = doc.page.width - 88;
  const gap = 10;
  const cardW = (usableWidth - gap * (items.length - 1)) / items.length;
  const cardH = 54;
  const y = doc.y;

  items.forEach((item, idx) => {
    const x = startX + idx * (cardW + gap);
    doc.save();
    doc.roundedRect(x, y, cardW, cardH, 6).fillAndStroke("#ffffff", COLORS.border);
    doc.fillColor(COLORS.muted).font("Helvetica").fontSize(8).text(item.label.toUpperCase(), x + 10, y + 10, {
      width: cardW - 20
    });
    doc
      .fillColor(item.color || COLORS.ink)
      .font("Helvetica-Bold")
      .fontSize(17)
      .text(String(item.value), x + 10, y + 25, { width: cardW - 20 });
    doc.restore();
  });

  doc.y = y + cardH + 20;
}

function drawSectionHeading(doc, title) {
  if (doc.y > doc.page.height - 120) {
    doc.addPage();
    doc.y = 48;
  }
  doc.fillColor(COLORS.ink).font("Helvetica-Bold").fontSize(12.5).text(title, 44, doc.y);
  doc.moveDown(0.45);
}

function drawTable(doc, columns, rows) {
  const startX = 44;
  const usableWidth = doc.page.width - 88;
  const headerH = 24;
  const rowH = 22;

  const totalWeight = columns.reduce((s, c) => s + (c.width || 1), 0);
  const colWidths = columns.map((c) => (usableWidth * (c.width || 1)) / totalWeight);

  function drawHeader(y) {
    doc.save();
    doc.rect(startX, y, usableWidth, headerH).fill(COLORS.headerBg);
    let cx = startX;
    columns.forEach((col, i) => {
      doc
        .fillColor("#ffffff")
        .font("Helvetica-Bold")
        .fontSize(8.2)
        .text(col.label.toUpperCase(), cx + 7, y + 8, {
          width: colWidths[i] - 14,
          ellipsis: true,
          lineBreak: false
        });
      cx += colWidths[i];
    });
    doc.restore();
    return y + headerH;
  }

  let y = doc.y;
  if (y + headerH + rowH > doc.page.height - 54) {
    doc.addPage();
    y = 48;
  }
  y = drawHeader(y);

  if (rows.length === 0) {
    doc.save();
    doc.rect(startX, y, usableWidth, 28).fillAndStroke(COLORS.zebra, COLORS.border);
    doc
      .fillColor(COLORS.muted)
      .font("Helvetica")
      .fontSize(9)
      .text("No records available.", startX + 10, y + 9);
    doc.restore();
    doc.y = y + 40;
    return;
  }

  rows.forEach((row, idx) => {
    if (y + rowH > doc.page.height - 54) {
      doc.addPage();
      y = 48;
      y = drawHeader(y);
    }

    doc.save();
    if (idx % 2 === 1) {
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
      doc
        .fillColor(COLORS.slate)
        .font("Helvetica")
        .fontSize(8.5)
        .text(val, cx + 7, y + 7, {
          width: colWidths[i] - 14,
          ellipsis: true,
          lineBreak: false
        });
      cx += colWidths[i];
    });
    doc.restore();
    y += rowH;
  });

  doc.y = y + 18;
}

function addPageFooters(doc) {
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    doc
      .fillColor(COLORS.muted)
      .font("Helvetica")
      .fontSize(8)
      .text(
        `EventNexus • Powered by Ascent Circle — Confidential Operations Report`,
        44,
        doc.page.height - 32,
        { lineBreak: false }
      );
    doc
      .fillColor(COLORS.muted)
      .font("Helvetica")
      .fontSize(8)
      .text(
        `Page ${i + 1} of ${range.count}`,
        doc.page.width - 140,
        doc.page.height - 32,
        { width: 96, align: "right", lineBreak: false }
      );
  }
}

function streamExecutiveReport(res, { events, users, registrations }) {
  const doc = new PDFDocument({ margin: 44, size: "A4", bufferPages: true });
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", "inline; filename=eventnexus-executive-report.pdf");
  doc.pipe(res);

  const confirmedCount = registrations.filter((r) => r.status !== "waitlisted").length;
  const waitlistCount = registrations.filter((r) => r.status === "waitlisted").length;
  const checkedInCount = registrations.filter((r) => Number(r.checked_in) === 1).length;

  drawHeaderBanner(
    doc,
    "EventNexus — Executive Operations Report",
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
      { label: "Event Name", key: "event_name", width: 2.3 },
      { label: "Category", key: "category", width: 1.1 },
      { label: "Date", key: "date_fmt", width: 1.1 },
      { label: "Venue", key: "location", width: 1.8 },
      { label: "Capacity", key: "cap_fmt", width: 1.2 }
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
      { label: "Pass Code", key: "pass_code", width: 1.0 },
      { label: "Attendee", key: "name", width: 1.6 },
      { label: "Email", key: "email", width: 2.0 },
      { label: "Event", key: "event_name", width: 1.8 },
      { label: "Status", key: "status_fmt", width: 1.1 }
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
      { label: "Name", key: "name", width: 1.6 },
      { label: "Email", key: "email", width: 2.0 },
      { label: "UID", key: "uid", width: 1.1 },
      { label: "Organization", key: "college", width: 1.7 },
      { label: "Role", key: "user_type", width: 0.9 }
    ],
    users
  );

  addPageFooters(doc);
  doc.end();
}

function streamEventRosterReport(res, { event, registrations }) {
  const doc = new PDFDocument({ margin: 44, size: "A4", bufferPages: true });
  const slug = String(event.event_name || "event")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");

  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `inline; filename=${slug}-roster.pdf`);
  doc.pipe(res);

  const confirmed = registrations.filter((r) => r.status !== "waitlisted");
  const waitlisted = registrations.filter((r) => r.status === "waitlisted");
  const checkedIn = confirmed.filter((r) => Number(r.checked_in) === 1);
  const checkInPct = confirmed.length > 0 ? Math.round((checkedIn.length / confirmed.length) * 100) : 0;

  drawHeaderBanner(
    doc,
    event.event_name,
    `${fmtDate(event.event_date)} ${event.event_time ? "• " + event.event_time : ""} • ${event.location} • ${event.category || "General"}`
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
      { label: "Pass Code", key: "pass_code", width: 1.0 },
      { label: "Attendee", key: "name", width: 1.5 },
      { label: "UID", key: "uid", width: 1.0 },
      { label: "Organization", key: "college", width: 1.6 },
      { label: "Phone", key: "phone", width: 1.1 },
      { label: "Status", key: "status_fmt", width: 1.1 }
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

  addPageFooters(doc);
  doc.end();
}

function streamCertificatePdf(res, { attendee, event, registration }) {
  const doc = new PDFDocument({ size: "A4", layout: "landscape", margin: 36 });
  const slug = String(attendee.name || "attendee")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");

  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `inline; filename=eventnexus-certificate-${slug}.pdf`);
  doc.pipe(res);

  const W = doc.page.width;
  const H = doc.page.height;

  // Crisp parchment-white card with deep indigo & gold frame
  doc.rect(0, 0, W, H).fill("#fafafe");
  doc.lineWidth(6).strokeColor("#1e1b4b").rect(24, 24, W - 48, H - 48).stroke();
  doc.lineWidth(1.5).strokeColor("#4f46e5").rect(34, 34, W - 68, H - 68).stroke();

  // Top accent bar
  doc.rect(34, 34, W - 68, 10).fill("#4f46e5");

  // Brand Eyebrow
  doc
    .fillColor("#4f46e5")
    .font("Helvetica-Bold")
    .fontSize(12)
    .text("EVENTNEXUS  •  POWERED BY ASCENT CIRCLE", 0, 74, { align: "center", width: W });

  // Main Certificate Heading
  doc
    .fillColor("#0f172a")
    .font("Helvetica-Bold")
    .fontSize(34)
    .text("CERTIFICATE OF PARTICIPATION", 0, 106, { align: "center", width: W });

  // Gold divider
  doc.rect(W / 2 - 90, 152, 180, 2.5).fill("#d97706");

  doc
    .fillColor("#475569")
    .font("Helvetica")
    .fontSize(13)
    .text("This certificate is proudly presented to", 0, 178, { align: "center", width: W });

  // Attendee Name
  doc
    .fillColor("#1e1b4b")
    .font("Helvetica-Bold")
    .fontSize(30)
    .text(String(attendee.name || "Participant"), 60, 206, { align: "center", width: W - 120 });

  if (attendee.college) {
    doc
      .fillColor("#64748b")
      .font("Helvetica")
      .fontSize(12)
      .text(`${attendee.college}${attendee.uid ? `  •  ID: ${attendee.uid}` : ""}`, 60, 248, {
        align: "center",
        width: W - 120
      });
  }

  doc
    .fillColor("#334155")
    .font("Helvetica")
    .fontSize(13)
    .text("for actively participating in", 0, 282, { align: "center", width: W });

  // Event Name
  doc
    .fillColor("#4f46e5")
    .font("Helvetica-Bold")
    .fontSize(22)
    .text(String(event.event_name || "Event"), 64, 308, { align: "center", width: W - 128 });

  // Event Date & Location
  doc
    .fillColor("#475569")
    .font("Helvetica")
    .fontSize(12)
    .text(
      `Held on ${fmtDate(event.event_date)} at ${event.location || "Campus Venue"}${
        event.category ? `  •  ${event.category}` : ""
      }`,
      64,
      344,
      { align: "center", width: W - 128 }
    );

  // Verified Attendance Pill
  const verifiedText = Number(registration.checked_in) === 1 ? "VERIFIED ATTENDANCE" : "CONFIRMED PARTICIPANT";
  const pillW = 190;
  doc.roundedRect(W / 2 - pillW / 2, 382, pillW, 24, 12).fill("#ecfdf5");
  doc
    .fillColor("#059669")
    .font("Helvetica-Bold")
    .fontSize(9.5)
    .text(verifiedText, W / 2 - pillW / 2, 389, { align: "center", width: pillW });

  // Signature & Verification Footer
  const sigY = H - 118;
  doc.moveTo(96, sigY).lineTo(286, sigY).strokeColor("#94a3b8").lineWidth(1).stroke();
  doc.fillColor("#0f172a").font("Helvetica-Bold").fontSize(11).text("Event Organizing Committee", 96, sigY + 8, { width: 190, align: "center" });
  doc.fillColor("#64748b").font("Helvetica").fontSize(9.5).text("EventNexus • Ascent Circle", 96, sigY + 24, { width: 190, align: "center" });

  doc.moveTo(W - 286, sigY).lineTo(W - 96, sigY).strokeColor("#94a3b8").lineWidth(1).stroke();
  doc
    .fillColor("#0f172a")
    .font("Helvetica-Bold")
    .fontSize(10.5)
    .text(String(registration.pass_code || `EVR-${registration.reg_id}`), W - 286, sigY - 16, { width: 190, align: "center" });
  doc.fillColor("#0f172a").font("Helvetica-Bold").fontSize(11).text("Verification Code", W - 286, sigY + 8, { width: 190, align: "center" });
  doc.fillColor("#64748b").font("Helvetica").fontSize(9.5).text(`Issued ${fmtDate(new Date())}`, W - 286, sigY + 24, { width: 190, align: "center" });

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

  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `inline; filename=eventnexus-badges-${slug}.pdf`);
  doc.pipe(res);

  const confirmed = (registrations || []).filter((r) => r.status !== "waitlisted");
  const list = confirmed.length > 0 ? confirmed : [{ name: "Sample Attendee", college: "Ascent Circle", user_type: "student", pass_code: "EVR-SAMPLE001" }];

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

    doc.fillColor("#c7d2fe").font("Helvetica-Bold").fontSize(7.5).text("EVENTNEXUS • ASCENT CIRCLE", x + 12, y + 23, { width: badgeW - 24, align: "center" });
    doc.fillColor("#ffffff").font("Helvetica-Bold").fontSize(10).text(String(event.event_name || "Event"), x + 12, y + 35, { width: badgeW - 24, align: "center", ellipsis: true, lineBreak: false });

    // Attendee Name & Org
    doc.fillColor("#0f172a").font("Helvetica-Bold").fontSize(16).text(String(att.name || "Attendee"), x + 14, y + 66, { width: badgeW - 28, align: "center", ellipsis: true, lineBreak: false });
    doc.fillColor("#64748b").font("Helvetica").fontSize(9.5).text(String(att.college || "Participant"), x + 14, y + 88, { width: badgeW - 28, align: "center", ellipsis: true, lineBreak: false });

    // Role pill
    const roleLabel = att.user_type === "professional" ? "PROFESSIONAL" : "STUDENT";
    const pillW = 92;
    doc.roundedRect(x + (badgeW - pillW) / 2, y + 106, pillW, 17, 8).fill(att.user_type === "professional" ? "#eff6ff" : "#eef2ff");
    doc.fillColor("#4f46e5").font("Helvetica-Bold").fontSize(8).text(roleLabel, x + (badgeW - pillW) / 2, y + 111, { width: pillW, align: "center" });

    // QR Code centered
    const qrSize = 72;
    drawMiniQrInPdf(doc, att.pass_code || `EVR-${att.reg_id}`, x + (badgeW - qrSize) / 2, y + 134, qrSize);

    // Pass Code footer
    doc.fillColor("#334155").font("Helvetica-Bold").fontSize(8.5).text(String(att.pass_code || ""), x + 12, y + badgeH - 22, { width: badgeW - 24, align: "center" });
    doc.restore();
  });

  doc.end();
}

function streamInvoicePdf(res, { attendee, event, registration }) {
  const doc = new PDFDocument({ size: "A4", margin: 44 });
  const invNum = `INV-${String(registration.reg_id || 1).padStart(6, "0")}`;

  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `inline; filename=eventnexus-${invNum.toLowerCase()}.pdf`);
  doc.pipe(res);

  drawHeaderBanner(
    doc,
    `Payment Receipt & Tax Invoice (${invNum})`,
    "EventNexus • Powered by Ascent Circle"
  );

  const feePaid = Number(registration.fee_amount || 0);
  const discount = Number(registration.discount_amount || 0);
  const subtotal = feePaid + discount;
  const isPaid = registration.payment_status === "paid" || feePaid === 0;

  doc.fillColor(COLORS.ink).font("Helvetica-Bold").fontSize(11).text("Billed To:", 44, doc.y);
  doc.fillColor(COLORS.slate).font("Helvetica").fontSize(10).text(`${attendee.name} (${attendee.email})`, 44, doc.y + 4);
  if (attendee.college) doc.text(`${attendee.college}${attendee.uid ? ` • ID: ${attendee.uid}` : ""}`, 44, doc.y + 2);
  doc.moveDown(1.2);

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
      { label: "Description", key: "desc", width: 3.2 },
      { label: "Pass Code", key: "code", width: 1.5 },
      { label: "Amount (INR)", key: "amt", width: 1.3 }
    ],
    [
      { desc: `${event.event_name} (${fmtDate(event.event_date)})`, code: registration.pass_code || "-", amt: subtotal.toFixed(2) },
      ...(discount > 0
        ? [{ desc: `Promo Discount (${registration.promo_code || "PROMO"})`, code: "DISCOUNT", amt: `-${discount.toFixed(2)}` }]
        : []),
      { desc: "Net Payable Total", code: isPaid ? "SETTLED" : "DUE", amt: feePaid.toFixed(2) }
    ]
  );

  if (registration.payment_reference || registration.gateway_payment_id) {
    doc.fillColor(COLORS.muted).font("Helvetica").fontSize(9.5).text(
      `Payment Reference: ${registration.gateway_payment_id || registration.payment_reference}`,
      44,
      doc.y
    );
  }

  doc.moveDown(2);
  doc.fillColor(COLORS.muted).font("Helvetica").fontSize(8.5).text(
    "This is a computer-generated receipt issued by EventNexus (Powered by Ascent Circle).",
    44,
    doc.y
  );

  doc.end();
}

module.exports = {
  streamExecutiveReport,
  streamEventRosterReport,
  streamCertificatePdf,
  streamBadgesPdf,
  streamInvoicePdf
};
