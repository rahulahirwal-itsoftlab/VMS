import { useState, useEffect, useCallback, useMemo } from "react";
import {
  History,
  X,
  RefreshCw,
  Eye,
  Search,
  Package,
  Paperclip,
  Clock,
  ExternalLink,
  FileText,
  Truck,
  CheckCircle2,
  Warehouse as WarehouseIcon,
} from "lucide-react";
import { useSearchParams } from "react-router-dom";
import {
  getAuditLogs,
  getAuditLogById,
  getAuditFilterOptions,
} from "../../services/auditService";
import { toast } from "sonner";
import LoadingSpinner from "../../components/common/LoadingSpinner";
import Pagination from "../../components/common/Pagination";
import { formatEnumLabel, formatRoleLabel } from "../../utils/displayFormatters";
import FilterSelect from "../../components/common/FilterSelect";
import DateInput from "../../components/common/DateInput";

const AUDIT_ROLE_LABELS = {
  SUPER_ADMIN: "Admin",
  ADMIN: "Admin",
  CASE_MANAGER: "Case Manager",
  TEAM_LEAD: "Team Lead",
  L1: "Team Lead",
  FINANCE_HEAD: "Finance Head",
  FINANCE: "Finance Head",
  L3: "Finance Head",
  MANAGER: "Manager",
  L2: "Manager",
  WAREHOUSE: "Warehouse",
};

const ENTITY_SCOPE_LABELS = {
  receipt_document: "Receipt Documents (GRN)",
  stock_inward: "Stock Inward",
  stock_outward: "Stock Outward",
  stock_transfer: "Stock Transfers",
  stock_adjustment: "Stock Adjustments",
  warehouse: "Warehouses",
  inventory_item: "Inventory Items / SKUs",
  purchase_order: "Purchase Orders",
  product_request: "Product Requests",
  quotation_comparison: "Compare Quotations",
  vendor: "Vendors",
  invoice: "Invoices",
  three_way_match: "Three-Way Matching",
  payment_approval: "Payment Approvals",
  payment: "Payments",
  user: "User Accounts",
};

const ACTION_TYPE_LABELS = {
  receipt_created: "Receipt Created",
  receipt_submitted: "Receipt Submitted",
  receipt_updated: "Receipt Updated",
  goods_received: "Goods Received",
  goods_inspected: "Goods Inspected",
  inspection_completed: "Goods Inspected",
  goods_accepted: "Goods Accepted",
  goods_rejected: "Goods Rejected",
  goods_damaged: "Goods Damaged",
  goods_defective: "Goods Defective",
  goods_short_supplied: "Short Supplied",
  receipt_approved: "Receipt Approved",
  receipt_rejected: "Receipt Rejected",
  receipt_on_hold: "Receipt On Hold",
  receipt_returned: "Receipt Returned",
  receipt_cancelled: "Receipt Cancelled",
  inventory_posted: "Inventory Posted",
  inventory_updated: "Inventory Posted",
  inventory_posting_failed: "Inventory Posting Failed",
  stock_inward_created: "Stock Inward Created",
  stock_outward_created: "Stock Outward Issued",
  stock_transfer_requested: "Stock Transfer Requested",
  stock_transfer_approved: "Stock Transfer Approved",
  stock_transfer_rejected: "Stock Transfer Rejected",
  stock_transfer_dispatched: "Stock Transfer Dispatched",
  stock_transfer_received: "Stock Transfer Received",
  stock_transfer_cancelled: "Stock Transfer Cancelled",
  stock_adjustment_requested: "Stock Adjustment Requested",
  stock_adjustment_approved: "Stock Adjustment Approved",
  stock_adjustment_rejected: "Stock Adjustment Rejected",
  warehouse_created: "Warehouse Created",
  warehouse_updated: "Warehouse Updated",
  item_created: "Item Created",
  item_updated: "Item Updated",
  vendor_created: "Vendor Created",
  vendor_updated: "Vendor Updated",
  vendor_approve: "Vendor Approved",
  vendor_reject: "Vendor Rejected",
  vendor_on_hold: "Vendor On Hold",
  vendor_block: "Vendor Blocked",
  po_created: "Purchase Order Created",
  comparison_created: "Comparison Created",
  vendor_recommended: "Vendor Recommended",
  comparison_submitted: "Comparison Submitted",
  comparison_approved: "Comparison Approved",
  matching_completed: "Three-Way Match Completed",
  mismatch_detected: "Three-Way Match Mismatch",
  payment_approval_approved: "Payment Approval Approved",
  payment_approval_rejected: "Payment Approval Rejected",
  payment_failed: "Payment Failed",
  user_created: "User Created",
  user_updated: "User Updated",
  user_deleted: "User Deleted",
};

const formatAuditUserRole = (role) => {
  if (!role || typeof role !== "string" || !role.trim()) return "N/A";
  const normalized = role.trim().toUpperCase();
  return AUDIT_ROLE_LABELS[normalized] || formatRoleLabel(normalized) || "N/A";
};

const parseUserAgentDetails = (userAgent) => {
  if (!userAgent || typeof userAgent !== "string" || !userAgent.trim()) {
    return { browser: "N/A", os: "N/A" };
  }

  const ua = userAgent.trim();

  let browser = "N/A";
  const edgeMatch = ua.match(/Edg(?:A|iOS)?\/(\d+(?:\.\d+)?)/i);
  const operaMatch = ua.match(/(?:OPR|Opera)\/(\d+(?:\.\d+)?)/i);
  const chromeMatch = ua.match(/(?:Chrome|CriOS)\/(\d+(?:\.\d+)?)/i);
  const firefoxMatch = ua.match(/(?:Firefox|FxiOS)\/(\d+(?:\.\d+)?)/i);
  const safariMatch = ua.match(/Version\/(\d+(?:\.\d+)?).*Safari/i);

  if (edgeMatch) browser = `Microsoft Edge (${edgeMatch[1]})`;
  else if (operaMatch) browser = `Opera (${operaMatch[1]})`;
  else if (chromeMatch && !/Edg|OPR/i.test(ua)) browser = `Google Chrome (${chromeMatch[1]})`;
  else if (firefoxMatch) browser = `Mozilla Firefox (${firefoxMatch[1]})`;
  else if (safariMatch || (/Safari/i.test(ua) && !/Chrome|Chromium/i.test(ua))) {
    browser = safariMatch ? `Safari (${safariMatch[1]})` : "Safari";
  } else if (/curl|postman|insomnia|axios|node/i.test(ua)) {
    const clientMatch = ua.match(/(curl|postmanruntime|insomnia|axios|node(?:-fetch)?)(?:\/([\d.]+))?/i);
    browser = clientMatch
      ? `${clientMatch[1]}${clientMatch[2] ? ` (${clientMatch[2]})` : ""}`
      : "API Client";
  }

  let os = "N/A";
  if (/Windows NT 10\.0/i.test(ua)) os = "Windows 10/11";
  else if (/Windows NT 6\.3/i.test(ua)) os = "Windows 8.1";
  else if (/Windows NT 6\.2/i.test(ua)) os = "Windows 8";
  else if (/Windows NT 6\.1/i.test(ua)) os = "Windows 7";
  else if (/Windows/i.test(ua)) os = "Windows";
  else if (/iPhone|iPad|iPod/i.test(ua)) {
    const iosMatch = ua.match(/OS ([\d_]+)/i);
    os = iosMatch ? `iOS ${iosMatch[1].replaceAll("_", ".")}` : "iOS";
  } else if (/Mac OS X|Macintosh/i.test(ua)) {
    const macMatch = ua.match(/Mac OS X ([\d_]+)/i);
    os = macMatch ? `macOS ${macMatch[1].replaceAll("_", ".")}` : "macOS";
  } else if (/Android/i.test(ua)) {
    const androidMatch = ua.match(/Android ([\d.]+)/i);
    os = androidMatch ? `Android ${androidMatch[1]}` : "Android";
  } else if (/Linux/i.test(ua)) os = "Linux";

  return { browser, os };
};

