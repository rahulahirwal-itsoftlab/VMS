import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import multer from 'multer';
import ApiError from '../../utils/ApiError.js';
import { QUOTATION_MAX_FILE_SIZE_BYTES } from './quotationComparison.constants.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const QUOTATION_UPLOAD_DIR = path.resolve(__dirname, '../../../uploads/quotations');
fs.mkdirSync(QUOTATION_UPLOAD_DIR, { recursive: true });

const createStorage = () =>
  multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, QUOTATION_UPLOAD_DIR),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname || '').toLowerCase() || '.pdf';
      cb(null, `${Date.now()}-${randomUUID()}${ext}`);
    },
  });

const pdfFileFilter = (_req, file, cb) => {
  const ext = path.extname(file.originalname || '').toLowerCase();
  const isPdfMime = file.mimetype === 'application/pdf' || file.mimetype === 'application/x-pdf';
  if (!isPdfMime || ext !== '.pdf') {
    cb(new ApiError(400, 'Quotation document must be a valid PDF file (.pdf).'));
    return;
  }
  cb(null, true);
};

const supportingFileFilter = (_req, file, cb) => {
  const ext = path.extname(file.originalname || '').toLowerCase();
  const allowedMimes = new Set(['application/pdf', 'application/x-pdf', 'image/png', 'image/jpeg']);
  const allowedExts = new Set(['.pdf', '.png', '.jpg', '.jpeg']);
  if (!allowedMimes.has(file.mimetype) || !allowedExts.has(ext)) {
    cb(new ApiError(400, 'Supporting documents must be PDF, PNG, or JPG/JPEG files.'));
    return;
  }
  cb(null, true);
};

const wrapMulterError = (middleware) => (req, res, next) => {
  middleware(req, res, (err) => {
    if (!err) return next();
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        const maxMb = Math.round(QUOTATION_MAX_FILE_SIZE_BYTES / (1024 * 1024));
        return next(new ApiError(400, `Uploaded file exceeds maximum allowed size (${maxMb} MB).`));
      }
      return next(new ApiError(400, err.message || 'Invalid file upload.'));
    }
    return next(err);
  });
};

export const uploadQuotationPdf = wrapMulterError(
  multer({
    storage: createStorage(),
    fileFilter: pdfFileFilter,
    limits: { fileSize: QUOTATION_MAX_FILE_SIZE_BYTES, files: 1 },
  }).single('quotationPdf'),
);

export const uploadSupportingDocuments = wrapMulterError(
  multer({
    storage: createStorage(),
    fileFilter: supportingFileFilter,
    limits: { fileSize: QUOTATION_MAX_FILE_SIZE_BYTES, files: 5 },
  }).array('supportingDocuments', 5),
);

export const removeQuotationFile = (filePath) => {
  if (!filePath) return;
  fs.promises.unlink(filePath).catch(() => {});
};
