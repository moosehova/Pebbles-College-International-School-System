const { EventEmitter } = require('events');

/**
 * Simulated Lenco payment provider — implements the contract in provider.js
 * without calling the real Lenco Collections API. It mimics the real flow:
 * initiate() "pushes" a mobile-money prompt to the payer's phone, and after
 * a short delay — standing in for the customer approving — the transaction
 * resolves to successful (or occasionally fails, as a real gateway would).
 *
 * To go live: replace initiate() with a POST to the Lenco payment initiation
 * endpoint using `Authorization: Bearer ${process.env.LENCO_API_KEY}`, and
 * replace the setTimeout below with a webhook handler that Lenco POSTs to
 * when the customer approves. Use GET /access/v2/collections for reconciliation.
 */
const bus = new EventEmitter();

function initiate({ phone, amount, reference }) {
  const external_id = `LENCO-SANDBOX-${Date.now()}-${Math.round(Math.random() * 1e6)}`;

  setTimeout(() => {
    const willFail = Math.random() < 0.1; // simulate occasional real-world failures
    bus.emit('complete', willFail
      ? { external_id, status: 'failed', failure_reason: 'Insufficient funds' }
      : { external_id, status: 'successful' }
    );
  }, 4000 + Math.random() * 3000);

  return Promise.resolve({ external_id });
}

function onComplete(handler) {
  bus.on('complete', handler);
}

module.exports = { initiate, onComplete };
