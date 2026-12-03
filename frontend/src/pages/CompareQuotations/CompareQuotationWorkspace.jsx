import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  AlertTriangle,
  ArrowLeft,
  Award,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  FileText,
  GitCompareArrows,
  Paperclip,
  Plus,
  RotateCcw,
  Save,
  Send,
  ShoppingCart,
  Trash2,
  Truck,
  Upload,
  X,
  XCircle,
  Zap,
} from "lucide-react";

import { useAuth } from "../../context/AuthContext";
import { hasPermission, normalizeRoleKey, PERMISSIONS, ROLES } from "../../config/permissions";
import { getProductRequests } from "../../services/productRequestService";
import { getVendorsLookup } from "../../services/lookupService";
import { getVendorById } from "../../services/vendorService";
import {
  approveQuotationComparison,
  cancelQuotationComparison,
  createQuotationComparison,
  deleteVendorQuotation,
  downloadProtectedDocument,
  fetchProtectedDocumentBlob,
  generatePoFromComparison,
  getQuotationApprovalConfig,
  getQuotationComparisonById,
  QUOTATION_MAX_FILE_SIZE_BYTES,
  rejectQuotationComparison,
  returnQuotationComparison,
  saveVendorQuotation,
  saveVendorRecommendation,
  startQuotationReview,
  submitQuotationComparison,
} from "../../services/quotationComparisonService";
import { formatRoleLabel } from "../../utils/displayFormatters";
import { getErrorMessage, notify } from "../../utils/feedback";
import Button from "../../components/common/Button";
import ConfirmationModal from "../../components/common/ConfirmationModal";
import DateInput from "../../components/common/DateInput";
import FilterSelect from "../../components/common/FilterSelect";
import LoadingSpinner from "../../components/common/LoadingSpinner";
import StatusBadge from "../../components/common/StatusBadge";

const roundMoney = (val) => Math.round((Number(val || 0) + Number.EPSILON) * 100) / 100;

