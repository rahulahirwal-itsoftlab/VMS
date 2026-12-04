import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Eye,
  FileText,
  HelpCircle,
  PackagePlus,
  Paperclip,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  ShoppingCart,
  X,
  XCircle,
} from "lucide-react";

import { useAuth } from "../../context/AuthContext";
import { hasPermission, normalizeRoleKey, PERMISSIONS, ROLES } from "../../config/permissions";
import {
  approveProductRequest,
  blockProductRequest,
  createProductRequest,
  DEPARTMENT_OPTIONS,
  getProductRequestById,
  getProductRequests,
  holdProductRequest,
  PRODUCT_REQUEST_PRIORITY_OPTIONS,
  PRODUCT_REQUEST_STATUS_OPTIONS,
  rejectProductRequest,
  requestProductRequestClarification,
  resubmitProductRequest,
} from "../../services/productRequestService";
import { formatRoleLabel } from "../../utils/displayFormatters";
import { getErrorMessage, notify } from "../../utils/feedback";
import { emitNotificationsChanged } from "../../services/notificationService";
import Button from "../../components/common/Button";
import ConfirmationModal from "../../components/common/ConfirmationModal";
import DataTable from "../../components/common/DataTable";
import DateInput from "../../components/common/DateInput";
import EmptyState from "../../components/common/EmptyState";
import FilterSelect from "../../components/common/FilterSelect";
import LoadingSpinner from "../../components/common/LoadingSpinner";
import Pagination from "../../components/common/Pagination";
import StatusBadge from "../../components/common/StatusBadge";

const inputClass =
  "h-11 w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 px-3 text-sm text-slate-900 dark:text-slate-100 outline-none transition focus:border-[#0090B8] focus:ring-2 focus:ring-[#0090B8]/20";
const areaClass =
  "min-h-24 w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 px-3 py-2.5 text-sm text-slate-900 dark:text-slate-100 outline-none transition focus:border-[#0090B8] focus:ring-2 focus:ring-[#0090B8]/20";

const money = (value, currency = "INR") =>
  `${currency || "INR"} ${Number(value || 0).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

const fmtDate = (value) => {
  if (!value) return "N/A";
  const d = new Date(value);
  return Number.isNaN(d.getTime())
    ? "N/A"
    : d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
};

const fmtDateTime = (value) => {
  if (!value) return "N/A";
  const d = new Date(value);
  return Number.isNaN(d.getTime())
    ? "N/A"
    : d.toLocaleString("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      });
};

const PRIORITY_STYLES = {
  LOW: "bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700",
  MEDIUM: "bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-800",
  HIGH: "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800",
  URGENT: "bg-red-50 text-red-700 border-red-200 dark:bg-red-950/40 dark:text-red-300 dark:border-red-800",
};

const API_ORIGIN = (
  import.meta.env.VITE_API_URL ||
  import.meta.env.VITE_API_BASE_URL ||
  (import.meta.env.DEV ? "http://localhost:5000/api" : "https://vms-5rht.onrender.com/api")
).replace(/\/api\/?$/, "");

const resolveAttachmentUrl = (url = "") => {
  if (!url) return "#";
  if (/^https?:\/\//i.test(url)) return url;
  return `${API_ORIGIN}${url.startsWith("/") ? url : `/${url}`}`;
};

const canApproveAtStage = (role, status) => {
  const normalizedRole = normalizeRoleKey(role);
  if (!normalizedRole || !status) return false;
  if (normalizedRole === ROLES.SUPER_ADMIN) {
    return ["PENDING_TEAM_LEAD", "PENDING_MANAGER", "PENDING_FINANCE_HEAD"].includes(status);
  }
  if (normalizedRole === ROLES.TEAM_LEAD && status === "PENDING_TEAM_LEAD") return true;
  if (normalizedRole === ROLES.MANAGER && status === "PENDING_MANAGER") return true;
  if (normalizedRole === ROLES.FINANCE_HEAD && status === "PENDING_FINANCE_HEAD") return true;
  return false;
};

const formatApprovalActionLabel = (action = "") => {
  const key = String(action || "").toUpperCase();
  if (key === "SUBMITTED") return "Submitted";
  if (key === "APPROVED_FINAL") return "Final Approved";
  if (key === "APPROVED_TEAM_LEAD") return "Approved by Team Lead";
  if (key === "APPROVED_MANAGER") return "Approved by Manager";
  if (key === "APPROVED_FINANCE_HEAD") return "Approved by Finance Head";
  if (key === "CLARIFICATION_REQUESTED") return "Returned for Clarification";
  if (key === "ON_HOLD") return "Placed On Hold";
  if (key === "BLOCKED") return "Blocked";
  if (key === "RESUBMITTED") return "Resubmitted";
  if (key.startsWith("REJECTED")) return "Rejected";
  return action || "Updated";
};

const TIMELINE_STATUS_STYLES = {
  Approved: "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800",
  Completed: "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800",
  Pending: "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800",
  "On Hold": "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800",
  "Returned for Correction": "bg-orange-50 text-orange-700 border-orange-200 dark:bg-orange-950/40 dark:text-orange-300 dark:border-orange-800",
  Rejected: "bg-red-50 text-red-700 border-red-200 dark:bg-red-950/40 dark:text-red-300 dark:border-red-800",
  Blocked: "bg-red-50 text-red-700 border-red-200 dark:bg-red-950/40 dark:text-red-300 dark:border-red-800",
  Cancelled: "bg-slate-100 text-slate-500 border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700",
  "Not Started": "bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700",
};

const ACTION_MODAL_META = {
  approve: {
    variant: "default",
    verb: "Approve",
    description: "Confirm approval of this Product Request according to your authorization level.",
    confirmLabel: "Confirm Approval",
    notesLabel: "Remarks (Optional)",
    requireReason: false,
    successMessage: "Product request approved.",
  },
  reject: {
    variant: "destructive",
    verb: "Reject",
    description: "Please enter the mandatory reason for rejecting this Product Request.",
    confirmLabel: "Confirm Rejection",
    notesLabel: "Rejection Reason *",
    requireReason: true,
    errorMessage: "Please provide a rejection reason (at least 3 characters).",
    successMessage: "Product request rejected.",
  },
  hold: {
    variant: "warning",
    verb: "Place On Hold",
    description: "Please enter the mandatory reason for temporarily pausing this Product Request.",
    confirmLabel: "Confirm Hold",
    notesLabel: "Hold Reason *",
    requireReason: true,
    errorMessage: "Please provide a hold reason (at least 3 characters).",
    successMessage: "Product request placed on hold.",
  },
  block: {
    variant: "destructive",
    verb: "Block",
    description: "Please enter the mandatory reason for blocking further progression of this Product Request.",
    confirmLabel: "Confirm Block",
    notesLabel: "Block Reason *",
    requireReason: true,
    errorMessage: "Please provide a block reason (at least 3 characters).",
    successMessage: "Product request blocked.",
  },
  clarify: {
    variant: "warning",
    verb: "Request Clarification on",
    description: "Please describe the clarification needed from the requester.",
    confirmLabel: "Send Clarification Request",
    notesLabel: "Clarification Notes *",
    requireReason: true,
    errorMessage: "Please provide a clarification message (at least 3 characters).",
    successMessage: "Clarification requested.",
  },
};

const prStatusBadgeValue = (status) => (status === "BLOCKED" ? "PR_BLOCKED" : status);

const STAGE_ACTION_BUTTONS = [
  { type: "approve", label: "Approve", classes: "!bg-emerald-600 hover:!bg-emerald-700 !text-white !shadow-emerald-600/20" },
  { type: "reject", label: "Reject", classes: "!bg-red-600 hover:!bg-red-700 !text-white !shadow-red-600/20" },
  { type: "hold", label: "Hold", classes: "!bg-amber-600 hover:!bg-amber-700 !text-white !shadow-amber-600/20" },
  { type: "block", label: "Block", classes: "!bg-slate-800 hover:!bg-slate-900 dark:!bg-slate-700 dark:hover:!bg-slate-600 !text-white" },
];

const formatNextStageLabel = (nextStage) => {
  if (nextStage === "COMPLETED") return "Completed (Ready for PO)";
  if (nextStage === "FINAL_APPROVAL") return "Final Approval";
  if (!nextStage) return "N/A";
  return formatRoleLabel(nextStage);
};

const initialFormState = (user) => ({
  requesterName: `${user?.first_name ?? ""} ${user?.last_name ?? ""}`.trim() || user?.name || "",
  requesterEmail: user?.email || "",
  department: user?.department || "",
  productName: "",
  productCode: "",
  productDescription: "",
  unit: "",
  quantity: "1",
  estimatedUnitPrice: "",
  currency: "INR",
  priority: "MEDIUM",
  requiredDate: "",
  businessJustification: "",
  attachments: [],
  remarks: "",
});

const SummaryCard = ({ title, value, icon: Icon, tone }) => {
  const tones = {
    blue: "text-[#0090B8] bg-sky-50 border-sky-200/80 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-800",
    amber: "text-amber-600 bg-amber-50 border-amber-200/80 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800",
    green: "text-emerald-600 bg-emerald-50 border-emerald-200/80 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800",
    red: "text-red-600 bg-red-50 border-red-200/80 dark:bg-red-950/40 dark:text-red-300 dark:border-red-800",
  };

  return (
    <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-sm flex items-center justify-between gap-4">
      <div>
        <p className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          {title}
        </p>
        <p className="mt-2 text-2xl font-extrabold font-heading text-slate-900 dark:text-slate-100 tabular-nums">
          {Number(value || 0).toLocaleString("en-IN")}
        </p>
      </div>
      <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border ${tones[tone]}`}>
        <Icon size={20} />
      </span>
    </div>
  );
};

