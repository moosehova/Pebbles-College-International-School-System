// File storage for uploads (photos, staff documents, expense receipts).
// Admissions private documents may use Cloudflare R2 when STORAGE_PROVIDER=r2.
// Firebase remains the default for existing deployments. R2 credentials are server-only.
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const FIREBASE_CONFIGURED = !!(
  process.env.FIREBASE_PROJECT_ID &&
  process.env.FIREBASE_CLIENT_EMAIL &&
  process.env.FIREBASE_PRIVATE_KEY &&
  process.env.FIREBASE_STORAGE_BUCKET
);
const R2_REQUESTED = String(process.env.STORAGE_PROVIDER || '').trim().toLowerCase() === 'r2';
const R2_ACCOUNT_ID = String(process.env.R2_ACCOUNT_ID || '').trim();
const R2_ACCESS_KEY_ID = String(process.env.R2_ACCESS_KEY_ID || '').trim();
const R2_SECRET_ACCESS_KEY = String(process.env.R2_SECRET_ACCESS_KEY || '');
const R2_BUCKET_NAME = String(process.env.R2_BUCKET_NAME || '').trim();
const R2_ENDPOINT = String(
  process.env.R2_ENDPOINT || (R2_ACCOUNT_ID ? 'https://' + R2_ACCOUNT_ID + '.r2.cloudflarestorage.com' : '')
).trim().replace(/\/+$/, '');

const R2_CONFIGURED = !!(R2_REQUESTED && R2_ENDPOINT && R2_ACCESS_KEY_ID && R2_SECRET_ACCESS_KEY && R2_BUCKET_NAME);
const PRIVATE_STORAGE_CONFIGURED = R2_REQUESTED ? R2_CONFIGURED : FIREBASE_CONFIGURED;
const ACTIVE_STORAGE_PROVIDER = R2_REQUESTED
  ? (R2_CONFIGURED ? 'r2' : 'r2-misconfigured')
  : (FIREBASE_CONFIGURED ? 'firebase' : 'local');

let bucket = null;
if (FIREBASE_CONFIGURED) {
  // Firebase remains available for existing public uploads and default deployments.
  const { initializeApp, getApps, cert } = require('firebase-admin/app');
  const { getStorage } = require('firebase-admin/storage');
  if (!getApps().length) {
    initializeApp({
      credential: cert({
        projectId: process.env.FIREBASE_PROJECT_ID,
        clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
        privateKey: process.env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, '\n'),
      }),
      storageBucket: process.env.FIREBASE_STORAGE_BUCKET,
    });
  }
  bucket = getStorage().bucket();
}

const localUploadDir = path.join(__dirname, '..', '..', 'uploads');

function assertR2Configured() {
  if (!R2_CONFIGURED) {
    const err = new Error('Cloudflare R2 is selected but its preview credentials are incomplete. Configure R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY and R2_BUCKET_NAME.');
    err.code = 'R2_NOT_CONFIGURED';
    throw err;
  }
}

