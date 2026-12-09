import { AlertTriangle, CheckCircle2, Download, ExternalLink, FileText, Lock, ShieldCheck } from "lucide-react";
import { Link } from "react-router-dom";
import { downloadProtectedDocument, fetchProtectedDocumentBlob } from "../../services/quotationComparisonService";
import { getErrorMessage, notify } from "../../utils/feedback";

const fmtDate = (val) => {
  if (!val) return "Not Available";
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return String(val);
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
};

const money = (val, cur = "INR") =>
  `${cur} ${Number(val || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const MetricTile = ({ label, value, highlight = false }) => (
  <div className="min-w-0 rounded-xl border border-slate-200/70 dark:border-slate-800 bg-white/80 dark:bg-slate-900/70 p-3">
    <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">{label}</p>
    <p className={`mt-1 text-xs font-bold break-words ${highlight ? "text-[#0090B8]" : "text-slate-900 dark:text-slate-100"}`}>
      {value !== undefined && value !== null && String(value).trim() !== "" ? value : "Not Available"}
    </p>
  </div>
);

const ApprovedQuotationPoSnapshot = ({
  comparison,
  selectedQuotation,
  productRequest,
  validationError,
  onClearLink,
}) => {
  if (validationError) {
    return (
      <div className="rounded-2xl border border-red-200 dark:border-red-900/60 bg-red-50/80 dark:bg-red-950/30 p-4 text-sm text-red-800 dark:text-red-300 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <AlertTriangle size={18} className="mt-0.5 shrink-0 text-red-600" />
          <div>
            <p className="font-bold">Cannot Generate Purchase Order from Selected Comparison</p>
            <p className="mt-0.5 text-xs">{validationError}</p>
          </div>
        </div>
        {onClearLink && (
          <button
            type="button"
            onClick={onClearLink}
            className="rounded-lg border border-red-300 bg-white px-3 py-1.5 text-xs font-bold text-red-700 hover:bg-red-50 cursor-pointer"
          >
            Back to Standard PO Form
          </button>
        )}
      </div>
    );
  }

  if (!comparison && !selectedQuotation) return null;

  const cur = selectedQuotation?.currency || comparison?.currency || "INR";
  const requestedQty = Number(productRequest?.remainingQuantity ?? productRequest?.quantity ?? 0);
  const quotedQty = Number(selectedQuotation?.quantityCheck?.quotedQuantity ?? 0);
  const qtyMismatch =
    productRequest && selectedQuotation && quotedQty > 0 && requestedQty > 0 && Math.abs(quotedQty - requestedQty) > 1e-6;

  const handleViewPdf = async () => {
    const previewPath =
      selectedQuotation?.documentPreviewUrl ||
      (comparison?.id && selectedQuotation?.id
        ? `/v1/quotation-comparisons/${comparison.id}/quotations/${selectedQuotation.id}/document?mode=preview`
        : null);
    if (!previewPath) return;
    try {
      const blob = await fetchProtectedDocumentBlob(previewPath);
      const url = window.URL.createObjectURL(blob);
      window.open(url, "_blank", "noopener,noreferrer");
    } catch (err) {
      notify.error(getErrorMessage(err, "Unable to open quotation PDF."));
    }
  };

  const handleDownloadPdf = async () => {
    const downloadPath =
      selectedQuotation?.documentDownloadUrl ||
      (comparison?.id && selectedQuotation?.id
        ? `/v1/quotation-comparisons/${comparison.id}/quotations/${selectedQuotation.id}/document?mode=download`
        : null);
    if (!downloadPath) return;
    try {
      await downloadProtectedDocument(
        downloadPath,
        selectedQuotation?.pdfOriginalName || `${selectedQuotation?.quotationNumber || "quotation"}.pdf`,
      );
    } catch (err) {
      notify.error(getErrorMessage(err, "Failed to download quotation PDF."));
    }
  };

  return (
    <div className="space-y-4">
      {comparison && (
        <div className="rounded-2xl border border-emerald-200 dark:border-emerald-800/80 bg-emerald-50/70 dark:bg-emerald-950/30 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldCheck size={18} className="text-emerald-600 shrink-0" />
              <div>
                <p className="text-sm font-bold text-emerald-900 dark:text-emerald-200">
                  Finance-Approved Quotation Comparison: {comparison.comparisonNumber}
                </p>
                <p className="text-xs text-emerald-800 dark:text-emerald-300">
                  Selected Vendor: <span className="font-bold">{comparison.recommendedVendor?.name || selectedQuotation?.vendor?.name}</span>{" "}
                  ({comparison.recommendedVendor?.vendorCode || selectedQuotation?.vendor?.vendorCode || "-"}) • Approved Quote:{" "}
                  <span className="font-bold">{money(selectedQuotation?.grandTotal ?? comparison.recommendedAmount, cur)}</span>
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 dark:bg-emerald-900/50 px-2.5 py-1 text-[11px] font-bold text-emerald-800 dark:text-emerald-200">
                <Lock size={11} /> Approved Pricing Locked
              </span>
              <Link
                to={`/compare-quotations/${comparison.id}?tab=recommend`}
                className="inline-flex items-center gap-1 text-xs font-bold text-[#0090B8] hover:underline"
              >
                View Comparison <ExternalLink size={12} />
              </Link>
            </div>
          </div>

          {selectedQuotation && (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 pt-1">
              <MetricTile label="Quotation Reference" value={selectedQuotation.quotationNumber} highlight />
              <MetricTile label="Quotation Validity" value={fmtDate(selectedQuotation.validUntil)} />
              <MetricTile
                label="Delivery Timeline"
                value={
                  selectedQuotation.deliveryDays
                    ? `${selectedQuotation.deliveryTimeline || "-"} (${selectedQuotation.deliveryDays} days)`
                    : selectedQuotation.deliveryTimeline
                }
              />
              <MetricTile
                label="Warranty Duration"
                value={
                  selectedQuotation.warrantyMonths
                    ? `${selectedQuotation.warranty || "-"} (${selectedQuotation.warrantyMonths} months)`
                    : selectedQuotation.warranty || "Not Specified"
                }
              />
              <MetricTile label="Payment Terms" value={selectedQuotation.paymentTerms} />
              <div className="rounded-xl border border-slate-200/70 dark:border-slate-800 bg-white/80 dark:bg-slate-900/70 p-3 flex flex-col justify-between">
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Quotation PDF</p>
                {selectedQuotation.hasPdf || selectedQuotation.pdfOriginalName || selectedQuotation.documentPreviewUrl ? (
                  <div className="mt-1 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleViewPdf}
                      className="inline-flex items-center gap-1 text-xs font-bold text-[#0090B8] hover:underline cursor-pointer"
                    >
                      <FileText size={12} /> View
                    </button>
                    <button
                      type="button"
                      onClick={handleDownloadPdf}
                      className="inline-flex items-center gap-1 text-xs font-bold text-slate-600 dark:text-slate-300 hover:underline cursor-pointer"
                    >
                      <Download size={12} /> Save
                    </button>
                  </div>
                ) : (
                  <p className="mt-1 text-xs text-slate-400">Not Attached</p>
                )}
              </div>
            </div>
          )}

          {selectedQuotation && (
            <div className="grid grid-cols-2 sm:grid-cols-6 gap-2.5">
              <MetricTile label="Quoted Subtotal" value={money(selectedQuotation.subtotal, cur)} />
              <MetricTile
                label="Discount"
                value={money(selectedQuotation.discountTotal ?? 0, cur)}
              />
              <MetricTile label="Taxable Amount" value={money(selectedQuotation.taxableTotal, cur)} />
              <MetricTile label="GST Amount" value={money(selectedQuotation.gstTotal, cur)} />
              <MetricTile label="Delivery Charges" value={money(selectedQuotation.deliveryCharges, cur)} />
              <MetricTile label="Other Charges" value={money(selectedQuotation.otherCharges, cur)} />
            </div>
          )}
        </div>
      )}

      {qtyMismatch && (
        <div className="rounded-2xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 p-4 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2.5">
          <AlertTriangle size={16} className="mt-0.5 shrink-0 text-amber-600" />
          <div>
            <p className="font-bold">Quantity Difference Detected Between PR and Vendor Quotation</p>
            <p className="mt-0.5">
              Approved PR Remaining Quantity is <span className="font-bold">{requestedQty}</span>, while Vendor Quotation specifies{" "}
              <span className="font-bold">{quotedQty}</span>. Purchase Order quantity defaults to the approved PR requirement ({requestedQty}) and cannot exceed remaining PR limits.
            </p>
          </div>
        </div>
      )}

      {productRequest && (
        <div className="rounded-2xl border border-sky-200 dark:border-sky-800/80 bg-sky-50/70 dark:bg-sky-950/30 p-4 text-sm flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-start gap-2">
            <CheckCircle2 size={16} className="mt-0.5 text-sky-600 shrink-0" />
            <div>
              <p className="font-bold text-sky-900 dark:text-sky-200">
                Approved Product Request: {productRequest.requestNumber}
              </p>
              <p className="mt-0.5 text-xs text-sky-800 dark:text-sky-300">
                {productRequest.productName} {productRequest.productCode ? `(${productRequest.productCode})` : ""} • Dept:{" "}
                {productRequest.department} • Approved Qty: <span className="font-bold">{productRequest.quantity}</span> • Remaining:{" "}
                <span className="font-bold">{productRequest.remainingQuantity ?? productRequest.quantity}</span> {productRequest.unit || ""}
              </p>
            </div>
          </div>
          <Link to="/product-requests" className="text-xs font-bold text-[#0090B8] hover:underline">
            View Product Requests
          </Link>
        </div>
      )}
    </div>
  );
};

export default ApprovedQuotationPoSnapshot;
