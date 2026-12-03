import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  CheckCircle2,
  Clock,
  Download,
  Edit3,
  Eye,
  FileSpreadsheet,
  GitCompareArrows,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  X,
  XCircle,
} from "lucide-react";

import { useAuth } from "../../context/AuthContext";
import { hasPermission, PERMISSIONS } from "../../config/permissions";
import {
  COMPARISON_STATUS_OPTIONS,
  downloadProtectedDocument,
  getQuotationComparisons,
  submitQuotationComparison,
} from "../../services/quotationComparisonService";
import { DEPARTMENT_OPTIONS } from "../../services/productRequestService";
import { getErrorMessage, notify } from "../../utils/feedback";
import Button from "../../components/common/Button";
import ConfirmationModal from "../../components/common/ConfirmationModal";
import DataTable from "../../components/common/DataTable";
import DateInput from "../../components/common/DateInput";
import EmptyState from "../../components/common/EmptyState";
import FilterSelect from "../../components/common/FilterSelect";
import LoadingSpinner from "../../components/common/LoadingSpinner";
import Pagination from "../../components/common/Pagination";
import StatusBadge from "../../components/common/StatusBadge";

const fmtDate = (val) => {
  if (!val) return "-";
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return "-";
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
};

const money = (val, cur = "INR") => {
  if (val === null || val === undefined) return "N/A";
  return `${cur || "INR"} ${Number(val).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
};

const SummaryCard = ({ title, value, icon: Icon, tone }) => {
  const tones = {
    blue: "text-[#0090B8] bg-sky-50 border-sky-200/80 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-800",
    slate: "text-slate-600 bg-slate-100 border-slate-200/80 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700",
    amber: "text-amber-600 bg-amber-50 border-amber-200/80 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800",
    green: "text-emerald-600 bg-emerald-50 border-emerald-200/80 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800",
    red: "text-red-600 bg-red-50 border-red-200/80 dark:bg-red-950/40 dark:text-red-300 dark:border-red-800",
  };

  return (
    <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-sm flex items-center justify-between gap-3">
      <div className="min-w-0">
        <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 truncate">
          {title}
        </p>
        <p className="mt-1.5 text-2xl font-extrabold font-heading text-slate-900 dark:text-slate-100 tabular-nums">
          {Number(value || 0).toLocaleString("en-IN")}
        </p>
      </div>
      <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border ${tones[tone]}`}>
        <Icon size={18} />
      </span>
    </div>
  );
};