function encodeRfc3986(value) {
  return encodeURIComponent(String(value)).replace(/[!'()*]/g, (char) =>
    '%' + char.charCodeAt(0).toString(16).toUpperCase()
  );
}

function encodeObjectKey(key) {
  return String(key).split('/').map(encodeRfc3986).join('/');
}

function canonicalQueryString(query = {}) {
  return Object.entries(query)
    .map(([key, value]) => [encodeRfc3986(key), encodeRfc3986(value)])
    .sort((a, b) => {
      if (a[0] < b[0]) return -1;
      if (a[0] > b[0]) return 1;
      if (a[1] < b[1]) return -1;
      if (a[1] > b[1]) return 1;
      return 0;
    })
    .map(([key, value]) => key + '=' + value)
    .join('&');
}

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function hmac(key, value, encoding) {
  return crypto.createHmac('sha256', key).update(value, 'utf8').digest(encoding);
}

function signingKey(shortDate) {
  const dateKey = hmac('AWS4' + R2_SECRET_ACCESS_KEY, shortDate);
  const regionKey = hmac(dateKey, 'auto');
  const serviceKey = hmac(regionKey, 's3');
  return hmac(serviceKey, 'aws4_request');
}

function amzTimestamp(date = new Date()) {
  return date.toISOString().replace(/[:-]|\.\d{3}/g, '');
}

function r2ObjectUri(key) {
  const suffix = key ? '/' + encodeObjectKey(key) : '/';
  return '/' + encodeRfc3986(R2_BUCKET_NAME) + suffix;
}

async function r2Request(method, key, options = {}) {
  assertR2Configured();
  const endpoint = new URL(R2_ENDPOINT);
  const host = endpoint.host;
  const canonicalUri = r2ObjectUri(key);
  const queryString = canonicalQueryString(options.query || {});
  const body = options.body;
  const payloadHash = sha256(body === undefined ? Buffer.alloc(0) : body);
  const amzDate = amzTimestamp();
  const shortDate = amzDate.slice(0, 8);

  const signingHeaders = {
    host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
  };
  if (options.contentType) signingHeaders['content-type'] = options.contentType;

  const signedHeaderNames = Object.keys(signingHeaders).sort();
  const canonicalHeaders = signedHeaderNames
    .map((name) => name + ':' + String(signingHeaders[name]).trim() + '\n')
    .join('');
  const signedHeaders = signedHeaderNames.join(';');
  const canonicalRequest = [
    method,
    canonicalUri,
    queryString,
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const scope = shortDate + '/auto/s3/aws4_request';
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256(canonicalRequest)].join('\n');
  const signature = hmac(signingKey(shortDate), stringToSign, 'hex');
  const authorization =
    'AWS4-HMAC-SHA256 Credential=' + R2_ACCESS_KEY_ID + '/' + scope +
    ', SignedHeaders=' + signedHeaders + ', Signature=' + signature;

  const headers = {
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
    Authorization: authorization,
  };
  if (options.contentType) headers['content-type'] = options.contentType;

  const requestUrl = R2_ENDPOINT + canonicalUri + (queryString ? '?' + queryString : '');
  const response = await fetch(requestUrl, {
    method,
    headers,
    ...(body === undefined ? {} : { body }),
  });

  if (!response.ok && !(options.allowNotFound && response.status === 404)) {
    let detail = '';
    try {
      detail = (await response.text()).slice(0, 400);
    } catch {
      // Keep the HTTP status even if the body cannot be read.
    }
    const err = new Error('Cloudflare R2 ' + method + ' failed with HTTP ' + response.status + (detail ? ': ' + detail : ''));
    err.code = 'R2_REQUEST_FAILED';
    err.status = response.status;
    throw err;
  }
  return response;
}

function generateR2SignedDownloadUrl(storagePath, expiryMs = 5 * 60 * 1000) {
  assertR2Configured();
  const host = new URL(R2_ENDPOINT).host;
  const amzDate = amzTimestamp();
  const shortDate = amzDate.slice(0, 8);
  const expiresSeconds = Math.min(604800, Math.max(1, Math.ceil(expiryMs / 1000)));
  const scope = shortDate + '/auto/s3/aws4_request';
  const query = {
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': R2_ACCESS_KEY_ID + '/' + scope,
    'X-Amz-Date': amzDate,
    'X-Amz-Expires': String(expiresSeconds),
    'X-Amz-SignedHeaders': 'host',
  };
  const canonicalUri = r2ObjectUri(storagePath);
  const queryString = canonicalQueryString(query);
  const canonicalRequest = [
    'GET',
    canonicalUri,
    queryString,
    'host:' + host + '\n',
    'host',
    'UNSIGNED-PAYLOAD',
  ].join('\n');
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256(canonicalRequest)].join('\n');
  const signature = hmac(signingKey(shortDate), stringToSign, 'hex');
  return R2_ENDPOINT + canonicalUri + '?' + queryString + '&X-Amz-Signature=' + signature;
}

