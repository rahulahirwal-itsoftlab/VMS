import { useState, useEffect, useCallback } from "react";
import { History, X, RefreshCw, Eye, Search } from "lucide-react";
import { useSearchParams } from "react-router-dom";
import { getAuditLogs, getAuditLogById } from "../../services/auditService";
import { getManagersLookup } from "../../services/lookupService";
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
  FINANCE_HEAD: "Finance",
  FINANCE: "Finance",
  L3: "Finance",
  MANAGER: "Manager",
  L2: "Manager",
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

  if (edgeMatch) {
    browser = `Microsoft Edge (${edgeMatch[1]})`;
  } else if (operaMatch) {
    browser = `Opera (${operaMatch[1]})`;
  } else if (chromeMatch && !/Edg|OPR/i.test(ua)) {
    browser = `Google Chrome (${chromeMatch[1]})`;
  } else if (firefoxMatch) {
    browser = `Mozilla Firefox (${firefoxMatch[1]})`;
  } else if (safariMatch || (/Safari/i.test(ua) && !/Chrome|Chromium/i.test(ua))) {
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

const ACTION_DESCRIPTION_TEMPLATES = {
  login_success: (actor, entity) => `${actor} authenticated and logged into the VMS Portal (${entity}).`,
  login_failed: (actor) => `Failed login attempt recorded for ${actor}.`,
  logout: (actor) => `${actor} signed out of the VMS Portal.`,
  user_created: (actor) => `New user account created by ${actor}.`,
  user_updated: (actor) => `User account profile updated by ${actor}.`,
  user_deleted: (actor) => `User account soft-deleted and deactivated by ${actor}.`,
  user_restored: (actor) => `Soft-deleted user account restored by ${actor}.`,
  status_updated: (actor) => `User account status updated by ${actor}.`,
  password_reset: (actor) => `Account password reset performed by ${actor}.`,
  vendor_created: (actor) => `Vendor record created by ${actor}.`,
  vendor_approved: (actor) => `Vendor registration approved by ${actor}.`,
  vendor_rejected: (actor) => `Vendor registration rejected by ${actor}.`,
  po_created: (actor) => `Purchase order created by ${actor}.`,
  po_updated: (actor) => `Purchase order updated by ${actor}.`,
  invoice_created: (actor) => `Invoice created by ${actor}.`,
  invoice_approved: (actor) => `Invoice approved at workflow stage by ${actor}.`,
  invoice_rejected: (actor) => `Invoice rejected by ${actor}.`,
  payment_processed: (actor) => `Payment transaction processed by ${actor}.`,
};

const getActivityDescription = (log, actorName) => {
  if (!log) return "N/A";
  const trimmedRemarks = typeof log.remarks === "string" ? log.remarks.trim() : "";
  if (trimmedRemarks) {
    return trimmedRemarks;
  }

  const normalizedAction = String(log.action || "").trim().toLowerCase();
  const entityLabel = formatEnumLabel(log.entity_type || "record");
  const safeActor = actorName && actorName !== "N/A" ? actorName : "System";

  if (ACTION_DESCRIPTION_TEMPLATES[normalizedAction]) {
    return ACTION_DESCRIPTION_TEMPLATES[normalizedAction](safeActor, entityLabel);
  }

  if (normalizedAction) {
    const actionLabel = formatEnumLabel(normalizedAction);
    const statusSuffix =
      log.from_status && log.to_status
        ? ` (Status changed from ${formatEnumLabel(log.from_status)} to ${formatEnumLabel(log.to_status)})`
        : log.to_status
          ? ` (Status: ${formatEnumLabel(log.to_status)})`
          : "";
    return `${actionLabel} performed on ${entityLabel} by ${safeActor}${statusSuffix}.`;
  }

  return "N/A";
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
    status: searchParams.get("status") || "",
    performedById: searchParams.get("performedById") || "",
    dateFrom: searchParams.get("dateFrom") || "",
    dateTo: searchParams.get("dateTo") || "",
    page: Number(searchParams.get("page")) || 1,
    limit: 15,
  }));

  // ── Active Lookups & Detail Drawer States ──────────────────────────────────
  const [actorsList, setActorsList] = useState([]);
  const [selectedLog, setSelectedLog] = useState(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerLoading, setDrawerLoading] = useState(false);

  // ── Sync URL Search Parameters ───────────────────────────────────────────
  const syncURL = useCallback((f) => {
    const params = {};
    if (f.search && f.search.trim()) params.search = f.search.trim();
    if (f.entityType) params.entityType = f.entityType;
    if (f.action) params.action = f.action;
    if (f.status) params.status = f.status;
    if (f.performedById) params.performedById = f.performedById;
    if (f.dateFrom) params.dateFrom = f.dateFrom;
    if (f.dateTo) params.dateTo = f.dateTo;
    if (f.page > 1) params.page = String(f.page);
    setSearchParams(params, { replace: true });
  }, [setSearchParams]);

  // ── Fetch Audit Logs ───────────────────────────────────────────────────────
  const loadLogs = useCallback(async (params) => {
    try {
      setLoading(true);
      setError(null);
      
      const query = { ...params };
      if (!query.search || !query.search.trim()) delete query.search;
      if (!query.entityType) delete query.entityType;
      if (!query.action) delete query.action;
      if (!query.status) delete query.status;
      if (!query.performedById) delete query.performedById;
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
    const timer = setTimeout(() => {
      syncURL(filters);
      loadLogs(filters);
    }, filters.search ? 300 : 0);
    return () => clearTimeout(timer);
  }, [
    filters.search,
    filters.entityType,
    filters.action,
    filters.status,
    filters.performedById,
    filters.dateFrom,
    filters.dateTo,
    filters.page,
    syncURL,
    loadLogs,
  ]);

  // Load actors lookup cache once
  useEffect(() => {
    const fetchActors = async () => {
      try {
        const managers = await getManagersLookup();
        setActorsList(managers);
      } catch (err) {
        console.error(err);
      }
    };
    fetchActors();
  }, []);

  const handleFilterChange = (key, val) => {
    setFilters((prev) => ({ ...prev, [key]: val, page: 1 }));
  };

  const resetFilters = () => {
    const defaultFilters = {
      search: "",
      entityType: "",
      action: "",
      status: "",
      performedById: "",
      dateFrom: "",
      dateTo: "",
      page: 1,
      limit: 15,
    };
    setFilters(defaultFilters);
    setSearchParams({}, { replace: true });
    loadLogs(defaultFilters);
  };

  // ── Open Detail Drawer ─────────────────────────────────────────────────────
  const closeDrawer = useCallback(() => {
    setDrawerOpen(false);
  }, []);

  useEffect(() => {
    if (!drawerOpen) return undefined;
    const handleKeyDown = (event) => {
      if (event.key === "Escape") {
        closeDrawer();
      }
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
    if (!log?.performed_by) return "N/A";
    const name = `${log.performed_by.first_name || ""} ${log.performed_by.last_name || ""}`.trim();
    return name || log.performed_by.email || "N/A";
  };

  const selectedClientInfo = parseUserAgentDetails(selectedLog?.user_agent);
  const selectedActorName = getActorName(selectedLog);
  const selectedActorRole = formatAuditUserRole(selectedLog?.performed_by?.role);
  const selectedActivityDescription = getActivityDescription(selectedLog, selectedActorName);

  return (
    <div className="space-y-6 relative select-none">
      {/* Navigation Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <History size={28} className="text-slate-600 dark:text-slate-400 shrink-0" />
          <div>
            <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 dark:text-slate-100">Operational Audit Logs</h1>
            <p className="mt-1 text-xs sm:text-sm text-slate-500 dark:text-slate-400">Read-only historical trail of system modifications and administrative events</p>
          </div>
        </div>

        {/* Refresh button at extreme top-right corner of the Operational Audit Log section */}
        <button
          type="button"
          onClick={() => loadLogs(filters)}
          disabled={loading}
          className="inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 text-sm font-semibold text-slate-700 dark:text-slate-200 shadow-2xs hover:bg-slate-50 dark:hover:bg-slate-700 hover:text-slate-900 dark:hover:text-white hover:border-slate-400 dark:hover:border-slate-600 transition disabled:opacity-60 shrink-0 self-start sm:self-auto"
          title="Refresh operational audit logs"
          aria-label="Refresh"
        >
          <RefreshCw size={15} className={loading ? "animate-spin" : ""} />
          <span>Refresh</span>
        </button>
      </div>

      {/* Filters Toolbar */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-sm dark:shadow-slate-950/40">
        <div className="flex flex-wrap gap-4 items-end">
          {/* Search Input */}
          <div className="flex flex-col flex-1 min-w-full sm:min-w-[220px] lg:min-w-[200px]">
            <label className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1">Search</label>
            <div className="relative w-full">
              <Search className="absolute left-3 top-3 h-4 w-4 text-slate-400 pointer-events-none" />
              <input
                type="text"
                value={filters.search}
                onChange={(e) => handleFilterChange("search", e.target.value)}
                placeholder="Search audit logs..."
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
          <div className="flex flex-col flex-1 min-w-full sm:min-w-[170px] lg:min-w-[150px] xl:min-w-[140px]">
            <label className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1">Entity Scope</label>
            <FilterSelect
              value={filters.entityType}
              onChange={(nextValue) => handleFilterChange("entityType", nextValue)}
              options={[
                { value: "", label: "All Entities" },
                { value: "user", label: "User Accounts" },
                { value: "vendor", label: "Vendors" },
                { value: "purchase_order", label: "Purchase Orders" },
                { value: "invoice", label: "Invoices" },
                { value: "payment", label: "Payments" },
                { value: "three_way_match", label: "3-Way Match" },
              ]}
              placeholder="All Entities"
              className="w-full"
            />
          </div>

          {/* Action Filter */}
          <div className="flex flex-col flex-1 min-w-full sm:min-w-[170px] lg:min-w-[150px] xl:min-w-[140px]">
            <label className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1">Operation Type</label>
            <FilterSelect
              value={filters.action}
              onChange={(nextValue) => handleFilterChange("action", nextValue)}
              options={[
                { value: "", label: "All Actions" },
                { value: "user_created", label: "User Created" },
                { value: "user_updated", label: "User Updated" },
                { value: "user_deleted", label: "User Deleted" },
                { value: "password_reset", label: "Password Reset" },
                { value: "vendor_created", label: "Vendor Created" },
                { value: "vendor_approved", label: "Vendor Approved" },
                { value: "invoice_approved", label: "Invoice Approved" },
                { value: "payment_processed", label: "Payment Processed" },
              ]}
              placeholder="All Actions"
              className="w-full"
            />
          </div>

          {/* Status Filter */}
          <div className="flex flex-col flex-1 min-w-full sm:min-w-[150px] lg:min-w-[130px] xl:min-w-[120px]">
            <label className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1">Status</label>
            <FilterSelect
              value={filters.status}
              onChange={(nextValue) => handleFilterChange("status", nextValue)}
              options={[
                { value: "", label: "All Status" },
                { value: "PENDING", label: "Pending" },
                { value: "APPROVED", label: "Approved" },
                { value: "REJECTED", label: "Rejected" },
                { value: "ACTIVE", label: "Active" },
                { value: "INACTIVE", label: "Inactive" },
                { value: "PAID", label: "Paid" },
              ]}
              placeholder="All Status"
              className="w-full"
            />
          </div>

          {/* Actor Select Filter */}
          <div className="flex flex-col flex-1 min-w-full sm:min-w-[180px] lg:min-w-[160px] xl:min-w-[150px]">
            <label className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1">Performed By</label>
            <FilterSelect
              value={filters.performedById}
              onChange={(nextValue) => handleFilterChange("performedById", nextValue)}
              options={[
                { value: "", label: "All Administrators" },
                ...actorsList.map((actor) => ({ value: actor.value, label: actor.name })),
              ]}
              placeholder="All Administrators"
              className="w-full"
            />
          </div>

          {/* Date Range Filters */}
          <div className="flex flex-col flex-1 min-w-full sm:min-w-[160px] lg:min-w-[145px] xl:min-w-[135px]">
            <label className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1">Date From</label>
            <DateInput
              value={filters.dateFrom}
              max={filters.dateTo || undefined}
              onChange={(nextValue) => handleFilterChange("dateFrom", nextValue)}
              ariaLabel="Audit log date from"
              className="w-full"
            />
          </div>

          <div className="flex flex-col flex-1 min-w-full sm:min-w-[160px] lg:min-w-[145px] xl:min-w-[135px]">
            <label className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1">Date To</label>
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
      {/* Error Panel */}
      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          {error}
        </div>
      )}

      {/* Log Feed Table Grid */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden shadow-sm">
        {loading ? (
          <div className="flex h-64 items-center justify-center">
            <LoadingSpinner size="lg" text="Querying Database Logs..." />
          </div>
        ) : logs.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-200">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <tr>
                  <th className="px-5 py-4 text-left">Event Timestamp</th>
                  <th className="px-5 py-4 text-left">Scope / Entity</th>
                  <th className="px-5 py-4 text-left">Action Trigger</th>
                  <th className="px-5 py-4 text-left">Actor (Operator)</th>
                  <th className="px-5 py-4 text-left">Remarks Summary</th>
                  <th className="px-5 py-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm text-slate-700">
                {logs.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50/50 transition">
                    <td className="px-5 py-4 font-mono text-xs text-slate-500">
                      {new Date(log.created_at).toLocaleString("en-IN")}
                    </td>
                    <td className="px-5 py-4">
                      <span className="inline-block rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700 border border-slate-200">
                        {formatEnumLabel(log.entity_type)}
                      </span>
                    </td>
                    <td className="px-5 py-4 font-mono text-xs font-bold text-slate-900">
                      {formatEnumLabel(log.action)}
                    </td>
                    <td className="px-5 py-4">
                      <p className="font-semibold text-slate-900">{getActorName(log)}</p>
                      <p className="text-xs text-slate-500 font-medium">{formatAuditUserRole(log.performed_by?.role)}</p>
                    </td>
                    <td className="px-5 py-4 text-slate-500 text-xs max-w-xs truncate">
                      {getActivityDescription(log, getActorName(log))}
                    </td>
                    <td className="px-5 py-4 text-right">
                      <button
                        type="button"
                        onClick={() => openDrawer(log.id)}
                        className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-600 transition"
                        title="View Audit Log Details"
                        aria-label="View Audit Log Details"
                      >
                        <Eye size={16} />
                      </button>
                    </td>
                  </tr>
                ))}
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

      {/* ── Detail Drawer (Audit Log Details) ───────────────────────────────── */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 overflow-hidden" role="dialog" aria-modal="true" aria-labelledby="audit-log-details-title">
          <div className="absolute inset-0 bg-slate-900/40 backdrop-blur-xs transition-opacity" onClick={closeDrawer} />

          <div className="absolute inset-y-0 right-0 max-w-full flex pl-6 sm:pl-10">
            <div className="w-screen max-w-2xl bg-white dark:bg-slate-900 shadow-xl flex flex-col border-l border-slate-200 dark:border-slate-800">
              {/* Drawer Header */}
              <div className="px-6 py-5 bg-slate-50 dark:bg-slate-800/50 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <h2 id="audit-log-details-title" className="text-lg font-bold text-slate-900 dark:text-slate-100">
                    Audit Log Details
                  </h2>
                  {selectedLog && (
                    <p className="text-xs font-mono text-slate-500 dark:text-slate-400 mt-1 break-all">
                      UUID: {selectedLog.id}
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
                    {/* 1. Activity Information */}
                    <section className="space-y-2.5">
                      <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                        Activity Information
                      </h3>
                      <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-4 space-y-3.5 text-sm text-slate-600 dark:text-slate-300">
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/60 dark:border-slate-800 pb-2.5">
                          <span className="font-semibold">Action Trigger</span>
                          <span className="font-mono text-slate-950 dark:text-slate-100 font-bold">
                            {selectedLog.action ? formatEnumLabel(selectedLog.action) : "N/A"}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/60 dark:border-slate-800 pb-2.5">
                          <span className="font-semibold">Operator Actor</span>
                          <span className="text-slate-950 dark:text-slate-100 font-bold">
                            {selectedActorName}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/60 dark:border-slate-800 pb-2.5">
                          <span className="font-semibold">User Role</span>
                          <span className="inline-flex items-center rounded-full bg-blue-50 dark:bg-blue-950/60 border border-blue-200/70 dark:border-blue-800 px-2.5 py-0.5 text-xs font-semibold text-blue-700 dark:text-blue-300">
                            {selectedActorRole}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold">Timestamp</span>
                          <span className="text-slate-950 dark:text-slate-100 font-mono text-xs">
                            {selectedLog.created_at
                              ? new Date(selectedLog.created_at).toLocaleString("en-IN")
                              : "N/A"}
                          </span>
                        </div>
                      </div>
                    </section>

                    {/* 2. Activity Description */}
                    <section className="space-y-2.5">
                      <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                        Activity Description
                      </h3>
                      <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-4 space-y-2">
                        <p className="text-sm text-slate-700 dark:text-slate-200 leading-relaxed font-semibold">
                          {selectedActivityDescription}
                        </p>
                        {(selectedLog.from_status || selectedLog.to_status) && (
                          <p className="text-xs text-slate-500 dark:text-slate-400">
                            Status Transition:{" "}
                            <span className="font-semibold text-slate-700 dark:text-slate-200">
                              {selectedLog.from_status ? formatEnumLabel(selectedLog.from_status) : "N/A"}
                            </span>
                            {" → "}
                            <span className="font-semibold text-slate-700 dark:text-slate-200">
                              {selectedLog.to_status ? formatEnumLabel(selectedLog.to_status) : "N/A"}
                            </span>
                          </p>
                        )}
                      </div>
                    </section>

                    {/* 3. Client Information */}
                    <section className="space-y-2.5">
                      <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                        Client Information
                      </h3>
                      <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-4 space-y-3.5 text-sm text-slate-600 dark:text-slate-300">
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/60 dark:border-slate-800 pb-2.5">
                          <span className="font-semibold">IP Address</span>
                          <span className="text-slate-950 dark:text-slate-100 font-mono text-xs">
                            {selectedLog.ip_address || "N/A"}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/60 dark:border-slate-800 pb-2.5">
                          <span className="font-semibold">Browser</span>
                          <span className="text-slate-950 dark:text-slate-100 font-medium text-xs">
                            {selectedClientInfo.browser}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold">Operating System</span>
                          <span className="text-slate-950 dark:text-slate-100 font-medium text-xs">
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