const getActivityDescription = (log, actorName) => {
  if (!log) return "N/A";
  const trimmedRemarks = typeof log.remarks === "string" ? log.remarks.trim() : "";
  if (trimmedRemarks) return trimmedRemarks;

  const normalizedAction = String(log.action || "").trim().toLowerCase();
  const entityLabel = formatEnumLabel(log.entity_type || "record");
  const safeActor = actorName && actorName !== "N/A" ? actorName : "System";

  if (normalizedAction) {
    const actionLabel = ACTION_TYPE_LABELS[normalizedAction] || formatEnumLabel(normalizedAction);
    const statusSuffix =
      log.from_status && log.to_status
        ? ` (${formatEnumLabel(log.from_status)} → ${formatEnumLabel(log.to_status)})`
        : log.to_status
          ? ` (${formatEnumLabel(log.to_status)})`
          : "";
    return `${actionLabel} on ${entityLabel} by ${safeActor}${statusSuffix}.`;
  }
  return "N/A";
};

const getStatusBadgeClasses = (status) => {
  const s = String(status || "").toUpperCase();
  if (
    ["APPROVED", "ACCEPTED", "POSTED", "CONFIRMED", "COMPLETED", "FULFILLED", "ACTIVE", "SUCCESS", "PAID"].includes(s)
  ) {
    return "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800";
  }
  if (["REJECTED", "FAILED", "CANCELLED", "BLOCKED"].includes(s)) {
    return "bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-800";
  }
  if (["ON_HOLD", "PARTIALLY_ACCEPTED", "PARTIALLY_FULFILLED", "IN_TRANSIT", "RETURNED_FOR_CORRECTION"].includes(s)) {
    return "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800";
  }
  return "bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700";
};

const formatQtyCell = (val) => {
  if (val === null || val === undefined || val === "") return "";
  return String(val);
};

const formatSignedDelta = (val) => {
  if (val === null || val === undefined || val === "") return "—";
  const num = Number(val);
  if (!Number.isFinite(num)) return String(val);
  return num > 0 ? `+${num}` : String(num);
};

const formatDateTime = (dt) => {
  if (!dt) return "N/A";
  const parsed = new Date(dt);
  if (Number.isNaN(parsed.getTime())) return "N/A";
  return parsed.toLocaleString("en-IN");
};