function decodeXml(value) {
  return String(value)
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)));
}

function xmlElement(xml, name) {
  const match = String(xml).match(new RegExp('<' + name + '>([\\s\\S]*?)</' + name + '>'));
  return match ? decodeXml(match[1]) : null;
}

function randomFilename(originalname) {
  return Date.now() + '-' + Math.round(Math.random() * 1e9) + path.extname(originalname).toLowerCase();
}

// Public/general uploads retain the existing Firebase or local-disk behaviour.
async function saveUploadedFile(file, folder) {
  const filename = randomFilename(file.originalname);
  if (bucket) {
    const dest = folder + '/' + filename;
    const blob = bucket.file(dest);
    await blob.save(file.buffer, { metadata: { contentType: file.mimetype } });
    await blob.makePublic();
    return 'https://storage.googleapis.com/' + bucket.name + '/' + dest;
  }
  if (!fs.existsSync(localUploadDir)) fs.mkdirSync(localUploadDir, { recursive: true });
  fs.writeFileSync(path.join(localUploadDir, filename), file.buffer);
  return '/uploads/' + filename;
}

// Saves an admissions document to private storage and returns its internal key.
async function savePrivateFile(file, folder) {
  const filename = randomFilename(file.originalname);
  const dest = folder + '/' + filename;

  if (R2_REQUESTED) {
    await r2Request('PUT', dest, {
      body: file.buffer,
      contentType: file.mimetype || 'application/octet-stream',
    });
    return dest;
  }

  if (bucket) {
    const blob = bucket.file(dest);
    // Admissions documents must never be made public.
    await blob.save(file.buffer, { metadata: { contentType: file.mimetype } });
    return dest;
  }

  const privateDir = path.join(__dirname, '..', '..', 'private-admissions', folder);
  if (!fs.existsSync(privateDir)) fs.mkdirSync(privateDir, { recursive: true });
  fs.writeFileSync(path.join(privateDir, filename), file.buffer);
  return dest;
}

async function generateSignedDownloadUrl(storagePath, expiryMs = 5 * 60 * 1000) {
  if (R2_REQUESTED) return generateR2SignedDownloadUrl(storagePath, expiryMs);
  if (bucket) {
    const [url] = await bucket.file(storagePath).getSignedUrl({
      action: 'read',
      expires: Date.now() + expiryMs,
    });
    return url;
  }
  return null;
}

async function fileExists(storagePath) {
  if (R2_REQUESTED) {
    const response = await r2Request('HEAD', storagePath, { allowNotFound: true });
    return response.status !== 404;
  }
  if (bucket) {
    const [exists] = await bucket.file(storagePath).exists();
    return exists;
  }
  const localPath = path.join(localUploadDir, '..', 'private-admissions', storagePath);
  try {
    fs.statSync(localPath);
    return true;
  } catch (err) {
    if (err.code === 'ENOENT') return false;
    throw err;
  }
}

const STORAGE_LIST_PAGE = 1000;
const STORAGE_LIST_MAX = 10000;

