const router = require('express').Router();
const pool = require('../config/database');
const { authenticate, authorize, requirePermission } = require('../middleware/auth');
const zra = require('../services/zraService');

router.use(authenticate);
router.use(requirePermission('reports.financial'));

// GET /api/zra/status — configuration + initialization state for this school
router.get('/status', async (req, res) => {
  try {
    const settings = await zra.getSettings(req.user.school_id);
    res.json({
      configured: zra.isConfigured(settings),
      initialized: zra.isInitialized(settings),
      itemRegistered: !!settings?.item_registered,
      vsdcBaseUrl: settings?.vsdc_base_url || '',
      tpin: settings?.tpin || '',
      bhfId: settings?.bhf_id || '000',
      dvcSrlNo: settings?.dvc_srl_no || '',
      initializedAt: settings?.initialized_at || null,
      lastSalesNo: settings?.last_sales_no || 0,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// PUT /api/zra/settings — save VSDC connection details (does not initialize)
router.put('/settings', async (req, res) => {
  try {
    const { vsdcBaseUrl, tpin, bhfId, dvcSrlNo } = req.body;
    const result = await pool.query(`
      INSERT INTO zra_settings (school_id, vsdc_base_url, tpin, bhf_id, dvc_srl_no, updated_at)
      VALUES ($1,$2,$3,$4,$5,NOW())
      ON CONFLICT (school_id) DO UPDATE SET
        vsdc_base_url = $2, tpin = $3, bhf_id = $4, dvc_srl_no = $5, updated_at = NOW()
      RETURNING *
    `, [req.user.school_id, vsdcBaseUrl, tpin, bhfId || '000', dvcSrlNo]);
    res.json(result.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// POST /api/zra/initialize — one-time device init + fee item registration.
// Requires the VSDC to actually be deployed and reachable at vsdc_base_url.
router.post('/initialize', async (req, res) => {
  try {
    const settings = await zra.getSettings(req.user.school_id);
    if (!zra.isConfigured(settings)) {
      return res.status(400).json({ error: 'Save TPIN, Branch ID and Device Serial Number first' });
    }

    const keys = await zra.initializeDevice(settings);
    if (!keys.cmcKey) {
      return res.status(502).json({ error: 'VSDC did not return device keys — check registration status on the ZRA portal' });
    }

    await pool.query(`
      UPDATE zra_settings SET intrl_key=$1, sign_key=$2, cmc_key=$3, initialized_at=NOW(), updated_at=NOW()
      WHERE school_id=$4
    `, [keys.intrlKey, keys.signKey, keys.cmcKey, req.user.school_id]);

    const updated = await zra.getSettings(req.user.school_id);
    await zra.registerFeeItem(updated);
    await pool.query('UPDATE zra_settings SET item_registered=true WHERE school_id=$1', [req.user.school_id]);

    res.json({ message: 'Device initialized and fee item registered with VSDC' });
  } catch (err) {
    console.error(err);
    res.status(502).json({ error: `Could not reach VSDC: ${err.message}` });
  }
});

module.exports = router;
