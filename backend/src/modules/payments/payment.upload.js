import fs from 'fs';
import path from 'path';
import multer from 'multer';
import { randomUUID } from 'crypto';
import { fileURLToPath } from 'url';
import ApiError from '../../utils/ApiError.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const PAYMENT_PROOF_UPLOAD_DIR = path.resolve(__dirname, '../../../uploads/payment-proofs');
fs.mkdirSync(PAYMENT_PROOF_UPLOAD_DIR, { recursive: true });

const allowedMimeTypes = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
]);

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, PAYMENT_PROOF_UPLOAD_DIR),
  filename: (_req, file, cb) => {
    const extension = path.extname(file.originalname || '').toLowerCase();
    const safeName = `${Date.now()}-${randomUUID()}${extension}`;
    cb(null, safeName);
  },
});

const multerProof = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (!allowedMimeTypes.has(file.mimetype)) {
      cb(new ApiError(400, 'Supporting payment proof must be a PDF, PNG, JPG, JPEG, or WEBP file.'));
      return;
    }
    cb(null, true);
  },
});

/**
 * Optional multipart middleware for /execute so both JSON payloads and multipart/form-data
 * with supporting proof files are accepted seamlessly.
 */
export const handleOptionalPaymentProofUpload = (req, res, next) => {
  const contentType = req.headers['content-type'] || '';
  if (!contentType.includes('multipart/form-data')) {
    return next();
  }
  return multerProof.single('proof')(req, res, (err) => {
    if (err) {
      if (err instanceof ApiError) return next(err);
      return next(new ApiError(400, err.message || 'Invalid supporting payment proof file.'));
    }
    return next();
  });
};
