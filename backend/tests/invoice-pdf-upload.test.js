import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { fileURLToPath } from 'node:url';

import app from '../src/app.js';
import prisma from '../src/config/prisma.js';
import { generateAuthTokens } from '../src/utils/jwt.js';
import { ROLES } from '../src/zodSchema/index.js';
import { INVOICE_UPLOAD_DIR } from '../src/modules/invoices/invoice.upload.js';
import invoiceOcrJobService from '../src/modules/invoices/invoice.ocr.job.service.js';
import {
  formatInvoiceFileSize,
  INVOICE_PDF_ACCEPT,
  INVALID_INVOICE_PDF_MESSAGE,
  isSupportedInvoicePdfFile,
  MAX_INVOICE_FILE_SIZE,
  validateInvoicePdfFile,
} from '../../frontend/src/utils/invoiceFileValidation.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const FRONTEND_ROOT = path.resolve(__dirname, '..', '..', 'frontend', 'src');

const buildMultipartBody = ({ fieldName, filename, mimeType, buffer }) => {
  const boundary = '----VmsTestBoundary' + Date.now().toString(16);
  const head = Buffer.from(
    `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="${fieldName}"; filename="${filename}"\r\n` +
      `Content-Type: ${mimeType}\r\n\r\n`,
    'utf8',
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8');
  return {
    boundary,
    payload: Buffer.concat([head, buffer, tail]),
  };
};

const invokeMultipartOrGet = ({ method = 'GET', url, headers = {}, rawBody = null }) =>
  new Promise((resolve, reject) => {
    const socket = new PassThrough();
    socket.remoteAddress = '127.0.0.1';
    const chunks = [];

    const req = new http.IncomingMessage(socket);
    req.method = method;
    req.url = url;
    req.originalUrl = url;
    req.headers = {
      host: 'localhost:5000',
      ...Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])),
      ...(rawBody ? { 'content-length': String(rawBody.byteLength) } : {}),
    };

    const res = new http.ServerResponse(req);
    const origWrite = res.write.bind(res);
    const origEnd = res.end.bind(res);
    res.write = (chunk, encoding, cb) => {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding));
      return origWrite(chunk, encoding, cb);
    };
    res.end = (chunk, encoding, cb) => {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding));
      const buf = Buffer.concat(chunks);
      let json = null;
      try {
        json = JSON.parse(buf.toString('utf8'));
      } catch {
        json = null;
      }
      resolve({ status: res.statusCode, headers: res.getHeaders(), buffer: buf, json });
      return origEnd(chunk, encoding, cb);
    };

    res.assignSocket(socket);
    if (rawBody) {
      setTimeout(() => {
        req.push(rawBody);
        req.complete = true;
        req.push(null);
      }, 10);
    } else {
      req.complete = true;
      req.push(null);
    }

    app.handle(req, res, (err) => {
      if (err) reject(err);
    });
  });

test('PDF validation enforces both .pdf extension and PDF MIME type', () => {
  assert.equal(INVOICE_PDF_ACCEPT, '.pdf,application/pdf');
  assert.equal(INVALID_INVOICE_PDF_MESSAGE, 'Only PDF invoice files are allowed.');

  assert.equal(
    isSupportedInvoicePdfFile({ name: 'vendor-invoice.pdf', type: 'application/pdf', size: 2048 }),
    true,
  );
  assert.equal(
    isSupportedInvoicePdfFile({ name: 'INVOICE-001.PDF', type: 'application/x-pdf', size: 4096 }),
    true,
  );
  assert.deepEqual(
    validateInvoicePdfFile({ name: 'invoice.pdf', type: 'application/pdf', size: 1024 }),
    { valid: true, code: 'OK', message: '' },
  );

  for (const invalid of [
    { name: 'scan.png', type: 'image/png', size: 1024 },
    { name: 'scan.jpg', type: 'image/jpeg', size: 1024 },
    { name: 'scan.jpeg', type: 'image/jpg', size: 1024 },
    { name: 'scan.tif', type: 'image/tiff', size: 1024 },
    { name: 'scan.tiff', type: 'image/tiff', size: 1024 },
    { name: 'renamed-image.pdf', type: 'image/png', size: 1024 },
    { name: 'renamed-text.pdf', type: 'text/plain', size: 1024 },
    { name: 'missing-mime.pdf', type: '', size: 1024 },
    { name: 'wrong-ext.png', type: 'application/pdf', size: 1024 },
  ]) {
    assert.equal(isSupportedInvoicePdfFile(invalid), false, `Expected reject for ${invalid.name} (${invalid.type})`);
    const result = validateInvoicePdfFile(invalid);
    assert.equal(result.valid, false);
    assert.equal(result.code, 'INVALID_FILE');
    assert.equal(result.message, 'Only PDF invoice files are allowed.');
  }

  assert.equal(validateInvoicePdfFile({ name: 'empty.pdf', type: 'application/pdf', size: 0 }).code, 'EMPTY_FILE');
  assert.equal(
    validateInvoicePdfFile({ name: 'huge.pdf', type: 'application/pdf', size: MAX_INVOICE_FILE_SIZE + 1 }).code,
    'FILE_TOO_LARGE',
  );

  assert.equal(formatInvoiceFileSize(0), '0 KB');
  assert.equal(formatInvoiceFileSize(51200), '50 KB');
  assert.equal(formatInvoiceFileSize(2 * 1024 * 1024), '2.00 MB');
});

