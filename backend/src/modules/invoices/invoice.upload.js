import fs from 'fs';
import path from 'path';
import multer from 'multer';
import { randomUUID } from 'crypto';
import { fileURLToPath } from 'url';
import ApiError from '../../utils/ApiError.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const INVOICE_UPLOAD_DIR = path.resolve(__dirname, '../../../uploads/invoices');
fs.mkdirSync(INVOICE_UPLOAD_DIR, { recursive: true });

const allowedMimeTypes = new Set(['application/pdf', 'image/png', 'image/jpeg', 'image/tiff']);
const pdfOnlyMimeTypes = new Set(['application/pdf', 'application/x-pdf']);

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, INVOICE_UPLOAD_DIR),
  filename: (_req, file, cb) => {
    const extension = path.extname(file.originalname || '').toLowerCase();
    const safeName = `${Date.now()}-${randomUUID()}${extension}`;
    cb(null, safeName);
  },
});

export const uploadInvoiceFile = multer({
  storage,
  limits: { fileSize: 20 * 1024 * 1024, files: 10 },
  fileFilter: (_req, file, cb) => {
    if (!allowedMimeTypes.has(file.mimetype)) {
      cb(new ApiError(400, 'Invoice upload must be a PDF, PNG, JPG, JPEG, or TIFF file.'));
      return;
    }
    cb(null, true);
  },
});

export const uploadInvoicePdfOnly = multer({
  storage,
  limits: { fileSize: 20 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    const mime = String(file?.mimetype || '').toLowerCase().split(';')[0].trim();
    const ext = path.extname(file?.originalname || '').toLowerCase();
    if (!pdfOnlyMimeTypes.has(mime) || ext !== '.pdf') {
      cb(new ApiError(400, 'Only PDF invoice files are allowed.'));
      return;
    }
    cb(null, true);
  },
});
