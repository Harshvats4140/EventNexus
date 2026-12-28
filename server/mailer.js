const nodemailer = require("nodemailer");

const smtpHost = process.env.SMTP_HOST;
const smtpPort = Number(process.env.SMTP_PORT || 587);
const smtpUser = process.env.SMTP_USER;
const smtpPassword = process.env.SMTP_PASSWORD;
const emailFrom = process.env.EMAIL_FROM;

if (smtpHost && (!Number.isInteger(smtpPort) || smtpPort < 1 || smtpPort > 65535)) {
  throw new Error("SMTP_PORT must be a valid TCP port when SMTP_HOST is configured.");
}
if (smtpHost && smtpUser && !smtpPassword) {
  throw new Error("SMTP_PASSWORD is required when SMTP_USER is configured.");
}

const transporter =
  smtpHost && emailFrom
    ? nodemailer.createTransport({
        host: smtpHost,
        port: smtpPort,
        secure: process.env.SMTP_SECURE === "true" || smtpPort === 465,
        auth: smtpUser
          ? { user: smtpUser, pass: smtpPassword }
          : undefined
      })
    : null;

function isConfigured() {
  return Boolean(transporter && emailFrom);
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) =>
    ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    })[character]
  );
}

function money(value) {
  return `INR ${Number(value || 0).toFixed(2)}`;
}

async function sendRegistrationConfirmation({ attendee, event, registration }) {
  if (!isConfigured()) return false;
  const fee = Number(registration.fee_amount || 0);
  const waitlisted = registration.status === "waitlisted";
  const registrationLine = waitlisted
    ? "You have been added to the event waitlist. We will email you if a seat opens."
    : "Your registration is confirmed.";
  const paymentLine =
    !waitlisted && fee > 0
      ? `Fee: ${money(fee)}. Payment status: pending; please pay the organizer using the instructions provided by the event team.`
      : waitlisted
      ? "Payment is not due while you are on the waitlist."
      : "This event is free.";
  const subject = `${waitlisted ? "Waitlist confirmation" : "Registration confirmed"}: ${event.event_name}`;
  const text = [
    `Hello ${attendee.name},`,
    `${registrationLine} Event: ${event.event_name}.`,
    `Date: ${event.event_date}`,
    `Location: ${event.location}`,
    paymentLine,
    `Registration pass code: ${registration.pass_code || "Unavailable"}`
  ].join("\n");
  const html = `
    <p>Hello ${escapeHtml(attendee.name)},</p>
    <p>${escapeHtml(registrationLine)} Event: <strong>${escapeHtml(event.event_name)}</strong>.</p>
    <p><strong>Date:</strong> ${escapeHtml(event.event_date)}<br>
    <strong>Location:</strong> ${escapeHtml(event.location)}<br>
    <strong>Pass code:</strong> ${escapeHtml(registration.pass_code || "Unavailable")}</p>
    <p>${escapeHtml(paymentLine)}</p>
  `;
  await transporter.sendMail({ from: emailFrom, to: attendee.email, subject, text, html });
  return true;
}

async function sendPaymentConfirmation({ attendee, event, registration }) {
  if (!isConfigured()) return false;
  const paymentLine =
    `Payment of ${money(registration.fee_amount)} was recorded by the organizer` +
    `${registration.payment_method ? ` via ${registration.payment_method.replaceAll("_", " ")}` : ""}.` +
    `${registration.payment_reference ? ` Reference: ${registration.payment_reference}.` : ""}`;
  const text = `Hello ${attendee.name},\n${paymentLine}\nEvent: ${event.event_name}`;
  const html = `<p>Hello ${escapeHtml(attendee.name)},</p><p>${escapeHtml(paymentLine)}</p><p>Event: ${escapeHtml(event.event_name)}</p>`;
  await transporter.sendMail({
    from: emailFrom,
    to: attendee.email,
    subject: `Payment recorded: ${event.event_name}`,
    text,
    html
  });
  return true;
}

async function sendWaitlistPromotion({ attendee, event, registration }) {
  if (!isConfigured()) return false;
  const fee = Number(registration.fee_amount || 0);
  const paymentLine =
    fee > 0
      ? `The event fee is ${money(fee)}. Payment is now pending; contact the organizer for offline payment instructions.`
      : "The event is free.";
  const text = [
    `Hello ${attendee.name},`,
    `A seat opened for ${event.event_name}, and your waitlist registration is now confirmed.`,
    `Pass code: ${registration.pass_code}`,
    paymentLine
  ].join("\n");
  const html = `<p>Hello ${escapeHtml(attendee.name)},</p><p>A seat opened for <strong>${escapeHtml(event.event_name)}</strong>. Your registration is now confirmed.</p><p><strong>Pass code:</strong> ${escapeHtml(registration.pass_code)}</p><p>${escapeHtml(paymentLine)}</p>`;
  await transporter.sendMail({
    from: emailFrom,
    to: attendee.email,
    subject: `A seat is available: ${event.event_name}`,
    text,
    html
  });
  return true;
}

