import { ArrowLeft, ArrowRight, CheckCircle2, FileText, FileUp, RotateCcw, ScanLine, ShieldCheck, Trash2 } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";

const INVOICE_DRAFT_STORAGE_KEY = "vms_invoice_drafts_v1";

const readSavedModeDrafts = () => {
  try {
    const raw = window.sessionStorage.getItem(INVOICE_DRAFT_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
};

const hasMeaningfulDraft = (draft) => {
  if (!draft || typeof draft !== "object") return false;
  const f = draft.formData || {};
  return Boolean(
    f.purchaseOrderId ||
      draft.selectedPurchaseOrder?.id ||
      draft.ocrResultData?.ocrDocument?.id ||
      draft.ocrResultData?.draftId ||
      f.description?.trim() ||
      f.remarks?.trim() ||
      (Array.isArray(draft.invoiceDraftItems) && draft.invoiceDraftItems.length > 0)
  );
};

/**
 * Invoice Creation Selection Screen.
 * Allows Case Manager to choose between:
 *  1. Upload Invoice PDF (PDF extraction/OCR + auto-linking + editable verification)
 *  2. Create Invoice Manually (Vendor, PO, GRN & line item manual entry)
 * Both options feed into the same backend validation and Three-Way Matching workflow.
 */
const InvoiceCreateEntry = () => {
  const [savedDrafts, setSavedDrafts] = useState(() => readSavedModeDrafts());
  const ocrDraftSaved = hasMeaningfulDraft(savedDrafts.OCR);
  const manualDraftSaved = hasMeaningfulDraft(savedDrafts.MANUAL);

  const discardDraft = (mode) => {
    try {
      const current = readSavedModeDrafts();
      delete current[mode];
      if (Object.keys(current).length === 0) {
        window.sessionStorage.removeItem(INVOICE_DRAFT_STORAGE_KEY);
      } else {
        window.sessionStorage.setItem(INVOICE_DRAFT_STORAGE_KEY, JSON.stringify(current));
      }
      setSavedDrafts(current);
    } catch {
      // ignore storage failure
    }
  };

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex items-start gap-3">
        <Link
          to="/invoices"
          className="mt-0.5 rounded-lg p-2 text-slate-600 transition hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-900"
          title="Back to Invoices"
        >
          <ArrowLeft size={20} />
        </Link>
        <div>
          <h1 className="font-heading text-2xl font-bold text-slate-950 dark:text-slate-100">
            Create Invoice
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Choose how you would like to create this vendor invoice. Both methods share the same validation, Purchase Order / GRN linking, and Three-Way Matching approval workflow.
          </p>
        </div>
      </div>

      {(ocrDraftSaved || manualDraftSaved) && (
        <section className="rounded-2xl border border-amber-200 bg-amber-50/80 p-4 text-sm dark:border-amber-900/60 dark:bg-amber-950/30">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-2.5">
              <RotateCcw size={18} className="mt-0.5 shrink-0 text-amber-700 dark:text-amber-400" />
              <div>
                <p className="font-bold text-amber-950 dark:text-amber-200">
                  Unsaved in-progress invoice draft preserved
                </p>
                <p className="mt-0.5 text-xs text-amber-800 dark:text-amber-300">
                  Your entered fields remain saved so you can switch options or resume without losing work.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {ocrDraftSaved && (
                <div className="inline-flex items-center gap-1 rounded-xl border border-amber-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-800 dark:border-amber-800 dark:bg-slate-900 dark:text-slate-100">
                  <Link
                    to="/invoices/create/ocr"
                    className="text-blue-700 hover:underline dark:text-blue-400"
                  >
                    Resume PDF Upload Draft
                    {savedDrafts.OCR?.selectedPurchaseOrder?.poNumber
                      ? ` (${savedDrafts.OCR.selectedPurchaseOrder.poNumber})`
                      : ""}
                  </Link>
                  <button
                    type="button"
                    onClick={() => discardDraft("OCR")}
                    className="ml-1 rounded p-0.5 text-slate-400 hover:text-red-600"
                    title="Discard PDF Upload draft"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              )}
              {manualDraftSaved && (
                <div className="inline-flex items-center gap-1 rounded-xl border border-amber-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-800 dark:border-amber-800 dark:bg-slate-900 dark:text-slate-100">
                  <Link
                    to="/invoices/create"
                    className="text-blue-700 hover:underline dark:text-blue-400"
                  >
                    Resume Manual Draft
                    {savedDrafts.MANUAL?.selectedPurchaseOrder?.poNumber
                      ? ` (${savedDrafts.MANUAL.selectedPurchaseOrder.poNumber})`
                      : ""}
                  </Link>
                  <button
                    type="button"
                    onClick={() => discardDraft("MANUAL")}
                    className="ml-1 rounded p-0.5 text-slate-400 hover:text-red-600"
                    title="Discard Manual draft"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              )}
            </div>
          </div>
        </section>
      )}

      <div className="grid gap-6 md:grid-cols-2">
        {/* Option 1: Upload Invoice PDF */}
        <Link
          to="/invoices/create/ocr"
          data-testid="invoice-option-upload-pdf"
          className="group flex flex-col justify-between rounded-2xl border border-slate-200/90 bg-white p-6 shadow-sm transition-all hover:border-blue-400 hover:shadow-md dark:border-slate-800 dark:bg-slate-900 dark:hover:border-blue-600"
        >
          <div>
            <div className="flex items-start justify-between gap-4">
              <div className="grid h-12 w-12 place-items-center rounded-xl bg-blue-50 text-blue-600 transition group-hover:bg-blue-600 group-hover:text-white dark:bg-blue-950/60 dark:text-blue-400">
                <ScanLine size={24} />
              </div>
              <span className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide text-blue-700 dark:bg-blue-950/50 dark:text-blue-300">
                Option 1 • Automated
              </span>
            </div>

            <h2 className="mt-5 font-heading text-lg font-bold text-slate-950 dark:text-slate-100">
              Upload Invoice PDF
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-400">
              Upload an invoice PDF and let the system automatically extract invoice information.
            </p>

            <ul className="mt-5 space-y-2.5 border-t border-slate-100 pt-4 text-xs text-slate-600 dark:border-slate-800 dark:text-slate-300">
              <li className="flex items-center gap-2">
                <FileUp size={15} className="shrink-0 text-blue-600 dark:text-blue-400" />
                <span>Drag &amp; drop or browse vendor invoice PDF / scanned image</span>
              </li>
              <li className="flex items-center gap-2">
                <CheckCircle2 size={15} className="shrink-0 text-emerald-600 dark:text-emerald-400" />
                <span>Auto-extract Vendor, Invoice No, PO, GST, items &amp; Grand Total</span>
              </li>
              <li className="flex items-center gap-2">
                <CheckCircle2 size={15} className="shrink-0 text-emerald-600 dark:text-emerald-400" />
                <span>Auto-links matching Vendor, Purchase Order &amp; approved GRN</span>
              </li>
              <li className="flex items-center gap-2">
                <ShieldCheck size={15} className="shrink-0 text-blue-600 dark:text-blue-400" />
                <span>Review &amp; edit all extracted fields; preserves original PDF</span>
              </li>
            </ul>
          </div>

          <div className="mt-6 flex items-center justify-between rounded-xl bg-blue-600 px-4 py-3 text-sm font-semibold text-white transition group-hover:bg-blue-700">
            <span>{ocrDraftSaved ? "Continue Upload Invoice PDF Draft" : "Upload Invoice PDF"}</span>
            <ArrowRight size={16} className="transition group-hover:translate-x-0.5" />
          </div>
        </Link>

        {/* Option 2: Create Invoice Manually */}
        <Link
          to="/invoices/create"
          data-testid="invoice-option-manual"
          className="group flex flex-col justify-between rounded-2xl border border-slate-200/90 bg-white p-6 shadow-sm transition-all hover:border-slate-400 hover:shadow-md dark:border-slate-800 dark:bg-slate-900 dark:hover:border-slate-600"
        >
          <div>
            <div className="flex items-start justify-between gap-4">
              <div className="grid h-12 w-12 place-items-center rounded-xl bg-slate-100 text-slate-700 transition group-hover:bg-slate-900 group-hover:text-white dark:bg-slate-800 dark:text-slate-200">
                <FileText size={24} />
              </div>
              <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                Option 2 • Standard Form
              </span>
            </div>

            <h2 className="mt-5 font-heading text-lg font-bold text-slate-950 dark:text-slate-100">
              Create Invoice Manually
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-400">
              Enter invoice details manually without automatic extraction.
            </p>

            <ul className="mt-5 space-y-2.5 border-t border-slate-100 pt-4 text-xs text-slate-600 dark:border-slate-800 dark:text-slate-300">
              <li className="flex items-center gap-2">
                <CheckCircle2 size={15} className="shrink-0 text-emerald-600 dark:text-emerald-400" />
                <span>Select Vendor, approved Purchase Order &amp; linked GRN</span>
              </li>
              <li className="flex items-center gap-2">
                <CheckCircle2 size={15} className="shrink-0 text-emerald-600 dark:text-emerald-400" />
                <span>Enter Invoice Number, dates, payment terms &amp; description</span>
              </li>
              <li className="flex items-center gap-2">
                <CheckCircle2 size={15} className="shrink-0 text-emerald-600 dark:text-emerald-400" />
                <span>Verify item quantities, unit prices, GST, discounts &amp; charges</span>
              </li>
              <li className="flex items-center gap-2">
                <FileUp size={15} className="shrink-0 text-slate-500 dark:text-slate-400" />
                <span>Attach supporting vendor invoice PDF document</span>
              </li>
            </ul>
          </div>

          <div className="mt-6 flex items-center justify-between rounded-xl border border-slate-300 bg-slate-900 px-4 py-3 text-sm font-semibold text-white transition group-hover:bg-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:group-hover:bg-slate-700">
            <span>{manualDraftSaved ? "Continue Manual Invoice Draft" : "Create Invoice Manually"}</span>
            <ArrowRight size={16} className="transition group-hover:translate-x-0.5" />
          </div>
        </Link>
      </div>
    </div>
  );
};

export default InvoiceCreateEntry;
