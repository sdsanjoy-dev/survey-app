import nodemailer from 'nodemailer';

// Email sending for password reset. Works with any SMTP provider
// (Resend, Postmark, SendGrid, Mailgun, Amazon SES, or your own mail server).
// Configure with SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, and MAIL_FROM.

let transport = null;

export function mailConfigured() {
  return Boolean(process.env.SMTP_HOST && process.env.MAIL_FROM);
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

export async function sendPasswordReset(to, link) {
  if (!mailConfigured()) {
    if (process.env.NODE_ENV === 'production') {
      throw Object.assign(new Error('Email is not configured, so password reset is unavailable. Use the admin reset command instead.'), { status: 503 });
    }
    // Development only: print the link so it can be used without an email server.
    console.log(`[dev] Password reset link for ${to}: ${link}`);
    return;
  }
  await getTransport().sendMail({
    from: process.env.MAIL_FROM,
    to,
    subject: 'Reset your password',
    text: `We received a request to reset your password.\n\nOpen this link within one hour to choose a new password:\n${link}\n\nIf you didn't ask for this, you can ignore this email.`,
  });
}
