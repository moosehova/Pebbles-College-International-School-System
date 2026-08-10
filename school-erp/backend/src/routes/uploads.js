const router = require('express').Router();
const path = require('path');
const multer = require('multer');
const { authenticate, authorize } = require('../middleware/auth');
const { saveUploadedFile } = require('../utils/storage');

const ALLOWED = ['.jpg', '.jpeg', '.png', '.webp'];
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 3 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!ALLOWED.includes(ext)) return cb(new Error('Only JPG, PNG or WEBP images are allowed'));
    cb(null, true);
  },
});

router.use(authenticate);

// POST /api/uploads/photo — returns { url }
router.post('/photo', authorize('admin', 'super_admin'), (req, res) => {
  upload.single('photo')(req, res, async (err) => {
    if (err) return res.status(400).json({ error: err.message });
    if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
    try {
      const url = await saveUploadedFile(req.file, 'photos');
      res.status(201).json({ url });
    } catch (e) {
      console.error(e);
      res.status(500).json({ error: 'Upload failed' });
    }
  });
});

module.exports = router;
