import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  Building2,
  Calculator,
  CheckCircle2,
  ChevronDown,
  Download,
  Eye,
  FileText,
  FileUp,
  Layers,
  Loader2,
  PackageCheck,
  Receipt,
  RotateCcw,
  Save,
  ScanLine,
  Send,
  ShieldCheck,
  Trash2,
  Upload,
} from "lucide-react";
import { Component, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";

import api from "../../api/axios";
import {
  createInvoice,
  downloadUploadedAttachment,
  getApprovedPurchaseOrdersForInvoice,
  getApprovedVendorsForInvoice,
  getInvoiceById,
  getNextInvoiceNumber,
  getOcrInvoiceDraft,
  getPurchaseOrderForInvoice,
  startInvoiceOcrJob,
  updateInvoice,
  waitForOcrInvoiceDraft,
} from "../../services/invoiceService";

import { RequiredLabel } from "../../components/common/FormValidation";
import DateInput from "../../components/common/DateInput";
import { getErrorMessage, notify } from "../../utils/feedback";
import {
  formatInvoiceFileSize,
  INVOICE_PDF_ACCEPT,
  INVALID_INVOICE_PDF_MESSAGE,
  validateInvoicePdfFile,
} from "../../utils/invoiceFileValidation";
import { fieldErrorClass } from "../../utils/validationMatrix";

class InvoiceCreateErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, errorInfo) {
    console.error("[InvoiceCreateErrorBoundary] Caught UI rendering error:", error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="max-w-2xl mx-auto my-12 rounded-2xl border border-red-200 bg-red-50 p-8 text-center text-red-950 space-y-4 shadow-lg">
          <div className="inline-flex h-12 w-12 items-center justify-center rounded-full bg-red-100 text-red-600 font-bold text-xl">
            !
          </div>
          <h2 className="text-xl font-bold text-red-900">Invoice Creation Interface Error</h2>
          <p className="text-sm text-red-700 leading-relaxed">
            {this.state.error?.message || "A rendering issue occurred. You can safely retry or navigate back to invoice history."}
          </p>
          <div className="pt-2 flex justify-center gap-3">
            <button
              type="button"
              onClick={() => this.setState({ hasError: false, error: null })}
              className="rounded-lg bg-red-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-red-700 transition shadow-sm"
            >
              Retry Form
            </button>
            <Link
              to="/invoices"
              className="rounded-lg border border-slate-300 bg-white px-5 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 transition shadow-sm"
            >
              Back to Invoices
            </Link>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

const OcrProgressStepper = ({ ocrStep, onRetry, onUploadAnother, onContinueManual }) => {
  if (!ocrStep) return null;

  const stateMessages = {
    IDLE: "Upload a PDF invoice document to extract details.",
    UPLOADING: "Uploading PDF document...",
    PARSING: "Extracting invoice details using OCR...",
    EXTRACTING: "Extracting invoice details using OCR...",
    MATCHING_VENDOR: "Matching vendor master details...",
    MATCHING_PO: "Matching purchase order from database...",
    COMPLETED: "Invoice details extracted successfully. Please review the information before creating the invoice.",
    PARTIAL_SUCCESS: "Some invoice details could not be detected. Please review and complete the missing fields.",
    FAILED: "Unable to process this document. Please try again or enter invoice details manually.",
    INVALID_FILE: INVALID_INVOICE_PDF_MESSAGE,
  };

  const isErrorState = ocrStep === "FAILED" || ocrStep === "INVALID_FILE";
  const isDoneState = ocrStep === "COMPLETED";

  return (
    <div
      className={`mt-4 rounded-xl border p-4 text-xs space-y-3 ${
        isErrorState
          ? "border-red-200 dark:border-red-900/60 bg-red-50/70 dark:bg-red-950/30"
          : isDoneState
            ? "border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/60 dark:bg-emerald-950/30"
            : "border-blue-200 dark:border-blue-900/60 bg-blue-50/60 dark:bg-blue-950/30"
      }`}
    >
      <div
        className={`flex items-center justify-between border-b pb-2.5 ${
          isErrorState
            ? "border-red-200/80 dark:border-red-900/50"
            : isDoneState
              ? "border-emerald-200/80 dark:border-emerald-900/50"
              : "border-blue-200/80 dark:border-blue-900/50"
        }`}
      >
        <span
          className={`font-bold uppercase tracking-wider flex items-center gap-2 ${
            isErrorState
              ? "text-red-800 dark:text-red-300"
              : isDoneState
                ? "text-emerald-800 dark:text-emerald-300"
                : "text-blue-900 dark:text-blue-200"
          }`}
        >
          {isDoneState ? (
            <CheckCircle2 size={14} />
          ) : isErrorState ? (
            <AlertCircle size={14} />
          ) : (
            <Loader2 size={14} className="animate-spin" />
          )}
          {stateMessages[ocrStep] || "Processing invoice document..."}
        </span>
      </div>

      <p className="text-slate-700 dark:text-slate-300 font-medium leading-relaxed">
        {stateMessages[ocrStep] || "Review extracted invoice metadata below."}
      </p>

      {/* Action Buttons */}
      <div className="flex flex-wrap items-center gap-2 pt-1">
        {onRetry && (ocrStep === "FAILED" || ocrStep === "INVALID_FILE") && (
          <button
            type="button"
            onClick={onRetry}
            className="rounded-xl bg-blue-600 px-3.5 py-2 font-semibold text-white hover:bg-blue-700 transition shadow-2xs cursor-pointer"
          >
            Retry OCR
          </button>
        )}
        {onUploadAnother && (
          <button
            type="button"
            onClick={onUploadAnother}
            className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition shadow-2xs cursor-pointer"
          >
            Upload Another File
          </button>
        )}
        {onContinueManual && (
          <button
            type="button"
            onClick={onContinueManual}
            className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition shadow-2xs cursor-pointer"
          >
            Continue Manually
          </button>
        )}
      </div>
    </div>
  );
};

const FormSectionHeader = ({ icon: Icon, title, subtitle, badge }) => (
  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 px-5 sm:px-6 py-4">
    <div className="flex items-center gap-3">
      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400">
        <Icon className="h-5 w-5" />
      </div>
      <div>
        <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-slate-100 font-heading">
          {title}
        </h2>
        {subtitle && (
          <p className="text-xs text-slate-500 dark:text-slate-400">{subtitle}</p>
        )}
      </div>
    </div>
    {badge}
  </div>
);

const input =
  "h-11 w-full rounded-xl border border-slate-300 dark:border-slate-700/80 bg-white dark:bg-slate-950 px-3.5 text-sm font-medium text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 outline-none transition-all shadow-2xs hover:border-slate-400 dark:hover:border-slate-600 focus:border-blue-600 dark:focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 disabled:cursor-not-allowed disabled:opacity-60";
const readOnly =
  "h-11 w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/70 px-3.5 text-sm font-semibold text-slate-700 dark:text-slate-200";
const currency = (value) => `Rs. ${Number(value || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const companyName = import.meta.env.VITE_COMPANY_NAME || "";
const companyGst = import.meta.env.VITE_COMPANY_GST || "";
const companyAddress = import.meta.env.VITE_COMPANY_ADDRESS || "";
const INVOICE_DRAFT_STORAGE_KEY = "vms_invoice_drafts_v1";

const readSavedModeDraft = (modeKey) => {
  try {
    const raw = window.sessionStorage.getItem(INVOICE_DRAFT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed?.[modeKey] || null;
  } catch {
    return null;
  }
};

const writeSavedModeDraft = (modeKey, draftPayload) => {
  try {
    const raw = window.sessionStorage.getItem(INVOICE_DRAFT_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    const next = { ...(parsed && typeof parsed === "object" ? parsed : {}), [modeKey]: draftPayload };
    window.sessionStorage.setItem(INVOICE_DRAFT_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore sessionStorage quota errors
  }
};

const clearSavedModeDraft = (modeKey) => {
  try {
    const raw = window.sessionStorage.getItem(INVOICE_DRAFT_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return;
    delete parsed[modeKey];
    if (Object.keys(parsed).length === 0) {
      window.sessionStorage.removeItem(INVOICE_DRAFT_STORAGE_KEY);
    } else {
      window.sessionStorage.setItem(INVOICE_DRAFT_STORAGE_KEY, JSON.stringify(parsed));
    }
  } catch {
    // ignore storage errors
  }
};

const resolveBackendFileUrl = (fileUrl) => {
  if (!fileUrl) return null;
  if (/^https?:/i.test(fileUrl)) return fileUrl;
  const base = String(api?.defaults?.baseURL || "").replace(new RegExp("/api/?$"), "");
  return `${base}${fileUrl.startsWith("/") ? "" : "/"}${fileUrl}`;
};
const INVOICE_CATEGORIES = [
  { value: "TAX_INVOICE", label: "Tax Invoice" },
  { value: "PROFORMA_INVOICE", label: "Proforma Invoice" },
  { value: "DEBIT_NOTE", label: "Debit Note" },
  { value: "CREDIT_NOTE", label: "Credit Note" },
  { value: "COMMERCIAL_INVOICE", label: "Commercial Invoice" },
  { value: "SERVICE_INVOICE", label: "Service Invoice" },
  { value: "PURCHASE_INVOICE", label: "Purchase Invoice" },
  { value: "RECURRING_INVOICE", label: "Recurring Invoice" },
  { value: "OTHER", label: "Other" },
];
const debugInvoiceCreate = (...args) => {
  if (import.meta.env.DEV) console.debug(...args);
};
/**
 * [OCR UI] structured log - only fires in dev, never logs JWT / passwords / OTP / secrets.
 */
const ocrUI = (stage, details = {}) => {
  if (!import.meta.env.DEV) return;
  const safe = { ...details };
  if (safe.email !== undefined) safe.email = '[REDACTED]';
  if (safe.phone !== undefined) safe.phone = '[REDACTED]';
  if (safe.password !== undefined) safe.password = '[REDACTED]';
  if (safe.token !== undefined) safe.token = '[REDACTED]';
  if (safe.otp !== undefined) safe.otp = '[REDACTED]';
  console.info('[OCR UI]', stage, safe);
};
const formatDate = (value) => {
  if (!value) return "-";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "-" : date.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
};
// PDF-only validation and formatting imported from utils/invoiceFileValidation.js
const firstValue = (...values) => values.find((value) => value !== undefined && value !== null && value !== "");
const cleanIdString = (value) => {
  const s = String(value ?? "").trim();
  return !s || s === "undefined" || s === "null" ? "" : s;
};
const toNumber = (value) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};
const roundCurrency = (value) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Number(parsed.toFixed(2)) : 0;
};
const normalizeInvoiceItemForForm = (item = {}, index = 0) => {
  const quantity = toNumber(firstValue(item.quantity, item.qty));
  const unitPrice = toNumber(firstValue(item.unitPrice, item.unit_price, item.rate, item.price));
  const taxableAmount = toNumber(firstValue(item.taxableAmount, item.taxable_amount, quantity * unitPrice));
  const cgstAmount = toNumber(firstValue(item.cgst, item.cgstAmount, item.cgst_amount));
  const sgstAmount = toNumber(firstValue(item.sgst, item.sgstAmount, item.sgst_amount));
  const igstAmount = toNumber(firstValue(item.igst, item.igstAmount, item.igst_amount));
  const cgstRate = toNumber(firstValue(item.cgstRate, item.cgst_rate));
  const sgstRate = toNumber(firstValue(item.sgstRate, item.sgst_rate));
  const igstRate = toNumber(firstValue(item.igstRate, item.igst_rate));
  const gstRate = toNumber(firstValue(item.gstRate, item.gst_rate, item.taxRate, item.tax_rate, igstRate || cgstRate + sgstRate));
  const gstAmount = toNumber(firstValue(item.gstAmount, item.taxAmount, item.gst_amount, item.tax_amount, cgstAmount + sgstAmount + igstAmount));
  const lineTotal = toNumber(firstValue(item.lineTotal, item.line_total, item.total, taxableAmount + gstAmount));
  return {
    ...item,
    lineNumber: firstValue(item.lineNumber, item.line_number, index + 1),
    itemCode: firstValue(item.itemCode, item.item_code, item.code, item.sku, ""),
    itemName: firstValue(item.itemName, item.item_name, item.name, item.description, ""),
    description: firstValue(item.description, item.itemName, item.item_name, item.name, ""),
    quantity,
    unit: firstValue(item.unit, item.uom, ""),
    unitPrice,
    taxableAmount,
    cgst: cgstAmount,
    sgst: sgstAmount,
    igst: igstAmount,
    cgstRate,
    sgstRate,
    igstRate,
    gstRate,
    cgstAmount,
    sgstAmount,
    igstAmount,
    gstAmount,
    taxAmount: gstAmount,
    lineTotal,
    total: lineTotal,
  };
};
const recalculateInvoiceItem = (item = {}, changedField = null) => {
  const quantity = toNumber(item.quantity);
  const unitPrice = toNumber(item.unitPrice);
  const discount = toNumber(item.discount);
  const shouldRecalculateTaxable = ["quantity", "unitPrice", "discount"].includes(changedField);
  const taxableAmount = roundCurrency(shouldRecalculateTaxable
    ? Math.max(0, quantity * unitPrice - discount)
    : firstValue(item.taxableAmount, quantity * unitPrice - discount, 0));
  let cgstRate = toNumber(item.cgstRate);
  let sgstRate = toNumber(item.sgstRate);
  let igstRate = toNumber(item.igstRate);
  const gstRate = toNumber(firstValue(item.gstRate, igstRate || cgstRate + sgstRate));

  if (changedField === "gstRate") {
    if (igstRate > 0 || (cgstRate === 0 && sgstRate === 0)) {
      igstRate = gstRate;
      cgstRate = 0;
      sgstRate = 0;
    } else {
      cgstRate = roundCurrency(gstRate / 2);
      sgstRate = roundCurrency(gstRate / 2);
      igstRate = 0;
    }
  }
  if (changedField === "igstRate" && igstRate > 0) {
    cgstRate = 0;
    sgstRate = 0;
  }
  if ((changedField === "cgstRate" || changedField === "sgstRate") && (cgstRate > 0 || sgstRate > 0)) {
    igstRate = 0;
  }

  if (!changedField && cgstRate === 0 && sgstRate === 0 && igstRate === 0 && gstRate > 0) {
    const hasSplitAmounts = toNumber(firstValue(item.cgstAmount, item.cgst)) > 0
      || toNumber(firstValue(item.sgstAmount, item.sgst)) > 0
      || toNumber(firstValue(item.igstAmount, item.igst)) > 0;
    if (!hasSplitAmounts) {
      igstRate = gstRate;
    }
  }
  const hasExistingTaxAmounts = !changedField && (
    toNumber(firstValue(item.cgstAmount, item.cgst)) > 0
    || toNumber(firstValue(item.sgstAmount, item.sgst)) > 0
    || toNumber(firstValue(item.igstAmount, item.igst)) > 0
  ) && cgstRate === 0 && sgstRate === 0 && igstRate === 0;
  const amountFieldChanged = ["cgstAmount", "sgstAmount", "igstAmount"].includes(changedField) || hasExistingTaxAmounts;
  let cgstAmount = amountFieldChanged ? roundCurrency(firstValue(item.cgstAmount, item.cgst, 0)) : roundCurrency(taxableAmount * cgstRate / 100);
  let sgstAmount = amountFieldChanged ? roundCurrency(firstValue(item.sgstAmount, item.sgst, 0)) : roundCurrency(taxableAmount * sgstRate / 100);
  let igstAmount = amountFieldChanged ? roundCurrency(firstValue(item.igstAmount, item.igst, 0)) : roundCurrency(taxableAmount * igstRate / 100);
  if (changedField === "igstAmount" && igstAmount > 0) {
    cgstAmount = 0;
    sgstAmount = 0;
    cgstRate = 0;
    sgstRate = 0;
    igstRate = taxableAmount > 0 ? roundCurrency(igstAmount * 100 / taxableAmount) : 0;
  }
  if ((changedField === "cgstAmount" || changedField === "sgstAmount") && (cgstAmount > 0 || sgstAmount > 0)) {
    igstAmount = 0;
    igstRate = 0;
    cgstRate = taxableAmount > 0 ? roundCurrency(cgstAmount * 100 / taxableAmount) : 0;
    sgstRate = taxableAmount > 0 ? roundCurrency(sgstAmount * 100 / taxableAmount) : 0;
  }
  if (amountFieldChanged && !["cgstAmount", "sgstAmount", "igstAmount"].includes(changedField)) {
    if (igstAmount > 0) {
      cgstAmount = 0;
      sgstAmount = 0;
      cgstRate = 0;
      sgstRate = 0;
      igstRate = taxableAmount > 0 ? roundCurrency(igstAmount * 100 / taxableAmount) : 0;
    } else {
      cgstRate = taxableAmount > 0 ? roundCurrency(cgstAmount * 100 / taxableAmount) : 0;
      sgstRate = taxableAmount > 0 ? roundCurrency(sgstAmount * 100 / taxableAmount) : 0;
      igstRate = 0;
    }
  }
  const gstAmount = roundCurrency(cgstAmount + sgstAmount + igstAmount);
  const lineTotal = roundCurrency(taxableAmount + gstAmount);
  return {
    ...item,
    quantity,
    unitPrice,
    discount,
    taxableAmount,
    cgstRate,
    sgstRate,
    igstRate,
    gstRate: roundCurrency(igstRate || cgstRate + sgstRate || gstRate),
    cgst: cgstAmount,
    sgst: sgstAmount,
    igst: igstAmount,
    cgstAmount,
    sgstAmount,
    igstAmount,
    gstAmount,
    taxAmount: gstAmount,
    lineTotal,
    total: lineTotal,
  };
};
const recalculateInvoiceSummary = (items = [], baseSummary = {}) => {
  const subtotal = roundCurrency(items.reduce((total, item) => total + toNumber(item.taxableAmount), 0));
  const discount = roundCurrency(firstValue(baseSummary.discount, baseSummary.totalDiscount, baseSummary.total_discount, 0));
  const cgstTotal = roundCurrency(items.reduce((total, item) => total + toNumber(item.cgstAmount ?? item.cgst), 0));
  const sgstTotal = roundCurrency(items.reduce((total, item) => total + toNumber(item.sgstAmount ?? item.sgst), 0));
  const igstTotal = roundCurrency(items.reduce((total, item) => total + toNumber(item.igstAmount ?? item.igst), 0));
  const totalGst = roundCurrency(cgstTotal + sgstTotal + igstTotal);
  const otherCharges = roundCurrency(firstValue(baseSummary.otherCharges, baseSummary.other_charges, 0));
  const roundOff = roundCurrency(firstValue(baseSummary.roundOff, baseSummary.round_off, 0));
  const grandTotal = roundCurrency(subtotal - discount + totalGst + otherCharges + roundOff);
  return {
    ...baseSummary,
    subtotal,
    taxableAmount: subtotal,
    discount,
    cgstTotal,
    sgstTotal,
    igstTotal,
    totalGst,
    totalTax: totalGst,
    otherCharges,
    roundOff,
    grandTotal,
    total: grandTotal,
    invoiceTotal: grandTotal,
  };
};
const APPROVED_GRN_STATUSES = new Set([
  "APPROVED",
  "ACCEPTED",
  "PARTIALLY_ACCEPTED",
  "COMPLETED",
  "POSTED",
]);

const getEligibleGrns = (purchaseOrder) => {
  const list = purchaseOrder?.grns || purchaseOrder?.goodsReceiptNotes || [];
  return list.filter((g) => APPROVED_GRN_STATUSES.has(String(g?.grnStatus || g?.status || "").toUpperCase()));
};

const matchGrnItemToPoItem = (poItem, grnItems = [], index = 0) => {
  if (!Array.isArray(grnItems) || !grnItems.length) return null;
  const poItemId = poItem?.poItemId || poItem?.id || null;
  const poCode = String(poItem?.itemCode || poItem?.item_code || "").trim().toLowerCase();
  const poName = String(poItem?.itemName || poItem?.description || "").trim().toLowerCase();
  return (
    grnItems.find((gi) => poItemId && (gi.poItemId === poItemId || gi.po_item_id === poItemId)) ||
    (poCode ? grnItems.find((gi) => String(gi.itemCode || gi.item_code || "").trim().toLowerCase() === poCode) : null) ||
    (poName ? grnItems.find((gi) => String(gi.itemName || gi.item_name || "").trim().toLowerCase() === poName) : null) ||
    (grnItems.length === 1 && index === 0 ? grnItems[0] : grnItems[index] || null)
  );
};

const buildInvoiceDraftFromSources = ({ ocrData = null, purchaseOrder = null, grn = null, preferOcr = false } = {}) => {
  const extracted = ocrData?.extractedData || {};
  const rawOcrItems = extracted.items || extracted.lineItems || [];
  const ocrItems = rawOcrItems.map((item, index) => recalculateInvoiceItem(normalizeInvoiceItemForForm(item, index)));
  const grnItems = grn?.items || grn?.line_items || [];
  const poItems = (purchaseOrder?.items || []).map((item, index) => {
    const matchedGrn = matchGrnItemToPoItem(item, grnItems, index);
    const poQuantity = toNumber(firstValue(item.poQuantity, item.quantity, item.qty));
    const orderedQuantity = toNumber(firstValue(matchedGrn?.orderedQuantity, matchedGrn?.ordered_quantity, poQuantity));
    const receivedQuantity = toNumber(firstValue(matchedGrn?.receivedQuantity, matchedGrn?.received_quantity));
    const hasAccepted = matchedGrn && (
      (matchedGrn.acceptedQuantity !== undefined && matchedGrn.acceptedQuantity !== null) ||
      (matchedGrn.accepted_quantity !== undefined && matchedGrn.accepted_quantity !== null)
    );
    const acceptedQuantity = hasAccepted
      ? toNumber(firstValue(matchedGrn?.acceptedQuantity, matchedGrn?.accepted_quantity))
      : poQuantity;
    const rejectedQuantity = toNumber(firstValue(matchedGrn?.rejectedQuantity, matchedGrn?.rejected_quantity));
    const mappedQuantity = grn
      ? (acceptedQuantity > 0 ? acceptedQuantity : (receivedQuantity > 0 ? receivedQuantity : poQuantity))
      : poQuantity;
    const unitPrice = toNumber(firstValue(item.unitPrice, item.unit_price, item.rate, matchedGrn?.unitPrice, matchedGrn?.unit_price));
    const mappedTaxable = roundCurrency(mappedQuantity * unitPrice);
    const normalized = normalizeInvoiceItemForForm({
      ...item,
      quantity: mappedQuantity,
      poQuantity,
      orderedQuantity,
      receivedQuantity,
      acceptedQuantity,
      rejectedQuantity,
      unitPrice,
      taxableAmount: mappedTaxable,
    }, index);
    return recalculateInvoiceItem(normalized, "quantity");
  });
  const items = preferOcr && ocrItems.length ? ocrItems : poItems.length ? poItems : ocrItems;
  const sourceSummary = preferOcr && Object.keys(extracted.totals || {}).length
    ? normalizeSummaryForForm(extracted.totals, items, purchaseOrder?.amount)
    : normalizeSummaryForForm(purchaseOrder?.taxSummary || {}, items, purchaseOrder?.amount);
  const itemsSubtotal = roundCurrency(items.reduce((sum, it) => sum + toNumber(it.taxableAmount), 0));
  const keepRoundOff = !preferOcr && roundCurrency(itemsSubtotal) === roundCurrency(toNumber(sourceSummary.subtotal))
    ? toNumber(sourceSummary.roundOff)
    : 0;
  return {
    items,
    summary: recalculateInvoiceSummary(items, { ...sourceSummary, roundOff: keepRoundOff }),
  };
};
const normalizeSummaryForForm = (summary = {}, items = [], fallbackAmount = 0) => {
  const subtotal = toNumber(firstValue(summary.subtotal, summary.taxableAmount, summary.taxable_amount))
    || items.reduce((total, item) => total + toNumber(item.taxableAmount), 0);
  const cgstTotal = toNumber(firstValue(summary.cgst, summary.cgstTotal, summary.cgst_total));
  const sgstTotal = toNumber(firstValue(summary.sgst, summary.sgstTotal, summary.sgst_total));
  const igstTotal = toNumber(firstValue(summary.igst, summary.igstTotal, summary.igst_total));
  const totalGst = toNumber(firstValue(summary.totalTax, summary.taxTotal, summary.totalGst, summary.gstAmount, cgstTotal + sgstTotal + igstTotal));
  return {
    ...summary,
    subtotal,
    taxableAmount: toNumber(firstValue(summary.taxableAmount, summary.taxable_amount, subtotal)),
    discount: toNumber(firstValue(summary.discount, summary.totalDiscount, summary.total_discount)),
    cgstTotal,
    sgstTotal,
    igstTotal,
    totalGst,
    totalTax: totalGst,
    otherCharges: toNumber(firstValue(summary.otherCharges, summary.other_charges)),
    roundOff: toNumber(firstValue(summary.roundOff, summary.round_off)),
    grandTotal: toNumber(firstValue(summary.grandTotal, summary.grand_total, fallbackAmount)),
  };
};

const Field = ({ label, value, fallback = "Not Available", mono = false }) => {
  const hasVal = value !== undefined && value !== null && value !== "" && value !== "[object Object]" && value !== "N/A" && value !== "Not Provided";
  return (
    <div className="min-w-0 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50 p-3.5 transition">
      <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">{label}</p>
      <p
        className={`mt-1 min-h-5 text-sm ${
          hasVal
            ? "font-semibold text-slate-900 dark:text-slate-100 break-words"
            : "font-normal text-slate-400 dark:text-slate-500 italic"
        } ${mono && hasVal ? "font-mono text-xs sm:text-sm" : ""}`}
      >
        {hasVal ? value : fallback}
      </p>
    </div>
  );
};

const ErrorText = ({ message }) =>
  message ? (
    <p className="mt-1.5 flex items-center gap-1.5 text-xs font-semibold text-red-600 dark:text-red-400">
      <AlertCircle className="h-3.5 w-3.5 shrink-0" />
      <span>{message}</span>
    </p>
  ) : null;
const collectApiErrorMessages = (error) => {
  const data = error?.response?.data;
  const messages = [];
  if (typeof data?.message === "string" && data.message.trim() && data.message !== "Validation failed") {
    messages.push(data.message.trim());
  }
  if (Array.isArray(data?.errors)) {
    messages.push(...data.errors.filter(Boolean).map(String));
  } else if (data?.errors && typeof data.errors === "object") {
    Object.values(data.errors).flat().filter(Boolean).forEach((message) => messages.push(String(message)));
  }
  const fallback = getErrorMessage(error, "Unable to create invoice.");
  if (!messages.length && fallback) messages.push(fallback);
  return [...new Set(messages)].filter(Boolean);
};

const ItemInput = ({ label, value, onChange, type = "text", step = "any" }) => (
  <label className="block">
    <span className="mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
      {label}
    </span>
    <input
      type={type}
      step={type === "number" ? step : undefined}
      value={value ?? ""}
      onChange={(event) => onChange(event.target.value)}
      className={input}
    />
  </label>
);
const InvoiceCreate = () => {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { id: editInvoiceId, draftId } = useParams();
  const isEditMode = Boolean(editInvoiceId && pathname.includes("/edit"));
  const isOcrRoute = !isEditMode && (pathname.includes("/create/ocr") || pathname === "/invoices/ocr" || Boolean(draftId));
  const activeModeKey = isOcrRoute ? "OCR" : "MANUAL";
  const initialDraft = useMemo(
    () => (!isEditMode && !draftId ? readSavedModeDraft(activeModeKey) : null),
    // Evaluate once on mount for the active mode
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const buildDefaultFormData = (ocrMode = isOcrRoute) => ({
    purchaseOrderId: "",
    grnId: "",
    ocrDocumentId: "",
    ocrDraftId: "",
    ocrExtractionId: "",
    ocrStatus: "",
    ocrProcessingStatus: "",
    invoiceNumber: "",
    invoiceCreationMethod: ocrMode ? "OCR" : "MANUAL",
    invoiceDate: new Date().toISOString().split("T")[0],
    dueDate: "",
    receiptDate: new Date().toISOString().split("T")[0],
    priority: "STANDARD",
    invoiceSource: ocrMode ? "UPLOADED_PDF" : "MANUAL_ENTRY",
    invoiceCategory: "TAX_INVOICE",
    currency: "INR",
    paymentTerms: "",
    description: "",
    remarks: "",
    invoiceFile: null,
    supportingDocuments: [],
  });
  const dropdownRef = useRef(null);
  const loadedOcrDraftRef = useRef(null);
  const validationPanelRef = useRef(null);
  const purchaseOrderRef = useRef(null);
  const invoiceNumberRef = useRef(null);
  const invoiceDateRef = useRef(null);
  const dueDateRef = useRef(null);
  const invoiceAttachmentRef = useRef(null);
  const remarksRef = useRef(null);
  const vendorRef = useRef(null);
  const itemsRef = useRef(null);
  const gstRef = useRef(null);
  const ocrPollingAbortRef = useRef(null);
  const poSelectionRequestRef = useRef(0);
  const skipNextSearchRef = useRef(Boolean(initialDraft?.selectedPurchaseOrder));
  const [vendors, setVendors] = useState([]);
  const [loadingVendors, setLoadingVendors] = useState(false);
  const [selectedVendorFilterId, setSelectedVendorFilterId] = useState(() => initialDraft?.selectedVendorFilterId || "");
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [manualFileStatus, setManualFileStatus] = useState({ state: "idle", message: "", progress: 0 });
  const manualFileInputRef = useRef(null);
  const ocrFileInputRef = useRef(null);
  const [purchaseOrders, setPurchaseOrders] = useState([]);
  const [search, setSearch] = useState(() => initialDraft?.search || "");
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [loadingPurchaseOrders, setLoadingPurchaseOrders] = useState(false);
  const [loadingPurchaseOrderDetails, setLoadingPurchaseOrderDetails] = useState(false);
  const [poDetailsError, setPoDetailsError] = useState(null);
  const [selectedPurchaseOrder, setSelectedPurchaseOrder] = useState(() => initialDraft?.selectedPurchaseOrder || null);
  const [loadingEditInvoice, setLoadingEditInvoice] = useState(false);
  const [editingInvoiceStatus, setEditingInvoiceStatus] = useState(null);
  const [existingAttachmentName, setExistingAttachmentName] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [savingDraft, setSavingDraft] = useState(false);
  const [validationErrors, setValidationErrors] = useState([]);
  const [creationError, setCreationError] = useState(null);
  const [ocrNotice, setOcrNotice] = useState(() => initialDraft?.ocrNotice || "");
  const [ocrProcessing, setOcrProcessing] = useState(false);
  const [ocrStep, setOcrStep] = useState(() => initialDraft?.ocrStep || "IDLE");
  const [ocrJobProgress, setOcrJobProgress] = useState(0);
  const [ocrResultData, setOcrResultData] = useState(() => initialDraft?.ocrResultData || null);
  const [createdInvoiceSuccessData, setCreatedInvoiceSuccessData] = useState(null);
  const [invoiceDraftItems, setInvoiceDraftItems] = useState(() => initialDraft?.invoiceDraftItems || []);
  const [invoiceDraftTotals, setInvoiceDraftTotals] = useState(
    () => initialDraft?.invoiceDraftTotals || recalculateInvoiceSummary([])
  );

  const [formData, setFormData] = useState(() => ({
    ...buildDefaultFormData(isOcrRoute),
    ...(initialDraft?.formData || {}),
    ocrDocumentId: cleanIdString(firstValue(
      initialDraft?.formData?.ocrDocumentId,
      initialDraft?.ocrResultData?.ocrDocumentId,
      initialDraft?.ocrResultData?.ocrDocument?.id,
      initialDraft?.ocrResultData?.ocrDraft?.ocrDocumentId,
    )),
    ocrDraftId: cleanIdString(firstValue(
      initialDraft?.formData?.ocrDraftId,
      initialDraft?.ocrResultData?.draftId,
      initialDraft?.ocrResultData?.id,
      initialDraft?.ocrResultData?.ocrDraft?.id,
    )),
    invoiceCreationMethod: isOcrRoute ? "OCR" : "MANUAL",
    invoiceSource: isOcrRoute ? "UPLOADED_PDF" : "MANUAL_ENTRY",
    invoiceFile: null,
    supportingDocuments: [],
  }));

  const [fetchError, setFetchError] = useState(null);

  useEffect(() => {
    let active = true;
    setLoadingVendors(true);
    getApprovedVendorsForInvoice({ limit: 100 })
      .then((list) => {
        if (active) setVendors(Array.isArray(list) ? list : []);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingVendors(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (skipNextSearchRef.current) {
      skipNextSearchRef.current = false;
      return undefined;
    }
    let active = true;
    console.debug("[InvoiceCreate] search/vendor state changed", { search, selectedVendorFilterId });
    const timer = window.setTimeout(async () => {
      setLoadingPurchaseOrders(true);
      setFetchError(null);
      try {
        console.debug("[InvoiceCreate] Triggering API request for PO list with search query", { search, selectedVendorFilterId });
        const data = await getApprovedPurchaseOrdersForInvoice({
          search,
          ...(selectedVendorFilterId ? { vendorId: selectedVendorFilterId } : {}),
          limit: 25,
        });
        console.debug("[InvoiceCreate] Mapped PO list received successfully", { count: data.length });
        if (active) setPurchaseOrders(data);
      } catch (error) {
        console.error("[InvoiceCreate] Error fetching PO list from API", error);
        if (active) {
          setFetchError(error);
          notify.error(getErrorMessage(error, "Unable to fetch Purchase Orders."));
        }
      } finally {
        if (active) setLoadingPurchaseOrders(false);
      }
    }, 250);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [search, selectedVendorFilterId]);

  useEffect(() => {
    if (isEditMode || createdInvoiceSuccessData) return;
    const hasProgress = Boolean(
      formData.purchaseOrderId ||
      selectedPurchaseOrder?.id ||
      selectedVendorFilterId ||
      ocrResultData?.ocrDocument?.id ||
      ocrResultData?.draftId ||
      formData.description?.trim() ||
      formData.remarks?.trim() ||
      invoiceDraftItems.length > 0
    );
    if (!hasProgress) return;
    const serializableFormData = { ...formData };
    delete serializableFormData.invoiceFile;
    delete serializableFormData.supportingDocuments;
    writeSavedModeDraft(activeModeKey, {
      formData: serializableFormData,
      selectedVendorFilterId,
      selectedPurchaseOrder,
      search,
      invoiceDraftItems,
      invoiceDraftTotals,
      ocrResultData,
      ocrStep,
      ocrNotice,
    });
  }, [
    isEditMode,
    createdInvoiceSuccessData,
    activeModeKey,
    formData,
    selectedVendorFilterId,
    selectedPurchaseOrder,
    search,
    invoiceDraftItems,
    invoiceDraftTotals,
    ocrResultData,
    ocrStep,
    ocrNotice,
  ]);

  useEffect(() => {
    const onPointerDown = (event) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target)) {
        setDropdownOpen(false);
      }
    };
    // Prevent the browser from navigating away to a dropped PDF or opening a blank tab
    // anywhere on the invoice creation page (outside or inside the dropzone).
    const preventWindowFileNavigation = (event) => {
      event.preventDefault();
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("dragenter", preventWindowFileNavigation);
    window.addEventListener("dragover", preventWindowFileNavigation);
    window.addEventListener("drop", preventWindowFileNavigation);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("dragenter", preventWindowFileNavigation);
      window.removeEventListener("dragover", preventWindowFileNavigation);
      window.removeEventListener("drop", preventWindowFileNavigation);
    };
  }, []);

  useEffect(() => {
    if (isEditMode) return;
    let active = true;
    getNextInvoiceNumber()
      .then((nextNo) => {
        if (active && nextNo) {
          setFormData((prev) => (prev.invoiceNumber ? prev : { ...prev, invoiceNumber: nextNo }));
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [isEditMode]);

  useEffect(() => {
    if (!isEditMode || !editInvoiceId) return;
    let active = true;
    const loadExistingInvoice = async () => {
      setLoadingEditInvoice(true);
      try {
        const inv = await getInvoiceById(editInvoiceId);
        if (!active || !inv) return;
        setEditingInvoiceStatus(inv.status || "DRAFT");
        setExistingAttachmentName(inv.fileName || (inv.fileUrl ? inv.fileUrl.split("/").pop() : null));
        let poDetail = null;
        if (inv.purchaseOrderId) {
          try {
            poDetail = await getPurchaseOrderForInvoice(inv.purchaseOrderId);
          } catch {
            poDetail = inv.purchaseOrder || null;
          }
        }
        if (!active) return;
        if (poDetail) {
          setSelectedPurchaseOrder(poDetail);
          skipNextSearchRef.current = true;
          setSearch(`${poDetail.poNumber || ""} - ${poDetail.vendorName || inv.vendorName || "Vendor"}`.trim());
        }
        const resolvedGrnId =
          inv.grnId ||
          inv.grn?.id ||
          getEligibleGrns(poDetail)[0]?.id ||
          "";
        const selectedGrnObj = (poDetail?.grns || []).find((g) => g.id === resolvedGrnId) || inv.grn || null;
        const grnItems = selectedGrnObj?.items || selectedGrnObj?.line_items || [];
        const poItems = poDetail?.items || [];
        const toDateInput = (d) => {
          if (!d) return "";
          const dt = new Date(d);
          return Number.isNaN(dt.getTime()) ? "" : dt.toISOString().split("T")[0];
        };
        if (poDetail?.vendorId || inv.vendorId) {
          setSelectedVendorFilterId(poDetail?.vendorId || inv.vendorId);
        }
        setFormData((prev) => ({
          ...prev,
          purchaseOrderId: inv.purchaseOrderId || "",
          grnId: resolvedGrnId,
          ocrDocumentId: cleanIdString(firstValue(inv.ocrDocumentId, inv.ocrExtractedData?.documentId, prev.ocrDocumentId)),
          ocrDraftId: cleanIdString(firstValue(inv.ocrDraftId, inv.ocrExtractedData?.draftId, prev.ocrDraftId)),
          ocrStatus: firstValue(inv.ocrStatus, prev.ocrStatus, ""),
          ocrProcessingStatus: (inv.ocrDocumentId || inv.ocrExtractedData?.documentId) ? "COMPLETED" : prev.ocrProcessingStatus,
          invoiceNumber: inv.invoiceNumber || "",
          invoiceCreationMethod: inv.invoiceCreationMethod || prev.invoiceCreationMethod,
          invoiceSource: inv.invoiceSource || prev.invoiceSource,
          invoiceDate: toDateInput(inv.invoiceDate) || prev.invoiceDate,
          dueDate: toDateInput(inv.dueDate) || "",
          receiptDate: toDateInput(inv.grnDate) || prev.receiptDate,
          paymentTerms: inv.paymentTerms || poDetail?.paymentTerms || "",
          description: inv.description || "",
          remarks: inv.remarks || "",
          invoiceCategory: inv.invoiceCategory || "TAX_INVOICE",
          currency: inv.currency || poDetail?.currency || "INR",
        }));

        const savedItems = Array.isArray(inv.items) && inv.items.length ? inv.items : poItems;
        const mappedItems = savedItems.map((item, index) => {
          const matchingPo = poItems.find(
            (pi) =>
              (item.itemCode && pi.itemCode === item.itemCode) ||
              (item.itemName && String(pi.itemName || "").toLowerCase() === String(item.itemName || "").toLowerCase())
          ) || poItems[index];
          const matchedGrn = matchGrnItemToPoItem(matchingPo || item, grnItems, index);
          const normalized = normalizeInvoiceItemForForm({
            ...item,
            poQuantity: toNumber(firstValue(item.poQuantity, matchingPo?.quantity, item.quantity)),
            orderedQuantity: toNumber(firstValue(matchedGrn?.orderedQuantity, matchedGrn?.ordered_quantity, matchingPo?.quantity)),
            receivedQuantity: toNumber(firstValue(matchedGrn?.receivedQuantity, matchedGrn?.received_quantity)),
            acceptedQuantity: matchedGrn
              ? toNumber(firstValue(matchedGrn?.acceptedQuantity, matchedGrn?.accepted_quantity))
              : toNumber(firstValue(matchingPo?.quantity, item.quantity)),
            rejectedQuantity: toNumber(firstValue(matchedGrn?.rejectedQuantity, matchedGrn?.rejected_quantity)),
          }, index);
          return recalculateInvoiceItem(normalized);
        });
        setInvoiceDraftItems(mappedItems);
        setInvoiceDraftTotals(
          recalculateInvoiceSummary(mappedItems, {
            discount: toNumber(inv.discount ?? inv.taxSummary?.discount),
            otherCharges: toNumber(inv.additionalCharges ?? inv.taxSummary?.otherCharges),
            roundOff: toNumber(inv.taxSummary?.roundOff),
          })
        );
      } catch (err) {
        if (active) {
          notify.error(getErrorMessage(err, "Unable to load draft invoice for editing."));
        }
      } finally {
        if (active) setLoadingEditInvoice(false);
      }
    };
    loadExistingInvoice();
    return () => {
      active = false;
    };
  }, [editInvoiceId, isEditMode]);

  useEffect(() => {
    if (!isOcrRoute) return;
    ocrUI("Page mounted", { path: pathname, draftId: draftId || null });
    return () => {
      ocrPollingAbortRef.current?.abort();
      ocrPollingAbortRef.current = null;
    };
  }, [draftId, isOcrRoute, pathname]);

  const errorsByField = validationErrors.reduce((acc, error) => ({ ...acc, [error.field]: error.message }), {});
  const extractedData = ocrResultData?.extractedData || {};
  const ocrInvoice = extractedData.invoice || extractedData.header || {};
  const ocrVendor = extractedData.vendor || {};
  const ocrPayment = extractedData.payment || extractedData.bank || {};
  const taxSummary = invoiceDraftTotals;
  const poVendorMaster = selectedPurchaseOrder?.vendorMaster || {};
  const authoritativeVendor = ocrResultData?.vendorMaster || ocrResultData?.vendor || poVendorMaster || selectedPurchaseOrder || {};
  const safePoVendorName = typeof selectedPurchaseOrder?.vendor === "string"
    ? selectedPurchaseOrder.vendor
    : selectedPurchaseOrder?.vendor?.name;
  const displayVendor = {
    vendorName: firstValue(authoritativeVendor.vendorName, authoritativeVendor.companyName, authoritativeVendor.name, selectedPurchaseOrder?.vendorName, safePoVendorName, ocrVendor.vendorName),
    vendorCode: firstValue(authoritativeVendor.vendorCode, selectedPurchaseOrder?.vendorCode, ocrVendor.vendorCode),
    vendorCategory: firstValue(authoritativeVendor.vendorCategory, authoritativeVendor.category, selectedPurchaseOrder?.vendorCategory),
    vendorType: firstValue(authoritativeVendor.vendorType, authoritativeVendor.vendor_type),
    gst: firstValue(authoritativeVendor.gstNumber, authoritativeVendor.gstin, authoritativeVendor.vendorGst, selectedPurchaseOrder?.vendorGst, selectedPurchaseOrder?.gstNumber, ocrVendor.gstNumber, ocrVendor.gstin),
    pan: firstValue(authoritativeVendor.panNumber, authoritativeVendor.pan, authoritativeVendor.vendorPan, selectedPurchaseOrder?.vendorPan, ocrVendor.pan),
    cin: firstValue(authoritativeVendor.cin),
    msme: firstValue(authoritativeVendor.msmeNumber, authoritativeVendor.msme_number),
    taxType: firstValue(authoritativeVendor.taxType, authoritativeVendor.vendorTaxType, selectedPurchaseOrder?.vendorTaxType),
    contactPerson: firstValue(authoritativeVendor.contactPerson, authoritativeVendor.vendorContactPerson, selectedPurchaseOrder?.vendorContactPerson),
    email: firstValue(authoritativeVendor.email, authoritativeVendor.vendorEmail, selectedPurchaseOrder?.vendorEmail, ocrVendor.email),
    phone: firstValue(authoritativeVendor.phone, authoritativeVendor.vendorPhone, authoritativeVendor.alternatePhone, selectedPurchaseOrder?.vendorPhone, ocrVendor.phone),
    address: firstValue(authoritativeVendor.vendorAddress, authoritativeVendor.address, selectedPurchaseOrder?.vendorAddress, selectedPurchaseOrder?.address, ocrVendor.vendorAddress, ocrVendor.address),
    bankName: firstValue(authoritativeVendor.bankName, authoritativeVendor.vendorBankName, selectedPurchaseOrder?.vendorBankName, ocrPayment.bankName),
    accountHolder: firstValue(authoritativeVendor.accountHolder, authoritativeVendor.accountName, authoritativeVendor.vendorAccountHolder, selectedPurchaseOrder?.vendorAccountHolder, ocrPayment.accountHolder, ocrPayment.accountName),
    accountNumber: firstValue(authoritativeVendor.accountNumber, authoritativeVendor.vendorBankAccountNo, selectedPurchaseOrder?.vendorBankAccountNo, ocrPayment.accountNumber),
    ifsc: firstValue(authoritativeVendor.ifscCode, authoritativeVendor.vendorIfscCode, selectedPurchaseOrder?.vendorIfscCode, ocrPayment.ifsc, ocrPayment.ifscCode),
    branch: firstValue(authoritativeVendor.branch, authoritativeVendor.vendorBankBranch, selectedPurchaseOrder?.vendorBankBranch, ocrPayment.branch),
    paymentTerms: firstValue(authoritativeVendor.paymentTerms, selectedPurchaseOrder?.paymentTerms, ocrInvoice.paymentTerms, extractedData.terms?.paymentTerms),
    currency: firstValue(selectedPurchaseOrder?.currency, formData.currency, authoritativeVendor.currency),
    status: firstValue(authoritativeVendor.status),
  };
  const missingVendorFields = selectedPurchaseOrder
    ? [
        !displayVendor.vendorName && "Vendor Name",
        !displayVendor.address && "Vendor Address",
        !displayVendor.gst && "Vendor GSTIN",
        !displayVendor.phone && "Vendor Contact Number",
        !displayVendor.email && "Vendor Email",
      ].filter(Boolean)
    : [];
  const focusValidationTarget = (field) => {
    const fieldRefs = {
      purchaseOrder: purchaseOrderRef,
      invoiceNumber: invoiceNumberRef,
      invoiceDate: invoiceDateRef,
      dueDate: dueDateRef,
      invoiceAttachment: invoiceAttachmentRef,
      remarks: remarksRef,
      vendor: vendorRef,
      items: itemsRef,
      gst: gstRef,
      paymentTerms: vendorRef,
    };
    const target = fieldRefs[field]?.current || validationPanelRef.current;
    target?.scrollIntoView({ behavior: "smooth", block: "center" });
    if (typeof target?.focus === "function") target.focus({ preventScroll: true });
  };

  const eligibleGrns = useMemo(() => getEligibleGrns(selectedPurchaseOrder), [selectedPurchaseOrder]);
  const selectedGrn = useMemo(() => {
    const allGrns = selectedPurchaseOrder?.grns || [];
    if (formData.grnId) {
      return allGrns.find((g) => g.id === formData.grnId) || eligibleGrns[0] || null;
    }
    return eligibleGrns[0] || null;
  }, [selectedPurchaseOrder, formData.grnId, eligibleGrns]);

  const mismatchWarnings = useMemo(() => {
    if (!selectedPurchaseOrder || !invoiceDraftItems.length) return [];
    const warnings = [];
    invoiceDraftItems.forEach((item, index) => {
      const qty = toNumber(item.quantity);
      const poQty = toNumber(item.poQuantity ?? item.orderedQuantity);
      const accQty = toNumber(item.acceptedQuantity);
      const label = item.itemName || item.itemCode || `Item ${index + 1}`;
      if (selectedGrn && qty > accQty) {
        warnings.push(`${label}: Entered quantity (${qty}) exceeds GRN accepted quantity (${accQty}).`);
      } else if (poQty > 0 && qty !== poQty) {
        warnings.push(`${label}: Entered quantity (${qty}) differs from PO ordered quantity (${poQty}).`);
      }
    });
    const poGrand = toNumber(selectedPurchaseOrder?.taxSummary?.grandTotal ?? selectedPurchaseOrder?.amount);
    const invGrand = toNumber(invoiceDraftTotals?.grandTotal);
    if (poGrand > 0 && Math.abs(poGrand - invGrand) > 0.5) {
      warnings.push(
        `Invoice grand total (${currency(invGrand)}) differs from PO total (${currency(poGrand)}). Three-Way Matching will flag this variance.`
      );
    }
    return warnings;
  }, [selectedPurchaseOrder, selectedGrn, invoiceDraftItems, invoiceDraftTotals]);

  const isOcrModeActive = isOcrRoute || formData.invoiceCreationMethod === "OCR";
  const resolvedOcrDocumentId = cleanIdString(
    firstValue(
      formData.ocrDocumentId,
      ocrResultData?.ocrDocumentId,
      ocrResultData?.ocrDocument?.id,
      ocrResultData?.ocrDraft?.ocrDocumentId,
    )
  );
  const resolvedOcrDraftId = cleanIdString(
    firstValue(
      formData.ocrDraftId,
      ocrResultData?.draftId,
      ocrResultData?.id,
      ocrResultData?.ocrDraft?.id,
    )
  );
  const hasSavedOcrReference = Boolean(resolvedOcrDocumentId || resolvedOcrDraftId);

  const validateBeforeSubmit = ({ asDraft = false } = {}) => {
    const errors = [];
    const add = (field, label, message) => errors.push({ field, label, message });

    if (isOcrModeActive && !hasSavedOcrReference) {
      add("invoiceAttachment", "Invoice PDF", "Upload and process a vendor invoice PDF before saving or submitting.");
    }
    if (isOcrModeActive && formData.ocrProcessingStatus === "FAILED") {
      add("invoiceAttachment", "Invoice PDF", "OCR processing failed. Please re-upload a valid PDF, retry extraction, or use Manual Entry.");
    }

    const rawPoId = String(formData.purchaseOrderId || "").trim();
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawPoId);

    if (!rawPoId || !isUuid || rawPoId === "undefined" || rawPoId === "null") {
      add("purchaseOrder", "Purchase Order", "Purchase Order is required. Select a valid Purchase Order from database.");
    }
    if (!asDraft && !String(formData.invoiceNumber || "").trim()) {
      add("invoiceNumber", "Invoice Number", "Invoice Number is required for invoice submission.");
    }
    if (!asDraft && !formData.invoiceDate) {
      add("invoiceDate", "Invoice Date", "Invoice Date is required.");
    }
    if (!asDraft && !formData.dueDate) {
      add("dueDate", "Invoice Due Date", "Invoice Due Date is required.");
    }
    if (!asDraft && formData.invoiceDate && formData.dueDate && formData.dueDate < formData.invoiceDate) {
      add("dueDate", "Invoice Due Date", "Due Date cannot be earlier than Invoice Date.");
    }

    if (loadingPurchaseOrderDetails) {
      add("purchaseOrder", "Purchase Order", "Purchase Order details are still loading.");
    }

    if (formData.invoiceFile) {
      const fileCheck = validateInvoicePdfFile(formData.invoiceFile);
      if (!fileCheck.valid) {
        add("invoiceAttachment", "Invoice Attachment", fileCheck.message);
      }
    }

    if (!asDraft && selectedPurchaseOrder) {
      const vendorName = selectedPurchaseOrder.vendorName || selectedPurchaseOrder.vendor;
      if (!selectedPurchaseOrder.vendorId && !selectedPurchaseOrder.vendor_id) {
        add("vendor", "Vendor", "Vendor could not be matched. Please select a valid Vendor.");
      }
      if (!vendorName) {
        add("vendor", "Vendor", "Vendor Name is missing for the selected Purchase Order.");
      }
      if (!invoiceDraftItems.length) {
        add("items", "Item Details", "Invoice item details are missing.");
      }
      invoiceDraftItems.forEach((item, index) => {
        const row = index + 1;
        const quantity = toNumber(item.quantity);
        const unitPrice = toNumber(item.unitPrice);
        const taxableAmount = toNumber(item.taxableAmount);
        const cgstAmount = toNumber(item.cgstAmount ?? item.cgst);
        const sgstAmount = toNumber(item.sgstAmount ?? item.sgst);
        const igstAmount = toNumber(item.igstAmount ?? item.igst);
        const gstAmount = toNumber(item.gstAmount ?? item.taxAmount);
        const lineTotal = toNumber(item.lineTotal ?? item.total);
        if (!String(item.itemName || item.description || "").trim()) {
          add("items", "Item Details", `Invoice item ${row} requires an item name or description.`);
        }
        if (!Number.isFinite(quantity) || quantity <= 0) {
          add("items", "Item Details", `Invoice item ${row} quantity must be greater than zero.`);
        }
        if (!Number.isFinite(unitPrice) || unitPrice < 0) {
          add("items", "Item Details", `Invoice item ${row} unit price cannot be negative.`);
        }
        if (!Number.isFinite(taxableAmount) || taxableAmount < 0) {
          add("items", "Item Details", `Invoice item ${row} taxable amount must be valid.`);
        }
        if (igstAmount > 0 && (cgstAmount > 0 || sgstAmount > 0)) {
          add("items", "Item Details", `Invoice item ${row} cannot apply IGST together with CGST or SGST.`);
        }
        if (!Number.isFinite(gstAmount) || gstAmount < 0) {
          add("items", "Item Details", `Invoice item ${row} tax amount must be valid.`);
        }
        if (!Number.isFinite(lineTotal) || lineTotal < 0) {
          add("items", "Item Details", `Invoice item ${row} line total must be valid.`);
        }
      });
      if (!invoiceDraftTotals.grandTotal || Number(invoiceDraftTotals.grandTotal) <= 0) {
        add("gst", "GST Details", "GST totals and Grand Total are missing.");
      }
    }

    setValidationErrors(errors);
    if (errors.length > 0) {
      setCreationError({
        title: "Unable to create invoice.",
        reasons: errors.map((error) => error.message).filter(Boolean),
      });
      window.setTimeout(() => focusValidationTarget(errors[0].field), 0);
      notify.error(errors[0].message || "Cannot create Invoice. Please complete the highlighted fields.");
      return false;
    }
    setCreationError(null);
    return true;
  };

  const initializeInvoiceDraft = ({ ocrData = ocrResultData, purchaseOrder = selectedPurchaseOrder, grn = null, preferOcr = isOcrRoute } = {}) => {
    const draft = buildInvoiceDraftFromSources({ ocrData, purchaseOrder, grn, preferOcr });
    setInvoiceDraftItems(draft.items);
    setInvoiceDraftTotals(draft.summary);
    console.info("[Invoice] Initial invoice items", {
      source: preferOcr && draft.items.length ? "OCR_REVIEW" : purchaseOrder?.id ? "PURCHASE_ORDER_REFERENCE" : "EMPTY",
      purchaseOrderId: purchaseOrder?.id || null,
      poNumber: purchaseOrder?.poNumber || null,
      itemCount: draft.items.length,
      grandTotal: draft.summary?.grandTotal ?? null,
    });
    return draft;
  };

  const handleItemChange = (index, field, value) => {
    setInvoiceDraftItems((currentItems) => {
      const nextItems = currentItems.map((item, itemIndex) => {
        if (itemIndex !== index) return item;
        const numericFields = new Set([
          "quantity",
          "unitPrice",
          "taxableAmount",
          "cgstRate",
          "sgstRate",
          "igstRate",
          "gstRate",
          "cgstAmount",
          "sgstAmount",
          "igstAmount",
          "discount",
        ]);
        const nextItem = {
          ...item,
          [field]: numericFields.has(field) ? toNumber(value) : value,
        };
        return numericFields.has(field) ? recalculateInvoiceItem(nextItem, field) : nextItem;
      });
      const nextTotals = recalculateInvoiceSummary(nextItems, { ...invoiceDraftTotals, roundOff: 0 });
      console.info("[Invoice] Item changed", {
        index,
        field,
        itemCode: nextItems[index]?.itemCode || null,
        itemName: nextItems[index]?.itemName || null,
        quantity: nextItems[index]?.quantity ?? null,
        unitPrice: nextItems[index]?.unitPrice ?? null,
        lineTotal: nextItems[index]?.lineTotal ?? null,
      });
      console.info("[Invoice] Recalculated totals", {
        subtotal: nextTotals.subtotal,
        totalTax: nextTotals.totalTax,
        grandTotal: nextTotals.grandTotal,
      });
      setInvoiceDraftTotals(nextTotals);
      setCreationError(null);
      return nextItems;
    });
  };

  const handleSummaryChargeChange = (field, value) => {
    const numeric = Math.max(0, toNumber(value));
    setInvoiceDraftTotals((prev) =>
      recalculateInvoiceSummary(invoiceDraftItems, {
        ...prev,
        [field]: numeric,
        roundOff: 0,
      })
    );
  };

  const handleGrnChange = (nextGrnId) => {
    const grnObj = (selectedPurchaseOrder?.grns || []).find((g) => g.id === nextGrnId) || null;
    const grnDateStr = grnObj?.receiptDate || grnObj?.grnDate || grnObj?.received_date;
    setFormData((prev) => ({
      ...prev,
      grnId: nextGrnId || "",
      receiptDate: grnDateStr ? new Date(grnDateStr).toISOString().split("T")[0] : prev.receiptDate,
    }));
    if (selectedPurchaseOrder) {
      initializeInvoiceDraft({
        ocrData: ocrResultData,
        purchaseOrder: selectedPurchaseOrder,
        grn: grnObj,
        preferOcr: false,
      });
    }
  };


  const applyServerValidationErrors = (error) => {
    const serverErrors = error?.response?.data?.errors;
    if (!serverErrors || typeof serverErrors !== "object") return false;

    const fieldLabels = {
      purchaseOrderId: "Purchase Order",
      invoiceDate: "Invoice Date",
      dueDate: "Due Date",
      invoiceFile: "Invoice Attachment",
      remarks: "Remarks",
      vendor: "Vendor",
      items: "Item Details",
      taxSummary: "GST Details",
      amount: "Invoice Amount",
      invoiceNumber: "Invoice Number",
      paymentTerms: "Payment Terms",
    };
    const fieldMap = {
      purchaseOrderId: "purchaseOrder",
      invoiceDate: "invoiceDate",
      dueDate: "dueDate",
      invoiceFile: "invoiceAttachment",
      remarks: "remarks",
      vendor: "vendor",
      items: "items",
      taxSummary: "gst",
      amount: "gst",
      invoiceNumber: "invoiceNumber",
      paymentTerms: "paymentTerms",
    };

    const mapped = Object.entries(serverErrors).flatMap(([field, messages]) => {
      const messageList = Array.isArray(messages) ? messages : [messages];
      return messageList.filter(Boolean).map((message) => ({
        field: fieldMap[field] || field,
        label: fieldLabels[field] || field,
        message: String(message),
      }));
    });

    if (mapped.length === 0) return false;
    setValidationErrors(mapped);
    window.setTimeout(() => focusValidationTarget(mapped[0].field), 0);
    return true;
  };

  const handleVendorFilterChange = (nextVendorId) => {
    setSelectedVendorFilterId(nextVendorId);
    setCreationError(null);
    if (
      nextVendorId &&
      selectedPurchaseOrder &&
      (selectedPurchaseOrder.vendorId || selectedPurchaseOrder.vendor_id) !== nextVendorId
    ) {
      skipNextSearchRef.current = false;
      setSearch("");
      setSelectedPurchaseOrder(null);
      setFormData((prev) => ({ ...prev, purchaseOrderId: "", grnId: "" }));
      setInvoiceDraftItems([]);
      setInvoiceDraftTotals(recalculateInvoiceSummary([]));
    }
    setDropdownOpen(true);
  };

  const resetCurrentDraft = () => {
    clearSavedModeDraft(activeModeKey);
    if (ocrFileInputRef.current) ocrFileInputRef.current.value = "";
    if (manualFileInputRef.current) manualFileInputRef.current.value = "";
    setCreationError(null);
    setValidationErrors([]);
    setPoDetailsError(null);
    setSelectedVendorFilterId("");
    setSelectedPurchaseOrder(null);
    skipNextSearchRef.current = false;
    setSearch("");
    setOcrResultData(null);
    setOcrStep("IDLE");
    setOcrJobProgress(0);
    setOcrNotice("");
    setInvoiceDraftItems([]);
    setInvoiceDraftTotals(recalculateInvoiceSummary([]));
    setFormData(buildDefaultFormData(isOcrRoute));
    notify.info?.("Invoice form cleared.");
  };

  const openFilePicker = (inputRef, { disabled = false } = {}) => {
    if (disabled) return;
    const inputEl = inputRef?.current;
    if (!inputEl) return;
    inputEl.value = "";
    inputEl.click();
  };

  const openOcrFilePicker = () => openFilePicker(ocrFileInputRef, { disabled: ocrProcessing });
  const openManualFilePicker = () => openFilePicker(manualFileInputRef);

  const setInvoiceFile = (file, { autoExtract = isOcrRoute } = {}) => {
    setCreationError(null);
    setValidationErrors((prev) => prev.filter((e) => e.field !== "invoiceAttachment"));
    if (!file) {
      ocrPollingAbortRef.current?.abort();
      setOcrProcessing(false);
      if (ocrFileInputRef.current) ocrFileInputRef.current.value = "";
      if (manualFileInputRef.current) manualFileInputRef.current.value = "";
      ocrUI("File selected", { selected: false });
      setFormData((prev) => ({
        ...prev,
        invoiceFile: null,
        ...(isOcrRoute ? { ocrDocumentId: "", ocrDraftId: "", ocrExtractionId: "", ocrStatus: "", ocrProcessingStatus: "" } : {}),
      }));
      setManualFileStatus({ state: "idle", message: "", progress: 0 });
      setOcrNotice("");
      setOcrResultData(null);
      setOcrStep("IDLE");
      setOcrJobProgress(0);
      if (isOcrRoute && !selectedPurchaseOrder) {
        setInvoiceDraftItems([]);
        setInvoiceDraftTotals(recalculateInvoiceSummary([]));
      }
      return;
    }

    ocrUI("File selected", { fileName: file.name, fileSize: file.size, fileType: file.type || "unknown" });
    const fileCheck = validateInvoicePdfFile(file);
    if (!fileCheck.valid) {
      const msg = fileCheck.message;
      const attachmentLabel = isOcrRoute ? "Invoice PDF" : "Supporting Document";
      if (isOcrRoute) {
        setOcrStep(fileCheck.code === "INVALID_FILE" ? "INVALID_FILE" : "FAILED");
        setOcrNotice(msg);
      } else {
        setManualFileStatus({ state: "error", message: msg, progress: 0 });
      }
      setValidationErrors((prev) => [
        ...prev.filter((e) => e.field !== "invoiceAttachment"),
        { field: "invoiceAttachment", label: attachmentLabel, message: msg },
      ]);
      notify.error(msg);
      return;
    }

    setFormData((prev) => ({
      ...prev,
      invoiceFile: file,
      ...(isOcrRoute ? { ocrDocumentId: "", ocrDraftId: "", ocrExtractionId: "", ocrProcessingStatus: "" } : {}),
    }));

    if (isOcrRoute) {
      setOcrStep("IDLE");
      setOcrNotice("Invoice document selected.");
      if (autoExtract) {
        void processSelectedInvoiceFile(file);
      }
    } else {
      setManualFileStatus({
        state: "ready",
        message: `"${file.name}" attached and ready to upload with your invoice.`,
        progress: 100,
      });
      notify.success(`Attached "${file.name}".`);
    }
  };

  const handleDragEnterInvoiceFile = (event) => {
    event.preventDefault();
    event.stopPropagation();
    setIsDraggingFile(true);
  };

  const handleDragOverInvoiceFile = (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = "copy";
    }
    setIsDraggingFile(true);
  };

  const handleDragLeaveInvoiceFile = (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (!event.currentTarget.contains(event.relatedTarget)) {
      setIsDraggingFile(false);
    }
  };

  const handleDropInvoiceFile = (event) => {
    event.preventDefault();
    event.stopPropagation();
    setIsDraggingFile(false);
    try {
      const dropped = event.dataTransfer?.files?.[0] || null;
      if (dropped) {
        setInvoiceFile(dropped, { autoExtract: isOcrRoute });
      }
    } catch (err) {
      const message = getErrorMessage(err, "Unable to read dropped file.");
      if (isOcrRoute) {
        setOcrStep("FAILED");
        setOcrNotice(message);
      } else {
        setManualFileStatus({ state: "error", message, progress: 0 });
      }
      notify.error(message);
    }
  };

  const previewInvoiceFile = () => {
    if (formData.invoiceFile) {
      const url = window.URL.createObjectURL(formData.invoiceFile);
      window.open(url, "_blank", "noopener,noreferrer");
      window.setTimeout(() => window.URL.revokeObjectURL(url), 60_000);
      return;
    }
    const persistedUrl = resolveBackendFileUrl(ocrResultData?.ocrDraft?.fileUrl);
    if (persistedUrl) {
      window.open(persistedUrl, "_blank", "noopener,noreferrer");
    }
  };

  const downloadInvoiceFile = () => {
    if (!formData.invoiceFile) return;
    const url = window.URL.createObjectURL(formData.invoiceFile);
    const link = document.createElement("a");
    link.href = url;
    link.download = formData.invoiceFile.name || "invoice-document";
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.URL.revokeObjectURL(url);
  };

  const fillFormFromOcrData = (data = {}) => {
    const extracted = data.extractedData || {};
    const invoice = extracted.invoice || extracted.header || {};
    const terms = extracted.terms || {};
    const purchaseOrder = data.matchedPurchaseOrder || data.purchaseOrder || null;
    const vendor = data.vendorMaster || data.vendor || data.matchedVendor || null;
    const matchedVendorId = vendor?.id || purchaseOrder?.vendorId || purchaseOrder?.vendor_id || "";
    if (matchedVendorId) {
      setSelectedVendorFilterId(matchedVendorId);
    }
    setFormData((prev) => ({
      ...prev,
      invoiceCreationMethod: "OCR",
      invoiceSource: "UPLOADED_PDF",
      invoiceNumber: firstValue(invoice.invoiceNumber, prev.invoiceNumber),
      invoiceCategory: firstValue(invoice.invoiceCategory, invoice.invoiceType, prev.invoiceCategory),
      receiptDate: firstValue(invoice.receiptDate, data.goodsReceiptNote?.grnDate, data.grn?.grnDate, data.matchedGrn?.grnDate, prev.receiptDate),
      priority: firstValue(invoice.priority, prev.priority),
      invoiceDate: firstValue(invoice.invoiceDate, prev.invoiceDate),
      dueDate: firstValue(invoice.dueDate, prev.dueDate),
      currency: firstValue(invoice.currency, purchaseOrder?.currency, vendor?.currency, prev.currency, "INR"),
      paymentTerms: firstValue(invoice.paymentTerms, terms.paymentTerms, vendor?.paymentTerms, purchaseOrder?.paymentTerms, prev.paymentTerms),
      purchaseOrderId: firstValue(purchaseOrder?.id, prev.purchaseOrderId),
    }));
  };

  const processSelectedInvoiceFile = async (overrideFile = null) => {
    setCreationError(null);
    const file = overrideFile || formData.invoiceFile;
    if (!file) {
      setOcrStep("FAILED");
      setOcrNotice("Select an invoice document before processing.");
      notify.error("Select an invoice document before processing.");
      return;
    }
    const fileCheck = validateInvoicePdfFile(file);
    if (!fileCheck.valid) {
      setOcrStep(fileCheck.code === "INVALID_FILE" ? "INVALID_FILE" : "FAILED");
      setOcrNotice(fileCheck.message);
      notify.error(fileCheck.message);
      return;
    }

    ocrUI("Upload started", { fileName: file.name, fileSize: file.size, fileType: file.type });
    ocrPollingAbortRef.current?.abort();
    ocrPollingAbortRef.current = new AbortController();
    setOcrProcessing(true);
    setOcrJobProgress(0);
    setOcrStep("UPLOADING");
    setOcrNotice("Uploading document...");
    try {
      const handleJobStatus = (statusData = {}) => {
        const status = String(statusData.status || statusData.processingStatus || statusData.ocrStatus || "PROCESSING").toUpperCase();
        const progress = Number(statusData.progress);
        const docIdFromStatus = statusData.ocrDocumentId || statusData.ocrId || statusData.jobId || "";
        if (docIdFromStatus) {
          setFormData((prev) => ({
            ...prev,
            ocrDocumentId: prev.ocrDocumentId || docIdFromStatus,
            ocrProcessingStatus: status === "FAILED" ? "FAILED" : ["READY", "PARTIAL", "COMPLETED"].includes(status) ? "COMPLETED" : status === "UPLOADED" ? "UPLOADED" : "PROCESSING",
          }));
        }
        if (Number.isFinite(progress)) setOcrJobProgress(Math.max(0, Math.min(100, progress)));
        if (status === "UPLOADED" || status === "NOT_STARTED") {
          setOcrStep("UPLOADING");
          setOcrNotice("PDF uploaded and saved. Waiting for OCR extraction...");
        } else if (status === "PROCESSING") {
          setOcrStep("PARSING");
          setOcrNotice("Extracting invoice information from uploaded PDF...");
        } else if (status === "PARTIAL") {
          setOcrStep("PARTIAL_SUCCESS");
          setOcrNotice("OCR extracted partial data. Review and complete any missing fields.");
        } else if (status === "READY" || status === "COMPLETED") {
          setOcrStep("COMPLETED");
          setOcrNotice("Preparing invoice form...");
        } else if (status === "FAILED") {
          setOcrStep("FAILED");
          setOcrNotice(statusData.errorMessage || "OCR processing failed. Please try again.");
        }
      };
      const startedJob = await startInvoiceOcrJob(file, {
        onStatus: (statusData = {}) => {
          handleJobStatus(statusData);
        },
      });
      const jobId = startedJob.ocrDocumentId || startedJob.jobId || startedJob.ocrId;
      if (jobId) {
        setFormData((prev) => ({
          ...prev,
          ocrDocumentId: jobId,
          ocrProcessingStatus: "UPLOADED",
        }));
      }
      ocrUI("OCR job created", {
        jobId,
        ocrDocumentId: jobId,
        queuePosition: startedJob.queuePosition || null,
        status: startedJob.status || null,
      });
      notify.success("Invoice PDF uploaded. Extracting details...");
      setOcrStep("PARSING");
      setOcrJobProgress((current) => Math.max(current, 10));
      setOcrNotice("PDF saved. Extracting invoice fields automatically...");

      const res = await waitForOcrInvoiceDraft({
        ocrId: jobId,
        onStatus: handleJobStatus,
        signal: ocrPollingAbortRef.current.signal,
      });
      const finalOcrDocId = firstValue(res?.ocrDocumentId, res?.ocrDocument?.id, res?.ocrDraft?.ocrDocumentId, jobId);
      const finalOcrDraftId = firstValue(res?.draftId, res?.id, res?.ocrDraft?.id, "");
      const normalizedRes = {
        ...res,
        ocrDocumentId: finalOcrDocId || null,
        draftId: finalOcrDraftId || null,
      };
      setOcrResultData(normalizedRes);
      setFormData((prev) => ({
        ...prev,
        ocrDocumentId: finalOcrDocId || prev.ocrDocumentId || "",
        ocrDraftId: finalOcrDraftId || prev.ocrDraftId || "",
        ocrExtractionId: firstValue(res?.ocrExtractionId, prev.ocrExtractionId, ""),
        ocrStatus: firstValue(res?.ocrStatus, prev.ocrStatus, "SUCCESS"),
        ocrProcessingStatus: "COMPLETED",
      }));
      setOcrJobProgress(100);
      const { ocrConfidence, extractedData, matchedPurchaseOrder } = normalizedRes;
      fillFormFromOcrData(res);
      initializeInvoiceDraft({ ocrData: res, purchaseOrder: selectedPurchaseOrder, preferOcr: true });
      ocrUI("OCR response received", {
        ocrDocumentId: res?.ocrDocument?.id || null,
        draftId: res?.id || null,
        ocrStatus: res?.ocrStatus || null,
        confidence: ocrConfidence,
        draftStatus: res?.draftStatus || null,
      });
      ocrUI("Extracted invoice number", { invoiceNumber: extractedData?.invoice?.invoiceNumber || extractedData?.header?.invoiceNumber || null });
      ocrUI("Extracted vendor code", { vendorCode: extractedData?.vendor?.vendorCode || null });
      ocrUI("Extracted PO number", { poNumber: extractedData?.references?.poNumber || null });
      ocrUI("Extracted GRN number", { grnNumber: extractedData?.references?.grnNumber || null });
      ocrUI("Extracted DC number", { dcNumber: extractedData?.references?.deliveryChallanNumber || null });
      ocrUI("Vendor enrichment response", { found: Boolean(res?.vendorMaster || res?.vendor), vendorCode: res?.vendorMaster?.vendorCode || res?.vendor?.vendorCode || null });
      ocrUI("PO enrichment response", { found: Boolean(res?.purchaseOrder || res?.matchedPurchaseOrder), poNumber: res?.purchaseOrder?.poNumber || res?.matchedPurchaseOrder?.poNumber || null });
      ocrUI("GRN enrichment response", { found: Boolean(res?.goodsReceiptNote || res?.grn || res?.matchedGrn), grnNumber: res?.goodsReceiptNote?.grnNumber || res?.grn?.grnNumber || res?.matchedGrn?.grnNumber || null });
      ocrUI("DC enrichment response", { found: Boolean(res?.deliveryChallan || res?.matchedDeliveryChallan), dcNumber: res?.deliveryChallan?.deliveryChallanNumber || res?.matchedDeliveryChallan?.deliveryChallanNumber || null });

      setOcrStep("EXTRACTING");
      setOcrNotice("Invoice data extracted. Review the populated form below.");

      if (extractedData?.vendor?.gstin || extractedData?.vendor?.vendorName) {
        ocrUI("Vendor reference detected in OCR", {
          vendorCode: extractedData?.vendor?.vendorCode || null,
          gstin: extractedData?.vendor?.gstin || null,
          vendorName: extractedData?.vendor?.vendorName || null,
        });
        setOcrStep("MATCHING_VENDOR");
      }

      if (matchedPurchaseOrder) {
        ocrUI("PO detected and matched", { poNumber: matchedPurchaseOrder.poNumber, purchaseOrderId: matchedPurchaseOrder.id });
        setOcrStep("MATCHING_PO");
        await selectPurchaseOrder(matchedPurchaseOrder, { ocrData: res, preferOcr: true });
        setOcrStep("COMPLETED");
        notify.success("Invoice details extracted.");
        setOcrNotice(`Invoice details were populated from the document and matched to Purchase Order #${matchedPurchaseOrder.poNumber}.`);
      } else {
        ocrUI("No PO matched from OCR", { poNumber: extractedData?.references?.poNumber || null });
        setOcrStep("COMPLETED");
        notify.success("Invoice details extracted.");
        setOcrNotice("Invoice details were populated from the document. Select the matching Purchase Order to continue.");
      }
    } catch (err) {
      if (err?.name === "AbortError" || err?.code === "ERR_CANCELED") return;
      const message = err?.code === "OCR_POLL_TIMEOUT"
        ? err.message
        : getErrorMessage(err, "Unable to extract invoice information from this document.");
      ocrUI("OCR extraction error", { errorMessage: message, status: err?.response?.status || err?.status || null });
      console.error("[InvoiceCreate] OCR Extraction error:", err);
      if (err?.code === "OCR_POLL_TIMEOUT") {
        setOcrStep("PARSING");
        setOcrNotice(message);
        notify.info?.(message);
        return;
      }
      setFormData((prev) => ({
        ...prev,
        ocrDocumentId: "",
        ocrDraftId: "",
        ocrProcessingStatus: "FAILED",
      }));
      setOcrStep("FAILED");
      setCreationError({
        title: "Unable to extract invoice data.",
        reasons: [message],
      });
      notify.error(message);
      setOcrNotice(message);
    } finally {
      setOcrProcessing(false);
    }
  };

  const selectPurchaseOrder = async (purchaseOrder, options = {}) => {
    if (!purchaseOrder?.id) return;
    const requestId = ++poSelectionRequestRef.current;
    setCreationError(null);
    setPoDetailsError(null);
    debugInvoiceCreate("[InvoiceCreate] Purchase Order selected", { purchaseOrderId: purchaseOrder.id });
    console.info("[Invoice] PO selected", {
      purchaseOrderId: purchaseOrder.id,
      poNumber: purchaseOrder.poNumber || null,
      source: options.preferOcr ? "OCR_LOOKUP" : "MANUAL_SELECTION",
    });
    const labelVendor = purchaseOrder.vendorName || (typeof purchaseOrder.vendor === "string" ? purchaseOrder.vendor : "") || "Vendor";
    skipNextSearchRef.current = true;
    setSearch(`${purchaseOrder.poNumber || ""} - ${labelVendor}`.trim());
    setDropdownOpen(false);
    setFormData((prev) => ({
      ...prev,
      purchaseOrderId: purchaseOrder.id,
      currency: purchaseOrder.currency || prev.currency || "INR",
    }));
    const preGrns = getEligibleGrns(purchaseOrder);
    const preGrn = preGrns[0] || purchaseOrder?.grns?.[0] || null;
    setSelectedPurchaseOrder(purchaseOrder);
    initializeInvoiceDraft({
      ocrData: options.ocrData || ocrResultData,
      purchaseOrder,
      grn: preGrn,
      preferOcr: options.preferOcr ?? isOcrRoute,
    });
    setLoadingPurchaseOrderDetails(true);
    try {
      const detail = await getPurchaseOrderForInvoice(purchaseOrder.id);
      if (requestId !== poSelectionRequestRef.current) return;
      const detailGrns = getEligibleGrns(detail);
      const defaultGrn = detailGrns[0] || detail.grns?.[0] || null;
      console.info("[Invoice] PO data loaded", {
        purchaseOrderId: detail.id,
        poNumber: detail.poNumber || null,
        vendorId: detail.vendorId || detail.vendor_id || null,
        vendorCode: detail.vendorCode || null,
        grnCount: detail.grns?.length || detail.goodsReceiptNotes?.length || 0,
        deliveryChallanCount: detail.deliveryChallans?.length || 0,
        itemCount: detail.items?.length || 0,
        amount: detail.amount ?? detail.taxSummary?.grandTotal ?? null,
      });
      const detailVendorLabel = detail.vendorName || (typeof detail.vendor === "string" ? detail.vendor : "") || "Vendor";
      if (detail.vendorId || detail.vendor_id) {
        setSelectedVendorFilterId(detail.vendorId || detail.vendor_id);
      }
      skipNextSearchRef.current = true;
      setSearch(`${detail.poNumber || ""} - ${detailVendorLabel}`.trim());
      const defaultGrnDate = defaultGrn?.receiptDate || defaultGrn?.grnDate || defaultGrn?.received_date;
      setFormData((prev) => ({
        ...prev,
        purchaseOrderId: detail.id,
        grnId: defaultGrn?.id || "",
        currency: detail.currency || prev.currency || "INR",
        paymentTerms: detail.paymentTerms || detail.vendorMaster?.paymentTerms || prev.paymentTerms || "",
        receiptDate: defaultGrnDate ? new Date(defaultGrnDate).toISOString().split("T")[0] : prev.receiptDate,
      }));
      setSelectedPurchaseOrder(detail);
      initializeInvoiceDraft({
        ocrData: options.ocrData || ocrResultData,
        purchaseOrder: detail,
        grn: defaultGrn,
        preferOcr: options.preferOcr ?? isOcrRoute,
      });
      setValidationErrors([]);
    } catch (error) {
      if (requestId !== poSelectionRequestRef.current) return;
      const reason = getErrorMessage(error, "Purchase order details could not be loaded.");
      setPoDetailsError(reason);
      setCreationError({
        title: "Unable to load Purchase Order.",
        reasons: [reason],
      });
      notify.error(reason);
      setFormData((prev) => ({ ...prev, purchaseOrderId: "" }));
      setSelectedPurchaseOrder(null);
      setInvoiceDraftItems([]);
      setInvoiceDraftTotals(recalculateInvoiceSummary([]));
    } finally {
      if (requestId === poSelectionRequestRef.current) {
        setLoadingPurchaseOrderDetails(false);
      }
    }
  };

  useEffect(() => {
    if (!isOcrRoute || !draftId || loadedOcrDraftRef.current === draftId) return;
    let active = true;
    loadedOcrDraftRef.current = draftId;

    const loadDraft = async () => {
      setOcrProcessing(true);
      setOcrStep("PARSING");
      setOcrNotice("Loading saved OCR invoice draft...");
      try {
        const draft = await getOcrInvoiceDraft(draftId);
        if (!active) return;
        const resolvedDocId = firstValue(draft?.ocrDocumentId, draft?.ocrDocument?.id, draft?.ocrDraft?.ocrDocumentId, "");
        const resolvedDraftId = firstValue(draft?.draftId, draft?.id, draft?.ocrDraft?.id, draftId);
        setOcrResultData({ ...draft, ocrDocumentId: resolvedDocId || null, draftId: resolvedDraftId || null });
        setFormData((prev) => ({
          ...prev,
          ocrDocumentId: resolvedDocId || prev.ocrDocumentId || "",
          ocrDraftId: resolvedDraftId || prev.ocrDraftId || "",
          ocrExtractionId: firstValue(draft?.ocrExtractionId, prev.ocrExtractionId, ""),
          ocrStatus: firstValue(draft?.ocrStatus, prev.ocrStatus, "SUCCESS"),
          ocrProcessingStatus: "COMPLETED",
        }));
        fillFormFromOcrData(draft);
        ocrUI("OCR response received", { draftId, ocrStatus: draft?.ocrStatus || null, draftStatus: draft?.draftStatus || null });
        setFormData((prev) => ({ ...prev, invoiceFile: null }));
        const matchedPurchaseOrder = draft.matchedPurchaseOrder || draft.purchaseOrder || null;
        if (matchedPurchaseOrder?.id) {
          await selectPurchaseOrder(matchedPurchaseOrder, { ocrData: draft, preferOcr: true });
        } else {
          initializeInvoiceDraft({ ocrData: draft, purchaseOrder: null, preferOcr: true });
        }
        if (!active) return;
        setOcrStep("COMPLETED");
        setOcrNotice("Saved OCR invoice draft loaded. Review the populated form before creating the invoice.");
      } catch (error) {
        if (!active) return;
        console.error("[InvoiceCreate] OCR draft load failed:", error);
        setOcrStep("FAILED");
        setOcrNotice("Unable to load the saved OCR invoice draft.");
        notify.error(getErrorMessage(error, "Unable to load OCR invoice draft."));
      } finally {
        if (active) setOcrProcessing(false);
      }
    };

    loadDraft();
    return () => {
      active = false;
    };
    // Load a saved OCR draft once for the current route/draft id.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftId, isOcrRoute]);

  const handleSubmit = async (event, asDraft = false) => {
    if (event?.preventDefault) event.preventDefault();
    setCreationError(null);
    debugInvoiceCreate("[InvoiceCreate] Action clicked", { asDraft, isEditMode });
    if (!validateBeforeSubmit({ asDraft })) {
      debugInvoiceCreate("[InvoiceCreate] Validation blocked submission");
      return;
    }

    const isOcrSubmit = isOcrModeActive;
    const enrichedTaxSummary = {
      ...invoiceDraftTotals,
      grnId: selectedGrn?.id || formData.grnId || undefined,
      grnNumber: selectedGrn?.grnNumber || undefined,
      discount: toNumber(invoiceDraftTotals?.discount),
      otherCharges: toNumber(invoiceDraftTotals?.otherCharges),
      additionalCharges: toNumber(invoiceDraftTotals?.otherCharges),
      gstRate: toNumber(invoiceDraftItems[0]?.gstRate ?? invoiceDraftTotals?.gstRate),
      department: selectedPurchaseOrder?.department || undefined,
    };

    const submitPayload = {
      ...formData,
      invoiceSource: isOcrSubmit ? "UPLOADED_PDF" : "MANUAL_ENTRY",
      grnId: selectedGrn?.id || formData.grnId || undefined,
      saveAsDraft: Boolean(asDraft),
      lineItems: invoiceDraftItems,
      taxSummary: enrichedTaxSummary,
      amount: invoiceDraftTotals?.grandTotal ?? 0,
      currency: formData.currency || selectedPurchaseOrder?.currency || ocrResultData?.extractedData?.invoice?.currency || ocrResultData?.extractedData?.header?.currency || "INR",
      ...(isOcrSubmit ? {
        ocrDraftId: resolvedOcrDraftId || null,
        ocrDocumentId: resolvedOcrDocumentId || null,
        ocrExtractionId: formData.ocrExtractionId || ocrResultData?.ocrExtractionId || null,
        ocrStatus: formData.ocrStatus || ocrResultData?.ocrStatus || ocrResultData?.ocr?.status || null,
        ocrConfidence: ocrResultData?.ocrConfidence ?? ocrResultData?.ocr?.confidence ?? null,
        ocrExtractedData: ocrResultData?.extractedData || ocrResultData?.rawExtractedData || null,
        invoiceDate: formData.invoiceDate || ocrResultData?.extractedData?.invoice?.invoiceDate || ocrResultData?.extractedData?.header?.invoiceDate || null,
        dueDate: formData.dueDate || ocrResultData?.extractedData?.invoice?.dueDate || ocrResultData?.extractedData?.header?.dueDate || null,
      } : {}),
    };
    console.info("[Invoice] Final payload", {
      invoiceCreationMethod: submitPayload.invoiceCreationMethod,
      purchaseOrderId: submitPayload.purchaseOrderId || null,
      poNumber: selectedPurchaseOrder?.poNumber || null,
      invoiceNumber: submitPayload.invoiceNumber || null,
      invoiceDate: submitPayload.invoiceDate || null,
      dueDate: submitPayload.dueDate || null,
      itemCount: submitPayload.lineItems?.length || 0,
      subtotal: submitPayload.taxSummary?.subtotal ?? null,
      totalTax: submitPayload.taxSummary?.totalTax ?? submitPayload.taxSummary?.totalGst ?? null,
      grandTotal: submitPayload.amount ?? null,
      hasOcrDraftId: Boolean(submitPayload.ocrDraftId),
      hasOcrDocumentId: Boolean(submitPayload.ocrDocumentId),
    });

    if (isOcrSubmit) {
      ocrUI("Final invoice form data", {
        purchaseOrderId: submitPayload.purchaseOrderId,
        poNumber: selectedPurchaseOrder?.poNumber || null,
        invoiceCreationMethod: submitPayload.invoiceCreationMethod,
        invoiceDate: submitPayload.invoiceDate,
        dueDate: submitPayload.dueDate,
        lineItemsCount: submitPayload.lineItems?.length || 0,
        grandTotal: submitPayload.amount || null,
        hasOcrDraftId: Boolean(submitPayload.ocrDraftId),
        hasOcrDocumentId: Boolean(submitPayload.ocrDocumentId),
        ocrStatus: submitPayload.ocrStatus,
      });
    } else {
      console.debug("[INVOICE CREATE]", {
        poIdAvailable: Boolean(formData.purchaseOrderId),
        poNumber: selectedPurchaseOrder?.poNumber || "N/A",
        vendorIdAvailable: Boolean(selectedPurchaseOrder?.vendorId || selectedPurchaseOrder?.vendor_id),
        lineItemsCount: submitPayload.lineItems?.length || 0,
        grandTotal: submitPayload.amount || null,
      });
    }

    if (asDraft) {
      setSavingDraft(true);
    } else {
      setSubmitting(true);
    }
    try {
      const invoice = isEditMode
        ? await updateInvoice({ id: editInvoiceId, ...submitPayload })
        : await createInvoice(submitPayload);

      const savedId = invoice?.id;
      const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(savedId || "").trim());

      if (asDraft) {
        if (invoice?.fileName) {
          setExistingAttachmentName(invoice.fileName);
        }
        setFormData((prev) => ({
          ...prev,
          invoiceFile: null,
          ocrDocumentId: firstValue(invoice?.ocrDocumentId, resolvedOcrDocumentId, prev.ocrDocumentId, ""),
          ocrDraftId: firstValue(invoice?.ocrDraftId, resolvedOcrDraftId, prev.ocrDraftId, ""),
        }));
        notify.success("Invoice saved as Draft.");
        if (savedId && isUuid && !isEditMode) {
          clearSavedModeDraft(activeModeKey);
          navigate(`/invoices/${savedId}/edit`, { replace: true });
        }
        return;
      }

      if (!isEditMode) {
        clearSavedModeDraft(activeModeKey);
      }
      notify.success("Invoice submitted for verification and three-way matching.");
      setCreatedInvoiceSuccessData(invoice);
      if (savedId && isUuid) {
        navigate(`/invoices/${savedId}`);
      } else {
        notify.error("Invoice submitted, but we could not open the Invoice Details page.");
      }
    } catch (error) {
      const reasons = collectApiErrorMessages(error);
      setCreationError({
        title: asDraft ? "Unable to save draft invoice." : "Unable to submit invoice.",
        reasons,
      });
      applyServerValidationErrors(error);
      notify.error(reasons[0] || getErrorMessage(error, "Unable to save invoice."));
    } finally {
      setSubmitting(false);
      setSavingDraft(false);
    }
  };

  if (createdInvoiceSuccessData) {
    const createdId = createdInvoiceSuccessData.id;
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(createdId || "").trim());

    return (
      <div className="mx-auto my-10 max-w-3xl overflow-hidden rounded-2xl border border-emerald-200 dark:border-emerald-900/60 bg-white dark:bg-slate-900 shadow-lg">
        <div className="flex items-center gap-4 border-b border-emerald-200/70 dark:border-emerald-900/50 bg-emerald-50/70 dark:bg-emerald-950/30 p-6 sm:p-7">
          <div className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-emerald-600 text-white shadow-md shadow-emerald-600/20">
            <CheckCircle2 size={24} />
          </div>
          <div>
            <h1 className="text-xl font-extrabold text-emerald-950 dark:text-emerald-200 font-heading">
              Invoice Created Successfully
            </h1>
            <p className="mt-0.5 text-sm text-emerald-800 dark:text-emerald-300/90">
              The invoice has been saved in PostgreSQL and submitted to 3-Way Matching.
            </p>
          </div>
        </div>

        <div className="space-y-6 p-6 sm:p-7">
          <div className="grid gap-4 sm:grid-cols-2 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50 p-5 text-sm">
            <div>
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                Invoice Number
              </span>
              <p className="mt-1 font-mono font-bold text-slate-900 dark:text-slate-100">
                {createdInvoiceSuccessData.invoiceNumber || "INV-2026-000001"}
              </p>
            </div>
            <div>
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                Purchase Order
              </span>
              <p className="mt-1 font-mono font-bold text-blue-700 dark:text-blue-400">
                {createdInvoiceSuccessData.poNumber || selectedPurchaseOrder?.poNumber || "PO"}
              </p>
            </div>
            <div>
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                Vendor Name
              </span>
              <p className="mt-1 font-bold text-slate-900 dark:text-slate-100">
                {createdInvoiceSuccessData.vendorName || selectedPurchaseOrder?.vendorName || "Vendor"}
              </p>
            </div>
            <div>
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                Workflow Status
              </span>
              <p className="mt-1 inline-flex items-center rounded-full border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/50 px-3 py-0.5 text-xs font-bold text-blue-700 dark:text-blue-300">
                {createdInvoiceSuccessData.status || "Created"}
              </p>
            </div>
          </div>

          {!isUuid ? (
            <div className="rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/30 p-4 text-xs font-semibold text-amber-900 dark:text-amber-300">
              Invoice created successfully, but we could not open the Invoice Details page.
            </div>
          ) : null}

          <div className="flex flex-wrap items-center gap-3 pt-1">
            {isUuid ? (
              <Link
                to={`/invoices/${createdId}`}
                className="inline-flex h-11 items-center justify-center rounded-xl bg-blue-600 px-6 text-sm font-semibold text-white transition hover:bg-blue-700 shadow-sm"
              >
                View Invoice Details
              </Link>
            ) : (
              <Link
                to="/invoices"
                className="inline-flex h-11 items-center justify-center rounded-xl bg-blue-600 px-6 text-sm font-semibold text-white transition hover:bg-blue-700 shadow-sm"
              >
                View Invoice
              </Link>
            )}
            <Link
              to="/three-way-matching"
              className="inline-flex h-11 items-center justify-center rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-6 text-sm font-semibold text-slate-800 dark:text-slate-100 transition hover:bg-slate-50 dark:hover:bg-slate-700 shadow-2xs"
            >
              Go to 3-Way Matching
            </Link>
            <Link
              to="/invoices"
              className="inline-flex h-11 items-center justify-center rounded-xl px-4 text-sm font-semibold text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white transition sm:ml-auto"
            >
              Back to Invoice History
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-7xl space-y-6 pb-10">
      {/* Header Banner */}
      <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 shadow-sm dark:shadow-slate-950/40">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-start gap-3.5">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#1E3A5F]/10 dark:bg-blue-950/60 text-[#1E3A5F] dark:text-blue-400 border border-[#1E3A5F]/15 dark:border-blue-800/60">
              {isOcrRoute ? <ScanLine className="h-5 w-5" /> : <Receipt className="h-5 w-5" />}
            </div>
            <div>
              <Link
                to={isEditMode ? "/invoices" : "/invoices/new"}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 px-2.5 py-1 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:border-blue-300 dark:hover:border-blue-700 hover:text-blue-600 dark:hover:text-blue-400 transition"
                title={isEditMode ? "Back to Invoices" : "Back to Creation Options"}
              >
                <ArrowLeft size={13} />
                {isEditMode ? "Back to Invoices" : "Back to Creation Options"}
              </Link>
              <div className="mt-2.5 flex flex-wrap items-center gap-2.5">
                <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900 dark:text-slate-100 font-heading">
                  {isEditMode
                    ? "Edit Draft Invoice"
                    : isOcrRoute
                      ? "Create Invoice — Upload Invoice PDF"
                      : "Create Invoice — Manual Entry"}
                </h1>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-bold uppercase tracking-wide ${
                    isOcrRoute
                      ? "border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300"
                      : "border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300"
                  }`}
                >
                  {isOcrRoute ? <ScanLine size={12} /> : <FileText size={12} />}
                  {isOcrRoute ? "Upload Invoice PDF" : "Manual Entry"}
                </span>
              </div>
              <p className="mt-1 text-xs sm:text-sm text-slate-500 dark:text-slate-400">
                {isEditMode && editingInvoiceStatus
                  ? `Editing invoice (${editingInvoiceStatus}) — update details, save draft, or submit for verification.`
                  : isOcrRoute
                    ? "Upload a vendor invoice PDF to automatically extract fields, link Vendor/PO/GRN, and verify before submission."
                    : "Select Vendor, approved Purchase Order, linked GRN, and review all invoice line items and GST manually."}
              </p>
            </div>
          </div>

          {!isEditMode && (
            <div className="flex flex-wrap items-center gap-2 self-start lg:self-center">
              <Link
                to="/invoices/new"
                className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 text-xs font-semibold text-slate-700 dark:text-slate-200 transition hover:bg-slate-50 dark:hover:bg-slate-700/70 shadow-2xs"
              >
                <ArrowLeft size={14} />
                Back to Creation Options
              </Link>
              <button
                type="button"
                onClick={resetCurrentDraft}
                className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 text-xs font-semibold text-slate-600 dark:text-slate-300 transition hover:bg-slate-50 dark:hover:bg-slate-700/70 shadow-2xs cursor-pointer"
                title="Clear unsaved fields and start fresh"
              >
                <RotateCcw size={13} />
                Reset
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Stepper */}
      <div className="grid gap-2.5 rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 sm:p-4 text-xs font-semibold text-slate-600 dark:text-slate-300 sm:grid-cols-2 lg:grid-cols-4 shadow-sm">
        {(isOcrRoute
          ? ["Upload Invoice PDF", "Auto-Extract", "Verify & Edit", "Submit"]
          : ["Vendor, PO & GRN", "Invoice Details", "Items & GST", "Submit"]
        ).map((step, index) => {
          const isHighlighted = isOcrRoute
            ? index === 0 ||
              (index === 1 &&
                (ocrProcessing ||
                  Boolean(ocrResultData) ||
                  ["UPLOADING", "PARSING", "EXTRACTING", "MATCHING_VENDOR", "MATCHING_PO", "COMPLETED", "PARTIAL_SUCCESS"].includes(ocrStep))) ||
              (index === 2 &&
                (Boolean(ocrResultData) || Boolean(selectedPurchaseOrder) || invoiceDraftItems.length > 0)) ||
              (index === 3 &&
                !ocrProcessing &&
                Boolean(selectedPurchaseOrder) &&
                (Boolean(ocrResultData) || Boolean(formData.ocrDocumentId)))
            : index === 0 || Boolean(selectedPurchaseOrder) || Boolean(ocrResultData);
          return (
            <div
              key={step}
              className={`flex items-center gap-2.5 rounded-xl border px-3.5 py-2.5 transition ${
                isHighlighted
                  ? "border-blue-200/80 dark:border-blue-800/70 bg-blue-50/70 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300"
                  : "border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50 text-slate-500 dark:text-slate-400"
              }`}
            >
              <span
                className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${
                  isHighlighted
                    ? "bg-blue-600 text-white"
                    : "bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300"
                }`}
              >
                {index + 1}
              </span>
              <span className="truncate">Step {index + 1}: {step}</span>
            </div>
          );
        })}
      </div>

      {validationErrors.length > 0 ? (
        <section
          ref={validationPanelRef}
          tabIndex={-1}
          className="rounded-2xl border border-red-200 dark:border-red-900/60 bg-red-50/90 dark:bg-red-950/30 p-5 outline-none shadow-sm"
        >
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-red-600 dark:text-red-400" />
            <div className="flex-1 min-w-0">
              <h2 className="text-base font-bold text-red-900 dark:text-red-200">Cannot create Invoice.</h2>
              <p className="mt-1 text-xs sm:text-sm text-red-700 dark:text-red-300">
                Please complete or fix the following highlighted fields:
              </p>
              <div className="mt-3 grid gap-2 md:grid-cols-2">
                {validationErrors.map((error) => (
                  <button
                    key={`${error.field}-${error.message}`}
                    type="button"
                    onClick={() => focusValidationTarget(error.field)}
                    className="rounded-xl border border-red-200 dark:border-red-900/60 bg-white dark:bg-slate-900 px-3.5 py-2.5 text-left text-xs sm:text-sm font-semibold text-red-700 dark:text-red-300 transition hover:bg-red-100/70 dark:hover:bg-red-950/50 focus:outline-none focus:ring-2 focus:ring-red-400 cursor-pointer"
                  >
                    {error.label}: <span className="font-medium">{error.message}</span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </section>
      ) : null}

      {creationError?.reasons?.length ? (
        <section className="rounded-2xl border border-red-200 dark:border-red-900/60 bg-red-50/90 dark:bg-red-950/30 p-5 text-red-900 dark:text-red-200 shadow-sm">
          <div className="flex items-start gap-3">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-red-600 dark:text-red-400" />
            <div className="flex-1 min-w-0">
              <h2 className="text-base font-bold">{creationError.title || "Unable to create invoice."}</h2>
              <p className="mt-1.5 text-xs font-bold uppercase tracking-wider text-red-700 dark:text-red-300">
                Reason:
              </p>
              <ul className="mt-2 space-y-1.5 text-xs sm:text-sm">
                {creationError.reasons.map((reason) => (
                  <li
                    key={reason}
                    className="rounded-xl border border-red-200/80 dark:border-red-900/50 bg-white dark:bg-slate-900 px-3.5 py-2 font-medium"
                  >
                    {reason}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </section>
      ) : null}

      <form onSubmit={handleSubmit} noValidate className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_356px]">
        <div className="space-y-6 min-w-0">
          {isOcrRoute ? (
            <section className="overflow-hidden rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm dark:shadow-slate-950/40">
              <FormSectionHeader
                icon={ScanLine}
                title="Upload Invoice PDF"
                subtitle="Drag and drop your vendor invoice PDF or browse files. Details extract automatically and remain editable below."
                badge={
                  ocrResultData?.ocrConfidence !== undefined ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-blue-600 px-3 py-1 text-xs font-bold text-white shadow-2xs">
                      {ocrResultData.ocrConfidence}% OCR Confidence
                    </span>
                  ) : null
                }
              />

              <div className="p-5 sm:p-6 space-y-4">
                <input
                  ref={ocrFileInputRef}
                  type="file"
                  accept={INVOICE_PDF_ACCEPT}
                  className="sr-only"
                  tabIndex={-1}
                  onChange={(event) => {
                    const picked = event.target.files?.[0] || null;
                    event.target.value = "";
                    if (!picked) return;
                    setInvoiceFile(picked, { autoExtract: true });
                  }}
                />
                <div
                  ref={invoiceAttachmentRef}
                  role="button"
                  tabIndex={0}
                  onClick={openOcrFilePicker}
                  onKeyDown={(e) => {
                    if (e.target !== e.currentTarget) return;
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      openOcrFilePicker();
                    }
                  }}
                  onDragEnter={handleDragEnterInvoiceFile}
                  onDragOver={handleDragOverInvoiceFile}
                  onDragLeave={handleDragLeaveInvoiceFile}
                  onDrop={handleDropInvoiceFile}
                  data-testid="ocr-pdf-dropzone"
                  className={`flex cursor-pointer flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed p-7 text-center transition-all ${
                    isDraggingFile
                      ? "border-blue-500 bg-blue-50/90 dark:bg-blue-950/40 ring-4 ring-blue-500/10"
                      : errorsByField.invoiceAttachment
                        ? "border-red-400 bg-red-50/40 dark:bg-red-950/20"
                        : "border-slate-300 bg-slate-50/70 hover:border-blue-400 hover:bg-blue-50/50 dark:border-slate-700 dark:bg-slate-950/50 dark:hover:border-blue-500"
                  }`}
                >
                  <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 border border-blue-200/80 dark:border-blue-800/60">
                    <FileUp size={24} />
                  </div>
                  <div className="space-y-1">
                    <p className="text-sm font-bold text-slate-800 dark:text-slate-100">
                      {formData.invoiceFile?.name ||
                        ocrResultData?.ocrDraft?.sourceFileName ||
                        "Drag and drop invoice PDF here, or click to Browse Files"}
                    </p>
                    <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                      Supported format: PDF only (max 20 MB) &bull; Original PDF is preserved on submission
                    </p>
                  </div>
                  <button
                    type="button"
                    data-testid="ocr-upload-document-btn"
                    onClick={(e) => {
                      e.stopPropagation();
                      openOcrFilePicker();
                    }}
                    disabled={ocrProcessing}
                    className="mt-1 inline-flex h-10 items-center gap-2 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white shadow-sm transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60 cursor-pointer"
                  >
                    <Upload size={14} />
                    Upload Document
                  </button>
                </div>
                <ErrorText message={errorsByField.invoiceAttachment} />

                {formData.invoiceFile || ocrResultData?.ocrDraft?.sourceFileName ? (
                  <div className="grid gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-4 text-sm md:grid-cols-2 xl:grid-cols-4">
                    <Field
                      label="Uploaded Document"
                      value={formData.invoiceFile?.name || ocrResultData?.ocrDraft?.sourceFileName}
                    />
                    <Field
                      label="File Type"
                      value={formData.invoiceFile?.type || ocrResultData?.ocrDraft?.mimeType || "application/pdf"}
                      mono
                    />
                    <Field
                      label="File Size"
                      value={formatInvoiceFileSize(formData.invoiceFile?.size || ocrResultData?.ocrDraft?.fileSize || 0)}
                      mono
                    />
                    <Field
                      label="Upload Status"
                      value={
                        ocrStep === "UPLOADING"
                          ? "Uploading..."
                          : ["PARSING", "EXTRACTING", "MATCHING_VENDOR", "MATCHING_PO"].includes(ocrStep)
                            ? "Extracting Details..."
                            : ocrStep === "COMPLETED"
                              ? "Uploaded & Extracted"
                              : ocrStep === "PARTIAL_SUCCESS"
                                ? "Uploaded (Partial Extraction)"
                                : ocrStep === "FAILED" || ocrStep === "INVALID_FILE"
                                  ? "Upload Failed"
                                  : formData.invoiceFile
                                    ? "Selected"
                                    : "Uploaded"
                      }
                    />
                  </div>
                ) : null}

                <div className="flex flex-wrap items-center gap-2.5">
                  {formData.invoiceFile && (
                    <button
                      type="button"
                      onClick={() => processSelectedInvoiceFile(formData.invoiceFile)}
                      disabled={ocrProcessing}
                      className="inline-flex h-10 items-center gap-2 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white shadow-sm transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60 cursor-pointer"
                    >
                      {ocrProcessing ? <Loader2 size={14} className="animate-spin" /> : <ScanLine size={14} />}
                      {ocrProcessing ? "Extracting Invoice Details..." : "Extract / Re-extract Details"}
                    </button>
                  )}
                  {(formData.invoiceFile || ocrResultData?.ocrDraft?.fileUrl) && (
                    <button
                      type="button"
                      onClick={previewInvoiceFile}
                      className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition cursor-pointer shadow-2xs"
                    >
                      <Eye size={14} className="text-blue-600 dark:text-blue-400" />
                      Preview Original PDF
                    </button>
                  )}
                  {formData.invoiceFile && (
                    <button
                      type="button"
                      onClick={downloadInvoiceFile}
                      className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition cursor-pointer shadow-2xs"
                    >
                      <Download size={14} />
                      Download
                    </button>
                  )}
                  {(formData.invoiceFile || ocrResultData?.ocrDraft?.sourceFileName) ? (
                    <>
                      <button
                        type="button"
                        data-testid="ocr-replace-file-btn"
                        onClick={openOcrFilePicker}
                        disabled={ocrProcessing}
                        className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60 transition cursor-pointer shadow-2xs"
                      >
                        <Upload size={14} className="text-blue-600 dark:text-blue-400" />
                        Replace File
                      </button>
                      <button
                        type="button"
                        data-testid="ocr-remove-file-btn"
                        onClick={() => setInvoiceFile(null)}
                        disabled={ocrProcessing}
                        className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-red-200 dark:border-red-900/70 bg-red-50/60 dark:bg-red-950/20 px-3.5 text-xs font-semibold text-red-700 dark:text-red-400 hover:bg-red-100/70 dark:hover:bg-red-950/40 disabled:cursor-not-allowed disabled:opacity-60 transition cursor-pointer shadow-2xs"
                      >
                        <Trash2 size={14} />
                        Remove File
                      </button>
                    </>
                  ) : null}
                </div>

                {ocrProcessing ? (
                  <div className="flex items-center gap-3 rounded-xl border border-blue-200 dark:border-blue-800 bg-blue-50/80 dark:bg-blue-950/40 px-4 py-3 text-xs font-semibold text-blue-700 dark:text-blue-300">
                    <Loader2 size={16} className="animate-spin shrink-0 text-blue-600 dark:text-blue-400" />
                    <span className="flex-1">Extracting text &amp; matching Vendor, Purchase Order and GRN...</span>
                    <span className="tabular-nums font-bold">{ocrJobProgress}%</span>
                  </div>
                ) : null}

                {ocrNotice ? (
                  <p
                    className={`rounded-xl border px-4 py-2.5 text-xs font-semibold ${
                      ocrResultData?.ocrStatus === "SUCCESS" || ocrStep === "COMPLETED"
                        ? "border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300"
                        : ocrStep === "FAILED"
                          ? "border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-950/30 text-red-800 dark:text-red-300"
                          : "border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300"
                    }`}
                  >
                    {ocrNotice}
                  </p>
                ) : null}

                {(ocrProcessing || ocrStep !== "IDLE") && (
                  <OcrProgressStepper
                    ocrStep={ocrStep}
                    onRetry={formData.invoiceFile ? () => processSelectedInvoiceFile(formData.invoiceFile) : null}
                    onUploadAnother={openOcrFilePicker}
                    onContinueManual={() => navigate("/invoices/create")}
                  />
                )}
              </div>
            </section>
          ) : null}

          {/* Vendor & Purchase Order Selection */}
          <section className="overflow-hidden rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm dark:shadow-slate-950/40">
            <FormSectionHeader
              icon={Building2}
              title="Vendor & Purchase Order Selection"
              subtitle="Select an approved Vendor or search directly for an approved Purchase Order to link Vendor and Receipt Document (GRN) details."
              badge={
                selectedPurchaseOrder ? (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/50 px-3 py-1 text-xs font-bold font-mono text-blue-700 dark:text-blue-300">
                    <CheckCircle2 size={13} />
                    {selectedPurchaseOrder.poNumber}
                  </span>
                ) : null
              }
            />

            <div className="p-5 sm:p-6">
              <div className="grid gap-5 lg:grid-cols-2">
                <div className="lg:col-span-2">
                  <label className="mb-2 block text-sm font-semibold text-slate-700 dark:text-slate-200">
                    Vendor{" "}
                    <span className="font-normal text-xs text-slate-400 dark:text-slate-500">
                      (Select Vendor to filter approved POs, or auto-populated from PO)
                    </span>
                  </label>
                  <select
                    value={selectedVendorFilterId}
                    onChange={(event) => handleVendorFilterChange(event.target.value)}
                    disabled={loadingVendors}
                    className={input}
                  >
                    <option value="">All Approved Vendors</option>
                    {vendors.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.vendorName || v.name} {v.vendorCode ? `(${v.vendorCode})` : ""}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="relative lg:col-span-2" ref={dropdownRef}>
                  <RequiredLabel helper="Invoice must be linked to an approved Purchase Order.">
                    Purchase Order
                  </RequiredLabel>
                  <div className="relative">
                    <input
                      ref={purchaseOrderRef}
                      value={search}
                      onFocus={() => setDropdownOpen(true)}
                      onChange={(event) => {
                        skipNextSearchRef.current = false;
                        setPoDetailsError(null);
                        setSearch(event.target.value);
                        setDropdownOpen(true);
                        setFormData((prev) => ({ ...prev, purchaseOrderId: "" }));
                        setSelectedPurchaseOrder(null);
                        setInvoiceDraftItems([]);
                        setInvoiceDraftTotals(recalculateInvoiceSummary([]));
                      }}
                      placeholder="Search and select PO number, vendor, vendor code, or GST"
                      className={`${input} pr-10 ${fieldErrorClass(errorsByField.purchaseOrder)}`}
                    />
                    <ChevronDown className="pointer-events-none absolute right-3.5 top-3.5 text-slate-400" size={16} />
                  </div>
                  <ErrorText message={errorsByField.purchaseOrder} />
                  {dropdownOpen && (
                    <div className="absolute z-30 mt-2 max-h-80 w-full overflow-auto rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl divide-y divide-slate-100 dark:divide-slate-800 custom-scrollbar">
                      {fetchError ? (
                        <div className="p-4 text-sm text-red-600 dark:text-red-400 font-semibold">
                          {fetchError.message?.toLowerCase().includes("conn") || fetchError.status === 500
                            ? "Database connection failed. Unable to fetch Purchase Orders."
                            : "Unable to fetch Purchase Orders."}
                        </div>
                      ) : loadingPurchaseOrders ? (
                        <div className="flex items-center gap-2 p-4 text-sm text-slate-500 dark:text-slate-400">
                          <Loader2 size={16} className="animate-spin text-blue-600" />
                          Loading available purchase orders...
                        </div>
                      ) : purchaseOrders.length ? (
                        purchaseOrders.map((purchaseOrder) => (
                          <button
                            key={purchaseOrder.id}
                            type="button"
                            onClick={() => selectPurchaseOrder(purchaseOrder)}
                            className="block w-full px-4 py-3.5 text-left transition hover:bg-blue-50/80 dark:hover:bg-blue-950/40 focus:bg-blue-50 dark:focus:bg-blue-950/40 focus:outline-none cursor-pointer"
                          >
                            <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                              <div className="min-w-0">
                                <p className="truncate font-mono text-sm font-bold text-slate-900 dark:text-slate-100">
                                  {purchaseOrder.poNumber}
                                </p>
                                <p className="mt-1 text-xs font-medium text-slate-600 dark:text-slate-300">
                                  {purchaseOrder.vendorName || "-"} &middot;{" "}
                                  <span className="font-mono text-slate-500 dark:text-slate-400">
                                    {purchaseOrder.vendorCode || "-"}
                                  </span>
                                </p>
                              </div>
                              <div className="text-left sm:text-right shrink-0">
                                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                                  Grand Total
                                </p>
                                <p className="mt-0.5 text-sm font-extrabold tabular-nums text-blue-700 dark:text-blue-400">
                                  {currency(purchaseOrder.taxSummary?.grandTotal || purchaseOrder.amount)}
                                </p>
                                <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                                  {formatDate(purchaseOrder.poDate || purchaseOrder.createdAt)}
                                </p>
                              </div>
                            </div>
                            <p className="mt-1.5 truncate text-xs text-slate-500 dark:text-slate-400">
                              GST: {purchaseOrder.vendorGst || "-"} &middot; {purchaseOrder.vendorAddress || "Address not available"}
                            </p>
                          </button>
                        ))
                      ) : (
                        <div className="p-4 text-sm text-slate-500 dark:text-slate-400">
                          {search ? "No matching Purchase Orders found." : "No eligible Purchase Orders available."}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                <div>
                  <label className="mb-2 block text-sm font-semibold text-slate-700 dark:text-slate-200">PO Number</label>
                  <input value={selectedPurchaseOrder?.poNumber || ""} readOnly disabled placeholder="Auto-populated from PO" className={`${readOnly} font-mono`} />
                </div>
                <div>
                  <label className="mb-2 block text-sm font-semibold text-slate-700 dark:text-slate-200">Vendor Name</label>
                  <input value={displayVendor.vendorName || ""} readOnly disabled placeholder="Auto-populated from PO" className={readOnly} />
                </div>
                <div>
                  <label className="mb-2 block text-sm font-semibold text-slate-700 dark:text-slate-200">Vendor ID / Code</label>
                  <input value={displayVendor.vendorCode || selectedPurchaseOrder?.vendorId || ""} readOnly disabled placeholder="Auto-populated from PO" className={`${readOnly} font-mono`} />
                </div>
                <div>
                  <label className="mb-2 block text-sm font-semibold text-slate-700 dark:text-slate-200">Department</label>
                  <input value={selectedPurchaseOrder?.department || "Not Specified"} readOnly disabled placeholder="Auto-populated from PO" className={readOnly} />
                </div>
                <div>
                  <label className="mb-2 block text-sm font-semibold text-slate-700 dark:text-slate-200">PO Date</label>
                  <input value={selectedPurchaseOrder ? formatDate(selectedPurchaseOrder.poDate || selectedPurchaseOrder.orderDate || selectedPurchaseOrder.createdAt) : ""} readOnly disabled placeholder="Auto-populated from PO" className={readOnly} />
                </div>
                <div>
                  <label className="mb-2 block text-sm font-semibold text-slate-700 dark:text-slate-200">PO Total Amount</label>
                  <input value={selectedPurchaseOrder ? currency(selectedPurchaseOrder.taxSummary?.grandTotal ?? selectedPurchaseOrder.amount) : ""} readOnly disabled placeholder="Auto-populated from PO" className={`${readOnly} tabular-nums`} />
                </div>
              </div>

              {poDetailsError ? (
                <div className="mt-5 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 p-4 text-sm font-semibold text-red-700 dark:text-red-300">
                  {poDetailsError}
                </div>
              ) : null}

              {loadingPurchaseOrderDetails ? (
                <div className="mt-6 flex items-center gap-2.5 rounded-xl border border-blue-200 dark:border-blue-800/70 bg-blue-50/70 dark:bg-blue-950/30 p-4 text-sm font-medium text-blue-700 dark:text-blue-300">
                  <Loader2 size={16} className="animate-spin shrink-0" />
                  Loading complete purchase order details...
                </div>
              ) : null}

              {selectedPurchaseOrder && missingVendorFields.length > 0 ? (
                <div className="mt-6 rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/30 p-4 text-sm text-amber-900 dark:text-amber-200">
                  <p className="font-semibold">
                    {!selectedPurchaseOrder.vendorId && !displayVendor.vendorName
                      ? "Vendor details are not linked to this Purchase Order."
                      : `Some vendor information is unavailable for this Purchase Order (${missingVendorFields.join(", ")}).`}
                  </p>
                </div>
              ) : null}

              {selectedPurchaseOrder ? (
                <div
                  ref={vendorRef}
                  tabIndex={-1}
                  className="mt-6 grid gap-3.5 rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40 p-4 sm:p-5 outline-none md:grid-cols-2 xl:grid-cols-4"
                >
                  <Field label="Vendor Name" value={displayVendor.vendorName} />
                  <Field label="Vendor Code" value={displayVendor.vendorCode} mono />
                  <Field label="Vendor GSTIN" value={displayVendor.gst} mono />
                  <Field label="Vendor PAN" value={displayVendor.pan} mono />
                  <Field label="Vendor Email" value={displayVendor.email} />
                  <Field label="Vendor Contact Number" value={displayVendor.phone} mono />
                  <Field label="Contact Person" value={displayVendor.contactPerson} />
                  <Field label="Tax Type" value={displayVendor.taxType} />
                  <Field label="Bank Name" value={displayVendor.bankName} />
                  <Field label="Account Holder" value={displayVendor.accountHolder} />
                  <Field
                    label="Account Number"
                    value={
                      displayVendor.accountNumber
                        ? String(displayVendor.accountNumber).startsWith("****")
                          ? displayVendor.accountNumber
                          : `**** ${String(displayVendor.accountNumber).slice(-4)}`
                        : null
                    }
                    mono
                  />
                  <Field label="IFSC Code" value={displayVendor.ifsc} mono />
                  <Field label="Payment Terms" value={displayVendor.paymentTerms} />
                  <Field label="Currency" value={displayVendor.currency} />
                  <Field
                    label="Delivery Challan"
                    value={
                      selectedPurchaseOrder.deliveryChallans?.[0]?.deliveryChallanNumber ||
                      selectedPurchaseOrder.deliveryChallans?.[0]?.delivery_challan_number ||
                      "-"
                    }
                    mono
                  />
                  <Field
                    label="GRN"
                    value={
                      selectedPurchaseOrder.grns?.[0]?.grnNumber ||
                      selectedPurchaseOrder.grns?.[0]?.grn_number ||
                      "-"
                    }
                    mono
                  />
                  <Field
                    label="Grand Total"
                    value={currency(selectedPurchaseOrder.taxSummary?.grandTotal ?? selectedPurchaseOrder.amount)}
                  />
                </div>
              ) : null}
              <ErrorText message={errorsByField.vendor || errorsByField.paymentTerms} />

              <div className="mt-5 grid gap-5 lg:grid-cols-2">
                {selectedPurchaseOrder || displayVendor.address ? (
                  <div>
                    <label className="mb-2 block text-sm font-semibold text-slate-700 dark:text-slate-200">
                      Vendor Address
                    </label>
                    <textarea
                      value={displayVendor.address || "Not Available"}
                      readOnly
                      disabled
                      rows={3}
                      className={`${readOnly} h-auto py-3`}
                    />
                  </div>
                ) : null}
                {selectedPurchaseOrder?.billingAddress ? (
                  <div>
                    <label className="mb-2 block text-sm font-semibold text-slate-700 dark:text-slate-200">
                      Billing Address
                    </label>
                    <textarea
                      value={selectedPurchaseOrder?.billingAddress || ""}
                      disabled
                      rows={3}
                      className={`${readOnly} h-auto py-3`}
                    />
                  </div>
                ) : null}
                {selectedPurchaseOrder?.deliveryAddress ? (
                  <div>
                    <label className="mb-2 block text-sm font-semibold text-slate-700 dark:text-slate-200">
                      Delivery Address
                    </label>
                    <textarea
                      value={selectedPurchaseOrder?.deliveryAddress || ""}
                      disabled
                      rows={3}
                      className={`${readOnly} h-auto py-3`}
                    />
                  </div>
                ) : null}
                {[companyName, companyGst, companyAddress].filter(Boolean).length ? (
                  <div>
                    <label className="mb-2 block text-sm font-semibold text-slate-700 dark:text-slate-200">
                      Company Details
                    </label>
                    <textarea
                      value={[companyName, companyGst, companyAddress].filter(Boolean).join("\n")}
                      disabled
                      rows={3}
                      className={`${readOnly} h-auto py-3`}
                    />
                  </div>
                ) : null}
              </div>
            </div>
          </section>

          {/* Receipt / GRN Details Section */}
          <section className="overflow-hidden rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm dark:shadow-slate-950/40">
            <FormSectionHeader
              icon={PackageCheck}
              title="Receipt / GRN Details"
              subtitle="Select an approved Receipt Document (GRN) linked to this Purchase Order. Quantities are mapped automatically."
              badge={
                selectedGrn ? (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 px-3 py-1 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                    <CheckCircle2 size={13} />
                    <span className="font-mono">{selectedGrn.grnNumber}</span> ({selectedGrn.grnStatus || selectedGrn.status || "APPROVED"})
                  </span>
                ) : null
              }
            />

            <div className="p-5 sm:p-6">
              {!selectedPurchaseOrder ? (
                <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950/40 p-5 text-sm text-slate-500 dark:text-slate-400">
                  Select an approved Purchase Order above to load its linked Receipt Documents (GRN).
                </div>
              ) : (
                <div className="space-y-5">
                  <div>
                    <label className="mb-2 block text-sm font-semibold text-slate-700 dark:text-slate-200">
                      Linked Receipt Document / GRN
                    </label>
                    <select
                      name="grnId"
                      value={selectedGrn?.id || formData.grnId || ""}
                      onChange={(event) => handleGrnChange(event.target.value)}
                      disabled={!eligibleGrns.length}
                      className={input}
                    >
                      {!eligibleGrns.length ? (
                        <option value="">No approved Receipt Documents found for this PO</option>
                      ) : (
                        eligibleGrns.map((grn) => (
                          <option key={grn.id} value={grn.id}>
                            {grn.grnNumber} — Accepted: {grn.totalAcceptedQuantity ?? 0} / Ordered: {grn.totalOrderedQuantity ?? 0} ({grn.grnStatus || grn.status})
                          </option>
                        ))
                      )}
                    </select>
                  </div>

                  {selectedGrn ? (
                    <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
                      <Field label="GRN Number" value={selectedGrn.grnNumber} mono />
                      <Field label="Receipt Date" value={formatDate(selectedGrn.receiptDate || selectedGrn.grnDate)} />
                      <Field label="Ordered Quantity" value={String(selectedGrn.totalOrderedQuantity ?? 0)} mono />
                      <Field label="Received Quantity" value={String(selectedGrn.totalReceivedQuantity ?? 0)} mono />
                      <Field label="Accepted Quantity" value={String(selectedGrn.totalAcceptedQuantity ?? 0)} mono />
                      <Field label="Rejected Quantity" value={String(selectedGrn.totalRejectedQuantity ?? 0)} mono />
                    </div>
                  ) : (
                    <div className="rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/30 p-3.5 text-xs font-medium text-amber-800 dark:text-amber-300">
                      No approved GRN is attached to this PO yet. You may still save a Draft, or approve the Receipt Document first so Three-Way Matching passes cleanly.
                    </div>
                  )}
                </div>
              )}
            </div>
          </section>

          {/* Invoice Information */}
          <section className="overflow-hidden rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm dark:shadow-slate-950/40">
            <FormSectionHeader
              icon={Receipt}
              title="Invoice Information"
              subtitle="Invoice reference numbers, dates, commercial terms, and supporting attachment."
            />

            <div className="p-5 sm:p-6">
              <div className="grid gap-5 md:grid-cols-2">
                <div>
                  <RequiredLabel>Invoice Number</RequiredLabel>
                  <input
                    ref={invoiceNumberRef}
                    name="invoiceNumber"
                    type="text"
                    placeholder="e.g. INV-2026-008502"
                    value={formData.invoiceNumber}
                    onChange={(event) => setFormData((prev) => ({ ...prev, invoiceNumber: event.target.value }))}
                    className={`${input} font-mono ${fieldErrorClass(errorsByField.invoiceNumber)}`}
                  />
                  <ErrorText message={errorsByField.invoiceNumber} />
                </div>
                <div>
                  <RequiredLabel>Invoice Category</RequiredLabel>
                  <select
                    value={formData.invoiceCategory}
                    onChange={(event) => setFormData((prev) => ({ ...prev, invoiceCategory: event.target.value }))}
                    className={`${input} ${fieldErrorClass(errorsByField.invoiceCategory)}`}
                  >
                    {INVOICE_CATEGORIES.map((category) => (
                      <option key={category.value} value={category.value}>
                        {category.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-2 block text-sm font-semibold text-slate-700 dark:text-slate-200">
                    Receipt Date
                  </label>
                  <DateInput
                    name="receiptDate"
                    value={formData.receiptDate}
                    onChange={(nextValue) => setFormData((prev) => ({ ...prev, receiptDate: nextValue }))}
                    className="w-full"
                    ariaLabel="Receipt date"
                  />
                </div>
                <div>
                  <label className="mb-2 block text-sm font-semibold text-slate-700 dark:text-slate-200">
                    Priority
                  </label>
                  <select
                    value={formData.priority}
                    onChange={(event) => setFormData((prev) => ({ ...prev, priority: event.target.value }))}
                    className={input}
                  >
                    <option value="STANDARD">Standard</option>
                    <option value="HIGH">High</option>
                    <option value="URGENT">Urgent</option>
                  </select>
                </div>
                <div>
                  <RequiredLabel>Invoice Date</RequiredLabel>
                  <DateInput
                    ref={invoiceDateRef}
                    name="invoiceDate"
                    value={formData.invoiceDate}
                    onChange={(nextValue) => setFormData((prev) => ({ ...prev, invoiceDate: nextValue }))}
                    invalid={!!errorsByField.invoiceDate}
                    ariaLabel="Invoice date"
                  />
                  <ErrorText message={errorsByField.invoiceDate} />
                </div>
                <div>
                  <RequiredLabel>Invoice Due Date</RequiredLabel>
                  <DateInput
                    ref={dueDateRef}
                    name="dueDate"
                    value={formData.dueDate}
                    onChange={(nextValue) => setFormData((prev) => ({ ...prev, dueDate: nextValue }))}
                    invalid={!!errorsByField.dueDate}
                    ariaLabel="Invoice due date"
                  />
                  <ErrorText message={errorsByField.dueDate} />
                </div>

                {!isOcrRoute ? (
                  <div className="md:col-span-2">
                    <label className="mb-2 block text-sm font-semibold text-slate-700 dark:text-slate-200">
                      Supporting Document <span className="font-normal text-xs text-slate-400">(Optional Invoice PDF)</span>
                    </label>
                    <input
                      ref={manualFileInputRef}
                      type="file"
                      accept={INVOICE_PDF_ACCEPT}
                      className="sr-only"
                      tabIndex={-1}
                      onChange={(event) => {
                        const picked = event.target.files?.[0] || null;
                        event.target.value = "";
                        if (!picked) return;
                        setInvoiceFile(picked, { autoExtract: false });
                      }}
                    />
                    <div
                      ref={invoiceAttachmentRef}
                      role="button"
                      tabIndex={0}
                      onClick={openManualFilePicker}
                      onKeyDown={(e) => {
                        if (e.target !== e.currentTarget) return;
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          openManualFilePicker();
                        }
                      }}
                      onDragEnter={handleDragEnterInvoiceFile}
                      onDragOver={handleDragOverInvoiceFile}
                      onDragLeave={handleDragLeaveInvoiceFile}
                      onDrop={handleDropInvoiceFile}
                      data-testid="manual-pdf-dropzone"
                      className={`flex cursor-pointer flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border-2 border-dashed p-4 sm:p-5 transition ${
                        isDraggingFile
                          ? "border-blue-500 bg-blue-50 dark:bg-blue-950/40 ring-4 ring-blue-500/10"
                          : errorsByField.invoiceAttachment || manualFileStatus.state === "error"
                            ? "border-red-400 bg-red-50/40 dark:bg-red-950/20"
                            : "border-slate-300 bg-slate-50/70 hover:border-blue-400 hover:bg-blue-50/60 dark:border-slate-700 dark:bg-slate-950/50 dark:hover:border-blue-500"
                      }`}
                    >
                      <div className="flex items-center gap-3.5 min-w-0">
                        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400">
                          <Upload size={18} />
                        </div>
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold text-slate-800 dark:text-slate-100">
                            {formData.invoiceFile?.name ||
                              "Drag & drop or click to upload supporting PDF invoice file"}
                          </p>
                          <p className="text-xs text-slate-500 dark:text-slate-400">
                            PDF only &bull; Maximum file size: 20 MB
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        data-testid="manual-upload-document-btn"
                        onClick={(e) => {
                          e.stopPropagation();
                          openManualFilePicker();
                        }}
                        className="shrink-0 self-start sm:self-auto inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-blue-400 hover:text-blue-600 dark:hover:text-blue-400 transition shadow-2xs cursor-pointer"
                      >
                        <Upload size={14} />
                        Upload Document
                      </button>
                    </div>
                    <ErrorText message={errorsByField.invoiceAttachment} />
                    {manualFileStatus.state === "ready" && formData.invoiceFile ? (
                      <div className="mt-2.5 flex items-center gap-2 rounded-xl border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/70 dark:bg-emerald-950/30 px-3.5 py-2.5 text-xs font-semibold text-emerald-800 dark:text-emerald-300">
                        <CheckCircle2 size={14} className="shrink-0 text-emerald-600 dark:text-emerald-400" />
                        <span className="flex-1">{manualFileStatus.message}</span>
                        <span className="tabular-nums">{manualFileStatus.progress}%</span>
                      </div>
                    ) : null}
                    {formData.invoiceFile ? (
                      <div className="mt-3 flex flex-wrap items-center gap-2">
                        <span className="rounded-lg bg-slate-100 dark:bg-slate-800 px-2.5 py-1 text-xs font-mono font-semibold text-slate-600 dark:text-slate-300">
                          {formatInvoiceFileSize(formData.invoiceFile.size)}
                        </span>
                        <button
                          type="button"
                          onClick={previewInvoiceFile}
                          className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition cursor-pointer shadow-2xs"
                        >
                          <Eye size={14} className="text-blue-600 dark:text-blue-400" />
                          Preview
                        </button>
                        <button
                          type="button"
                          onClick={downloadInvoiceFile}
                          className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition cursor-pointer shadow-2xs"
                        >
                          <Download size={14} />
                          Download
                        </button>
                        <button
                          type="button"
                          data-testid="manual-replace-file-btn"
                          onClick={openManualFilePicker}
                          className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition cursor-pointer shadow-2xs"
                        >
                          <Upload size={14} className="text-blue-600 dark:text-blue-400" />
                          Replace
                        </button>
                        <button
                          type="button"
                          data-testid="manual-remove-file-btn"
                          onClick={() => setInvoiceFile(null, { autoExtract: false })}
                          className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-red-200 dark:border-red-900/70 bg-red-50/60 dark:bg-red-950/20 px-3 text-xs font-semibold text-red-700 dark:text-red-400 hover:bg-red-100/70 dark:hover:bg-red-950/40 transition cursor-pointer shadow-2xs"
                        >
                          <Trash2 size={14} />
                          Remove
                        </button>
                      </div>
                    ) : null}
                  </div>
                ) : formData.invoiceFile || ocrResultData?.ocrDraft?.sourceFileName ? (
                  <div className="md:col-span-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/70 dark:bg-emerald-950/30 px-4 py-3 text-xs text-emerald-900 dark:text-emerald-200">
                    <span>
                      Original Uploaded Invoice PDF preserved:{" "}
                      <strong>{formData.invoiceFile?.name || ocrResultData?.ocrDraft?.sourceFileName}</strong>
                    </span>
                    {(formData.invoiceFile || ocrResultData?.ocrDraft?.fileUrl) && (
                      <button
                        type="button"
                        onClick={previewInvoiceFile}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-300 dark:border-emerald-700 bg-white dark:bg-slate-900 px-3 py-1.5 font-semibold text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-950/50 transition cursor-pointer"
                      >
                        <Eye size={13} />
                        Preview Original PDF
                      </button>
                    )}
                  </div>
                ) : null}

                <div className="md:col-span-2">
                  {isOcrRoute && ocrResultData?.extractedData ? (
                    <div className="mt-2 rounded-2xl border border-blue-200/80 dark:border-blue-900/60 bg-blue-50/50 dark:bg-blue-950/20 p-4 sm:p-5 text-xs space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-blue-200/70 dark:border-blue-900/50 pb-2.5">
                        <span className="font-bold uppercase tracking-wider text-blue-900 dark:text-blue-200 flex items-center gap-1.5">
                          <ScanLine size={14} />
                          OCR Extracted Information (Raw Document Text)
                        </span>
                        <span className="rounded-full bg-blue-600 px-3 py-0.5 font-bold text-white">
                          {ocrResultData.ocrConfidence}% Confidence
                        </span>
                      </div>

                      <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-4">
                        <div>
                          <span className="text-slate-500 dark:text-slate-400">PO Number:</span>{" "}
                          <strong className="font-mono text-slate-900 dark:text-slate-100 block">
                            {ocrResultData.extractedData.references?.poNumber || "Not Detected"}
                          </strong>
                        </div>
                        <div>
                          <span className="text-slate-500 dark:text-slate-400">PO Date:</span>{" "}
                          <strong className="text-slate-900 dark:text-slate-100 block">
                            {ocrResultData.extractedData.header?.poDate || "Not Detected"}
                          </strong>
                        </div>
                        <div>
                          <span className="text-slate-500 dark:text-slate-400">Vendor Name:</span>{" "}
                          <strong className="text-slate-900 dark:text-slate-100 block">
                            {ocrResultData.extractedData.vendor?.vendorName || "Not Detected"}
                          </strong>
                        </div>
                        <div>
                          <span className="text-slate-500 dark:text-slate-400">Vendor Code:</span>{" "}
                          <strong className="font-mono text-slate-900 dark:text-slate-100 block">
                            {ocrResultData.extractedData.vendor?.vendorCode || "Not Detected"}
                          </strong>
                        </div>
                        <div>
                          <span className="text-slate-500 dark:text-slate-400">Vendor GSTIN:</span>{" "}
                          <strong className="font-mono text-slate-900 dark:text-slate-100 block">
                            {ocrResultData.extractedData.vendor?.gstin || "Not Detected"}
                          </strong>
                        </div>
                        <div>
                          <span className="text-slate-500 dark:text-slate-400">Vendor PAN:</span>{" "}
                          <strong className="font-mono text-slate-900 dark:text-slate-100 block">
                            {ocrResultData.extractedData.vendor?.pan || "Not Detected"}
                          </strong>
                        </div>
                        <div>
                          <span className="text-slate-500 dark:text-slate-400">Currency:</span>{" "}
                          <strong className="text-slate-900 dark:text-slate-100 block">
                            {ocrResultData.extractedData.header?.currency || "INR"}
                          </strong>
                        </div>
                        <div>
                          <span className="text-slate-500 dark:text-slate-400">Payment Terms:</span>{" "}
                          <strong className="text-slate-900 dark:text-slate-100 block">
                            {ocrResultData.extractedData.header?.paymentTerms || "Net 30"}
                          </strong>
                        </div>
                        <div>
                          <span className="text-slate-500 dark:text-slate-400">Expected Delivery:</span>{" "}
                          <strong className="text-slate-900 dark:text-slate-100 block">
                            {ocrResultData.extractedData.header?.expectedDeliveryDate || "Not Detected"}
                          </strong>
                        </div>
                        <div>
                          <span className="text-slate-500 dark:text-slate-400">Bank Account:</span>{" "}
                          <strong className="font-mono text-slate-900 dark:text-slate-100 block">
                            {ocrResultData.extractedData.bank?.accountNumber || "Not Detected"}
                          </strong>
                        </div>
                        <div>
                          <span className="text-slate-500 dark:text-slate-400">IFSC Code:</span>{" "}
                          <strong className="font-mono text-slate-900 dark:text-slate-100 block">
                            {ocrResultData.extractedData.bank?.ifscCode || "Not Detected"}
                          </strong>
                        </div>
                        <div>
                          <span className="text-slate-500 dark:text-slate-400">Extracted Total:</span>{" "}
                          <strong className="tabular-nums text-slate-900 dark:text-slate-100 block">
                            {ocrResultData.extractedData.totals?.grandTotal
                              ? currency(ocrResultData.extractedData.totals.grandTotal)
                              : "Not Detected"}
                          </strong>
                        </div>
                      </div>

                      {ocrResultData.extractedData.vendor?.address ? (
                        <div className="border-t border-blue-200/60 dark:border-blue-900/40 pt-2.5">
                          <span className="text-slate-500 dark:text-slate-400">Vendor Address:</span>{" "}
                          <span className="text-slate-800 dark:text-slate-200 font-medium">
                            {ocrResultData.extractedData.vendor.address}
                          </span>
                        </div>
                      ) : null}
                    </div>
                  ) : null}

                  {/* DB Match Found vs Not Found State */}
                  {isOcrRoute && ocrResultData?.extractedData && selectedPurchaseOrder ? (
                    <div className="mt-4 rounded-2xl border border-purple-200 dark:border-purple-900/60 bg-purple-50/60 dark:bg-purple-950/20 p-4 sm:p-5 text-xs space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-purple-200/70 dark:border-purple-900/50 pb-2.5">
                        <span className="font-bold uppercase tracking-wider text-purple-900 dark:text-purple-200 flex items-center gap-1.5">
                          <ShieldCheck size={14} />
                          PostgreSQL Database Record (Source of Truth)
                        </span>
                        <span className="rounded-full bg-emerald-600 px-3 py-0.5 font-bold text-white">
                          &check; PO Match Found
                        </span>
                      </div>
                      <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-4">
                        <div>
                          <span className="text-slate-500 dark:text-slate-400">PO Number:</span>{" "}
                          <strong className="font-mono text-purple-900 dark:text-purple-300 block font-bold">
                            {selectedPurchaseOrder.poNumber}
                          </strong>
                        </div>
                        <div>
                          <span className="text-slate-500 dark:text-slate-400">PO Date:</span>{" "}
                          <strong className="text-slate-900 dark:text-slate-100 block font-semibold">
                            {formatDate(selectedPurchaseOrder.poDate || selectedPurchaseOrder.createdAt)}
                          </strong>
                        </div>
                        <div>
                          <span className="text-slate-500 dark:text-slate-400">Vendor:</span>{" "}
                          <strong className="text-slate-900 dark:text-slate-100 block font-semibold">
                            {selectedPurchaseOrder.vendorName || selectedPurchaseOrder.vendor}
                          </strong>
                        </div>
                        <div>
                          <span className="text-slate-500 dark:text-slate-400">Vendor Code:</span>{" "}
                          <strong className="font-mono text-slate-900 dark:text-slate-100 block font-semibold">
                            {selectedPurchaseOrder.vendorCode || "N/A"}
                          </strong>
                        </div>
                        <div>
                          <span className="text-slate-500 dark:text-slate-400">PO Amount:</span>{" "}
                          <strong className="tabular-nums text-blue-700 dark:text-blue-400 block font-bold">
                            {currency(selectedPurchaseOrder.taxSummary?.grandTotal || selectedPurchaseOrder.amount)}
                          </strong>
                        </div>
                        <div>
                          <span className="text-slate-500 dark:text-slate-400">PO Items:</span>{" "}
                          <strong className="text-slate-900 dark:text-slate-100 block font-semibold">
                            {selectedPurchaseOrder.items?.length || 0} Line Items
                          </strong>
                        </div>
                        <div>
                          <span className="text-slate-500 dark:text-slate-400">PO Status:</span>{" "}
                          <span className="mt-0.5 inline-flex rounded-full bg-emerald-100 dark:bg-emerald-950/60 px-2.5 py-0.5 font-bold text-emerald-800 dark:text-emerald-300 text-[10px] uppercase">
                            {selectedPurchaseOrder.status || "APPROVED"}
                          </span>
                        </div>
                      </div>
                    </div>
                  ) : isOcrRoute && ocrResultData?.extractedData && !selectedPurchaseOrder && !loadingPurchaseOrderDetails ? (
                    <div className="mt-4 rounded-2xl border border-amber-300 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/30 p-4 sm:p-5 text-xs space-y-3 shadow-2xs">
                      <div className="flex items-center gap-2 text-amber-900 dark:text-amber-200 font-bold border-b border-amber-200 dark:border-amber-800/60 pb-2">
                        <span className="rounded-full bg-amber-500 text-white h-5 w-5 flex items-center justify-center font-extrabold text-xs">
                          !
                        </span>
                        Purchase Order{" "}
                        {ocrResultData.extractedData.references?.poNumber
                          ? `"${ocrResultData.extractedData.references.poNumber}"`
                          : ""}{" "}
                        was not found in the system.
                      </div>
                      <p className="text-amber-800 dark:text-amber-300 font-medium leading-relaxed">
                        The document text was extracted, but no matching Purchase Order record exists in PostgreSQL. Choose an action below:
                      </p>
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => {
                            purchaseOrderRef.current?.focus();
                            setDropdownOpen(true);
                          }}
                          className="rounded-xl bg-blue-600 px-3.5 py-2 font-semibold text-white hover:bg-blue-700 transition shadow-2xs cursor-pointer"
                        >
                          Search Existing PO
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setDropdownOpen(true);
                            dropdownRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
                          }}
                          className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 transition shadow-2xs cursor-pointer"
                        >
                          Select PO Manually
                        </button>
                        <button
                          type="button"
                          onClick={() => navigate("/purchase-orders/create")}
                          className="rounded-xl border border-purple-300 dark:border-purple-800 bg-purple-50 dark:bg-purple-950/40 px-3.5 py-2 font-semibold text-purple-800 dark:text-purple-300 hover:bg-purple-100 transition shadow-2xs cursor-pointer"
                        >
                          Create PO First
                        </button>
                        <button
                          type="button"
                          onClick={() => setInvoiceFile(null)}
                          className="rounded-xl border border-red-200 dark:border-red-900/70 bg-white dark:bg-slate-900 px-3.5 py-2 font-semibold text-red-700 dark:text-red-400 hover:bg-red-50 transition shadow-2xs cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : null}
                </div>

                <div>
                  <label className="mb-2 block text-sm font-semibold text-slate-700 dark:text-slate-200">
                    Payment Terms
                  </label>
                  <input
                    type="text"
                    name="paymentTerms"
                    placeholder="e.g. Net 30, Immediate"
                    value={formData.paymentTerms}
                    onChange={(event) => setFormData((prev) => ({ ...prev, paymentTerms: event.target.value }))}
                    className={input}
                  />
                </div>
                <div>
                  <label className="mb-2 block text-sm font-semibold text-slate-700 dark:text-slate-200">
                    Invoice Description
                  </label>
                  <input
                    type="text"
                    name="description"
                    placeholder="Short summary of billed goods/services"
                    value={formData.description}
                    onChange={(event) => setFormData((prev) => ({ ...prev, description: event.target.value }))}
                    className={input}
                  />
                </div>

                {existingAttachmentName && !formData.invoiceFile && isEditMode ? (
                  <div className="md:col-span-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-blue-200 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-950/30 px-4 py-3 text-xs text-blue-900 dark:text-blue-200">
                    <span>
                      Existing uploaded attachment: <strong>{existingAttachmentName}</strong>
                    </span>
                    <button
                      type="button"
                      onClick={() => downloadUploadedAttachment(editInvoiceId, existingAttachmentName, true)}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-white dark:bg-slate-900 border border-blue-300 dark:border-blue-700 px-3 py-1.5 font-semibold text-blue-700 dark:text-blue-300 hover:bg-blue-100 transition cursor-pointer"
                    >
                      <Eye size={13} />
                      View Uploaded PDF
                    </button>
                  </div>
                ) : null}

                <div className="md:col-span-2">
                  <label className="mb-2 block text-sm font-semibold text-slate-700 dark:text-slate-200">
                    Remarks
                  </label>
                  <textarea
                    ref={remarksRef}
                    value={formData.remarks}
                    onChange={(event) => setFormData((prev) => ({ ...prev, remarks: event.target.value }))}
                    rows={3}
                    placeholder="Optional internal verification remarks or delivery notes..."
                    className={`${input} h-auto py-3 ${errorsByField.remarks ? "border-red-400 focus:border-red-500 focus:ring-red-100 dark:border-red-800" : ""}`}
                  />
                  <ErrorText message={errorsByField.remarks} />
                </div>
              </div>
            </div>
          </section>

          {/* Invoice Items */}
          <section
            ref={itemsRef}
            tabIndex={-1}
            className="overflow-hidden rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm dark:shadow-slate-950/40 outline-none"
          >
            <FormSectionHeader
              icon={Layers}
              title="Invoice Items"
              subtitle="Verify billed quantities, unit prices, and tax splits against Purchase Order & GRN acceptance."
              badge={
                <span className="inline-flex items-center rounded-full border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1 text-xs font-semibold tabular-nums text-slate-600 dark:text-slate-300">
                  {invoiceDraftItems.length} {invoiceDraftItems.length === 1 ? "Item" : "Items"}
                </span>
              }
            />

            <div className="p-5 sm:p-6">
              {mismatchWarnings.length > 0 && (
                <div className="mb-5 rounded-xl border border-amber-300 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/30 p-4 text-xs text-amber-900 dark:text-amber-200 space-y-1.5">
                  <p className="font-bold flex items-center gap-1.5 text-sm">
                    <AlertTriangle size={16} className="text-amber-600 dark:text-amber-400 shrink-0" />
                    Quantity / Amount Variance Notice
                  </p>
                  <ul className="list-disc pl-5 space-y-1">
                    {mismatchWarnings.map((w, idx) => (
                      <li key={idx}>{w}</li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="space-y-4">
                {invoiceDraftItems.map((item, index) => (
                  <article
                    key={`${item.poItemId || item.lineNumber || index}-${index}`}
                    className="overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/30 p-5 shadow-2xs"
                  >
                    <div className="flex flex-col gap-3 border-b border-slate-200/70 dark:border-slate-800 pb-4 sm:flex-row sm:items-start sm:justify-between">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="inline-flex items-center rounded-lg bg-blue-50 dark:bg-blue-950/60 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider text-blue-700 dark:text-blue-300">
                            Item #{index + 1}
                          </span>
                          {item.itemCode && (
                            <span className="rounded-md bg-slate-200/70 dark:bg-slate-800 px-2 py-0.5 text-[11px] font-mono font-semibold text-slate-600 dark:text-slate-300">
                              {item.itemCode}
                            </span>
                          )}
                        </div>
                        <h3 className="mt-1.5 text-base font-bold text-slate-900 dark:text-slate-100">
                          {item.itemName || "-"}
                        </h3>
                        <p className="mt-0.5 text-xs sm:text-sm text-slate-500 dark:text-slate-400">
                          {item.description || "-"}
                        </p>
                        <div className="mt-2.5 flex flex-wrap gap-2 text-[11px] font-semibold">
                          {item.poQuantity > 0 && (
                            <span className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-0.5 text-slate-600 dark:text-slate-300 tabular-nums">
                              PO Qty: {item.poQuantity}
                            </span>
                          )}
                          {selectedGrn && (
                            <span className="rounded-lg border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50 dark:bg-emerald-950/40 px-2.5 py-0.5 text-emerald-700 dark:text-emerald-300 tabular-nums">
                              Accepted GRN Qty: {item.acceptedQuantity ?? 0}
                            </span>
                          )}
                          {toNumber(item.rejectedQuantity) > 0 && (
                            <span className="rounded-lg border border-red-200 dark:border-red-800/70 bg-red-50 dark:bg-red-950/40 px-2.5 py-0.5 text-red-700 dark:text-red-300 tabular-nums">
                              Rejected GRN Qty: {item.rejectedQuantity}
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="text-left sm:text-right shrink-0">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                          Line Total
                        </span>
                        <p className="text-lg font-extrabold tabular-nums text-blue-700 dark:text-blue-400">
                          {currency(item.lineTotal)}
                        </p>
                      </div>
                    </div>

                    <div className="mt-4 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
                      <ItemInput label="Item Code" value={item.itemCode} onChange={(value) => handleItemChange(index, "itemCode", value)} />
                      <ItemInput label="Item Name" value={item.itemName} onChange={(value) => handleItemChange(index, "itemName", value)} />
                      <ItemInput label="Description" value={item.description} onChange={(value) => handleItemChange(index, "description", value)} />
                      <ItemInput label="Unit" value={item.unit} onChange={(value) => handleItemChange(index, "unit", value)} />
                      <ItemInput label="Quantity" type="number" value={item.quantity} onChange={(value) => handleItemChange(index, "quantity", value)} />
                      <ItemInput label="Unit Price" type="number" value={item.unitPrice} onChange={(value) => handleItemChange(index, "unitPrice", value)} />
                      <ItemInput label="Taxable Amount" type="number" value={item.taxableAmount} onChange={(value) => handleItemChange(index, "taxableAmount", value)} />
                      <ItemInput label="GST %" type="number" value={item.gstRate} onChange={(value) => handleItemChange(index, "gstRate", value)} />
                      <ItemInput label="CGST %" type="number" value={item.cgstRate} onChange={(value) => handleItemChange(index, "cgstRate", value)} />
                      <ItemInput label="SGST %" type="number" value={item.sgstRate} onChange={(value) => handleItemChange(index, "sgstRate", value)} />
                      <ItemInput label="IGST %" type="number" value={item.igstRate} onChange={(value) => handleItemChange(index, "igstRate", value)} />
                      <ItemInput label="CGST Amount" type="number" value={item.cgstAmount} onChange={(value) => handleItemChange(index, "cgstAmount", value)} />
                      <ItemInput label="SGST Amount" type="number" value={item.sgstAmount} onChange={(value) => handleItemChange(index, "sgstAmount", value)} />
                      <ItemInput label="IGST Amount" type="number" value={item.igstAmount} onChange={(value) => handleItemChange(index, "igstAmount", value)} />
                      <div>
                        <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                          GST Amount
                        </p>
                        <input value={currency(item.gstAmount)} disabled className={`${readOnly} tabular-nums`} />
                      </div>
                      <div>
                        <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                          Line Total
                        </p>
                        <input value={currency(item.lineTotal)} disabled className={`${readOnly} tabular-nums text-blue-700 dark:text-blue-400`} />
                      </div>
                    </div>
                  </article>
                ))}

                {!invoiceDraftItems.length ? (
                  <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950/30 p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                    Select a purchase order or run OCR extraction to load editable invoice items.
                  </div>
                ) : null}
                <ErrorText message={errorsByField.items} />
              </div>
            </div>
          </section>
        </div>

        {/* Sticky Invoice Summary & Actions Sidebar */}
        <aside className="xl:sticky xl:top-6 xl:self-start">
          <section
            ref={gstRef}
            tabIndex={-1}
            className="overflow-hidden rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm dark:shadow-slate-950/40 outline-none"
          >
            <div className="flex items-center gap-2.5 border-b border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 px-5 py-4">
              <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400">
                <Calculator size={17} />
              </div>
              <h2 className="text-base font-bold text-slate-900 dark:text-slate-100 font-heading">
                Invoice Summary
              </h2>
            </div>

            <div className="p-5 sm:p-6">
              <div className="space-y-3 text-sm">
                <div className="flex justify-between">
                  <span className="text-slate-500 dark:text-slate-400">Subtotal</span>
                  <strong className="tabular-nums text-slate-900 dark:text-slate-100">
                    {currency(taxSummary.subtotal)}
                  </strong>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500 dark:text-slate-400">CGST</span>
                  <strong className="tabular-nums text-slate-900 dark:text-slate-100">
                    {currency(taxSummary.cgstTotal)}
                  </strong>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500 dark:text-slate-400">SGST</span>
                  <strong className="tabular-nums text-slate-900 dark:text-slate-100">
                    {currency(taxSummary.sgstTotal)}
                  </strong>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500 dark:text-slate-400">IGST</span>
                  <strong className="tabular-nums text-slate-900 dark:text-slate-100">
                    {currency(taxSummary.igstTotal)}
                  </strong>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500 dark:text-slate-400">Total GST</span>
                  <strong className="tabular-nums text-slate-900 dark:text-slate-100">
                    {currency(taxSummary.totalGst)}
                  </strong>
                </div>

                <div className="flex items-center justify-between gap-2 pt-1">
                  <label className="text-slate-500 dark:text-slate-400">Discount</label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    name="discount"
                    value={taxSummary.discount ?? 0}
                    onChange={(event) => handleSummaryChargeChange("discount", event.target.value)}
                    className="h-9 w-28 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 text-right text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100 outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20"
                  />
                </div>
                <div className="flex items-center justify-between gap-2">
                  <label className="text-slate-500 dark:text-slate-400">Additional Charges</label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    name="otherCharges"
                    value={taxSummary.otherCharges ?? 0}
                    onChange={(event) => handleSummaryChargeChange("otherCharges", event.target.value)}
                    className="h-9 w-28 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 text-right text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100 outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20"
                  />
                </div>

                <div className="flex justify-between">
                  <span className="text-slate-500 dark:text-slate-400">Round Off</span>
                  <strong className="tabular-nums text-slate-900 dark:text-slate-100">
                    {currency(taxSummary.roundOff)}
                  </strong>
                </div>

                <div className="mt-4 rounded-xl border border-blue-200/70 dark:border-blue-900/60 bg-blue-50/70 dark:bg-blue-950/30 p-3.5">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-bold text-slate-900 dark:text-slate-100">Grand Total</span>
                    <strong className="text-lg font-extrabold tabular-nums text-blue-700 dark:text-blue-400">
                      {currency(invoiceDraftItems.length ? taxSummary.grandTotal : (selectedPurchaseOrder?.amount ?? 0))}
                    </strong>
                  </div>
                </div>
              </div>

              <ErrorText message={errorsByField.gst} />

              <div className="mt-6 grid gap-2.5">
                {isOcrModeActive && !hasSavedOcrReference && !ocrProcessing && (
                  <p className="rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/30 px-3.5 py-2.5 text-xs font-medium text-amber-800 dark:text-amber-300">
                    Upload and extract an invoice PDF above to enable submission.
                  </p>
                )}

                <button
                  type="submit"
                  disabled={
                    submitting ||
                    savingDraft ||
                    ocrProcessing ||
                    loadingPurchaseOrderDetails ||
                    loadingEditInvoice ||
                    (isOcrModeActive && (!hasSavedOcrReference || formData.ocrProcessingStatus === "FAILED"))
                  }
                  className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-blue-600 text-sm font-semibold text-white shadow-md shadow-blue-600/20 transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60 cursor-pointer"
                >
                  {submitting ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />}
                  {ocrProcessing ? "Processing Invoice..." : submitting ? "Submitting..." : "Submit Invoice"}
                </button>

                <button
                  type="button"
                  onClick={(event) => handleSubmit(event, true)}
                  disabled={
                    submitting ||
                    savingDraft ||
                    ocrProcessing ||
                    loadingPurchaseOrderDetails ||
                    loadingEditInvoice ||
                    (isOcrModeActive && (!hasSavedOcrReference || formData.ocrProcessingStatus === "FAILED"))
                  }
                  className="inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-blue-200 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-950/40 text-sm font-semibold text-blue-700 dark:text-blue-300 transition hover:bg-blue-100 dark:hover:bg-blue-900/50 disabled:cursor-not-allowed disabled:opacity-60 cursor-pointer"
                >
                  {savingDraft ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />}
                  {savingDraft ? "Saving Draft..." : "Save Draft"}
                </button>

                <button
                  type="button"
                  onClick={() => navigate("/invoices")}
                  className="inline-flex h-10 items-center justify-center rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-semibold text-slate-700 dark:text-slate-200 transition hover:bg-slate-50 dark:hover:bg-slate-700/70 cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </div>
          </section>
        </aside>
      </form>
    </div>
  );
};
const InvoiceCreateWithBoundary = (props) => (
  <InvoiceCreateErrorBoundary>
    <InvoiceCreate {...props} />
  </InvoiceCreateErrorBoundary>
);

export default InvoiceCreateWithBoundary;

