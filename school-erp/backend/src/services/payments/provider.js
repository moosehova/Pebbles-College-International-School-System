/**
 * Payment provider contract. Any real gateway (MTN MoMo, Airtel Money, ...)
 * plugs in by implementing this shape:
 *
 *   initiate({ phone, amount, reference }) -> Promise<{ external_id }>
 *     Kick off a payment (e.g. an MTN MoMo "Request to Pay" STK push to the
 *     payer's phone). Must return quickly with a provider-side transaction id;
 *     the actual approval happens out-of-band (user confirms on their phone),
 *     and the provider notifies completion via `onComplete`.
 *
 *   onComplete(handler) -> void
 *     Register a callback the provider invokes with
 *     { external_id, status: 'successful'|'failed', failure_reason? }
 *     once the payment resolves. A real integration would call this from an
 *     Express webhook route that the gateway POSTs to; see momoSandbox.js
 *     for a simulated version that resolves after a short delay.
 */
module.exports = {};
