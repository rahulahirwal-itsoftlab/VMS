import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  FileText,
  FileUp,
  Receipt,
  RotateCcw,
  ScanLine,
  ShieldCheck,
  Trash2,
} from "lucide-react";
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
      (Array.isArray(draft.invoiceDraftItems) && draft.invoiceDraftItems.length > 0),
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
    <div className="mx-auto max-w-5xl space-y-6 pb-8">
      {/* Header Banner */}
      <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 shadow-sm dark:shadow-slate-950/40">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3.5">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#1E3A5F]/10 dark:bg-blue-950/60 text-[#1E3A5F] dark:text-blue-400 border border-[#1E3A5F]/15 dark:border-blue-800/60">
              <Receipt className="h-5 w-5" />
            </div>
            <div>
              <Link
                to="/invoices"
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 px-2.5 py-1 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:border-blue-300 dark:hover:border-blue-700 hover:text-blue-600 dark:hover:text-blue-400 transition"
              >
                <ArrowLeft size={13} />
                Back to Invoices
              </Link>
              <h1 className="mt-2.5 font-heading text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900 dark:text-slate-100">
                Create Invoice
              </h1>
              <p className="mt-1 text-xs sm:text-sm text-slate-500 dark:text-slate-400 max-w-2xl">
                Choose how you would like to create this vendor invoice. Both methods share the same validation, Purchase Order / GRN linking, and Three-Way Matching approval workflow.
              </p>
            </div>
          </div>
        </div>
      </div>

      {(ocrDraftSaved || manualDraftSaved) && (
        <section className="rounded-2xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/80 dark:bg-amber-950/30 p-4 sm:p-5 text-sm shadow-2xs">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-100 dark:bg-amber-900/50 text-amber-700 dark:text-amber-400">
                <RotateCcw size={17} />
              </div>
              <div>
                <p className="font-bold text-amber-950 dark:text-amber-200">
                  Unsaved in-progress invoice draft preserved
                </p>
                <p className="mt-0.5 text-xs text-amber-800 dark:text-amber-300">
                  Your entered fields remain saved so you can switch options or resume without losing work.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 pl-12 sm:pl-0">
              {ocrDraftSaved && (
                <div className="inline-flex items-center gap-1.5 rounded-xl border border-amber-300 dark:border-amber-800 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100 shadow-2xs">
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
                    className="ml-1 rounded p-0.5 text-slate-400 hover:text-red-600 transition cursor-pointer"
                    title="Discard PDF Upload draft"
                    aria-label="Discard PDF Upload draft"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              )}
              {manualDraftSaved && (
                <div className="inline-flex items-center gap-1.5 rounded-xl border border-amber-300 dark:border-amber-800 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100 shadow-2xs">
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
                    className="ml-1 rounded p-0.5 text-slate-400 hover:text-red-600 transition cursor-pointer"
                    title="Discard Manual draft"
                    aria-label="Discard Manual draft"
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
          className="group relative flex flex-col justify-between overflow-hidden rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-sm transition-all duration-200 hover:-translate-y-0.5 hover:border-blue-400 dark:hover:border-blue-600 hover:shadow-md"
        >
          <div>
            <div className="flex items-start justify-between gap-4">
              <div className="grid h-12 w-12 place-items-center rounded-2xl border border-blue-200/80 dark:border-blue-800/70 bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 transition-colors group-hover:bg-blue-600 group-hover:text-white group-hover:border-blue-600">
                <ScanLine size={24} />
              </div>
              <span className="inline-flex items-center gap-1 rounded-full border border-blue-200/70 dark:border-blue-800/70 bg-blue-50 dark:bg-blue-950/50 px-3 py-1 text-[11px] font-bold uppercase tracking-wide text-blue-700 dark:text-blue-300">
                Option 1 &bull; Automated
              </span>
            </div>

            <h2 className="mt-5 font-heading text-xl font-extrabold tracking-tight text-slate-900 dark:text-slate-100">
              Upload Invoice PDF
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-400">
              Select and upload a PDF invoice directly from your computer without filling manual invoice forms.
            </p>

            <ul className="mt-5 space-y-3 border-t border-slate-100 dark:border-slate-800 pt-4 text-xs font-medium text-slate-600 dark:text-slate-300">
              <li className="flex items-center gap-2.5">
                <FileUp size={15} className="shrink-0 text-blue-600 dark:text-blue-400" />
                <span>PDF files only (.pdf) from your computer file picker</span>
              </li>
              <li className="flex items-center gap-2.5">
                <CheckCircle2 size={15} className="shrink-0 text-emerald-600 dark:text-emerald-400" />
                <span>Saves PDF directly with upload &amp; extraction tracking</span>
              </li>
              <li className="flex items-center gap-2.5">
                <CheckCircle2 size={15} className="shrink-0 text-emerald-600 dark:text-emerald-400" />
                <span>View or download uploaded PDFs anytime; prevents duplicates</span>
              </li>
              <li className="flex items-center gap-2.5">
                <ShieldCheck size={15} className="shrink-0 text-blue-600 dark:text-blue-400" />
                <span>No manual entry required — incomplete data stays unverified</span>
              </li>
            </ul>
          </div>

          <div className="mt-6 flex items-center justify-between rounded-xl bg-blue-600 px-4 py-3 text-sm font-semibold text-white shadow-sm shadow-blue-600/20 transition group-hover:bg-blue-700">
            <span>Upload Invoice PDF</span>
            <ArrowRight size={16} className="transition group-hover:translate-x-0.5" />
          </div>
        </Link>

        {/* Option 2: Create Invoice Manually */}
        <Link
          to="/invoices/create"
          data-testid="invoice-option-manual"
          className="group relative flex flex-col justify-between overflow-hidden rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-sm transition-all duration-200 hover:-translate-y-0.5 hover:border-slate-400 dark:hover:border-slate-600 hover:shadow-md"
        >
          <div>
            <div className="flex items-start justify-between gap-4">
              <div className="grid h-12 w-12 place-items-center rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-[#1E3A5F] dark:text-slate-200 transition-colors group-hover:bg-[#1E3A5F] group-hover:text-white group-hover:border-[#1E3A5F]">
                <FileText size={24} />
              </div>
              <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 px-3 py-1 text-[11px] font-bold uppercase tracking-wide text-slate-700 dark:text-slate-300">
                Option 2 &bull; Standard Form
              </span>
            </div>

            <h2 className="mt-5 font-heading text-xl font-extrabold tracking-tight text-slate-900 dark:text-slate-100">
              Create Invoice Manually
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-400">
              Enter invoice details manually without automatic extraction.
            </p>

            <ul className="mt-5 space-y-3 border-t border-slate-100 dark:border-slate-800 pt-4 text-xs font-medium text-slate-600 dark:text-slate-300">
              <li className="flex items-center gap-2.5">
                <CheckCircle2 size={15} className="shrink-0 text-emerald-600 dark:text-emerald-400" />
                <span>Select Vendor, approved Purchase Order &amp; linked GRN</span>
              </li>
              <li className="flex items-center gap-2.5">
                <CheckCircle2 size={15} className="shrink-0 text-emerald-600 dark:text-emerald-400" />
                <span>Enter Invoice Number, dates, payment terms &amp; description</span>
              </li>
              <li className="flex items-center gap-2.5">
                <CheckCircle2 size={15} className="shrink-0 text-emerald-600 dark:text-emerald-400" />
                <span>Verify item quantities, unit prices, GST, discounts &amp; charges</span>
              </li>
              <li className="flex items-center gap-2.5">
                <FileUp size={15} className="shrink-0 text-slate-500 dark:text-slate-400" />
                <span>Attach supporting vendor invoice PDF document</span>
              </li>
            </ul>
          </div>

          <div className="mt-6 flex items-center justify-between rounded-xl border border-[#1E3A5F] bg-[#1E3A5F] px-4 py-3 text-sm font-semibold text-white shadow-sm transition group-hover:bg-[#162E4C] dark:border-slate-700 dark:bg-slate-800 dark:group-hover:bg-slate-700">
            <span>{manualDraftSaved ? "Continue Manual Invoice Draft" : "Create Invoice Manually"}</span>
            <ArrowRight size={16} className="transition group-hover:translate-x-0.5" />
          </div>
        </Link>
      </div>
    </div>
  );
};

export default InvoiceCreateEntry;
