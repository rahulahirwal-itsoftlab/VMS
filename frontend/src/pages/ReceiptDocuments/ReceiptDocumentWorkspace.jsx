import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Navigate, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  AlertTriangle,
  ArrowLeft,
  Building2,
  Check,
  CheckCircle2,
  ChevronDown,
  ClipboardCheck,
  Download,
  Edit3,
  Eye,
  FileText,
  History,
  MapPin,
  Package,
  Paperclip,
  PauseCircle,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Upload,
  Warehouse as WarehouseIcon,
  X,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "../../context/AuthContext";
import { PERMISSIONS, hasPermission, normalizeRoleKey } from "../../config/permissions";
import { isWarehouseAuthenticated } from "../Warehouse/warehouseAuth";
import { getWarehouses } from "../../services/warehouseService";
import {
  ATTACHMENT_CATEGORY_OPTIONS,
  GOODS_CONDITION_OPTIONS,
  approveReceiptDocument,
  cancelReceiptDocument,
  createReceiptDocument,
  deleteReceiptAttachment,
  fetchReceiptAttachmentBlob,
  getEligiblePurchaseOrders,
  getPurchaseOrderReceivingContext,
  getReceiptApprovalConfig,
  getReceiptDocumentById,
  getReceiptInvoiceComparison,
  holdReceiptDocument,
  rejectReceiptDocument,
  retryReceiptInventoryPosting,
  returnReceiptDocument,
  startReceiptReview,
  submitReceiptDocument,
  updateReceiptDocument,
  uploadReceiptAttachments,
} from "../../services/receiptDocumentService";
import StatusBadge from "../../components/common/StatusBadge";
import LoadingSpinner from "../../components/common/LoadingSpinner";

const formatDate = (value, includeTime = false) => {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return includeTime
    ? d.toLocaleString("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
};

const formatCurrency = (val, currency = "INR") => {
  const num = Number(val || 0);
  try {
    return new Intl.NumberFormat("en-IN", {
      style: "currency",
      currency: currency || "INR",
      maximumFractionDigits: 2,
    }).format(num);
  } catch {
    return `${currency || "INR"} ${num.toFixed(2)}`;
  }
};

const toQty = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 1000) / 1000 : 0;
};

const formatWarehouseLocation = (wh) => {
  if (!wh) return "";
  if (wh.location) return wh.location;
  const cityState = [wh.city, wh.state].filter(Boolean).join(", ");
  return cityState || wh.address || "";
};

const extractActiveWarehouses = (whRes) => {
  const rawList = Array.isArray(whRes?.warehouses)
    ? whRes.warehouses
    : Array.isArray(whRes?.data?.warehouses)
      ? whRes.data.warehouses
      : Array.isArray(whRes?.data)
        ? whRes.data
        : Array.isArray(whRes)
          ? whRes
          : [];

  return rawList
    .filter((w) => w && w.id && String(w.status || "").toUpperCase() === "ACTIVE")
    .map((w) => ({
      ...w,
      location: formatWarehouseLocation(w),
    }))
    .sort((a, b) => String(a.name || "").localeCompare(String(b.name || "")));
};

const resolveReceiptApprovalRole = (receipt) => {
  if (!receipt) return "";
  const explicit = normalizeRoleKey(receipt.required_approval_role);
  if (["TEAM_LEAD", "MANAGER", "FINANCE_HEAD"].includes(explicit)) {
    return explicit;
  }
  const currency = String(
    receipt.currency || receipt.purchase_order?.currency || "INR",
  ).toUpperCase();
  if (currency !== "INR") return "FINANCE_HEAD";
  const amount =
    Number(receipt.total_amount || 0) > 0
      ? Number(receipt.total_amount)
      : Number(receipt.purchase_order?.amount || 0);
  if (amount <= 10000) return "TEAM_LEAD";
  if (amount < 100000) return "MANAGER";
  return "FINANCE_HEAD";
};