const resolveAttachmentHref = (fileUrl) => {
  if (!fileUrl) return "#";
  if (/^https?:\/\//i.test(fileUrl)) return fileUrl;
  const base = import.meta.env?.VITE_API_URL || "";
  if (base && (fileUrl.startsWith("/uploads") || fileUrl.startsWith("/api"))) {
    return `${base.replace(/\/api\/?$/, "")}${fileUrl}`;
  }
  return fileUrl;
};

const AuditLogsList = () => {
  const [searchParams, setSearchParams] = useSearchParams();

  // ── States ────────────────────────────────────────────────────────────────
  const [logs, setLogs] = useState([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  // ── Filters State ─────────────────────────────────────────────────────────
  const [filters, setFilters] = useState(() => ({
    search: searchParams.get("search") || "",
    entityType: searchParams.get("entityType") || "",
    action: searchParams.get("action") || "",
    goodsOutcome: searchParams.get("goodsOutcome") || "",
    status: searchParams.get("status") || "",
    performedById: searchParams.get("performedById") || "",
    role: searchParams.get("role") || "",
    warehouseId: searchParams.get("warehouseId") || "",
    excludeLogin: searchParams.has("excludeLogin") ? searchParams.get("excludeLogin") : "true",
    dateFrom: searchParams.get("dateFrom") || "",
    dateTo: searchParams.get("dateTo") || "",
    page: Number(searchParams.get("page")) || 1,
    limit: 15,
  }));

  // ── Active Lookups & Detail Drawer States ──────────────────────────────────
  const [filterOptions, setFilterOptions] = useState({
    warehouses: [],
    actors: [],
    roles: [],
    entityTypes: [],
    actions: [],
    statuses: [],
  });
  const [selectedLog, setSelectedLog] = useState(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerLoading, setDrawerLoading] = useState(false);

  // ── Sync URL Search Parameters ───────────────────────────────────────────
  const syncURL = useCallback(
    (f) => {
      const params = {};
      if (f.search && f.search.trim()) params.search = f.search.trim();
      if (f.entityType) params.entityType = f.entityType;
      if (f.action) params.action = f.action;
      if (f.goodsOutcome) params.goodsOutcome = f.goodsOutcome;
      if (f.status) params.status = f.status;
      if (f.performedById) params.performedById = f.performedById;
      if (f.role) params.role = f.role;
      if (f.warehouseId) params.warehouseId = f.warehouseId;
      if (f.excludeLogin) params.excludeLogin = f.excludeLogin;
      if (f.dateFrom) params.dateFrom = f.dateFrom;
      if (f.dateTo) params.dateTo = f.dateTo;
      if (f.page > 1) params.page = String(f.page);
      setSearchParams(params, { replace: true });
    },
    [setSearchParams]
  );

  // ── Fetch Audit Logs ───────────────────────────────────────────────────────
  const loadLogs = useCallback(async (params) => {
    try {
      setLoading(true);
      setError(null);

      const query = { ...params };
      if (!query.search || !query.search.trim()) delete query.search;
      if (!query.entityType) delete query.entityType;
      if (!query.action) delete query.action;
      if (!query.goodsOutcome) delete query.goodsOutcome;
      if (!query.status) delete query.status;
      if (!query.performedById) delete query.performedById;
      if (!query.role) delete query.role;
      if (!query.warehouseId) delete query.warehouseId;
      if (!query.excludeLogin) delete query.excludeLogin;
      if (!query.dateFrom) delete query.dateFrom;
      if (!query.dateTo) delete query.dateTo;

      const res = await getAuditLogs(query);
      setLogs(res.logs || []);
      setTotal(res.total || 0);
      setTotalPages(res.totalPages || 1);
    } catch (err) {
      console.error(err);
      const msg = err?.response?.data?.message || "Failed to retrieve system audit records.";
      setError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(
      () => {
        syncURL(filters);
        loadLogs(filters);
      },
      filters.search ? 300 : 0
    );
    return () => clearTimeout(timer);
  }, [
    filters.search,
    filters.entityType,
    filters.action,
    filters.goodsOutcome,
    filters.status,
    filters.performedById,
    filters.role,
    filters.warehouseId,
    filters.excludeLogin,
    filters.dateFrom,
    filters.dateTo,
    filters.page,
    syncURL,
    loadLogs,
  ]);

  useEffect(() => {
    const fetchLookups = async () => {
      try {
        const data = await getAuditFilterOptions();
        setFilterOptions(data);
      } catch (err) {
        console.error(err);
      }
    };
    fetchLookups();
  }, []);

  const entityScopeOptions = useMemo(() => {
    const keys = [
      ...new Set([
        ...Object.keys(ENTITY_SCOPE_LABELS),
        ...(filterOptions.entityTypes || []),
      ]),
    ];
    return [
      { value: "", label: "All Entities" },
      { value: "receipt_document,stock_inward", label: "Goods Receiving & Stock Inward" },
      ...keys.map((key) => ({
        value: key,
        label: ENTITY_SCOPE_LABELS[key] || formatEnumLabel(key),
      })),
    ];
  }, [filterOptions.entityTypes]);

  const operationOptions = useMemo(() => {
    const keys = [
      ...new Set([
        ...Object.keys(ACTION_TYPE_LABELS),
        ...(filterOptions.actions || []),
      ]),
    ];
    return [
      { value: "", label: "All Event Types" },
      ...keys.map((key) => ({
        value: key,
        label: ACTION_TYPE_LABELS[key] || formatEnumLabel(key),
      })),
    ];
  }, [filterOptions.actions]);

  const statusOptions = useMemo(() => {
    const defaults = [
      "DRAFT",
      "PENDING_VERIFICATION",
      "ON_HOLD",
      "ACCEPTED",
      "PARTIALLY_ACCEPTED",
      "REJECTED",
      "POSTED",
      "FAILED",
      "CONFIRMED",
      "COMPLETED",
      "APPROVED",
      "IN_TRANSIT",
      "FULFILLED",
      "ACTIVE",
      "INACTIVE",
      "PAID",
      "SUCCESS",
    ];
    const keys = [...new Set([...defaults, ...(filterOptions.statuses || [])])];
    return [
      { value: "", label: "All Status" },
      ...keys.map((key) => ({ value: key, label: formatEnumLabel(key) })),
    ];
  }, [filterOptions.statuses]);

  const roleOptions = useMemo(() => {
    const defaults = ["SUPER_ADMIN", "CASE_MANAGER", "TEAM_LEAD", "MANAGER", "FINANCE_HEAD"];
    const keys = [...new Set([...(filterOptions.roles?.length ? filterOptions.roles : defaults)])];
    return [
      { value: "", label: "All Roles" },
      ...keys.map((role) => ({ value: role, label: formatAuditUserRole(role) })),
    ];
  }, [filterOptions.roles]);

  const handleFilterChange = (key, val) => {
    setFilters((prev) => ({ ...prev, [key]: val, page: 1 }));
  };

  const applyQuickPreset = (preset) => {
    if (preset === "all") {
      setFilters((prev) => ({ ...prev, entityType: "", excludeLogin: "true", action: "", goodsOutcome: "", page: 1 }));
    } else if (preset === "grn") {
      setFilters((prev) => ({
        ...prev,
        entityType: "receipt_document,stock_inward",
        excludeLogin: "true",
        action: "",
        page: 1,
      }));
    } else if (preset === "warehouse") {
      setFilters((prev) => ({
        ...prev,
        entityType: "stock_inward,stock_outward,stock_transfer,stock_adjustment,warehouse,inventory_item",
        excludeLogin: "true",
        action: "",
        page: 1,
      }));
    } else if (preset === "no_login") {
      setFilters((prev) => ({
        ...prev,
        excludeLogin: prev.excludeLogin === "true" ? "" : "true",
        page: 1,
      }));
    }
  };

  const resetFilters = () => {
    const defaultFilters = {
      search: "",
      entityType: "",
      action: "",
      goodsOutcome: "",
      status: "",
      performedById: "",
      role: "",
      warehouseId: "",
      excludeLogin: "true",
      dateFrom: "",
      dateTo: "",
      page: 1,
      limit: 15,
    };
    setFilters(defaultFilters);
    setSearchParams({}, { replace: true });
    loadLogs(defaultFilters);
  };

  const hasActiveFilters = Boolean(
    filters.search ||
      filters.entityType ||
      filters.action ||
      filters.goodsOutcome ||
      filters.status ||
      filters.performedById ||
      filters.role ||
      filters.warehouseId ||
      filters.excludeLogin === "false" ||
      filters.dateFrom ||
      filters.dateTo
  );

  // ── Open Detail Drawer ─────────────────────────────────────────────────────
  const closeDrawer = useCallback(() => {
    setDrawerOpen(false);
  }, []);

  useEffect(() => {
    if (!drawerOpen) return undefined;
    const handleKeyDown = (event) => {
      if (event.key === "Escape") closeDrawer();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [drawerOpen, closeDrawer]);

  const openDrawer = async (logId) => {
    try {
      setSelectedLog(null);
      setDrawerLoading(true);
      setDrawerOpen(true);
      const log = await getAuditLogById(logId);
      setSelectedLog(log);
    } catch (err) {
      console.error(err);
      toast.error("Failed to load audit log details.");
      setDrawerOpen(false);
    } finally {
      setDrawerLoading(false);
    }
  };

  const getActorName = (log) => {
    if (!log?.performed_by) {
      return log?.transactionDetails?.actorName || log?.new_value?.actorName || "System";
    }
    const name = `${log.performed_by.first_name || ""} ${log.performed_by.last_name || ""}`.trim();
    return name || log.performed_by.email || "System";
  };

  const selectedClientInfo = parseUserAgentDetails(selectedLog?.user_agent);
  const selectedActorName = getActorName(selectedLog);
  const selectedActorRole = formatAuditUserRole(
    selectedLog?.performed_by?.role ||
      selectedLog?.transactionDetails?.actorRole ||
      selectedLog?.new_value?.actorRole
  );
  const selectedActivityDescription = getActivityDescription(selectedLog, selectedActorName);
  const txDetails = selectedLog?.transactionDetails || {};
  const sections = selectedLog?.sections || {};
  const secA = sections.sectionA_purchaseOrder || {};
  const secB = sections.sectionB_goodsReceiving || {};
  const secC = sections.sectionC_qualityInspection || {};
  const secD = sections.sectionD_inventoryPosting || {};
  const secE = sections.sectionE_approvalHistory || {};
  const secF = sections.sectionF_supportingDocuments || {};

  const isGrnDetail = Boolean(
    selectedLog?.entity_type === "receipt_document" ||
      selectedLog?.entity_type === "stock_inward" ||
      secB.grnNumber
  );

  const detailItems = useMemo(
    () => (Array.isArray(secC.items) ? secC.items : Array.isArray(txDetails.items) ? txDetails.items : []),
    [secC.items, txDetails.items]
  );

  const hasStockDeltaColumns = useMemo(
    () =>
      detailItems.some(
        (it) => it.previousStock !== null || it.changeQuantity !== null || it.updatedStock !== null
      ),
    [detailItems]
  );

  return (
    <div className="space-y-5 relative select-none">
      {/* Navigation Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <History size={28} className="text-slate-600 dark:text-slate-400 shrink-0" />
          <div>
            <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 dark:text-slate-100">
              Operational Audit Logs
            </h1>
            <p className="mt-1 text-xs sm:text-sm text-slate-500 dark:text-slate-400">
              Read-only trail of goods receiving, quality inspection, warehouse inventory, and procurement events
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto">
          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 transition"
            >
              <X size={14} />
              <span>Clear Filters</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => loadLogs(filters)}
            disabled={loading}
            className="inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 text-sm font-semibold text-slate-700 dark:text-slate-200 shadow-2xs hover:bg-slate-50 dark:hover:bg-slate-700 hover:text-slate-900 dark:hover:text-white hover:border-slate-400 dark:hover:border-slate-600 transition disabled:opacity-60 shrink-0"
            title="Refresh operational audit logs"
            aria-label="Refresh"
          >
            <RefreshCw size={15} className={loading ? "animate-spin" : ""} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Quick Scope Chips */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => applyQuickPreset("all")}
          className={`rounded-full px-3.5 py-1.5 text-xs font-semibold border transition ${
            !filters.entityType && filters.excludeLogin === "true"
              ? "bg-slate-900 text-white border-slate-900 dark:bg-slate-100 dark:text-slate-900"
              : "bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50"
          }`}
        >
          Operational Activity
        </button>
        <button
          type="button"
          onClick={() => applyQuickPreset("grn")}
          className={`rounded-full px-3.5 py-1.5 text-xs font-semibold border transition ${
            filters.entityType === "receipt_document,stock_inward"
              ? "bg-blue-600 text-white border-blue-600"
              : "bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50"
          }`}
        >
          Goods Receiving & Inspection (GRN)
        </button>
        <button
          type="button"
          onClick={() => applyQuickPreset("warehouse")}
          className={`rounded-full px-3.5 py-1.5 text-xs font-semibold border transition ${
            filters.entityType === "stock_inward,stock_outward,stock_transfer,stock_adjustment,warehouse,inventory_item"
              ? "bg-emerald-600 text-white border-emerald-600"
              : "bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50"
          }`}
        >
          Warehouse Inventory
        </button>
        <button
          type="button"
          onClick={() => applyQuickPreset("no_login")}
          className={`rounded-full px-3.5 py-1.5 text-xs font-semibold border transition ${
            filters.excludeLogin !== "true"
              ? "bg-amber-600 text-white border-amber-600"
              : "bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50"
          }`}
        >
          {filters.excludeLogin === "true" ? "Show Login Events" : "Showing Login Events"}
        </button>
      </div>

      {/* Filters Toolbar */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-sm dark:shadow-slate-950/40">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-5 gap-4 items-end">
          {/* Search Input */}
          <div className="flex flex-col sm:col-span-2 lg:col-span-2 xl:col-span-2">
            <label className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1">
              Search GRN / PO / Vendor / Item / SKU / Warehouse
            </label>
            <div className="relative w-full">
              <Search className="absolute left-3 top-3 h-4 w-4 text-slate-400 pointer-events-none" />
              <input
                type="text"
                value={filters.search}
                onChange={(e) => handleFilterChange("search", e.target.value)}
                placeholder="Search GRN-2026-..., PO-2026-..., Vendor, Item/SKU, Warehouse..."
                className="h-10 w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 pl-9 pr-8 text-sm font-medium text-slate-800 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 shadow-sm outline-none transition-all hover:border-slate-300 dark:hover:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-900 focus:border-blue-500 dark:focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
              />
              {filters.search && (
                <button
                  type="button"
                  onClick={() => handleFilterChange("search", "")}
                  className="absolute inset-y-0 right-0 pr-2.5 flex items-center text-slate-400 hover:text-slate-600 transition"
                  title="Clear search"
                >
                  <X size={14} />
                </button>
              )}
            </div>
          </div>

          {/* Entity Type Filter */}
          <div className="flex flex-col">
            <label className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1">
              Entity Scope
            </label>
            <FilterSelect
              value={filters.entityType}
              onChange={(nextValue) => handleFilterChange("entityType", nextValue)}
              options={entityScopeOptions}
              placeholder="All Entities"
              className="w-full"
            />
          </div>

          {/* Event Type Filter */}
          <div className="flex flex-col">
            <label className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1">
              Event Type
            </label>
            <FilterSelect
              value={filters.action}
              onChange={(nextValue) => handleFilterChange("action", nextValue)}
              options={operationOptions}
              placeholder="All Event Types"
              className="w-full"
            />
          </div>

          {/* Goods Outcome Filter */}
          <div className="flex flex-col">
            <label className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1">
              Goods Inspection Outcome
            </label>
            <FilterSelect
              value={filters.goodsOutcome}
              onChange={(nextValue) => handleFilterChange("goodsOutcome", nextValue)}
              options={[
                { value: "", label: "All Outcomes" },
                { value: "ACCEPTED", label: "Goods Accepted" },
                { value: "REJECTED", label: "Goods Rejected" },
                { value: "DAMAGED", label: "Damaged / Defective" },
                { value: "SHORT", label: "Short Supplied" },
              ]}
              placeholder="All Outcomes"
              className="w-full"
            />
          </div>

          {/* Warehouse Filter */}
          <div className="flex flex-col">
            <label className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1">
              Warehouse
            </label>
            <FilterSelect
              value={filters.warehouseId}
              onChange={(nextValue) => handleFilterChange("warehouseId", nextValue)}
              options={[
                { value: "", label: "All Warehouses" },
                ...(filterOptions.warehouses || []).map((wh) => ({
                  value: wh.id,
                  label: wh.code ? `${wh.name} (${wh.code})` : wh.name,
                })),
              ]}
              placeholder="All Warehouses"
              className="w-full"
            />
          </div>

          {/* Status Filter */}
          <div className="flex flex-col">
            <label className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1">
              Status
            </label>
            <FilterSelect
              value={filters.status}
              onChange={(nextValue) => handleFilterChange("status", nextValue)}
              options={statusOptions}
              placeholder="All Status"
              className="w-full"
            />
          </div>

          {/* Actor Select Filter */}
          <div className="flex flex-col">
            <label className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1">
              Actor (Performed By)
            </label>
            <FilterSelect
              value={filters.performedById}
              onChange={(nextValue) => handleFilterChange("performedById", nextValue)}
              options={[
                { value: "", label: "All Operators" },
                ...(filterOptions.actors || []).map((actor) => ({
                  value: actor.id,
                  label: `${actor.name} (${formatAuditUserRole(actor.role)})`,
                })),
              ]}
              placeholder="All Operators"
              className="w-full"
            />
          </div>

          {/* Role Filter */}
          <div className="flex flex-col">
            <label className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1">
              Role
            </label>
            <FilterSelect
              value={filters.role}
              onChange={(nextValue) => handleFilterChange("role", nextValue)}
              options={roleOptions}
              placeholder="All Roles"
              className="w-full"
            />
          </div>

          {/* Date Range Filters */}
          <div className="grid grid-cols-2 gap-2">
            <div className="flex flex-col">
              <label className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1">
                From
              </label>
              <DateInput
                value={filters.dateFrom}
                max={filters.dateTo || undefined}
                onChange={(nextValue) => handleFilterChange("dateFrom", nextValue)}
                ariaLabel="Audit log date from"
                className="w-full"
              />
            </div>
            <div className="flex flex-col">
              <label className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1">
                To
              </label>
              <DateInput
                value={filters.dateTo}
                min={filters.dateFrom || undefined}
                onChange={(nextValue) => handleFilterChange("dateTo", nextValue)}
                ariaLabel="Audit log date to"
                className="w-full"
              />
            </div>
          </div>
        </div>
      </div>

      {/* Error Panel */}
      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          {error}
        </div>
      )}

      {/* Log Feed Table Grid */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden shadow-sm">
        {loading ? (
          <div className="flex h-64 items-center justify-center">
            <LoadingSpinner size="lg" text="Querying Database Logs..." />
          </div>
        ) : logs.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1460px]">
              <thead className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 text-xs font-semibold text-slate-600 dark:text-slate-300">
                <tr>
                  <th className="px-3.5 py-3 text-left whitespace-nowrap">Event Timestamp</th>
                  <th className="px-3.5 py-3 text-left whitespace-nowrap">Scope / Entity</th>
                  <th className="px-3.5 py-3 text-left whitespace-nowrap">GRN / PO Reference</th>
                  <th className="px-3.5 py-3 text-left whitespace-nowrap">Item / SKU</th>
                  <th className="px-3.5 py-3 text-left whitespace-nowrap">Action Trigger</th>
                  <th className="px-3.5 py-3 text-left whitespace-nowrap">Status</th>
                  <th className="px-3.5 py-3 text-left whitespace-nowrap">Warehouse</th>
                  <th className="px-2.5 py-3 text-right whitespace-nowrap">Received Qty</th>
                  <th className="px-2.5 py-3 text-right whitespace-nowrap text-emerald-700 dark:text-emerald-300">
                    Accepted Qty
                  </th>
                  <th className="px-2.5 py-3 text-right whitespace-nowrap text-amber-700 dark:text-amber-300">
                    Rejected Qty
                  </th>
                  <th className="px-2.5 py-3 text-right whitespace-nowrap text-rose-700 dark:text-rose-300">
                    Damaged / Defective Qty
                  </th>
                  <th className="px-2.5 py-3 text-right whitespace-nowrap text-orange-700 dark:text-orange-300">
                    Short Qty
                  </th>
                  <th className="px-3.5 py-3 text-left whitespace-nowrap">Actor / Operator</th>
                  <th className="px-3.5 py-3 text-left whitespace-nowrap">Remarks Summary</th>
                  <th className="px-3.5 py-3 text-right whitespace-nowrap">View Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs text-slate-700 dark:text-slate-300">
                {logs.map((log) => {
                  const isReceiptRow =
                    log.entity_type === "receipt_document" ||
                    log.entity_type === "stock_inward" ||
                    Boolean(log.grnNumber);

                  const candidateRef =
                    log.grnNumber ||
                    log.inwardNumber ||
                    log.outwardNumber ||
                    log.transferNumber ||
                    log.adjustmentNumber ||
                    log.poNumber ||
                    log.invoiceNumber ||
                    log.comparisonNumber ||
                    log.requestNumber ||
                    log.paymentNumber ||
                    log.referenceNumber;
                  const isRawUuidRef =
                    typeof candidateRef === "string" &&
                    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(candidateRef.trim());
                  const primaryRef =
                    !candidateRef || isRawUuidRef
                      ? log.vendorName || ENTITY_SCOPE_LABELS[log.entity_type] || "—"
                      : candidateRef;

                  const subRef =
                    log.poNumber && log.poNumber !== primaryRef
                      ? `PO: ${log.poNumber}`
                      : log.vendorName || null;

                  const displayStatus = log.status || log.to_status || log.from_status;

                  return (
                    <tr key={log.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition">
                      <td className="px-3.5 py-3 font-mono text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        {formatDateTime(log.created_at)}
                      </td>
                      <td className="px-3.5 py-3 whitespace-nowrap">
                        <span className="inline-block rounded-full bg-slate-100 dark:bg-slate-800 px-2.5 py-0.5 text-[11px] font-semibold text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700">
                          {ENTITY_SCOPE_LABELS[log.entity_type] || formatEnumLabel(log.entity_type)}
                        </span>
                      </td>
                      <td className="px-3.5 py-3">
                        <p className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                          {primaryRef}
                        </p>
                        {subRef && (
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[160px]">
                            {subRef}
                          </p>
                        )}
                      </td>
                      <td className="px-3.5 py-3 max-w-[180px]">
                        {log.itemSummary ? (
                          <span className="font-medium text-slate-800 dark:text-slate-200 line-clamp-2">
                            {log.itemSummary}
                          </span>
                        ) : (
                          <span className="text-slate-300 dark:text-slate-600" />
                        )}
                      </td>
                      <td className="px-3.5 py-3 font-mono text-[11px] font-bold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                        {ACTION_TYPE_LABELS[log.action] || formatEnumLabel(log.action)}
                      </td>
                      <td className="px-3.5 py-3 whitespace-nowrap">
                        {displayStatus ? (
                          <span
                            className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-semibold border ${getStatusBadgeClasses(
                              displayStatus
                            )}`}
                          >
                            {formatEnumLabel(displayStatus)}
                          </span>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="px-3.5 py-3 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {log.warehouseName ? (
                          <span className="font-medium">{log.warehouseName}</span>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="px-2.5 py-3 text-right font-mono font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                        {isReceiptRow ? formatQtyCell(log.receivedQuantity) : ""}
                      </td>
                      <td className="px-2.5 py-3 text-right font-mono font-semibold text-emerald-700 dark:text-emerald-300 whitespace-nowrap">
                        {isReceiptRow ? formatQtyCell(log.acceptedQuantity) : ""}
                      </td>
                      <td className="px-2.5 py-3 text-right font-mono font-semibold text-amber-700 dark:text-amber-300 whitespace-nowrap">
                        {isReceiptRow ? formatQtyCell(log.rejectedQuantity) : ""}
                      </td>
                      <td
                        className="px-2.5 py-3 text-right font-mono font-semibold text-rose-700 dark:text-rose-300 whitespace-nowrap"
                        title={
                          isReceiptRow
                            ? `Damaged: ${log.damagedQuantity ?? 0}, Defective: ${log.defectiveQuantity ?? 0}`
                            : undefined
                        }
                      >
                        {isReceiptRow
                          ? Number(log.damagedQuantity || 0) > 0 && Number(log.defectiveQuantity || 0) > 0
                            ? `${log.damagedQuantity} / ${log.defectiveQuantity}`
                            : Number(log.defectiveQuantity || 0) > 0
                              ? `${log.defectiveQuantity} (Def.)`
                              : formatQtyCell(log.damagedQuantity)
                          : ""}
                      </td>
                      <td className="px-2.5 py-3 text-right font-mono font-semibold text-orange-700 dark:text-orange-300 whitespace-nowrap">
                        {isReceiptRow ? formatQtyCell(log.shortQuantity) : ""}
                      </td>
                      <td className="px-3.5 py-3 whitespace-nowrap">
                        <p className="font-semibold text-slate-900 dark:text-slate-100">
                          {getActorName(log)}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 font-medium">
                          {formatAuditUserRole(log.performed_by?.role || log.new_value?.actorRole)}
                        </p>
                      </td>
                      <td className="px-3.5 py-3 text-slate-500 dark:text-slate-400 max-w-[220px] truncate">
                        {getActivityDescription(log, getActorName(log))}
                      </td>
                      <td className="px-3.5 py-3 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => openDrawer(log.id)}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white transition"
                          title="View Audit Log Details"
                          aria-label="View Audit Log Details"
                        >
                          <Eye size={14} />
                          <span>View Details</span>
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="flex flex-col items-center justify-center py-20 text-slate-400">
            <History size={40} className="text-slate-300 mb-2" />
            <p className="text-sm font-semibold">No operational audit records found</p>
            <p className="text-xs mt-1 text-slate-500">Try loosening your date range or scoping filters.</p>
          </div>
        )}
      </div>

      {/* Pagination Footer */}
      {!loading && totalPages > 1 && (
        <Pagination
          currentPage={filters.page}
          totalPages={totalPages}
          totalItems={total}
          itemsPerPage={filters.limit}
          onPageChange={(page) => setFilters((p) => ({ ...p, page }))}
          isLoading={loading}
          label="audit logs"
        />
      )}

      {/* ── Detail Drawer (Read-Only Audit Log Details) ───────────────────────── */}
      {drawerOpen && (
        <div
          className="fixed inset-0 z-50 overflow-hidden"
          role="dialog"
          aria-modal="true"
          aria-labelledby="audit-log-details-title"
        >
          <div
            className="absolute inset-0 bg-slate-900/40 backdrop-blur-xs transition-opacity"
            onClick={closeDrawer}
          />

          <div className="absolute inset-y-0 right-0 max-w-full flex pl-4 sm:pl-10">
            <div className="w-screen max-w-4xl bg-white dark:bg-slate-900 shadow-xl flex flex-col border-l border-slate-200 dark:border-slate-800">
              {/* Drawer Header */}
              <div className="px-6 py-5 bg-slate-50 dark:bg-slate-800/50 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <h2
                      id="audit-log-details-title"
                      className="text-lg font-bold text-slate-900 dark:text-slate-100"
                    >
                      Audit Log Details
                    </h2>
                    {selectedLog?.action && (
                      <span className="rounded-full bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800 px-2.5 py-0.5 text-xs font-semibold text-blue-700 dark:text-blue-300">
                        {ACTION_TYPE_LABELS[selectedLog.action] || formatEnumLabel(selectedLog.action)}
                      </span>
                    )}
                    {txDetails.grnNumber && (
                      <span className="font-mono text-xs font-bold text-slate-700 dark:text-slate-200">
                        {txDetails.grnNumber}
                      </span>
                    )}
                  </div>
                  {selectedLog && (
                    <p className="text-xs font-mono text-slate-500 dark:text-slate-400 mt-1 break-all">
                      Audit ID: {selectedLog.id} • Event Time: {formatDateTime(selectedLog.created_at)}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={closeDrawer}
                  aria-label="Close modal"
                  className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-600 dark:hover:text-slate-200 transition shrink-0"
                >
                  <X size={20} />
                </button>
              </div>

              {/* Drawer Body */}
              <div className="flex-1 overflow-y-auto px-6 py-6 space-y-6">
                {drawerLoading ? (
                  <div className="flex h-64 items-center justify-center text-slate-400 animate-pulse font-medium">
                    Loading audit log details...
                  </div>
                ) : selectedLog ? (
                  <div className="space-y-6">
                    {isGrnDetail ? (
                      <>
                        {/* Section A – Purchase Order */}
                        <section className="space-y-2.5">
                          <div className="flex items-center gap-2">
                            <FileText size={15} className="text-slate-500" />
                            <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                              Section A – Purchase Order
                            </h3>
                          </div>
                          <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-4 space-y-3 text-sm">
                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                              <div>
                                <p className="text-[11px] font-semibold uppercase text-slate-400">PO Number</p>
                                <p className="font-mono font-bold text-slate-900 dark:text-slate-100">
                                  {secA.poNumber || "N/A"}
                                </p>
                              </div>
                              <div>
                                <p className="text-[11px] font-semibold uppercase text-slate-400">Vendor</p>
                                <p className="font-semibold text-slate-900 dark:text-slate-100">
                                  {secA.vendorName || "N/A"}
                                  {secA.vendorCode && (
                                    <span className="block font-mono text-[11px] text-slate-400">
                                      {secA.vendorCode}
                                    </span>
                                  )}
                                </p>
                              </div>
                              <div>
                                <p className="text-[11px] font-semibold uppercase text-slate-400">PO Date</p>
                                <p className="font-mono text-xs text-slate-900 dark:text-slate-100">
                                  {secA.poDate ? new Date(secA.poDate).toLocaleDateString("en-IN") : "N/A"}
                                </p>
                              </div>
                              <div>
                                <p className="text-[11px] font-semibold uppercase text-slate-400">PO Status</p>
                                <p className="font-semibold text-slate-900 dark:text-slate-100">
                                  {secA.poStatus ? formatEnumLabel(secA.poStatus) : "N/A"}
                                </p>
                              </div>
                            </div>
                            {Array.isArray(secA.orderedItems) && secA.orderedItems.length > 0 && (
                              <div className="border-t border-slate-200/70 dark:border-slate-800 pt-2.5">
                                <p className="text-[11px] font-semibold uppercase text-slate-400 mb-1.5">
                                  Ordered Items & Quantities
                                </p>
                                <div className="flex flex-wrap gap-2">
                                  {secA.orderedItems.map((oi, idx) => (
                                    <span
                                      key={`${oi.sku || oi.itemName}-${idx}`}
                                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 text-xs"
                                    >
                                      <span className="font-semibold text-slate-800 dark:text-slate-100">
                                        {oi.itemName}
                                      </span>
                                      {oi.sku && <span className="font-mono text-slate-400">({oi.sku})</span>}
                                      <span className="font-mono font-bold text-blue-700 dark:text-blue-300">
                                        × {oi.orderedQuantity} {oi.unit || "PCS"}
                                      </span>
                                    </span>
                                  ))}
                                </div>
                              </div>
                            )}
                          </div>
                        </section>

                        {/* Section B – Goods Receiving */}
                        <section className="space-y-2.5">
                          <div className="flex items-center gap-2">
                            <Truck size={15} className="text-slate-500" />
                            <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                              Section B – Goods Receiving
                            </h3>
                          </div>
                          <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-sm">
                            <div>
                              <p className="text-[11px] font-semibold uppercase text-slate-400">GRN Number</p>
                              <p className="font-mono font-bold text-slate-900 dark:text-slate-100">
                                {secB.grnNumber || "N/A"}
                              </p>
                            </div>
                            <div>
                              <p className="text-[11px] font-semibold uppercase text-slate-400">Receipt Date</p>
                              <p className="font-mono text-xs text-slate-900 dark:text-slate-100">
                                {formatDateTime(secB.receiptDate)}
                              </p>
                            </div>
                            <div>
                              <p className="text-[11px] font-semibold uppercase text-slate-400">Warehouse</p>
                              <p className="font-semibold text-slate-900 dark:text-slate-100">
                                {secB.warehouseName || "N/A"}
                                {secB.warehouseCode && ` (${secB.warehouseCode})`}
                              </p>
                            </div>
                            <div>
                              <p className="text-[11px] font-semibold uppercase text-slate-400">Delivery Challan</p>
                              <p className="font-mono text-slate-900 dark:text-slate-100">
                                {secB.deliveryChallanNo || "N/A"}
                              </p>
                            </div>
                            <div>
                              <p className="text-[11px] font-semibold uppercase text-slate-400">Received By</p>
                              <p className="font-semibold text-slate-900 dark:text-slate-100">
                                {secB.receivedBy || selectedActorName}
                              </p>
                            </div>
                            <div>
                              <p className="text-[11px] font-semibold uppercase text-slate-400">
                                Received Qty (Prev / Curr / Total)
                              </p>
                              <p className="font-mono font-bold text-slate-900 dark:text-slate-100">
                                {secB.totalPreviouslyReceivedQuantity ?? 0} / {secB.totalCurrentReceivedQuantity ?? 0} /{" "}
                                {secB.totalReceivedQuantity ?? 0}
                              </p>
                            </div>
                          </div>
                        </section>

                        {/* Section C – Quality Inspection */}
                        <section className="space-y-2.5">
                          <div className="flex items-center justify-between gap-2 flex-wrap">
                            <div className="flex items-center gap-2">
                              <Package size={15} className="text-slate-500" />
                              <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                                Section C – Quality Inspection
                              </h3>
                            </div>
                            {secC.goodsCondition && (
                              <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                                Overall Condition: {formatEnumLabel(secC.goodsCondition)}
                              </span>
                            )}
                          </div>
                          {detailItems.length > 0 && (
                            <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 overflow-x-auto bg-white dark:bg-slate-950/60">
                              <table className="w-full text-xs">
                                <thead className="bg-slate-100/80 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 font-semibold border-b border-slate-200 dark:border-slate-800">
                                  <tr>
                                    <th className="px-3 py-2.5 text-left">Item</th>
                                    <th className="px-2.5 py-2.5 text-right">Ordered</th>
                                    <th className="px-2.5 py-2.5 text-right">Prev Recv</th>
                                    <th className="px-2.5 py-2.5 text-right">Received</th>
                                    <th className="px-2.5 py-2.5 text-right">Total Recv</th>
                                    <th className="px-2.5 py-2.5 text-right text-emerald-700 dark:text-emerald-300">
                                      Accepted
                                    </th>
                                    <th className="px-2.5 py-2.5 text-right text-amber-700 dark:text-amber-300">
                                      Rejected
                                    </th>
                                    <th className="px-2.5 py-2.5 text-right text-rose-700 dark:text-rose-300">
                                      Damaged
                                    </th>
                                    <th className="px-2.5 py-2.5 text-right text-rose-700 dark:text-rose-300">
                                      Defective
                                    </th>
                                    <th className="px-2.5 py-2.5 text-right text-orange-700 dark:text-orange-300">
                                      Short
                                    </th>
                                    <th className="px-2.5 py-2.5 text-right">Pending PO</th>
                                    <th className="px-2.5 py-2.5 text-right text-blue-700 dark:text-blue-300">
                                      Inv. Posted
                                    </th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                                  {detailItems.map((item, idx) => (
                                    <tr key={`${item.sku || item.itemName}-${idx}`}>
                                      <td className="px-3 py-2.5">
                                        <p className="font-semibold text-slate-900 dark:text-slate-100">
                                          {item.itemName || "Item"}
                                        </p>
                                        {item.sku && (
                                          <p className="font-mono text-[11px] text-slate-400">SKU: {item.sku}</p>
                                        )}
                                        {item.inspectionRemarks && (
                                          <p className="text-[11px] text-slate-500 mt-0.5">
                                            {item.inspectionRemarks}
                                          </p>
                                        )}
                                      </td>
                                      <td className="px-2.5 py-2.5 text-right font-mono">
                                        {item.orderedQuantity ?? "—"}
                                      </td>
                                      <td className="px-2.5 py-2.5 text-right font-mono text-slate-500">
                                        {item.previouslyReceivedQuantity ?? 0}
                                      </td>
                                      <td className="px-2.5 py-2.5 text-right font-mono font-semibold">
                                        {item.currentReceivedQuantity ?? item.receivedQuantity ?? "—"}
                                      </td>
                                      <td className="px-2.5 py-2.5 text-right font-mono font-semibold">
                                        {item.totalReceivedQuantity ?? "—"}
                                      </td>
                                      <td className="px-2.5 py-2.5 text-right font-mono font-bold text-emerald-700 dark:text-emerald-300">
                                        {item.acceptedQuantity ?? "—"}
                                      </td>
                                      <td className="px-2.5 py-2.5 text-right font-mono font-semibold text-amber-700 dark:text-amber-300">
                                        {item.rejectedQuantity ?? 0}
                                      </td>
                                      <td className="px-2.5 py-2.5 text-right font-mono font-semibold text-rose-700 dark:text-rose-300">
                                        {item.damagedQuantity ?? 0}
                                      </td>
                                      <td className="px-2.5 py-2.5 text-right font-mono font-semibold text-rose-700 dark:text-rose-300">
                                        {item.defectiveQuantity ?? 0}
                                      </td>
                                      <td className="px-2.5 py-2.5 text-right font-mono font-semibold text-orange-700 dark:text-orange-300">
                                        {item.shortQuantity ?? 0}
                                      </td>
                                      <td className="px-2.5 py-2.5 text-right font-mono text-slate-600 dark:text-slate-300">
                                        {item.remainingPoQuantity ?? item.shortQuantity ?? 0}
                                      </td>
                                      <td className="px-2.5 py-2.5 text-right font-mono font-bold text-blue-700 dark:text-blue-300">
                                        {item.inventoryPostedQuantity ?? 0}
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          )}
                          {secC.inspectionRemarks && (
                            <p className="text-xs text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-950/60 border border-slate-200/70 dark:border-slate-800 rounded-lg px-3 py-2">
                              <span className="font-semibold">Inspection Remarks:</span> {secC.inspectionRemarks}
                            </p>
                          )}
                        </section>

                        {/* Section D – Inventory Posting */}
                        <section className="space-y-2.5">
                          <div className="flex items-center gap-2">
                            <WarehouseIcon size={15} className="text-slate-500" />
                            <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                              Section D – Inventory Posting
                            </h3>
                          </div>
                          <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-4 space-y-3 text-sm">
                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                              <div>
                                <p className="text-[11px] font-semibold uppercase text-slate-400">
                                  Accepted Qty Posted
                                </p>
                                <p className="font-mono font-bold text-emerald-700 dark:text-emerald-300">
                                  {secD.acceptedQuantityPosted ?? 0}
                                </p>
                              </div>
                              <div>
                                <p className="text-[11px] font-semibold uppercase text-slate-400">Warehouse</p>
                                <p className="font-semibold text-slate-900 dark:text-slate-100">
                                  {secD.warehouseName || "N/A"}
                                </p>
                              </div>
                              <div>
                                <p className="text-[11px] font-semibold uppercase text-slate-400">Inward Reference</p>
                                <p className="font-mono font-bold text-slate-900 dark:text-slate-100">
                                  {secD.inwardNumber || "Not Posted Yet"}
                                </p>
                              </div>
                              <div>
                                <p className="text-[11px] font-semibold uppercase text-slate-400">
                                  Stock Movement #
                                </p>
                                <p className="font-mono text-xs text-slate-900 dark:text-slate-100">
                                  {secD.stockMovementNumbers?.length
                                    ? secD.stockMovementNumbers.join(", ")
                                    : "N/A"}
                                </p>
                              </div>
                              <div>
                                <p className="text-[11px] font-semibold uppercase text-slate-400">
                                  Posting Timestamp
                                </p>
                                <p className="font-mono text-xs text-slate-900 dark:text-slate-100">
                                  {secD.postingTimestamp ? formatDateTime(secD.postingTimestamp) : "Pending / N/A"}
                                </p>
                              </div>
                              <div>
                                <p className="text-[11px] font-semibold uppercase text-slate-400">Posting Status</p>
                                <p className="font-semibold text-slate-900 dark:text-slate-100">
                                  {secD.inventoryPostingStatus
                                    ? formatEnumLabel(secD.inventoryPostingStatus)
                                    : "N/A"}
                                </p>
                              </div>
                            </div>

                            {Array.isArray(secD.stockChanges) && secD.stockChanges.length > 0 && (
                              <div className="rounded-lg border border-slate-200 dark:border-slate-800 overflow-x-auto bg-white dark:bg-slate-900">
                                <table className="w-full text-xs">
                                  <thead className="bg-slate-100/70 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-slate-800">
                                    <tr>
                                      <th className="px-3 py-2 text-left">Item / SKU</th>
                                      <th className="px-3 py-2 text-left">Movement #</th>
                                      <th className="px-3 py-2 text-right">Previous Stock</th>
                                      <th className="px-3 py-2 text-right text-emerald-700 dark:text-emerald-300">
                                        Posted Change
                                      </th>
                                      <th className="px-3 py-2 text-right font-bold">Updated Stock</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                                    {secD.stockChanges.map((sc, idx) => (
                                      <tr key={`${sc.movementNumber || sc.itemName}-${idx}`}>
                                        <td className="px-3 py-2">
                                          <span className="font-semibold text-slate-900 dark:text-slate-100">
                                            {sc.itemName}
                                          </span>
                                          {sc.sku && (
                                            <span className="ml-1.5 font-mono text-[11px] text-slate-400">
                                              ({sc.sku})
                                            </span>
                                          )}
                                        </td>
                                        <td className="px-3 py-2 font-mono text-[11px] text-slate-500">
                                          {sc.movementNumber || "—"}
                                        </td>
                                        <td className="px-3 py-2 text-right font-mono">{sc.previousStock ?? "—"}</td>
                                        <td className="px-3 py-2 text-right font-mono font-bold text-emerald-700 dark:text-emerald-300">
                                          {formatSignedDelta(sc.acceptedQuantityPosted ?? sc.changeQuantity)}
                                        </td>
                                        <td className="px-3 py-2 text-right font-mono font-bold text-slate-900 dark:text-slate-100">
                                          {sc.updatedStock ?? "—"}
                                        </td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            )}
                          </div>
                        </section>

                        {/* Section E – Approval History */}
                        <section className="space-y-2.5">
                          <div className="flex items-center gap-2">
                            <CheckCircle2 size={15} className="text-slate-500" />
                            <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                              Section E – Approval History
                            </h3>
                          </div>
                          <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-4 space-y-3 text-sm">
                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                              <div>
                                <p className="text-[11px] font-semibold uppercase text-slate-400">Submitted By</p>
                                <p className="font-semibold text-slate-900 dark:text-slate-100">
                                  {secE.submittedBy || "N/A"}
                                  {secE.submittedAt && (
                                    <span className="block font-mono text-[11px] text-slate-400">
                                      {formatDateTime(secE.submittedAt)}
                                    </span>
                                  )}
                                </p>
                              </div>
                              <div>
                                <p className="text-[11px] font-semibold uppercase text-slate-400">Verified By</p>
                                <p className="font-semibold text-slate-900 dark:text-slate-100">
                                  {secE.verifiedBy || secE.approvedBy || "N/A"}
                                  {(secE.verifiedAt || secE.approvedAt) && (
                                    <span className="block font-mono text-[11px] text-slate-400">
                                      {formatDateTime(secE.verifiedAt || secE.approvedAt)}
                                    </span>
                                  )}
                                </p>
                              </div>
                              <div>
                                <p className="text-[11px] font-semibold uppercase text-slate-400">
                                  Approved By & Role
                                </p>
                                <p className="font-semibold text-slate-900 dark:text-slate-100">
                                  {secE.approvedBy || "Pending"}
                                  {secE.approverRole && ` (${formatAuditUserRole(secE.approverRole)})`}
                                </p>
                              </div>
                              <div>
                                <p className="text-[11px] font-semibold uppercase text-slate-400">
                                  Approval Status
                                </p>
                                <p className="font-semibold text-slate-900 dark:text-slate-100">
                                  {secE.approvalStatus ? formatEnumLabel(secE.approvalStatus) : "N/A"}
                                </p>
                              </div>
                              <div className="sm:col-span-2">
                                <p className="text-[11px] font-semibold uppercase text-slate-400">Remarks</p>
                                <p className="text-xs font-medium text-slate-700 dark:text-slate-200">
                                  {selectedActivityDescription}
                                </p>
                              </div>
                            </div>
                          </div>
                        </section>

                        {/* Section F – Supporting Documents */}
                        <section className="space-y-2.5">
                          <div className="flex items-center gap-2">
                            <Paperclip size={15} className="text-slate-500" />
                            <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                              Section F – Supporting Documents
                            </h3>
                          </div>
                          <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-4 space-y-2 text-xs">
                            <div className="flex flex-wrap gap-6 text-slate-600 dark:text-slate-300">
                              <span>
                                <strong className="text-slate-800 dark:text-slate-100">Delivery Challan #:</strong>{" "}
                                {secF.deliveryChallanNo || "None recorded"}
                              </span>
                              <span>
                                <strong className="text-slate-800 dark:text-slate-100">Vendor Invoice Ref #:</strong>{" "}
                                {secF.vendorInvoiceNo || "None recorded"}
                              </span>
                            </div>
                            {Array.isArray(secF.attachments) && secF.attachments.length > 0 ? (
                              <div className="space-y-1.5 pt-2">
                                {secF.attachments.map((att, idx) => (
                                  <a
                                    key={att.id || `${att.fileName}-${idx}`}
                                    href={resolveAttachmentHref(att.fileUrl)}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-medium text-blue-700 dark:text-blue-300 hover:bg-blue-50/50 transition"
                                  >
                                    <span className="truncate">
                                      {att.category ? `[${formatEnumLabel(att.category)}] ` : ""}
                                      {att.fileName || "Attachment"}
                                    </span>
                                    <ExternalLink size={13} className="shrink-0" />
                                  </a>
                                ))}
                              </div>
                            ) : (
                              <p className="text-slate-400 pt-1">
                                No uploaded supporting attachments stored on this receipt.
                              </p>
                            )}
                          </div>
                        </section>
                      </>
                    ) : (
                      <>
                        {/* Non-GRN Transaction & Reference Details */}
                        <section className="space-y-2.5">
                          <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                            Transaction & Reference Details
                          </h3>
                          <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-4 grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm text-slate-600 dark:text-slate-300">
                            <div>
                              <p className="text-[11px] font-semibold uppercase text-slate-400">Scope / Module</p>
                              <p className="font-semibold text-slate-900 dark:text-slate-100">
                                {ENTITY_SCOPE_LABELS[selectedLog.entity_type] ||
                                  formatEnumLabel(selectedLog.entity_type)}
                              </p>
                            </div>
                            <div>
                              <p className="text-[11px] font-semibold uppercase text-slate-400">Reference Number</p>
                              <p className="font-mono font-bold text-slate-900 dark:text-slate-100">
                                {txDetails.referenceNumber || selectedLog.referenceNumber || selectedLog.entity_id}
                              </p>
                            </div>
                            {txDetails.vendorName && (
                              <div>
                                <p className="text-[11px] font-semibold uppercase text-slate-400">Vendor</p>
                                <p className="font-semibold text-slate-900 dark:text-slate-100">
                                  {txDetails.vendorName}
                                </p>
                              </div>
                            )}
                            {(txDetails.warehouseName || txDetails.sourceWarehouseName) && (
                              <div>
                                <p className="text-[11px] font-semibold uppercase text-slate-400">Warehouse</p>
                                <p className="font-semibold text-slate-900 dark:text-slate-100">
                                  {txDetails.sourceWarehouseName && txDetails.destinationWarehouseName
                                    ? `${txDetails.sourceWarehouseName} → ${txDetails.destinationWarehouseName}`
                                    : txDetails.warehouseName}
                                </p>
                              </div>
                            )}
                            <div>
                              <p className="text-[11px] font-semibold uppercase text-slate-400">Performed By</p>
                              <p className="font-semibold text-slate-900 dark:text-slate-100">
                                {selectedActorName} ({selectedActorRole})
                              </p>
                            </div>
                            <div>
                              <p className="text-[11px] font-semibold uppercase text-slate-400">Timestamp</p>
                              <p className="font-mono text-xs text-slate-900 dark:text-slate-100">
                                {formatDateTime(selectedLog.created_at)}
                              </p>
                            </div>
                          </div>
                        </section>

                        <section className="space-y-2.5">
                          <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                            Activity Description & Status
                          </h3>
                          <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-4 space-y-2">
                            <p className="text-sm text-slate-800 dark:text-slate-200 font-semibold">
                              {selectedActivityDescription}
                            </p>
                            {(selectedLog.from_status || selectedLog.to_status) && (
                              <p className="text-xs text-slate-500">
                                Status: {formatEnumLabel(selectedLog.from_status || "Initial")} →{" "}
                                {formatEnumLabel(selectedLog.to_status || "N/A")}
                              </p>
                            )}
                          </div>
                        </section>

                        {detailItems.length > 0 && hasStockDeltaColumns && (
                          <section className="space-y-2.5">
                            <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                              Warehouse Stock Impact
                            </h3>
                            <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 overflow-x-auto bg-white dark:bg-slate-950/60">
                              <table className="w-full text-xs">
                                <thead className="bg-slate-100/80 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-800">
                                  <tr>
                                    <th className="px-3 py-2.5 text-left">Item / SKU</th>
                                    <th className="px-3 py-2.5 text-right">Previous Qty</th>
                                    <th className="px-3 py-2.5 text-right">Change</th>
                                    <th className="px-3 py-2.5 text-right font-bold">New Qty</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                                  {detailItems.map((item, idx) => (
                                    <tr key={`${item.sku || item.itemName}-${idx}`}>
                                      <td className="px-3 py-2.5">
                                        <span className="font-semibold">{item.itemName}</span>
                                        {item.sku && (
                                          <span className="ml-1.5 font-mono text-[11px] text-slate-400">
                                            ({item.sku})
                                          </span>
                                        )}
                                      </td>
                                      <td className="px-3 py-2.5 text-right font-mono">
                                        {item.previousStock ?? "—"}
                                      </td>
                                      <td className="px-3 py-2.5 text-right font-mono font-semibold">
                                        {formatSignedDelta(item.changeQuantity)}
                                      </td>
                                      <td className="px-3 py-2.5 text-right font-mono font-bold">
                                        {item.updatedStock ?? "—"}
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          </section>
                        )}
                      </>
                    )}

                    {/* Chronological Related Events Timeline (shown for all records with related events) */}
                    {Array.isArray(selectedLog.relatedEvents) && selectedLog.relatedEvents.length > 0 && (
                      <section className="space-y-2.5">
                        <div className="flex items-center gap-2">
                          <Clock size={15} className="text-slate-500" />
                          <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                            Chronological Lifecycle Trail ({selectedLog.relatedEvents.length})
                          </h3>
                        </div>
                        <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-4 space-y-3">
                          {selectedLog.relatedEvents.map((ev) => (
                            <div
                              key={`${ev.log_source || "audit"}-${ev.id}`}
                              className={`border-l-2 pl-3 py-0.5 text-xs ${
                                ev.id === selectedLog.id
                                  ? "border-blue-600 dark:border-blue-400"
                                  : "border-slate-300 dark:border-slate-700"
                              }`}
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="font-mono font-bold text-slate-900 dark:text-slate-100">
                                  {ACTION_TYPE_LABELS[ev.action] || formatEnumLabel(ev.action)}
                                </span>
                                <span className="font-mono text-[11px] text-slate-400">
                                  {formatDateTime(ev.created_at)}
                                </span>
                              </div>
                              <p className="text-slate-600 dark:text-slate-300 mt-0.5">
                                {ev.remarks || getActivityDescription(ev, getActorName(ev))}
                              </p>
                              <p className="text-[11px] text-slate-400 mt-0.5">
                                By {getActorName(ev)} (
                                {formatAuditUserRole(ev.performed_by?.role || ev.new_value?.actorRole)})
                                {ev.from_status || ev.to_status
                                  ? ` • ${formatEnumLabel(ev.from_status || "INITIAL")} → ${formatEnumLabel(
                                      ev.to_status || "-"
                                    )}`
                                  : ""}
                              </p>
                            </div>
                          ))}
                        </div>
                      </section>
                    )}

                    {/* Client Information */}
                    <section className="space-y-2.5">
                      <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                        Client Information
                      </h3>
                      <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-4 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs text-slate-600 dark:text-slate-300">
                        <div>
                          <span className="font-semibold block text-slate-400 uppercase text-[10px]">
                            IP Address
                          </span>
                          <span className="font-mono text-slate-900 dark:text-slate-100">
                            {selectedLog.ip_address || "N/A"}
                          </span>
                        </div>
                        <div>
                          <span className="font-semibold block text-slate-400 uppercase text-[10px]">
                            Browser
                          </span>
                          <span className="font-medium text-slate-900 dark:text-slate-100">
                            {selectedClientInfo.browser}
                          </span>
                        </div>
                        <div>
                          <span className="font-semibold block text-slate-400 uppercase text-[10px]">
                            Operating System
                          </span>
                          <span className="font-medium text-slate-900 dark:text-slate-100">
                            {selectedClientInfo.os}
                          </span>
                        </div>
                      </div>
                    </section>
                  </div>
                ) : null}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default AuditLogsList;
export { AuditLogsList };
