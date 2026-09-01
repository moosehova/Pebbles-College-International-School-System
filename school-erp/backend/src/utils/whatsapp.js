// WhatsApp messaging utility.
// Supports two providers — configure via env vars:
//
//  WHATSAPP_PROVIDER=twilio  (default)
//    TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_WHATSAPP_FROM (e.g. whatsapp:+14155238886)
//
//  WHATSAPP_PROVIDER=meta
//    META_WHATSAPP_TOKEN, META_WHATSAPP_PHONE_NUMBER_ID

async function sendWhatsApp({ to, message }) {
  const provider = process.env.WHATSAPP_PROVIDER || 'twilio';

  // Normalise phone — strip spaces/dashes, ensure + prefix
  const phone = to.replace(/[\s\-()]/g, '').replace(/^0/, '+260');

  if (provider === 'meta') {
    return sendViaMeta(phone, message);
  }
  return sendViaTwilio(phone, message);
}

async function sendViaTwilio(phone, message) {
  const sid = process.env.TWILIO_ACCOUNT_SID;
  const token = process.env.TWILIO_AUTH_TOKEN;
  const from = process.env.TWILIO_WHATSAPP_FROM;

  if (!sid || !token || !from) {
    console.log(`[whatsapp:dev] Twilio not configured — would send to ${phone}:\n${message}`);
    return { provider: 'twilio', status: 'dev-mode' };
  }

  const twilio = require('twilio')(sid, token);
  const msg = await twilio.messages.create({
    from,
    to: `whatsapp:${phone}`,
    body: message,
  });
  return { provider: 'twilio', sid: msg.sid, status: msg.status };
}

async function sendViaMeta(phone, message) {
  const token = process.env.META_WHATSAPP_TOKEN;
  const phoneNumberId = process.env.META_WHATSAPP_PHONE_NUMBER_ID;
  const version = process.env.META_WHATSAPP_API_VERSION || 'v19.0';

  if (!token || !phoneNumberId) {
    console.log(`[whatsapp:dev] Meta not configured — would send to ${phone}:\n${message}`);
    return { provider: 'meta', status: 'dev-mode' };
  }

  const fetch = (...args) => import('node-fetch').then(({ default: f }) => f(...args));
  const res = await fetch(`https://graph.facebook.com/${version}/${phoneNumberId}/messages`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      to: phone.replace('+', ''),
      type: 'text',
      text: { body: message },
    }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error?.message || 'Meta API error');
  return { provider: 'meta', message_id: data.messages?.[0]?.id };
}

module.exports = { sendWhatsApp };
