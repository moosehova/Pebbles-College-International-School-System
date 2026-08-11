// Client for a locally-deployed ZRA Smart Invoice VSDC instance.
//
// Important: VSDC is not ZRA's cloud — it's a WAR file ZRA issues after
// taxpayer registration/approval, which the school deploys on its own
// server. This module just talks to whatever base URL is configured in
// zra_settings; if that URL isn't reachable (not deployed yet, wrong
// network, etc.) every call here fails cleanly and callers treat ZRA sync
// as best-effort, never blocking the actual fee payment.

const pool = require('../config/database');

const TAX_TYPE_EXEMPT = 'D'; // school/education fees — VAT exempt by nature
const SALES_TYPE_NORMAL = 'N'; // "send only 'N' type" per VSDC docs
const RECEIPT_TYPE_SALE = 'S';
const REGISTRATION_TYPE_MANUAL = 'M';
const FEE_ITEM_CODE = 'ZM3NTU00000001'; // ZM(origin) + 3(service) + NT(packaging n/a) + U(pieces) + seq

const PAYMENT_METHOD_MAP = {
  'Cash': '01',
  'Cheque': '04',
  'Debit/Credit Card': '05',
  'MTN Mobile Money': '06',
  'Airtel Money': '06',
  'Bank Transfer': '07',
};

function pmtTyCd(method) {
  return PAYMENT_METHOD_MAP[method] || '07';
}

async function getSettings(schoolId) {
  const r = await pool.query('SELECT * FROM zra_settings WHERE school_id = $1', [schoolId]);
  return r.rows[0] || null;
}

function isConfigured(settings) {
  return !!(settings && settings.vsdc_base_url && settings.tpin && settings.dvc_srl_no);
}

function isInitialized(settings) {
  return isConfigured(settings) && !!settings.cmc_key && !!settings.initialized_at;
}

async function vsdcPost(baseUrl, path, body) {
  const url = `${baseUrl.replace(/\/$/, '')}${path}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data || data.resultCd !== '000') {
    const msg = data?.resultMsg || `VSDC request failed (HTTP ${res.status})`;
    throw new Error(msg);
  }
  return data;
}

// One-time device initialization — call once after the VSDC is deployed
// and the taxpayer/branch/device is registered on the ZRA portal.
async function initializeDevice(settings) {
  const data = await vsdcPost(settings.vsdc_base_url, '/initializer/selectInitInfo', {
    tpin: settings.tpin,
    bhfId: settings.bhf_id || '000',
    dvcSrlNo: settings.dvc_srl_no,
  });
  const info = data.data?.info || {};
  return {
    intrlKey: info.intrlKey,
    signKey: info.signKey,
    cmcKey: info.cmcKey,
  };
}

// Registers the generic "School Fees" service item — needs to happen once
// before any sale referencing it can be submitted.
async function registerFeeItem(settings) {
  return vsdcPost(settings.vsdc_base_url, '/items/saveItems', {
    tpin: settings.tpin,
    bhfId: settings.bhf_id || '000',
    itemCd: FEE_ITEM_CODE,
    itemClsCd: '5029190000', // education/school service classification
    itemTyCd: '3', // Service
    itemNm: 'School Fees',
    itemStdNm: null,
    orgnNatCd: 'ZM',
    pkgUnitCd: 'U',
    qtyUnitCd: 'U',
    taxTyCd: TAX_TYPE_EXEMPT,
    dftPrc: 0,
    grpPrcL1: null,
    addInfo: null,
    sftyQty: null,
    isrcAplcbYn: 'N',
    useYn: 'Y',
    regrNm: 'System',
    regrId: 'System',
    modrNm: 'System',
    modrId: 'System',
  });
}

// Submits one fee payment as a ZRA sale. Returns the fields that must be
// printed on the legal receipt (receipt no, signature, QR/verification
// data). Throws on any failure — caller is responsible for not letting
// this block the actual payment recording.
async function submitSale(settings, payment) {
  const now = new Date();
  const pad = n => String(n).padStart(2, '0');
  const cfmDt = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  const salesDt = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`;
  const invcNo = (settings.last_sales_no || 0) + 1;
  const amount = parseFloat(payment.amount);

  const body = {
    tpin: settings.tpin,
    bhfId: settings.bhf_id || '000',
    invcNo,
    orgInvcNo: 0,
    custTpin: null,
    custNm: payment.student_name || null,
    salesTyCd: SALES_TYPE_NORMAL,
    rcptTyCd: RECEIPT_TYPE_SALE,
    pmtTyCd: pmtTyCd(payment.payment_method),
    salesSttsCd: '02', // Approved
    cfmDt,
    salesDt,
    totItemCnt: 1,
    taxblAmtA: 0, taxRtA: 0, taxAmtA: 0,
    taxblAmtB: 0, taxRtB: 0, taxAmtB: 0,
    taxblAmtC: 0, taxRtC: 0, taxAmtC: 0,
    taxblAmtD: amount, taxRtD: 0, taxAmtD: 0,
    totTaxblAmt: amount,
    totTaxAmt: 0,
    totAmt: amount,
    prchrAcptcYn: 'N',
    regrNm: 'System',
    regrId: 'System',
    modrNm: 'System',
    modrId: 'System',
    itemList: [{
      itemSeq: 1,
      itemCd: FEE_ITEM_CODE,
      itemClsCd: '5029190000',
      itemNm: payment.fee_type || 'School Fees',
      pkgUnitCd: 'U',
      pkg: 1,
      qtyUnitCd: 'U',
      qty: 1,
      prc: amount,
      splyAmt: amount,
      dcRt: 0,
      dcAmt: 0,
      taxTyCd: TAX_TYPE_EXEMPT,
      taxblAmt: amount,
      taxAmt: 0,
      totAmt: amount,
    }],
  };

  const data = await vsdcPost(settings.vsdc_base_url, '/trnsSales/saveSales', body);
  const info = data.data || {};
  return {
    invcNo,
    rcptNo: info.rcptNo,
    intrlData: info.intrlData,
    rcptSign: info.rcptSign,
    sdcId: info.sdcId,
    mrcNo: info.mrcNo,
    vsdcRcptPbctDate: info.vsdcRcptPbctDate,
  };
}

module.exports = {
  getSettings,
  isConfigured,
  isInitialized,
  initializeDevice,
  registerFeeItem,
  submitSale,
  FEE_ITEM_CODE,
};
