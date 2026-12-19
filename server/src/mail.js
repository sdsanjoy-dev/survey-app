import nodemailer from 'nodemailer';

// Password reset email. Two transports:
//   - RESEND_API_KEY + MAIL_FROM: HTTP API (works on Render Free, which blocks SMTP ports).
//   - SMTP_HOST + MAIL_FROM: any SMTP provider (Docker/VPS deployments).
// When both are set, the HTTP API wins.

let transport = null;

export function mailConfigured() {
  return Boolean(process.env.MAIL_FROM && (process.env.RESEND_API_KEY || process.env.SMTP_HOST));
}

function getTransport() {
  if (!transport) {
    transport = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT || 587),
      secure: Number(process.env.SMTP_PORT || 587) === 465,
      auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
    });
  }
  return transport;
}

const subject = 'Reset your password';
const text = (link) => `We received a request to reset your password.\n\nOpen this link within one hour to choose a new password:\n${link}\n\nIf you didn't ask for this, you can ignore this email.`;

export async function sendPasswordReset(to, link) {
  if (!mailConfigured()) {
    if (process.env.NODE_ENV === 'production') {
      throw Object.assign(new Error('Email is not configured, so password reset is unavailable. Use the admin reset command instead.'), { status: 503 });
    }
    // Development only: print the link so it can be used without an email server.
    console.log(`[dev] Password reset link for ${to}: ${link}`);
    return;
  }

  if (process.env.RESEND_API_KEY) {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ from: process.env.MAIL_FROM, to, subject, text: text(link) }),
    });
    if (!res.ok) {
      const detail = (await res.text().catch(() => '')).slice(0, 200);
      throw Object.assign(new Error(`Email provider rejected the message (${res.status}). ${detail}`), { status: 502 });
    }
    return;
  }

  await getTransport().sendMail({ from: process.env.MAIL_FROM, to, subject, text: text(link) });
}
