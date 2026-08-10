const nodemailer = require('nodemailer');

// If SMTP_HOST is configured, send real email. Otherwise fall back to a dev
// transport that logs the message to the console instead of delivering it —
// keeps the app fully runnable without mail credentials, mirroring how the
// rest of the app degrades gracefully without external services.
const transporter = process.env.SMTP_HOST
  ? nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: parseInt(process.env.SMTP_PORT) || 587,
      secure: process.env.SMTP_SECURE === 'true',
      auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
    })
  : nodemailer.createTransport({ jsonTransport: true });

async function sendMail({ to, subject, html, text }) {
  const from = process.env.MAIL_FROM || 'Pebbles College International School <no-reply@pebblescollege.edu.zm>';
  const info = await transporter.sendMail({ from, to, subject, html, text });
  if (!process.env.SMTP_HOST) {
    console.log(`[mailer:dev] would send "${subject}" to ${to}\n${text || html}`);
  }
  return info;
}

module.exports = { sendMail };