async function sendEventAnnouncement({ recipients, event, announcement }) {
  if (!isConfigured() || !Array.isArray(recipients) || recipients.length === 0) return 0;
  let sent = 0;
  for (const r of recipients) {
    try {
      await transporter.sendMail({
        from: emailFrom,
        to: r.email,
        subject: `[Update] ${event.event_name}: ${announcement.title}`,
        text: `Hello ${r.name},\n\n${announcement.title}\n\n${announcement.message}\n\n— EventNexus Organizer Team (Powered by Ascent Circle)`,
        html: `
          <p>Hello ${escapeHtml(r.name)},</p>
          <h3>${escapeHtml(announcement.title)}</h3>
          <p>${escapeHtml(announcement.message).replace(/\n/g, "<br>")}</p>
          <p style="color:#64748b;font-size:12px;">Event: ${escapeHtml(event.event_name)} • ${escapeHtml(event.location)}</p>
        `
      });
      sent++;
    } catch (err) {
      console.error("[mailer] Broadcast delivery failed:", err.message);
    }
  }
  return sent;
}

async function sendEventReminder({ attendee, event, registration, windowLabel = "soon" }) {
  if (!isConfigured()) return false;
  const subject = `Reminder: ${event.event_name} starts ${windowLabel}`;
  const text = [
    `Hello ${attendee.name},`,
    `Friendly reminder that ${event.event_name} starts ${windowLabel}.`,
    `Venue: ${event.location}`,
    `Your Pass Code: ${registration.pass_code}`,
    `— EventNexus • Powered by Ascent Circle`
  ].join("\n");
  const html = `
    <p>Hello ${escapeHtml(attendee.name)},</p>
    <p>Friendly reminder that <strong>${escapeHtml(event.event_name)}</strong> starts ${escapeHtml(windowLabel)}.</p>
    <p><strong>Venue:</strong> ${escapeHtml(event.location)}<br>
    <strong>Pass Code:</strong> <code>${escapeHtml(registration.pass_code)}</code></p>
    <p style="color:#64748b;font-size:12px;">EventNexus • Powered by Ascent Circle</p>
  `;
  await transporter.sendMail({ from: emailFrom, to: attendee.email, subject, text, html });
  return true;
}

async function sendPostEventFollowup({ attendee, event, registration, certUrl, reviewUrl }) {
  if (!isConfigured()) return false;
  const certificateReleased = Boolean(certUrl);
  const subject = certificateReleased
    ? `Thank you for attending ${event.event_name} — Claim your certificate`
    : `Thank you for attending ${event.event_name}`;
  const text = [
    `Hello ${attendee.name},`,
    `Thank you for participating in ${event.event_name}!`,
    certificateReleased
      ? `Download your Certificate of Participation: ${certUrl}`
      : "The event organizer will make your certificate available after releasing it. Check Find My Pass on EventNexus later.",
    `Share a verified review: ${reviewUrl}`,
    `— EventNexus • Powered by Ascent Circle`
  ].join("\n");
  const certificateLink = certificateReleased
    ? `<a href="${escapeHtml(certUrl)}">Download your PDF certificate</a> &nbsp;|&nbsp; `
    : "Your organizer will make your certificate available after releasing it. Check My Events on EventNexus with your registered email. ";
  const html = `
    <p>Hello ${escapeHtml(attendee.name)},</p>
    <p>Thank you for participating in <strong>${escapeHtml(event.event_name)}</strong>!</p>
    <p>${certificateLink}<a href="${escapeHtml(reviewUrl)}">Leave a Verified Review</a></p>
    <p style="color:#64748b;font-size:12px;">EventNexus • Powered by Ascent Circle</p>
  `;
  await transporter.sendMail({ from: emailFrom, to: attendee.email, subject, text, html });
  return true;
}

async function sendPasswordResetCode({ name, email, code }) {
  if (!isConfigured()) return false;
  const subject = `Your EventNexus password reset code: ${code}`;
  const text = [
    `Hello ${name || "Organizer"},`,
    `Use the following 6-digit verification code to reset your EventNexus password (valid for 15 minutes):`,
    `${code}`,
    `If you did not request this reset, you can safely ignore this email.`,
    `— EventNexus • Powered by Ascent Circle`
  ].join("\n\n");
  const html = `
    <div style="font-family:Inter,Arial,sans-serif;max-width:520px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:14px;">
      <p style="font-size:12px;font-weight:700;letter-spacing:0.08em;color:#4f46e5;text-transform:uppercase;margin:0 0 8px;">EventNexus • Powered by Ascent Circle</p>
      <h2 style="margin:0 0 12px;color:#0f172a;">Password Reset Code</h2>
      <p style="color:#334155;font-size:14px;line-height:1.6;">Hello ${escapeHtml(name || "Organizer")}, enter the 6-digit code below within <strong>15 minutes</strong> to reset your password:</p>
      <div style="margin:20px 0;padding:16px;background:#eef2ff;border-radius:10px;text-align:center;font-family:monospace;font-size:28px;font-weight:800;letter-spacing:0.25em;color:#312e81;">${escapeHtml(code)}</div>
      <p style="color:#64748b;font-size:12.5px;">If you did not request a password reset, no action is required.</p>
    </div>
  `;
  await transporter.sendMail({ from: emailFrom, to: email, subject, text, html });
  return true;
}

