const router = require('express').Router();
const pool = require('../config/database');
const { authenticate, requirePermission, checkFinancialPermission } = require('../middleware/auth');

// Deny staff who are not authorised for payment recording or parents.
// Teachers, librarians, admin_officers must never trigger or view payment flows.
const requirePaymentAccess = async (req, res, next) => {
  if (req.user.role === 'parent') return next();
  try {
    if (await checkFinancialPermission(req, 'fees.payments.record')) return next();
  } catch (_) { /* fall through to deny */ }
  return res.status(403).json({ error: 'Not permitted' });
};
const lencoSandbox = require('../services/payments/lencoSandbox');

router.use(authenticate);

// Resolve a fee_payments-style write once a transaction succeeds. Registered
// once at module load — the sandbox provider calls this after its simulated
// delay, exactly like a real webhook handler would.
lencoSandbox.onComplete(async ({ external_id, status, failure_reason }) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const txRes = await client.query(
      `SELECT * FROM payment_transactions WHERE external_id = $1 AND status = 'pending' FOR UPDATE`,
      [external_id]
    );
    const tx = txRes.rows[0];
    if (!tx) { await client.query('ROLLBACK'); return; }

    await client.query(
      `UPDATE payment_transactions SET status = $1, failure_reason = $2, completed_at = NOW() WHERE id = $3`,
      [status, failure_reason || null, tx.id]
    );

    if (status === 'successful') {
      await client.query(`
        INSERT INTO fee_payments (invoice_id, student_id, amount, payment_method, reference_number, received_by, notes)
        VALUES ($1,$2,$3,'Lenco',$4,$5,'Paid via Lenco (parent portal)')
      `, [tx.invoice_id, tx.student_id, tx.amount, tx.external_id, tx.initiated_by]);

      await client.query(`
        UPDATE fee_invoices SET
          amount_paid = amount_paid + $1,
          status = CASE
            WHEN amount_paid + $1 >= amount_due THEN 'paid'
            WHEN amount_paid + $1 > 0 THEN 'partial'
            ELSE 'unpaid'
          END
        WHERE id = $2
      `, [tx.amount, tx.invoice_id]);
    }

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Lenco completion handling failed:', err.message);
  } finally {
    client.release();
  }
});

