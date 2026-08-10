const { EventEmitter } = require('events');

/**
 * Simulated MTN Mobile Money provider — implements the contract in
 * provider.js without calling the real MTN MoMo Collections API (which
 * needs a registered merchant, subscription key and API user/secret we
 * don't have). It mimics the real flow closely enough to exercise the
 * whole app: initiate() "pushes" a payment prompt, and after a short
 * delay — standing in for the customer approving on their phone — the
 * transaction resolves to successful (or occasionally fails, like a real
 * gateway would on insufficient balance).
 *
 * To go live: implement the same two methods against MTN's real
 * Collections API (POST /collection/v1_0/requesttopay for initiate,
 * and a webhook route for completion instead of the setTimeout below),
 * then swap the require() in routes/payments.js.
 */
const bus = new EventEmitter();

function initiate({ phone, amount, reference }) {
  const external_id = `MOMO-SANDBOX-${Date.now()}-${Math.round(Math.random() * 1e6)}`;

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
