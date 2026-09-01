const { Resend } = require('resend');

const resend = process.env.RESEND_API_KEY ? new Resend(process.env.RESEND_API_KEY) : null;
const FROM = process.env.MAIL_FROM || 'Pebbles College <no-reply@pebblescollege.edu.zm>';

async function sendMail({ to, subject, html, text }) {
  if (resend) {
    const { data, error } = await resend.emails.send({ from: FROM, to, subject, html: html || `<pre>${text}</pre>` });
    if (error) throw new Error(error.message);
    return data;
  }
  // Dev fallback — logs to console, never actually sends
  console.log(`[mailer:dev] would send "${subject}" to ${to}\n${text || html}`);
  return { id: 'dev-mode' };
}

module.exports = { sendMail };