test('Separated Upload Invoice PDF and Manual Creation UI components do not mix workflows', () => {
  const routes = fs.readFileSync(path.join(FRONTEND_ROOT, 'routes', 'AppRoutes.jsx'), 'utf8');
  const entry = fs.readFileSync(path.join(FRONTEND_ROOT, 'pages', 'Invoices', 'InvoiceCreateEntry.jsx'), 'utf8');
  const uploadPage = fs.readFileSync(path.join(FRONTEND_ROOT, 'pages', 'Invoices', 'UploadInvoicePdf.jsx'), 'utf8');
  const manualPage = fs.readFileSync(path.join(FRONTEND_ROOT, 'pages', 'Invoices', 'InvoiceCreate.jsx'), 'utf8');

  // Entry page exposes two clear independent options
  assert.match(entry, /to="\/invoices\/create\/ocr"/);
  assert.match(entry, /Upload Invoice PDF/);
  assert.match(entry, /to="\/invoices\/create"/);
  assert.match(entry, /Create Invoice Manually/);

  // Routes wire Option 1 directly to UploadInvoicePdf and Option 2 to InvoiceCreate
  assert.match(routes, /const UploadInvoicePdf = lazyWithRetry/);
  assert.match(routes, /path="\/invoices\/create\/ocr" element=\{renderLazyRoute\(UploadInvoicePdf/);
  assert.match(routes, /path="\/invoices\/create" element=\{renderLazyRoute\(InvoiceCreate/);

  // Option 1 (UploadInvoicePdf) accepts only PDF, opens file picker, shows view/download, and has NO manual invoice form
  assert.match(uploadPage, /accept=\{INVOICE_PDF_ACCEPT\}/);
  assert.match(uploadPage, /data-testid="upload-document-btn"/);
  assert.match(uploadPage, /data-testid="view-uploaded-pdf-btn"/);
  assert.match(uploadPage, /data-testid="download-uploaded-pdf-btn"/);
  assert.match(uploadPage, /getUploadedInvoiceDocuments/);
  assert.doesNotMatch(uploadPage, /createInvoice|Submit Invoice|Vendor & Purchase Order Selection/i);

  // Option 2 (InvoiceCreate) retains the manual invoice creation form
  assert.match(manualPage, /Vendor & Purchase Order Selection/);
  assert.match(manualPage, /Submit Invoice/);
});

test('Backend PDF-only direct upload saves PDF, rejects non-PDFs, prevents duplicates, serves view/download, and keeps documents unverified', async () => {
  const cmUser = {
    id: 'c1000000-0000-4000-8000-000000000099',
    email: 'cm-pdf@vms.test',
    role: ROLES.CASE_MANAGER,
    first_name: 'Case',
    last_name: 'Manager',
    status: 'ACTIVE',
    deleted_at: null,
    must_change_password: false,
  };
  const token = generateAuthTokens(cmUser.id, cmUser.role).accessToken;

  const origUserFindUnique = prisma.user.findUnique;
  const origExecRaw = prisma.$executeRawUnsafe;
  const origQueryRaw = prisma.$queryRawUnsafe;
  const origEnqueue = invoiceOcrJobService.enqueue;

  const docs = [];
  const createdFiles = [];

  try {
    prisma.user.findUnique = async ({ where }) => (where?.id === cmUser.id ? { ...cmUser } : null);

    // Keep background task as uploaded/pending without hitting DB or real worker during HTTP unit test
    invoiceOcrJobService.enqueue = () => ({ queuePosition: 0, activeCount: 0, concurrency: 1, timeoutMs: 30000 });

    prisma.$executeRawUnsafe = async (sql, ...params) => {
      if (/INSERT INTO ocr_documents/i.test(sql)) {
        const [id, original_file_name, stored_file_name, file_reference, file_type, mime_type, file_size, uploaded_by_id] = params;
        docs.push({
          id,
          original_file_name,
          stored_file_name,
          file_reference,
          file_type,
          mime_type,
          file_size: Number(file_size),
          processing_status: 'UPLOADED',
          ocr_status: 'NOT_STARTED',
          ocr_confidence: null,
          error_message: null,
          uploaded_by_id,
          uploaded_at: new Date(),
          invoice_id: null,
          deleted_at: null,
        });
        if (stored_file_name) {
          createdFiles.push(path.join(INVOICE_UPLOAD_DIR, stored_file_name));
        }
        return 1;
      }
      return 1;
    };

    prisma.$queryRawUnsafe = async (sql, ...params) => {
      if (/FROM ocr_documents/i.test(sql) && /AND file_size = \$1/i.test(sql)) {
        const [size, uploader] = params;
        return docs.filter((d) => d.file_size === Number(size) && (!uploader || d.uploaded_by_id === uploader));
      }
      if (/FROM ocr_documents d/i.test(sql) && /COUNT\(\*\)::int AS total/i.test(sql)) {
        return [{ total: docs.length }];
      }
      if (/FROM ocr_documents d/i.test(sql) && /LEFT JOIN LATERAL/i.test(sql)) {
        return docs.map((d) => ({
          ...d,
          draft_id: null,
          draft_status: null,
          draft_ocr_status: null,
          draft_ocr_confidence: null,
          draft_invoice_id: null,
          matched_vendor_id: null,
          matched_purchase_order_id: null,
          selected_grn_id: null,
          structured_data: null,
          duplicate_invoice: null,
          linked_invoice_number: null,
          linked_invoice_status: null,
        }));
      }
      if (/FROM ocr_documents/i.test(sql) && /WHERE id = \$1/i.test(sql)) {
        return docs.filter((d) => d.id === params[0]);
      }
      return [];
    };

    // 1. Reject non-PDF upload (PNG) with 400
    const pngPayload = buildMultipartBody({
      fieldName: 'invoiceFile',
      filename: 'scan.png',
      mimeType: 'image/png',
      buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    });
    const pngRes = await invokeMultipartOrGet({
      method: 'POST',
      url: '/api/v1/invoices/process-ocr',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': `multipart/form-data; boundary=${pngPayload.boundary}`,
      },
      rawBody: pngPayload.payload,
    });
    assert.equal(pngRes.status, 400);
    assert.equal(pngRes.json?.message, 'Only PDF invoice files are allowed.');

    // 2. Upload valid PDF directly with no manual invoice fields
    const samplePdfBytes = Buffer.from(`%PDF-1.4\n%Test Invoice ${Date.now()}\n%%EOF`, 'utf8');
    const pdfPayload = buildMultipartBody({
      fieldName: 'invoiceFile',
      filename: 'direct-invoice.pdf',
      mimeType: 'application/pdf',
      buffer: samplePdfBytes,
    });
    const uploadRes = await invokeMultipartOrGet({
      method: 'POST',
      url: '/api/v1/invoices/process-ocr',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': `multipart/form-data; boundary=${pdfPayload.boundary}`,
      },
      rawBody: pdfPayload.payload,
    });
    assert.equal(uploadRes.status, 202);
    assert.equal(uploadRes.json?.success, true);
    assert.equal(uploadRes.json?.data?.processingStatus, 'UPLOADED');
    assert.equal(uploadRes.json?.data?.fileName, 'direct-invoice.pdf');
    assert.ok(uploadRes.json?.data?.ocrDocumentId);

    const docId = uploadRes.json.data.ocrDocumentId;

    // 3. Duplicate upload of the same PDF must be rejected with 409
    const dupPayload = buildMultipartBody({
      fieldName: 'invoiceFile',
      filename: 'direct-invoice.pdf',
      mimeType: 'application/pdf',
      buffer: samplePdfBytes,
    });
    const dupRes = await invokeMultipartOrGet({
      method: 'POST',
      url: '/api/v1/invoices/process-ocr',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': `multipart/form-data; boundary=${dupPayload.boundary}`,
      },
      rawBody: dupPayload.payload,
    });
    assert.equal(dupRes.status, 409);
    assert.match(dupRes.json?.message || '', /already been uploaded/i);

    // 4. Uploaded document list shows saved record as UNVERIFIED (isVerifiedInvoice: false)
    const listRes = await invokeMultipartOrGet({
      method: 'GET',
      url: '/api/v1/invoices/ocr/documents',
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(listRes.status, 200);
    assert.equal(listRes.json?.documents?.length, 1);
    assert.equal(listRes.json.documents[0].isVerifiedInvoice, false);
    assert.equal(listRes.json.documents[0].invoiceId, null);

    // 5. View and Download endpoints return the exact stored PDF bytes
    const viewRes = await invokeMultipartOrGet({
      method: 'GET',
      url: `/api/v1/invoices/ocr/${docId}/file`,
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(viewRes.status, 200);
    assert.equal(viewRes.headers['content-type'], 'application/pdf');
    assert.match(String(viewRes.headers['content-disposition']), /^inline;/);
    assert.equal(viewRes.buffer.equals(samplePdfBytes), true);

    const dlRes = await invokeMultipartOrGet({
      method: 'GET',
      url: `/api/v1/invoices/ocr/${docId}/file?download=true`,
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(dlRes.status, 200);
    assert.match(String(dlRes.headers['content-disposition']), /^attachment; filename="direct-invoice\.pdf"/);
    assert.equal(dlRes.buffer.equals(samplePdfBytes), true);
  } finally {
    prisma.user.findUnique = origUserFindUnique;
    prisma.$executeRawUnsafe = origExecRaw;
    prisma.$queryRawUnsafe = origQueryRaw;
    invoiceOcrJobService.enqueue = origEnqueue;
    for (const filePath of createdFiles) {
      if (fs.existsSync(filePath)) {
        try { fs.unlinkSync(filePath); } catch { /* ignore */ }
      }
    }
  }
});