const CompareQuotationsList = () => {
  const { user } = useAuth();
  const navigate = useNavigate();

  const canManage = hasPermission(user, PERMISSIONS.MANAGE_QUOTATION_COMPARISONS);

  const [comparisons, setComparisons] = useState([]);
  const [summary, setSummary] = useState({
    total: 0,
    draft: 0,
    pendingApproval: 0,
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
    status: "",
    startDate: "",
    endDate: "",
    page: 1,
    limit: 10,
  });

  const [submitTarget, setSubmitTarget] = useState(null);
  const [submitRemarks, setSubmitRemarks] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const [docsTarget, setDocsTarget] = useState(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      setFilters((prev) =>
        prev.search === searchInput ? prev : { ...prev, search: searchInput, page: 1 },
      );
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const loadComparisons = useCallback(async () => {
    try {
      setLoading(true);
      setError("");
      const res = await getQuotationComparisons(filters);
      setComparisons(res.comparisons);
      setSummary(res.summary);
      setPagination({
        page: res.page,
        limit: res.limit,
        total: res.total,
        totalPages: res.totalPages,
      });
    } catch (err) {
      setError(getErrorMessage(err, "Failed to load quotation comparisons."));
    } finally {
      setLoading(false);
    }
  }, [filters]);

  useEffect(() => {
    loadComparisons();
  }, [loadComparisons]);

  const departmentOptions = useMemo(() => {
    const merged = Array.from(
      new Set([...DEPARTMENT_OPTIONS, ...(summary.departments || [])]),
    ).sort();
    return [
      { value: "", label: "All Departments" },
      ...merged.map((dept) => ({ value: dept, label: dept })),
    ];
  }, [summary.departments]);

  const clearFilters = () => {
    setSearchInput("");
    setFilters({
      search: "",
      department: "",
      status: "",
      startDate: "",
      endDate: "",
      page: 1,
      limit: 10,
    });
  };

  const handleConfirmSubmit = async () => {
    if (!submitTarget) return;
    try {
      setSubmitting(true);
      await submitQuotationComparison(submitTarget.id, submitRemarks.trim());
      notify.success(`Comparison ${submitTarget.comparisonNumber} submitted for approval.`);
      setSubmitTarget(null);
      setSubmitRemarks("");
      await loadComparisons();
    } catch (err) {
      notify.error(getErrorMessage(err, "Unable to submit comparison for approval."));
    } finally {
      setSubmitting(false);
    }
  };

  const handleDownloadAllDocs = async (row) => {
    const quotationDocs = (row.quotations || []).filter((q) => q.hasPdf && q.documentDownloadUrl);
    if (!quotationDocs.length && !(row.supportingDocuments || []).length) {
      notify.info("No quotation PDF or supporting documents uploaded yet.");
      return;
    }
    setDocsTarget(row);
  };

  const columns = [
    {
      key: "comparisonNumber",
      label: "Comparison ID",
      render: (value, row) => (
        <button
          type="button"
          onClick={() => navigate(`/compare-quotations/${row.id}`)}
          className="font-mono font-bold text-[#0090B8] hover:underline text-left cursor-pointer whitespace-nowrap"
        >
          {value}
        </button>
      ),
    },
    {
      key: "productRequest",
      label: "Purchase Request ID",
      render: (_, row) => (
        <div className="min-w-[140px]">
          <p className="font-mono text-xs font-bold text-slate-900 dark:text-slate-100">
            {row.productRequest?.requestNumber || "-"}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[190px]">
            {row.productRequest?.productName || ""}
          </p>
        </div>
      ),
    },
    { key: "department", label: "Department" },
    {
      key: "vendorCount",
      label: "No. of Vendors",
      render: (value) => (
        <span className="inline-flex items-center rounded-lg bg-slate-100 dark:bg-slate-800 px-2.5 py-0.5 text-xs font-bold text-slate-700 dark:text-slate-200 tabular-nums">
          {Number(value || 0)}
        </span>
      ),
    },
    {
      key: "lowestQuotationAmount",
      label: "Lowest Quotation Amount",
      render: (value, row) => (
        <span className="font-bold text-slate-900 dark:text-slate-100 tabular-nums whitespace-nowrap">
          {money(value, row.currency)}
        </span>
      ),
    },
    {
      key: "recommendedVendor",
      label: "Recommended Vendor",
      render: (_, row) =>
        row.recommendedVendor?.name ? (
          <div className="min-w-[140px]">
            <p className="font-semibold text-slate-900 dark:text-slate-100">
              {row.recommendedVendor.name}
            </p>
            <p className="text-[11px] text-slate-400 font-mono">
              {row.recommendedVendor.vendorCode}
            </p>
          </div>
        ) : (
          <span className="text-xs italic text-slate-400">Not selected</span>
        ),
    },
    {
      key: "createdBy",
      label: "Created By",
      render: (value) => value || "-",
    },
    {
      key: "createdAt",
      label: "Created Date",
      render: (value) => <span className="whitespace-nowrap">{fmtDate(value)}</span>,
    },
    {
      key: "status",
      label: "Status",
      render: (value) => <StatusBadge status={value} />,
    },
    {
      key: "actions",
      label: "Actions",
      render: (_, row) => {
        const isEditable =
          canManage && ["DRAFT", "RETURNED_FOR_CORRECTION"].includes(row.status);
        const canSubmit =
          isEditable &&
          row.vendorCount >= 2 &&
          Boolean(row.recommendedVendorId) &&
          Boolean(row.selectionReason);

        return (
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => navigate(`/compare-quotations/${row.id}`)}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition cursor-pointer"
            >
              <Eye size={13} /> View
            </button>

            {isEditable && (
              <button
                type="button"
                onClick={() => navigate(`/compare-quotations/${row.id}?tab=quotations`)}
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/40 px-2.5 text-xs font-semibold text-blue-700 dark:text-blue-300 hover:bg-blue-100 transition cursor-pointer"
              >
                <Edit3 size={13} /> Edit
              </button>
            )}

            <button
              type="button"
              onClick={() => navigate(`/compare-quotations/${row.id}?tab=compare`)}
              className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#0090B8] hover:bg-[#007799] px-2.5 text-xs font-semibold text-white transition cursor-pointer"
            >
              <GitCompareArrows size={13} /> Compare
            </button>

            {canSubmit && (
              <button
                type="button"
                onClick={() => {
                  setSubmitRemarks("");
                  setSubmitTarget(row);
                }}
                className="inline-flex h-8 items-center gap-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 px-2.5 text-xs font-semibold text-white transition cursor-pointer"
              >
                <Send size={13} /> Submit
              </button>
            )}

            <button
              type="button"
              onClick={() => handleDownloadAllDocs(row)}
              title="Download quotation documents"
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition cursor-pointer"
            >
              <Download size={13} /> Docs
            </button>
          </div>
        );
      },
    },
  ];

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-slate-900 dark:text-slate-100 font-heading sm:text-3xl flex items-center gap-2.5">
            <GitCompareArrows className="text-[#0090B8]" size={26} />
            Compare Quotation
          </h1>
          <p className="mt-1 text-xs sm:text-sm text-slate-500 dark:text-slate-400">
            Compare vendor quotations side-by-side against Purchase Requests, upload PDFs, recommend a vendor, and route through approvals to generate Purchase Orders.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={loadComparisons}
            className="inline-flex h-10 items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition cursor-pointer"
          >
            <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
            Refresh
          </button>
          {canManage && (
            <Button
              variant="primary"
              leftIcon={Plus}
              onClick={() => navigate("/compare-quotations/new")}
            >
              Create New Comparison
            </Button>
          )}
        </div>
      </div>

      {/* 5 Summary Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <SummaryCard title="Total Comparisons" value={summary.total} icon={FileSpreadsheet} tone="blue" />
        <SummaryCard title="Draft" value={summary.draft} icon={Edit3} tone="slate" />
        <SummaryCard title="Pending Approval" value={summary.pendingApproval} icon={Clock} tone="amber" />
        <SummaryCard title="Approved" value={summary.approved} icon={CheckCircle2} tone="green" />
        <SummaryCard title="Rejected" value={summary.rejected} icon={XCircle} tone="red" />
      </div>

      {/* Single-Row Desktop Filters */}
      <section
        aria-label="Compare Quotation filters"
        className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 sm:p-4 shadow-sm"
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 items-end min-[1150px]:flex min-[1150px]:flex-nowrap min-[1150px]:items-end min-[1150px]:gap-2 xl:gap-2.5">
          {/* Search */}
          <div className="sm:col-span-2 md:col-span-3 lg:col-span-2 min-w-0 min-[1150px]:flex-[1.35] min-[1150px]:min-w-[150px]">
            <label
              htmlFor="comparison-search"
              className="mb-1.5 block truncate text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400"
            >
              Search
            </label>
            <div className="relative">
              <Search
                size={15}
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
              />
              <input
                id="comparison-search"
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search Comparison, PR #, Vendor..."
                aria-label="Search comparisons"
                className="h-10 w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 pl-8 pr-7 text-sm font-medium text-slate-800 dark:text-slate-100 placeholder:text-slate-400 shadow-sm outline-none transition-all hover:border-slate-300 dark:hover:border-slate-700 focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
              />
              {searchInput ? (
                <button
                  type="button"
                  onClick={() => setSearchInput("")}
                  aria-label="Clear search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 cursor-pointer"
                >
                  <X size={14} />
                </button>
              ) : null}
            </div>
          </div>

          {/* Department */}
          <div className="min-w-0 min-[1150px]:flex-1 min-[1150px]:min-w-[125px] xl:max-w-[190px]">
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
          <div className="min-w-0 min-[1150px]:flex-1 min-[1150px]:min-w-[125px] xl:max-w-[190px]">
            <label className="mb-1.5 block truncate text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Status
            </label>
            <FilterSelect
              value={filters.status}
              onChange={(value) => setFilters((prev) => ({ ...prev, status: value, page: 1 }))}
              options={COMPARISON_STATUS_OPTIONS}
              ariaLabel="Filter by Comparison Status"
            />
          </div>

          {/* Date From */}
          <div className="min-w-0 min-[1150px]:w-[140px] 2xl:w-[155px] min-[1150px]:shrink-0">
            <label className="mb-1.5 block truncate text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Date From
            </label>
            <DateInput
              value={filters.startDate}
              onChange={(value) => setFilters((prev) => ({ ...prev, startDate: value, page: 1 }))}
              ariaLabel="Comparison date from"
            />
          </div>

          {/* Date To */}
          <div className="min-w-0 min-[1150px]:w-[140px] 2xl:w-[155px] min-[1150px]:shrink-0">
            <label className="mb-1.5 block truncate text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Date To
            </label>
            <DateInput
              value={filters.endDate}
              onChange={(value) => setFilters((prev) => ({ ...prev, endDate: value, page: 1 }))}
              ariaLabel="Comparison date to"
            />
          </div>

          {/* Reset Filters */}
          <div className="min-[1150px]:shrink-0">
            <button
              type="button"
              onClick={clearFilters}
              className="inline-flex h-10 w-full min-[1150px]:w-auto items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/90 dark:bg-slate-800/70 px-3.5 text-xs font-semibold text-slate-700 dark:text-slate-200 shadow-sm transition-all hover:border-slate-300 dark:hover:border-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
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
            onClick={loadComparisons}
            className="rounded-lg border border-red-300 bg-white px-3 py-1 text-xs font-bold text-red-700 hover:bg-red-100 cursor-pointer"
          >
            Retry
          </button>
        </div>
      ) : null}

      {/* Listing Table */}
      <section className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm overflow-hidden">
        {loading ? (
          <div className="flex h-64 items-center justify-center">
            <LoadingSpinner size="lg" text="Loading quotation comparisons..." />
          </div>
        ) : comparisons.length > 0 ? (
          <>
            <DataTable columns={columns} data={comparisons} />
            <div className="border-t border-slate-100 dark:border-slate-800 px-4 py-3">
              <Pagination
                currentPage={pagination.page}
                totalPages={pagination.totalPages}
                totalItems={pagination.total}
                itemsPerPage={pagination.limit}
                label="comparisons"
                onPageChange={(page) => setFilters((prev) => ({ ...prev, page }))}
              />
            </div>
          </>
        ) : (
          <div className="p-8">
            <EmptyState
              title="No quotation comparisons found"
              description="Create a new comparison from an existing Purchase Request, upload vendor quotation PDFs, and compare offers side-by-side."
              actionLabel={canManage ? "Create New Comparison" : undefined}
              onAction={canManage ? () => navigate("/compare-quotations/new") : undefined}
            />
          </div>
        )}
      </section>

      {/* Submit for Approval Confirmation Modal */}
      <ConfirmationModal
        open={Boolean(submitTarget)}
        onCancel={() => !submitting && setSubmitTarget(null)}
        onConfirm={handleConfirmSubmit}
        loading={submitting}
        variant="default"
        title={`Submit ${submitTarget?.comparisonNumber} for Approval`}
        description="This will route your recommended vendor quotation through the VMS approval workflow."
        confirmLabel="Submit for Approval"
      >
        <div>
          <label className="mb-1 block text-xs font-bold text-slate-700 dark:text-slate-300">
            Submission Remarks (Optional)
          </label>
          <textarea
            rows={3}
            value={submitRemarks}
            onChange={(e) => setSubmitRemarks(e.target.value)}
            placeholder="Optional context for approver..."
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 p-3 text-sm text-slate-900 dark:text-slate-100 outline-none focus:border-blue-500"
          />
        </div>
      </ConfirmationModal>

      {/* Download Quotation Documents Modal */}
      {docsTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div>
                <h2 className="text-base font-extrabold text-slate-900 dark:text-slate-100">
                  Documents — {docsTarget.comparisonNumber}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Protected quotation PDFs and supporting attachments
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDocsTarget(null)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <div className="space-y-2.5 max-h-80 overflow-y-auto">
              {(docsTarget.quotations || [])
                .filter((q) => q.hasPdf)
                .map((q) => (
                  <div
                    key={q.id}
                    className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 px-3.5 py-2.5 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-bold text-slate-900 dark:text-slate-100 truncate">
                        {q.vendor?.name} — {q.quotationNumber}
                      </p>
                      <p className="text-slate-500 truncate">{q.pdfOriginalName || "quotation.pdf"}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        downloadProtectedDocument(
                          q.documentDownloadUrl,
                          q.pdfOriginalName || `${q.quotationNumber}.pdf`,
                        ).catch((err) => notify.error(getErrorMessage(err, "Download failed")))
                      }
                      className="inline-flex items-center gap-1 rounded-lg bg-[#0090B8] hover:bg-[#007799] px-3 py-1.5 font-semibold text-white cursor-pointer shrink-0"
                    >
                      <Download size={13} /> Download
                    </button>
                  </div>
                ))}

              {(docsTarget.supportingDocuments || []).map((doc) => (
                <div
                  key={doc.id}
                  className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 px-3.5 py-2.5 text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-bold text-slate-900 dark:text-slate-100 truncate">
                      Supporting Document
                    </p>
                    <p className="text-slate-500 truncate">{doc.originalName}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      downloadProtectedDocument(doc.downloadUrl, doc.originalName).catch((err) =>
                        notify.error(getErrorMessage(err, "Download failed")),
                      )
                    }
                    className="inline-flex items-center gap-1 rounded-lg bg-[#0090B8] hover:bg-[#007799] px-3 py-1.5 font-semibold text-white cursor-pointer shrink-0"
                  >
                    <Download size={13} /> Download
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default CompareQuotationsList;