async function sendWelcomeOrganizer({ name, email }) {
  if (!isConfigured()) return false;
  const subject = `Welcome to EventNexus — Your organizer account is ready`;
  const text = `Hello ${name},\n\nYour EventNexus organizer account (${email}) is active. You can now create and manage events, ticket tiers, check-in, and reports.\n\n— EventNexus • Powered by Ascent Circle`;
  const html = `
    <p>Hello <strong>${escapeHtml(name)}</strong>,</p>
    <p>Your EventNexus organizer account (<code>${escapeHtml(email)}</code>) is now active. You can create and manage events, QR check-ins, live polls, and analytics.</p>
    <p style="color:#64748b;font-size:12px;">EventNexus • Powered by Ascent Circle</p>
  `;
  await transporter.sendMail({ from: emailFrom, to: email, subject, text, html });
  return true;
}

async function sendWorkspaceInvite({ name, inviterName, workspaceName, email, inviteUrl, expiresAt, role = "volunteer" }) {
  if (!isConfigured()) return false;
  const safeName = name || "there";
  const subject = `You're invited to ${workspaceName} on EventNexus`;
  const text = [
    `Hello ${safeName},`,
    `${inviterName} invited you to join ${workspaceName} as ${role === "organizer" ? "a workspace organizer" : "an event volunteer"}.`,
    `Accept the invitation and choose a password: ${inviteUrl}`,
    `This one-time link expires ${expiresAt}.`,
    "If you were not expecting this invitation, you can ignore this email.",
    "EventNexus • Powered by Ascent Circle"
  ].join("\n\n");
  const html = `
    <div style="font-family:Inter,Arial,sans-serif;max-width:560px;margin:0 auto;padding:28px;border:1px solid #e2e8f0;border-radius:18px;background:#fff;">
      <p style="font-size:12px;font-weight:800;letter-spacing:.08em;color:#4f46e5;text-transform:uppercase;margin:0 0 10px;">EventNexus • Powered by Ascent Circle</p>
      <h2 style="margin:0 0 12px;color:#101828;">Join ${escapeHtml(workspaceName)}</h2>
      <p style="color:#475467;line-height:1.6;">Hello ${escapeHtml(safeName)}, ${escapeHtml(inviterName)} invited you to join <strong>${escapeHtml(workspaceName)}</strong> as ${role === "organizer" ? "a workspace organizer" : "an event volunteer"}.</p>
      <p style="margin:24px 0;"><a href="${escapeHtml(inviteUrl)}" style="display:inline-block;padding:12px 18px;border-radius:10px;background:#4f46e5;color:#fff;text-decoration:none;font-weight:700;">Accept invitation</a></p>
      <p style="color:#667085;font-size:13px;">This one-time link expires ${escapeHtml(expiresAt)}. If you were not expecting this invitation, you can ignore this email.</p>
    </div>`;
  await transporter.sendMail({ from: emailFrom, to: email, subject, text, html });
  return true;
}

async function sendNewsletterWelcome({ email }) {
  if (!isConfigured()) return false;
  const subject = "You're subscribed to EventNexus Event Alerts";
  const text = `Hello,\n\nThanks for subscribing to EventNexus event alerts! We'll let you know whenever flagship summits, workshops, and community gatherings launch.\n\nQuestions? Contact ascentcircle.official@gmail.com or +91 8708083952.\n\n— EventNexus • Powered by Ascent Circle`;
  const html = `
    <div style="font-family:Inter,Arial,sans-serif;max-width:520px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:14px;">
      <p style="font-size:12px;font-weight:700;letter-spacing:0.08em;color:#4f46e5;text-transform:uppercase;margin:0 0 8px;">EventNexus • Powered by Ascent Circle</p>
      <h2 style="margin:0 0 10px;color:#0f172a;">You're on the Event Alerts list!</h2>
      <p style="color:#334155;font-size:14px;line-height:1.6;">Thanks for subscribing. We'll notify you as soon as new flagship events, festivals, and workshops open for registration.</p>
      <p style="color:#64748b;font-size:12.5px;margin-top:18px;">Need help? Reach us at <a href="mailto:ascentcircle.official@gmail.com">ascentcircle.official@gmail.com</a> or +91 8708083952.</p>
    </div>
  `;
  await transporter.sendMail({ from: emailFrom, to: email, subject, text, html });
  return true;
}

module.exports = {
  isConfigured,
  sendRegistrationConfirmation,
  sendPaymentConfirmation,
  sendWaitlistPromotion,
  sendEventAnnouncement,
  sendEventReminder,
  sendPostEventFollowup,
  sendPasswordResetCode,
  sendWelcomeOrganizer,
  sendWorkspaceInvite,
  sendNewsletterWelcome
};
