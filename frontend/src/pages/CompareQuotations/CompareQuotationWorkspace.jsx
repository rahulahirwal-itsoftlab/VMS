import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
import { getProductRequestById, getProductRequests } from "../../services/productRequestService";
import { getVendorsLookup } from "../../services/lookupService";
import { getVendorById, getVendors, VENDOR_CHANGED_EVENT } from "../../services/vendorService";
import {
  approveQuotationComparison,
  cancelQuotationComparison,
  createQuotationComparison,
  deleteVendorQuotation,
  downloadProtectedDocument,
  fetchProtectedDocumentBlob,
  generatePoFromComparison,
  getNextQuotationNumber,
  getQuotationApprovalConfig,
  getQuotationComparisonById,
  getQuotationComparisons,
  QUOTATION_MAX_FILE_SIZE_BYTES,
  holdQuotationComparison,
  rejectQuotationComparison,
  returnQuotationComparison,
  saveVendorQuotation,
  saveVendorRecommendation,
  startQuotationReview,
  submitQuotationComparison,
} from "../../services/quotationComparisonService";
import { formatRoleLabel } from "../../utils/displayFormatters";
import { emitNotificationsChanged } from "../../services/notificationService";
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

const getRequestedPrItemQty = (pr = null, rawItem = null) => {
  if (rawItem) {
    const itemRemaining =
      rawItem.remainingQuantity !== undefined && rawItem.remainingQuantity !== null
        ? Number(rawItem.remainingQuantity)
        : rawItem.quantity !== undefined && rawItem.quantity !== null && rawItem.orderedQuantity !== undefined
          ? Math.max(0, Number(rawItem.quantity) - Number(rawItem.orderedQuantity || 0))
          : null;
    if (itemRemaining !== null && Number.isFinite(itemRemaining) && itemRemaining > 0) {
      return itemRemaining;
    }
    const itemQty = Number(rawItem.quantity);
    if (Number.isFinite(itemQty) && itemQty > 0) return itemQty;
  }

  if (!pr) return "";
  const totalQty = Number(pr.quantity);
  const orderedQty = Number(pr.orderedQuantity || 0);
  const computedRemaining = Number.isFinite(totalQty) ? Math.max(0, totalQty - orderedQty) : null;
  const remaining =
    pr.remainingQuantity !== undefined && pr.remainingQuantity !== null
      ? Number(pr.remainingQuantity)
      : computedRemaining;

  if (remaining !== null && Number.isFinite(remaining) && remaining > 0) {
    return remaining;
  }
  if (Number.isFinite(totalQty) && totalQty > 0) {
    return totalQty;
  }
  return "";
};

const createDefaultLineItem = (pr = null, index = 0, rawItem = null) => {
  const requestedQty = getRequestedPrItemQty(pr, rawItem);
  return {
    lineNumber: index + 1,
    itemName: rawItem?.itemName || rawItem?.productName || rawItem?.name || pr?.productName || "",
    productCode: rawItem?.productCode || rawItem?.product_code || pr?.productCode || "",
    description: rawItem?.description || rawItem?.productDescription || pr?.productDescription || "",
    specifications:
      rawItem?.specifications ||
      rawItem?.businessJustification ||
      pr?.businessJustification ||
      "",
    unit: rawItem?.unit ?? pr?.unit ?? "",
    requestedQuantity: requestedQty !== "" ? String(requestedQty) : "",
    quantity: requestedQty !== "" ? String(requestedQty) : "",
    unitPrice: "",
    discount: "0",
    gstRate: "18",
    deliveryCharges: "0",
    otherCharges: "0",
    isMissing: false,
    specDifference: "",
    isIncomplete: false,
  };
};

const buildDefaultLineItemsFromPr = (pr = null) => {
  if (Array.isArray(pr?.items) && pr.items.length > 0) {
    return pr.items.map((item, idx) => createDefaultLineItem(pr, idx, item));
  }
  return [createDefaultLineItem(pr, 0)];
};

