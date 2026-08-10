// File storage for uploads (photos, staff documents, expense receipts).
//
// If Firebase env vars are set, files go to Firebase Storage and this returns
// an absolute public URL. Otherwise it falls back to local disk (as before) —
// fine for local dev, but note that on most hosts (Render included) local
// disk is wiped on every redeploy, so Firebase is what you want in production.
const path = require('path');
const fs = require('fs');

const FIREBASE_CONFIGURED = !!(
  process.env.FIREBASE_PROJECT_ID &&
  process.env.FIREBASE_CLIENT_EMAIL &&
  process.env.FIREBASE_PRIVATE_KEY &&
  process.env.FIREBASE_STORAGE_BUCKET
);

let bucket = null;
if (FIREBASE_CONFIGURED) {
  // Modular subpath imports (not the whole-namespace `require('firebase-admin')`)
  // — the classic API's `.apps`/`.credential`/`.storage` attachments don't
  // survive Vercel's serverless bundler reliably, but exports-based subpaths do.
  const { initializeApp, getApps, cert } = require('firebase-admin/app');
  const { getStorage } = require('firebase-admin/storage');

  if (!getApps().length) {
    initializeApp({
      credential: cert({
        projectId: process.env.FIREBASE_PROJECT_ID,
        clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
        // .env files can't hold real newlines — the key is stored with literal \n escapes.
        privateKey: process.env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, '\n'),
      }),
      storageBucket: process.env.FIREBASE_STORAGE_BUCKET,
    });
  }
  bucket = getStorage().bucket();
}

const localUploadDir = path.join(__dirname, '..', '..', 'uploads');

function randomFilename(originalname) {
  return `${Date.now()}-${Math.round(Math.random() * 1e9)}${path.extname(originalname).toLowerCase()}`;
}

// Accepts a multer memoryStorage file ({ buffer, originalname, mimetype }) and
// a folder prefix (e.g. 'photos', 'staff-documents'). Returns the URL to store.
async function saveUploadedFile(file, folder) {
  const filename = randomFilename(file.originalname);

  if (bucket) {
    const dest = `${folder}/${filename}`;
    const blob = bucket.file(dest);
    await blob.save(file.buffer, { metadata: { contentType: file.mimetype } });
    await blob.makePublic();
    return `https://storage.googleapis.com/${bucket.name}/${dest}`;
  }

  // Local-disk fallback — only touches the filesystem when actually used, since
  // serverless hosts (Vercel included) have a read-only filesystem outside /tmp
  // and would crash at import time if this ran unconditionally at module load.
  if (!fs.existsSync(localUploadDir)) fs.mkdirSync(localUploadDir, { recursive: true });
  fs.writeFileSync(path.join(localUploadDir, filename), file.buffer);
  return `/uploads/${filename}`;
}

module.exports = { saveUploadedFile, FIREBASE_CONFIGURED };