const money = (val, cur = "INR") =>
  `${cur || "INR"} ${Number(val || 0).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

const fmtDate = (val) => {
  if (!val) return "-";
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return "-";
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
};

const fmtDateTime = (val) => {
  if (!val) return "-";
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return "-";
  return d.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
};

const toISODateInput = (val) => (val ? String(val).slice(0, 10) : "");

const createDefaultLineItem = (pr = null, index = 0) => ({
  lineNumber: index + 1,
  itemName: pr?.productName || "",
  description: pr?.productDescription || "",
  specifications: pr?.businessJustification || "",
  unit: pr?.unit || "PCS",
  quantity: String(pr?.quantity || 1),
  unitPrice: "",
  discount: "0",
  gstRate: "18",
  deliveryCharges: "0",
  otherCharges: "0",
  isMissing: false,
  specDifference: "",
  isIncomplete: false,
});

const computeLineTotals = (item) => {
  if (item.isMissing) {
    return { taxableAmount: 0, gstAmount: 0, finalAmount: 0 };
  }
  const qty = Number(item.quantity || 0);
  const price = Number(item.unitPrice || 0);
  const gross = roundMoney(qty * price);
  const discount = Math.min(gross, roundMoney(item.discount || 0));
  const taxableAmount = roundMoney(Math.max(0, gross - discount));
  const gstRate = Number(item.gstRate || 0);
  const gstAmount = roundMoney((taxableAmount * gstRate) / 100);
  const delivery = roundMoney(item.deliveryCharges || 0);
  const other = roundMoney(item.otherCharges || 0);
  const finalAmount = roundMoney(taxableAmount + gstAmount + delivery + other);
  return { taxableAmount, gstAmount, finalAmount };
};

const computeDraftQuotationTotals = (items = []) => {
  return items.reduce(
    (acc, item) => {
      if (item.isMissing) return acc;
      const qty = Number(item.quantity || 0);
      const price = Number(item.unitPrice || 0);
      const gross = roundMoney(qty * price);
      const discount = Math.min(gross, roundMoney(item.discount || 0));
      const del = roundMoney(item.deliveryCharges || 0);
      const oth = roundMoney(item.otherCharges || 0);
      const { taxableAmount, gstAmount, finalAmount } = computeLineTotals(item);
      return {
        subtotal: roundMoney(acc.subtotal + gross),
        discountTotal: roundMoney(acc.discountTotal + discount),
        taxableTotal: roundMoney(acc.taxableTotal + taxableAmount),
        gstTotal: roundMoney(acc.gstTotal + gstAmount),
        deliveryTotal: roundMoney(acc.deliveryTotal + del),
        otherTotal: roundMoney(acc.otherTotal + oth),
        grandTotal: roundMoney(acc.grandTotal + finalAmount),
      };
    },
    {
      subtotal: 0,
      discountTotal: 0,
      taxableTotal: 0,
      gstTotal: 0,
      deliveryTotal: 0,
      otherTotal: 0,
      grandTotal: 0,
    },
  );
};

const inputCls =
  "h-10 w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 px-3 text-sm font-medium text-slate-900 dark:text-slate-100 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 disabled:opacity-60";
const areaCls =
  "w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 p-3 text-sm text-slate-900 dark:text-slate-100 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 disabled:opacity-60";

const CompareQuotationWorkspace = () => {
  const { id } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const { user } = useAuth();

  const isCreateMode = !id;
  const activeTab = searchParams.get("tab") || "quotations";

  const canManage = hasPermission(user, PERMISSIONS.MANAGE_QUOTATION_COMPARISONS);
  const canCreatePO = hasPermission(user, PERMISSIONS.MANAGE_PURCHASE_ORDERS);
  const roleKey = normalizeRoleKey(user?.role);

  const [loading, setLoading] = useState(true);
  const [comparison, setComparison] = useState(null);
  const [approvalConfig, setApprovalConfig] = useState(null);

  // Create mode state (Step 1)
  const [productRequests, setProductRequests] = useState([]);
  const [selectedPrId, setSelectedPrId] = useState(searchParams.get("productRequestId") || "");
  const [creatingComparison, setCreatingComparison] = useState(false);

  // Vendor selection & quotation form state (Step 2)
  const [vendorOptions, setVendorOptions] = useState([]);
  const [vendorSearch, setVendorSearch] = useState("");
  const [selectedVendorId, setSelectedVendorId] = useState("");
  const [selectedVendorProfile, setSelectedVendorProfile] = useState(null);
  const [editingQuotationId, setEditingQuotationId] = useState(null);

  const [quoteForm, setQuoteForm] = useState({
    vendorId: "",
    quotationNumber: "",
    quotationDate: new Date().toISOString().slice(0, 10),
    validUntil: "",
    paymentTerms: "Net 30",
    deliveryTimeline: "",
    deliveryDays: "",
    warranty: "",
    warrantyMonths: "",
    remarks: "",
    currency: "INR",
    quotationPdf: null,
    items: [createDefaultLineItem(null, 0)],
  });
  const [savingQuote, setSavingQuote] = useState(false);

  // Recommendation form state (Step 4)
  const [recForm, setRecForm] = useState({
    recommendedVendorId: "",
    recommendedQuotationId: "",
    selectionReason: "",
    comparisonRemarks: "",
    supportingDocuments: [],
  });
  const [savingRec, setSavingRec] = useState(false);

  // Approval / PO / Cancel confirmation modal
  const [modalAction, setModalAction] = useState(null); // { type: 'submit'|'approve'|'reject'|'return'|'cancel'|'generatePo' }
  const [modalText, setModalText] = useState("");
  const [actionBusy, setActionBusy] = useState(false);

  // Protected PDF preview modal
  const [pdfModal, setPdfModal] = useState(null); // { title, blobUrl, downloadPath, fileName }
  const [pdfLoading, setPdfLoading] = useState(false);

  const resetQuoteFormForVendor = useCallback(
    (vendorProfile, pr) => {
      setEditingQuotationId(null);
      setQuoteForm({
        vendorId: vendorProfile?.id || "",
        quotationNumber: "",
        quotationDate: new Date().toISOString().slice(0, 10),
        validUntil: "",
        paymentTerms: vendorProfile?.paymentTerms || "Net 30",
        deliveryTimeline: "",
        deliveryDays: "",
        warranty: "",
        warrantyMonths: "",
        remarks: "",
        currency: pr?.currency || "INR",
        quotationPdf: null,
        items: [createDefaultLineItem(pr, 0)],
      });
    },
    [],
  );

  const hydrateFromComparison = useCallback((cmp) => {
    setComparison(cmp);
    setRecForm({
      recommendedVendorId: cmp.recommendedVendorId || "",
      recommendedQuotationId: cmp.recommendedQuotationId || "",
      selectionReason: cmp.selectionReason || "",
      comparisonRemarks: cmp.comparisonRemarks || "",
      supportingDocuments: [],
    });
  }, []);

  const loadWorkspace = useCallback(async () => {
    try {
      setLoading(true);
      const [prRes, vendorsList, configRes] = await Promise.all([
        getProductRequests({ limit: 100 }).catch(() => ({ productRequests: [] })),
        getVendorsLookup(vendorSearch).catch(() => []),
        getQuotationApprovalConfig().catch(() => null),
      ]);
      setProductRequests(prRes.productRequests || []);
      setVendorOptions(vendorsList || []);
      if (configRes) setApprovalConfig(configRes);

      if (id) {
        const cmp = await getQuotationComparisonById(id);
        hydrateFromComparison(cmp);
        setQuoteForm((prev) => ({
          ...prev,
          currency: cmp.currency || "INR",
          items:
            prev.items?.length && prev.items[0].itemName
              ? prev.items
              : [createDefaultLineItem(cmp.productRequest, 0)],
        }));
      }
    } catch (err) {
      notify.error(getErrorMessage(err, "Failed to load quotation comparison workspace."));
    } finally {
      setLoading(false);
    }
  }, [id, hydrateFromComparison, vendorSearch]);

  useEffect(() => {
    loadWorkspace();
  }, [loadWorkspace]);

  // Fetch full vendor profile when vendor selected from Vendors module
  useEffect(() => {
    if (!selectedVendorId) {
      setSelectedVendorProfile(null);
      return;
    }
    let active = true;
    const loadVendor = async () => {
      try {
        const profile = await getVendorById(selectedVendorId);
        if (!active) return;
        setSelectedVendorProfile(profile);

        // If this vendor already has a quotation in the comparison, load it for editing
        const existingQ = (comparison?.quotations || []).find((q) => q.vendorId === selectedVendorId);
        if (existingQ) {
          loadQuotationIntoForm(existingQ);
        } else {
          resetQuoteFormForVendor(profile, comparison?.productRequest);
        }
      } catch (err) {
        if (active) notify.error(getErrorMessage(err, "Failed to load vendor master profile."));
      }
    };
    loadVendor();
    return () => {
      active = false;
    };
  }, [selectedVendorId, comparison, resetQuoteFormForVendor]);

  const loadQuotationIntoForm = (q) => {
    setEditingQuotationId(q.id);
    setSelectedVendorId(q.vendorId);
    setQuoteForm({
      vendorId: q.vendorId,
      quotationNumber: q.quotationNumber || "",
      quotationDate: toISODateInput(q.quotationDate),
      validUntil: toISODateInput(q.validUntil),
      paymentTerms: q.paymentTerms || "",
      deliveryTimeline: q.deliveryTimeline || "",
      deliveryDays: q.deliveryDays !== null && q.deliveryDays !== undefined ? String(q.deliveryDays) : "",
      warranty: q.warranty || "",
      warrantyMonths: q.warrantyMonths !== null && q.warrantyMonths !== undefined ? String(q.warrantyMonths) : "",
      remarks: q.remarks || "",
      currency: q.currency || "INR",
      quotationPdf: null,
      items: (q.items || []).map((it, idx) => ({
        lineNumber: it.lineNumber || idx + 1,
        itemName: it.itemName || "",
        description: it.description || "",
        specifications: it.specifications || "",
        unit: it.unit || "PCS",
        quantity: String(it.quantity ?? 1),
        unitPrice: String(it.unitPrice ?? 0),
        discount: String(it.discount ?? 0),
        gstRate: String(it.gstRate ?? 0),
        deliveryCharges: String(it.deliveryCharges ?? 0),
        otherCharges: String(it.otherCharges ?? 0),
        isMissing: Boolean(it.isMissing),
        specDifference: it.specDifference || "",
        isIncomplete: Boolean(it.isIncomplete),
      })),
    });
  };

  const selectedPR = useMemo(() => {
    if (comparison?.productRequest) return comparison.productRequest;
    return productRequests.find((p) => p.id === selectedPrId) || null;
  }, [comparison, productRequests, selectedPrId]);

  const isEditable =
    !isCreateMode &&
    canManage &&
    ["DRAFT", "RETURNED_FOR_CORRECTION"].includes(comparison?.status);

  const canActAsApprover = useMemo(() => {
    if (!comparison) return false;
    if (!["PENDING_APPROVAL", "UNDER_REVIEW"].includes(comparison.status)) return false;
    if (roleKey === ROLES.SUPER_ADMIN) return true;
    if (![ROLES.TEAM_LEAD, ROLES.MANAGER, ROLES.FINANCE_HEAD].includes(roleKey)) return false;
    return (
      comparison.assignedApproverId === user?.id ||
      comparison.requiredApprovalRole === roleKey
    );
  }, [comparison, roleKey, user?.id]);

  const draftTotals = useMemo(() => computeDraftQuotationTotals(quoteForm.items), [quoteForm.items]);

  // Create draft comparison from Purchase Request
  const handleCreateComparison = async (e) => {
    e.preventDefault();
    if (!selectedPrId) {
      notify.error("Please select an existing Purchase Request first.");
      return;
    }
    try {
      setCreatingComparison(true);
      const created = await createQuotationComparison({
        productRequestId: selectedPrId,
        currency: selectedPR?.currency || "INR",
      });
      notify.success(`Comparison ${created.comparisonNumber} created.`);
      navigate(`/compare-quotations/${created.id}?tab=quotations`, { replace: true });
    } catch (err) {
      notify.error(getErrorMessage(err, "Failed to create quotation comparison."));
    } finally {
      setCreatingComparison(false);
    }
  };

  // Validate PDF selection client-side immediately
  const handlePdfSelect = (file) => {
    if (!file) {
      setQuoteForm((p) => ({ ...p, quotationPdf: null }));
      return;
    }
    const isPdf = file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
    if (!isPdf) {
      notify.error("Invalid file type. Only PDF files (.pdf) are allowed for quotations.");
      return;
    }
    if (file.size > QUOTATION_MAX_FILE_SIZE_BYTES) {
      notify.error(`Quotation PDF exceeds maximum limit (${Math.round(QUOTATION_MAX_FILE_SIZE_BYTES / (1024 * 1024))} MB).`);
      return;
    }
    setQuoteForm((p) => ({ ...p, quotationPdf: file }));
  };

  const handleSaveQuotation = async (e) => {
    e.preventDefault();
    if (!comparison) return;
    if (!quoteForm.vendorId) return notify.error("Select a vendor first.");
    if (!quoteForm.quotationNumber.trim()) return notify.error("Quotation number is required.");
    if (!quoteForm.quotationDate || !quoteForm.validUntil) {
      return notify.error("Quotation Date and Valid Until date are required.");
    }
    if (quoteForm.validUntil < quoteForm.quotationDate) {
      return notify.error("Valid Until date cannot be earlier than Quotation Date.");
    }
    if (!editingQuotationId && !quoteForm.quotationPdf) {
      return notify.error("Quotation PDF upload is required for new vendor quotations.");
    }
    if (!quoteForm.items.length) {
      return notify.error("At least one line item is required.");
    }

    try {
      setSavingQuote(true);
      const updated = await saveVendorQuotation(
        comparison.id,
        {
          ...quoteForm,
          items: quoteForm.items.map((it, idx) => ({
            ...it,
            lineNumber: idx + 1,
            quantity: Number(it.quantity || 1),
            unitPrice: Number(it.unitPrice || 0),
            discount: Number(it.discount || 0),
            gstRate: Number(it.gstRate || 0),
            deliveryCharges: Number(it.deliveryCharges || 0),
            otherCharges: Number(it.otherCharges || 0),
          })),
        },
        editingQuotationId,
      );
      hydrateFromComparison(updated);
      notify.success("Vendor quotation saved cleanly.");
      setSelectedVendorId("");
      setSelectedVendorProfile(null);
      resetQuoteFormForVendor(null, updated.productRequest);
    } catch (err) {
      notify.error(getErrorMessage(err, "Failed to save vendor quotation."));
    } finally {
      setSavingQuote(false);
    }
  };

  const handleRemoveQuotation = async (q) => {
    try {
      const updated = await deleteVendorQuotation(comparison.id, q.id);
      hydrateFromComparison(updated);
      notify.success(`Removed quotation ${q.quotationNumber}.`);
      if (editingQuotationId === q.id) {
        setSelectedVendorId("");
        resetQuoteFormForVendor(null, updated.productRequest);
      }
    } catch (err) {
      notify.error(getErrorMessage(err, "Failed to remove vendor quotation."));
    }
  };

  const handleSaveRecommendation = async (e) => {
    e.preventDefault();
    if (!recForm.recommendedVendorId || !recForm.recommendedQuotationId) {
      notify.error("Please select a Recommended Vendor from the compared quotations.");
      return;
    }
    if (!recForm.selectionReason.trim() || recForm.selectionReason.trim().length < 3) {
      notify.error("Please enter a selection reason (at least 3 characters).");
      return;
    }
    try {
      setSavingRec(true);
      const updated = await saveVendorRecommendation(comparison.id, recForm);
      hydrateFromComparison(updated);
      notify.success("Vendor recommendation saved.");
    } catch (err) {
      notify.error(getErrorMessage(err, "Failed to save vendor recommendation."));
    } finally {
      setSavingRec(false);
    }
  };

  const handleModalConfirm = async () => {
    if (!modalAction || !comparison) return;
    const { type } = modalAction;

    if ((type === "reject" || type === "return") && modalText.trim().length < 3) {
      notify.error(`Please enter a ${type === "reject" ? "rejection" : "return"} reason (minimum 3 characters).`);
      return;
    }

    try {
      setActionBusy(true);
      let updated = null;
      if (type === "submit") {
        updated = await submitQuotationComparison(comparison.id, modalText.trim());
        notify.success("Comparison submitted for approval.");
      } else if (type === "approve") {
        updated = await approveQuotationComparison(comparison.id, modalText.trim());
        notify.success("Quotation comparison approved.");
      } else if (type === "reject") {
        updated = await rejectQuotationComparison(comparison.id, modalText.trim());
        notify.success("Quotation comparison rejected.");
      } else if (type === "return") {
        updated = await returnQuotationComparison(comparison.id, modalText.trim());
        notify.success("Quotation comparison returned for correction.");
      } else if (type === "cancel") {
        updated = await cancelQuotationComparison(comparison.id, modalText.trim());
        notify.success("Quotation comparison cancelled.");
      } else if (type === "generatePo") {
        const res = await generatePoFromComparison(comparison.id, { notes: modalText.trim() || undefined });
        notify.success(`Purchase Order ${res.purchaseOrder?.po_number || ""} created!`);
        setModalAction(null);
        setModalText("");
        if (res.purchaseOrder?.id) {
          navigate(`/purchase-orders/${res.purchaseOrder.id}`);
          return;
        }
        updated = res.comparison;
      }

      if (updated) hydrateFromComparison(updated);
      setModalAction(null);
      setModalText("");
    } catch (err) {
      notify.error(getErrorMessage(err, "Action failed."));
    } finally {
      setActionBusy(false);
    }
  };

  const handleStartReview = async () => {
    try {
      const updated = await startQuotationReview(comparison.id);
      hydrateFromComparison(updated);
      notify.success("Comparison marked Under Review.");
    } catch (err) {
      notify.error(getErrorMessage(err, "Unable to mark Under Review."));
    }
  };

  const handleOpenPreview = async (title, previewPath, downloadPath, fileName) => {
    try {
      setPdfLoading(true);
      const blob = await fetchProtectedDocumentBlob(previewPath);
      const blobUrl = window.URL.createObjectURL(blob);
      setPdfModal({ title, blobUrl, downloadPath, fileName });
    } catch (err) {
      notify.error(getErrorMessage(err, "Unable to load PDF preview."));
    } finally {
      setPdfLoading(false);
    }
  };

  const closePdfModal = () => {
    if (pdfModal?.blobUrl) {
      window.URL.revokeObjectURL(pdfModal.blobUrl);
    }
    setPdfModal(null);
  };

  // Normalized union of item names across all quotations for side-by-side matrix
  const matrixItemNames = useMemo(() => {
    const names = [];
    const seen = new Set();
    (comparison?.quotations || []).forEach((q) => {
      (q.items || []).forEach((it) => {
        const key = String(it.itemName || "").trim().toLowerCase();
        if (key && !seen.has(key)) {
          seen.add(key);
          names.push({ key, label: it.itemName });
        }
      });
    });
    return names;
  }, [comparison]);

  if (loading) {
    return (
      <div className="flex h-80 items-center justify-center">
        <LoadingSpinner size="lg" text="Loading quotation comparison workspace..." />
      </div>
    );
  }

  return (
    <div className="space-y-6 pb-12">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between border-b border-slate-200 dark:border-slate-800 pb-5">
        <div className="flex items-start gap-3">
          <Link
            to="/compare-quotations"
            className="mt-0.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-2.5 text-slate-600 dark:text-slate-300 shadow-sm hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <ArrowLeft size={18} />
          </Link>
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-2xl font-extrabold tracking-tight text-slate-900 dark:text-slate-100 font-heading flex items-center gap-2">
                <GitCompareArrows className="text-[#0090B8]" size={24} />
                {isCreateMode ? "Create New Quotation Comparison" : comparison?.comparisonNumber}
              </h1>
              {comparison?.status && <StatusBadge status={comparison.status} />}
            </div>
            <p className="mt-1 text-xs sm:text-sm text-slate-500 dark:text-slate-400">
              {isCreateMode
                ? "Select an existing Purchase Request to automatically load item specifications and begin comparing vendor quotations."
                : `Purchase Request ${comparison?.productRequest?.requestNumber || "-"} • Dept: ${comparison?.department || "-"} • Requested by ${comparison?.requesterName || "-"}`}
            </p>
          </div>
        </div>

        {!isCreateMode && comparison && (
          <div className="flex flex-wrap items-center gap-2">
            {["quotations", "compare", "recommend"].map((tabKey) => {
              const labels = {
                quotations: `1. Quotations (${comparison.vendorCount})`,
                compare: "2. Side-by-Side Compare",
                recommend: "3. Recommend & Approval",
              };
              const isCurrent = activeTab === tabKey;
              return (
                <button
                  key={tabKey}
                  type="button"
                  onClick={() => setSearchParams({ tab: tabKey })}
                  className={`h-9 rounded-xl px-3.5 text-xs font-bold transition cursor-pointer ${
                    isCurrent
                      ? "bg-[#0090B8] text-white shadow-sm"
                      : "border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50"
                  }`}
                >
                  {labels[tabKey]}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Status Alert Banners */}
      {comparison?.rejectionReason && (
        <div className="rounded-2xl border border-red-200 bg-red-50 dark:border-red-900/40 dark:bg-red-950/30 p-4 text-sm text-red-800 dark:text-red-300">
          <p className="font-bold flex items-center gap-1.5">
            <XCircle size={16} /> Comparison Rejected
          </p>
          <p className="mt-1">{comparison.rejectionReason}</p>
        </div>
      )}

      {comparison?.returnReason && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 dark:border-amber-900/40 dark:bg-amber-950/30 p-4 text-sm text-amber-800 dark:text-amber-300">
          <p className="font-bold flex items-center gap-1.5">
            <RotateCcw size={16} /> Returned for Correction
          </p>
          <p className="mt-1">{comparison.returnReason}</p>
        </div>
      )}

      {/* Purchase Request Details (Section A) */}
      <section className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-sm space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-3">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
              Purchase Request Details
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Details are automatically populated from the selected VMS Purchase Request.
            </p>
          </div>
        </div>

        {isCreateMode ? (
          <form onSubmit={handleCreateComparison} className="space-y-4">
            <div className="max-w-xl">
              <label className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Select Existing Purchase Request *
              </label>
              <FilterSelect
                value={selectedPrId}
                onChange={setSelectedPrId}
                placeholder="Choose a Purchase Request..."
                options={productRequests
                  .filter((p) => p.status !== "REJECTED")
                  .map((p) => ({
                    value: p.id,
                    label: `${p.requestNumber} — ${p.productName} (${p.department})`,
                  }))}
                ariaLabel="Select Purchase Request"
              />
            </div>

            {selectedPR && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4 pt-2">
                {[
                  ["Purchase Request ID", selectedPR.requestNumber],
                  ["Department", selectedPR.department],
                  ["Requested By", selectedPR.requesterName],
                  ["Request Date", fmtDate(selectedPR.requestDate)],
                  ["Required Delivery Date", fmtDate(selectedPR.requiredDate)],
                  ["Item / Product Name", selectedPR.productName],
                  ["Item Quantity", `${selectedPR.quantity} ${selectedPR.unit || ""}`],
                  ["Estimated Total", money(selectedPR.totalEstimatedAmount, selectedPR.currency)],
                  ["Item Description", selectedPR.productDescription || "N/A"],
                  ["Specifications / Justification", selectedPR.businessJustification || "N/A"],
                ].map(([label, val]) => (
                  <div
                    key={label}
                    className={`rounded-xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-3 ${
                      label.includes("Description") || label.includes("Specifications")
                        ? "sm:col-span-2"
                        : ""
                    }`}
                  >
                    <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                      {label}
                    </p>
                    <p className="mt-1 text-sm font-semibold text-slate-900 dark:text-slate-100 break-words">
                      {val}
                    </p>
                  </div>
                ))}
              </div>
            )}

            <div className="flex justify-end gap-3 pt-2">
              <Button variant="outline" onClick={() => navigate("/compare-quotations")}>
                Cancel
              </Button>
              <Button
                type="submit"
                variant="primary"
                isLoading={creatingComparison}
                isDisabled={!selectedPrId}
              >
                Create Comparison Draft & Add Vendors
              </Button>
            </div>
          </form>
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {[
              ["Purchase Request ID", selectedPR?.requestNumber],
              ["Department", selectedPR?.department],
              ["Requested By", selectedPR?.requesterName],
              ["Request Date", fmtDate(selectedPR?.requestDate)],
              ["Required Delivery Date", fmtDate(selectedPR?.requiredDate)],
              ["Item / Product", selectedPR?.productName],
              ["Item Quantity", `${selectedPR?.quantity || 0} ${selectedPR?.unit || ""}`],
              ["PR Status", selectedPR?.status],
              ["Item Description", selectedPR?.productDescription || "N/A"],
              ["Specifications / Justification", selectedPR?.businessJustification || "N/A"],
            ].map(([label, val]) => (
              <div
                key={label}
                className={`rounded-xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-3 ${
                  label.includes("Description") || label.includes("Specifications")
                    ? "sm:col-span-2"
                    : ""
                }`}
              >
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  {label}
                </p>
                <p className="mt-1 text-sm font-semibold text-slate-900 dark:text-slate-100 break-words">
                  {val || "N/A"}
                </p>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Active Comparison Workspace Sections */}
      {!isCreateMode && comparison && (
        <>
          {/* TAB 1: VENDOR SELECTION, PDF UPLOAD & QUOTATION ENTRY */}
          {activeTab === "quotations" && (
            <div className="space-y-6">
              {/* Existing Vendor Quotations Cards */}
              <section className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-sm space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                      Added Vendor Quotations ({comparison.vendorCount})
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Select multiple approved vendors and enter each quotation with its uploaded PDF. At least 2 quotations are required before approval submission.
                    </p>
                  </div>
                  {comparison.vendorCount >= 2 && (
                    <Button
                      variant="secondary"
                      onClick={() => setSearchParams({ tab: "compare" })}
                    >
                      Proceed to Side-by-Side Compare
                    </Button>
                  )}
                </div>

                {(comparison.quotations || []).length > 0 ? (
                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
                    {comparison.quotations.map((q) => (
                      <div
                        key={q.id}
                        className={`rounded-2xl border p-4 space-y-3 transition ${
                          q.id === comparison.recommendedQuotationId
                            ? "border-emerald-400 bg-emerald-50/40 dark:border-emerald-700 dark:bg-emerald-950/20"
                            : "border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="font-bold text-slate-900 dark:text-slate-100 truncate">
                              {q.vendor?.name}
                            </p>
                            <p className="text-xs font-mono text-slate-500">
                              {q.vendor?.vendorCode} • Quote #{q.quotationNumber}
                            </p>
                          </div>
                          {q.isExpired ? (
                            <span className="rounded-full bg-red-100 px-2 py-0.5 text-[10px] font-bold text-red-700">
                              Expired
                            </span>
                          ) : q.hasPdf ? (
                            <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-700">
                              PDF Attached
                            </span>
                          ) : (
                            <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-700">
                              Missing PDF
                            </span>
                          )}
                        </div>

                        <div className="text-xs text-slate-600 dark:text-slate-300 space-y-1">
                          <p>
                            <span className="font-semibold">GSTIN:</span> {q.vendor?.gstNumber || "N/A"}
                          </p>
                          <p>
                            <span className="font-semibold">Contact:</span> {q.vendor?.contactPerson || "-"} ({q.vendor?.phone || q.vendor?.email || "-"})
                          </p>
                          <p>
                            <span className="font-semibold">Delivery:</span> {q.deliveryTimeline} •{" "}
                            <span className="font-semibold">Valid Until:</span> {fmtDate(q.validUntil)}
                          </p>
                          <p className="text-sm font-extrabold text-[#0090B8] pt-1 tabular-nums">
                            Grand Total: {money(q.grandTotal, q.currency)}
                          </p>
                        </div>

                        {q.completeness?.hasWarnings && (
                          <div className="rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 px-2.5 py-1.5 text-[11px] font-medium text-amber-800 dark:text-amber-300 flex items-center gap-1.5">
                            <AlertTriangle size={13} className="shrink-0" />
                            <span>
                              {[
                                q.completeness.missingCount > 0 && `${q.completeness.missingCount} missing`,
                                q.completeness.incompleteCount > 0 && `${q.completeness.incompleteCount} incomplete`,
                                q.completeness.specDiffCount > 0 && `${q.completeness.specDiffCount} spec diff`,
                                !q.hasPdf && "Missing PDF",
                                q.isExpired && "Expired",
                              ]
                                .filter(Boolean)
                                .join(" • ")}
                            </span>
                          </div>
                        )}

                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          {q.hasPdf && (
                            <>
                              <button
                                type="button"
                                onClick={() =>
                                  handleOpenPreview(
                                    `${q.vendor?.name} — ${q.quotationNumber}`,
                                    q.documentPreviewUrl,
                                    q.documentDownloadUrl,
                                    q.pdfOriginalName || `${q.quotationNumber}.pdf`,
                                  )
                                }
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 cursor-pointer"
                              >
                                <FileText size={12} /> Preview PDF
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  downloadProtectedDocument(
                                    q.documentDownloadUrl,
                                    q.pdfOriginalName || `${q.quotationNumber}.pdf`,
                                  ).catch((err) => notify.error(getErrorMessage(err, "Download failed")))
                                }
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 cursor-pointer"
                              >
                                <Download size={12} /> Download
                              </button>
                            </>
                          )}
                          {isEditable && (
                            <>
                              <button
                                type="button"
                                onClick={() => loadQuotationIntoForm(q)}
                                className="inline-flex items-center gap-1 rounded-lg bg-blue-50 dark:bg-blue-950/40 px-2.5 py-1 text-xs font-semibold text-blue-700 dark:text-blue-300 hover:bg-blue-100 cursor-pointer"
                              >
                                Edit
                              </button>
                              <button
                                type="button"
                                onClick={() => handleRemoveQuotation(q)}
                                className="inline-flex items-center gap-1 rounded-lg bg-red-50 dark:bg-red-950/40 px-2.5 py-1 text-xs font-semibold text-red-700 dark:text-red-300 hover:bg-red-100 cursor-pointer"
                              >
                                <Trash2 size={12} /> Remove
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    No vendor quotations added yet. Select an approved vendor below to add the first quotation.
                  </p>
                )}
              </section>

              {/* Vendor Selection + Manual Quotation Form */}
              {isEditable && (
                <section className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-sm space-y-5">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
                    <div>
                      <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                        {editingQuotationId ? "Edit Vendor Quotation" : "Add Vendor Quotation & Upload PDF"}
                      </h2>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Select an existing approved vendor, upload the vendor quotation PDF (max 10 MB), and enter quoted item breakdown.
                      </p>
                    </div>
                    {editingQuotationId && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          setSelectedVendorId("");
                          setSelectedVendorProfile(null);
                          resetQuoteFormForVendor(null, comparison.productRequest);
                        }}
                      >
                        + Add Another Vendor
                      </Button>
                    )}
                  </div>

                  {/* Vendor Picker */}
                  <div className="grid grid-cols-1 gap-4 md:grid-cols-3 items-end">
                    <div>
                      <label className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                        Filter Approved Vendors
                      </label>
                      <input
                        type="text"
                        value={vendorSearch}
                        onChange={(e) => setVendorSearch(e.target.value)}
                        placeholder="Filter by vendor name, code, GST..."
                        className={inputCls}
                      />
                    </div>
                    <div className="md:col-span-2">
                      <label className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                        Select Vendor *
                      </label>
                      <FilterSelect
                        value={selectedVendorId}
                        onChange={setSelectedVendorId}
                        placeholder="Select existing approved vendor..."
                        options={vendorOptions.map((v) => ({
                          value: v.id,
                          label: `${v.name} (${v.vendor_code || "VND"}) — ${v.gst_number || v.tax_id || ""}`,
                        }))}
                        ariaLabel="Select Vendor"
                      />
                    </div>
                  </div>

                  {/* Selected Vendor Master Snapshot */}
                  {selectedVendorProfile && (
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4 rounded-xl border border-sky-200/80 dark:border-sky-800/60 bg-sky-50/50 dark:bg-sky-950/20 p-3.5 text-xs">
                      <div>
                        <span className="font-bold text-slate-500 block">Vendor Name / ID</span>
                        <span className="font-bold text-slate-900 dark:text-slate-100">
                          {selectedVendorProfile.name} ({selectedVendorProfile.vendorCode})
                        </span>
                      </div>
                      <div>
                        <span className="font-bold text-slate-500 block">Contact Person</span>
                        <span className="font-semibold text-slate-800 dark:text-slate-200">
                          {selectedVendorProfile.contactPerson || "N/A"}
                        </span>
                      </div>
                      <div>
                        <span className="font-bold text-slate-500 block">Email / Phone</span>
                        <span className="font-semibold text-slate-800 dark:text-slate-200">
                          {selectedVendorProfile.email || "-"} • {selectedVendorProfile.phone || "-"}
                        </span>
                      </div>
                      <div>
                        <span className="font-bold text-slate-500 block">GSTIN & Address</span>
                        <span className="font-semibold text-slate-800 dark:text-slate-200">
                          {selectedVendorProfile.gstNumber || "N/A"} — {selectedVendorProfile.address || "N/A"}
                        </span>
                      </div>
                    </div>
                  )}

                  {quoteForm.vendorId && (
                    <form onSubmit={handleSaveQuotation} className="space-y-5">
                      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                        <div>
                          <label className="mb-1 block text-xs font-bold text-slate-700 dark:text-slate-300">
                            Quotation Number *
                          </label>
                          <input
                            type="text"
                            value={quoteForm.quotationNumber}
                            onChange={(e) =>
                              setQuoteForm((p) => ({ ...p, quotationNumber: e.target.value }))
                            }
                            placeholder="QTN-2026-001"
                            className={inputCls}
                            required
                          />
                        </div>

                        <div>
                          <label className="mb-1 block text-xs font-bold text-slate-700 dark:text-slate-300">
                            Quotation Date *
                          </label>
                          <DateInput
                            value={quoteForm.quotationDate}
                            onChange={(val) =>
                              setQuoteForm((p) => ({ ...p, quotationDate: val }))
                            }
                            ariaLabel="Quotation Date"
                          />
                        </div>

                        <div>
                          <label className="mb-1 block text-xs font-bold text-slate-700 dark:text-slate-300">
                            Valid Until *
                          </label>
                          <DateInput
                            value={quoteForm.validUntil}
                            onChange={(val) =>
                              setQuoteForm((p) => ({ ...p, validUntil: val }))
                            }
                            ariaLabel="Quotation Valid Until"
                          />
                        </div>

                        <div>
                          <label className="mb-1 block text-xs font-bold text-slate-700 dark:text-slate-300">
                            Payment Terms *
                          </label>
                          <input
                            type="text"
                            value={quoteForm.paymentTerms}
                            onChange={(e) =>
                              setQuoteForm((p) => ({ ...p, paymentTerms: e.target.value }))
                            }
                            placeholder="Net 30 / 50% Advance"
                            className={inputCls}
                            required
                          />
                        </div>

                        <div>
                          <label className="mb-1 block text-xs font-bold text-slate-700 dark:text-slate-300">
                            Delivery Timeline *
                          </label>
                          <input
                            type="text"
                            value={quoteForm.deliveryTimeline}
                            onChange={(e) =>
                              setQuoteForm((p) => ({ ...p, deliveryTimeline: e.target.value }))
                            }
                            placeholder="7 Days / 2 Weeks"
                            className={inputCls}
                            required
                          />
                        </div>

                        <div>
                          <label className="mb-1 block text-xs font-bold text-slate-700 dark:text-slate-300">
                            Delivery Days (Numeric)
                          </label>
                          <input
                            type="number"
                            min="0"
                            value={quoteForm.deliveryDays}
                            onChange={(e) =>
                              setQuoteForm((p) => ({ ...p, deliveryDays: e.target.value }))
                            }
                            placeholder="e.g. 7"
                            className={inputCls}
                          />
                        </div>

                        <div>
                          <label className="mb-1 block text-xs font-bold text-slate-700 dark:text-slate-300">
                            Warranty
                          </label>
                          <input
                            type="text"
                            value={quoteForm.warranty}
                            onChange={(e) =>
                              setQuoteForm((p) => ({ ...p, warranty: e.target.value }))
                            }
                            placeholder="24 Months Onsite"
                            className={inputCls}
                          />
                        </div>

                        <div>
                          <label className="mb-1 block text-xs font-bold text-slate-700 dark:text-slate-300">
                            Warranty Months (Numeric)
                          </label>
                          <input
                            type="number"
                            min="0"
                            value={quoteForm.warrantyMonths}
                            onChange={(e) =>
                              setQuoteForm((p) => ({ ...p, warrantyMonths: e.target.value }))
                            }
                            placeholder="e.g. 24"
                            className={inputCls}
                          />
                        </div>

                        <div className="sm:col-span-2">
                          <label className="mb-1 block text-xs font-bold text-slate-700 dark:text-slate-300">
                            Quotation PDF Document {editingQuotationId ? "(Optional replace)" : "*"}
                          </label>
                          <label className="flex h-10 cursor-pointer items-center justify-between gap-2 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:border-[#0090B8]">
                            <span className="truncate flex items-center gap-2">
                              <Upload size={14} className="text-[#0090B8]" />
                              {quoteForm.quotationPdf
                                ? quoteForm.quotationPdf.name
                                : "Upload Vendor Quotation PDF (max 10 MB)"}
                            </span>
                            <input
                              type="file"
                              accept=".pdf,application/pdf"
                              onChange={(e) => handlePdfSelect(e.target.files?.[0] || null)}
                              className="hidden"
                            />
                          </label>
                        </div>

                        <div className="sm:col-span-2">
                          <label className="mb-1 block text-xs font-bold text-slate-700 dark:text-slate-300">
                            Quotation Remarks
                          </label>
                          <input
                            type="text"
                            value={quoteForm.remarks}
                            onChange={(e) =>
                              setQuoteForm((p) => ({ ...p, remarks: e.target.value }))
                            }
                            placeholder="Commercial notes, exclusions, freight terms..."
                            className={inputCls}
                          />
                        </div>
                      </div>

                      {/* Manual Quoted Items Table */}
                      <div className="space-y-3">
                        <div className="flex items-center justify-between">
                          <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                            Quoted Line Items (Manual Entry from PDF)
                          </h3>
                          <Button
                            variant="outline"
                            size="sm"
                            leftIcon={Plus}
                            onClick={() =>
                              setQuoteForm((p) => ({
                                ...p,
                                items: [
                                  ...p.items,
                                  createDefaultLineItem(comparison.productRequest, p.items.length),
                                ],
                              }))
                            }
                          >
                            Add Item Row
                          </Button>
                        </div>

                        <div className="space-y-3">
                          {quoteForm.items.map((item, idx) => {
                            const { taxableAmount, gstAmount, finalAmount } = computeLineTotals(item);
                            return (
                              <div
                                key={idx}
                                className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3.5 space-y-3"
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <span className="text-xs font-extrabold uppercase tracking-wider text-slate-500">
                                    Item #{idx + 1}
                                  </span>
                                  <div className="flex flex-wrap items-center gap-4 text-xs">
                                    <label className="inline-flex items-center gap-1.5 font-semibold text-amber-700 dark:text-amber-400 cursor-pointer">
                                      <input
                                        type="checkbox"
                                        checked={item.isMissing}
                                        onChange={(e) =>
                                          setQuoteForm((p) => ({
                                            ...p,
                                            items: p.items.map((row, i) =>
                                              i === idx ? { ...row, isMissing: e.target.checked } : row,
                                            ),
                                          }))
                                        }
                                      />
                                      Not Quoted / Missing
                                    </label>
                                    <label className="inline-flex items-center gap-1.5 font-semibold text-slate-700 dark:text-slate-300 cursor-pointer">
                                      <input
                                        type="checkbox"
                                        checked={item.isIncomplete}
                                        onChange={(e) =>
                                          setQuoteForm((p) => ({
                                            ...p,
                                            items: p.items.map((row, i) =>
                                              i === idx ? { ...row, isIncomplete: e.target.checked } : row,
                                            ),
                                          }))
                                        }
                                      />
                                      Incomplete Spec
                                    </label>
                                    {quoteForm.items.length > 1 && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setQuoteForm((p) => ({
                                            ...p,
                                            items: p.items.filter((_, i) => i !== idx),
                                          }))
                                        }
                                        className="text-red-600 hover:underline font-semibold cursor-pointer"
                                      >
                                        Remove Row
                                      </button>
                                    )}
                                  </div>
                                </div>

                                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6">
                                  <div className="lg:col-span-2">
                                    <label className="mb-1 block text-[11px] font-bold text-slate-500">
                                      Item Name *
                                    </label>
                                    <input
                                      type="text"
                                      value={item.itemName}
                                      onChange={(e) =>
                                        setQuoteForm((p) => ({
                                          ...p,
                                          items: p.items.map((r, i) =>
                                            i === idx ? { ...r, itemName: e.target.value } : r,
                                          ),
                                        }))
                                      }
                                      className={inputCls}
                                      required
                                    />
                                  </div>

                                  <div className="lg:col-span-2">
                                    <label className="mb-1 block text-[11px] font-bold text-slate-500">
                                      Description / Spec
                                    </label>
                                    <input
                                      type="text"
                                      value={item.description}
                                      onChange={(e) =>
                                        setQuoteForm((p) => ({
                                          ...p,
                                          items: p.items.map((r, i) =>
                                            i === idx ? { ...r, description: e.target.value } : r,
                                          ),
                                        }))
                                      }
                                      className={inputCls}
                                    />
                                  </div>

                                  <div>
                                    <label className="mb-1 block text-[11px] font-bold text-slate-500">
                                      Unit
                                    </label>
                                    <input
                                      type="text"
                                      value={item.unit}
                                      onChange={(e) =>
                                        setQuoteForm((p) => ({
                                          ...p,
                                          items: p.items.map((r, i) =>
                                            i === idx ? { ...r, unit: e.target.value } : r,
                                          ),
                                        }))
                                      }
                                      className={inputCls}
                                    />
                                  </div>

                                  <div>
                                    <label className="mb-1 block text-[11px] font-bold text-slate-500">
                                      Quantity *
                                    </label>
                                    <input
                                      type="number"
                                      min="0.001"
                                      step="any"
                                      value={item.quantity}
                                      onChange={(e) =>
                                        setQuoteForm((p) => ({
                                          ...p,
                                          items: p.items.map((r, i) =>
                                            i === idx ? { ...r, quantity: e.target.value } : r,
                                          ),
                                        }))
                                      }
                                      className={inputCls}
                                      required
                                    />
                                  </div>

                                  <div>
                                    <label className="mb-1 block text-[11px] font-bold text-slate-500">
                                      Unit Price *
                                    </label>
                                    <input
                                      type="number"
                                      min="0"
                                      step="any"
                                      disabled={item.isMissing}
                                      value={item.unitPrice}
                                      onChange={(e) =>
                                        setQuoteForm((p) => ({
                                          ...p,
                                          items: p.items.map((r, i) =>
                                            i === idx ? { ...r, unitPrice: e.target.value } : r,
                                          ),
                                        }))
                                      }
                                      className={inputCls}
                                      required={!item.isMissing}
                                    />
                                  </div>

                                  <div>
                                    <label className="mb-1 block text-[11px] font-bold text-slate-500">
                                      Discount
                                    </label>
                                    <input
                                      type="number"
                                      min="0"
                                      step="any"
                                      disabled={item.isMissing}
                                      value={item.discount}
                                      onChange={(e) =>
                                        setQuoteForm((p) => ({
                                          ...p,
                                          items: p.items.map((r, i) =>
                                            i === idx ? { ...r, discount: e.target.value } : r,
                                          ),
                                        }))
                                      }
                                      className={inputCls}
                                    />
                                  </div>

                                  <div>
                                    <label className="mb-1 block text-[11px] font-bold text-slate-500">
                                      GST Rate (%)
                                    </label>
                                    <input
                                      type="number"
                                      min="0"
                                      max="100"
                                      step="any"
                                      disabled={item.isMissing}
                                      value={item.gstRate}
                                      onChange={(e) =>
                                        setQuoteForm((p) => ({
                                          ...p,
                                          items: p.items.map((r, i) =>
                                            i === idx ? { ...r, gstRate: e.target.value } : r,
                                          ),
                                        }))
                                      }
                                      className={inputCls}
                                    />
                                  </div>

                                  <div>
                                    <label className="mb-1 block text-[11px] font-bold text-slate-500">
                                      Delivery Charges
                                    </label>
                                    <input
                                      type="number"
                                      min="0"
                                      step="any"
                                      disabled={item.isMissing}
                                      value={item.deliveryCharges}
                                      onChange={(e) =>
                                        setQuoteForm((p) => ({
                                          ...p,
                                          items: p.items.map((r, i) =>
                                            i === idx ? { ...r, deliveryCharges: e.target.value } : r,
                                          ),
                                        }))
                                      }
                                      className={inputCls}
                                    />
                                  </div>

                                  <div>
                                    <label className="mb-1 block text-[11px] font-bold text-slate-500">
                                      Other Charges
                                    </label>
                                    <input
                                      type="number"
                                      min="0"
                                      step="any"
                                      disabled={item.isMissing}
                                      value={item.otherCharges}
                                      onChange={(e) =>
                                        setQuoteForm((p) => ({
                                          ...p,
                                          items: p.items.map((r, i) =>
                                            i === idx ? { ...r, otherCharges: e.target.value } : r,
                                          ),
                                        }))
                                      }
                                      className={inputCls}
                                    />
                                  </div>

                                  <div>
                                    <label className="mb-1 block text-[11px] font-bold text-slate-500">
                                      Final Amount
                                    </label>
                                    <div className="h-10 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900 px-3 flex items-center text-sm font-bold text-[#0090B8] tabular-nums">
                                      {money(finalAmount, quoteForm.currency)}
                                    </div>
                                  </div>

                                  <div className="sm:col-span-2 lg:col-span-4">
                                    <label className="mb-1 block text-[11px] font-bold text-slate-500">
                                      Specification Difference Note (If Vendor Differs from PR)
                                    </label>
                                    <input
                                      type="text"
                                      value={item.specDifference}
                                      onChange={(e) =>
                                        setQuoteForm((p) => ({
                                          ...p,
                                          items: p.items.map((r, i) =>
                                            i === idx ? { ...r, specDifference: e.target.value } : r,
                                          ),
                                        }))
                                      }
                                      placeholder="Leave empty if exact match, or note alternate model/grade..."
                                      className={inputCls}
                                    />
                                  </div>

                                  <div className="lg:col-span-2 flex items-end justify-end text-xs text-slate-500 dark:text-slate-400 pb-2 tabular-nums">
                                    Taxable: {money(taxableAmount, quoteForm.currency)} • GST:{" "}
                                    {money(gstAmount, quoteForm.currency)}
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                        </div>

                        {/* Totals Summary Strip */}
                        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-3.5 text-xs">
                          {[
                            ["Subtotal", draftTotals.subtotal],
                            ["Discount", draftTotals.discountTotal],
                            ["Taxable", draftTotals.taxableTotal],
                            ["GST Total", draftTotals.gstTotal],
                            ["Delivery", draftTotals.deliveryTotal],
                            ["Other Charges", draftTotals.otherTotal],
                            ["Grand Total", draftTotals.grandTotal],
                          ].map(([lbl, amt]) => (
                            <div key={lbl}>
                              <span className="block text-[10px] font-bold uppercase text-slate-400">
                                {lbl}
                              </span>
                              <span
                                className={`font-extrabold tabular-nums ${
                                  lbl === "Grand Total"
                                    ? "text-sm text-[#0090B8]"
                                    : "text-slate-800 dark:text-slate-100"
                                }`}
                              >
                                {money(amt, quoteForm.currency)}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>

                      <div className="flex justify-end gap-3 border-t border-slate-100 dark:border-slate-800 pt-4">
                        <Button
                          type="submit"
                          variant="primary"
                          leftIcon={Save}
                          isLoading={savingQuote}
                        >
                          {editingQuotationId ? "Update Vendor Quotation" : "Save Vendor Quotation"}
                        </Button>
                      </div>
                    </form>
                  )}
                </section>
              )}
            </div>
          )}

          {/* TAB 2: SIDE-BY-SIDE QUOTATION COMPARISON */}
          {activeTab === "compare" && (
            <section className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-sm space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-3">
                <div>
                  <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                    Side-by-Side Quotation Comparison
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Compare commercial terms, pricing, delivery timelines, warranty, and item specifications across vendors. Lowest quote is highlighted for reference only; selection must be made manually.
                  </p>
                </div>
                <Button variant="primary" onClick={() => setSearchParams({ tab: "recommend" })}>
                  Proceed to Vendor Recommendation
                </Button>
              </div>

              {/* Payment Terms Difference Alert */}
              {comparison.analytics?.paymentTermsDifferences?.hasDifferences && (
                <div className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 px-4 py-2.5 text-xs text-amber-800 dark:text-amber-300 flex items-center gap-2">
                  <AlertTriangle size={15} className="shrink-0" />
                  <span>
                    <span className="font-bold">Payment Terms Difference Detected:</span>{" "}
                    {comparison.analytics.paymentTermsDifferences.distinctTerms.join(" vs ")}
                  </span>
                </div>
              )}

              {(comparison.quotations || []).length > 0 ? (
                <div className="overflow-x-auto rounded-2xl border border-slate-200 dark:border-slate-800">
                  <table className="w-full text-left text-xs border-collapse min-w-[760px]">
                    <thead>
                      <tr className="bg-slate-50 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-800">
                        <th className="p-3.5 font-bold uppercase tracking-wider text-slate-500 w-52">
                          Comparison Attribute
                        </th>
                        {comparison.quotations.map((q) => {
                          const isLowest = q.id === comparison.analytics?.lowestOverallQuotationId;
                          const isFastest = q.id === comparison.analytics?.fastestDeliveryQuotationId;
                          const isBestWarranty = q.id === comparison.analytics?.bestWarrantyQuotationId;
                          const isRec = q.id === comparison.recommendedQuotationId;
                          return (
                            <th
                              key={q.id}
                              className={`p-3.5 align-top border-l border-slate-200 dark:border-slate-800 ${
                                isRec ? "bg-emerald-50/70 dark:bg-emerald-950/20" : ""
                              }`}
                            >
                              <div className="space-y-1.5">
                                <p className="text-sm font-extrabold text-slate-900 dark:text-slate-100">
                                  {q.vendor?.name}
                                </p>
                                <p className="font-mono text-[11px] text-slate-500">
                                  {q.quotationNumber}
                                </p>
                                <div className="flex flex-wrap gap-1 pt-0.5">
                                  {isLowest && (
                                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                                      <Award size={10} /> Lowest Overall
                                    </span>
                                  )}
                                  {isFastest && (
                                    <span className="inline-flex items-center gap-1 rounded-full bg-sky-100 px-2 py-0.5 text-[10px] font-bold text-sky-800">
                                      <Zap size={10} /> Fastest Delivery
                                    </span>
                                  )}
                                  {isBestWarranty && (
                                    <span className="inline-flex items-center gap-1 rounded-full bg-indigo-100 px-2 py-0.5 text-[10px] font-bold text-indigo-800">
                                      Best Warranty
                                    </span>
                                  )}
                                  {isRec && (
                                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-600 px-2 py-0.5 text-[10px] font-bold text-white">
                                      Recommended
                                    </span>
                                  )}
                                </div>
                              </div>
                            </th>
                          );
                        })}
                      </tr>
                    </thead>

                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {[
                        ["Quotation Date", (q) => fmtDate(q.quotationDate)],
                        [
                          "Quotation Validity",
                          (q) => (
                            <span className={q.isExpired ? "font-bold text-red-600" : ""}>
                              {fmtDate(q.validUntil)} {q.isExpired ? "(Expired)" : ""}
                            </span>
                          ),
                        ],
                        [
                          "Payment Terms",
                          (q) => (
                            <span
                              className={
                                comparison.analytics?.paymentTermsDifferences?.hasDifferences
                                  ? "font-semibold text-amber-700 dark:text-amber-300"
                                  : ""
                              }
                            >
                              {q.paymentTerms}
                            </span>
                          ),
                        ],
                        [
                          "Delivery Timeline",
                          (q) => (
                            <span className="inline-flex items-center gap-1">
                              <Truck size={12} className="text-slate-400" />
                              {q.deliveryTimeline}
                            </span>
                          ),
                        ],
                        ["Warranty", (q) => q.warranty || "N/A"],
                        ["Discount Total", (q) => money(q.discountTotal, q.currency)],
                        ["GST Total", (q) => money(q.gstTotal, q.currency)],
                        ["Delivery Charges", (q) => money(q.deliveryCharges, q.currency)],
                        ["Other Charges", (q) => money(q.otherCharges, q.currency)],
                        [
                          "Grand Total",
                          (q) => (
                            <span
                              className={`text-sm font-extrabold tabular-nums ${
                                q.id === comparison.analytics?.lowestOverallQuotationId
                                  ? "text-emerald-700 dark:text-emerald-400"
                                  : "text-slate-900 dark:text-slate-100"
                              }`}
                            >
                              {money(q.grandTotal, q.currency)}
                            </span>
                          ),
                        ],
                        [
                          "Quotation PDF",
                          (q) =>
                            q.hasPdf ? (
                              <button
                                type="button"
                                onClick={() =>
                                  handleOpenPreview(
                                    `${q.vendor?.name} — ${q.quotationNumber}`,
                                    q.documentPreviewUrl,
                                    q.documentDownloadUrl,
                                    q.pdfOriginalName || `${q.quotationNumber}.pdf`,
                                  )
                                }
                                className="inline-flex items-center gap-1 font-semibold text-[#0090B8] hover:underline cursor-pointer"
                              >
                                <FileText size={12} /> View PDF
                              </button>
                            ) : (
                              <span className="font-bold text-red-600">Missing</span>
                            ),
                        ],
                      ].map(([label, renderer]) => (
                        <tr key={label}>
                          <td className="p-3.5 font-bold text-slate-700 dark:text-slate-300 bg-slate-50/40 dark:bg-slate-950/30">
                            {label}
                          </td>
                          {comparison.quotations.map((q) => (
                            <td
                              key={`${label}-${q.id}`}
                              className="p-3.5 border-l border-slate-100 dark:border-slate-800 text-slate-800 dark:text-slate-200"
                            >
                              {renderer(q)}
                            </td>
                          ))}
                        </tr>
                      ))}

                      {/* Per-Item Side-by-Side Comparison Rows */}
                      {matrixItemNames.map((entry) => {
                        const lowestInfo = comparison.analytics?.lowestItemPrices?.[entry.key];
                        return (
                          <tr key={entry.key} className="bg-sky-50/20 dark:bg-sky-950/10">
                            <td className="p-3.5 font-bold text-slate-800 dark:text-slate-100">
                              Item: {entry.label}
                            </td>
                            {comparison.quotations.map((q) => {
                              const matchedItem = (q.items || []).find(
                                (it) => String(it.itemName || "").trim().toLowerCase() === entry.key,
                              );
                              if (!matchedItem || matchedItem.isMissing) {
                                return (
                                  <td
                                    key={`${entry.key}-${q.id}`}
                                    className="p-3.5 border-l border-slate-100 dark:border-slate-800 bg-red-50/60 dark:bg-red-950/20 text-red-700 dark:text-red-300 font-semibold"
                                  >
                                    Missing / Not Quoted
                                  </td>
                                );
                              }
                              const isLowestUnit = lowestInfo && lowestInfo.quotationId === q.id;
                              return (
                                <td
                                  key={`${entry.key}-${q.id}`}
                                  className={`p-3.5 border-l border-slate-100 dark:border-slate-800 space-y-1 ${
                                    isLowestUnit ? "bg-emerald-50/60 dark:bg-emerald-950/20" : ""
                                  }`}
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="font-bold tabular-nums">
                                      Unit: {money(matchedItem.unitPrice, q.currency)} ×{" "}
                                      {matchedItem.quantity} {matchedItem.unit}
                                    </span>
                                    {isLowestUnit && (
                                      <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-800">
                                        Lowest Price
                                      </span>
                                    )}
                                  </div>
                                  <p className="text-[11px] text-slate-500">
                                    GST: {matchedItem.gstRate}% • Final:{" "}
                                    <span className="font-bold text-slate-800 dark:text-slate-100">
                                      {money(matchedItem.finalAmount, q.currency)}
                                    </span>
                                  </p>
                                  {matchedItem.description && (
                                    <p className="text-[11px] text-slate-500">{matchedItem.description}</p>
                                  )}
                                  {(matchedItem.isIncomplete || matchedItem.specDifference) && (
                                    <p className="text-[11px] font-semibold text-amber-700 dark:text-amber-400">
                                      {matchedItem.isIncomplete ? "Incomplete Quote " : ""}
                                      {matchedItem.specDifference ? `Spec Diff: ${matchedItem.specDifference}` : ""}
                                    </p>
                                  )}
                                </td>
                              );
                            })}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="text-sm text-slate-500">Add vendor quotations in Tab 1 to compare side-by-side.</p>
              )}
            </section>
          )}

          {/* TAB 3: VENDOR RECOMMENDATION, APPROVAL WORKFLOW & PO GENERATION */}
          {activeTab === "recommend" && (
            <div className="space-y-6">
              {/* Approval Workflow Config Banner */}
              {approvalConfig && (
                <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 p-4 text-xs flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="font-bold text-slate-800 dark:text-slate-200 uppercase tracking-wider">
                      Existing VMS Approval Routing Tiers
                    </p>
                    <p className="mt-1 text-slate-600 dark:text-slate-400">
                      {(approvalConfig.tiers || []).map((t) => `${t.label}: ${t.description}`).join("  |  ")}
                    </p>
                  </div>
                  {comparison.requiredApprovalRole && (
                    <div className="text-right">
                      <span className="text-[11px] text-slate-500 block">Assigned Approver</span>
                      <span className="font-bold text-[#0090B8]">
                        {comparison.assignedApprover || formatRoleLabel(comparison.requiredApprovalRole)} (
                        {formatRoleLabel(comparison.requiredApprovalRole)})
                      </span>
                    </div>
                  )}
                </div>
              )}

              {/* Vendor Recommendation Form */}
              <section className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-sm space-y-5">
                <div className="border-b border-slate-100 dark:border-slate-800 pb-3">
                  <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                    Vendor Recommendation
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Manually recommend a vendor based on technical and commercial fit. Lowest price is never auto-selected.
                  </p>
                </div>

                <form onSubmit={handleSaveRecommendation} className="space-y-4">
                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    <div>
                      <label className="mb-1.5 block text-xs font-bold text-slate-700 dark:text-slate-300">
                        Recommended Vendor *
                      </label>
                      <FilterSelect
                        disabled={!isEditable}
                        value={recForm.recommendedQuotationId}
                        onChange={(quotationId) => {
                          const matched = (comparison.quotations || []).find((q) => q.id === quotationId);
                          setRecForm((p) => ({
                            ...p,
                            recommendedQuotationId: quotationId,
                            recommendedVendorId: matched?.vendorId || "",
                          }));
                        }}
                        placeholder="Select recommended vendor quotation..."
                        options={(comparison.quotations || []).map((q) => ({
                          value: q.id,
                          label: `${q.vendor?.name} — ${q.quotationNumber} (${money(q.grandTotal, q.currency)})`,
                        }))}
                        ariaLabel="Recommended Vendor"
                      />
                    </div>

                    <div>
                      <label className="mb-1.5 block text-xs font-bold text-slate-700 dark:text-slate-300">
                        Recommended Quotation Amount
                      </label>
                      <div className="h-10 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-950 px-3.5 flex items-center text-sm font-extrabold text-[#0090B8] tabular-nums">
                        {(() => {
                          const matched = (comparison.quotations || []).find(
                            (q) => q.id === recForm.recommendedQuotationId,
                          );
                          return matched
                            ? money(matched.grandTotal, matched.currency)
                            : comparison.recommendedAmount !== null
                              ? money(comparison.recommendedAmount, comparison.currency)
                              : "Select a vendor";
                        })()}
                      </div>
                    </div>

                    <div className="md:col-span-2">
                      <label className="mb-1.5 block text-xs font-bold text-slate-700 dark:text-slate-300">
                        Selection Reason *
                      </label>
                      <textarea
                        rows={3}
                        disabled={!isEditable}
                        value={recForm.selectionReason}
                        onChange={(e) =>
                          setRecForm((p) => ({ ...p, selectionReason: e.target.value }))
                        }
                        placeholder="Explain commercial, technical, delivery, and warranty rationale for recommending this vendor..."
                        className={areaCls}
                        required
                      />
                    </div>

                    <div className="md:col-span-2">
                      <label className="mb-1.5 block text-xs font-bold text-slate-700 dark:text-slate-300">
                        Comparison Remarks
                      </label>
                      <textarea
                        rows={2}
                        disabled={!isEditable}
                        value={recForm.comparisonRemarks}
                        onChange={(e) =>
                          setRecForm((p) => ({ ...p, comparisonRemarks: e.target.value }))
                        }
                        placeholder="Summary remarks across compared quotes..."
                        className={areaCls}
                      />
                    </div>

                    {isEditable && (
                      <div className="md:col-span-2">
                        <label className="mb-1.5 block text-xs font-bold text-slate-700 dark:text-slate-300">
                          Supporting Documents (PDF, PNG, JPG — optional)
                        </label>
                        <input
                          type="file"
                          multiple
                          accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg"
                          onChange={(e) =>
                            setRecForm((p) => ({
                              ...p,
                              supportingDocuments: Array.from(e.target.files || []),
                            }))
                          }
                          className="block w-full text-xs text-slate-600 dark:text-slate-300 file:mr-3 file:rounded-lg file:border-0 file:bg-sky-50 file:px-3 file:py-2 file:text-xs file:font-bold file:text-[#0090B8] hover:file:bg-sky-100"
                        />
                      </div>
                    )}
                  </div>

                  {comparison.recommendedBy && (
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Recommended by <span className="font-bold">{comparison.recommendedBy}</span> on{" "}
                      {fmtDateTime(comparison.recommendedAt)}
                    </p>
                  )}

                  {/* Existing Supporting Documents */}
                  {comparison.supportingDocuments?.length > 0 && (
                    <div className="flex flex-wrap gap-2 pt-1">
                      {comparison.supportingDocuments.map((doc) => (
                        <button
                          key={doc.id}
                          type="button"
                          onClick={() =>
                            downloadProtectedDocument(doc.downloadUrl, doc.originalName).catch((err) =>
                              notify.error(getErrorMessage(err, "Download failed")),
                            )
                          }
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-1.5 text-xs font-semibold text-[#0090B8] hover:underline cursor-pointer"
                        >
                          <Paperclip size={13} /> {doc.originalName}
                        </button>
                      ))}
                    </div>
                  )}

                  {/* Recommendation & Workflow Action Bar */}
                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 dark:border-slate-800 pt-4">
                    <div className="flex flex-wrap gap-2">
                      {isEditable && (
                        <>
                          <Button type="submit" variant="outline" isLoading={savingRec}>
                            Save Recommendation
                          </Button>
                          <Button
                            variant="primary"
                            leftIcon={Send}
                            onClick={() => {
                              setModalText("");
                              setModalAction({ type: "submit" });
                            }}
                          >
                            Submit for Approval
                          </Button>
                          <Button
                            variant="danger"
                            onClick={() => {
                              setModalText("");
                              setModalAction({ type: "cancel" });
                            }}
                          >
                            Cancel Comparison
                          </Button>
                        </>
                      )}
                    </div>

                    {/* Authorized Approver Buttons */}
                    {canActAsApprover && (
                      <div className="flex flex-wrap gap-2">
                        {comparison.status === "PENDING_APPROVAL" && (
                          <Button variant="outline" onClick={handleStartReview}>
                            Mark Under Review
                          </Button>
                        )}
                        <Button
                          variant="secondary"
                          onClick={() => {
                            setModalText("");
                            setModalAction({ type: "return" });
                          }}
                        >
                          Return for Correction
                        </Button>
                        <Button
                          variant="danger"
                          onClick={() => {
                            setModalText("");
                            setModalAction({ type: "reject" });
                          }}
                        >
                          Reject
                        </Button>
                        <Button
                          variant="primary"
                          leftIcon={CheckCircle2}
                          onClick={() => {
                            setModalText("");
                            setModalAction({ type: "approve" });
                          }}
                        >
                          Approve
                        </Button>
                      </div>
                    )}
                  </div>
                </form>
              </section>

              {/* Purchase Order Generation Section */}
              {(comparison.status === "APPROVED" || comparison.status === "PO_GENERATED") && (
                <section className="rounded-2xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/50 dark:bg-emerald-950/20 p-5 shadow-sm space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="text-base font-bold text-emerald-900 dark:text-emerald-200 flex items-center gap-2">
                        <ShoppingCart size={18} /> Purchase Order Integration
                      </h2>
                      <p className="text-xs text-emerald-800 dark:text-emerald-300">
                        {comparison.status === "PO_GENERATED"
                          ? "A Purchase Order has already been generated from this approved quotation comparison."
                          : "Comparison is approved! Generate a Purchase Order directly using the existing VMS Purchase Order engine."}
                      </p>
                    </div>

                    {comparison.status === "APPROVED" && canCreatePO && !comparison.generatedPoId && (
                      <div className="flex flex-wrap gap-2">
                        <Button
                          variant="outline"
                          onClick={() =>
                            navigate(`/purchase-orders/create?comparisonId=${comparison.id}`)
                          }
                        >
                          Open in Full PO Form
                        </Button>
                        <Button
                          variant="primary"
                          leftIcon={ShoppingCart}
                          onClick={() => {
                            setModalText("");
                            setModalAction({ type: "generatePo" });
                          }}
                        >
                          Generate Purchase Order
                        </Button>
                      </div>
                    )}
                  </div>

                  {comparison.purchaseOrders?.length > 0 && (
                    <div className="space-y-2 pt-1">
                      {comparison.purchaseOrders.map((po) => (
                        <div
                          key={po.id}
                          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-white dark:bg-slate-900 px-4 py-2.5 text-xs"
                        >
                          <div className="flex items-center gap-3">
                            <Link
                              to={`/purchase-orders/${po.id}`}
                              className="font-mono font-bold text-[#0090B8] hover:underline flex items-center gap-1"
                            >
                              {po.poNumber} <ExternalLink size={12} />
                            </Link>
                            <span className="font-semibold text-slate-700 dark:text-slate-200">
                              {money(po.amount, po.currency)}
                            </span>
                          </div>
                          <StatusBadge status={po.status} />
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              )}

              {/* Approval History Timeline */}
              <section className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-sm space-y-3">
                <h2 className="text-base font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                  <Clock size={17} className="text-slate-400" /> Approval & Audit History
                </h2>
                {(comparison.approvalHistory || []).length > 0 ? (
                  <div className="space-y-2.5">
                    {comparison.approvalHistory.map((item) => (
                      <div
                        key={item.id}
                        className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-xl border border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 px-4 py-2.5 text-xs"
                      >
                        <div>
                          <p className="font-bold text-slate-900 dark:text-slate-100">
                            {item.action}{" "}
                            <span className="font-normal text-slate-500">
                              by {item.performedBy}
                              {item.performedByRole ? ` (${formatRoleLabel(item.performedByRole)})` : ""}
                            </span>
                          </p>
                          {item.remarks && (
                            <p className="mt-0.5 text-slate-600 dark:text-slate-300">{item.remarks}</p>
                          )}
                        </div>
                        <span className="text-[11px] font-medium text-slate-400 whitespace-nowrap">
                          {fmtDateTime(item.createdAt)}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-slate-500">No approval history entries recorded yet.</p>
                )}
              </section>
            </div>
          )}
        </>
      )}

      {/* Confirmation Modal */}
      <ConfirmationModal
        open={Boolean(modalAction)}
        onCancel={() => !actionBusy && setModalAction(null)}
        onConfirm={handleModalConfirm}
        loading={actionBusy}
        variant={
          modalAction?.type === "reject" || modalAction?.type === "cancel"
            ? "destructive"
            : modalAction?.type === "return"
              ? "warning"
              : "default"
        }
        title={
          modalAction?.type === "submit"
            ? `Submit ${comparison?.comparisonNumber} for Approval`
            : modalAction?.type === "approve"
              ? `Approve ${comparison?.comparisonNumber}`
              : modalAction?.type === "reject"
                ? `Reject ${comparison?.comparisonNumber}`
                : modalAction?.type === "return"
                  ? `Return ${comparison?.comparisonNumber} for Correction`
                  : modalAction?.type === "cancel"
                    ? `Cancel ${comparison?.comparisonNumber}`
                    : `Generate Purchase Order from ${comparison?.comparisonNumber}`
        }
        description={
          modalAction?.type === "submit"
            ? "All vendor quotations will be locked and routed to the VMS assigned approver."
            : modalAction?.type === "approve"
              ? "Approve this vendor recommendation so a Purchase Order can be generated."
              : modalAction?.type === "reject"
                ? "Provide a clear rejection reason."
                : modalAction?.type === "return"
                  ? "Describe the corrections required by the Case Manager."
                  : modalAction?.type === "cancel"
                    ? "Cancel this quotation comparison."
                    : "Create a linked Purchase Order using the approved vendor quotation terms and items."
        }
        confirmLabel={
          modalAction?.type === "generatePo"
            ? "Generate Purchase Order"
            : modalAction?.type === "approve"
              ? "Confirm Approval"
              : modalAction?.type === "reject"
                ? "Confirm Rejection"
                : modalAction?.type === "return"
                  ? "Return Comparison"
                  : modalAction?.type === "cancel"
                    ? "Confirm Cancel"
                    : "Submit for Approval"
        }
      >
        <div>
          <label className="mb-1 block text-xs font-bold text-slate-700 dark:text-slate-300">
            {modalAction?.type === "reject"
              ? "Rejection Reason *"
              : modalAction?.type === "return"
                ? "Correction Reason *"
                : "Remarks / Notes (Optional)"}
          </label>
          <textarea
            rows={3}
            value={modalText}
            onChange={(e) => setModalText(e.target.value)}
            className={areaCls}
          />
        </div>
      </ConfirmationModal>

      {/* Protected PDF Preview Modal */}
      {(pdfModal || pdfLoading) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-xs p-4">
          <div className="w-full max-w-4xl rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-2xl space-y-3">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                {pdfModal?.title || "Loading PDF preview..."}
              </h3>
              <div className="flex items-center gap-2">
                {pdfModal?.downloadPath && (
                  <button
                    type="button"
                    onClick={() =>
                      downloadProtectedDocument(pdfModal.downloadPath, pdfModal.fileName).catch((err) =>
                        notify.error(getErrorMessage(err, "Download failed")),
                      )
                    }
                    className="inline-flex items-center gap-1 rounded-lg bg-[#0090B8] hover:bg-[#007799] px-3 py-1.5 text-xs font-semibold text-white cursor-pointer"
                  >
                    <Download size={13} /> Download PDF
                  </button>
                )}
                <button
                  type="button"
                  onClick={closePdfModal}
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <X size={18} />
                </button>
              </div>
            </div>
            {pdfLoading ? (
              <div className="flex h-96 items-center justify-center">
                <LoadingSpinner size="lg" text="Loading protected PDF document..." />
              </div>
            ) : (
              <iframe
                src={pdfModal.blobUrl}
                title={pdfModal.title}
                className="h-[75vh] w-full rounded-xl border border-slate-200 dark:border-slate-800"
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default CompareQuotationWorkspace;
