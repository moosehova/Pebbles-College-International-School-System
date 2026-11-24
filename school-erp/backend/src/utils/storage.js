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
// Returns true  — file exists and is accessible.
// Returns false — file definitively does not exist (ENOENT).
// Throws        — any other error (EACCES, EIO, network failure, etc.) that
//                 must NOT be silently treated as a missing file; callers must
//                 record a storage_failure finding rather than missing_file.
async function fileExists(storagePath) {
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
    // Permission errors, I/O errors, etc. — rethrow so the caller records
    // a storage_failure finding instead of a false missing_file finding.
    throw err;
  }
}

// Lists every storage path under the private admissions area, in the same
// format stored in admission_documents.storage_path.
// Returns an array of strings like 'private-admissions/{admission_id}/{filename}'.
//
// Throws with err.code set when the storage area is unavailable or listing
// cannot be completed safely — callers must NOT treat a thrown error as an
// empty listing.  Distinguishes three states:
//   1. STORAGE_AREA_UNAVAILABLE  — base directory missing; infrastructure problem.
//   2. [] (empty array)          — base directory present but no files yet.
//   3. string[]                  — paths of every file found.
//
// For Firebase, listing is paginated and bounded at FIREBASE_LIST_MAX files.
// If more files exist beyond the limit (a next page remains), STORAGE_LIST_LIMIT_EXCEEDED
// is thrown so callers can record a storage_failure rather than claiming a complete scan.
// Exactly FIREBASE_LIST_MAX files with no next page is a successful, complete listing.
const FIREBASE_LIST_PAGE  = 1000;
const FIREBASE_LIST_MAX   = 10000;

async function listPrivateAdmissionFiles() {
  if (bucket) {
    const results = [];
    let query = { prefix: 'private-admissions/', maxResults: FIREBASE_LIST_PAGE };
    let hitLimit = false;

    while (true) {
      const [files, nextQuery] = await bucket.getFiles(query);
      for (const f of files) results.push(f.name);
      if (!nextQuery) break;                        // natural end — all pages consumed
      if (results.length >= FIREBASE_LIST_MAX) {
        hitLimit = true;                            // more pages exist beyond our limit
        break;
      }
      query = nextQuery;
    }

    if (hitLimit) {
      const err = new Error('Storage file listing reached safety limit; listing may be incomplete');
      err.code = 'STORAGE_LIST_LIMIT_EXCEEDED';
      throw err;
    }

    return results;
  }

  // Local-disk fallback.
  const localBase = path.join(localUploadDir, '..', 'private-admissions');

  // The base directory is missing — treat as an infrastructure/availability problem.
  if (!fs.existsSync(localBase)) {
    const err = new Error('Private admissions storage area is not available');
    err.code = 'STORAGE_AREA_UNAVAILABLE';
    throw err;
  }

  // Files are stored under private-admissions/private-admissions/{adm_id}/{file}.
  // If the inner directory doesn't exist yet no files have been uploaded — return
  // an empty list (storage is available but genuinely empty).
  const listDir = path.join(localBase, 'private-admissions');
  if (!fs.existsSync(listDir)) return [];

  return listLocalRecursive(listDir, localBase);
}

function listLocalRecursive(dir, base, results = []) {
  // dir is known to exist on the first call; subdirectories may fail on EACCES etc.
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (fsErr) {
    const err = new Error(`Storage directory read error (${fsErr.code || 'UNKNOWN'})`);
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
  saveUploadedFile, savePrivateFile, generateSignedDownloadUrl,
  fileExists, listPrivateAdmissionFiles,
  FIREBASE_CONFIGURED,
};

// Test-only helpers — allow injecting a mock Firebase bucket and clearing it.
// Never call these in production code.
module.exports._setBucketForTest  = (b) => { bucket = b; };
module.exports._clearBucketForTest = ()  => { bucket = null; };