// POST /api/payments/lenco/initiate — parent-initiated or finance-assisted fee payment
router.post('/lenco/initiate', requirePaymentAccess, async (req, res) => {
  try {
    const { invoice_id, phone, amount } = req.body;
    if (!invoice_id || !phone || !amount) {
      return res.status(400).json({ error: 'invoice_id, phone and amount are required' });
    }

    const invoiceRes = await pool.query(`
      SELECT fi.*, s.school_id FROM fee_invoices fi JOIN students s ON s.id = fi.student_id WHERE fi.id = $1
    `, [invoice_id]);
    const invoice = invoiceRes.rows[0];
    if (!invoice) return res.status(404).json({ error: 'Invoice not found' });
    if (invoice.school_id !== req.user.school_id) return res.status(403).json({ error: 'Not permitted' });

    // Parents may only pay invoices for their own linked children.
    if (req.user.role === 'parent') {
      const linkRes = await pool.query(`
        SELECT 1 FROM parents p
        JOIN parent_student_links psl ON psl.parent_id = p.id
        WHERE p.user_id = $1 AND psl.student_id = $2
      `, [req.user.id, invoice.student_id]);
      if (!linkRes.rows[0]) return res.status(403).json({ error: 'Not permitted' });
    }

    const { external_id } = await lencoSandbox.initiate({ phone, amount, reference: invoice_id });

    const txRes = await pool.query(`
      INSERT INTO payment_transactions (school_id, student_id, invoice_id, provider, external_id, phone, amount, initiated_by)
      VALUES ($1,$2,$3,'lenco_sandbox',$4,$5,$6,$7) RETURNING *
    `, [req.user.school_id, invoice.student_id, invoice_id, external_id, phone, amount, req.user.id]);

    res.status(201).json(txRes.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// GET /api/payments/lenco/status/:id — poll a transaction (frontend calls this every couple seconds)
// Finance roles see all; parents see only their own transactions.
router.get('/lenco/status/:id', requirePaymentAccess, async (req, res) => {
  try {
    const result = await pool.query(
      'SELECT * FROM payment_transactions WHERE id = $1 AND school_id = $2',
      [req.params.id, req.user.school_id]
    );
    const tx = result.rows[0];
    if (!tx) return res.status(404).json({ error: 'Transaction not found' });
    const canViewAll = await checkFinancialPermission(req, 'fees.payments.record').catch(() => false);
    if (!canViewAll && tx.initiated_by !== req.user.id) {
      return res.status(403).json({ error: 'Not permitted' });
    }
    res.json(tx);
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

// ── Lenco card payments ─────────────────────────────────────────────────────
//
// NOTE ON PCI DSS: card numbers reach this server over HTTPS and are
// immediately JWE-encrypted before being forwarded to Lenco. Raw PAN is
// never logged or stored. For a full SAQ-D assessment, migrating encryption
// to the client browser would further reduce scope.

const LENCO_BASE = (process.env.LENCO_BASE_URL || 'https://api.lenco.co/access/v2').replace(/\/$/, '');

let _encKeyCache = null;

async function getLencoPublicJwk() {
  if (_encKeyCache && Date.now() - _encKeyCache.fetchedAt < 3_600_000) return _encKeyCache.jwk;
  const apiKey = process.env.LENCO_API_KEY;
  if (!apiKey) throw new Error('LENCO_API_KEY not set');
  const res = await fetch(`${LENCO_BASE}/encryption-key`, {
    headers: { Authorization: `Bearer ${apiKey}` },
    signal: AbortSignal.timeout(10000),
  });
  const body = await res.json();
  if (!res.ok || !body.status) throw new Error(body.message || 'Could not fetch Lenco encryption key');
  _encKeyCache = { jwk: body.data, fetchedAt: Date.now() };
  return body.data;
}

async function jweEncrypt(payload, jwk) {
  const { importJWK, CompactEncrypt } = await import('jose');
  const publicKey = await importJWK(jwk, 'RSA-OAEP-256');
  return new CompactEncrypt(Buffer.from(JSON.stringify(payload)))
    .setProtectedHeader({ alg: 'RSA-OAEP-256', enc: 'A256GCM', cty: 'application/json', kid: jwk.kid })
    .encrypt(publicKey);
}

async function recordCardPayment(client, tx, invoiceId, studentId, amount, lencoRef) {
  await client.query('BEGIN');
  await client.query(
    `UPDATE payment_transactions SET status='successful', completed_at=NOW() WHERE id=$1`, [tx.id]
  );
  await client.query(
    `INSERT INTO fee_payments (invoice_id, student_id, amount, payment_method, reference_number, received_by, notes)
     VALUES ($1,$2,$3,'Lenco',$4,$5,'Paid via Lenco card (parent portal)')`,
    [invoiceId, studentId, amount, lencoRef || tx.external_id, tx.initiated_by]
  );
  await client.query(
    `UPDATE fee_invoices
     SET amount_paid = amount_paid + $1,
         status = CASE
           WHEN amount_paid + $1 >= amount_due THEN 'paid'
           WHEN amount_paid + $1 > 0 THEN 'partial'
           ELSE 'unpaid' END
     WHERE id = $2`,
    [amount, invoiceId]
  );
  await client.query('COMMIT');
}

// POST /api/payments/lenco/card/initiate
router.post('/lenco/card/initiate', requirePaymentAccess, async (req, res) => {
  const { invoice_id, email, firstName, lastName,
          cardNumber, cvv, expiryMonth, expiryYear,
          billingStreet, billingCity, billingPostal } = req.body;

  if (!invoice_id || !cardNumber || !cvv || !expiryMonth || !expiryYear) {
    return res.status(400).json({ error: 'invoice_id and full card details are required' });
  }

  const apiKey = process.env.LENCO_API_KEY;
  if (!apiKey) return res.status(503).json({ error: 'Lenco API not configured' });

  try {
    const invoiceRes = await pool.query(
      `SELECT fi.*, s.school_id FROM fee_invoices fi JOIN students s ON s.id = fi.student_id WHERE fi.id = $1`,
      [invoice_id]
    );
    const invoice = invoiceRes.rows[0];
    if (!invoice) return res.status(404).json({ error: 'Invoice not found' });
    if (invoice.school_id !== req.user.school_id) return res.status(403).json({ error: 'Not permitted' });
    if (req.user.role === 'parent') {
      const link = await pool.query(
        `SELECT 1 FROM parents p JOIN parent_student_links psl ON psl.parent_id=p.id WHERE p.user_id=$1 AND psl.student_id=$2`,
        [req.user.id, invoice.student_id]
      );
      if (!link.rows[0]) return res.status(403).json({ error: 'Not permitted' });
    }

    const balance = parseFloat(invoice.amount_due) - parseFloat(invoice.amount_paid);
    const reference = `LENCO-CARD-${Date.now()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
    const frontendUrl = (process.env.FRONTEND_URL || 'http://localhost:5173').split(',')[0].trim();

    const jwk = await getLencoPublicJwk();
    const encryptedPayload = await jweEncrypt({
      reference,
      email: email || req.user.email,
      amount: String(balance),
      currency: 'ZMW',
      bearer: 'merchant',
      customer: { firstName: firstName || 'Parent', lastName: lastName || '' },
      billing: {
        streetAddress: billingStreet || 'N/A',
        city: billingCity || 'Lusaka',
        postalCode: billingPostal || '10101',
        country: 'ZM',
      },
      card: {
        number: cardNumber.replace(/\s/g, ''),
        cvv,
        expiryMonth: String(expiryMonth).padStart(2, '0'),
        expiryYear: String(expiryYear),
      },
      redirectUrl: `${frontendUrl}/parent/fees?card_ref=${reference}`,
    }, jwk);

    const txRes = await pool.query(
      `INSERT INTO payment_transactions (school_id, student_id, invoice_id, provider, external_id, phone, amount, initiated_by)
       VALUES ($1,$2,$3,'lenco_card',$4,NULL,$5,$6) RETURNING *`,
      [req.user.school_id, invoice.student_id, invoice_id, reference, balance, req.user.id]
    );
    const tx = txRes.rows[0];

    const lencoRes = await fetch(`${LENCO_BASE}/collections/card`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ encryptedPayload }),
      signal: AbortSignal.timeout(30000),
    });
    const lencoBody = await lencoRes.json();

    if (!lencoRes.ok || !lencoBody.status) {
      await pool.query(
        `UPDATE payment_transactions SET status='failed', failure_reason=$1, completed_at=NOW() WHERE id=$2`,
        [lencoBody.message || 'Rejected by Lenco', tx.id]
      );
      return res.status(400).json({ error: lencoBody.message || 'Card payment initiation failed' });
    }

    const col = lencoBody.data;

    if (col.status === '3ds-auth-required') {
      return res.json({ id: tx.id, status: '3ds-auth-required', redirect_url: lencoBody.meta?.authorization?.redirect });
    }

    const client = await pool.connect();
    try {
      if (col.status === 'successful') {
        await recordCardPayment(client, tx, invoice_id, invoice.student_id, balance, col.lencoReference);
        return res.json({ id: tx.id, status: 'successful' });
      }
      await client.query(
        `UPDATE payment_transactions SET status='failed', failure_reason=$1, completed_at=NOW() WHERE id=$2`,
        [col.reasonForFailure || 'Payment declined', tx.id]
      );
      return res.json({ id: tx.id, status: 'failed', reason: col.reasonForFailure });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  } catch (err) {
    console.error('Card initiate error:', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// POST /api/payments/lenco/card/verify
// Called when the customer returns from 3DS. Checks Lenco for the final status.
router.post('/lenco/card/verify', requirePaymentAccess, async (req, res) => {
  const { reference } = req.body;
  if (!reference) return res.status(400).json({ error: 'reference required' });

  const apiKey = process.env.LENCO_API_KEY;
  if (!apiKey) return res.status(503).json({ error: 'Lenco API not configured' });

  const client = await pool.connect();
  try {
    const txRes = await client.query(
      `SELECT * FROM payment_transactions WHERE external_id=$1 AND school_id=$2 AND provider='lenco_card' FOR UPDATE`,
      [reference, req.user.school_id]
    );
    const tx = txRes.rows[0];
    if (!tx) return res.status(404).json({ error: 'Transaction not found' });
    if (tx.status !== 'pending') return res.json({ status: tx.status }); // already settled

    const lencoRes = await fetch(
      `${LENCO_BASE}/collections/status/${encodeURIComponent(reference)}`,
      { headers: { Authorization: `Bearer ${apiKey}` }, signal: AbortSignal.timeout(15000) }
    );
    const lencoBody = await lencoRes.json();

    if (!lencoRes.ok || !lencoBody.status) {
      client.release();
      return res.status(502).json({ error: 'Could not verify payment with Lenco' });
    }

    const col = lencoBody.data;
    if (col.status === 'successful') {
      await recordCardPayment(client, tx, tx.invoice_id, tx.student_id, parseFloat(tx.amount), col.lencoReference);
      return res.json({ status: 'successful' });
    }
    if (col.status === 'failed') {
      await client.query(
        `UPDATE payment_transactions SET status='failed', failure_reason=$1, completed_at=NOW() WHERE id=$2`,
        [col.reasonForFailure || 'Payment declined', tx.id]
      );
      await client.query('COMMIT');
      return res.json({ status: 'failed', reason: col.reasonForFailure });
    }
    return res.json({ status: 'pending' });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Card verify error:', err);
    res.status(500).json({ error: 'Server error' });
  } finally {
    client.release();
  }
});

// GET /api/payments/lenco/collections — proxy to Lenco API for admin reconciliation
router.get('/lenco/collections', requirePermission('fees.view'), async (req, res) => {
  try {
    const apiKey = process.env.LENCO_API_KEY;
    if (!apiKey) return res.status(503).json({ error: 'Lenco API key not configured' });

    const params = new URLSearchParams();
    if (req.query.page)   params.set('page', req.query.page);
    if (req.query.from)   params.set('from', req.query.from);
    if (req.query.to)     params.set('to', req.query.to);
    if (req.query.status) params.set('status', req.query.status);
    if (req.query.type)   params.set('type', req.query.type);
    params.set('country', 'zm');

    const url = `${LENCO_BASE}/collections?${params}`;
    const upstream = await fetch(url, {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(15000),
    });
    const data = await upstream.json();
    res.status(upstream.status).json(data);
  } catch (err) {
    console.error('Lenco collections fetch failed:', err.message);
    res.status(502).json({ error: 'Failed to reach Lenco API' });
  }
});

module.exports = router;
