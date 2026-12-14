import {
  CheckCircle2,
  Download,
  Eye,
  FileImage,
  FileText,
  Loader2,
  ShieldCheck,
  Trash2,
  UploadCloud,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import api from "../../api/axios";
import {
  deleteVendorDocument,
  downloadVendorDocument,
  getVendorDocuments,
  replaceVendorDocument,
  uploadVendorDocument,
} from "../../services/vendorService";
import { getErrorMessage, notify } from "../../utils/feedback";

const VENDOR_DOCUMENT_TYPES = [
  { type: "GST_CERTIFICATE", label: "GST Certificate" },
  { type: "PAN_CARD", label: "PAN Card" },
  { type: "VENDOR_AGREEMENT", label: "Vendor Agreement" },
  { type: "CANCELLED_CHEQUE", label: "Cancelled Cheque" },
  { type: "MSME_CERTIFICATE", label: "MSME Certificate" },
  { type: "BANK_PROOF", label: "Bank Proof" },
  { type: "ADDITIONAL_DOCUMENT", label: "Additional Document" },
];

const API_ORIGIN = (api.defaults.baseURL || "http://localhost:5000/api").replace(/\/api\/?$/, "");
const ACCEPTED_FILE_TYPES = ".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg";

const formatSize = (bytes = 0) => {
  if (!bytes) return "-";
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

const getPreviewUrl = (document) => {
  if (!document?.fileUrl) return "";
  if (document.fileUrl.startsWith("http")) return document.fileUrl;
  return `${API_ORIGIN}${document.fileUrl}`;
};

const DocumentRow = ({
  document,
  label,
  onDelete,
  onDownload,
  onPreview,
  onReplace,
  progress,
  busy,
  readOnly = false,
}) => {
  const isImage = Boolean(document?.mimeType?.startsWith("image/"));
  const DocIcon = isImage ? FileImage : FileText;

  return (
    <div
      className={`group rounded-xl border p-4 transition-all ${
        document
          ? "border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950/50 hover:border-blue-300/80 dark:hover:border-blue-800/70 hover:shadow-sm"
          : "border-dashed border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/20"
      }`}
    >
      <div className="flex flex-col gap-3.5 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex min-w-0 items-start gap-3.5">
          <div
            className={`mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border ${
              document
                ? "border-blue-200/80 dark:border-blue-800/60 bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400"
                : "border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-400 dark:text-slate-500"
            }`}
          >
            <DocIcon className="h-5 w-5" />
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">{label}</p>
              {document ? (
                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/20 bg-emerald-50 dark:bg-emerald-950/40 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                  <CheckCircle2 className="h-3 w-3" />
                  Uploaded
                </span>
              ) : (
                <span className="inline-flex items-center rounded-full border border-slate-200 dark:border-slate-700 bg-slate-100/80 dark:bg-slate-800/70 px-2 py-0.5 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Not uploaded
                </span>
              )}
            </div>

            {document ? (
              <div className="mt-1 space-y-0.5">
                <p
                  className="truncate text-sm font-medium text-slate-700 dark:text-slate-300"
                  title={document.originalFileName}
                >
                  {document.originalFileName}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {formatSize(document.fileSize)} &middot; Uploaded{" "}
                  {document.uploadedAt ? new Date(document.uploadedAt).toLocaleString() : "-"} by{" "}
                  <span className="font-medium text-slate-600 dark:text-slate-300">{document.uploadedBy}</span>
                </p>
              </div>
            ) : (
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Accepted formats: PDF, PNG, JPG, or JPEG (max 10 MB).
              </p>
            )}

            {progress > 0 && progress < 100 && (
              <div className="mt-3 flex items-center gap-2.5">
                <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                  <div
                    className="h-full rounded-full bg-blue-600 transition-all duration-200"
                    style={{ width: `${progress}%` }}
                  />
                </div>
                <span className="text-xs font-semibold tabular-nums text-blue-600 dark:text-blue-400">
                  {progress}%
                </span>
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0 pl-13 lg:pl-0">
          {document && (
            <>
              <button
                type="button"
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition cursor-pointer shadow-2xs"
                onClick={onPreview}
              >
                <Eye size={14} className="text-blue-600 dark:text-blue-400" />
                Preview
              </button>
              <button
                type="button"
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition cursor-pointer shadow-2xs"
                onClick={onDownload}
              >
                <Download size={14} />
                Download
              </button>
            </>
          )}
          {!readOnly && (
            <label className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-blue-200 dark:border-blue-800/80 bg-blue-50/70 dark:bg-blue-950/30 px-3 text-xs font-semibold text-blue-700 dark:text-blue-400 hover:bg-blue-100/80 dark:hover:bg-blue-900/50 transition shadow-2xs">
              {busy ? <Loader2 className="animate-spin" size={14} /> : <UploadCloud size={14} />}
              {document ? "Replace" : "Upload"}
              <input
                className="hidden"
                type="file"
                accept={ACCEPTED_FILE_TYPES}
                disabled={busy}
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = "";
                  if (file) onReplace(file, document);
                }}
              />
            </label>
          )}
          {document && !readOnly && (
            <button
              type="button"
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-red-200 dark:border-red-900/70 bg-red-50/60 dark:bg-red-950/20 px-3 text-xs font-semibold text-red-700 dark:text-red-400 hover:bg-red-100/80 dark:hover:bg-red-950/40 transition cursor-pointer shadow-2xs"
              disabled={busy}
              onClick={onDelete}
            >
              <Trash2 size={14} />
              Delete
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

const DocumentPreviewModal = ({ previewState, onClose, onDownload }) => {
  useEffect(() => {
    if (!previewState) return undefined;
    const onKeyDown = (event) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [previewState, onClose]);

  if (!previewState) return null;

  const { document, objectUrl, loading, error } = previewState;
  const isImage = Boolean(document?.mimeType?.startsWith("image/"));

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label={`Preview ${document?.originalFileName || "document"}`}
      onClick={onClose}
    >
      <div
        className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 px-5 py-4 bg-slate-50/70 dark:bg-slate-900">
          <div className="min-w-0">
            <h3 className="truncate text-sm font-bold text-slate-900 dark:text-slate-100">
              {document?.documentName || "Supporting Document"}
            </h3>
            <p className="truncate text-xs text-slate-500 dark:text-slate-400">
              {document?.originalFileName} ({formatSize(document?.fileSize)})
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onDownload}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 transition cursor-pointer"
            >
              <Download size={14} />
              Download
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close document preview"
              className="inline-flex h-9 w-9 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200 transition cursor-pointer"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-auto bg-slate-100/70 dark:bg-slate-950 p-4 flex items-center justify-center min-h-[55vh]">
          {loading ? (
            <div className="flex flex-col items-center gap-2.5 text-slate-500 dark:text-slate-400">
              <Loader2 className="h-7 w-7 animate-spin text-blue-600" />
              <p className="text-xs font-medium">Loading document preview...</p>
            </div>
          ) : error ? (
            <div className="max-w-md text-center space-y-3">
              <p className="text-sm font-semibold text-red-600 dark:text-red-400">{error}</p>
              <a
                href={getPreviewUrl(document)}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-9 items-center gap-2 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white hover:bg-blue-700 transition"
              >
                Open Document Directly
              </a>
            </div>
          ) : isImage ? (
            <img
              src={objectUrl}
              alt={document?.originalFileName || "Vendor Document"}
              className="max-h-[72vh] w-auto rounded-xl border border-slate-200 dark:border-slate-800 object-contain shadow-sm"
            />
          ) : (
            <iframe
              src={objectUrl}
              title={document?.originalFileName || "Vendor Document"}
              className="h-[72vh] w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-white"
            />
          )}
        </div>
      </div>
    </div>
  );
};

const VendorDocumentsPanel = ({ vendorId, initialDocuments = [], readOnly = false }) => {
  const [documents, setDocuments] = useState(initialDocuments);
  const [loading, setLoading] = useState(Boolean(vendorId));
  const [progressByType, setProgressByType] = useState({});
  const [busyKey, setBusyKey] = useState("");
  const [previewState, setPreviewState] = useState(null);

  const documentsByType = useMemo(() => {
    const grouped = new Map();
    documents.forEach((document) => {
      if (!grouped.has(document.documentType)) grouped.set(document.documentType, []);
      grouped.get(document.documentType).push(document);
    });
    return grouped;
  }, [documents]);

  const uploadedCategoriesCount = useMemo(
    () => VENDOR_DOCUMENT_TYPES.filter(({ type }) => (documentsByType.get(type) || []).length > 0).length,
    [documentsByType],
  );

  const loadDocuments = useCallback(async () => {
    if (!vendorId) return;
    try {
      setLoading(true);
      setDocuments(await getVendorDocuments(vendorId));
    } catch (error) {
      notify.error(getErrorMessage(error, "Vendor documents could not be loaded."));
    } finally {
      setLoading(false);
    }
  }, [vendorId]);

  useEffect(() => {
    setDocuments(initialDocuments);
  }, [initialDocuments]);

  useEffect(() => {
    loadDocuments();
  }, [loadDocuments]);

  const closePreview = useCallback(() => {
    setPreviewState((current) => {
      if (current?.objectUrl) {
        window.URL.revokeObjectURL(current.objectUrl);
      }
      return null;
    });
  }, []);

  useEffect(() => () => {
    if (previewState?.objectUrl) {
      window.URL.revokeObjectURL(previewState.objectUrl);
    }
  }, [previewState?.objectUrl]);

  const handlePreview = async (document) => {
    if (!vendorId || !document?.id) return;
    setPreviewState({ document, objectUrl: "", loading: true, error: "" });
    try {
      const res = await api.get(`/v1/vendors/${vendorId}/documents/${document.id}/download`, {
        responseType: "blob",
      });
      const blob = new Blob([res.data], { type: document.mimeType || "application/pdf" });
      const objectUrl = window.URL.createObjectURL(blob);
      setPreviewState({ document, objectUrl, loading: false, error: "" });
    } catch (error) {
      setPreviewState({
        document,
        objectUrl: "",
        loading: false,
        error: getErrorMessage(error, "Preview could not be loaded. Use Download instead."),
      });
    }
  };

  const validateFile = (file) => {
    const allowed = ["application/pdf", "image/png", "image/jpeg"];
    if (!allowed.includes(file.type)) {
      notify.error("Only PDF, PNG, JPG, and JPEG files are allowed.");
      return false;
    }
    if (file.size > 10 * 1024 * 1024) {
      notify.error("Document size must be 10 MB or smaller.");
      return false;
    }
    return true;
  };

  const handleUpload = async (type, label, file, existingDocument) => {
    if (!vendorId) {
      notify.warning("Create the vendor before uploading documents.");
      return;
    }
    if (!validateFile(file)) return;

    const key = existingDocument?.id || type;
    try {
      setBusyKey(key);
      const onUploadProgress = (event) => {
        const percent = event.total ? Math.round((event.loaded * 100) / event.total) : 0;
        setProgressByType((current) => ({ ...current, [key]: percent }));
      };
      if (existingDocument) {
        await replaceVendorDocument(vendorId, existingDocument.id, { file, documentType: type, documentName: label }, onUploadProgress);
        notify.success("Vendor document replaced.");
      } else {
        await uploadVendorDocument(vendorId, { file, documentType: type, documentName: label }, onUploadProgress);
        notify.success("Vendor document uploaded.");
      }
      await loadDocuments();
    } catch (error) {
      notify.error(getErrorMessage(error, "Vendor document operation failed."));
    } finally {
      setBusyKey("");
      setProgressByType((current) => ({ ...current, [key]: 0 }));
    }
  };

  const handleDelete = async (document) => {
    try {
      setBusyKey(document.id);
      await deleteVendorDocument(vendorId, document.id);
      notify.success("Vendor document deleted.");
      await loadDocuments();
    } catch (error) {
      notify.error(getErrorMessage(error, "Vendor document could not be deleted."));
    } finally {
      setBusyKey("");
    }
  };

  if (!vendorId) {
    return (
      <section className="overflow-hidden rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm dark:shadow-slate-950/40">
        <div className="flex items-center gap-3 border-b border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 px-5 sm:px-6 py-4">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-slate-100 font-heading">
              KYC &amp; Supporting Documents
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Available immediately after saving the vendor record.
            </p>
          </div>
        </div>
        <div className="p-5 sm:p-6">
          <div className="flex items-center gap-3 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950/40 p-4 text-sm text-slate-600 dark:text-slate-300">
            <UploadCloud className="h-5 w-5 shrink-0 text-blue-600 dark:text-blue-400" />
            <span>
              Documents can be uploaded after the vendor is created. Click{" "}
              <strong className="font-semibold text-slate-800 dark:text-slate-100">Create Vendor</strong> first to unlock GST, PAN, Bank, and Agreement uploads.
            </span>
          </div>
        </div>
      </section>
    );
  }

  return (
    <>
      <section className="overflow-hidden rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm dark:shadow-slate-950/40">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 px-5 sm:px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400">
              <FileText className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-slate-100 font-heading">
                KYC &amp; Supporting Documents
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                PDF, PNG, JPG, or JPEG. Maximum file size 10 MB per document.
              </p>
            </div>
          </div>

          <span className="inline-flex items-center self-start sm:self-auto rounded-full border border-blue-200/80 dark:border-blue-800/70 bg-blue-50 dark:bg-blue-950/40 px-3 py-1 text-xs font-semibold tabular-nums text-blue-700 dark:text-blue-300">
            {uploadedCategoriesCount} / {VENDOR_DOCUMENT_TYPES.length} Categories Uploaded
          </span>
        </div>

        <div className="p-5 sm:p-6">
          {loading ? (
            <div className="flex h-32 items-center justify-center gap-2 text-sm text-slate-500 dark:text-slate-400">
              <Loader2 className="animate-spin text-blue-600" size={18} />
              Loading documents...
            </div>
          ) : (
            <div className="space-y-3">
              {VENDOR_DOCUMENT_TYPES.map(({ type, label }) => {
                const items = documentsByType.get(type) || [];
                const primary = items[0];
                const rows = type === "ADDITIONAL_DOCUMENT" && items.length ? [...items, undefined] : [primary];
                return rows.map((document, index) => (
                  <DocumentRow
                    key={document?.id || `${type}-${index}`}
                    label={type === "ADDITIONAL_DOCUMENT" && document ? document.documentName : label}
                    document={document}
                    progress={progressByType[document?.id || type] || 0}
                    busy={busyKey === (document?.id || type)}
                    readOnly={readOnly}
                    onPreview={() => handlePreview(document)}
                    onReplace={(file, existing) => !readOnly && handleUpload(type, label, file, existing)}
                    onDelete={() => !readOnly && handleDelete(document)}
                    onDownload={() => downloadVendorDocument(vendorId, document)}
                  />
                ));
              })}
            </div>
          )}
        </div>
      </section>

      <DocumentPreviewModal
        previewState={previewState}
        onClose={closePreview}
        onDownload={() => {
          if (previewState?.document) {
            downloadVendorDocument(vendorId, previewState.document);
          }
        }}
      />
    </>
  );
};

export default VendorDocumentsPanel;
