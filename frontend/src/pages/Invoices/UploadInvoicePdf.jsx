import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  Eye,
  FileText,
  FileUp,
  Loader2,
  RefreshCw,
  ScanLine,
  ShieldAlert,
  Trash2,
  Upload,
} from "lucide-react";

import {
  getUploadedInvoiceDocuments,
  openOrDownloadUploadedOcrPdf,
  startInvoiceOcrJob,
  waitForOcrInvoiceDraft,
} from "../../services/invoiceService";
import { getErrorMessage, notify } from "../../utils/feedback";
import {
  formatInvoiceFileSize,
  INVOICE_PDF_ACCEPT,
  validateInvoicePdfFile,
} from "../../utils/invoiceFileValidation";

const formatDateTime = (value) => {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
};

const formatCurrencyValue = (value, currency = "INR") => {
  if (value === null || value === undefined || value === "") return "Not Detected";
  const num = Number(value);
  if (!Number.isFinite(num)) return "Not Detected";
  try {
    return new Intl.NumberFormat("en-IN", {
      style: "currency",
      currency: currency || "INR",
      maximumFractionDigits: 2,
    }).format(num);
  } catch {
    return `${currency || "INR"} ${num.toLocaleString("en-IN")}`;
  }
};

const getDocumentStatusBadge = (doc = {}) => {
  const processing = String(doc.processingStatus || doc.status || "UPLOADED").toUpperCase();
  const ocr = String(doc.ocrStatus || "NOT_STARTED").toUpperCase();

  if (doc.isVerifiedInvoice) {
    return {
      label: `Verified Invoice (${doc.linkedInvoiceNumber || "Approved"})`,
      className:
        "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300",
    };
  }
  if (doc.invoiceId) {
    return {
      label: `Linked Draft (${doc.linkedInvoiceNumber || doc.linkedInvoiceStatus || "Unverified"})`,
      className:
        "border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-800 dark:bg-sky-950/40 dark:text-sky-300",
    };
  }
  if (processing === "COMPLETED" || ocr === "SUCCESS") {
    return {
      label: "Uploaded & Extracted (Unverified)",
      className:
        "border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-800 dark:bg-blue-950/40 dark:text-blue-300",
    };
  }
  if (processing === "PARTIAL" || ocr === "PARTIAL_SUCCESS" || ocr === "LOW_CONFIDENCE") {
    return {
      label: "Uploaded (Partial Extraction — Unverified)",
      className:
        "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300",
    };
  }
  if (processing === "FAILED" || ocr === "FAILED") {
    return {
      label: "PDF Saved (Extraction Pending / Unavailable)",
      className:
        "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300",
    };
  }
  if (processing === "PROCESSING" || ocr === "PROCESSING") {
    return {
      label: "Processing PDF...",
      className:
        "border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-800 dark:bg-blue-950/40 dark:text-blue-300",
    };
  }
  return {
    label: "Uploaded (Pending Processing)",
    className:
      "border-slate-200 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300",
  };
};

/**
 * Independent Option 1: Upload Invoice PDF workspace.
 * Uploads PDF-only invoice documents cleanly without displaying or forcing manual invoice entry.
 */
