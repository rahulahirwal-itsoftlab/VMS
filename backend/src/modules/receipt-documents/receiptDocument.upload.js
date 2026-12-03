import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import multer from 'multer';
import ApiError from '../../utils/ApiError.js';
import {
  RECEIPT_MAX_FILE_SIZE_BYTES,
  RECEIPT_MAX_FILES_PER_UPLOAD,
} from './receiptDocument.constants.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const RECEIPT_UPLOAD_DIR = path.resolve(
  __dirname,
  '../../../uploads/receipt-documents',
);
fs.mkdirSync(RECEIPT_UPLOAD_DIR, { recursive: true });

const ALLOWED_MIMES = new Set([
  'application/pdf',
  'application/x-pdf',
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
]);

const ALLOWED_EXTS = new Set(['.pdf', '.png', '.jpg', '.jpeg', '.webp']);

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, RECEIPT_UPLOAD_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase() || '.pdf';
    cb(null, `${Date.now()}-${randomUUID()}${ext}`);
  },
});

const receiptFileFilter = (_req, file, cb) => {
  const ext = path.extname(file.originalname || '').toLowerCase();
  const mime = String(file.mimetype || '').toLowerCase();
  if (!ALLOWED_MIMES.has(mime) || !ALLOWED_EXTS.has(ext)) {
    cb(
      new ApiError(
        400,
        'Receipt documents only support PDF, PNG, JPG/JPEG, and WEBP files.',
      ),
    );
    return;
  }
  cb(null, true);
};

const wrapMulter = (middleware) => (req, res, next) => {
  middleware(req, res, (err) => {
    if (!err) return next();
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        const maxMb = Math.round(RECEIPT_MAX_FILE_SIZE_BYTES / (1024 * 1024));
        return next(
          new ApiError(400, `Uploaded file exceeds maximum allowed size (${maxMb} MB).`),
        );
      }
      if (err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE') {
        return next(
          new ApiError(
            400,
            `Too many files uploaded. Maximum ${RECEIPT_MAX_FILES_PER_UPLOAD} files allowed per request.`,
          ),
        );
      }
      return next(new ApiError(400, err.message || 'Invalid file upload.'));
    }
    return next(err);
  });
};

export const uploadReceiptAttachments = wrapMulter(
  multer({
    storage,
    fileFilter: receiptFileFilter,
    limits: {
      fileSize: RECEIPT_MAX_FILE_SIZE_BYTES,
      files: RECEIPT_MAX_FILES_PER_UPLOAD,
    },
  }).array('files', RECEIPT_MAX_FILES_PER_UPLOAD),
);

export const removeReceiptFile = (filePath) => {
  if (!filePath) return;
  fs.promises.unlink(filePath).catch(() => {});
};
