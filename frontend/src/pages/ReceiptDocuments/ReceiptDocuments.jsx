import { useCallback, useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  ClipboardCheck,
  Download,
  Edit3,
  Eye,
  FileCheck2,
  FilePlus2,
  History,
  PackageCheck,
  Plus,
  RotateCcw,
  Search,
  Send,
  ShieldAlert,
  Upload,
  X,
  XCircle,
  Clock,
  CheckCircle2,
  AlertTriangle,
} from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "../../context/AuthContext";
import { PERMISSIONS, hasPermission, normalizeRoleKey } from "../../config/permissions";
import { isWarehouseAuthenticated } from "../Warehouse/warehouseAuth";
import {
  RECEIPT_STATUS_OPTIONS,
  fetchReceiptAttachmentBlob,
  getReceiptDocumentById,
  getReceiptDocuments,
  submitReceiptDocument,
} from "../../services/receiptDocumentService";
import StatusBadge from "../../components/common/StatusBadge";
import LoadingSpinner from "../../components/common/LoadingSpinner";

const INITIAL_FILTERS = {
  search: "",
  vendorId: "",
  department: "",
  warehouseId: "",
  status: "",
  dateFrom: "",
  dateTo: "",
};

const formatDate = (value) => {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
};

const formatQty = (value) => {
  const n = Number(value || 0);
  return Number.isInteger(n) ? String(n) : n.toFixed(2);
};