export default function ReceiptDocumentWorkspace() {
  const { id } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuth();

  const isCreate = !id || id === "new" || id === "create";
  const isEditQuery = searchParams.get("mode") === "edit";
  const isWarehouseRoute = location.pathname.startsWith("/warehouse");
  const baseRoute = isWarehouseRoute ? "/warehouse/receipt-documents" : "/receipt-documents";

  const isWarehouseSession = !user && isWarehouseAuthenticated();
  const roleKey = normalizeRoleKey(user?.role);
  const canManage = isWarehouseSession || hasPermission(user, PERMISSIONS.MANAGE_RECEIPT_DOCUMENTS);
  const canVerifyPermission = hasPermission(user, PERMISSIONS.VERIFY_RECEIPT_DOCUMENTS);

  const [loading, setLoading] = useState(true);
  const [notFoundError, setNotFoundError] = useState("");
  const [saving, setSaving] = useState(false);
  const [eligiblePOs, setEligiblePOs] = useState([]);
  const [warehouses, setWarehouses] = useState([]);
  const [warehousesLoading, setWarehousesLoading] = useState(false);
  const [warehousesError, setWarehousesError] = useState("");
  const [warehouseDropdownOpen, setWarehouseDropdownOpen] = useState(false);
  const [warehouseSearch, setWarehouseSearch] = useState("");
  const warehouseDropdownRef = useRef(null);
  const [approvalConfig, setApprovalConfig] = useState(null);
  const [poContext, setPoContext] = useState(null);
  const [receipt, setReceipt] = useState(null);
  const [invoiceComparison, setInvoiceComparison] = useState(null);

  // Form state
  const [form, setForm] = useState({
    purchaseOrderId: searchParams.get("poId") || "",
    warehouseId: "",
    receiptDate: new Date().toISOString().slice(0, 10),
    receivedBy: "",
    deliveryChallanNo: "",
    vendorInvoiceNo: "",
    deliveryReference: "",
    goodsCondition: "GOOD_CONDITION",
    department: "",
    requestedBy: "",
    remarks: "",
  });
  const [itemsForm, setItemsForm] = useState([]);
  const [queuedUploads, setQueuedUploads] = useState([]);
  const [uploadCategory, setUploadCategory] = useState("DELIVERY_CHALLAN");
  const [uploadingFiles, setUploadingFiles] = useState(false);

  // Modals
  const [previewModal, setPreviewModal] = useState({
    open: false,
    title: "",
    mimeType: "",
    blobUrl: "",
  });
  const [approveModal, setApproveModal] = useState({
    open: false,
    remarks: "",
    items: [],
  });
  const [reasonModal, setReasonModal] = useState({
    open: false,
    mode: "reject", // reject | return | cancel
    reason: "",
    remarks: "",
  });

  const currentReceiptStatus = String(receipt?.status || "").toUpperCase();
  const isEditMode =
    isCreate ||
    (isEditQuery &&
      canManage &&
      (currentReceiptStatus === "DRAFT" ||
        currentReceiptStatus === "RETURNED_FOR_CORRECTION"));

  const fetchActiveWarehouses = useCallback(async () => {
    setWarehousesLoading(true);
    setWarehousesError("");
    try {
      const whRes = await getWarehouses({ status: "ACTIVE", limit: 200 });
      const activeList = extractActiveWarehouses(whRes);
      setWarehouses(activeList);
      return activeList;
    } catch (error) {
      const message =
        error?.response?.data?.message ||
        error?.message ||
        "Failed to load active warehouses.";
      setWarehousesError(message);
      setWarehouses([]);
      return [];
    } finally {
      setWarehousesLoading(false);
    }
  }, []);

  const loadMasterLists = useCallback(async () => {
    try {
      const [pos, , cfg] = await Promise.all([
        getEligiblePurchaseOrders().catch(() => []),
        canManage || isWarehouseSession ? fetchActiveWarehouses() : Promise.resolve([]),
        getReceiptApprovalConfig().catch(() => null),
      ]);
      setEligiblePOs(Array.isArray(pos) ? pos : []);
      setApprovalConfig(cfg);
    } catch {
      // Non-fatal
    }
  }, [canManage, fetchActiveWarehouses, isWarehouseSession]);

  useEffect(() => {
    if (!warehouseDropdownOpen) return undefined;
    const handleOutside = (event) => {
      if (
        warehouseDropdownRef.current &&
        !warehouseDropdownRef.current.contains(event.target)
      ) {
        setWarehouseDropdownOpen(false);
      }
    };
    const handleEsc = (event) => {
      if (event.key === "Escape") {
        setWarehouseDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("keydown", handleEsc);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("keydown", handleEsc);
    };
  }, [warehouseDropdownOpen]);

  const selectedWarehouse = useMemo(() => {
    if (!form.warehouseId) return receipt?.warehouse || null;
    return (
      warehouses.find((w) => w.id === form.warehouseId) ||
      (receipt?.warehouse?.id === form.warehouseId ? receipt.warehouse : null)
    );
  }, [form.warehouseId, warehouses, receipt]);

  const filteredWarehouses = useMemo(() => {
    const q = warehouseSearch.trim().toLowerCase();
    if (!q) return warehouses;
    return warehouses.filter((w) =>
      [w.name, w.code, w.city, w.state, w.address, w.location]
        .filter(Boolean)
        .some((val) => String(val).toLowerCase().includes(q)),
    );
  }, [warehouses, warehouseSearch]);

  const populateFromPoContext = useCallback(
    async (poId, existingReceiptItems = null, excludeId = null) => {
      if (!poId) {
        setPoContext(null);
        setItemsForm([]);
        return;
      }
      try {
        const ctx = await getPurchaseOrderReceivingContext(poId, excludeId);
        setPoContext(ctx);
        setForm((prev) => ({
          ...prev,
          purchaseOrderId: poId,
          department: prev.department || ctx.purchaseOrder?.department || "",
          requestedBy: prev.requestedBy || ctx.purchaseOrder?.requested_by || "",
        }));

        if (existingReceiptItems) {
          const ctxMap = new Map(
            (ctx.items || []).map((ci) => [ci.item_name.toLowerCase(), ci]),
          );
          setItemsForm(
            existingReceiptItems.map((ri) => {
              const ref = ctxMap.get(String(ri.item_name || "").toLowerCase());
              return {
                id: ri.id,
                item_code: ri.item_code || ref?.item_code || "",
                item_name: ri.item_name,
                description: ri.description || ref?.description || "",
                unit: ri.unit || ref?.unit || "PCS",
                ordered_quantity: Number(ri.ordered_quantity ?? ref?.ordered_quantity ?? 0),
                previously_accepted_quantity: ref?.previously_accepted_quantity ?? Number(ri.previously_received_quantity || 0),
                available_to_receive_quantity: ref?.available_to_receive_quantity ?? Number(ri.ordered_quantity || 0),
                received_quantity: Number(ri.received_quantity || 0),
                accepted_quantity: Number(ri.accepted_quantity || 0),
                rejected_quantity: Number(ri.rejected_quantity || 0),
                unit_price: Number(ri.unit_price ?? ref?.unit_price ?? 0),
                gst_amount: Number(ri.gst_amount || 0),
                item_condition: ri.item_condition || "GOOD_CONDITION",
                inspection_remarks: ri.inspection_remarks || "",
                remarks: ri.remarks || "",
              };
            }),
          );
        } else {
          setItemsForm(
            (ctx.items || []).map((ci) => ({
              item_code: ci.item_code || "",
              item_name: ci.item_name,
              description: ci.description || "",
              unit: ci.unit || "PCS",
              ordered_quantity: ci.ordered_quantity,
              previously_accepted_quantity: ci.previously_accepted_quantity,
              available_to_receive_quantity: ci.available_to_receive_quantity,
              received_quantity: ci.available_to_receive_quantity,
              accepted_quantity: ci.available_to_receive_quantity,
              rejected_quantity: 0,
              unit_price: ci.unit_price,
              gst_amount: 0,
              item_condition: "GOOD_CONDITION",
              inspection_remarks: "",
              remarks: "",
            })),
          );
        }
      } catch (error) {
        toast.error(error?.response?.data?.message || "Failed to load PO receiving details.");
      }
    },
    [],
  );

  const loadWorkspace = useCallback(async () => {
    setLoading(true);
    setNotFoundError("");
    try {
      await loadMasterLists();
      if (isCreate) {
        if (!canManage) {
          return;
        }
        const prePoId = searchParams.get("poId");
        const defaultName = user
          ? `${user.first_name || ""} ${user.last_name || ""}`.trim() || user.email
          : "Warehouse Receiver";
        setForm((prev) => ({
          ...prev,
          receivedBy: prev.receivedBy || defaultName,
        }));
        if (prePoId) {
          await populateFromPoContext(prePoId);
        }
      } else {
        const [data, cmp] = await Promise.all([
          getReceiptDocumentById(id),
          getReceiptInvoiceComparison(id).catch(() => null),
        ]);
        setReceipt(data);
        setInvoiceComparison(cmp);
        setForm({
          purchaseOrderId: data.purchase_order_id,
          warehouseId: data.warehouse_id || "",
          receiptDate: data.receipt_date
            ? new Date(data.receipt_date).toISOString().slice(0, 10)
            : new Date().toISOString().slice(0, 10),
          receivedBy: data.received_by || data.receiver_name || "",
          deliveryChallanNo: data.delivery_challan_no || "",
          vendorInvoiceNo: data.vendor_invoice_no || "",
          deliveryReference: data.delivery_reference || "",
          goodsCondition: data.goods_condition || "GOOD_CONDITION",
          department: data.department || "",
          requestedBy: data.requested_by || "",
          remarks: data.remarks || "",
        });
        await populateFromPoContext(data.purchase_order_id, data.items, data.id);
      }
    } catch (error) {
      const msg = error?.response?.data?.message || "Failed to load Receipt Document.";
      if (!isCreate && error?.response?.status === 404) {
        setNotFoundError(msg);
      }
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  }, [canManage, id, isCreate, loadMasterLists, populateFromPoContext, searchParams, user]);

  useEffect(() => {
    loadWorkspace();
  }, [loadWorkspace]);

  const handleItemChange = (index, field, value) => {
    setItemsForm((prev) =>
      prev.map((item, idx) => {
        if (idx !== index) return item;
        const next = { ...item };

        if (field === "item_condition") {
          next.item_condition = value;
          // Damaged / Defective must NEVER auto-accept quantities
          if (value === "DAMAGED" || value === "DEFECTIVE") {
            next.accepted_quantity = 0;
            next.rejected_quantity = toQty(next.received_quantity);
          }
          return next;
        }

        if (["received_quantity", "accepted_quantity", "rejected_quantity"].includes(field)) {
          const val = toQty(value);
          next[field] = val;

          if (field === "received_quantity") {
            if (next.item_condition === "DAMAGED" || next.item_condition === "DEFECTIVE") {
              next.accepted_quantity = 0;
              next.rejected_quantity = val;
            } else if (next.accepted_quantity + next.rejected_quantity > val) {
              next.accepted_quantity = Math.max(0, toQty(val - next.rejected_quantity));
            }
          }
          return next;
        }

        next[field] = value;
        return next;
      }),
    );
  };

  const handleQueueFiles = (e) => {
    const selected = Array.from(e.target.files || []);
    if (selected.length === 0) return;
    setQueuedUploads((prev) => [
      ...prev,
      ...selected.map((file) => ({ category: uploadCategory, file })),
    ]);
    e.target.value = "";
  };

  const handleRemoveQueuedFile = (idx) => {
    setQueuedUploads((prev) => prev.filter((_, i) => i !== idx));
  };

  const uploadQueuedForReceipt = async (receiptId) => {
    if (queuedUploads.length === 0) return;
    const grouped = queuedUploads.reduce((acc, entry) => {
      acc[entry.category] = acc[entry.category] || [];
      acc[entry.category].push(entry.file);
      return acc;
    }, {});

    for (const [cat, files] of Object.entries(grouped)) {
      await uploadReceiptAttachments(receiptId, cat, files);
    }
    setQueuedUploads([]);
  };

  const handleDirectUploadAttachments = async (e) => {
    const selected = Array.from(e.target.files || []);
    e.target.value = "";
    if (!id || isCreate || selected.length === 0) return;
    setUploadingFiles(true);
    try {
      await uploadReceiptAttachments(id, uploadCategory, selected);
      toast.success(`Uploaded ${selected.length} document(s) cleanly.`);
      await loadWorkspace();
    } catch (error) {
      toast.error(error?.response?.data?.message || "Attachment upload failed.");
    } finally {
      setUploadingFiles(false);
    }
  };

  const handleSave = async (submitAfterSave = false) => {
    if (!form.purchaseOrderId) {
      toast.error("Please select an approved Purchase Order.");
      return;
    }
    if (!form.warehouseId) {
      toast.error(
        submitAfterSave
          ? "Please select a Receiving Warehouse before submitting."
          : "Please select a Receiving Warehouse before creating or saving the Receipt Document.",
      );
      return;
    }

    setSaving(true);
    try {
      const payload = {
        purchaseOrderId: form.purchaseOrderId,
        warehouseId: form.warehouseId || undefined,
        receiptDate: form.receiptDate || undefined,
        receivedBy: form.receivedBy || undefined,
        deliveryChallanNo: form.deliveryChallanNo || undefined,
        vendorInvoiceNo: form.vendorInvoiceNo || undefined,
        deliveryReference: form.deliveryReference || undefined,
        goodsCondition: form.goodsCondition,
        department: form.department || undefined,
        requestedBy: form.requestedBy || undefined,
        remarks: form.remarks || undefined,
        submitImmediately: false,
        items: itemsForm.map((i) => ({
          ...(i.id ? { id: i.id } : {}),
          item_code: i.item_code || undefined,
          item_name: i.item_name,
          description: i.description || undefined,
          unit: i.unit || "PCS",
          ordered_quantity: toQty(i.ordered_quantity),
          received_quantity: toQty(i.received_quantity),
          accepted_quantity: toQty(i.accepted_quantity),
          rejected_quantity: toQty(i.rejected_quantity),
          unit_price: Number(i.unit_price || 0),
          gst_amount: Number(i.gst_amount || 0),
          item_condition: i.item_condition || "GOOD_CONDITION",
          inspection_remarks: i.inspection_remarks || undefined,
          remarks: i.remarks || undefined,
        })),
      };

      let saved;
      if (isCreate) {
        saved = await createReceiptDocument(payload);
      } else {
        saved = await updateReceiptDocument(id, payload);
      }

      if (queuedUploads.length > 0 && saved?.id) {
        await uploadQueuedForReceipt(saved.id);
      }

      if (submitAfterSave && saved?.id) {
        await submitReceiptDocument(saved.id);
        toast.success("Receipt Document saved and submitted for verification.");
      } else {
        toast.success("Receipt Document saved as draft.");
      }

      if (isCreate && saved?.id) {
        navigate(`${baseRoute}/${saved.id}`, { replace: true });
      } else {
        setSearchParams({});
        await loadWorkspace();
      }
    } catch (error) {
      toast.error(error?.response?.data?.message || "Failed to save Receipt Document.");
    } finally {
      setSaving(false);
    }
  };

  const handleOpenPreview = async (attachment) => {
    try {
      const blob = await fetchReceiptAttachmentBlob(receipt.id, attachment.id, true);
      const url = window.URL.createObjectURL(blob);
      setPreviewModal({
        open: true,
        title: attachment.original_file_name,
        mimeType: attachment.mime_type,
        blobUrl: url,
      });
    } catch (error) {
      toast.error(error?.response?.data?.message || "Unable to preview document.");
    }
  };

  const handleDownloadAttachment = async (attachment) => {
    try {
      const blob = await fetchReceiptAttachmentBlob(receipt.id, attachment.id, false);
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = attachment.original_file_name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
    } catch (error) {
      toast.error(error?.response?.data?.message || "Unable to download document.");
    }
  };

  const handleDeleteAttachment = async (attachmentId) => {
    try {
      await deleteReceiptAttachment(receipt.id, attachmentId);
      toast.success("Attachment removed.");
      await loadWorkspace();
    } catch (error) {
      toast.error(error?.response?.data?.message || "Failed to remove attachment.");
    }
  };

  const requiredApprovalRole = resolveReceiptApprovalRole(receipt);
  const receiptStatusUpper = String(receipt?.status || "").toUpperCase();
  const isVerifiableStatus = [
    "SUBMITTED",
    "PENDING_VERIFICATION",
    "UNDER_REVIEW",
    "ON_HOLD",
    "HOLD",
  ].includes(receiptStatusUpper);

  const canCurrentUserVerify = Boolean(
    receipt &&
      canVerifyPermission &&
      !isWarehouseSession &&
      isVerifiableStatus &&
      (roleKey === "SUPER_ADMIN" ||
        ((!requiredApprovalRole || requiredApprovalRole === roleKey) &&
          !(
            user?.id &&
            (receipt.created_by_id === user.id || receipt.submitted_by_id === user.id)
          ))),
  );

  const openApproveModal = () => {
    setApproveModal({
      open: true,
      remarks: "",
      items: (receipt?.items || []).map((i) => ({
        id: i.id,
        item_name: i.item_name,
        ordered_quantity: Number(i.ordered_quantity || 0),
        received_quantity: Number(i.received_quantity || 0),
        accepted_quantity:
          i.item_condition === "DAMAGED" || i.item_condition === "DEFECTIVE"
            ? Number(i.accepted_quantity || 0)
            : Number(i.accepted_quantity || i.received_quantity || 0),
        rejected_quantity: Number(i.rejected_quantity || 0),
        item_condition: i.item_condition || "GOOD_CONDITION",
        inspection_remarks: i.inspection_remarks || "",
      })),
    });
  };

  const handleConfirmApprove = async () => {
    setSaving(true);
    try {
      const updated = await approveReceiptDocument(receipt.id, {
        remarks: approveModal.remarks || undefined,
        items: approveModal.items.map((i) => ({
          id: i.id,
          item_name: i.item_name,
          accepted_quantity: toQty(i.accepted_quantity),
          rejected_quantity: toQty(i.rejected_quantity),
          item_condition: i.item_condition,
          inspection_remarks: i.inspection_remarks || undefined,
        })),
      });
      setApproveModal({ open: false, remarks: "", items: [] });
      if (updated?.inventory_posting_status === "FAILED") {
        toast.error(
          `Receipt approved, but inventory posting failed: ${updated.inventory_error || "Check warehouse config."}`,
        );
      } else {
        toast.success("Receipt verified & Warehouse inventory updated.");
      }
      await loadWorkspace();
    } catch (error) {
      toast.error(error?.response?.data?.message || "Verification approval failed.");
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmReasonAction = async () => {
    if (!reasonModal.reason.trim() && reasonModal.mode !== "cancel") {
      toast.error("Please provide a reason.");
      return;
    }
    setSaving(true);
    try {
      if (reasonModal.mode === "reject") {
        await rejectReceiptDocument(receipt.id, {
          reason: reasonModal.reason.trim(),
          remarks: reasonModal.remarks || undefined,
        });
        toast.success("Receipt Document rejected.");
      } else if (reasonModal.mode === "hold") {
        await holdReceiptDocument(receipt.id, {
          reason: reasonModal.reason.trim(),
          remarks: reasonModal.remarks || undefined,
        });
        toast.success("Receipt Document placed on hold.");
      } else if (reasonModal.mode === "return") {
        await returnReceiptDocument(receipt.id, {
          reason: reasonModal.reason.trim(),
          remarks: reasonModal.remarks || undefined,
        });
        toast.success("Receipt Document returned for correction.");
      } else {
        await cancelReceiptDocument(receipt.id, {
          reason: reasonModal.reason.trim() || "Cancelled by operator",
        });
        toast.success("Receipt Document cancelled.");
      }
      setReasonModal({ open: false, mode: "reject", reason: "", remarks: "" });
      await loadWorkspace();
    } catch (error) {
      toast.error(error?.response?.data?.message || "Action failed.");
    } finally {
      setSaving(false);
    }
  };

  const handleRetryInventory = async () => {
    setSaving(true);
    try {
      await retryReceiptInventoryPosting(receipt.id);
      toast.success("Warehouse inventory posting succeeded.");
      await loadWorkspace();
    } catch (error) {
      toast.error(error?.response?.data?.message || "Retry inventory posting failed.");
    } finally {
      setSaving(false);
    }
  };

  if (isCreate && !canManage) {
    return <Navigate to="/403" replace />;
  }

  if (loading) {
    return (
      <div className="flex h-80 items-center justify-center">
        <LoadingSpinner label="Loading Receipt Document workspace..." />
      </div>
    );
  }

  if (!isCreate && notFoundError) {
    return (
      <div className="mx-auto max-w-lg rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center shadow-xs space-y-4">
        <AlertTriangle className="mx-auto h-10 w-10 text-amber-500" />
        <h2 className="text-lg font-bold text-slate-900 dark:text-white">
          Receipt Document Not Found
        </h2>
        <p className="text-xs text-slate-500 dark:text-slate-400">{notFoundError}</p>
        <button
          type="button"
          onClick={() => navigate(baseRoute)}
          className="inline-flex items-center gap-2 rounded-xl bg-[#0090B8] px-4 py-2 text-xs font-semibold text-white hover:brightness-110 cursor-pointer"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to Receipt Documents
        </button>
      </div>
    );
  }

  const poDetails = poContext?.purchaseOrder || receipt?.purchase_order;
  const vendorDetails = poContext?.vendor || receipt?.vendor;
  const receiptStatus = String(receipt?.status || "DRAFT").toUpperCase();
  const editableStatus = ["DRAFT", "RETURNED_FOR_CORRECTION"].includes(receiptStatus);

  return (
    <div className="space-y-6 pb-10">
      {/* Top Header */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-start gap-3">
          <button
            type="button"
            onClick={() => navigate(baseRoute)}
            className="mt-0.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-2 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-2xl font-bold text-slate-900 dark:text-white">
                {isCreate
                  ? "Create Receipt Document"
                  : receipt?.grn_number || "Receipt Document"}
              </h1>
              {!isCreate && receipt && <StatusBadge status={receipt.status} />}
              {!isCreate && receipt?.inventory_posting_status === "POSTED" && (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 border border-emerald-500/20 px-2.5 py-1 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                  <CheckCircle2 className="h-3.5 w-3.5" /> Inventory Posted
                </span>
              )}
              {!isCreate && receipt?.inventory_posting_status === "FAILED" && (
                <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/10 border border-rose-500/20 px-2.5 py-1 text-xs font-semibold text-rose-600 dark:text-rose-400">
                  <ShieldAlert className="h-3.5 w-3.5" /> Inventory Failed
                </span>
              )}
            </div>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              {isCreate
                ? "Select an approved Purchase Order to log delivery quantities, inspection status, supporting documents, and submit for verification."
                : `PO ${poDetails?.po_number || "—"} • Warehouse ${receipt?.warehouse?.name || "Unassigned"} • Workflow Role: ${receipt?.required_approval_role || "Standard"}`}
            </p>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="flex flex-wrap items-center gap-2">
          {isEditMode ? (
            <>
              <button
                type="button"
                disabled={saving}
                onClick={() => handleSave(false)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
              >
                <Save className="h-4 w-4" />
                Save as Draft
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => handleSave(true)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#0090B8] to-sky-500 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:brightness-110 disabled:opacity-50 cursor-pointer"
              >
                <Send className="h-4 w-4" />
                Submit for Verification
              </button>
              {!isCreate && (
                <button
                  type="button"
                  onClick={() => setSearchParams({})}
                  className="rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-semibold text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Cancel Edit
                </button>
              )}
            </>
          ) : (
            <>
              {editableStatus && canManage && (
                <>
                  <button
                    type="button"
                    onClick={() => setSearchParams({ mode: "edit" })}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 cursor-pointer"
                  >
                    <Edit3 className="h-4 w-4" /> Edit
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={async () => {
                      setSaving(true);
                      try {
                        await submitReceiptDocument(receipt.id);
                        toast.success("Submitted for verification.");
                        await loadWorkspace();
                      } catch (err) {
                        toast.error(err?.response?.data?.message || "Submit failed.");
                      } finally {
                        setSaving(false);
                      }
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#0090B8] px-3.5 py-2 text-xs font-semibold text-white hover:brightness-110 cursor-pointer"
                  >
                    <Send className="h-4 w-4" /> Submit for Verification
                  </button>
                </>
              )}

              {!canCurrentUserVerify && isVerifiableStatus && requiredApprovalRole && (
                <span
                  data-testid="receipt-awaiting-role-badge"
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 px-3 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300"
                >
                  Awaiting verification by {requiredApprovalRole.replaceAll("_", " ")}
                </span>
              )}

              {canCurrentUserVerify && (
                <>
                  {(receiptStatus === "SUBMITTED" || receiptStatus === "PENDING_VERIFICATION") && (
                    <button
                      type="button"
                      disabled={saving}
                      onClick={async () => {
                        setSaving(true);
                        try {
                          await startReceiptReview(receipt.id);
                          toast.success("Marked Under Review.");
                          await loadWorkspace();
                        } catch (err) {
                          toast.error(err?.response?.data?.message || "Failed to start review.");
                        } finally {
                          setSaving(false);
                        }
                      }}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-200 dark:border-indigo-800 bg-indigo-50 dark:bg-indigo-950/30 px-3.5 py-2 text-xs font-semibold text-indigo-700 dark:text-indigo-300 cursor-pointer"
                    >
                      <ClipboardCheck className="h-4 w-4" /> Start Review
                    </button>
                  )}
                  <button
                    type="button"
                    data-testid="receipt-approve-btn"
                    onClick={openApproveModal}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer"
                  >
                    <ShieldCheck className="h-4 w-4" /> Approve
                  </button>
                  {receiptStatus !== "ON_HOLD" && receiptStatus !== "HOLD" && (
                    <button
                      type="button"
                      data-testid="receipt-hold-btn"
                      onClick={() =>
                        setReasonModal({ open: true, mode: "hold", reason: "", remarks: "" })
                      }
                      className="inline-flex items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 dark:bg-amber-950/30 px-3.5 py-2 text-xs font-semibold text-amber-700 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-950/50 cursor-pointer"
                    >
                      <PauseCircle className="h-4 w-4" /> Hold
                    </button>
                  )}
                  <button
                    type="button"
                    data-testid="receipt-return-btn"
                    onClick={() =>
                      setReasonModal({ open: true, mode: "return", reason: "", remarks: "" })
                    }
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 cursor-pointer"
                  >
                    <RotateCcw className="h-4 w-4" /> Return
                  </button>
                  <button
                    type="button"
                    data-testid="receipt-reject-btn"
                    onClick={() =>
                      setReasonModal({ open: true, mode: "reject", reason: "", remarks: "" })
                    }
                    className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-rose-700 cursor-pointer"
                  >
                    <XCircle className="h-4 w-4" /> Reject
                  </button>
                </>
              )}

              {receipt?.inventory_posting_status === "FAILED" && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleRetryInventory}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-rose-700 cursor-pointer"
                >
                  <RefreshCw className="h-4 w-4" /> Retry Inventory Posting
                </button>
              )}

              {!isCreate &&
                canManage &&
                !["ACCEPTED", "PARTIALLY_ACCEPTED", "CANCELLED"].includes(receiptStatus) && (
                  <button
                    type="button"
                    onClick={() =>
                      setReasonModal({ open: true, mode: "cancel", reason: "", remarks: "" })
                    }
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-semibold text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    Cancel
                  </button>
                )}
            </>
          )}
        </div>
      </div>

      {/* Inventory Failure Alert Banner */}
      {!isCreate && receipt?.inventory_posting_status === "FAILED" && (
        <div className="rounded-2xl border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/30 p-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <ShieldAlert className="h-5 w-5 text-rose-600 shrink-0 mt-0.5" />
            <div className="text-xs">
              <p className="font-bold text-rose-800 dark:text-rose-200">
                Warehouse Inventory Posting Failed
              </p>
              <p className="text-rose-700 dark:text-rose-300 mt-0.5">
                {receipt.inventory_error || "Stock inward could not be completed. Click Retry Inventory Posting to recover safely without duplicate entries."}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={handleRetryInventory}
            className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-700 cursor-pointer shrink-0"
          >
            Retry Posting
          </button>
        </div>
      )}

      {/* Approval Tier Workflow Info Banner */}
      {approvalConfig?.tiers && (
        <div className="rounded-2xl border border-sky-200/80 dark:border-sky-900/40 bg-sky-50/50 dark:bg-sky-950/20 px-4 py-3 text-xs text-slate-600 dark:text-slate-300 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-[#0090B8]" />
            <span>
              <strong>VMS Verification Workflow:</strong> Receipts require approval before Warehouse stock is updated.
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            {approvalConfig.tiers.map((tier) => (
              <span
                key={tier.role}
                className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold border ${
                  receipt?.required_approval_role === tier.role
                    ? "border-[#0090B8] bg-[#0090B8]/10 text-[#0090B8] dark:text-[#00E5FF]"
                    : "border-slate-200 dark:border-slate-700 text-slate-500"
                }`}
              >
                {tier.label}: {tier.description}
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Section A & C: Purchase Order & Vendor Details */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-xs space-y-4">
          <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <FileText className="h-4 w-4 text-[#0090B8]" />
              Section A — Purchase Order Details
            </h2>
          </div>

          {isCreate && (
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                Select Approved Purchase Order *
              </label>
              <select
                value={form.purchaseOrderId}
                onChange={(e) => populateFromPoContext(e.target.value)}
                className="h-10 w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-xs font-medium text-slate-800 dark:text-slate-100 focus:border-[#0090B8] focus:outline-none"
              >
                <option value="">-- Choose Purchase Order --</option>
                {eligiblePOs.map((po) => (
                  <option key={po.id} value={po.id}>
                    {po.po_number} — {po.vendor?.name || "Vendor"} (Remaining:{" "}
                    {po.summary?.totalRemaining ?? 0} | {formatCurrency(po.amount, po.currency)})
                  </option>
                ))}
              </select>
            </div>
          )}

          {poDetails ? (
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <span className="text-slate-400 block">PO Number</span>
                <span className="font-semibold text-slate-900 dark:text-white">
                  {poDetails.po_number}
                </span>
              </div>
              <div>
                <span className="text-slate-400 block">PO Date</span>
                <span className="font-medium text-slate-700 dark:text-slate-200">
                  {formatDate(poDetails.order_date)}
                </span>
              </div>
              <div>
                <span className="text-slate-400 block">Department</span>
                <span className="font-medium text-slate-700 dark:text-slate-200">
                  {poDetails.department || form.department || "—"}
                </span>
              </div>
              <div>
                <span className="text-slate-400 block">Requested By</span>
                <span className="font-medium text-slate-700 dark:text-slate-200">
                  {poDetails.requested_by || poDetails.requester || form.requestedBy || "—"}
                </span>
              </div>
              <div>
                <span className="text-slate-400 block">Expected Delivery</span>
                <span className="font-medium text-slate-700 dark:text-slate-200">
                  {formatDate(poDetails.expected_delivery_date)}
                </span>
              </div>
              <div>
                <span className="text-slate-400 block">PO Total Amount</span>
                <span className="font-bold text-slate-900 dark:text-white">
                  {formatCurrency(poDetails.amount, poDetails.currency)}
                </span>
              </div>
            </div>
          ) : (
            <p className="text-xs text-slate-400">
              Select a Purchase Order above to auto-populate PO, Vendor, and line item details.
            </p>
          )}
        </div>

        {/* Vendor Card */}
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-xs space-y-4">
          <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Building2 className="h-4 w-4 text-[#0090B8]" />
              Vendor Information
            </h2>
          </div>

          {vendorDetails ? (
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <span className="text-slate-400 block">Vendor Name</span>
                <span className="font-semibold text-slate-900 dark:text-white">
                  {vendorDetails.name}
                </span>
              </div>
              <div>
                <span className="text-slate-400 block">Vendor ID / Code</span>
                <span className="font-medium text-slate-700 dark:text-slate-200">
                  {vendorDetails.vendor_code || "—"}
                </span>
              </div>
              <div>
                <span className="text-slate-400 block">GSTIN</span>
                <span className="font-medium text-slate-700 dark:text-slate-200">
                  {vendorDetails.gst_number || "—"}
                </span>
              </div>
              <div>
                <span className="text-slate-400 block">Contact</span>
                <span className="font-medium text-slate-700 dark:text-slate-200">
                  {vendorDetails.phone || vendorDetails.email || "—"}
                </span>
              </div>
              <div className="col-span-2">
                <span className="text-slate-400 block">Vendor Address</span>
                <span className="font-medium text-slate-700 dark:text-slate-200">
                  {vendorDetails.address || "—"}
                </span>
              </div>
            </div>
          ) : (
            <p className="text-xs text-slate-400">Vendor information populates automatically from PO.</p>
          )}
        </div>
      </div>

      {/* Section B: Goods Receipt Details */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-xs space-y-4">
        <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
          <WarehouseIcon className="h-4 w-4 text-[#0090B8]" />
          Section B — Goods Receipt & Warehouse Details
        </h2>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4 text-xs">
          <div>
            <label className="mb-1 block font-semibold text-slate-500 dark:text-slate-400">
              Receipt Number
            </label>
            <input
              type="text"
              disabled
              value={receipt?.grn_number || "Auto-generated on Save"}
              className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800/60 px-3 text-slate-600 dark:text-slate-300"
            />
          </div>

          <div>
            <label className="mb-1 block font-semibold text-slate-600 dark:text-slate-300">
              Receipt Date *
            </label>
            <input
              type="date"
              disabled={!isEditMode}
              value={form.receiptDate}
              onChange={(e) => setForm((p) => ({ ...p, receiptDate: e.target.value }))}
              className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-slate-800 dark:text-slate-100 disabled:opacity-70"
            />
          </div>

          <div ref={warehouseDropdownRef} className="relative">
            <label className="mb-1 block font-semibold text-slate-600 dark:text-slate-300">
              Receiving Warehouse *
            </label>
            <button
              type="button"
              data-testid="receiving-warehouse-trigger"
              aria-haspopup="listbox"
              aria-expanded={warehouseDropdownOpen}
              disabled={!isEditMode}
              onClick={() => {
                if (!isEditMode) return;
                setWarehouseDropdownOpen((prev) => !prev);
              }}
              className="flex h-9 w-full items-center justify-between gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-left text-slate-800 dark:text-slate-100 disabled:cursor-not-allowed disabled:opacity-70 focus:border-[#0090B8] focus:outline-none"
            >
              <span
                className={`truncate ${
                  selectedWarehouse
                    ? "font-medium text-slate-800 dark:text-slate-100"
                    : "text-slate-400 dark:text-slate-500"
                }`}
              >
                {warehousesLoading && !selectedWarehouse
                  ? "Loading active warehouses..."
                  : selectedWarehouse
                    ? `${selectedWarehouse.name}${selectedWarehouse.code ? ` (${selectedWarehouse.code})` : ""}`
                    : "-- Select Warehouse --"}
              </span>
              <ChevronDown
                className={`h-4 w-4 shrink-0 text-slate-400 transition-transform ${
                  warehouseDropdownOpen ? "rotate-180" : ""
                }`}
              />
            </button>

            {selectedWarehouse && (
              <p
                data-testid="receiving-warehouse-selected-meta"
                className="mt-1 flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400 truncate"
              >
                <MapPin className="h-3 w-3 shrink-0 text-[#0090B8]" />
                <span className="truncate">
                  {formatWarehouseLocation(selectedWarehouse) || "Active Receiving Location"}
                </span>
              </p>
            )}

            {warehousesError && (
              <div
                data-testid="receiving-warehouse-error"
                className="mt-1 flex items-center justify-between gap-2 rounded-md border border-rose-200 bg-rose-50 px-2 py-1 text-[11px] text-rose-700 dark:border-rose-800/60 dark:bg-rose-950/30 dark:text-rose-300"
              >
                <span className="truncate">{warehousesError}</span>
                {isEditMode && (
                  <button
                    type="button"
                    onClick={fetchActiveWarehouses}
                    className="shrink-0 font-semibold underline hover:no-underline cursor-pointer"
                  >
                    Retry
                  </button>
                )}
              </div>
            )}

            {warehouseDropdownOpen && isEditMode && (
              <div
                data-testid="receiving-warehouse-menu"
                role="listbox"
                aria-label="Receiving Warehouse Options"
                className="absolute left-0 right-0 z-50 mt-1 rounded-xl border border-slate-200 bg-white p-2 shadow-xl dark:border-slate-700 dark:bg-slate-900"
              >
                <div className="relative mb-2">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    data-testid="receiving-warehouse-search"
                    autoFocus
                    value={warehouseSearch}
                    onChange={(e) => setWarehouseSearch(e.target.value)}
                    placeholder="Search warehouse name or location..."
                    className="h-8 w-full rounded-lg border border-slate-200 bg-slate-50 pl-8 pr-7 text-xs text-slate-800 focus:border-[#0090B8] focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  />
                  {warehouseSearch && (
                    <button
                      type="button"
                      onClick={() => setWarehouseSearch("")}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  )}
                </div>

                <div className="max-h-56 overflow-y-auto space-y-0.5">
                  {warehousesLoading ? (
                    <div className="px-2.5 py-3 text-center text-xs text-slate-500 dark:text-slate-400">
                      Loading active warehouses...
                    </div>
                  ) : warehousesError ? (
                    <div className="px-2.5 py-3 text-center text-xs text-rose-600 dark:text-rose-400">
                      {warehousesError}
                    </div>
                  ) : warehouses.length === 0 ? (
                    <div className="px-2.5 py-3 text-center text-xs text-slate-500 dark:text-slate-400">
                      No active warehouses available
                    </div>
                  ) : filteredWarehouses.length === 0 ? (
                    <div className="px-2.5 py-3 text-center text-xs text-slate-500 dark:text-slate-400">
                      No matching warehouses found for "{warehouseSearch}".
                    </div>
                  ) : (
                    filteredWarehouses.map((w) => {
                      const isSelected = w.id === form.warehouseId;
                      const loc = formatWarehouseLocation(w);
                      return (
                        <button
                          key={w.id}
                          type="button"
                          role="option"
                          aria-selected={isSelected}
                          data-testid={`warehouse-option-${w.code || w.id}`}
                          onClick={() => {
                            setForm((p) => ({ ...p, warehouseId: w.id }));
                            setWarehouseDropdownOpen(false);
                            setWarehouseSearch("");
                          }}
                          className={`flex w-full items-start justify-between gap-2 rounded-lg px-2.5 py-2 text-left transition cursor-pointer ${
                            isSelected
                              ? "bg-sky-50 text-[#0090B8] dark:bg-sky-950/40 dark:text-[#00E5FF]"
                              : "text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 font-semibold truncate">
                              <span className="truncate">{w.name}</span>
                              {w.code && (
                                <span className="shrink-0 text-[10px] font-mono text-slate-400">
                                  ({w.code})
                                </span>
                              )}
                            </div>
                            {loc && (
                              <div className="mt-0.5 flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400 truncate">
                                <MapPin className="h-3 w-3 shrink-0" />
                                <span className="truncate">{loc}</span>
                              </div>
                            )}
                          </div>
                          <div className="flex shrink-0 items-center gap-1.5 pt-0.5">
                            <span className="rounded bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                              ACTIVE
                            </span>
                            {isSelected && <Check className="h-3.5 w-3.5 text-[#0090B8]" />}
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            )}
          </div>

          <div>
            <label className="mb-1 block font-semibold text-slate-600 dark:text-slate-300">
              Received By *
            </label>
            <input
              type="text"
              disabled={!isEditMode}
              value={form.receivedBy}
              onChange={(e) => setForm((p) => ({ ...p, receivedBy: e.target.value }))}
              placeholder="Receiver name"
              className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-slate-800 dark:text-slate-100 disabled:opacity-70"
            />
          </div>

          <div>
            <label className="mb-1 block font-semibold text-slate-600 dark:text-slate-300">
              Delivery Challan Number
            </label>
            <input
              type="text"
              disabled={!isEditMode}
              value={form.deliveryChallanNo}
              onChange={(e) => setForm((p) => ({ ...p, deliveryChallanNo: e.target.value }))}
              placeholder="e.g. DC-2026-0041"
              className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-slate-800 dark:text-slate-100 disabled:opacity-70"
            />
          </div>

          <div>
            <label className="mb-1 block font-semibold text-slate-600 dark:text-slate-300">
              Vendor Invoice Number (Optional)
            </label>
            <input
              type="text"
              disabled={!isEditMode}
              value={form.vendorInvoiceNo}
              onChange={(e) => setForm((p) => ({ ...p, vendorInvoiceNo: e.target.value }))}
              placeholder="e.g. INV-8821"
              className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-slate-800 dark:text-slate-100 disabled:opacity-70"
            />
          </div>

          <div>
            <label className="mb-1 block font-semibold text-slate-600 dark:text-slate-300">
              Delivery Reference
            </label>
            <input
              type="text"
              disabled={!isEditMode}
              value={form.deliveryReference}
              onChange={(e) => setForm((p) => ({ ...p, deliveryReference: e.target.value }))}
              placeholder="AWB / Vehicle / Courier"
              className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-slate-800 dark:text-slate-100 disabled:opacity-70"
            />
          </div>

          <div>
            <label className="mb-1 block font-semibold text-slate-600 dark:text-slate-300">
              Overall Goods Condition
            </label>
            <select
              disabled={!isEditMode}
              value={form.goodsCondition}
              onChange={(e) => setForm((p) => ({ ...p, goodsCondition: e.target.value }))}
              className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-slate-800 dark:text-slate-100 disabled:opacity-70"
            >
              {GOODS_CONDITION_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="sm:col-span-2 lg:col-span-4">
            <label className="mb-1 block font-semibold text-slate-600 dark:text-slate-300">
              General Remarks
            </label>
            <textarea
              rows={2}
              disabled={!isEditMode}
              value={form.remarks}
              onChange={(e) => setForm((p) => ({ ...p, remarks: e.target.value }))}
              placeholder="Receiving remarks, seal status, packaging condition..."
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 p-2.5 text-slate-800 dark:text-slate-100 disabled:opacity-70"
            />
          </div>
        </div>
      </div>

      {/* Section C & D: Item-Wise Receiving & Goods Inspection */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
          <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Package className="h-4 w-4 text-[#0090B8]" />
            Section C & D — Item-Wise Receiving Quantities & Inspection
          </h2>
          <span className="text-[11px] text-slate-500">
            Accepted + Rejected cannot exceed Received Quantity; Damaged/Defective goods require explicit inspection remarks.
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[1050px] text-left text-xs">
            <thead className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 text-[11px] font-bold uppercase text-slate-500">
              <tr>
                <th className="px-3 py-2.5">Item</th>
                <th className="px-3 py-2.5 text-right">Ordered</th>
                <th className="px-3 py-2.5 text-right">Prev. Accepted</th>
                <th className="px-3 py-2.5 text-right">Remaining</th>
                <th className="px-3 py-2.5 text-right">Received *</th>
                <th className="px-3 py-2.5 text-right">Accepted</th>
                <th className="px-3 py-2.5 text-right">Rejected</th>
                <th className="px-3 py-2.5 text-right">Pending</th>
                <th className="px-3 py-2.5">Condition</th>
                <th className="px-3 py-2.5">Inspection Remarks</th>
                <th className="px-3 py-2.5 text-right">Line Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {itemsForm.length === 0 ? (
                <tr>
                  <td colSpan={11} className="py-8 text-center text-slate-400">
                    Select a Purchase Order to populate line items.
                  </td>
                </tr>
              ) : (
                itemsForm.map((item, idx) => {
                  const pending = Math.max(
                    0,
                    toQty(item.received_quantity - item.accepted_quantity - item.rejected_quantity),
                  );
                  const lineTotal =
                    (item.accepted_quantity > 0 ? item.accepted_quantity : item.received_quantity) *
                    Number(item.unit_price || 0);
                  const isDamaged =
                    item.item_condition === "DAMAGED" || item.item_condition === "DEFECTIVE";

                  return (
                    <tr key={`${item.item_name}-${idx}`}>
                      <td className="px-3 py-2.5">
                        <div className="font-semibold text-slate-900 dark:text-white">
                          {item.item_name}
                        </div>
                        <div className="text-[11px] text-slate-400">
                          {item.item_code || "—"} • {item.unit} • {formatCurrency(item.unit_price, poDetails?.currency)}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-right font-medium">{item.ordered_quantity}</td>
                      <td className="px-3 py-2.5 text-right text-slate-500">
                        {item.previously_accepted_quantity}
                      </td>
                      <td className="px-3 py-2.5 text-right font-semibold text-sky-600">
                        {item.available_to_receive_quantity}
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        {isEditMode ? (
                          <input
                            type="number"
                            min="0"
                            step="any"
                            max={item.available_to_receive_quantity}
                            value={item.received_quantity}
                            onChange={(e) => handleItemChange(idx, "received_quantity", e.target.value)}
                            className="h-8 w-20 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 text-right font-semibold"
                          />
                        ) : (
                          <span className="font-semibold">{item.received_quantity}</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right text-emerald-600 font-semibold">
                        {isEditMode ? (
                          <input
                            type="number"
                            min="0"
                            step="any"
                            max={item.received_quantity}
                            value={item.accepted_quantity}
                            onChange={(e) => handleItemChange(idx, "accepted_quantity", e.target.value)}
                            className="h-8 w-20 rounded border border-emerald-200 dark:border-emerald-800 bg-white dark:bg-slate-800 px-2 text-right font-semibold text-emerald-600"
                          />
                        ) : (
                          item.accepted_quantity
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right text-rose-600 font-semibold">
                        {isEditMode ? (
                          <input
                            type="number"
                            min="0"
                            step="any"
                            max={item.received_quantity}
                            value={item.rejected_quantity}
                            onChange={(e) => handleItemChange(idx, "rejected_quantity", e.target.value)}
                            className="h-8 w-20 rounded border border-rose-200 dark:border-rose-800 bg-white dark:bg-slate-800 px-2 text-right font-semibold text-rose-600"
                          />
                        ) : (
                          item.rejected_quantity
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right text-amber-600 font-semibold">
                        {pending}
                      </td>
                      <td className="px-3 py-2.5">
                        {isEditMode ? (
                          <select
                            value={item.item_condition}
                            onChange={(e) => handleItemChange(idx, "item_condition", e.target.value)}
                            className={`h-8 rounded border px-2 text-xs ${
                              isDamaged
                                ? "border-rose-300 bg-rose-50 dark:bg-rose-950/30 text-rose-700"
                                : "border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                            }`}
                          >
                            {GOODS_CONDITION_OPTIONS.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span className={isDamaged ? "font-semibold text-rose-600" : ""}>
                            {item.item_condition?.replaceAll("_", " ")}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2.5">
                        {isEditMode ? (
                          <input
                            type="text"
                            value={item.inspection_remarks}
                            onChange={(e) =>
                              handleItemChange(idx, "inspection_remarks", e.target.value)
                            }
                            placeholder={isDamaged ? "Required damage notes..." : "Inspection notes"}
                            className="h-8 w-36 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 text-xs"
                          />
                        ) : (
                          item.inspection_remarks || "—"
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right font-semibold">
                        {formatCurrency(lineTotal, poDetails?.currency)}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Section E / F: Categorized Document Uploads */}
      <div
        id="documents"
        className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-xs space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-3">
          <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Paperclip className="h-4 w-4 text-[#0090B8]" />
            Supporting Receipt Documents (PDF & Images)
          </h2>

          {(isEditMode || (editableStatus && canManage)) && (
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={uploadCategory}
                onChange={(e) => setUploadCategory(e.target.value)}
                className="h-8 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 text-xs"
              >
                {ATTACHMENT_CATEGORY_OPTIONS.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>
              <label className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#0090B8] px-3 text-xs font-semibold text-white hover:brightness-110 cursor-pointer">
                <Upload className="h-3.5 w-3.5" />
                {uploadingFiles ? "Uploading..." : "Select Files"}
                <input
                  type="file"
                  multiple
                  accept=".pdf,.png,.jpg,.jpeg,.webp"
                  onChange={isCreate ? handleQueueFiles : handleDirectUploadAttachments}
                  className="hidden"
                />
              </label>
            </div>
          )}
        </div>

        {/* Queued files on Create */}
        {queuedUploads.length > 0 && (
          <div className="space-y-2">
            <p className="text-xs font-semibold text-amber-600">
              Pending Upload (will attach automatically when saving):
            </p>
            {queuedUploads.map((q, idx) => (
              <div
                key={`${q.file.name}-${idx}`}
                className="flex items-center justify-between rounded-xl border border-amber-200 bg-amber-50/50 dark:bg-amber-950/20 px-3 py-2 text-xs"
              >
                <span>
                  <strong>{q.category.replaceAll("_", " ")}</strong>: {q.file.name} (
                  {Math.round(q.file.size / 1024)} KB)
                </span>
                <button
                  type="button"
                  onClick={() => handleRemoveQueuedFile(idx)}
                  className="text-rose-600 hover:underline cursor-pointer"
                >
                  Remove
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Saved attachments */}
        {(receipt?.attachments || []).length === 0 ? (
          <p className="text-xs text-slate-400">
            No supporting documents uploaded yet. Supported: Delivery Challan, GRN, Vendor Invoice Copy, Quality Report, Goods Photographs.
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {receipt.attachments.map((att) => (
              <div
                key={att.id}
                className="flex items-center justify-between rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 p-3 text-xs"
              >
                <div className="min-w-0 pr-2">
                  <span className="inline-block rounded bg-sky-500/10 px-1.5 py-0.5 text-[10px] font-bold text-[#0090B8]">
                    {att.category.replaceAll("_", " ")}
                  </span>
                  <p className="mt-1 truncate font-semibold text-slate-800 dark:text-slate-100">
                    {att.original_file_name}
                  </p>
                  <p className="text-[11px] text-slate-400">
                    {Math.round(att.file_size / 1024)} KB • {formatDate(att.uploaded_at)}
                  </p>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    title="Preview"
                    onClick={() => handleOpenPreview(att)}
                    className="rounded-lg p-1.5 text-slate-600 hover:bg-white dark:hover:bg-slate-700 cursor-pointer"
                  >
                    <Eye className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    title="Download"
                    onClick={() => handleDownloadAttachment(att)}
                    className="rounded-lg p-1.5 text-slate-600 hover:bg-white dark:hover:bg-slate-700 cursor-pointer"
                  >
                    <Download className="h-4 w-4" />
                  </button>
                  {editableStatus && canManage && (
                    <button
                      type="button"
                      title="Delete"
                      onClick={() => handleDeleteAttachment(att.id)}
                      className="rounded-lg p-1.5 text-rose-600 hover:bg-rose-50 cursor-pointer"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Sections G & H + Invoice Comparison (Only on Saved Receipt Details) */}
      {!isCreate && receipt && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          {/* Verification History */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-xs space-y-3">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
              <History className="h-4 w-4 text-[#0090B8]" />
              Section G — Verification & Audit History
            </h2>

            {(receipt.verificationHistory || []).length === 0 ? (
              <p className="text-xs text-slate-400">No verification transitions recorded yet.</p>
            ) : (
              <div className="space-y-2.5 text-xs">
                {receipt.verificationHistory.map((log) => (
                  <div
                    key={log.id}
                    className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-3"
                  >
                    <div className="flex items-center justify-between font-semibold text-slate-800 dark:text-slate-100">
                      <span>
                        {log.action} ({log.from_status || "—"} → {log.to_status || "—"})
                      </span>
                      <span className="text-[11px] text-slate-400">
                        {formatDate(log.created_at, true)}
                      </span>
                    </div>
                    {log.remarks && (
                      <p className="mt-1 text-slate-600 dark:text-slate-300">{log.remarks}</p>
                    )}
                    {log.performed_by && (
                      <p className="mt-1 text-[11px] text-slate-400">
                        By {log.performed_by.first_name} {log.performed_by.last_name} ({log.performed_by.role})
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Inventory Update History */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-xs space-y-3">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
              <WarehouseIcon className="h-4 w-4 text-emerald-600" />
              Section H — Warehouse Inventory Update History
            </h2>

            <div className="grid grid-cols-2 gap-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 p-3 text-xs">
              <div>
                <span className="text-slate-400 block">Posting Status</span>
                <span className="font-bold text-slate-800 dark:text-white">
                  {receipt.inventory_posting_status}
                </span>
              </div>
              <div>
                <span className="text-slate-400 block">Posted At</span>
                <span className="font-medium text-slate-700 dark:text-slate-200">
                  {formatDate(receipt.inventory_posted_at, true)}
                </span>
              </div>
            </div>

            {(receipt.stockMovements || []).length === 0 ? (
              <p className="text-xs text-slate-400">
                Stock inventory is not updated until Receipt Document verification is approved. Only accepted quantities are posted.
              </p>
            ) : (
              <div className="space-y-2 text-xs">
                {receipt.stockMovements.map((m) => (
                  <div
                    key={m.id}
                    className="rounded-xl border border-emerald-200 dark:border-emerald-900/40 bg-emerald-50/40 dark:bg-emerald-950/20 p-3"
                  >
                    <div className="flex items-center justify-between font-semibold text-emerald-800 dark:text-emerald-300">
                      <span>
                        {m.item?.item_name} (+{m.quantity} {m.item?.uom || "PCS"})
                      </span>
                      <span>{m.reference_number}</span>
                    </div>
                    <p className="mt-1 text-slate-600 dark:text-slate-300">
                      Warehouse: {m.warehouse?.name} • Stock: {m.previous_stock} → {m.new_stock}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Invoice & Three-Way Matching Comparison Safeguard Panel */}
      {!isCreate && invoiceComparison && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-xs space-y-3">
          <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
            <AlertTriangle className="h-4 w-4 text-amber-500" />
            Invoice & Three-Way Matching Verification Signals
          </h2>

          {(invoiceComparison.warnings || []).map((w, idx) => (
            <div
              key={`${w.code}-${idx}`}
              className={`rounded-xl border px-3.5 py-2.5 text-xs font-medium ${
                w.severity === "error"
                  ? "border-rose-300 bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300"
                  : "border-amber-300 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300"
              }`}
            >
              {w.message}
            </div>
          ))}

          {(invoiceComparison.invoices || []).length === 0 ? (
            <p className="text-xs text-slate-400">
              No vendor invoices linked to PO {poDetails?.po_number || "—"} yet.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase text-slate-500">
                  <tr>
                    <th className="py-2 pr-3">Invoice #</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2 pr-3">Matching</th>
                    <th className="py-2 pr-3 text-right">Invoice Total</th>
                    <th className="py-2">Comparison Check</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {invoiceComparison.invoices.map((inv) => (
                    <tr key={inv.id}>
                      <td className="py-2 pr-3 font-semibold">{inv.invoice_number}</td>
                      <td className="py-2 pr-3">
                        <StatusBadge status={inv.status} />
                      </td>
                      <td className="py-2 pr-3">{inv.three_way_match_status || "PENDING"}</td>
                      <td className="py-2 pr-3 text-right font-semibold">
                        {formatCurrency(inv.invoice_total, poDetails?.currency)}
                      </td>
                      <td className="py-2">
                        {inv.amountExceedsReceipt || (inv.itemWarnings?.length || 0) > 0 ? (
                          <span className="text-rose-600 font-semibold">
                            Exceeds accepted receipt quantity/value
                          </span>
                        ) : (
                          <span className="text-emerald-600 font-semibold">Within accepted limit</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Verify & Approve Modal */}
      {approveModal.open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-3xl rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 px-5 py-4">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Verify & Approve Receipt — Post Accepted Goods to Inventory
                </h3>
                <p className="text-xs text-slate-500">
                  Confirm item-wise Accepted and Rejected quantities. Only Accepted quantities will update Warehouse stock.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setApproveModal({ open: false, remarks: "", items: [] })}
                className="p-1.5 text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="max-h-[65vh] overflow-y-auto p-5 space-y-4 text-xs">
              <table className="w-full text-left">
                <thead className="border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase text-slate-500">
                  <tr>
                    <th className="py-2">Item</th>
                    <th className="py-2 text-right">Received</th>
                    <th className="py-2 text-right">Accepted</th>
                    <th className="py-2 text-right">Rejected</th>
                    <th className="py-2 pl-3">Condition</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {approveModal.items.map((item, idx) => (
                    <tr key={item.id}>
                      <td className="py-2.5 font-semibold text-slate-800 dark:text-slate-100">
                        {item.item_name}
                      </td>
                      <td className="py-2.5 text-right">{item.received_quantity}</td>
                      <td className="py-2.5 text-right">
                        <input
                          type="number"
                          min="0"
                          max={item.received_quantity}
                          step="any"
                          value={item.accepted_quantity}
                          onChange={(e) => {
                            const val = toQty(e.target.value);
                            setApproveModal((prev) => ({
                              ...prev,
                              items: prev.items.map((x, i) =>
                                i === idx ? { ...x, accepted_quantity: val } : x,
                              ),
                            }));
                          }}
                          className="h-8 w-20 rounded border border-emerald-300 px-2 text-right font-semibold text-emerald-700 dark:bg-slate-800 dark:text-emerald-400"
                        />
                      </td>
                      <td className="py-2.5 text-right">
                        <input
                          type="number"
                          min="0"
                          max={item.received_quantity}
                          step="any"
                          value={item.rejected_quantity}
                          onChange={(e) => {
                            const val = toQty(e.target.value);
                            setApproveModal((prev) => ({
                              ...prev,
                              items: prev.items.map((x, i) =>
                                i === idx ? { ...x, rejected_quantity: val } : x,
                              ),
                            }));
                          }}
                          className="h-8 w-20 rounded border border-rose-300 px-2 text-right font-semibold text-rose-700 dark:bg-slate-800 dark:text-rose-400"
                        />
                      </td>
                      <td className="py-2.5 pl-3">
                        <select
                          value={item.item_condition}
                          onChange={(e) => {
                            const val = e.target.value;
                            setApproveModal((prev) => ({
                              ...prev,
                              items: prev.items.map((x, i) =>
                                i === idx ? { ...x, item_condition: val } : x,
                              ),
                            }));
                          }}
                          className="h-8 rounded border border-slate-200 dark:border-slate-700 px-2 dark:bg-slate-800"
                        >
                          {GOODS_CONDITION_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>

              <div>
                <label className="mb-1 block font-semibold text-slate-600 dark:text-slate-300">
                  Verification Remarks
                </label>
                <textarea
                  rows={2}
                  value={approveModal.remarks}
                  onChange={(e) => setApproveModal((p) => ({ ...p, remarks: e.target.value }))}
                  placeholder="Optional inspection and verification sign-off notes..."
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 p-2.5 dark:bg-slate-800"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-slate-200 dark:border-slate-800 px-5 py-3">
              <button
                type="button"
                onClick={() => setApproveModal({ open: false, remarks: "", items: [] })}
                className="rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={handleConfirmApprove}
                className="rounded-lg bg-emerald-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
              >
                {saving ? "Verifying..." : "Confirm Approval & Update Stock"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reject / Return / Cancel Modal */}
      {reasonModal.open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 px-5 py-4">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white capitalize">
                {reasonModal.mode === "return"
                  ? "Return Receipt for Correction"
                  : reasonModal.mode === "hold"
                    ? "Place Receipt Document On Hold"
                    : reasonModal.mode === "reject"
                      ? "Reject Receipt Document"
                      : "Cancel Receipt Document"}
              </h3>
              <button
                type="button"
                onClick={() =>
                  setReasonModal({ open: false, mode: "reject", reason: "", remarks: "" })
                }
                className="text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-5 space-y-3 text-xs">
              <div>
                <label className="mb-1 block font-semibold text-slate-600 dark:text-slate-300">
                  Reason *
                </label>
                <textarea
                  rows={3}
                  value={reasonModal.reason}
                  onChange={(e) => setReasonModal((p) => ({ ...p, reason: e.target.value }))}
                  placeholder="Enter detailed reason..."
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 p-2.5 dark:bg-slate-800"
                />
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 border-t border-slate-200 dark:border-slate-800 px-5 py-3">
              <button
                type="button"
                onClick={() =>
                  setReasonModal({ open: false, mode: "reject", reason: "", remarks: "" })
                }
                className="rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={handleConfirmReasonAction}
                className="rounded-lg bg-rose-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50 cursor-pointer"
              >
                Confirm
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Authenticated Attachment Preview Modal */}
      {previewModal.open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-xs">
          <div className="flex h-[85vh] w-full max-w-4xl flex-col rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 px-5 py-3">
              <span className="text-sm font-bold text-slate-900 dark:text-white truncate">
                {previewModal.title}
              </span>
              <button
                type="button"
                onClick={() => {
                  if (previewModal.blobUrl) window.URL.revokeObjectURL(previewModal.blobUrl);
                  setPreviewModal({ open: false, title: "", mimeType: "", blobUrl: "" });
                }}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="flex-1 bg-slate-100 dark:bg-slate-950 p-3 flex items-center justify-center overflow-auto">
              {String(previewModal.mimeType || "").startsWith("image/") ? (
                <img
                  src={previewModal.blobUrl}
                  alt={previewModal.title}
                  className="max-h-full max-w-full rounded-lg object-contain shadow"
                />
              ) : (
                <iframe
                  src={previewModal.blobUrl}
                  title={previewModal.title}
                  className="h-full w-full rounded-lg border border-slate-200 bg-white"
                />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
