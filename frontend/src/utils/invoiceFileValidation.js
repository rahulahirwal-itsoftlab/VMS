export const INVOICE_PDF_ACCEPT = ".pdf,application/pdf";

export const SUPPORTED_INVOICE_PDF_MIMES = new Set([
  "application/pdf",
  "application/x-pdf",
]);

export const INVALID_INVOICE_PDF_MESSAGE = "Only PDF invoice files are allowed.";

export const MAX_INVOICE_FILE_SIZE = 20 * 1024 * 1024;

/**
 * Validates that an uploaded invoice file has both a .pdf extension and a PDF MIME type.
 * Rejects PNG, JPG, JPEG, TIFF, and mismatched extensions/MIME types.
 */
export const isSupportedInvoicePdfFile = (file) => {
  if (!file) return false;
  const rawMime = String(file.type || "").toLowerCase().trim();
  const mime = rawMime.split(";")[0].trim();
  const name = String(file.name || "").toLowerCase().trim();
  const hasPdfExtension = /\.pdf$/i.test(name);
  const hasPdfMime = SUPPORTED_INVOICE_PDF_MIMES.has(mime);
  return hasPdfExtension && hasPdfMime;
};

/**
 * Validates a selected invoice PDF file for type, non-empty content, and max size.
 */
export const validateInvoicePdfFile = (file) => {
  if (!file) {
    return { valid: false, code: "MISSING_FILE", message: "Please select a PDF invoice file." };
  }
  if (!isSupportedInvoicePdfFile(file)) {
    return { valid: false, code: "INVALID_FILE", message: INVALID_INVOICE_PDF_MESSAGE };
  }
  const size = Number(file.size || 0);
  if (!Number.isFinite(size) || size <= 0) {
    return {
      valid: false,
      code: "EMPTY_FILE",
      message: "The selected PDF document is empty (0 bytes). Please upload a valid invoice PDF.",
    };
  }
  if (size > MAX_INVOICE_FILE_SIZE) {
    return {
      valid: false,
      code: "FILE_TOO_LARGE",
      message: "Invoice PDF file must be 20 MB or smaller.",
    };
  }
  return { valid: true, code: "OK", message: "" };
};

export const formatInvoiceFileSize = (size) => {
  const bytes = Number(size || 0);
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 KB";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
};