const ProductRequestsList = () => {
  const { user } = useAuth();
  const navigate = useNavigate();
  const { id: routeIdParam } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const requestIdParam = routeIdParam || searchParams.get("id");
  const initialStatusParam = searchParams.get("status");
  const isTeamLead = normalizeRoleKey(user?.role) === ROLES.TEAM_LEAD;
  const isManager = normalizeRoleKey(user?.role) === ROLES.MANAGER;
  const isFinanceHead = normalizeRoleKey(user?.role) === ROLES.FINANCE_HEAD;

  const canCreateRequest = hasPermission(user, PERMISSIONS.MANAGE_PRODUCT_REQUESTS);
  const canApproveRequests = hasPermission(user, PERMISSIONS.APPROVE_PRODUCT_REQUESTS);
  const canCreatePO = hasPermission(user, PERMISSIONS.MANAGE_PURCHASE_ORDERS);

  const isAuthorizedPendingApprover = useCallback(
    (record) => {
      if (!canApproveRequests || !record) return false;
      if (!canApproveAtStage(user?.role, record.status)) return false;
      const roleKey = normalizeRoleKey(user?.role);
      if (roleKey !== ROLES.SUPER_ADMIN && record.currentPendingApproverRole) {
        return normalizeRoleKey(record.currentPendingApproverRole) === roleKey;
      }
      return true;
    },
    [canApproveRequests, user?.role],
  );

  const [requests, setRequests] = useState([]);
  const [summary, setSummary] = useState({
    total: 0,
    pending: 0,
    approved: 0,
    rejected: 0,
    departments: [],
  });
  const [pagination, setPagination] = useState({ page: 1, limit: 10, total: 0, totalPages: 1 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [searchInput, setSearchInput] = useState("");
  const [filters, setFilters] = useState({
    search: "",
    department: "",
    status:
      initialStatusParam ||
      (!requestIdParam
        ? isTeamLead
          ? "PENDING_TEAM_LEAD"
          : isManager
            ? "PENDING_MANAGER"
            : isFinanceHead
              ? "PENDING_FINANCE_HEAD"
              : ""
        : ""),
    priority: "",
    startDate: "",
    endDate: "",
    page: 1,
    limit: 10,
  });

  // Create / Resubmit modal
  const [formOpen, setFormOpen] = useState(false);
  const [resubmitTarget, setResubmitTarget] = useState(null);
  const [formData, setFormData] = useState(() => initialFormState(user));
  const [formError, setFormError] = useState("");
  const [submittingForm, setSubmittingForm] = useState(false);

  // Details drawer/modal
  const [detailTarget, setDetailTarget] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);

  // Approval / Rejection / Clarification confirmation modal
  const [actionState, setActionState] = useState(null); // { type: 'approve'|'reject'|'clarify', request }
  const [actionNotes, setActionNotes] = useState("");
  const [actionLoading, setActionLoading] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => {
      setFilters((prev) =>
        prev.search === searchInput ? prev : { ...prev, search: searchInput, page: 1 },
      );
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const latestRequestIdRef = useRef(0);

  const loadRequests = useCallback(async () => {
    const requestId = ++latestRequestIdRef.current;
    try {
      setLoading(true);
      setError("");
      const res = await getProductRequests(filters);
      if (requestId !== latestRequestIdRef.current) return;
      setRequests(res.productRequests);
      setSummary(res.summary);
      setPagination({
        page: res.page,
        limit: res.limit,
        total: res.total,
        totalPages: res.totalPages,
      });
    } catch (err) {
      if (requestId !== latestRequestIdRef.current) return;
      setError(getErrorMessage(err, "Failed to load product requests."));
    } finally {
      if (requestId === latestRequestIdRef.current) {
        setLoading(false);
      }
    }
  }, [filters]);

  useEffect(() => {
    loadRequests();
  }, [loadRequests]);

  useEffect(() => {
    if (!requestIdParam) return;
    let active = true;
    setDetailLoading(true);
    setDetailTarget({ id: requestIdParam, requestNumber: "Loading..." });
    getProductRequestById(requestIdParam)
      .then((fullRecord) => {
        if (active) setDetailTarget(fullRecord);
      })
      .catch((err) => {
        if (active) {
          setDetailTarget(null);
          notify.error(getErrorMessage(err, "Failed to load product request details."));
        }
      })
      .finally(() => {
        if (active) setDetailLoading(false);
      });
    return () => {
      active = false;
    };
  }, [requestIdParam]);

  const departmentOptions = useMemo(() => {
    const merged = Array.from(
      new Set([...DEPARTMENT_OPTIONS, ...(summary.departments || [])]),
    ).sort();
    return [
      { value: "", label: "All Departments" },
      ...merged.map((dept) => ({ value: dept, label: dept })),
    ];
  }, [summary.departments]);

  const openCreateModal = () => {
    setResubmitTarget(null);
    setFormData(initialFormState(user));
    setFormError("");
    setFormOpen(true);
  };

  const openResubmitModal = (record) => {
    setResubmitTarget(record);
    setFormData({
      requesterName: record.requesterName || "",
      requesterEmail: record.requesterEmail || "",
      department: record.department || "",
      productName: record.productName || "",
      productCode: record.productCode || "",
      productDescription: record.productDescription || "",
      unit: record.unit || "",
      quantity: String(record.quantity || 1),
      estimatedUnitPrice: String(record.estimatedUnitPrice ?? ""),
      currency: record.currency || "INR",
      priority: record.priority || "MEDIUM",
      requiredDate: record.requiredDate ? String(record.requiredDate).slice(0, 10) : "",
      businessJustification: record.businessJustification || "",
      attachments: [],
      remarks: "",
    });
    setFormError("");
    setFormOpen(true);
  };

  const openDetailView = async (row) => {
    setDetailTarget(row);
    try {
      setDetailLoading(true);
      const fullRecord = await getProductRequestById(row.id);
      setDetailTarget(fullRecord);
    } catch (err) {
      notify.error(getErrorMessage(err, "Failed to load product request details."));
    } finally {
      setDetailLoading(false);
    }
  };

  const handleFormSubmit = async (e) => {
    e.preventDefault();
    setFormError("");

    if (!formData.requesterName.trim()) return setFormError("Requester name is required.");
    if (!formData.department.trim()) return setFormError("Department is required.");
    if (!formData.productName.trim()) return setFormError("Product name is required.");
    if (!Number(formData.quantity) || Number(formData.quantity) <= 0) {
      return setFormError("Quantity must be greater than 0.");
    }
    if (formData.estimatedUnitPrice === "" || Number(formData.estimatedUnitPrice) < 0) {
      return setFormError("Valid estimated unit price is required.");
    }
    if (!formData.requiredDate) return setFormError("Required delivery date is required.");
    if (!formData.businessJustification.trim()) {
      return setFormError("Business justification is required.");
    }

    try {
      setSubmittingForm(true);
      if (resubmitTarget) {
        await resubmitProductRequest(resubmitTarget.id, formData);
        notify.success("Product request resubmitted for approval.");
      } else {
        await createProductRequest(formData);
        notify.success("Product request created and submitted for approval.");
      }
      setFormOpen(false);
      await loadRequests();
      if (detailTarget && resubmitTarget?.id === detailTarget.id) {
        openDetailView(detailTarget);
      }
    } catch (err) {
      setFormError(getErrorMessage(err, "Could not submit product request."));
    } finally {
      setSubmittingForm(false);
    }
  };

  const handleStatusAction = async () => {
    if (!actionState) return;
    const { type, request } = actionState;
    const meta = ACTION_MODAL_META[type] || ACTION_MODAL_META.approve;
    const trimmedNotes = actionNotes.trim();

    if (meta.requireReason && trimmedNotes.length < 3) {
      notify.error(meta.errorMessage || "Please enter at least 3 characters.");
      return;
    }

    const actionHandlers = {
      approve: () => approveProductRequest(request.id, trimmedNotes),
      reject: () => rejectProductRequest(request.id, trimmedNotes),
      hold: () => holdProductRequest(request.id, trimmedNotes),
      block: () => blockProductRequest(request.id, trimmedNotes),
      clarify: () => requestProductRequestClarification(request.id, trimmedNotes),
    };

    try {
      setActionLoading(true);
      await actionHandlers[type]();
      notify.success(meta.successMessage);

      setActionState(null);
      setActionNotes("");
      emitNotificationsChanged();
      await loadRequests();
      if (detailTarget?.id === request.id) {
        await openDetailView(request);
      }
    } catch (err) {
      notify.error(getErrorMessage(err, "Failed to update request status."));
    } finally {
      setActionLoading(false);
    }
  };

  const clearFilters = () => {
    setSearchInput("");
    setFilters({
      search: "",
      department: "",
      status: "",
      priority: "",
      startDate: "",
      endDate: "",
      page: 1,
      limit: 10,
    });
  };

  const estimatedTotalPreview = useMemo(() => {
    const qty = Number(formData.quantity || 0);
    const price = Number(formData.estimatedUnitPrice || 0);
    return Number.isFinite(qty * price) ? qty * price : 0;
  }, [formData.quantity, formData.estimatedUnitPrice]);

  const columns = [
    {
      key: "requestNumber",
      label: "Request ID",
      render: (value, row) => (
        <button
          type="button"
          onClick={() => openDetailView(row)}
          className="font-mono font-bold text-[#0090B8] hover:underline text-left cursor-pointer"
        >
          {value}
        </button>
      ),
    },
    { key: "requesterName", label: "Requester Name" },
    { key: "department", label: "Department" },
    {
      key: "productName",
      label: "Product Name",
      render: (value, row) => (
        <div className="min-w-[160px]">
          <p className="font-semibold text-slate-900 dark:text-slate-100">{value}</p>
          {row.productCode ? (
            <p className="text-[11px] font-mono text-slate-400">{row.productCode}</p>
          ) : null}
        </div>
      ),
    },
    {
      key: "quantity",
      label: "Quantity",
      render: (value, row) => (
        <div>
          <span className="font-semibold tabular-nums">
            {value} {row.unit || ""}
          </span>
          {row.orderedQuantity > 0 && row.remainingQuantity > 0 ? (
            <p className="text-[11px] text-amber-600 dark:text-amber-400 font-medium">
              {row.remainingQuantity} remaining
            </p>
          ) : null}
        </div>
      ),
    },
    {
      key: "totalEstimatedAmount",
      label: "Estimated Amount",
      render: (value, row) => (
        <span className="font-bold text-slate-900 dark:text-slate-100 tabular-nums whitespace-nowrap">
          {money(value, row.currency)}
        </span>
      ),
    },
    {
      key: "priority",
      label: "Priority",
      render: (value) => (
        <span
          className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider ${
            PRIORITY_STYLES[value] || PRIORITY_STYLES.MEDIUM
          }`}
        >
          {value}
        </span>
      ),
    },
    {
      key: "requiredDate",
      label: "Required Date",
      render: (value) => <span className="whitespace-nowrap">{fmtDate(value)}</span>,
    },
    {
      key: "requestDate",
      label: "Request Date",
      render: (value) => <span className="whitespace-nowrap">{fmtDate(value)}</span>,
    },
    {
      key: "status",
      label: "Request Status",
      render: (value) => <StatusBadge status={prStatusBadgeValue(value)} />,
    },
    {
      key: "actions",
      label: "Actions",
      render: (_, row) => {
        const isEligibleForPO =
          canCreatePO &&
          ["APPROVED", "PARTIALLY_ORDERED"].includes(row.status) &&
          Number(row.remainingQuantity || 0) > 0;
        const canAct = canApproveRequests && canApproveAtStage(user?.role, row.status);
        const canResubmit =
          canCreateRequest && ["CLARIFICATION_REQUIRED", "ON_HOLD"].includes(row.status);

        return (
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => openDetailView(row)}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition cursor-pointer"
            >
              <Eye size={13} /> View Details
            </button>

            {isEligibleForPO && (
              <button
                type="button"
                onClick={() => navigate(`/purchase-orders/create?productRequestId=${row.id}`)}
                className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#0090B8] hover:bg-[#007799] px-2.5 text-xs font-semibold text-white transition cursor-pointer"
              >
                <ShoppingCart size={13} /> Create PO
              </button>
            )}

            {canResubmit && (
              <button
                type="button"
                onClick={() => openResubmitModal(row)}
                className="inline-flex h-8 items-center gap-1 rounded-lg bg-amber-600 hover:bg-amber-700 px-2.5 text-xs font-semibold text-white transition cursor-pointer"
              >
                <RotateCcw size={13} /> Resubmit
              </button>
            )}

            {canAct &&
              STAGE_ACTION_BUTTONS.map((btn) => (
                <button
                  key={btn.type}
                  type="button"
                  onClick={() => {
                    setActionNotes("");
                    setActionState({ type: btn.type, request: row });
                  }}
                  className={`inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs font-semibold transition cursor-pointer ${btn.classes}`}
                >
                  {btn.label}
                </button>
              ))}
          </div>
        );
      },
    },
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-slate-900 dark:text-slate-100 font-heading sm:text-3xl flex items-center gap-2.5">
            <PackagePlus className="text-[#0090B8]" size={26} />
            Product Requests
          </h1>
          <p className="mt-1 text-xs sm:text-sm text-slate-500 dark:text-slate-400">
            Submit procurement product requests, track approval workflow, and initiate Purchase Orders from approved requests.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={loadRequests}
            className="inline-flex h-10 items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition cursor-pointer"
          >
            <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
            Refresh
          </button>
          {canCreateRequest && (
            <Button variant="primary" leftIcon={Plus} onClick={openCreateModal}>
              New Product Request
            </Button>
          )}
        </div>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <SummaryCard title="Total Requests" value={summary.total} icon={FileText} tone="blue" />
        <SummaryCard title="Pending Requests" value={summary.pending} icon={Clock} tone="amber" />
        <SummaryCard title="Approved Requests" value={summary.approved} icon={CheckCircle2} tone="green" />
        <SummaryCard title="Rejected Requests" value={summary.rejected} icon={XCircle} tone="red" />
      </div>

      {/* Search and Filters */}
      <section
        aria-label="Product Request filters"
        className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 sm:p-4 shadow-sm"
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 items-end min-[1150px]:flex min-[1150px]:flex-nowrap min-[1150px]:items-end min-[1150px]:gap-2 xl:gap-2.5">
          {/* Search */}
          <div className="sm:col-span-2 md:col-span-3 lg:col-span-2 min-w-0 min-[1150px]:flex-[1.3] min-[1150px]:min-w-[135px]">
            <label
              htmlFor="product-request-search"
              className="mb-1.5 block truncate text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400"
            >
              Search
            </label>
            <div className="relative">
              <Search
                size={15}
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 dark:text-slate-500"
              />
              <input
                id="product-request-search"
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search ID, product, requester..."
                aria-label="Search by Request ID, Product Name, or Requester Name"
                className="h-10 w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 pl-8 pr-7 text-sm font-medium text-slate-800 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 shadow-sm outline-none transition-all hover:border-slate-300 dark:hover:border-slate-700 focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
              />
              {searchInput ? (
                <button
                  type="button"
                  onClick={() => setSearchInput("")}
                  aria-label="Clear search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800 dark:hover:text-slate-200 transition cursor-pointer"
                >
                  <X size={14} />
                </button>
              ) : null}
            </div>
          </div>

          {/* Department */}
          <div className="min-w-0 min-[1150px]:flex-1 min-[1150px]:min-w-[115px] xl:max-w-[180px]">
            <label className="mb-1.5 block truncate text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Department
            </label>
            <FilterSelect
              value={filters.department}
              onChange={(value) => setFilters((prev) => ({ ...prev, department: value, page: 1 }))}
              options={departmentOptions}
              ariaLabel="Filter by Department"
            />
          </div>

          {/* Status */}
          <div className="min-w-0 min-[1150px]:flex-1 min-[1150px]:min-w-[112px] xl:max-w-[175px]">
            <label className="mb-1.5 block truncate text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Status
            </label>
            <FilterSelect
              value={filters.status}
              onChange={(value) => setFilters((prev) => ({ ...prev, status: value, page: 1 }))}
              options={PRODUCT_REQUEST_STATUS_OPTIONS}
              ariaLabel="Filter by Request Status"
            />
          </div>

          {/* Priority */}
          <div className="min-w-0 min-[1150px]:flex-[0.85] min-[1150px]:min-w-[100px] xl:max-w-[140px]">
            <label className="mb-1.5 block truncate text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Priority
            </label>
            <FilterSelect
              value={filters.priority}
              onChange={(value) => setFilters((prev) => ({ ...prev, priority: value, page: 1 }))}
              options={PRODUCT_REQUEST_PRIORITY_OPTIONS}
              ariaLabel="Filter by Priority"
            />
          </div>

          {/* Request Date From */}
          <div className="min-w-0 min-[1150px]:w-[134px] xl:w-[140px] 2xl:w-[148px] min-[1150px]:shrink-0">
            <label className="mb-1.5 block truncate text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Request Date From
            </label>
            <DateInput
              value={filters.startDate}
              onChange={(value) => setFilters((prev) => ({ ...prev, startDate: value, page: 1 }))}
              ariaLabel="Request date from"
            />
          </div>

          {/* Request Date To */}
          <div className="min-w-0 min-[1150px]:w-[134px] xl:w-[140px] 2xl:w-[148px] min-[1150px]:shrink-0">
            <label className="mb-1.5 block truncate text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Request Date To
            </label>
            <DateInput
              value={filters.endDate}
              onChange={(value) => setFilters((prev) => ({ ...prev, endDate: value, page: 1 }))}
              ariaLabel="Request date to"
            />
          </div>

          {/* Reset Filters */}
          <div className="min-[1150px]:shrink-0">
            <button
              type="button"
              onClick={clearFilters}
              className="inline-flex h-10 w-full min-[1150px]:w-auto items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/90 dark:bg-slate-800/70 px-3 xl:px-3.5 text-xs font-semibold text-slate-700 dark:text-slate-200 shadow-sm transition-all hover:border-slate-300 dark:hover:border-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800 active:scale-[0.99] whitespace-nowrap cursor-pointer"
            >
              <RotateCcw size={13} className="text-slate-500 dark:text-slate-400" />
              Reset Filters
            </button>
          </div>
        </div>
      </section>

      {error ? (
        <div className="flex items-center justify-between gap-3 rounded-2xl border border-red-200 bg-red-50 dark:border-red-900/40 dark:bg-red-950/30 p-4 text-sm text-red-700 dark:text-red-400">
          <span>{error}</span>
          <button
            type="button"
            onClick={loadRequests}
            className="rounded-lg border border-red-300 bg-white px-3 py-1 text-xs font-bold text-red-700 hover:bg-red-100 cursor-pointer"
          >
            Retry
          </button>
        </div>
      ) : null}

      {/* Data Table */}
      <section className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm overflow-hidden">
        {loading ? (
          <div className="flex h-64 items-center justify-center">
            <LoadingSpinner size="lg" text="Loading product requests..." />
          </div>
        ) : requests.length > 0 ? (
          <>
            <DataTable columns={columns} data={requests} />
            <div className="border-t border-slate-100 dark:border-slate-800 px-4 py-3">
              <Pagination
                currentPage={pagination.page}
                totalPages={pagination.totalPages}
                totalItems={pagination.total}
                itemsPerPage={pagination.limit}
                label="product requests"
                onPageChange={(page) => setFilters((prev) => ({ ...prev, page }))}
              />
            </div>
          </>
        ) : (
          <div className="p-8">
            <EmptyState
              title="No product requests found"
              description="No product requests match your current search criteria. Create a new product request to begin procurement."
              actionLabel={canCreateRequest ? "New Product Request" : undefined}
              onAction={canCreateRequest ? openCreateModal : undefined}
            />
          </div>
        )}
      </section>

      {/* Create / Resubmit Modal */}
      {formOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4">
          <div className="max-h-[92vh] w-full max-w-3xl overflow-y-auto rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-2xl custom-scrollbar">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-4">
              <div>
                <h2 className="text-lg font-extrabold text-slate-900 dark:text-slate-100 font-heading">
                  {resubmitTarget ? `Resubmit ${resubmitTarget.requestNumber}` : "New Product Request"}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Submitted requests are routed through Team Lead / Manager / Finance Head approval before Purchase Order creation.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleFormSubmit} className="mt-5 space-y-4">
              {formError ? (
                <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs font-semibold text-red-700">
                  {formError}
                </div>
              ) : null}

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-bold text-slate-700 dark:text-slate-300">
                    Requester Name *
                  </label>
                  <input
                    type="text"
                    value={formData.requesterName}
                    onChange={(e) => setFormData((p) => ({ ...p, requesterName: e.target.value }))}
                    className={inputClass}
                    required
                  />
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-bold text-slate-700 dark:text-slate-300">
                    Requester Email
                  </label>
                  <input
                    type="email"
                    value={formData.requesterEmail}
                    onChange={(e) => setFormData((p) => ({ ...p, requesterEmail: e.target.value }))}
                    className={inputClass}
                  />
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-bold text-slate-700 dark:text-slate-300">
                    Department *
                  </label>
                  <input
                    type="text"
                    list="vms-pr-departments"
                    value={formData.department}
                    onChange={(e) => setFormData((p) => ({ ...p, department: e.target.value }))}
                    className={inputClass}
                    required
                  />
                  <datalist id="vms-pr-departments">
                    {DEPARTMENT_OPTIONS.map((dept) => (
                      <option key={dept} value={dept} />
                    ))}
                  </datalist>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-bold text-slate-700 dark:text-slate-300">
                    Priority *
                  </label>
                  <FilterSelect
                    value={formData.priority}
                    onChange={(value) => setFormData((p) => ({ ...p, priority: value }))}
                    options={PRODUCT_REQUEST_PRIORITY_OPTIONS.filter((opt) => opt.value)}
                    ariaLabel="Priority"
                  />
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-bold text-slate-700 dark:text-slate-300">
                    Product Name *
                  </label>
                  <input
                    type="text"
                    value={formData.productName}
                    onChange={(e) => setFormData((p) => ({ ...p, productName: e.target.value }))}
                    className={inputClass}
                    required
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1.5 block text-xs font-bold text-slate-700 dark:text-slate-300">
                      Product Code
                    </label>
                    <input
                      type="text"
                      value={formData.productCode}
                      onChange={(e) => setFormData((p) => ({ ...p, productCode: e.target.value }))}
                      className={inputClass}
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-bold text-slate-700 dark:text-slate-300">
                      Unit
                    </label>
                    <input
                      type="text"
                      value={formData.unit}
                      onChange={(e) => setFormData((p) => ({ ...p, unit: e.target.value }))}
                      className={inputClass}
                    />
                  </div>
                </div>

                <div className="sm:col-span-2">
                  <label className="mb-1.5 block text-xs font-bold text-slate-700 dark:text-slate-300">
                    Product Description
                  </label>
                  <textarea
                    value={formData.productDescription}
                    onChange={(e) => setFormData((p) => ({ ...p, productDescription: e.target.value }))}
                    className={areaClass}
                  />
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-bold text-slate-700 dark:text-slate-300">
                    Quantity *
                  </label>
                  <input
                    type="number"
                    min="0.001"
                    step="any"
                    value={formData.quantity}
                    onChange={(e) => setFormData((p) => ({ ...p, quantity: e.target.value }))}
                    className={inputClass}
                    required
                  />
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-bold text-slate-700 dark:text-slate-300">
                    Estimated Unit Price (INR) *
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={formData.estimatedUnitPrice}
                    onChange={(e) => setFormData((p) => ({ ...p, estimatedUnitPrice: e.target.value }))}
                    className={inputClass}
                    required
                  />
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-bold text-slate-700 dark:text-slate-300">
                    Required Delivery Date *
                  </label>
                  <DateInput
                    value={formData.requiredDate}
                    onChange={(value) => setFormData((p) => ({ ...p, requiredDate: value }))}
                    ariaLabel="Required delivery date"
                  />
                </div>

                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 px-4 py-2.5 flex flex-col justify-center">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Total Estimated Amount
                  </span>
                  <span className="text-lg font-extrabold text-[#0090B8] tabular-nums">
                    {money(estimatedTotalPreview, formData.currency)}
                  </span>
                </div>

                <div className="sm:col-span-2">
                  <label className="mb-1.5 block text-xs font-bold text-slate-700 dark:text-slate-300">
                    Business Justification *
                  </label>
                  <textarea
                    value={formData.businessJustification}
                    onChange={(e) => setFormData((p) => ({ ...p, businessJustification: e.target.value }))}
                    className={areaClass}
                    required
                  />
                </div>

                {resubmitTarget && (
                  <div className="sm:col-span-2">
                    <label className="mb-1.5 block text-xs font-bold text-slate-700 dark:text-slate-300">
                      Clarification Response
                    </label>
                    <input
                      type="text"
                      value={formData.remarks}
                      onChange={(e) => setFormData((p) => ({ ...p, remarks: e.target.value }))}
                      className={inputClass}
                    />
                  </div>
                )}

                <div className="sm:col-span-2">
                  <label className="mb-1.5 block text-xs font-bold text-slate-700 dark:text-slate-300">
                    Supporting Attachments (PDF, Image, Office, CSV)
                  </label>
                  <input
                    type="file"
                    multiple
                    onChange={(e) =>
                      setFormData((p) => ({ ...p, attachments: Array.from(e.target.files || []) }))
                    }
                    className="block w-full text-xs text-slate-600 dark:text-slate-300 file:mr-3 file:rounded-lg file:border-0 file:bg-sky-50 file:px-3 file:py-2 file:text-xs file:font-bold file:text-[#0090B8] hover:file:bg-sky-100"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-3 border-t border-slate-100 dark:border-slate-800 pt-4">
                <Button variant="outline" type="button" onClick={() => setFormOpen(false)}>
                  Cancel
                </Button>
                <Button variant="primary" type="submit" isLoading={submittingForm}>
                  {resubmitTarget ? "Resubmit Request" : "Submit Product Request"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Request Details Modal */}
      {detailTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4">
          <div className="max-h-[92vh] w-full max-w-4xl overflow-y-auto rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-2xl custom-scrollbar space-y-6">
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 dark:border-slate-800 pb-4">
              <div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <h2 className="text-xl font-extrabold font-heading text-slate-900 dark:text-slate-100">
                    {detailTarget.requestNumber}
                  </h2>
                  <StatusBadge status={prStatusBadgeValue(detailTarget.status)} />
                  <span
                    className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-bold uppercase ${
                      PRIORITY_STYLES[detailTarget.priority] || PRIORITY_STYLES.MEDIUM
                    }`}
                  >
                    {detailTarget.priority}
                  </span>
                </div>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Requested on {fmtDateTime(detailTarget.requestDate)} • Required by {fmtDate(detailTarget.requiredDate)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setDetailTarget(null);
                  if (routeIdParam) {
                    navigate("/product-requests", { replace: true });
                    return;
                  }
                  if (requestIdParam) {
                    const nextParams = new URLSearchParams(searchParams);
                    nextParams.delete("id");
                    setSearchParams(nextParams, { replace: true });
                  }
                }}
                className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            {detailLoading ? (
              <div className="flex h-40 items-center justify-center">
                <LoadingSpinner size="md" text="Loading full request details..." />
              </div>
            ) : (
              <>
                {detailTarget.rejectionReason && (
                  <div className="rounded-xl border border-red-200 bg-red-50 dark:border-red-900/40 dark:bg-red-950/30 p-4 text-sm text-red-800 dark:text-red-300">
                    <p className="font-bold flex items-center gap-1.5">
                      <AlertCircle size={16} />{" "}
                      {detailTarget.status === "BLOCKED" ? "Block Reason" : "Rejection Reason"}
                    </p>
                    <p className="mt-1">{detailTarget.rejectionReason}</p>
                  </div>
                )}

                {detailTarget.clarificationRemarks && (
                  <div className="rounded-xl border border-amber-200 bg-amber-50 dark:border-amber-900/40 dark:bg-amber-950/30 p-4 text-sm text-amber-800 dark:text-amber-300">
                    <p className="font-bold flex items-center gap-1.5">
                      <HelpCircle size={16} />{" "}
                      {detailTarget.status === "ON_HOLD" ? "Hold Reason" : "Clarification Requested"}
                    </p>
                    <p className="mt-1">{detailTarget.clarificationRemarks}</p>
                  </div>
                )}

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {[
                    ["Request ID", detailTarget.requestNumber],
                    ["Requester Name", detailTarget.requesterName],
                    ["Requester Email", detailTarget.requesterEmail || "N/A"],
                    ["Department", detailTarget.department],
                    ["Product Name", detailTarget.productName],
                    ["Product Code", detailTarget.productCode || "N/A"],
                    [
                      "Quantity",
                      `${detailTarget.quantity} ${detailTarget.unit || ""} (Ordered: ${detailTarget.orderedQuantity || 0}, Remaining: ${detailTarget.remainingQuantity ?? detailTarget.quantity})`,
                    ],
                    ["Estimated Unit Price", money(detailTarget.estimatedUnitPrice, detailTarget.currency)],
                    ["Total Estimated Amount", money(detailTarget.totalEstimatedAmount, detailTarget.currency)],
                    ["Priority", detailTarget.priority],
                    ["Required Delivery Date", fmtDate(detailTarget.requiredDate)],
                    ["Approval Required Level", formatRoleLabel(detailTarget.requiredApprovalRole)],
                    [
                      "Current Approval Stage",
                      detailTarget.status === "ON_HOLD"
                        ? "On Hold"
                        : detailTarget.status === "BLOCKED"
                          ? "Blocked"
                          : detailTarget.currentApprovalLevel
                            ? formatRoleLabel(detailTarget.currentApprovalLevel)
                            : ["APPROVED", "PARTIALLY_ORDERED", "PO_CREATED"].includes(detailTarget.status)
                              ? "Completed"
                              : detailTarget.status === "REJECTED"
                                ? "Rejected"
                                : "Returned for Clarification",
                    ],
                    [
                      "Current Pending Approver",
                      detailTarget.currentPendingApproverRole
                        ? formatRoleLabel(detailTarget.currentPendingApproverRole)
                        : "None",
                    ],
                    ["Next Configured Approval Stage", formatNextStageLabel(detailTarget.nextApprovalStage)],
                    ...(detailTarget.approvedBy
                      ? [
                          ["Final Approved By", detailTarget.approvedBy],
                          ["Approved At", fmtDateTime(detailTarget.approvedAt)],
                        ]
                      : []),
                  ].map(([label, val]) => (
                    <div
                      key={label}
                      className="rounded-xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-3.5"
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

                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <div className="rounded-xl border border-slate-200/70 dark:border-slate-800 p-4">
                    <p className="text-xs font-bold uppercase tracking-wider text-slate-400">
                      Product Description
                    </p>
                    <p className="mt-2 text-sm text-slate-700 dark:text-slate-300 whitespace-pre-wrap">
                      {detailTarget.productDescription || "No additional product description provided."}
                    </p>
                  </div>

                  <div className="rounded-xl border border-slate-200/70 dark:border-slate-800 p-4">
                    <p className="text-xs font-bold uppercase tracking-wider text-slate-400">
                      Business Justification
                    </p>
                    <p className="mt-2 text-sm text-slate-700 dark:text-slate-300 whitespace-pre-wrap">
                      {detailTarget.businessJustification}
                    </p>
                  </div>
                </div>

                {/* Attachments */}
                <div className="rounded-xl border border-slate-200/70 dark:border-slate-800 p-4">
                  <p className="text-xs font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                    <Paperclip size={14} /> Supporting Attachments
                  </p>
                  {detailTarget.attachments?.length ? (
                    <div className="mt-3 flex flex-wrap gap-2">
                      {detailTarget.attachments.map((file, idx) => (
                        <a
                          key={`${file.url}-${idx}`}
                          href={resolveAttachmentUrl(file.url)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-1.5 text-xs font-semibold text-[#0090B8] hover:underline"
                        >
                          <Paperclip size={13} />
                          {file.name || `Attachment ${idx + 1}`}
                        </a>
                      ))}
                    </div>
                  ) : (
                    <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                      No supporting attachments uploaded.
                    </p>
                  )}
                </div>

                {/* Linked Purchase Orders */}
                <div className="rounded-xl border border-slate-200/70 dark:border-slate-800 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                      <ShoppingCart size={14} /> Linked Purchase Orders
                    </p>
                    {canCreatePO &&
                      ["APPROVED", "PARTIALLY_ORDERED"].includes(detailTarget.status) &&
                      Number(detailTarget.remainingQuantity || 0) > 0 && (
                        <button
                          type="button"
                          onClick={() => navigate(`/purchase-orders/create?productRequestId=${detailTarget.id}`)}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-[#0090B8] hover:bg-[#007799] px-3 py-1.5 text-xs font-bold text-white cursor-pointer"
                        >
                          <ShoppingCart size={13} /> Initiate Purchase Order
                        </button>
                      )}
                  </div>

                  {detailTarget.purchaseOrders?.length ? (
                    <div className="mt-3 space-y-2">
                      {detailTarget.purchaseOrders.map((po) => (
                        <div
                          key={po.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 px-3 py-2 text-xs"
                        >
                          <div className="flex items-center gap-3">
                            <Link
                              to={`/purchase-orders/${po.id}`}
                              className="font-mono font-bold text-[#0090B8] hover:underline"
                            >
                              {po.poNumber}
                            </Link>
                            <span className="text-slate-600 dark:text-slate-300">
                              {po.vendorName || "Vendor"} • {money(po.amount, po.currency)}
                            </span>
                          </div>
                          <StatusBadge status={po.status} />
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                      No Purchase Orders linked to this request yet.
                    </p>
                  )}
                </div>

                {/* Approval History */}
                <div className="rounded-xl border border-slate-200/70 dark:border-slate-800 p-4 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs font-bold uppercase tracking-wider text-slate-400">
                      Approval History &amp; Timeline
                    </p>
                    <div className="flex flex-wrap items-center gap-2 text-[11px]">
                      <span className="rounded-full bg-slate-100 dark:bg-slate-800 px-2.5 py-0.5 font-semibold text-slate-600 dark:text-slate-300">
                        Pending Approver:{" "}
                        <strong className="text-slate-900 dark:text-slate-100">
                          {detailTarget.currentPendingApproverRole
                            ? formatRoleLabel(detailTarget.currentPendingApproverRole)
                            : "None"}
                        </strong>
                      </span>
                      <span className="rounded-full bg-sky-50 dark:bg-sky-950/40 px-2.5 py-0.5 font-semibold text-[#0090B8]">
                        Next Stage: <strong>{formatNextStageLabel(detailTarget.nextApprovalStage)}</strong>
                      </span>
                    </div>
                  </div>

                  {Array.isArray(detailTarget.approvalTimeline) && detailTarget.approvalTimeline.length > 0 && (
                    <div className="overflow-hidden rounded-xl border border-slate-200/80 dark:border-slate-800">
                      <div className="overflow-x-auto custom-scrollbar">
                        <table className="min-w-full text-xs">
                          <thead className="bg-slate-50 dark:bg-slate-800 text-left font-bold uppercase tracking-wider text-slate-500">
                            <tr>
                              <th className="px-3 py-2.5">Approval Level</th>
                              <th className="px-3 py-2.5">Role</th>
                              <th className="px-3 py-2.5">Approver</th>
                              <th className="px-3 py-2.5 text-center">Decision Status</th>
                              <th className="px-3 py-2.5">Date &amp; Time</th>
                              <th className="px-3 py-2.5">Comments / Reason</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 dark:divide-slate-800 bg-white dark:bg-slate-900">
                            {detailTarget.approvalTimeline.map((stage) => (
                              <tr key={`${stage.level}-${stage.role}`}>
                                <td className="px-3 py-2.5 font-bold text-slate-800 dark:text-slate-100 whitespace-nowrap">
                                  Level {stage.level}
                                </td>
                                <td className="px-3 py-2.5 font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap">
                                  {formatRoleLabel(stage.role)}
                                </td>
                                <td className="px-3 py-2.5 text-slate-600 dark:text-slate-300">
                                  {stage.approverName
                                    ? `${stage.approverName} (${formatRoleLabel(stage.approverRole || stage.role)})`
                                    : "-"}
                                </td>
                                <td className="px-3 py-2.5 text-center">
                                  <span
                                    className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-bold whitespace-nowrap ${
                                      TIMELINE_STATUS_STYLES[stage.status] || TIMELINE_STATUS_STYLES["Not Started"]
                                    }`}
                                  >
                                    {stage.status}
                                  </span>
                                </td>
                                <td className="px-3 py-2.5 text-slate-500 dark:text-slate-400 whitespace-nowrap">
                                  {stage.decisionAt ? fmtDateTime(stage.decisionAt) : "-"}
                                </td>
                                <td className="px-3 py-2.5 text-slate-600 dark:text-slate-300">
                                  {stage.remarks || "-"}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                  {detailTarget.approvalHistory?.length ? (
                    <div className="space-y-2.5">
                      {detailTarget.approvalHistory.map((item) => (
                        <div
                          key={item.id}
                          className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-lg border border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 px-3.5 py-2.5 text-xs"
                        >
                          <div>
                            <p className="font-bold text-slate-900 dark:text-slate-100">
                              {formatApprovalActionLabel(item.action)}{" "}
                              <span className="font-normal text-slate-500">
                                by {item.performedBy}
                                {item.performedByRole ? ` (${formatRoleLabel(item.performedByRole)})` : ""}
                              </span>
                            </p>
                            {item.remarks ? (
                              <p className="mt-0.5 text-slate-600 dark:text-slate-300">{item.remarks}</p>
                            ) : null}
                          </div>
                          <span className="text-[11px] font-medium text-slate-400 whitespace-nowrap">
                            {fmtDateTime(item.createdAt)}
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      No approval history entries recorded yet.
                    </p>
                  )}
                </div>

                {/* Dedicated Footer Actions */}
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 dark:border-slate-800 pt-4">
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    {isAuthorizedPendingApprover(detailTarget) ? (
                      <span className="font-bold uppercase tracking-wider text-slate-400">
                        Approval Decision Actions
                      </span>
                    ) : ["APPROVED", "PARTIALLY_ORDERED", "PO_CREATED"].includes(detailTarget.status) &&
                      detailTarget.requiredApprovalRole === ROLES.TEAM_LEAD ? (
                      <span>
                        Final approved at Team Lead stage (no further approval required under configured limit).
                      </span>
                    ) : null}
                  </div>

                  <div className="flex flex-wrap justify-end gap-2.5">
                    {canCreateRequest && ["CLARIFICATION_REQUIRED", "ON_HOLD"].includes(detailTarget.status) && (
                      <Button
                        variant="primary"
                        onClick={() => {
                          const target = detailTarget;
                          setDetailTarget(null);
                          openResubmitModal(target);
                        }}
                      >
                        Resubmit Request
                      </Button>
                    )}

                    {isAuthorizedPendingApprover(detailTarget) && (
                      <>
                        {STAGE_ACTION_BUTTONS.map((btn) => (
                          <Button
                            key={btn.type}
                            variant="primary"
                            className={btn.classes}
                            onClick={() => {
                              setActionNotes("");
                              setActionState({ type: btn.type, request: detailTarget });
                            }}
                          >
                            {btn.label}
                          </Button>
                        ))}
                      </>
                    )}
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Confirmation Dialog for Approve / Reject / Hold / Block / Clarify */}
      {(() => {
        const meta = ACTION_MODAL_META[actionState?.type] || ACTION_MODAL_META.approve;
        return (
          <ConfirmationModal
            open={Boolean(actionState)}
            onCancel={() => !actionLoading && setActionState(null)}
            onConfirm={handleStatusAction}
            loading={actionLoading}
            variant={meta.variant}
            title={`${meta.verb} ${actionState?.request?.requestNumber || ""}`.trim()}
            description={meta.description}
            confirmLabel={meta.confirmLabel}
          >
            <div className="mt-3">
              <label className="mb-1 block text-xs font-bold text-slate-700 dark:text-slate-300">
                {meta.notesLabel}
              </label>
              <textarea
                rows={3}
                value={actionNotes}
                onChange={(e) => setActionNotes(e.target.value)}
                className={areaClass}
              />
            </div>
          </ConfirmationModal>
        );
      })()}
    </div>
  );
};

export default ProductRequestsList;
