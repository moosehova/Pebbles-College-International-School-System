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

// Saves a file to PRIVATE storage (not publicly accessible).
// Returns the internal storage path, NOT a public URL.
// Use generateSignedDownloadUrl() to produce a time-limited download link.
async function savePrivateFile(file, folder) {
  const filename = randomFilename(file.originalname);

  if (bucket) {
    const dest = `${folder}/${filename}`;
    const blob = bucket.file(dest);
    // Do NOT call makePublic() — this file must stay private.
    await blob.save(file.buffer, { metadata: { contentType: file.mimetype } });
    return dest; // storage path only, not a URL
  }

  // Local-disk fallback: store in private-admissions/ — a sibling of uploads/,
  // NOT inside it. Express static middleware only serves uploads/, so this
  // directory is never publicly accessible via /uploads/<path>.
  const privateDir = path.join(__dirname, '..', '..', 'private-admissions', folder);
  if (!fs.existsSync(privateDir)) fs.mkdirSync(privateDir, { recursive: true });
  fs.writeFileSync(path.join(privateDir, filename), file.buffer);
  return `${folder}/${filename}`; // same path format as Firebase, stored in DB
}

// Generates a short-lived signed download URL for a private file.
// expiryMs defaults to 5 minutes.
async function generateSignedDownloadUrl(storagePath, expiryMs = 5 * 60 * 1000) {
  if (bucket) {
    const [url] = await bucket.file(storagePath).getSignedUrl({
      action: 'read',
      expires: Date.now() + expiryMs,
    });
    return url;
  }
  // Local dev: return a sentinel that the route handler will serve directly
  return null;
}

// Checks whether a private file at storagePath exists in the backend store.
// Returns true/false. Throws on genuine access failures (permissions, network),
// NOT on simply missing files.
async function fileExists(storagePath) {
  if (bucket) {
    const [exists] = await bucket.file(storagePath).exists();
    return exists;
  }
  const localPath = path.join(localUploadDir, '..', 'private-admissions', storagePath);
  return fs.existsSync(localPath);
}

// Lists every storage path under the private admissions area, in the same
// format stored in admission_documents.storage_path.
// Returns an array of strings like 'private-admissions/{admission_id}/{filename}'.
async function listPrivateAdmissionFiles() {
  if (bucket) {
    const [files] = await bucket.getFiles({ prefix: 'private-admissions/' });
    return files.map(f => f.name);
  }
  const localBase = path.join(localUploadDir, '..', 'private-admissions');
  const listDir = path.join(localBase, 'private-admissions');
  return listLocalRecursive(listDir, localBase);
}

function listLocalRecursive(dir, base, results = []) {
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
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
  saveUploadedFile, savePrivateFile, generateSignedDownloadUrl,
  fileExists, listPrivateAdmissionFiles,
  FIREBASE_CONFIGURED,
};