const computeLineTotals = (item) => {
  if (item.isMissing) {
    return { subtotal: 0, discountAmount: 0, taxableAmount: 0, gstAmount: 0, finalAmount: 0 };
  }
  const qty = Number(item.quantity || 0);
  const price = Number(item.unitPrice || 0);
  const subtotal = roundMoney(qty * price);
  const discountAmount = Math.min(subtotal, roundMoney(item.discount || 0));
  const taxableAmount = roundMoney(Math.max(0, subtotal - discountAmount));
  const gstRate = Number(item.gstRate || 0);
  const gstAmount = roundMoney((taxableAmount * gstRate) / 100);
  const delivery = roundMoney(item.deliveryCharges || 0);
  const other = roundMoney(item.otherCharges || 0);
  const finalAmount = roundMoney(taxableAmount + gstAmount + delivery + other);
  return { subtotal, discountAmount, taxableAmount, gstAmount, finalAmount };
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
  const [activeComparisonPrIds, setActiveComparisonPrIds] = useState(() => new Set());
  const [selectedPrId, setSelectedPrId] = useState(searchParams.get("productRequestId") || "");
  const [creatingComparison, setCreatingComparison] = useState(false);

  // Vendor selection & quotation form state (Step 2)
  const [vendorOptions, setVendorOptions] = useState([]);
  const vendorOptionsRef = useRef([]);
  const [vendorsLoading, setVendorsLoading] = useState(false);
  const [vendorError, setVendorError] = useState("");
  const [vendorSearch, setVendorSearch] = useState("");
  const [selectedVendorId, setSelectedVendorId] = useState("");
  const [selectedVendorProfile, setSelectedVendorProfile] = useState(null);
  const [editingQuotationId, setEditingQuotationId] = useState(null);
  const draftQuotationNumberRef = useRef("");
  const fetchingQuoteNoRef = useRef(false);
  const comparisonRef = useRef(null);
  const [generatingQuotationNo, setGeneratingQuotationNo] = useState(false);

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
  const [recEditing, setRecEditing] = useState(true);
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

  const ensureDraftQuotationNumber = useCallback(async ({ force = false } = {}) => {
    if (!force && draftQuotationNumberRef.current) {
      return draftQuotationNumberRef.current;
    }
    if (fetchingQuoteNoRef.current) return draftQuotationNumberRef.current;
    try {
      fetchingQuoteNoRef.current = true;
      setGeneratingQuotationNo(true);
      const nextNo = await getNextQuotationNumber();
      if (nextNo) {
        draftQuotationNumberRef.current = nextNo;
        setQuoteForm((prev) => ({
          ...prev,
          quotationNumber: nextNo,
        }));
      }
      return nextNo;
    } catch {
      return draftQuotationNumberRef.current || "";
    } finally {
      fetchingQuoteNoRef.current = false;
      setGeneratingQuotationNo(false);
    }
  }, []);

  const resetQuoteFormForVendor = useCallback(
    (vendorProfile, pr) => {
      setEditingQuotationId(null);
      setQuoteForm({
        vendorId: vendorProfile?.id || "",
        quotationNumber: draftQuotationNumberRef.current || "",
        quotationDate: new Date().toISOString().slice(0, 10),
        validUntil: "",
        paymentTerms: vendorProfile?.paymentTerms || "",
        deliveryTimeline: vendorProfile?.deliveryTimeline || "",
        deliveryDays:
          vendorProfile?.deliveryDays !== null &&
          vendorProfile?.deliveryDays !== undefined &&
          vendorProfile?.deliveryDays !== ""
            ? String(vendorProfile.deliveryDays)
            : "",
        warranty: vendorProfile?.warranty || "",
        warrantyMonths:
          vendorProfile?.warrantyMonths !== null &&
          vendorProfile?.warrantyMonths !== undefined &&
          vendorProfile?.warrantyMonths !== ""
            ? String(vendorProfile.warrantyMonths)
            : "",
        remarks: "",
        currency: pr?.currency || "INR",
        quotationPdf: null,
        items: buildDefaultLineItemsFromPr(pr),
      });
    },
    [],
  );

  const hydrateFromComparison = useCallback((cmp) => {
    comparisonRef.current = cmp;
    setComparison(cmp);
    setRecForm({
      recommendedVendorId: cmp.recommendedVendorId || "",
      recommendedQuotationId: cmp.recommendedQuotationId || "",
      selectionReason: cmp.selectionReason || "",
      comparisonRemarks: cmp.comparisonRemarks || "",
      supportingDocuments: [],
    });
    const hasSavedRec =
      Boolean(cmp.recommendedVendorId) &&
      Boolean(cmp.recommendedQuotationId) &&
      String(cmp.selectionReason || "").trim().length >= 5;
    setRecEditing(!hasSavedRec);
  }, []);

  const loadEligibleVendors = useCallback(async () => {
    try {
      setVendorsLoading(true);
      setVendorError("");
      let candidates = null;
      let primaryError = null;
      try {
        const res = await getVendors({
          status: "approved",
          limit: 100,
          sortField: "name",
          sortOrder: "asc",
        });
        candidates = res?.vendors || [];
      } catch (err) {
        primaryError = err;
        try {
          candidates = await getVendorsLookup("");
        } catch (lookupErr) {
          throw primaryError || lookupErr;
        }
      }

      const eligible = (candidates || []).filter((v) => {
        const rawStatus = String(v.rawStatus || "").toUpperCase();
        const approvalStatus = String(v.approvalStatus || "").toUpperCase();
        if (v.isActive === false) return false;
        if (rawStatus && !["ACTIVE", "APPROVED"].includes(rawStatus)) return false;
        if (approvalStatus && approvalStatus !== "APPROVED") return false;
        if (v.status && !["active", "ACTIVE", "approved", "APPROVED"].includes(v.status)) return false;
        return true;
      });
      vendorOptionsRef.current = eligible;
      setVendorOptions(eligible);
    } catch (err) {
      vendorOptionsRef.current = [];
      setVendorOptions([]);
      setVendorError(getErrorMessage(err, "Failed to load approved vendors."));
    } finally {
      setVendorsLoading(false);
    }
  }, []);

  const loadWorkspace = useCallback(async () => {
    try {
      setLoading(true);
      const [approvedPrRes, partialPrRes, existingCmpRes, configRes] = await Promise.all([
        isCreateMode
          ? getProductRequests({ limit: 100, status: "APPROVED" }).catch(() => ({ productRequests: [] }))
          : Promise.resolve({ productRequests: [] }),
        isCreateMode
          ? getProductRequests({ limit: 100, status: "PARTIALLY_ORDERED" }).catch(() => ({ productRequests: [] }))
          : Promise.resolve({ productRequests: [] }),
        isCreateMode
          ? getQuotationComparisons({ limit: 100 }).catch(() => ({ comparisons: [] }))
          : Promise.resolve({ comparisons: [] }),
        getQuotationApprovalConfig().catch(() => null),
      ]);
      const eligiblePrs = [
        ...(approvedPrRes.productRequests || []),
        ...(partialPrRes.productRequests || []),
      ];
      const existingPrIds = new Set(
        (existingCmpRes.comparisons || [])
          .filter((c) => !["CANCELLED", "REJECTED"].includes(c.status))
          .map((c) => c.productRequestId)
          .filter(Boolean),
      );
      setProductRequests(eligiblePrs);
      setActiveComparisonPrIds(existingPrIds);
      if (configRes) setApprovalConfig(configRes);

      if (id) {
        const cmp = await getQuotationComparisonById(id);
        hydrateFromComparison(cmp);
        setQuoteForm((prev) => ({
          ...prev,
          currency: cmp.currency || "INR",
          items:
            prev.vendorId && prev.items?.length && prev.items[0].itemName
              ? prev.items
              : buildDefaultLineItemsFromPr(cmp.productRequest),
        }));
      }
    } catch (err) {
      notify.error(getErrorMessage(err, "Failed to load quotation comparison workspace."));
    } finally {
      setLoading(false);
    }
  }, [id, isCreateMode, hydrateFromComparison]);

  useEffect(() => {
    loadWorkspace();
  }, [loadWorkspace]);

  useEffect(() => {
    setVendorSearch("");
    draftQuotationNumberRef.current = "";
    setSelectedVendorId("");
    setEditingQuotationId(null);
  }, [id]);

  useEffect(() => {
    if (isCreateMode) return undefined;
    loadEligibleVendors();
    const handleRefreshVendors = () => {
      loadEligibleVendors();
    };
    window.addEventListener(VENDOR_CHANGED_EVENT, handleRefreshVendors);
    window.addEventListener("focus", handleRefreshVendors);
    return () => {
      window.removeEventListener(VENDOR_CHANGED_EVENT, handleRefreshVendors);
      window.removeEventListener("focus", handleRefreshVendors);
    };
  }, [isCreateMode, loadEligibleVendors]);

  const filteredVendorOptions = useMemo(() => {
    const query = vendorSearch.trim().toLowerCase();
    if (!query) return vendorOptions;
    return vendorOptions.filter((v) => {
      const displayName = String(v.vendorName || v.companyName || v.name || "").toLowerCase();
      const code = String(v.vendorCode || v.vendor_code || "").toLowerCase();
      const gst = String(v.gstNumber || v.gst || v.gst_number || v.taxId || v.tax_id || "").toLowerCase();
      const contactPerson = String(v.contactPerson || v.vendorContactPerson || v.contact_person || "").toLowerCase();
      const email = String(v.email || v.vendorEmail || "").toLowerCase();
      const accountHolder = String(v.accountHolder || v.vendorAccountHolder || v.account_holder || "").toLowerCase();
      const pan = String(v.pan || v.vendorPan || v.pan_number || "").toLowerCase();
      return (
        displayName.includes(query) ||
        code.includes(query) ||
        gst.includes(query) ||
        contactPerson.includes(query) ||
        email.includes(query) ||
        accountHolder.includes(query) ||
        pan.includes(query)
      );
    });
  }, [vendorOptions, vendorSearch]);

  // Fetch full Purchase Request details whenever a PR is selected in Create Mode
  const [selectedPrDetails, setSelectedPrDetails] = useState(null);
  useEffect(() => {
    if (!isCreateMode || !selectedPrId) {
      setSelectedPrDetails(null);
      return;
    }
    let active = true;
    getProductRequestById(selectedPrId)
      .then((pr) => {
        if (active && pr) setSelectedPrDetails(pr);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [isCreateMode, selectedPrId]);

  const loadQuotationIntoForm = useCallback((q) => {
    const pr = comparisonRef.current?.productRequest || null;
    const defaultRequestedQty = getRequestedPrItemQty(pr);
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
        productCode: it.productCode || pr?.productCode || "",
        description: it.description || "",
        specifications: it.specifications || pr?.businessJustification || "",
        unit: it.unit || pr?.unit || "",
        requestedQuantity:
          it.requestedQuantity !== undefined && it.requestedQuantity !== null
            ? String(it.requestedQuantity)
            : defaultRequestedQty !== ""
              ? String(defaultRequestedQty)
              : "",
        quantity: String(it.quantity ?? defaultRequestedQty ?? ""),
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
  }, []);

  // Fetch full vendor profile when vendor selected from Vendors module
  useEffect(() => {
    if (!selectedVendorId) {
      setSelectedVendorProfile(null);
      return;
    }
    let active = true;
    const loadVendor = async () => {
      const currentCmp = comparisonRef.current;
      try {
        const profile = await getVendorById(selectedVendorId);
        if (!active) return;
        setSelectedVendorProfile(profile);

        // If this vendor already has a quotation in the comparison, load it for editing
        const existingQ = (currentCmp?.quotations || []).find((q) => q.vendorId === selectedVendorId);
        if (existingQ) {
          loadQuotationIntoForm(existingQ);
        } else {
          if (!draftQuotationNumberRef.current) {
            await ensureDraftQuotationNumber();
          }
          if (!active) return;
          resetQuoteFormForVendor(profile, currentCmp?.productRequest);
        }
      } catch (err) {
        if (!active) return;
        const fallbackProfile = vendorOptionsRef.current.find((v) => v.id === selectedVendorId) || null;
        if (fallbackProfile) {
          setSelectedVendorProfile(fallbackProfile);
          const existingQ = (currentCmp?.quotations || []).find((q) => q.vendorId === selectedVendorId);
          if (existingQ) {
            loadQuotationIntoForm(existingQ);
          } else {
            if (!draftQuotationNumberRef.current) {
              await ensureDraftQuotationNumber();
            }
            if (!active) return;
            resetQuoteFormForVendor(fallbackProfile, currentCmp?.productRequest);
          }
          return;
        }
        notify.error(getErrorMessage(err, "Failed to load vendor master profile."));
      }
    };
    loadVendor();
    return () => {
      active = false;
    };
  }, [selectedVendorId, comparison?.id, loadQuotationIntoForm, ensureDraftQuotationNumber, resetQuoteFormForVendor]);

  const eligibleProductRequests = useMemo(() => {
    return productRequests.filter((p) => {
      if (!["APPROVED", "PARTIALLY_ORDERED"].includes(p.status)) return false;
      const remainingQty = p.remainingQuantity ?? (Number(p.quantity || 0) - Number(p.orderedQuantity || 0));
      if (remainingQty <= 0) return false;
      if (activeComparisonPrIds.has(p.id)) return false;
      return true;
    });
  }, [productRequests, activeComparisonPrIds]);

  const selectedPR = useMemo(() => {
    if (comparison?.productRequest) return comparison.productRequest;
    if (selectedPrDetails && selectedPrDetails.id === selectedPrId) return selectedPrDetails;
    return eligibleProductRequests.find((p) => p.id === selectedPrId) || null;
  }, [comparison, eligibleProductRequests, selectedPrId, selectedPrDetails]);

  const isEditable =
    !isCreateMode &&
    canManage &&
    ["DRAFT", "RETURNED_FOR_CORRECTION"].includes(comparison?.status);

  useEffect(() => {
    if (!isCreateMode && isEditable && !editingQuotationId && !draftQuotationNumberRef.current) {
      ensureDraftQuotationNumber();
    }
  }, [isCreateMode, isEditable, id, editingQuotationId, ensureDraftQuotationNumber]);

  const canActAsApprover = useMemo(() => {
    if (!comparison) return false;
    if (
      ![
        "PENDING_TEAM_LEAD",
        "PENDING_MANAGER",
        "PENDING_FINANCE_HEAD",
        "PENDING_APPROVAL",
        "UNDER_REVIEW",
        "ON_HOLD",
      ].includes(comparison.status)
    ) {
      return false;
    }
    if (roleKey === ROLES.SUPER_ADMIN) return true;
    if (![ROLES.TEAM_LEAD, ROLES.MANAGER, ROLES.FINANCE_HEAD].includes(roleKey)) return false;
    if (comparison.createdById === user?.id) return false;
    const stageRole = comparison.currentPendingApproverRole || comparison.requiredApprovalRole;
    return (
      stageRole === roleKey ||
      (comparison.assignedApproverId === user?.id && (!stageRole || stageRole === roleKey))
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
    const activeQuotationNumber =
      quoteForm.quotationNumber.trim() || (!editingQuotationId ? await ensureDraftQuotationNumber() : "");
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
    if (quoteForm.items.some((it) => !(Number(it.quantity) > 0))) {
      return notify.error("Every quoted line item must have a valid quantity greater than zero.");
    }
    const quotedQtyTotal = roundMoney(
      quoteForm.items.reduce(
        (sum, it) => (it.isMissing ? sum : sum + Number(it.quantity || 0)),
        0,
      ),
    );
    const remainingPrQty = Math.max(
      0,
      Number(comparison.productRequest?.quantity || 0) -
        Number(comparison.productRequest?.orderedQuantity || 0),
    );
    if (remainingPrQty > 0 && quotedQtyTotal > remainingPrQty + 1e-6) {
      return notify.error(
        `Quoted quantity (${quotedQtyTotal}) cannot exceed remaining approved Purchase Request quantity (${remainingPrQty}).`,
      );
    }

    try {
      setSavingQuote(true);
      const updated = await saveVendorQuotation(
        comparison.id,
        {
          ...quoteForm,
          ...(activeQuotationNumber ? { quotationNumber: activeQuotationNumber } : {}),
          items: quoteForm.items.map((it, idx) => ({
            ...it,
            lineNumber: idx + 1,
            quantity: Number(it.quantity),
            unitPrice: Number(it.unitPrice || 0),
            discount: Number(it.discount || 0),
            gstRate: Number(it.gstRate || 0),
            deliveryCharges: Number(it.deliveryCharges || 0),
            otherCharges: Number(it.otherCharges || 0),
          })),
        },
        editingQuotationId,
      );
      const wasCreating = !editingQuotationId;
      hydrateFromComparison(updated);
      notify.success("Vendor quotation saved cleanly.");
      setSelectedVendorId("");
      setSelectedVendorProfile(null);
      if (wasCreating) {
        draftQuotationNumberRef.current = "";
        resetQuoteFormForVendor(null, updated.productRequest);
        ensureDraftQuotationNumber({ force: true });
      } else {
        resetQuoteFormForVendor(null, updated.productRequest);
      }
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
    const cleanReason = recForm.selectionReason.trim();
    if (cleanReason.length < 5) {
      notify.error("Please enter a recommendation justification (at least 5 characters).");
      return;
    }
    const selectedQ = (comparison?.quotations || []).find((q) => q.id === recForm.recommendedQuotationId);
    const lowestAmt = Number(comparison?.lowestQuotationAmount || 0);
    if (
      selectedQ &&
      lowestAmt > 0 &&
      Number(selectedQ.grandTotal || 0) > lowestAmt + 0.005 &&
      cleanReason.length < 15
    ) {
      notify.error(
        "The selected vendor is higher than the lowest quotation. Please provide a detailed justification (at least 15 characters).",
      );
      return;
    }
    try {
      setSavingRec(true);
      const updated = await saveVendorRecommendation(comparison.id, recForm);
      hydrateFromComparison(updated);
      setRecEditing(false);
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

    if ((type === "reject" || type === "return" || type === "hold") && modalText.trim().length < 3) {
      const label = type === "reject" ? "rejection" : type === "hold" ? "hold" : "return";
      notify.error(`Please enter a ${label} reason (minimum 3 characters).`);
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
        notify.success(
          updated?.status === "APPROVED"
            ? "Quotation comparison received final approval."
            : "Stage approved and forwarded to next approver.",
        );
      } else if (type === "hold") {
        updated = await holdQuotationComparison(comparison.id, modalText.trim());
        notify.success("Quotation comparison placed on hold.");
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
      emitNotificationsChanged();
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

      {comparison?.status === "ON_HOLD" && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 dark:border-amber-900/40 dark:bg-amber-950/30 p-4 text-sm text-amber-800 dark:text-amber-300">
          <p className="font-bold flex items-center gap-1.5">
            <Clock size={16} /> Comparison Placed On Hold ({formatRoleLabel(comparison.currentPendingApproverRole || comparison.requiredApprovalRole)})
          </p>
          {comparison.approvalRemarks && <p className="mt-1">{comparison.approvalRemarks}</p>}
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
                Select Approved Purchase Request *
              </label>
              <FilterSelect
                value={selectedPrId}
                onChange={setSelectedPrId}
                placeholder={
                  eligibleProductRequests.length > 0
                    ? "Choose an approved Purchase Request..."
                    : "No eligible approved Purchase Requests available"
                }
                options={eligibleProductRequests.map((p) => ({
                  value: p.id,
                  label: `${p.requestNumber} — ${p.productName} (${p.department})`,
                }))}
                ariaLabel="Select Purchase Request"
              />
              {eligibleProductRequests.length === 0 && (
                <p className="mt-1.5 text-xs text-amber-700 dark:text-amber-400">
                  Only fully approved Purchase Requests without an active comparison can be used to create a new comparison.
                </p>
              )}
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
                  ["Product Code", selectedPR.productCode || "N/A"],
                  ["Item Quantity", `${selectedPR.quantity} ${selectedPR.unit || ""}`.trim()],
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
              ["Product Code", selectedPR?.productCode || "N/A"],
              ["Item Quantity", `${selectedPR?.quantity ?? 0} ${selectedPR?.unit || ""}`.trim()],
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
                          {q.quantityCheck && q.quantityCheck.approvedQuantity !== null && (
                            <p>
                              <span className="font-semibold">Qty Check:</span>{" "}
                              <span
                                className={
                                  q.quantityCheck.matchesApprovedQuantity
                                    ? "font-semibold text-emerald-700 dark:text-emerald-400"
                                    : "font-semibold text-amber-700 dark:text-amber-400"
                                }
                              >
                                {q.quantityCheck.quotedQuantity} / {q.quantityCheck.approvedQuantity} PR Qty
                              </span>
                            </p>
                          )}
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
                          ensureDraftQuotationNumber();
                        }}
                      >
                        + Add Another Vendor
                      </Button>
                    )}
                  </div>

                  {/* Vendor Picker */}
                  <div className="grid grid-cols-1 gap-4 md:grid-cols-3 items-end">
                    <div>
                      <label
                        htmlFor="compare-vendor-filter"
                        className="mb-1.5 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-slate-500"
                      >
                        <span>Filter Approved Vendors</span>
                        {vendorSearch && (
                          <button
                            type="button"
                            onClick={() => setVendorSearch("")}
                            className="text-[11px] font-semibold normal-case text-[#0090B8] hover:underline cursor-pointer"
                          >
                            Clear
                          </button>
                        )}
                      </label>
                      <input
                        id="compare-vendor-filter"
                        name="compareVendorFilter"
                        type="search"
                        autoComplete="off"
                        value={vendorSearch}
                        onChange={(e) => setVendorSearch(e.target.value)}
                        placeholder="Filter by name, code, contact, email, GST..."
                        className={inputCls}
                      />
                    </div>
                    <div className="md:col-span-2">
                      <label className="mb-1.5 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                        <span>Select Vendor *</span>
                        {vendorsLoading && (
                          <span className="text-[11px] font-medium normal-case text-[#0090B8]">
                            Loading approved vendors...
                          </span>
                        )}
                      </label>
                      <FilterSelect
                        value={selectedVendorId}
                        onChange={setSelectedVendorId}
                        disabled={vendorsLoading}
                        placeholder={
                          vendorsLoading
                            ? "Loading approved vendors..."
                            : filteredVendorOptions.length > 0
                              ? "Select existing approved vendor..."
                              : vendorOptions.length > 0
                                ? "No matching approved vendors"
                                : "No approved vendors available"
                        }
                        emptyMessage={
                          vendorError
                            ? vendorError
                            : vendorOptions.length > 0
                              ? "No matching approved vendors"
                              : "No approved vendors available"
                        }
                        options={filteredVendorOptions.map((v) => {
                          const displayName = v.vendorName || v.companyName || v.name || "Vendor";
                          const code = v.vendorCode || v.vendor_code || "";
                          const contact = v.contactPerson || v.vendorContactPerson || v.contact_person || "";
                          const gst = v.gstNumber || v.gst || v.gst_number || v.taxId || v.tax_id || "";
                          const meta = [
                            code ? `${displayName} (${code})` : displayName,
                            contact ? `Contact: ${contact}` : "",
                            gst ? `GST: ${gst}` : "",
                            v.category || v.vendorCategory || "",
                          ]
                            .filter(Boolean)
                            .join(" • ");
                          return { value: v.id, label: meta };
                        })}
                        ariaLabel="Select Vendor"
                      />
                      {vendorError && (
                        <div className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300">
                          <span>{vendorError}</span>
                          <button
                            type="button"
                            onClick={loadEligibleVendors}
                            className="font-bold underline hover:no-underline cursor-pointer shrink-0"
                          >
                            Retry
                          </button>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Selected Vendor Master Snapshot */}
                  {selectedVendorProfile && (
                    <div className="space-y-2 rounded-xl border border-sky-200/80 dark:border-sky-800/60 bg-sky-50/50 dark:bg-sky-950/20 p-3.5 text-xs">
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                        <div>
                          <span className="font-bold text-slate-500 block">Vendor Name / ID</span>
                          <span className="font-bold text-slate-900 dark:text-slate-100">
                            {selectedVendorProfile.name} ({selectedVendorProfile.vendorCode})
                          </span>
                        </div>
                        <div>
                          <span className="font-bold text-slate-500 block">Contact Person</span>
                          <span className="font-semibold text-slate-800 dark:text-slate-200">
                            {selectedVendorProfile.contactPerson || "Not saved"}
                            {selectedVendorProfile.contactDesignation
                              ? ` (${selectedVendorProfile.contactDesignation})`
                              : ""}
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
                            {selectedVendorProfile.gstNumber || "Not saved"} — {selectedVendorProfile.address || "Not saved"}
                          </span>
                        </div>
                        <div>
                          <span className="font-bold text-slate-500 block">Category / Type</span>
                          <span className="font-semibold text-slate-800 dark:text-slate-200">
                            {[selectedVendorProfile.category, selectedVendorProfile.vendorType]
                              .filter(Boolean)
                              .join(" • ") || "Not saved"}
                          </span>
                        </div>
                        <div>
                          <span className="font-bold text-slate-500 block">PAN & Tax / MSME</span>
                          <span className="font-semibold text-slate-800 dark:text-slate-200">
                            {[
                              selectedVendorProfile.pan,
                              selectedVendorProfile.taxType,
                              selectedVendorProfile.msmeNumber,
                            ]
                              .filter(Boolean)
                              .join(" • ") || "Not saved"}
                          </span>
                        </div>
                        <div>
                          <span className="font-bold text-slate-500 block">Profile Payment Terms</span>
                          <span className="font-semibold text-slate-800 dark:text-slate-200">
                            {selectedVendorProfile.paymentTerms || "Not saved"}
                          </span>
                        </div>
                        <div>
                          <span className="font-bold text-slate-500 block">Bank Account</span>
                          <span className="font-semibold text-slate-800 dark:text-slate-200">
                            {[
                              selectedVendorProfile.bankName,
                              selectedVendorProfile.maskedBankAccountNo,
                              selectedVendorProfile.ifscCode,
                            ]
                              .filter(Boolean)
                              .join(" • ") || "Not saved"}
                          </span>
                        </div>
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Saved vendor profile fields populate automatically. Quotation-specific delivery timeline and warranty fields are not stored in the vendor master and remain blank for manual quotation entry without altering the vendor profile.
                      </p>
                    </div>
                  )}

                  {quoteForm.vendorId && (
                    <form onSubmit={handleSaveQuotation} className="space-y-5">
                      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                        <div>
                          <label className="mb-1 flex items-center justify-between text-xs font-bold text-slate-700 dark:text-slate-300">
                            <span>Quotation Number *</span>
                            <span className="text-[10px] font-semibold uppercase tracking-wider text-[#0090B8]">
                              {editingQuotationId ? "Locked" : "Auto-Generated"}
                            </span>
                          </label>
                          <input
                            type="text"
                            value={quoteForm.quotationNumber || (generatingQuotationNo ? "Generating..." : "")}
                            readOnly
                            aria-readonly="true"
                            placeholder="QTN-YYYY-0001"
                            className={`${inputCls} bg-slate-100 dark:bg-slate-900 cursor-not-allowed text-slate-700 dark:text-slate-300 font-mono`}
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
                            const { subtotal, discountAmount, taxableAmount, gstAmount, finalAmount } = computeLineTotals(item);
                            const requestedQtyNum = Number(item.requestedQuantity || 0);
                            const quotedQtyNum = Number(item.quantity || 0);
                            const hasQtyMismatch =
                              item.requestedQuantity !== "" &&
                              Number.isFinite(requestedQtyNum) &&
                              requestedQtyNum > 0 &&
                              Number.isFinite(quotedQtyNum) &&
                              Math.abs(quotedQtyNum - requestedQtyNum) > 1e-6;
                            return (
                              <div
                                key={idx}
                                className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3.5 space-y-3"
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="text-xs font-extrabold uppercase tracking-wider text-slate-500">
                                      Item #{idx + 1}
                                    </span>
                                    {(item.productCode || selectedPR?.productCode) && (
                                      <span className="rounded-md bg-slate-200/80 dark:bg-slate-800 px-2 py-0.5 text-[11px] font-bold text-slate-700 dark:text-slate-300">
                                        Code: {item.productCode || selectedPR?.productCode}
                                      </span>
                                    )}
                                    {item.requestedQuantity && (
                                      <span className="rounded-md bg-sky-100/80 dark:bg-sky-950/50 px-2 py-0.5 text-[11px] font-bold text-sky-800 dark:text-sky-300">
                                        PR Requested Qty: {item.requestedQuantity} {item.unit || ""}
                                      </span>
                                    )}
                                  </div>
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

                                  <div>
                                    <label className="mb-1 block text-[11px] font-bold text-slate-500">
                                      Product Code
                                    </label>
                                    <input
                                      type="text"
                                      value={item.productCode || ""}
                                      onChange={(e) =>
                                        setQuoteForm((p) => ({
                                          ...p,
                                          items: p.items.map((r, i) =>
                                            i === idx ? { ...r, productCode: e.target.value } : r,
                                          ),
                                        }))
                                      }
                                      placeholder="N/A"
                                      className={inputCls}
                                    />
                                  </div>

                                  <div className="lg:col-span-2">
                                    <label className="mb-1 block text-[11px] font-bold text-slate-500">
                                      Description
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
                                      placeholder="e.g., PCS, Nos"
                                      className={inputCls}
                                    />
                                  </div>

                                  <div className="lg:col-span-2">
                                    <label className="mb-1 block text-[11px] font-bold text-slate-500">
                                      Specifications
                                    </label>
                                    <input
                                      type="text"
                                      value={item.specifications}
                                      onChange={(e) =>
                                        setQuoteForm((p) => ({
                                          ...p,
                                          items: p.items.map((r, i) =>
                                            i === idx ? { ...r, specifications: e.target.value } : r,
                                          ),
                                        }))
                                      }
                                      className={inputCls}
                                    />
                                  </div>

                                  <div>
                                    <label className="mb-1 block text-[11px] font-bold text-slate-500">
                                      Quoted Quantity *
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
                                      placeholder="Enter vendor rate"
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
                                    Subtotal: {money(subtotal, quoteForm.currency)} • Disc: {money(discountAmount, quoteForm.currency)} • Taxable: {money(taxableAmount, quoteForm.currency)} • GST:{" "}
                                    {money(gstAmount, quoteForm.currency)}
                                  </div>
                                </div>
                                {hasQtyMismatch && (
                                  <div
                                    className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold ${
                                      quotedQtyNum > requestedQtyNum
                                        ? "border-red-200 bg-red-50 text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300"
                                        : "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-300"
                                    }`}
                                  >
                                    <AlertTriangle size={14} className="shrink-0" />
                                    <span>
                                      {quotedQtyNum > requestedQtyNum
                                        ? `Quoted quantity (${item.quantity}) exceeds PR requested quantity (${item.requestedQuantity} ${item.unit || ""}).`
                                        : `Quantity discrepancy: Vendor quoted ${item.quantity} ${item.unit || ""} instead of PR requested ${item.requestedQuantity} ${item.unit || ""}.`}
                                    </span>
                                  </div>
                                )}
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
                <div className="flex flex-wrap items-center gap-2">
                  {isEditable && (
                    <Button variant="outline" onClick={() => setSearchParams({ tab: "quotations" })}>
                      {comparison.vendorCount > 0 ? "Add / Edit Vendor Quotations" : "Select Vendor & Add Quotation"}
                    </Button>
                  )}
                  <Button variant="primary" onClick={() => setSearchParams({ tab: "recommend" })}>
                    Proceed to Vendor Recommendation
                  </Button>
                </div>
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
                        [
                          "Quoted vs PR Quantity",
                          (q) =>
                            q.quantityCheck && q.quantityCheck.approvedQuantity !== null ? (
                              <span
                                className={`font-semibold tabular-nums ${
                                  q.quantityCheck.matchesApprovedQuantity
                                    ? "text-emerald-700 dark:text-emerald-400"
                                    : "text-amber-700 dark:text-amber-400"
                                }`}
                              >
                                {q.quantityCheck.quotedQuantity} / {q.quantityCheck.approvedQuantity}
                                {q.quantityCheck.matchesApprovedQuantity ? " (Matched)" : " (Partial / Differs)"}
                              </span>
                            ) : (
                              "N/A"
                            ),
                        ],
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
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-4">
                  <p className="text-sm text-slate-500">
                    Add vendor quotations in Tab 1 to compare side-by-side.
                  </p>
                  {isEditable && (
                    <Button variant="primary" onClick={() => setSearchParams({ tab: "quotations" })}>
                      Select Vendor & Add Quotation
                    </Button>
                  )}
                </div>
              )}
            </section>
          )}

          {/* TAB 3: VENDOR RECOMMENDATION, APPROVAL WORKFLOW & PO GENERATION */}
          {activeTab === "recommend" && (() => {
            const quotations = comparison.quotations || [];
            const selectedRecQuote =
              quotations.find((q) => q.id === recForm.recommendedQuotationId) ||
              quotations.find((q) => q.id === comparison.recommendedQuotationId) ||
              null;
            const lowestAmt = Number(comparison.lowestQuotationAmount || 0);
            const selectedTotal = Number(selectedRecQuote?.grandTotal || comparison.recommendedAmount || 0);
            const priceDiff = selectedRecQuote && lowestAmt > 0 ? Math.max(0, selectedTotal - lowestAmt) : 0;
            const isHigherThanLowest = Boolean(selectedRecQuote && lowestAmt > 0 && selectedTotal > lowestAmt + 0.005);
            const stageRole = comparison.currentPendingApproverRole || comparison.requiredApprovalRole;
            const nextStageRole = comparison.nextApprovalStage;
            const showSelectionEditor = isEditable && (recEditing || !comparison.recommendedQuotationId);
            const savedSelectedQuote = quotations.find((q) => q.id === comparison.recommendedQuotationId) || null;

            return (
              <div className="space-y-6">
                {/* Context & Workflow Stage Strip */}
                <section className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 shadow-sm space-y-3">
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6 text-xs">
                    <div className="rounded-xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-3">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Comparison ID</span>
                      <p className="mt-1 font-bold font-mono text-slate-900 dark:text-slate-100">{comparison.comparisonNumber}</p>
                    </div>
                    <div className="rounded-xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-3">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Purchase Request</span>
                      <p className="mt-1 font-bold font-mono text-slate-900 dark:text-slate-100">{comparison.productRequest?.requestNumber || "-"}</p>
                    </div>
                    <div className="rounded-xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-3">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Department</span>
                      <p className="mt-1 font-semibold text-slate-900 dark:text-slate-100">{comparison.department || "-"}</p>
                    </div>
                    <div className="rounded-xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-3">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Requester</span>
                      <p className="mt-1 font-semibold text-slate-900 dark:text-slate-100">{comparison.requesterName || "-"}</p>
                    </div>
                    <div className="rounded-xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-3">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Approval Route</span>
                      <p className="mt-1 font-semibold text-slate-900 dark:text-slate-100">Team Lead → Manager → Finance</p>
                    </div>
                    <div className="rounded-xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-3">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Pending Stage</span>
                      <p className="mt-1 font-bold text-[#0090B8]">
                        {stageRole ? formatRoleLabel(stageRole) : comparison.status === "APPROVED" || comparison.status === "PO_GENERATED" ? "Completed" : "Draft"}
                      </p>
                    </div>
                  </div>
                </section>

                {/* Step 1: Select Vendor & Justification Form (when editable & editing) */}
                {showSelectionEditor ? (
                  <section className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-sm space-y-5">
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-3">
                      <div>
                        <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                          Vendor Recommendation & Selection
                        </h2>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          Review all compared vendors and manually select your recommended vendor. The Lowest Quotation indicator is for reference only and is never auto-selected.
                        </p>
                      </div>
                      {comparison.recommendedQuotationId && (
                        <Button
                          variant="outline"
                          onClick={() => {
                            setRecForm({
                              recommendedVendorId: comparison.recommendedVendorId || "",
                              recommendedQuotationId: comparison.recommendedQuotationId || "",
                              selectionReason: comparison.selectionReason || "",
                              comparisonRemarks: comparison.comparisonRemarks || "",
                              supportingDocuments: [],
                            });
                            setRecEditing(false);
                          }}
                        >
                          View Saved Summary
                        </Button>
                      )}
                    </div>

                    <form onSubmit={handleSaveRecommendation} className="space-y-5">
                      {/* Selectable Vendor Comparison Cards */}
                      {quotations.length === 0 ? (
                        <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-6 text-center text-sm text-slate-500">
                          No vendor quotations added yet. Please add at least 2 vendor quotations first.
                        </div>
                      ) : (
                        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                          {quotations.map((q) => {
                            const isSelected = recForm.recommendedQuotationId === q.id;
                            const isLowest = q.id === comparison.analytics?.lowestOverallQuotationId;
                            const isFastest = q.id === comparison.analytics?.fastestDeliveryQuotationId;
                            const isBestWarranty = q.id === comparison.analytics?.bestWarrantyQuotationId;
                            const qDiff = lowestAmt > 0 ? Math.max(0, Number(q.grandTotal || 0) - lowestAmt) : 0;

                            return (
                              <div
                                key={q.id}
                                role="button"
                                tabIndex={0}
                                onClick={() =>
                                  setRecForm((p) => ({
                                    ...p,
                                    recommendedQuotationId: q.id,
                                    recommendedVendorId: q.vendorId,
                                  }))
                                }
                                onKeyDown={(e) => {
                                  if (e.key === "Enter" || e.key === " ") {
                                    e.preventDefault();
                                    setRecForm((p) => ({
                                      ...p,
                                      recommendedQuotationId: q.id,
                                      recommendedVendorId: q.vendorId,
                                    }));
                                  }
                                }}
                                className={`rounded-2xl border-2 p-4 transition-all cursor-pointer space-y-3 ${
                                  isSelected
                                    ? "border-[#0090B8] bg-sky-50/50 dark:bg-sky-950/20 shadow-md"
                                    : "border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40 hover:border-slate-300 dark:hover:border-slate-700"
                                }`}
                              >
                                <div className="flex flex-wrap items-start justify-between gap-2">
                                  <div className="flex items-start gap-2.5">
                                    <input
                                      type="radio"
                                      name="recommendedQuotationId"
                                      checked={isSelected}
                                      onChange={() =>
                                        setRecForm((p) => ({
                                          ...p,
                                          recommendedQuotationId: q.id,
                                          recommendedVendorId: q.vendorId,
                                        }))
                                      }
                                      className="mt-1 h-4 w-4 accent-[#0090B8] cursor-pointer"
                                      aria-label={`Select vendor ${q.vendor?.name}`}
                                    />
                                    <div>
                                      <p className="text-sm font-extrabold text-slate-900 dark:text-slate-100">
                                        {q.vendor?.name || "Vendor"}
                                      </p>
                                      <p className="text-[11px] font-mono text-slate-500">
                                        {q.vendor?.vendorCode || "-"} • QTN: {q.quotationNumber}
                                      </p>
                                      <p className="text-[11px] text-slate-500">
                                        Date: {fmtDate(q.quotationDate)} • Valid Until: {fmtDate(q.validUntil)}
                                      </p>
                                    </div>
                                  </div>

                                  <div className="text-right">
                                    <p className="text-base font-extrabold text-[#0090B8] tabular-nums">
                                      {money(q.grandTotal, q.currency)}
                                    </p>
                                    <p className="text-[11px] text-slate-500 tabular-nums">
                                      {qDiff > 0.005 ? `+${money(qDiff, q.currency)} vs lowest` : "Matches Lowest Quote"}
                                    </p>
                                  </div>
                                </div>

                                <div className="flex flex-wrap gap-1.5">
                                  {isLowest && (
                                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 dark:bg-emerald-950/60 px-2.5 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                                      <Award size={11} /> Lowest Quotation (Reference)
                                    </span>
                                  )}
                                  {isFastest && (
                                    <span className="inline-flex items-center gap-1 rounded-full bg-sky-100 dark:bg-sky-950/60 px-2.5 py-0.5 text-[10px] font-bold text-sky-700 dark:text-sky-300">
                                      <Zap size={11} /> Fastest Delivery
                                    </span>
                                  )}
                                  {isBestWarranty && (
                                    <span className="inline-flex items-center gap-1 rounded-full bg-indigo-100 dark:bg-indigo-950/60 px-2.5 py-0.5 text-[10px] font-bold text-indigo-700 dark:text-indigo-300">
                                      <CheckCircle2 size={11} /> Best Warranty
                                    </span>
                                  )}
                                </div>

                                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 rounded-xl border border-slate-200/70 dark:border-slate-800 bg-white dark:bg-slate-900 p-2.5 text-[11px]">
                                  <div>
                                    <span className="text-slate-400 block">Subtotal</span>
                                    <span className="font-bold tabular-nums">{money(q.subtotal, q.currency)}</span>
                                  </div>
                                  <div>
                                    <span className="text-slate-400 block">Discount</span>
                                    <span className="font-bold tabular-nums">{money(q.discountTotal, q.currency)}</span>
                                  </div>
                                  <div>
                                    <span className="text-slate-400 block">GST Total</span>
                                    <span className="font-bold tabular-nums">{money(q.gstTotal, q.currency)}</span>
                                  </div>
                                  <div>
                                    <span className="text-slate-400 block">Delivery & Other</span>
                                    <span className="font-bold tabular-nums">
                                      {money(Number(q.deliveryCharges || 0) + Number(q.otherCharges || 0), q.currency)}
                                    </span>
                                  </div>
                                  <div className="col-span-2 sm:col-span-2">
                                    <span className="text-slate-400 block">Delivery Timeline</span>
                                    <span className="font-semibold text-slate-800 dark:text-slate-200">{q.deliveryTimeline || "-"}</span>
                                  </div>
                                  <div>
                                    <span className="text-slate-400 block">Warranty</span>
                                    <span className="font-semibold text-slate-800 dark:text-slate-200">{q.warranty || "-"}</span>
                                  </div>
                                  <div>
                                    <span className="text-slate-400 block">Payment Terms</span>
                                    <span className="font-semibold text-slate-800 dark:text-slate-200">{q.paymentTerms || "-"}</span>
                                  </div>
                                </div>

                                <div className="flex items-center justify-between gap-2 pt-1">
                                  {q.pdfAvailable && (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handleOpenPreview(
                                          `${q.vendor?.name} — ${q.quotationNumber}`,
                                          q.pdfPreviewUrl,
                                          q.pdfDownloadUrl,
                                          q.pdfOriginalName,
                                        );
                                      }}
                                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 text-[11px] font-bold text-[#0090B8] hover:bg-slate-50 cursor-pointer"
                                    >
                                      <FileText size={12} /> View PDF
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setRecForm((p) => ({
                                        ...p,
                                        recommendedQuotationId: q.id,
                                        recommendedVendorId: q.vendorId,
                                      }));
                                    }}
                                    className={`ml-auto rounded-lg px-3 py-1 text-xs font-bold transition cursor-pointer ${
                                      isSelected
                                        ? "bg-[#0090B8] text-white"
                                        : "border border-[#0090B8] text-[#0090B8] hover:bg-sky-50"
                                    }`}
                                  >
                                    {isSelected ? "Selected" : "Select Vendor"}
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {/* Complete Selected Quotation Details Preview */}
                      {selectedRecQuote && (
                        <div className="rounded-2xl border border-sky-200 dark:border-sky-900/50 bg-sky-50/40 dark:bg-sky-950/10 p-4 space-y-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-800 dark:text-slate-100">
                              Selected Quotation Details — {selectedRecQuote.vendor?.name} ({selectedRecQuote.quotationNumber})
                            </h3>
                            <span className="text-xs font-extrabold text-[#0090B8] tabular-nums">
                              Grand Total: {money(selectedRecQuote.grandTotal, selectedRecQuote.currency)}
                            </span>
                          </div>
                          <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                            <table className="w-full text-left text-xs border-collapse">
                              <thead>
                                <tr className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase text-slate-500">
                                  <th className="p-2.5">Item</th>
                                  <th className="p-2.5 text-right">Qty</th>
                                  <th className="p-2.5 text-right">Unit Price</th>
                                  <th className="p-2.5 text-right">Discount</th>
                                  <th className="p-2.5 text-right">GST %</th>
                                  <th className="p-2.5 text-right">Delivery / Other</th>
                                  <th className="p-2.5 text-right">Final Amount</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                                {(selectedRecQuote.items || []).map((it) => (
                                  <tr key={it.id || it.lineNumber}>
                                    <td className="p-2.5">
                                      <p className="font-bold text-slate-900 dark:text-slate-100">{it.itemName}</p>
                                      {it.description && <p className="text-[11px] text-slate-500">{it.description}</p>}
                                    </td>
                                    <td className="p-2.5 text-right tabular-nums">{it.quantity} {it.unit || ""}</td>
                                    <td className="p-2.5 text-right tabular-nums">{money(it.unitPrice, selectedRecQuote.currency)}</td>
                                    <td className="p-2.5 text-right tabular-nums">{money(it.discount, selectedRecQuote.currency)}</td>
                                    <td className="p-2.5 text-right tabular-nums">{it.gstRate}%</td>
                                    <td className="p-2.5 text-right tabular-nums">
                                      {money(Number(it.deliveryCharges || 0) + Number(it.otherCharges || 0), selectedRecQuote.currency)}
                                    </td>
                                    <td className="p-2.5 text-right font-bold tabular-nums">{money(it.finalAmount, selectedRecQuote.currency)}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      )}

                      {/* Higher-price justification warning */}
                      {isHigherThanLowest && (
                        <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 p-3.5 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2.5">
                          <AlertTriangle size={16} className="mt-0.5 shrink-0 text-amber-600" />
                          <div>
                            <p className="font-bold">Higher-Priced Quotation Selected (+{money(priceDiff, comparison.currency)} above lowest quote)</p>
                            <p className="mt-0.5">
                              The selected quotation ({money(selectedTotal, comparison.currency)}) exceeds the lowest quotation ({money(lowestAmt, comparison.currency)}). You must provide a clear justification (at least 15 characters) explaining why this vendor is recommended.
                            </p>
                          </div>
                        </div>
                      )}

                      <div className="grid grid-cols-1 gap-4">
                        <div>
                          <label className="mb-1.5 block text-xs font-bold text-slate-700 dark:text-slate-300">
                            Recommendation Justification *
                          </label>
                          <textarea
                            rows={3}
                            value={recForm.selectionReason}
                            onChange={(e) =>
                              setRecForm((p) => ({ ...p, selectionReason: e.target.value }))
                            }
                            placeholder={
                              isHigherThanLowest
                                ? "Explain why this higher-priced vendor is justified (faster delivery, extended warranty, exact technical match, etc.)..."
                                : "Explain commercial, technical, delivery, and warranty rationale for recommending this vendor..."
                            }
                            className={areaCls}
                            required
                          />
                        </div>

                        <div>
                          <label className="mb-1.5 block text-xs font-bold text-slate-700 dark:text-slate-300">
                            Comparison Remarks (Optional)
                          </label>
                          <textarea
                            rows={2}
                            value={recForm.comparisonRemarks}
                            onChange={(e) =>
                              setRecForm((p) => ({ ...p, comparisonRemarks: e.target.value }))
                            }
                            placeholder="Additional commercial or technical notes across compared quotes..."
                            className={areaCls}
                          />
                        </div>

                        <div>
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
                      </div>

                      {comparison.supportingDocuments?.length > 0 && (
                        <div className="flex flex-wrap gap-2">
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

                      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 dark:border-slate-800 pt-4">
                        <div className="flex flex-wrap gap-2">
                          <Button type="submit" variant="primary" leftIcon={Save} isLoading={savingRec}>
                            Save Recommendation & Review Summary
                          </Button>
                          {comparison.recommendedQuotationId && (
                            <Button
                              variant="outline"
                              onClick={() => setRecEditing(false)}
                            >
                              Cancel Edit
                            </Button>
                          )}
                        </div>
                        <Button
                          variant="danger"
                          onClick={() => {
                            setModalText("");
                            setModalAction({ type: "cancel" });
                          }}
                        >
                          Cancel Comparison
                        </Button>
                      </div>
                    </form>
                  </section>
                ) : (
                  /* Step 2 & Approver View: Recommendation Summary Card */
                  <section className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-sm space-y-5">
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-3">
                      <div>
                        <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                          Recommendation Summary
                        </h2>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          Review the recommended vendor quotation details, price variance vs lowest quote, and justification before submitting or approving.
                        </p>
                      </div>
                      {isEditable && (
                        <Button
                          variant="outline"
                          onClick={() => setRecEditing(true)}
                        >
                          Edit Recommendation
                        </Button>
                      )}
                    </div>

                    {savedSelectedQuote ? (
                      <>
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4 text-xs">
                          <div className="rounded-xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-3">
                            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Selected Vendor</span>
                            <p className="mt-1 text-sm font-extrabold text-slate-900 dark:text-slate-100">
                              {comparison.recommendedVendor?.name || savedSelectedQuote.vendor?.name}
                            </p>
                            <p className="text-[11px] font-mono text-slate-500">
                              {comparison.recommendedVendor?.vendorCode || savedSelectedQuote.vendor?.vendorCode} • ID: {(comparison.recommendedVendorId || "").slice(0, 8)}
                            </p>
                          </div>
                          <div className="rounded-xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-3">
                            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Quotation Number & Date</span>
                            <p className="mt-1 text-sm font-bold font-mono text-slate-900 dark:text-slate-100">
                              {savedSelectedQuote.quotationNumber}
                            </p>
                            <p className="text-[11px] text-slate-500">Dated {fmtDate(savedSelectedQuote.quotationDate)}</p>
                          </div>
                          <div className="rounded-xl border border-sky-200 dark:border-sky-900/50 bg-sky-50/60 dark:bg-sky-950/20 p-3">
                            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Grand Total (Incl. GST & Charges)</span>
                            <p className="mt-1 text-base font-extrabold text-[#0090B8] tabular-nums">
                              {money(savedSelectedQuote.grandTotal, savedSelectedQuote.currency)}
                            </p>
                            <p className="text-[11px] text-slate-500 tabular-nums">
                              GST: {money(savedSelectedQuote.gstTotal, savedSelectedQuote.currency)}
                            </p>
                          </div>
                          <div className="rounded-xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-3">
                            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Lowest Quote & Price Difference</span>
                            <p className="mt-1 text-sm font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                              Lowest: {lowestAmt > 0 ? money(lowestAmt, comparison.currency) : "-"}
                            </p>
                            <p className={`text-[11px] font-bold tabular-nums ${priceDiff > 0.005 ? "text-amber-600" : "text-emerald-600"}`}>
                              {priceDiff > 0.005
                                ? `+${money(priceDiff, comparison.currency)} difference vs lowest`
                                : "0.00 (Matches Lowest Quote)"}
                            </p>
                          </div>
                          <div className="rounded-xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-3">
                            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Delivery Timeline</span>
                            <p className="mt-1 text-sm font-semibold text-slate-900 dark:text-slate-100">
                              {savedSelectedQuote.deliveryTimeline || "-"}
                            </p>
                          </div>
                          <div className="rounded-xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-3">
                            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Warranty</span>
                            <p className="mt-1 text-sm font-semibold text-slate-900 dark:text-slate-100">
                              {savedSelectedQuote.warranty || "-"}
                            </p>
                          </div>
                          <div className="rounded-xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-3">
                            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Payment Terms</span>
                            <p className="mt-1 text-sm font-semibold text-slate-900 dark:text-slate-100">
                              {savedSelectedQuote.paymentTerms || "-"}
                            </p>
                          </div>
                          <div className="rounded-xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-3">
                            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Quotation PDF</span>
                            {savedSelectedQuote.pdfAvailable ? (
                              <button
                                type="button"
                                onClick={() =>
                                  handleOpenPreview(
                                    `${savedSelectedQuote.vendor?.name} — ${savedSelectedQuote.quotationNumber}`,
                                    savedSelectedQuote.pdfPreviewUrl,
                                    savedSelectedQuote.pdfDownloadUrl,
                                    savedSelectedQuote.pdfOriginalName,
                                  )
                                }
                                className="mt-1 inline-flex items-center gap-1 text-xs font-bold text-[#0090B8] hover:underline cursor-pointer"
                              >
                                <FileText size={13} /> View Uploaded PDF
                              </button>
                            ) : (
                              <p className="mt-1 text-xs text-slate-400">Not attached</p>
                            )}
                          </div>
                        </div>

                        <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-4 space-y-2 text-xs">
                          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Recommendation Justification</p>
                          <p className="text-sm text-slate-800 dark:text-slate-100 whitespace-pre-wrap">
                            {comparison.selectionReason}
                          </p>
                          {comparison.comparisonRemarks && (
                            <p className="pt-1 text-xs text-slate-600 dark:text-slate-300">
                              <span className="font-bold">Comparison Remarks:</span> {comparison.comparisonRemarks}
                            </p>
                          )}
                          {comparison.recommendedBy && (
                            <p className="pt-1 text-[11px] text-slate-500">
                              Recommended by <span className="font-bold">{comparison.recommendedBy}</span> on{" "}
                              {fmtDateTime(comparison.recommendedAt)}
                            </p>
                          )}
                        </div>

                        {/* Recommended Line Items Summary Table */}
                        <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
                          <table className="w-full text-left text-xs border-collapse">
                            <thead>
                              <tr className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase text-slate-500">
                                <th className="p-2.5">Item Name</th>
                                <th className="p-2.5 text-right">Qty</th>
                                <th className="p-2.5 text-right">Unit Price</th>
                                <th className="p-2.5 text-right">Discount</th>
                                <th className="p-2.5 text-right">GST</th>
                                <th className="p-2.5 text-right">Delivery / Other</th>
                                <th className="p-2.5 text-right">Line Total</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                              {(savedSelectedQuote.items || []).map((it) => (
                                <tr key={it.id || it.lineNumber}>
                                  <td className="p-2.5 font-semibold text-slate-900 dark:text-slate-100">
                                    {it.itemName}
                                    {comparison.productRequest?.productCode && (
                                      <span className="ml-2 font-mono text-[11px] text-slate-400">
                                        ({comparison.productRequest.productCode})
                                      </span>
                                    )}
                                  </td>
                                  <td className="p-2.5 text-right tabular-nums">{it.quantity} {it.unit || ""}</td>
                                  <td className="p-2.5 text-right tabular-nums">{money(it.unitPrice, savedSelectedQuote.currency)}</td>
                                  <td className="p-2.5 text-right tabular-nums">{money(it.discount, savedSelectedQuote.currency)}</td>
                                  <td className="p-2.5 text-right tabular-nums">
                                    {it.gstRate}% ({money(it.gstAmount, savedSelectedQuote.currency)})
                                  </td>
                                  <td className="p-2.5 text-right tabular-nums">
                                    {money(Number(it.deliveryCharges || 0) + Number(it.otherCharges || 0), savedSelectedQuote.currency)}
                                  </td>
                                  <td className="p-2.5 text-right font-bold tabular-nums">{money(it.finalAmount, savedSelectedQuote.currency)}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </>
                    ) : (
                      <p className="text-sm text-slate-500">No vendor recommendation saved yet.</p>
                    )}

                    {/* Supporting Documents */}
                    {comparison.supportingDocuments?.length > 0 && (
                      <div className="flex flex-wrap gap-2">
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

                    {/* Action Bar for Case Manager (Editable) & Approvers */}
                    {(isEditable || canActAsApprover) && (
                      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 dark:border-slate-800 pt-4">
                        <div className="flex flex-wrap gap-2">
                          {isEditable && (
                            <>
                              <Button
                                variant="outline"
                                onClick={() => setRecEditing(true)}
                              >
                                Edit Recommendation
                              </Button>
                              <Button
                                variant="primary"
                                leftIcon={Send}
                                onClick={() => {
                                  if ((comparison.vendorCount || 0) < 2) {
                                    notify.error("At least 2 vendor quotations are required before submitting for approval.");
                                    return;
                                  }
                                  if (
                                    !comparison.recommendedVendorId ||
                                    !comparison.recommendedQuotationId ||
                                    String(comparison.selectionReason || "").trim().length < 5
                                  ) {
                                    notify.error("Save a Recommended Vendor and Recommendation Justification before submitting.");
                                    return;
                                  }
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

                        {canActAsApprover && (
                          <div className="flex flex-wrap items-center gap-2">
                            {["PENDING_TEAM_LEAD", "PENDING_MANAGER", "PENDING_FINANCE_HEAD", "PENDING_APPROVAL"].includes(comparison.status) && (
                              <Button variant="outline" onClick={handleStartReview}>
                                Mark Under Review
                              </Button>
                            )}
                            {comparison.status !== "ON_HOLD" && (
                              <Button
                                variant="outline"
                                leftIcon={Clock}
                                onClick={() => {
                                  setModalText("");
                                  setModalAction({ type: "hold" });
                                }}
                              >
                                Hold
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
                              {nextStageRole === "MANAGER"
                                ? "Approve & Forward to Manager"
                                : nextStageRole === "FINANCE_HEAD"
                                  ? "Approve & Forward to Finance Head"
                                  : "Final Approve Comparison"}
                            </Button>
                          </div>
                        )}
                      </div>
                    )}
                  </section>
                )}

                {/* Purchase Order Generation Section */}
                {(comparison.status === "APPROVED" || comparison.status === "PO_GENERATED") && (
                  <section className="rounded-2xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/50 dark:bg-emerald-950/20 p-5 shadow-sm space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <h2 className="text-base font-bold text-emerald-900 dark:text-emerald-200 flex items-center gap-2">
                          <ShoppingCart size={18} /> Purchase Order Integration
                        </h2>
                        <p className="text-xs text-emerald-800 dark:text-emerald-300">
                          {comparison.status === "PO_GENERATED"
                            ? "A Purchase Order has already been generated from this approved quotation comparison."
                            : "Comparison is finally approved! Generate a Purchase Order directly with all approved vendor, item, pricing, tax, delivery, and warranty terms."}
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

                    {savedSelectedQuote && (
                      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2.5 rounded-xl border border-emerald-200/80 dark:border-emerald-900/60 bg-white/80 dark:bg-slate-900/70 p-3 text-[11px]">
                        <div>
                          <span className="text-slate-400 block">Selected Vendor</span>
                          <span className="font-bold text-slate-900 dark:text-slate-100">{comparison.recommendedVendor?.name}</span>
                        </div>
                        <div>
                          <span className="text-slate-400 block">Approved Quotation</span>
                          <span className="font-bold font-mono text-slate-900 dark:text-slate-100">{savedSelectedQuote.quotationNumber}</span>
                        </div>
                        <div>
                          <span className="text-slate-400 block">PR & Product Code</span>
                          <span className="font-bold font-mono text-slate-900 dark:text-slate-100">
                            {comparison.productRequest?.requestNumber} {comparison.productRequest?.productCode ? `(${comparison.productRequest.productCode})` : ""}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-400 block">Delivery & Warranty</span>
                          <span className="font-semibold text-slate-900 dark:text-slate-100">
                            {savedSelectedQuote.deliveryTimeline || "-"} • {savedSelectedQuote.warranty || "-"}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-400 block">Payment Terms</span>
                          <span className="font-semibold text-slate-900 dark:text-slate-100">{savedSelectedQuote.paymentTerms || "-"}</span>
                        </div>
                        <div>
                          <span className="text-slate-400 block">PO Grand Total</span>
                          <span className="font-extrabold text-[#0090B8] tabular-nums">{money(savedSelectedQuote.grandTotal, savedSelectedQuote.currency)}</span>
                        </div>
                      </div>
                    )}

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

                {/* Multi-Stage Sequential Approval Timeline */}
                <section className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-sm space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
                    <h2 className="text-base font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                      <Clock size={17} className="text-[#0090B8]" /> Sequential Approval Workflow & Timeline
                    </h2>
                    <div className="text-xs text-slate-500">
                      {comparison.currentPendingApproverRole ? (
                        <span>
                          Current Pending Approver:{" "}
                          <span className="font-bold text-[#0090B8]">
                            {comparison.assignedApprover ? `${comparison.assignedApprover} — ` : ""}
                            {formatRoleLabel(comparison.currentPendingApproverRole)}
                          </span>
                          {comparison.nextApprovalStage && (
                            <>
                              {" "}• Next Stage:{" "}
                              <span className="font-bold text-slate-700 dark:text-slate-200">
                                {comparison.nextApprovalStage === "FINAL_APPROVAL"
                                  ? "Final Approval"
                                  : formatRoleLabel(comparison.nextApprovalStage)}
                              </span>
                            </>
                          )}
                        </span>
                      ) : (
                        <span>Current Status: <span className="font-bold">{comparison.status}</span></span>
                      )}
                    </div>
                  </div>

                  {/* Submitted by Case Manager + 3 Sequential Stages */}
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-4">
                    <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-3.5 text-xs space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-slate-900 dark:text-slate-100">Submitted (Case Manager)</span>
                        <StatusBadge status={comparison.submittedEvent ? "Submitted" : "Draft"} />
                      </div>
                      <p className="text-slate-600 dark:text-slate-300 font-medium">
                        {comparison.submittedEvent?.submittedBy || comparison.createdBy || "-"}
                      </p>
                      <p className="text-[11px] text-slate-400">
                        {comparison.submittedEvent?.submittedAt ? fmtDateTime(comparison.submittedEvent.submittedAt) : "Not submitted yet"}
                      </p>
                      {comparison.submittedEvent?.remarks && (
                        <p className="text-[11px] text-slate-600 dark:text-slate-400 italic">
                          "{comparison.submittedEvent.remarks}"
                        </p>
                      )}
                    </div>

                    {(comparison.approvalTimeline || []).map((stage) => (
                      <div
                        key={stage.role}
                        className={`rounded-xl border p-3.5 text-xs space-y-1 ${
                          stage.status === "Pending" || stage.status === "Under Review"
                            ? "border-[#0090B8]/50 bg-sky-50/50 dark:bg-sky-950/20"
                            : "border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-slate-900 dark:text-slate-100">
                            Stage {stage.level}: {stage.label}
                          </span>
                          <StatusBadge status={stage.status} />
                        </div>
                        <p className="text-slate-600 dark:text-slate-300 font-medium">
                          {stage.approverName || `Pending ${stage.label}`}
                        </p>
                        <p className="text-[11px] text-slate-400">
                          {stage.decisionAt ? fmtDateTime(stage.decisionAt) : "Awaiting decision"}
                        </p>
                        {stage.remarks && (
                          <p className="text-[11px] text-slate-600 dark:text-slate-400 italic">
                            "{stage.remarks}"
                          </p>
                        )}
                      </div>
                    ))}
                  </div>

                  {/* Detailed Audit & Approval Log */}
                  <div className="space-y-2 pt-2">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                      Approval & Audit Log History
                    </h3>
                    {(comparison.approvalHistory || []).length > 0 ? (
                      <div className="space-y-2">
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
                  </div>
                </section>
              </div>
            );
          })()}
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
            : modalAction?.type === "return" || modalAction?.type === "hold"
              ? "warning"
              : "default"
        }
        title={
          modalAction?.type === "submit"
            ? `Submit ${comparison?.comparisonNumber} for Approval`
            : modalAction?.type === "approve"
              ? `Approve ${comparison?.comparisonNumber}`
              : modalAction?.type === "hold"
                ? `Place ${comparison?.comparisonNumber} On Hold`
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
            ? "All vendor quotations will be locked and routed sequentially through Team Lead -> Manager -> Finance Head approval."
            : modalAction?.type === "approve"
              ? comparison?.nextApprovalStage === "FINAL_APPROVAL"
                ? "Grant final Finance Head approval so a Purchase Order can be generated."
                : `Approve this stage and forward to ${formatRoleLabel(comparison?.nextApprovalStage)} for next review.`
              : modalAction?.type === "hold"
                ? "Temporarily place this quotation comparison on hold with a clear reason."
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
              : modalAction?.type === "hold"
                ? "Place On Hold"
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
              : modalAction?.type === "hold"
                ? "Hold Reason *"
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