const UploadInvoicePdf = () => {
  const fileInputRef = useRef(null);
  const pollAbortRef = useRef(null);

  const [selectedFile, setSelectedFile] = useState(null);
  const [isDragging, setIsDragging] = useState(false);
  const [validationError, setValidationError] = useState("");
  const [uploadError, setUploadError] = useState("");
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [extracting, setExtracting] = useState(false);
  const [uploadBanner, setUploadBanner] = useState(null);
  const [activeDocument, setActiveDocument] = useState(null);

  const [documents, setDocuments] = useState([]);
  const [loadingDocuments, setLoadingDocuments] = useState(true);
  const [documentsError, setDocumentsError] = useState("");
  const [openingDocId, setOpeningDocId] = useState(null);

  const loadDocuments = useCallback(async () => {
    try {
      setLoadingDocuments(true);
      setDocumentsError("");
      const res = await getUploadedInvoiceDocuments({ page: 1, limit: 20 });
      setDocuments(res.documents || []);
    } catch (err) {
      setDocumentsError(getErrorMessage(err, "Unable to load uploaded invoice PDFs."));
    } finally {
      setLoadingDocuments(false);
    }
  }, []);

  useEffect(() => {
    loadDocuments();
    return () => {
      pollAbortRef.current?.abort();
    };
  }, [loadDocuments]);

  const openFilePicker = () => {
    if (uploading || extracting) return;
    const el = fileInputRef.current;
    if (!el) return;
    el.value = "";
    el.click();
  };

  const handleClearSelection = () => {
    pollAbortRef.current?.abort();
    if (fileInputRef.current) fileInputRef.current.value = "";
    setSelectedFile(null);
    setValidationError("");
    setUploadError("");
    setUploading(false);
    setExtracting(false);
    setUploadProgress(0);
    setUploadBanner(null);
  };

  const isDuplicateLocalOrSaved = (file) => {
    if (!file) return false;
    const matchName = String(file.name || "").toLowerCase().trim();
    const matchSize = Number(file.size || 0);
    if (
      activeDocument &&
      String(activeDocument.fileName || "").toLowerCase().trim() === matchName &&
      Number(activeDocument.fileSize || 0) === matchSize
    ) {
      return true;
    }
    return documents.some(
      (doc) =>
        String(doc.fileName || "").toLowerCase().trim() === matchName &&
        Number(doc.fileSize || 0) === matchSize,
    );
  };

  const handleFileUpload = async (file) => {
    setValidationError("");
    setUploadError("");
    setUploadBanner(null);

    if (!file) return;

    const check = validateInvoicePdfFile(file);
    if (!check.valid) {
      setValidationError(check.message);
      notify.error(check.message);
      return;
    }

    if (uploading || extracting) {
      notify.info("An upload is already in progress. Please wait.");
      return;
    }

    if (isDuplicateLocalOrSaved(file)) {
      const dupMsg = `This invoice PDF ("${file.name}") has already been uploaded. Duplicate submissions are prevented.`;
      setUploadError(dupMsg);
      notify.error(dupMsg);
      return;
    }

    setSelectedFile(file);
    setUploading(true);
    setUploadProgress(0);

    try {
      const started = await startInvoiceOcrJob(file, {
        onUploadProgress: (pct) => setUploadProgress(pct),
      });

      const ocrDocumentId = started.ocrDocumentId || started.ocrId || started.jobId;
      const uploadedRecord = {
        id: ocrDocumentId,
        ocrDocumentId,
        fileName: started.fileName || file.name,
        fileSize: started.fileSize ?? file.size,
        mimeType: started.fileType || file.type || "application/pdf",
        fileUrl: started.fileUrl || null,
        processingStatus: started.processingStatus || "UPLOADED",
        ocrStatus: started.ocrStatus || "NOT_STARTED",
        uploadedAt: new Date().toISOString(),
        isVerifiedInvoice: false,
        extractedSummary: null,
      };
      setActiveDocument(uploadedRecord);
      setUploadProgress(100);
      setUploading(false);
      setUploadBanner({
        tone: "success",
        title: "Invoice PDF uploaded and saved",
        message: `"${uploadedRecord.fileName}" has been saved cleanly. Inspecting document for automatic extraction...`,
      });
      notify.success("Invoice PDF uploaded successfully.");
      await loadDocuments();

      if (ocrDocumentId) {
        pollAbortRef.current?.abort();
        pollAbortRef.current = new AbortController();
        setExtracting(true);
        try {
          const ocrResult = await waitForOcrInvoiceDraft({
            ocrId: ocrDocumentId,
            signal: pollAbortRef.current.signal,
            maxAttempts: 40,
            intervalMs: 1200,
          });
          const header = ocrResult?.extractedData?.header || ocrResult?.extraction || {};
          const vendor = ocrResult?.extractedData?.vendor || ocrResult?.extraction?.vendor || {};
          const refs = ocrResult?.extractedData?.references || {};
          const totals = ocrResult?.extractedData?.totals || {};
          const resolvedStatus = String(ocrResult?.ocrStatus || "SUCCESS").toUpperCase();
          const isPartial = resolvedStatus === "PARTIAL_SUCCESS" || resolvedStatus === "LOW_CONFIDENCE";

          setActiveDocument((prev) => ({
            ...(prev || uploadedRecord),
            draftId: ocrResult?.draftId || null,
            fileUrl: ocrResult?.ocrDocument?.fileUrl || prev?.fileUrl || null,
            processingStatus: isPartial ? "PARTIAL" : "COMPLETED",
            ocrStatus: resolvedStatus,
            ocrConfidence: Number(ocrResult?.ocrConfidence ?? 0),
            duplicateInvoice: ocrResult?.duplicateInvoice || null,
            extractedSummary: {
              invoiceNumber: header.invoiceNumber || null,
              invoiceDate: header.invoiceDate || null,
              vendorName: vendor.vendorName || vendor.name || ocrResult?.vendorMaster?.vendorName || null,
              poNumber: refs.poNumber || ocrResult?.poNumber || null,
              grandTotal: totals.grandTotal ?? ocrResult?.extraction?.grandTotal ?? null,
              currency: header.currency || totals.currency || "INR",
            },
          }));
          setUploadBanner({
            tone: isPartial ? "warning" : "success",
            title: isPartial
              ? "PDF saved with partial extraction (Unverified)"
              : "PDF saved & invoice details extracted (Unverified)",
            message: isPartial
              ? "Some fields could not be extracted cleanly. Incomplete data is not invented or marked as verified."
              : "Detected fields are displayed below for inspection. This document has not been submitted or marked as a verified invoice.",
          });
          await loadDocuments();
        } catch (extractErr) {
          if (extractErr?.name === "AbortError" || extractErr?.code === "ERR_CANCELED") {
            return;
          }
          // Retention requirement: if OCR is unavailable or fails, keep the saved PDF document cleanly without forcing manual entry.
          setActiveDocument((prev) => ({
            ...(prev || uploadedRecord),
            processingStatus: "FAILED",
            ocrStatus: "FAILED",
            errorMessage: extractErr?.message || "Extraction unavailable.",
          }));
          setUploadBanner({
            tone: "warning",
            title: "PDF saved — extraction unavailable or incomplete",
            message:
              extractErr?.message ||
              "Your invoice PDF is stored and accessible below. Automatic extraction could not complete; no manual entry is required.",
          });
          await loadDocuments();
        } finally {
          setExtracting(false);
        }
      }
    } catch (err) {
      setUploading(false);
      setExtracting(false);
      const status = err?.response?.status;
      const msg =
        status === 409
          ? err?.response?.data?.message ||
            `This invoice PDF ("${file.name}") has already been uploaded. Duplicate submissions are prevented.`
          : getErrorMessage(err, "Unable to upload invoice PDF.");
      setUploadError(msg);
      notify.error(msg);
    }
  };

  const handleViewOrDownload = async (doc, download = false) => {
    const ocrId = doc?.ocrDocumentId || doc?.id;
    if (!ocrId) return;
    try {
      setOpeningDocId(`${ocrId}:${download ? "dl" : "view"}`);
      await openOrDownloadUploadedOcrPdf(ocrId, doc.fileName || "invoice.pdf", !download);
    } catch (err) {
      notify.error(getErrorMessage(err, "Unable to access uploaded PDF file."));
    } finally {
      setOpeningDocId(null);
    }
  };

  const handleDragOver = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
    setIsDragging(true);
  };

  const handleDragLeave = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (!e.currentTarget.contains(e.relatedTarget)) {
      setIsDragging(false);
    }
  };

  const handleDrop = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    const dropped = e.dataTransfer?.files?.[0] || null;
    if (dropped) {
      void handleFileUpload(dropped);
    }
  };

  const activeBadge = activeDocument ? getDocumentStatusBadge(activeDocument) : null;

  return (
    <div className="mx-auto max-w-5xl space-y-6 pb-10">
      {/* Header */}
      <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 shadow-sm dark:shadow-slate-950/40">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-start gap-3.5">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 border border-blue-200/80 dark:border-blue-800/60">
              <ScanLine className="h-5 w-5" />
            </div>
            <div>
              <Link
                to="/invoices"
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 px-2.5 py-1 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:border-blue-300 dark:hover:border-blue-700 hover:text-blue-600 dark:hover:text-blue-400 transition"
              >
                <ArrowLeft size={13} />
                Back to Invoices
              </Link>
              <div className="mt-2.5 flex flex-wrap items-center gap-2.5">
                <h1 className="font-heading text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900 dark:text-slate-100">
                  Upload Invoice PDF
                </h1>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/60 px-3 py-1 text-[11px] font-bold uppercase tracking-wide text-blue-700 dark:text-blue-300">
                  <FileUp size={12} />
                  Direct PDF Upload
                </span>
              </div>
              <p className="mt-1 text-xs sm:text-sm text-slate-500 dark:text-slate-400 max-w-2xl">
                Select an existing invoice PDF from your computer to upload and store directly without manual invoice entry.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 self-start lg:self-center">
            <Link
              to="/invoices/new"
              className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 text-xs font-semibold text-slate-700 dark:text-slate-200 transition hover:bg-slate-50 dark:hover:bg-slate-700/70 shadow-2xs"
            >
              <ArrowLeft size={14} />
              Back to Creation Options
            </Link>
            <Link
              to="/invoices/create"
              className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 px-3.5 text-xs font-semibold text-slate-700 dark:text-slate-200 transition hover:border-blue-400 hover:text-blue-600 dark:hover:text-blue-400 shadow-2xs"
            >
              <FileText size={14} />
              Switch to Manual Creation
            </Link>
          </div>
        </div>
      </div>

      {/* PDF Upload Zone Card */}
      <section className="overflow-hidden rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm dark:shadow-slate-950/40">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 px-5 sm:px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400">
              <FileUp className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-slate-100 font-heading">
                Upload Document
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Select a PDF invoice document from your computer. Only PDF files are accepted.
              </p>
            </div>
          </div>
          {activeBadge && (
            <span className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold ${activeBadge.className}`}>
              {activeBadge.label}
            </span>
          )}
        </div>

        <div className="p-5 sm:p-6 space-y-4">
          <input
            ref={fileInputRef}
            type="file"
            accept={INVOICE_PDF_ACCEPT}
            data-testid="upload-invoice-pdf-input"
            className="sr-only"
            tabIndex={-1}
            onChange={(event) => {
              const picked = event.target.files?.[0] || null;
              event.target.value = "";
              if (!picked) return;
              void handleFileUpload(picked);
            }}
          />

          <div
            role="button"
            tabIndex={0}
            onClick={openFilePicker}
            onKeyDown={(e) => {
              if (e.target !== e.currentTarget) return;
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                openFilePicker();
              }
            }}
            onDragEnter={handleDragOver}
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
            data-testid="upload-invoice-pdf-dropzone"
            className={`flex cursor-pointer flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed p-8 text-center transition-all ${
              isDragging
                ? "border-blue-500 bg-blue-50/90 dark:bg-blue-950/40 ring-4 ring-blue-500/10"
                : validationError || uploadError
                  ? "border-red-400 bg-red-50/40 dark:bg-red-950/20"
                  : "border-slate-300 bg-slate-50/70 hover:border-blue-400 hover:bg-blue-50/50 dark:border-slate-700 dark:bg-slate-950/50 dark:hover:border-blue-500"
            }`}
          >
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 border border-blue-200/80 dark:border-blue-800/60">
              <FileUp size={24} />
            </div>
            <div className="space-y-1">
              <p className="text-sm font-bold text-slate-800 dark:text-slate-100">
                {selectedFile?.name || activeDocument?.fileName || "Drag and drop invoice PDF here, or click Upload Document"}
              </p>
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Accepted format: PDF only (.pdf, application/pdf) &bull; Max 20 MB
              </p>
            </div>
            <button
              type="button"
              data-testid="upload-document-btn"
              onClick={(e) => {
                e.stopPropagation();
                openFilePicker();
              }}
              disabled={uploading || extracting}
              className="mt-1 inline-flex h-10 items-center gap-2 rounded-xl bg-blue-600 px-5 text-xs font-semibold text-white shadow-sm transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60 cursor-pointer"
            >
              {uploading ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}
              {uploading ? "Uploading PDF..." : "Upload Document"}
            </button>
          </div>

          {(validationError || uploadError) && (
            <div
              role="alert"
              data-testid="upload-pdf-error"
              className="flex items-start gap-2.5 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 px-4 py-3 text-xs font-semibold text-red-700 dark:text-red-300"
            >
              <AlertCircle size={16} className="shrink-0 mt-0.5" />
              <span>{validationError || uploadError}</span>
            </div>
          )}

          {uploading && (
            <div className="space-y-1.5 rounded-xl border border-blue-200 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-950/30 px-4 py-3">
              <div className="flex items-center justify-between text-xs font-semibold text-blue-700 dark:text-blue-300">
                <span className="flex items-center gap-2">
                  <Loader2 size={14} className="animate-spin" />
                  Uploading "{selectedFile?.name}" to secure document storage...
                </span>
                <span className="tabular-nums font-bold">{uploadProgress}%</span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-blue-200/70 dark:bg-blue-900/50">
                <div
                  className="h-full bg-blue-600 transition-all duration-200"
                  style={{ width: `${uploadProgress}%` }}
                />
              </div>
            </div>
          )}

          {extracting && !uploading && (
            <div className="flex items-center gap-2.5 rounded-xl border border-blue-200 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-950/30 px-4 py-3 text-xs font-semibold text-blue-700 dark:text-blue-300">
              <Loader2 size={15} className="animate-spin shrink-0" />
              <span>Document saved. Checking PDF content for automatic field extraction...</span>
            </div>
          )}

          {uploadBanner && !uploading && (
            <div
              data-testid="upload-pdf-feedback"
              className={`flex items-start gap-2.5 rounded-xl border px-4 py-3 text-xs ${
                uploadBanner.tone === "success"
                  ? "border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-900 dark:text-emerald-200"
                  : "border-amber-200 dark:border-amber-800/70 bg-amber-50/70 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200"
              }`}
            >
              {uploadBanner.tone === "success" ? (
                <CheckCircle2 size={16} className="shrink-0 mt-0.5 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <AlertTriangle size={16} className="shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
              )}
              <div>
                <p className="font-bold">{uploadBanner.title}</p>
                <p className="mt-0.5 font-medium opacity-90">{uploadBanner.message}</p>
              </div>
            </div>
          )}

          {(activeDocument || selectedFile) && (
            <div className="space-y-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-4">
              <div className="grid gap-3 text-xs sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <p className="font-bold uppercase tracking-wider text-slate-400">PDF Filename</p>
                  <p className="mt-1 truncate font-semibold text-slate-900 dark:text-slate-100">
                    {activeDocument?.fileName || selectedFile?.name}
                  </p>
                </div>
                <div>
                  <p className="font-bold uppercase tracking-wider text-slate-400">File Size</p>
                  <p className="mt-1 font-mono font-semibold text-slate-800 dark:text-slate-200">
                    {formatInvoiceFileSize(activeDocument?.fileSize ?? selectedFile?.size ?? 0)}
                  </p>
                </div>
                <div>
                  <p className="font-bold uppercase tracking-wider text-slate-400">MIME Type</p>
                  <p className="mt-1 font-mono font-semibold text-slate-800 dark:text-slate-200">
                    {activeDocument?.mimeType || selectedFile?.type || "application/pdf"}
                  </p>
                </div>
                <div>
                  <p className="font-bold uppercase tracking-wider text-slate-400">Record Status</p>
                  <p className="mt-1 font-semibold text-slate-800 dark:text-slate-200">
                    {activeBadge?.label || "Selected"}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 pt-2 border-t border-slate-200/80 dark:border-slate-800">
                {activeDocument?.ocrDocumentId && (
                  <>
                    <button
                      type="button"
                      data-testid="view-uploaded-pdf-btn"
                      onClick={() => handleViewOrDownload(activeDocument, false)}
                      disabled={Boolean(openingDocId)}
                      className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-blue-400 hover:text-blue-600 transition shadow-2xs cursor-pointer"
                    >
                      <Eye size={14} className="text-blue-600 dark:text-blue-400" />
                      View PDF
                    </button>
                    <button
                      type="button"
                      data-testid="download-uploaded-pdf-btn"
                      onClick={() => handleViewOrDownload(activeDocument, true)}
                      disabled={Boolean(openingDocId)}
                      className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition shadow-2xs cursor-pointer"
                    >
                      <Download size={14} />
                      Download PDF
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={openFilePicker}
                  disabled={uploading || extracting}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 transition shadow-2xs cursor-pointer"
                >
                  <Upload size={14} className="text-blue-600 dark:text-blue-400" />
                  Replace / Upload Another
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setActiveDocument(null);
                    handleClearSelection();
                  }}
                  disabled={uploading}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50/70 dark:bg-red-950/20 px-3.5 text-xs font-semibold text-red-700 dark:text-red-400 hover:bg-red-100/70 transition shadow-2xs cursor-pointer"
                >
                  <Trash2 size={14} />
                  Clear Selection
                </button>
              </div>

              {activeDocument?.duplicateInvoice && (
                <div className="flex items-start gap-2 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-3.5 py-2.5 text-xs text-amber-900 dark:text-amber-200">
                  <ShieldAlert size={15} className="shrink-0 mt-0.5 text-amber-600" />
                  <span>
                    Notice: Detected invoice number already exists on submitted invoice{" "}
                    <strong>{activeDocument.duplicateInvoice.invoice_number}</strong>. This document will not be treated as a new verified invoice.
                  </span>
                </div>
              )}

              {activeDocument?.extractedSummary && (
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                      Detected Document Summary (Read-Only, Unverified)
                    </h3>
                    {activeDocument.ocrConfidence !== undefined && activeDocument.ocrConfidence !== null && (
                      <span className="rounded-full bg-slate-100 dark:bg-slate-800 px-2.5 py-0.5 text-[11px] font-bold text-slate-600 dark:text-slate-300">
                        OCR Confidence: {activeDocument.ocrConfidence}%
                      </span>
                    )}
                  </div>
                  <div className="grid gap-3 text-xs sm:grid-cols-2 lg:grid-cols-5">
                    <div>
                      <p className="text-slate-400 font-semibold">Invoice No.</p>
                      <p className="mt-0.5 font-mono font-bold text-slate-800 dark:text-slate-100">
                        {activeDocument.extractedSummary.invoiceNumber || "Not Detected"}
                      </p>
                    </div>
                    <div>
                      <p className="text-slate-400 font-semibold">Vendor Name</p>
                      <p className="mt-0.5 font-semibold text-slate-800 dark:text-slate-100">
                        {activeDocument.extractedSummary.vendorName || "Not Detected"}
                      </p>
                    </div>
                    <div>
                      <p className="text-slate-400 font-semibold">PO Reference</p>
                      <p className="mt-0.5 font-mono font-semibold text-slate-800 dark:text-slate-100">
                        {activeDocument.extractedSummary.poNumber || "Not Detected"}
                      </p>
                    </div>
                    <div>
                      <p className="text-slate-400 font-semibold">Invoice Date</p>
                      <p className="mt-0.5 font-semibold text-slate-800 dark:text-slate-100">
                        {activeDocument.extractedSummary.invoiceDate || "Not Detected"}
                      </p>
                    </div>
                    <div>
                      <p className="text-slate-400 font-semibold">Detected Total</p>
                      <p className="mt-0.5 font-mono font-bold text-slate-800 dark:text-slate-100">
                        {formatCurrencyValue(
                          activeDocument.extractedSummary.grandTotal,
                          activeDocument.extractedSummary.currency,
                        )}
                      </p>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </section>

      {/* Persisted Uploaded Invoice PDF Documents Table */}
      <section className="overflow-hidden rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm dark:shadow-slate-950/40">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 px-5 sm:px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
              <Clock className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-slate-100 font-heading">
                Uploaded Invoice PDF Records
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Real PostgreSQL document records saved via PDF upload. Incomplete records remain unverified until reviewed.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={loadDocuments}
            disabled={loadingDocuments}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition cursor-pointer"
          >
            <RefreshCw size={13} className={loadingDocuments ? "animate-spin" : ""} />
            Refresh
          </button>
        </div>

        <div className="p-5 sm:p-6">
          {documentsError ? (
            <div className="rounded-xl border border-red-200 bg-red-50 dark:border-red-900/60 dark:bg-red-950/30 p-4 text-xs font-semibold text-red-700 dark:text-red-300">
              {documentsError}
            </div>
          ) : loadingDocuments ? (
            <div className="flex items-center justify-center gap-2 py-8 text-xs font-semibold text-slate-500">
              <Loader2 size={16} className="animate-spin text-blue-600" />
              Loading uploaded PDF documents...
            </div>
          ) : documents.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
              No uploaded invoice PDF documents yet. Use <strong>Upload Document</strong> above to upload a PDF.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="pb-3 pr-4">Document</th>
                    <th className="pb-3 pr-4">Size</th>
                    <th className="pb-3 pr-4">Detected Details</th>
                    <th className="pb-3 pr-4">Status</th>
                    <th className="pb-3 pr-4">Uploaded At</th>
                    <th className="pb-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {documents.map((doc) => {
                    const badge = getDocumentStatusBadge(doc);
                    return (
                      <tr key={doc.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                        <td className="py-3.5 pr-4 font-semibold text-slate-900 dark:text-slate-100">
                          <div className="flex items-center gap-2">
                            <FileText size={14} className="shrink-0 text-blue-600 dark:text-blue-400" />
                            <span className="max-w-[220px] truncate">{doc.fileName}</span>
                          </div>
                        </td>
                        <td className="py-3.5 pr-4 font-mono text-slate-600 dark:text-slate-300">
                          {formatInvoiceFileSize(doc.fileSize)}
                        </td>
                        <td className="py-3.5 pr-4 text-slate-600 dark:text-slate-300">
                          {doc.extractedSummary?.invoiceNumber || doc.extractedSummary?.vendorName || doc.extractedSummary?.poNumber ? (
                            <div className="space-y-0.5">
                              {doc.extractedSummary.invoiceNumber && (
                                <span className="block font-mono font-semibold text-slate-800 dark:text-slate-200">
                                  {doc.extractedSummary.invoiceNumber}
                                </span>
                              )}
                              {doc.extractedSummary.vendorName && (
                                <span className="block truncate max-w-[180px] text-[11px]">
                                  {doc.extractedSummary.vendorName}
                                </span>
                              )}
                            </div>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        <td className="py-3.5 pr-4">
                          <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[10px] font-bold ${badge.className}`}>
                            {badge.label}
                          </span>
                        </td>
                        <td className="py-3.5 pr-4 text-slate-500 dark:text-slate-400 whitespace-nowrap">
                          {formatDateTime(doc.uploadedAt)}
                        </td>
                        <td className="py-3.5 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleViewOrDownload(doc, false)}
                              disabled={Boolean(openingDocId)}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:border-blue-400 hover:text-blue-600 transition cursor-pointer"
                            >
                              <ExternalLink size={12} />
                              View
                            </button>
                            <button
                              type="button"
                              onClick={() => handleViewOrDownload(doc, true)}
                              disabled={Boolean(openingDocId)}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 transition cursor-pointer"
                            >
                              <Download size={12} />
                              Download
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>
    </div>
  );
};

export default UploadInvoicePdf;