export default function ReceiptDocuments() {
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuth();

  const isWarehouseRoute = location.pathname.startsWith("/warehouse");
  const baseRoute = isWarehouseRoute ? "/warehouse/receipt-documents" : "/receipt-documents";
  const isWarehouseSession = !user && isWarehouseAuthenticated();
  const roleKey = normalizeRoleKey(user?.role);
  const isAdminPortal = !isWarehouseRoute && roleKey === "SUPER_ADMIN";
  const canManage = isWarehouseSession || hasPermission(user, PERMISSIONS.MANAGE_RECEIPT_DOCUMENTS);
  const canVerify = !isWarehouseSession && hasPermission(user, PERMISSIONS.VERIFY_RECEIPT_DOCUMENTS);
  const actionBtnClass = isAdminPortal
    ? "inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-transparent transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0090B8] cursor-pointer"
    : "rounded-lg p-1.5 cursor-pointer";
  const actionIconClass = isAdminPortal ? "h-[21px] w-[21px] shrink-0" : "h-4 w-4";

  const [loading, setLoading] = useState(true);
  const [submittingId, setSubmittingId] = useState(null);
  const [items, setItems] = useState([]);
  const [summary, setSummary] = useState({
    totalReceipts: 0,
    draftCount: 0,
    pendingVerificationCount: 0,
    acceptedCount: 0,
    partiallyAcceptedCount: 0,
    rejectedCount: 0,
  });
  const [filterOptions, setFilterOptions] = useState({
    vendors: [],
    warehouses: [],
    departments: [],
  });
  const [filters, setFilters] = useState(INITIAL_FILTERS);
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState({ page: 1, limit: 10, total: 0, totalPages: 1 });

  const [historyModal, setHistoryModal] = useState({
    open: false,
    loading: false,
    receipt: null,
  });

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const data = await getReceiptDocuments({ ...filters, page, limit: 10 });
      setItems(Array.isArray(data?.items) ? data.items : []);
      if (data?.summary) setSummary(data.summary);
      if (data?.filterOptions) setFilterOptions(data.filterOptions);
      if (data?.pagination) setPagination(data.pagination);
    } catch (error) {
      toast.error(error?.response?.data?.message || "Failed to load Receipt Documents.");
    } finally {
      setLoading(false);
    }
  }, [filters, page]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleFilterChange = (field, value) => {
    setFilters((prev) => ({ ...prev, [field]: value }));
    setPage(1);
  };

  const handleResetFilters = () => {
    setFilters(INITIAL_FILTERS);
    setPage(1);
  };

  const handleSubmitReceipt = async (receipt) => {
    setSubmittingId(receipt.id);
    try {
      await submitReceiptDocument(receipt.id);
      toast.success(`${receipt.grn_number} submitted for verification.`);
      await loadData();
    } catch (error) {
      toast.error(error?.response?.data?.message || "Unable to submit Receipt Document.");
    } finally {
      setSubmittingId(null);
    }
  };

  const handleDownloadPrimaryAttachment = async (receipt) => {
    const firstAtt = receipt.attachments?.[0];
    if (!firstAtt) {
      toast.error("No uploaded document attached to this receipt yet.");
      return;
    }
    try {
      const blob = await fetchReceiptAttachmentBlob(receipt.id, firstAtt.id, false);
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = firstAtt.original_file_name || `${receipt.grn_number}.pdf`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
    } catch (error) {
      toast.error(error?.response?.data?.message || "Failed to download document.");
    }
  };

  const handleOpenHistory = async (receipt) => {
    setHistoryModal({ open: true, loading: true, receipt: null });
    try {
      const full = await getReceiptDocumentById(receipt.id);
      setHistoryModal({ open: true, loading: false, receipt: full });
    } catch (error) {
      toast.error(error?.response?.data?.message || "Failed to load receipt history.");
      setHistoryModal({ open: false, loading: false, receipt: null });
    }
  };

  const summaryCards = [
    {
      label: "Total Receipts",
      value: summary.totalReceipts ?? 0,
      icon: ClipboardCheck,
      accent: "text-sky-600 dark:text-sky-400 bg-sky-500/10 border-sky-500/20",
    },
    {
      label: "Draft",
      value: summary.draftCount ?? 0,
      icon: FilePlus2,
      accent: "text-slate-600 dark:text-slate-300 bg-slate-500/10 border-slate-500/20",
    },
    {
      label: "Pending Verification",
      value: summary.pendingVerificationCount ?? 0,
      icon: Clock,
      accent: "text-amber-600 dark:text-amber-400 bg-amber-500/10 border-amber-500/20",
    },
    {
      label: "Accepted",
      value: summary.acceptedCount ?? 0,
      icon: CheckCircle2,
      accent: "text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 border-emerald-500/20",
    },
    {
      label: "Partially Accepted",
      value: summary.partiallyAcceptedCount ?? 0,
      icon: AlertTriangle,
      accent: "text-indigo-600 dark:text-indigo-400 bg-indigo-500/10 border-indigo-500/20",
    },
    {
      label: "Rejected",
      value: summary.rejectedCount ?? 0,
      icon: XCircle,
      accent: "text-rose-600 dark:text-rose-400 bg-rose-500/10 border-rose-500/20",
    },
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white flex items-center gap-2.5">
            <PackageCheck className="h-7 w-7 text-[#0090B8] dark:text-[#00E5FF]" />
            Receipt Documents
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Track Purchase Order deliveries, quality inspection, verification approvals, and Warehouse stock posting.
          </p>
        </div>

        {canManage && (
          <button
            type="button"
            data-testid="create-receipt-btn"
            onClick={() => navigate(`${baseRoute}/new`)}
            className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#0090B8] to-sky-500 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition-all hover:brightness-110 cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            Create Receipt Document
          </button>
        )}
      </div>

      {/* 6 Summary Cards */}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
        {summaryCards.map((card) => {
          const Icon = card.icon;
          return (
            <div
              key={card.label}
              className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-xs"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  {card.label}
                </span>
                <span className={`rounded-lg border p-1.5 ${card.accent}`}>
                  <Icon className="h-4 w-4" />
                </span>
              </div>
              <p className="mt-2 text-2xl font-bold text-slate-900 dark:text-white">
                {card.value}
              </p>
            </div>
          );
        })}
      </div>

      {/* Filter Bar - aligned single desktop row */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-xs">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-[minmax(190px,1.5fr)_repeat(4,minmax(120px,1fr))_minmax(130px,0.9fr)_minmax(130px,0.9fr)_auto] xl:items-end">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
              Search
            </label>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={filters.search}
                onChange={(e) => handleFilterChange("search", e.target.value)}
                placeholder="Receipt ID, PO #, Vendor..."
                className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 pl-9 pr-3 text-xs text-slate-800 dark:text-slate-100 focus:border-[#0090B8] focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
              Vendor
            </label>
            <select
              value={filters.vendorId}
              onChange={(e) => handleFilterChange("vendorId", e.target.value)}
              className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 text-xs text-slate-800 dark:text-slate-100 focus:border-[#0090B8] focus:outline-none"
            >
              <option value="">All Vendors</option>
              {filterOptions.vendors.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
              Department
            </label>
            <select
              value={filters.department}
              onChange={(e) => handleFilterChange("department", e.target.value)}
              className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 text-xs text-slate-800 dark:text-slate-100 focus:border-[#0090B8] focus:outline-none"
            >
              <option value="">All Departments</option>
              {filterOptions.departments.map((dept) => (
                <option key={dept} value={dept}>
                  {dept}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
              Warehouse
            </label>
            <select
              value={filters.warehouseId}
              onChange={(e) => handleFilterChange("warehouseId", e.target.value)}
              className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 text-xs text-slate-800 dark:text-slate-100 focus:border-[#0090B8] focus:outline-none"
            >
              <option value="">All Warehouses</option>
              {filterOptions.warehouses.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name} ({w.code}){w.city ? ` — ${w.city}` : ""}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
              Status
            </label>
            <select
              value={filters.status}
              onChange={(e) => handleFilterChange("status", e.target.value)}
              className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 text-xs text-slate-800 dark:text-slate-100 focus:border-[#0090B8] focus:outline-none"
            >
              <option value="">All Statuses</option>
              {RECEIPT_STATUS_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
              Receipt Date From
            </label>
            <input
              type="date"
              value={filters.dateFrom}
              onChange={(e) => handleFilterChange("dateFrom", e.target.value)}
              className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 text-xs text-slate-800 dark:text-slate-100 focus:border-[#0090B8] focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
              Receipt Date To
            </label>
            <input
              type="date"
              value={filters.dateTo}
              onChange={(e) => handleFilterChange("dateTo", e.target.value)}
              className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 text-xs text-slate-800 dark:text-slate-100 focus:border-[#0090B8] focus:outline-none"
            />
          </div>

          <div>
            <button
              type="button"
              onClick={handleResetFilters}
              className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 cursor-pointer whitespace-nowrap"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset Filters
            </button>
          </div>
        </div>
      </div>

      {/* 13-Column Receipt Table */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs overflow-hidden">
        {loading ? (
          <div className="flex h-64 items-center justify-center">
            <LoadingSpinner label="Loading Receipt Documents..." />
          </div>
        ) : items.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 text-center px-4">
            <FileCheck2 className="h-12 w-12 text-slate-300 dark:text-slate-700 mb-3" />
            <h3 className="text-base font-semibold text-slate-800 dark:text-slate-200">
              No Receipt Documents found
            </h3>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400 max-w-md">
              Create a Receipt Document against an approved Purchase Order to inspect deliveries and update Warehouse stock upon verification.
            </p>
            {canManage && (
              <button
                type="button"
                data-testid="create-receipt-empty-btn"
                onClick={() => navigate(`${baseRoute}/new`)}
                className="mt-4 inline-flex items-center gap-2 rounded-xl bg-[#0090B8] px-4 py-2 text-sm font-semibold text-white hover:brightness-110 cursor-pointer"
              >
                <Plus className="h-4 w-4" />
                Create Receipt Document
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1280px] text-left text-xs">
              <thead className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-800/60 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="px-3.5 py-3">Receipt ID</th>
                  <th className="px-3.5 py-3">PO Number</th>
                  <th className="px-3.5 py-3">Vendor Name</th>
                  <th className="px-3.5 py-3">Department</th>
                  <th className="px-3.5 py-3">Receipt Date</th>
                  <th className="px-3.5 py-3">Warehouse</th>
                  <th className="px-3.5 py-3">Received By</th>
                  <th className="px-3.5 py-3 text-right">Total Items</th>
                  <th className="px-3.5 py-3 text-right">Accepted Qty</th>
                  <th className="px-3.5 py-3 text-right">Rejected Qty</th>
                  <th className="px-3.5 py-3">Receipt Status</th>
                  <th className="px-3.5 py-3">Created By</th>
                  <th
                    className={
                      isAdminPortal
                        ? "px-4 py-3 text-right whitespace-nowrap min-w-[200px] sticky right-0 z-10 bg-slate-50/95 dark:bg-slate-800/95 backdrop-blur-xs border-l border-slate-200/70 dark:border-slate-700/70"
                        : "px-3.5 py-3 text-right"
                    }
                  >
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {items.map((row) => {
                  const status = String(row.status || "").toUpperCase();
                  const isEditable =
                    canManage && (status === "DRAFT" || status === "RETURNED_FOR_CORRECTION");
                  const isVerifiableStatus = [
                    "SUBMITTED",
                    "PENDING_VERIFICATION",
                    "UNDER_REVIEW",
                    "ON_HOLD",
                    "HOLD",
                  ].includes(status);
                  const rowRequiredRole = normalizeRoleKey(row.required_approval_role);
                  const canVerifyRow =
                    canVerify &&
                    isVerifiableStatus &&
                    (roleKey === "SUPER_ADMIN" ||
                      ((!rowRequiredRole || rowRequiredRole === roleKey) &&
                        !(user?.id && (row.created_by_id === user.id || row.submitted_by_id === user.id))));
                  const hasAttachment = (row.attachments?.length || 0) > 0;

                  return (
                    <tr
                      key={row.id}
                      className="group hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <td className="px-3.5 py-3 font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => navigate(`${baseRoute}/${row.id}`)}
                          className="text-[#0090B8] dark:text-[#00E5FF] hover:underline cursor-pointer"
                        >
                          {row.grn_number}
                        </button>
                      </td>
                      <td className="px-3.5 py-3 font-medium text-slate-700 dark:text-slate-200 whitespace-nowrap">
                        {row.purchase_order?.po_number || "—"}
                      </td>
                      <td className="px-3.5 py-3 text-slate-700 dark:text-slate-200 max-w-[160px] truncate">
                        {row.vendor?.name || row.vendor_name || "—"}
                      </td>
                      <td className="px-3.5 py-3 text-slate-600 dark:text-slate-300">
                        {row.department || "—"}
                      </td>
                      <td className="px-3.5 py-3 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {formatDate(row.receipt_date || row.created_at)}
                      </td>
                      <td className="px-3.5 py-3 text-slate-600 dark:text-slate-300">
                        {row.warehouse ? `${row.warehouse.name}` : "—"}
                      </td>
                      <td className="px-3.5 py-3 text-slate-600 dark:text-slate-300">
                        {row.received_by || row.receiver_name || "—"}
                      </td>
                      <td className="px-3.5 py-3 text-right font-semibold text-slate-700 dark:text-slate-200">
                        {row.totals?.totalItems ?? row.items?.length ?? 0}
                      </td>
                      <td className="px-3.5 py-3 text-right font-semibold text-emerald-600 dark:text-emerald-400">
                        {formatQty(row.totals?.totalAcceptedQuantity)}
                      </td>
                      <td className="px-3.5 py-3 text-right font-semibold text-rose-600 dark:text-rose-400">
                        {formatQty(row.totals?.totalRejectedQuantity)}
                      </td>
                      <td className="px-3.5 py-3">
                        <div className="flex flex-col gap-1">
                          <StatusBadge status={row.status} />
                          {row.inventory_posting_status === "POSTED" && (
                            <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                              <CheckCircle2 className="h-3 w-3" /> Inventory Posted
                            </span>
                          )}
                          {row.inventory_posting_status === "FAILED" && (
                            <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-rose-600 dark:text-rose-400">
                              <ShieldAlert className="h-3 w-3" /> Stock Failed
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-3.5 py-3 text-slate-600 dark:text-slate-300">
                        {row.created_by_name || "—"}
                      </td>
                      <td
                        className={
                          isAdminPortal
                            ? "px-4 py-3 whitespace-nowrap min-w-[200px] sticky right-0 z-10 bg-white/95 dark:bg-slate-900/95 group-hover:bg-slate-50/95 dark:group-hover:bg-slate-800/95 backdrop-blur-xs border-l border-slate-100 dark:border-slate-800"
                            : "px-3.5 py-3"
                        }
                      >
                        <div
                          className={
                            isAdminPortal
                              ? "inline-flex w-full items-center justify-end gap-2.5 flex-nowrap"
                              : "flex items-center justify-end gap-1"
                          }
                        >
                          {canVerifyRow && (
                            <button
                              type="button"
                              title="Verify / Approve / Reject Receipt"
                              aria-label="Verify Receipt"
                              onClick={() => navigate(`${baseRoute}/${row.id}`)}
                              className={
                                isAdminPortal
                                  ? "inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer whitespace-nowrap"
                                  : "inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700 cursor-pointer whitespace-nowrap"
                              }
                            >
                              {isAdminPortal && <ClipboardCheck className="h-5 w-5 shrink-0" />}
                              <span>Verify</span>
                            </button>
                          )}
                          <button
                            type="button"
                            title="View Details"
                            aria-label="View Details"
                            onClick={() => navigate(`${baseRoute}/${row.id}`)}
                            className={`${actionBtnClass} ${
                              isAdminPortal
                                ? "text-[#0090B8] dark:text-sky-400 hover:bg-sky-50 dark:hover:bg-sky-900/30 hover:border-sky-200 dark:hover:border-sky-800"
                                : "text-slate-600 dark:text-slate-300 hover:bg-sky-50 dark:hover:bg-sky-900/30 hover:text-[#0090B8]"
                            }`}
                          >
                            <Eye className={actionIconClass} />
                          </button>

                          {isEditable && (
                            <button
                              type="button"
                              title="Edit Receipt"
                              aria-label="Edit Receipt"
                              onClick={() => navigate(`${baseRoute}/${row.id}?mode=edit`)}
                              className={`${actionBtnClass} ${
                                isAdminPortal
                                  ? "text-amber-600 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-900/30 hover:border-amber-200 dark:hover:border-amber-800"
                                  : "text-slate-600 dark:text-slate-300 hover:bg-amber-50 dark:hover:bg-amber-900/30 hover:text-amber-600"
                              }`}
                            >
                              <Edit3 className={actionIconClass} />
                            </button>
                          )}

                          {isEditable && (
                            <button
                              type="button"
                              title="Upload Documents"
                              aria-label="Upload Documents"
                              onClick={() => navigate(`${baseRoute}/${row.id}?mode=edit#documents`)}
                              className={`${actionBtnClass} ${
                                isAdminPortal
                                  ? "text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-900/30 hover:border-indigo-200 dark:hover:border-indigo-800"
                                  : "text-slate-600 dark:text-slate-300 hover:bg-indigo-50 dark:hover:bg-indigo-900/30 hover:text-indigo-600"
                              }`}
                            >
                              <Upload className={actionIconClass} />
                            </button>
                          )}

                          {isEditable && (
                            <button
                              type="button"
                              title="Submit for Verification"
                              aria-label="Submit for Verification"
                              disabled={submittingId === row.id}
                              onClick={() => handleSubmitReceipt(row)}
                              className={`${actionBtnClass} ${
                                isAdminPortal
                                  ? "text-emerald-600 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-900/30 hover:border-emerald-200 dark:hover:border-emerald-800 disabled:opacity-50"
                                  : "text-emerald-600 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-900/30 disabled:opacity-50"
                              }`}
                            >
                              <Send className={actionIconClass} />
                            </button>
                          )}

                          {hasAttachment && (
                            <button
                              type="button"
                              title="Download Document"
                              aria-label="Download Document"
                              onClick={() => handleDownloadPrimaryAttachment(row)}
                              className={`${actionBtnClass} ${
                                isAdminPortal
                                  ? "text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-900/30 hover:border-blue-200 dark:hover:border-blue-800"
                                  : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                              }`}
                            >
                              <Download className={actionIconClass} />
                            </button>
                          )}

                          <button
                            type="button"
                            title="View History"
                            aria-label="View History"
                            onClick={() => handleOpenHistory(row)}
                            className={`${actionBtnClass} ${
                              isAdminPortal
                                ? "text-violet-600 dark:text-violet-400 hover:bg-violet-50 dark:hover:bg-violet-900/30 hover:border-violet-200 dark:hover:border-violet-800"
                                : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                            }`}
                          >
                            <History className={actionIconClass} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination */}
        {!loading && items.length > 0 && (
          <div className="flex flex-col gap-2 border-t border-slate-200 dark:border-slate-800 px-4 py-3 sm:flex-row sm:items-center sm:justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>
              Showing page {pagination.page} of {pagination.totalPages} ({pagination.total} total receipts)
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={pagination.page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-1.5 font-semibold disabled:opacity-40 cursor-pointer"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={pagination.page >= pagination.totalPages}
                onClick={() => setPage((p) => p + 1)}
                className="rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-1.5 font-semibold disabled:opacity-40 cursor-pointer"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>

      {/* History Modal */}
      {historyModal.open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-2xl rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 px-5 py-4">
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  Receipt Verification & Inventory History
                </h2>
                {historyModal.receipt && (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {historyModal.receipt.grn_number} — PO {historyModal.receipt.purchase_order?.po_number}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setHistoryModal({ open: false, loading: false, receipt: null })}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="max-h-[70vh] overflow-y-auto p-5 space-y-5 text-xs">
              {historyModal.loading ? (
                <div className="flex h-32 items-center justify-center">
                  <LoadingSpinner label="Loading history..." />
                </div>
              ) : (
                <>
                  <div>
                    <h3 className="mb-2 font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Verification Timeline
                    </h3>
                    {(historyModal.receipt?.verificationHistory || []).length === 0 ? (
                      <p className="text-slate-500">No verification transitions recorded yet.</p>
                    ) : (
                      <div className="space-y-2">
                        {historyModal.receipt.verificationHistory.map((h) => (
                          <div
                            key={h.id}
                            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 p-3"
                          >
                            <div className="flex items-center justify-between font-semibold text-slate-800 dark:text-slate-200">
                              <span>{h.action} ({h.from_status || "—"} → {h.to_status || "—"})</span>
                              <span className="text-slate-400">{formatDate(h.created_at)}</span>
                            </div>
                            {h.remarks && <p className="mt-1 text-slate-600 dark:text-slate-300">{h.remarks}</p>}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div>
                    <h3 className="mb-2 font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Inventory Stock Movements
                    </h3>
                    {(historyModal.receipt?.stockMovements || []).length === 0 ? (
                      <p className="text-slate-500">
                        No inventory stock movements posted yet (inventory updates only after verification approval).
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {historyModal.receipt.stockMovements.map((m) => (
                          <div
                            key={m.id}
                            className="rounded-xl border border-emerald-200 dark:border-emerald-900/50 bg-emerald-50/50 dark:bg-emerald-950/20 p-3"
                          >
                            <div className="flex items-center justify-between font-semibold text-emerald-800 dark:text-emerald-300">
                              <span>
                                {m.item?.item_name} (+{formatQty(m.quantity)} {m.item?.uom || ""})
                              </span>
                              <span>{m.reference_number}</span>
                            </div>
                            <p className="mt-1 text-slate-600 dark:text-slate-300">
                              Warehouse: {m.warehouse?.name} | Stock: {formatQty(m.previous_stock)} → {formatQty(m.new_stock)}
                            </p>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
