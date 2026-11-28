const test = require('node:test');
const assert = require('node:assert/strict');

const R2_ENV = {
  STORAGE_PROVIDER: 'r2',
  R2_ACCOUNT_ID: '0123456789abcdef0123456789abcdef',
  R2_ACCESS_KEY_ID: 'test-access-key',
  R2_SECRET_ACCESS_KEY: 'test-secret-key',
  R2_BUCKET_NAME: 'pebbles-admissions-preview',
};

function loadStorage(env) {
  for (const key of [
    'STORAGE_PROVIDER', 'R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID',
    'R2_SECRET_ACCESS_KEY', 'R2_BUCKET_NAME', 'R2_ENDPOINT',
    'FIREBASE_PROJECT_ID', 'FIREBASE_CLIENT_EMAIL',
    'FIREBASE_PRIVATE_KEY', 'FIREBASE_STORAGE_BUCKET',
  ]) delete process.env[key];
  Object.assign(process.env, env);
  const modulePath = require.resolve('../src/utils/storage');
  delete require.cache[modulePath];
  return require('../src/utils/storage');
}

function response(status, body = '') {
  return { status, ok: status >= 200 && status < 300, text: async () => body };
}

test('Cloudflare R2 supports private admissions upload, signed download, existence and complete listing', async () => {
  const originalEnv = { ...process.env };
  const originalFetch = global.fetch;
  const requests = [];
  try {
    const storage = loadStorage(R2_ENV);
    global.fetch = async (url, options) => {
      const parsed = new URL(url);
      requests.push({ url: parsed, options });
      if (options.method === 'PUT') return response(200);
      if (options.method === 'HEAD') return response(parsed.pathname.includes('missing.pdf') ? 404 : 200);
      if (options.method === 'GET') {
        if (parsed.searchParams.get('continuation-token') === 'next-token') {
          return response(200, '<ListBucketResult><Contents><Key>private-admissions/app-1/second.pdf</Key></Contents><IsTruncated>false</IsTruncated></ListBucketResult>');
        }
        return response(200, '<ListBucketResult><Contents><Key>private-admissions/app-1/first.pdf</Key></Contents><IsTruncated>true</IsTruncated><NextContinuationToken>next-token</NextContinuationToken></ListBucketResult>');
      }
      throw new Error('Unexpected R2 method: ' + options.method);
    };

    assert.equal(storage.R2_CONFIGURED, true);
    assert.equal(storage.PRIVATE_STORAGE_CONFIGURED, true);
    assert.equal(storage.ACTIVE_STORAGE_PROVIDER, 'r2');

    const storedPath = await storage.savePrivateFile({
      buffer: Buffer.from('%PDF-test'),
      originalname: 'school record.pdf',
      mimetype: 'application/pdf',
    }, 'private-admissions/app-1');

    assert.match(storedPath, /^private-admissions\/app-1\//);
    const put = requests.find((request) => request.options.method === 'PUT');
    assert.ok(put);
    assert.match(put.url.hostname, /\.r2\.cloudflarestorage\.com$/);
    assert.equal(put.options.headers['content-type'], 'application/pdf');
    assert.match(put.options.headers.Authorization, /^AWS4-HMAC-SHA256 /);
    assert.equal(Object.keys(put.options.headers).some((key) => key.toLowerCase() === 'x-amz-acl'), false);

    const signedUrl = await storage.generateSignedDownloadUrl(storedPath, 5 * 60 * 1000);
    const signed = new URL(signedUrl);
    assert.equal(signed.searchParams.get('X-Amz-Expires'), '300');
    assert.equal(signed.searchParams.get('X-Amz-SignedHeaders'), 'host');
    assert.ok(signed.searchParams.get('X-Amz-Signature'));

    assert.equal(await storage.fileExists('private-admissions/app-1/existing.pdf'), true);
    assert.equal(await storage.fileExists('private-admissions/app-1/missing.pdf'), false);

    const files = await storage.listPrivateAdmissionFiles();
    assert.deepEqual(files, [
      'private-admissions/app-1/first.pdf',
      'private-admissions/app-1/second.pdf',
    ]);
    const listRequests = requests.filter((request) => request.options.method === 'GET');
    assert.equal(listRequests.length, 2);
    assert.equal(listRequests[1].url.searchParams.get('continuation-token'), 'next-token');
  } finally {
    global.fetch = originalFetch;
    for (const key of Object.keys(process.env)) {
      if (!(key in originalEnv)) delete process.env[key];
    }
    Object.assign(process.env, originalEnv);
    delete require.cache[require.resolve('../src/utils/storage')];
  }
});

test('explicit R2 selection fails closed when credentials are missing', async () => {
  const originalEnv = { ...process.env };
  try {
    const storage = loadStorage({ STORAGE_PROVIDER: 'r2' });
    assert.equal(storage.R2_CONFIGURED, false);
    assert.equal(storage.PRIVATE_STORAGE_CONFIGURED, false);
    await assert.rejects(
      storage.savePrivateFile({
        buffer: Buffer.from('test'),
        originalname: 'test.pdf',
        mimetype: 'application/pdf',
      }, 'private-admissions/app-1'),
      { code: 'R2_NOT_CONFIGURED' }
    );
  } finally {
    for (const key of Object.keys(process.env)) {
      if (!(key in originalEnv)) delete process.env[key];
    }
    Object.assign(process.env, originalEnv);
    delete require.cache[require.resolve('../src/utils/storage')];
  }
});
