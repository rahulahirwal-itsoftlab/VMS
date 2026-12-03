import fs from 'fs';
import path from 'path';
import multer from 'multer';
import { randomUUID } from 'crypto';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const PRODUCT_REQUEST_UPLOAD_DIR = path.resolve(
  __dirname,
  '../../../uploads/product-requests',
);
fs.mkdirSync(PRODUCT_REQUEST_UPLOAD_DIR, { recursive: true });

const allowedMimeTypes = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
  'text/csv',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
]);

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, PRODUCT_REQUEST_UPLOAD_DIR),
  filename: (_req, file, cb) => {
    const extension = path.extname(file.originalname || '').toLowerCase();
    const safeName = `${Date.now()}-${randomUUID()}${extension}`;
    cb(null, safeName);
  },
});

export const uploadProductRequestAttachments = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024, files: 5 },
  fileFilter: (_req, file, cb) => {
    if (!allowedMimeTypes.has(file.mimetype)) {
      cb(
        new Error(
          'Supporting attachments must be PDF, image (PNG/JPG/WEBP), Word, Excel, or CSV files.',
        ),
      );
      return;
    }
    cb(null, true);
  },
});
