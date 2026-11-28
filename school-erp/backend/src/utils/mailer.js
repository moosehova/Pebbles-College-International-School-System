const { Resend } = require('resend');
const nodemailer = require('nodemailer');

const FROM = process.env.MAIL_FROM || 'Pebbles College <no-reply@pebbleseducation.com.au>';

// Priority: Resend → SMTP → console log
// Only use Resend if the key looks real (not the placeholder from .env.example)
const _resendKey = process.env.RESEND_API_KEY;
const resend = (_resendKey && !_resendKey.includes('your_api_key') && _resendKey !== 're_your_api_key_here')
  ? new Resend(_resendKey) : null;

function smtpTransport() {
  if (!process.env.SMTP_HOST || !process.env.SMTP_USER || !process.env.SMTP_PASS) return null;
  return nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: parseInt(process.env.SMTP_PORT || '587'),
    secure: process.env.SMTP_SECURE === 'true',
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
  });
}

async function sendMail({ to, subject, html, text, sensitive = false }) {
  // 1. Try Resend
  if (resend) {
    console.log(`[mailer:resend] sending "${subject}" to ${to} from ${FROM}`);
    const { data, error } = await resend.emails.send({
      from: FROM, to, subject, html: html || `<pre>${text}</pre>`,
    });
    if (error) {
      console.error('[mailer:resend] error:', JSON.stringify(error));
      throw new Error(`Resend: ${error.message}`);
    }
    console.log('[mailer:resend] sent, id:', data?.id);
    return data;
  }

  // 2. Try SMTP (nodemailer)
  const transport = smtpTransport();
  if (transport) {
    await transport.sendMail({ from: FROM, to, subject, html, text });
    return { id: 'smtp' };
  }

  // 3. Dev fallback — redact bodies for sensitive messages such as admission upload links
  console.log(`[mailer:dev] would send "${subject}" to ${to}\n${sensitive ? '[message body redacted]' : (text || html)}`);
  return { id: 'dev-mode' };
}

module.exports = { sendMail };