// Lists all private admissions objects. Failed or incomplete listings throw.
async function listPrivateAdmissionFiles() {
  if (R2_REQUESTED) {
    const results = [];
    let continuationToken = null;
    while (true) {
      const query = {
        'list-type': '2',
        'max-keys': String(STORAGE_LIST_PAGE),
        prefix: 'private-admissions/',
      };
      if (continuationToken) query['continuation-token'] = continuationToken;

      const response = await r2Request('GET', '', { query });
      const xml = await response.text();
      const keys = Array.from(xml.matchAll(/<Key>([\s\S]*?)<\/Key>/g), (match) => decodeXml(match[1]));
      results.push(...keys);

      const isTruncated = xmlElement(xml, 'IsTruncated') === 'true';
      if (!isTruncated) return results;
      if (results.length >= STORAGE_LIST_MAX) {
        const err = new Error('Storage file listing reached the safety limit; listing may be incomplete');
        err.code = 'STORAGE_LIST_LIMIT_EXCEEDED';
        throw err;
      }
      continuationToken = xmlElement(xml, 'NextContinuationToken');
      if (!continuationToken) {
        const err = new Error('Cloudflare R2 returned a truncated listing without a continuation token');
        err.code = 'STORAGE_LIST_INCOMPLETE';
        throw err;
      }
    }
  }

  if (bucket) {
    const results = [];
    let query = { prefix: 'private-admissions/', maxResults: STORAGE_LIST_PAGE };
    let hitLimit = false;
    while (true) {
      const [files, nextQuery] = await bucket.getFiles(query);
      for (const file of files) results.push(file.name);
      if (!nextQuery) break;
      if (results.length >= STORAGE_LIST_MAX) {
        hitLimit = true;
        break;
      }
      query = nextQuery;
    }
    if (hitLimit) {
      const err = new Error('Storage file listing reached the safety limit; listing may be incomplete');
      err.code = 'STORAGE_LIST_LIMIT_EXCEEDED';
      throw err;
    }
    return results;
  }

  const localBase = path.join(localUploadDir, '..', 'private-admissions');
  if (!fs.existsSync(localBase)) {
    const err = new Error('Private admissions storage area is not available');
    err.code = 'STORAGE_AREA_UNAVAILABLE';
    throw err;
  }
  const listDir = path.join(localBase, 'private-admissions');
  if (!fs.existsSync(listDir)) return [];
  return listLocalRecursive(listDir, localBase);
}

// Reads a private upload only after the caller has verified ownership of its
// conversation or record. Never expose private storage keys as public URLs.
async function readPrivateFile(storagePath) {
  const key = String(storagePath || '').replace(/\\/g, '/');
  if (!key || key.startsWith('/') || key.split('/').some(part => !part || part === '.' || part === '..')) {
    const err = new Error('Invalid private storage key');
    err.code = 'INVALID_STORAGE_KEY';
    throw err;
  }

  if (R2_REQUESTED) {
    const response = await r2Request('GET', key);
    return {
      buffer: Buffer.from(await response.arrayBuffer()),
      contentType: response.headers.get('content-type') || 'application/octet-stream',
    };
  }

  if (bucket) {
    const file = bucket.file(key);
    const [buffer] = await file.download();
    let contentType = 'application/octet-stream';
    try {
      const [metadata] = await file.getMetadata();
      contentType = metadata.contentType || contentType;
    } catch {
      // The stored bytes remain retrievable if metadata is absent.
    }
    return { buffer, contentType };
  }

  const base = path.resolve(__dirname, '..', '..', 'private-admissions');
  const target = path.resolve(base, key);
  if (!target.startsWith(base + path.sep)) {
    const err = new Error('Invalid private storage key');
    err.code = 'INVALID_STORAGE_KEY';
    throw err;
  }
  return {
    buffer: fs.readFileSync(target),
    contentType: require('mime-types').lookup(target) || 'application/octet-stream',
  };
}

function listLocalRecursive(dir, base, results = []) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (fsErr) {
    const err = new Error('Storage directory read error (' + (fsErr.code || 'UNKNOWN') + ')');
    err.code = fsErr.code || 'STORAGE_READ_ERROR';
    throw err;
  }
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      listLocalRecursive(fullPath, base, results);
    } else {
      results.push(path.relative(base, fullPath).replace(/\\/g, '/'));
    }
  }
  return results;
}

module.exports = {
  saveUploadedFile,
  savePrivateFile,
  readPrivateFile,
  generateSignedDownloadUrl,
  fileExists,
  listPrivateAdmissionFiles,
  FIREBASE_CONFIGURED,
  R2_CONFIGURED,
  PRIVATE_STORAGE_CONFIGURED,
  ACTIVE_STORAGE_PROVIDER,
};

module.exports._setBucketForTest = (value) => { bucket = value; };
module.exports._clearBucketForTest = () => { bucket = null; };
