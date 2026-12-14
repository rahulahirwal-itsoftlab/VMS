import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  AlertTriangle,
  Building2,
  Check,
  CheckCircle2,
  Clock,
  CreditCard,
  History,
  Loader2,
  Mail,
  MapPin,
  Pencil,
  Phone,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  X,
  XCircle,
} from "lucide-react";

import ConfirmationModal from "../../components/common/ConfirmationModal";
import EmptyState from "../../components/common/EmptyState";
import StatusBadge from "../../components/common/StatusBadge";
import Button from "../../components/common/Button";
import Pagination from "../../components/common/Pagination";
import VendorDocumentsPanel from "../../components/vendors/VendorDocumentsPanel";
import { useAuth } from "../../context/AuthContext";
import FilterSelect from "../../components/common/FilterSelect";
import DateInput from "../../components/common/DateInput";
import { hasPermission, PERMISSIONS, ROLES } from "../../config/permissions";
import { formatRoleLabel } from "../../utils/displayFormatters";
import { getErrorMessage, notify } from "../../utils/feedback";
import {
  approveVendor,
  blockVendor,
  getVendorBadgeStatus,
  getVendors,
  getVendorById,
  getVendorReviewHistory,
  holdVendor,
  rejectVendor,
  returnVendorToPending,
  unblockVendor,
  VENDOR_CHANGED_EVENT,
} from "../../services/vendorService";
import { emitNotificationsChanged } from "../../services/notificationService";

const statusOptions = [
  { label: "All statuses", value: "" },
  { label: "Pending Review", value: "pending" },
  { label: "On Hold / Blocked", value: "blocked" },
  { label: "Approved", value: "approved" },
  { label: "Rejected", value: "rejected" },
];

const caseManagerStatusOptions = [
  { label: "All Status", value: "All Status" },
];

const initialReviewForm = {
  reason: "",
  correctiveAction: "",
  followUpDate: "",
  blockCategory: "",
  remarks: "",
};

const decisionTextareaClass =
  "mt-2 block h-28 w-full min-w-0 max-w-full box-border resize-none overflow-y-auto overflow-x-hidden whitespace-pre-wrap break-words [overflow-wrap:anywhere] rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-normal normal-case tracking-normal leading-relaxed text-slate-900 dark:text-slate-100 outline-none focus:border-blue-500";

const actionRequiresReason = (type) =>
  ["reject", "hold", "block", "pending"].includes(type);

const buildActionPayload = (type, form) => ({
  ...(actionRequiresReason(type) && { reason: form.reason.trim() }),
  ...(type === "hold" && { correctiveAction: form.correctiveAction.trim() }),
  ...(type === "hold" &&
    form.followUpDate && { followUpDate: form.followUpDate }),
  ...(type === "block" &&
    form.blockCategory.trim() && { blockCategory: form.blockCategory.trim() }),
  ...(form.remarks.trim() && { remarks: form.remarks.trim() }),
});

const canShowReviewActions = (vendor) => vendor.status === "pending";
const canShowApproveAction = (vendor) => canShowReviewActions(vendor);
const canShowReturnPending = (vendor) =>
  ["blocked", "rejected"].includes(vendor.status);
const canShowUnblockAction = (vendor) =>
  vendor.status === "blocked" && vendor.lastReviewAction === "block";
const canShowBlockAction = (vendor) =>
  ["pending", "active", "approved"].includes(vendor.status);

const getReadinessReasons = (readiness = {}) => {
  const reasons = readiness.reasons?.length
    ? readiness.reasons
    : [
        ...(readiness.missing || []).map((field) => `Missing ${field}`),
        ...(readiness.missingDocuments || []).map(
          (document) => `Missing ${document}`,
        ),
        ...(readiness.invalid || []),
      ];
  return reasons.length ? reasons : ["No blocking issues reported."];
};

const formatDateTime = (value) =>
  value ? new Date(value).toLocaleString("en-IN") : "Not available";

const getInitials = (name = "") => {
  const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "VN";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
};

const StatCard = ({
  title,
  value,
  tone = "blue",
  icon: Icon,
  isActive = false,
  onClick,
}) => {
  const valueTitle = value === null || value === undefined ? "" : String(value);
  const wrappingStyle = { overflowWrap: "anywhere" };

  const tones = {
    blue: "text-blue-600 dark:text-blue-400 bg-blue-50/90 dark:bg-blue-950/50 border-blue-500/20",
    amber:
      "text-amber-600 dark:text-amber-400 bg-amber-50/90 dark:bg-amber-950/50 border-amber-500/20",
    green:
      "text-emerald-600 dark:text-emerald-400 bg-emerald-50/90 dark:bg-emerald-950/50 border-emerald-500/20",
    red: "text-red-600 dark:text-red-400 bg-red-50/90 dark:bg-red-950/50 border-red-500/20",
  };

  const activeBorders = {
    blue: "ring-2 ring-blue-500/80 border-blue-500 shadow-blue-500/10",
    amber: "ring-2 ring-amber-500/80 border-amber-500 shadow-amber-500/10",
    green:
      "ring-2 ring-emerald-500/80 border-emerald-500 shadow-emerald-500/10",
    red: "ring-2 ring-red-500/80 border-red-500 shadow-red-500/10",
  };

  return (
    <div
      onClick={onClick}
      role={onClick ? "button" : undefined}
      className={`group relative ${
        onClick
          ? "cursor-pointer hover:-translate-y-0.5 hover:shadow-md"
          : "cursor-default"
      } rounded-2xl border bg-white dark:bg-slate-900 p-4 min-h-24 flex flex-col justify-between shadow-sm transition-all duration-200 dark:shadow-slate-950/40 w-full min-w-0 ${
        isActive
          ? `${activeBorders[tone]} bg-slate-50/90 dark:bg-slate-800/90`
          : "border-slate-200/80 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700"
      }`}
    >
      <div className="flex items-center justify-between gap-2 min-w-0">
        <p
          className="min-w-0 break-words text-xs sm:text-sm font-semibold tracking-tight text-slate-500 dark:text-slate-400"
          title={title}
        >
          {title}
        </p>
        {Icon && (
          <div
            className={`rounded-xl border p-2 transition-transform duration-200 group-hover:scale-105 shrink-0 ${tones[tone]}`}
          >
            <Icon className="w-4 h-4" />
          </div>
        )}
      </div>
      <div className="mt-3 flex min-w-0 items-baseline justify-between">
        <p
          className={`inline-flex max-w-full break-words rounded-xl border px-2.5 py-0.5 text-[clamp(1.1rem,2vw,1.5rem)] font-black leading-tight font-heading tracking-tight tabular-nums ${tones[tone]}`}
          style={wrappingStyle}
          title={valueTitle}
        >
          {value}
        </p>
      </div>
    </div>
  );
};

const DrawerDetailCard = ({ label, value, mono = false, colSpan2 = false, href }) => (
  <div
    className={`rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50 p-3.5 ${
      colSpan2 ? "sm:col-span-2" : ""
    }`}
  >
    <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500 flex items-center gap-1.5">
      {href && <MapPin size={12} className="text-blue-500 shrink-0" />}
      {label}
    </p>
    {href && value && value !== "Not provided" ? (
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className="mt-1 inline-flex items-center gap-1.5 text-sm font-semibold text-blue-600 hover:text-blue-700 dark:text-blue-400 dark:hover:text-blue-300 underline underline-offset-2 transition-colors break-words"
        title="Open address in Google Maps"
      >
        <span>{value}</span>
      </a>
    ) : (
      <p
        className={`mt-1 text-sm font-semibold break-words ${
          value && value !== "Not provided"
            ? "text-slate-900 dark:text-slate-100"
            : "text-slate-400 dark:text-slate-500 italic font-normal"
        } ${mono ? "font-mono text-xs sm:text-sm" : ""}`}
      >
        {value || "Not provided"}
      </p>
    )}
  </div>
);

const DrawerSection = ({ icon: Icon, title, badge, children }) => (
  <section className="overflow-hidden rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xs">
    <div className="flex items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 px-4 py-3 sm:px-5">
      <div className="flex items-center gap-2.5">
        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400">
          <Icon size={16} />
        </div>
        <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 font-heading">
          {title}
        </h3>
      </div>
      {badge}
    </div>
    <div className="p-4 sm:p-5">{children}</div>
  </section>
);

const VendorReviewDrawer = ({
  vendor,
  onClose,
  canManageDocuments = false,
  canEditVendor = false,
  loading = false,
}) => {
  const [activeVendor, setActiveVendor] = useState(vendor);
  const [isOpen, setIsOpen] = useState(false);
  const [history, setHistory] = useState([]);
  const [historyLoading, setHistoryLoading] = useState(false);

  useEffect(() => {
    if (vendor) {
      setActiveVendor(vendor);
      const timer = setTimeout(() => setIsOpen(true), 10);
      return () => clearTimeout(timer);
    }
    setIsOpen(false);
    const timer = setTimeout(() => setActiveVendor(null), 300);
    return () => clearTimeout(timer);
  }, [vendor]);

  useEffect(() => {
    const vendorId = vendor?.id;
    if (!vendorId) {
      setHistory([]);
      return undefined;
    }
    let cancelled = false;
    const fetchHistory = async () => {
      try {
        setHistoryLoading(true);
        const rows = await getVendorReviewHistory(vendorId);
        if (!cancelled) setHistory(Array.isArray(rows) ? rows : []);
      } catch {
        if (!cancelled) setHistory([]);
      } finally {
        if (!cancelled) setHistoryLoading(false);
      }
    };
    fetchHistory();
    return () => {
      cancelled = true;
    };
  }, [vendor?.id]);

  const handleClose = useCallback(() => {
    setIsOpen(false);
    setTimeout(() => {
      onClose();
      setActiveVendor(null);
    }, 300);
  }, [onClose]);

  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === "Escape" && activeVendor) {
        handleClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [activeVendor, handleClose]);

  if (!activeVendor && !isOpen) return null;

  const currentVendor = vendor || activeVendor;
  if (!currentVendor) return null;

  const addressMapHref =
    currentVendor.address && currentVendor.address !== "Not provided"
      ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(currentVendor.address)}`
      : undefined;

  return (
    <div
      className={`fixed inset-0 z-50 overflow-hidden ${activeVendor || isOpen ? "visible" : "invisible"}`}
      role="dialog"
      aria-modal="true"
      aria-label={`Vendor details for ${currentVendor.companyName}`}
    >
      {/* Backdrop */}
      <div
        className={`fixed inset-0 bg-slate-950/60 backdrop-blur-sm transition-opacity duration-300 ease-in-out ${
          isOpen ? "opacity-100" : "opacity-0"
        }`}
        aria-label="Close vendor review"
        onClick={handleClose}
      />

      {/* Drawer */}
      <aside
        className={`fixed inset-y-0 right-0 z-50 flex w-full max-w-full sm:max-w-xl md:max-w-3xl lg:max-w-4xl flex-col bg-slate-50 dark:bg-slate-950 border-l border-slate-200 dark:border-slate-800 shadow-2xl transition-transform duration-300 ease-in-out transform ${
          isOpen ? "translate-x-0" : "translate-x-full"
        }`}
      >
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-5 py-4 sm:px-6 sm:py-5">
          <div className="flex items-start gap-3.5 min-w-0">
            <div className="hidden sm:flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[#1E3A5F] text-sm font-extrabold text-white shadow-sm">
              {getInitials(currentVendor.companyName)}
            </div>
            <div className="min-w-0">
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#0090B8] dark:text-sky-400">
                {canManageDocuments ? "Vendor Finance Review" : "Vendor Profile & Compliance"}
              </p>
              <h2 className="mt-0.5 truncate text-xl sm:text-2xl font-extrabold tracking-tight text-slate-900 dark:text-slate-100 font-heading">
                {currentVendor.companyName}
              </h2>
              <div className="mt-1.5 flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100/80 dark:bg-slate-800 px-2 py-0.5 text-xs font-mono font-semibold text-slate-600 dark:text-slate-300">
                  {currentVendor.vendorCode}
                </span>
                <StatusBadge status={getVendorBadgeStatus(currentVendor)} />
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {canEditVendor && (
              <Link
                to={`/vendors/${currentVendor.id}/edit`}
                onClick={handleClose}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-blue-300 dark:hover:border-blue-700 hover:text-blue-600 dark:hover:text-blue-400 transition shadow-2xs"
              >
                <Pencil size={13} />
                Edit Vendor
              </Link>
            )}
            <button
              type="button"
              aria-label="Close drawer"
              className="rounded-xl p-2 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200 transition-colors cursor-pointer"
              onClick={handleClose}
            >
              <X size={20} />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5 custom-scrollbar">
          {loading ? (
            <div className="flex h-64 flex-col items-center justify-center gap-3 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-400">
              <Loader2 className="animate-spin text-blue-500" size={28} />
              <p className="text-sm font-medium">Loading vendor details...</p>
            </div>
          ) : (
            <>
              <DrawerSection icon={Building2} title="Company & Tax Compliance">
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  <DrawerDetailCard label="Vendor Code" value={currentVendor.vendorCode} mono />
                  <DrawerDetailCard label="Legal / Display Name" value={currentVendor.companyName} />
                  <DrawerDetailCard label="Category" value={currentVendor.category} />
                  <DrawerDetailCard label="Vendor Type" value={currentVendor.vendorType} />
                  <DrawerDetailCard label="Tax Type" value={currentVendor.taxType} />
                  <DrawerDetailCard label="Tax ID / GST" value={currentVendor.gst} mono />
                  <DrawerDetailCard label="PAN Number" value={currentVendor.pan} mono />
                  <DrawerDetailCard label="CIN" value={currentVendor.cin} mono />
                  <DrawerDetailCard label="MSME Number" value={currentVendor.msmeNumber} mono />
                </div>
              </DrawerSection>

              <DrawerSection icon={MapPin} title="Contact & Business Address">
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  <DrawerDetailCard label="Contact Person" value={currentVendor.contactPerson} />
                  <DrawerDetailCard label="Designation" value={currentVendor.contactDesignation} />
                  <DrawerDetailCard label="Email" value={currentVendor.email} />
                  <DrawerDetailCard label="Phone" value={currentVendor.phone} mono />
                  <DrawerDetailCard label="Alternate Phone" value={currentVendor.alternatePhone} mono />
                  <DrawerDetailCard label="City" value={currentVendor.city} />
                  <DrawerDetailCard label="State" value={currentVendor.state} />
                  <DrawerDetailCard label="Postal Code" value={currentVendor.postalCode} mono />
                  <DrawerDetailCard label="Country" value={currentVendor.country} />
                  <DrawerDetailCard
                    label="Address"
                    value={currentVendor.address}
                    href={addressMapHref}
                    colSpan2
                  />
                </div>
              </DrawerSection>

              <DrawerSection icon={CreditCard} title="Banking & Commercial Terms">
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  <DrawerDetailCard label="Bank Name" value={currentVendor.bankName} />
                  <DrawerDetailCard label="Account Holder" value={currentVendor.accountHolder} />
                  <DrawerDetailCard
                    label="Bank Account"
                    value={currentVendor.maskedBankAccountNo || "Not provided"}
                    mono
                  />
                  <DrawerDetailCard label="IFSC" value={currentVendor.ifscCode} mono />
                  <DrawerDetailCard label="Branch" value={currentVendor.bankBranch} />
                  <DrawerDetailCard label="Payment Terms" value={currentVendor.paymentTerms} />
                </div>
              </DrawerSection>

              <VendorDocumentsPanel
                vendorId={currentVendor.id}
                initialDocuments={currentVendor.documents || []}
                readOnly={!canManageDocuments}
              />

              <DrawerSection icon={History} title="Approval & Audit History">
                <div className="grid gap-3 sm:grid-cols-2">
                  <DrawerDetailCard label="Created By" value={currentVendor.createdBy} />
                  <DrawerDetailCard label="Created At" value={formatDateTime(currentVendor.createdAt)} />
                  <DrawerDetailCard label="Approved By" value={currentVendor.approvedBy} />
                  <DrawerDetailCard label="Approved At" value={formatDateTime(currentVendor.approvedAt)} />
                </div>

                <div className="mt-4 pt-4 border-t border-slate-100 dark:border-slate-800">
                  <p className="mb-3 text-xs font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                    Review &amp; Lifecycle Timeline
                  </p>
                  {historyLoading ? (
                    <div className="flex items-center gap-2 py-4 text-xs text-slate-500 dark:text-slate-400">
                      <Loader2 className="h-4 w-4 animate-spin text-blue-600" />
                      Loading approval history...
                    </div>
                  ) : history.length ? (
                    <div className="space-y-2.5">
                      {history.map((entry, idx) => {
                        const actor = entry.performed_by;
                        const actorName =
                          `${actor?.first_name || ""} ${actor?.last_name || ""}`.trim() ||
                          actor?.email ||
                          "System";
                        return (
                          <article
                            key={`${entry.id || idx}-${entry.action || "evt"}`}
                            className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 p-3.5"
                          >
                            <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-sm font-bold capitalize text-slate-900 dark:text-slate-100">
                                  {String(entry.action || "activity").replaceAll("_", " ")}
                                </span>
                                {(entry.from_status || entry.to_status) && (
                                  <span className="inline-flex items-center rounded-full bg-blue-50 dark:bg-blue-950/40 px-2 py-0.5 text-[11px] font-semibold text-blue-700 dark:text-blue-300">
                                    {entry.from_status || "-"} &rarr; {entry.to_status || "-"}
                                  </span>
                                )}
                              </div>
                              <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                                {formatDateTime(entry.created_at)}
                              </span>
                            </div>
                            {entry.remarks && (
                              <p className="mt-2 text-xs sm:text-sm text-slate-600 dark:text-slate-300">
                                {entry.remarks}
                              </p>
                            )}
                            <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
                              By <span className="font-semibold text-slate-700 dark:text-slate-300">{actorName}</span>
                              {actor?.role ? ` (${formatRoleLabel(actor.role)})` : ""}
                            </p>
                          </article>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/30 p-4 text-xs font-medium text-slate-500 dark:text-slate-400">
                      No review actions recorded yet.
                    </div>
                  )}
                </div>
              </DrawerSection>
            </>
          )}
        </div>
      </aside>
    </div>
  );
};

const VendorList = () => {
  const { user } = useAuth();
  const [searchParams] = useSearchParams();
  const normalizedRole = (user?.role || "").toUpperCase();
  const isCaseManager = normalizedRole === ROLES.CASE_MANAGER;
  const isFinanceHead = user?.role === ROLES.FINANCE_HEAD;
  const canReviewVendors = hasPermission(user, PERMISSIONS.REVIEW_VENDORS);
  const [vendors, setVendors] = useState([]);
  const [summary, setSummary] = useState({
    pending: 0,
    approved: 0,
    rejected: 0,
    blocked: 0,
    onHold: 0,
  });
  const [pagination, setPagination] = useState({
    page: 1,
    totalPages: 1,
    total: 0,
  });
  const [filters, setFilters] = useState(() => ({
    search: "",
    status: isCaseManager ? "All Status" : (searchParams.get("status") || ""),
    page: 1,
    limit: 10,
    sortField: "created_at",
    sortOrder: "desc",
  }));
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selectedVendor, setSelectedVendor] = useState(null);
  const [drawerLoading, setDrawerLoading] = useState(false);
  const loadSeqRef = useRef(0);
  const drawerSeqRef = useRef(0);
  const urlStatusParam = searchParams.get("status") || "";

  const handleViewVendorDetails = async (vendorId) => {
    if (!vendorId) return;
    const requestId = ++drawerSeqRef.current;
    try {
      setDrawerLoading(true);
      const fullVendor = await getVendorById(vendorId);
      if (requestId !== drawerSeqRef.current) return;
      setSelectedVendor(fullVendor);
    } catch (err) {
      if (requestId === drawerSeqRef.current) {
        notify.error(getErrorMessage(err, "Failed to load vendor details."));
      }
    } finally {
      if (requestId === drawerSeqRef.current) {
        setDrawerLoading(false);
      }
    }
  };
  const [pendingAction, setPendingAction] = useState(null);
  const [reviewForm, setReviewForm] = useState(initialReviewForm);
  const [actionLoading, setActionLoading] = useState(false);

  useEffect(() => {
    if (isCaseManager) {
      setFilters((current) => ({ ...current, status: "All Status" }));
      return;
    }
    setFilters((current) =>
      current.status === urlStatusParam ? current : { ...current, status: urlStatusParam, page: 1 },
    );
  }, [isCaseManager, urlStatusParam]);

  const loadVendors = useCallback(async () => {
    const requestId = ++loadSeqRef.current;
    try {
      setLoading(true);
      setError("");
      const queryFilters = { ...filters };
      if (isCaseManager) {
        delete queryFilters.status;
      }
      const result = await getVendors(queryFilters);
      if (requestId !== loadSeqRef.current) return;
      setVendors(result.vendors);
      setSummary(result.summary);
      setPagination({
        page: result.page,
        totalPages: result.totalPages,
        total: result.total,
      });
    } catch (err) {
      if (requestId === loadSeqRef.current) {
        setError(getErrorMessage(err, "Vendor review data could not be loaded."));
      }
    } finally {
      if (requestId === loadSeqRef.current) {
        setLoading(false);
      }
    }
  }, [filters, isCaseManager]);

  useEffect(() => {
    loadVendors();
  }, [loadVendors]);

  useEffect(() => {
    const handleSync = () => {
      loadVendors();
      if (selectedVendor?.id) {
        handleViewVendorDetails(selectedVendor.id);
      }
    };
    const handleVisibility = () => {
      if (document.visibilityState === "visible") handleSync();
    };
    window.addEventListener(VENDOR_CHANGED_EVENT, handleSync);
    window.addEventListener("focus", handleSync);
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      window.removeEventListener(VENDOR_CHANGED_EVENT, handleSync);
      window.removeEventListener("focus", handleSync);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [loadVendors, selectedVendor?.id]);

  const updateFilter = (key, value) => {
    setFilters((current) => ({ ...current, [key]: value, page: 1 }));
  };

  const openAction = (type, vendor) => {
    setPendingAction({ type, vendor });
    setReviewForm(initialReviewForm);
  };

  const closeAction = useCallback(() => {
    if (actionLoading) return;
    setPendingAction(null);
    setReviewForm(initialReviewForm);
  }, [actionLoading]);

  const submitAction = async () => {
    if (!pendingAction) return;
    if (actionRequiresReason(pendingAction.type) && !reviewForm.reason.trim()) {
      notify.error("A reason is required for this Finance review action.");
      return;
    }
    if (pendingAction.type === "hold" && !reviewForm.correctiveAction.trim()) {
      notify.error(
        "Corrective action is required before placing a vendor on hold.",
      );
      return;
    }

    if (
      ["approve", "unblock"].includes(pendingAction.type) &&
      pendingAction.vendor.approvalReadiness &&
      !pendingAction.vendor.approvalReadiness.ready
    ) {
      notify.error(
        getReadinessReasons(pendingAction.vendor.approvalReadiness).join(", "),
      );
      return;
    }

    try {
      setActionLoading(true);
      const payload = buildActionPayload(pendingAction.type, reviewForm);
      if (pendingAction.type === "approve") {
        await approveVendor(pendingAction.vendor.id, payload);
        notify.success("Vendor approved successfully.");
      } else if (pendingAction.type === "reject") {
        await rejectVendor(pendingAction.vendor.id, payload);
        notify.success("Vendor rejected successfully.");
      } else if (pendingAction.type === "hold") {
        await holdVendor(pendingAction.vendor.id, payload);
        notify.success("Vendor placed on hold.");
      } else if (pendingAction.type === "block") {
        await blockVendor(pendingAction.vendor.id, payload);
        notify.success("Vendor blocked successfully.");
      } else if (pendingAction.type === "unblock") {
        await unblockVendor(pendingAction.vendor.id, payload);
        notify.success("Vendor unblocked and approved successfully.");
      } else if (pendingAction.type === "pending") {
        await returnVendorToPending(pendingAction.vendor.id, payload);
        notify.success("Vendor returned to pending review.");
      }
      const actedVendorId = pendingAction.vendor.id;
      setPendingAction(null);
      setReviewForm(initialReviewForm);
      await loadVendors();
      if (selectedVendor?.id === actedVendorId) {
        await handleViewVendorDetails(actedVendorId);
      }
      emitNotificationsChanged();
    } catch (err) {
      notify.error(getErrorMessage(err, "Vendor review action failed."));
    } finally {
      setActionLoading(false);
    }
  };

  const actionTitle =
    {
      approve: "Approve Vendor",
      reject: "Reject Vendor",
      hold: "Place Vendor On Hold",
      block: "Block Vendor",
      unblock: "Unblock Vendor",
      pending: "Return Vendor To Pending",
    }[pendingAction?.type] || "Vendor Review";

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 shadow-sm dark:shadow-slate-950/40">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-start gap-3.5">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#1E3A5F]/10 dark:bg-blue-950/60 text-[#1E3A5F] dark:text-blue-400 border border-[#1E3A5F]/15 dark:border-blue-800/60">
              <Building2 className="h-5 w-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="text-2xl font-extrabold tracking-tight text-slate-900 dark:text-slate-100 font-heading sm:text-3xl">
                  Vendor Directory
                </h1>
                <span className="inline-flex items-center rounded-full border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 px-2.5 py-0.5 text-xs font-semibold tabular-nums text-slate-600 dark:text-slate-300">
                  {pagination.total} {pagination.total === 1 ? "Vendor" : "Vendors"}
                </span>
              </div>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 sm:text-sm">
                Review vendor identity, compliance, banking status, and lifecycle approvals.
              </p>
            </div>
          </div>
          {!isFinanceHead && (
            <Link to="/vendors/new" className="self-start lg:self-auto">
              <Button variant="primary" leftIcon={Plus}>
                Add Vendor
              </Button>
            </Link>
          )}
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4 sm:gap-4 w-full">
        <StatCard
          title="Pending Review"
          value={summary.pending || 0}
          tone="blue"
          icon={Clock}
          isActive={!isCaseManager && filters.status === "pending"}
          onClick={
            isCaseManager
              ? undefined
              : () =>
                  updateFilter(
                    "status",
                    filters.status === "pending" ? "" : "pending",
                  )
          }
        />
        <StatCard
          title="On Hold / Blocked"
          value={summary.onHold ?? summary.blocked ?? 0}
          tone="amber"
          icon={AlertTriangle}
          isActive={!isCaseManager && filters.status === "blocked"}
          onClick={
            isCaseManager
              ? undefined
              : () =>
                  updateFilter(
                    "status",
                    filters.status === "blocked" ? "" : "blocked",
                  )
          }
        />
        <StatCard
          title="Approved"
          value={summary.approved || 0}
          tone="green"
          icon={CheckCircle2}
          isActive={!isCaseManager && filters.status === "approved"}
          onClick={
            isCaseManager
              ? undefined
              : () =>
                  updateFilter(
                    "status",
                    filters.status === "approved" ? "" : "approved",
                  )
          }
        />
        <StatCard
          title="Rejected"
          value={summary.rejected || 0}
          tone="red"
          icon={XCircle}
          isActive={!isCaseManager && filters.status === "rejected"}
          onClick={
            isCaseManager
              ? undefined
              : () =>
                  updateFilter(
                    "status",
                    filters.status === "rejected" ? "" : "rejected",
                  )
          }
        />
      </div>

      {/* Controls Bar */}
      <section className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 shadow-sm dark:shadow-slate-950/40">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
          <div className="relative flex-1">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 pointer-events-none" />
            <input
              className="w-full h-10 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950 pl-10 pr-9 text-sm font-medium text-slate-900 dark:text-slate-100 placeholder:text-slate-400 outline-none hover:border-slate-300 dark:hover:border-slate-700 focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 transition"
              placeholder="Search vendor name, code, email, or GST ID..."
              value={filters.search}
              onChange={(event) => updateFilter("search", event.target.value)}
            />
            {filters.search && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => updateFilter("search", "")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-1 text-slate-400 hover:bg-slate-200/60 dark:hover:bg-slate-800 hover:text-slate-600 dark:hover:text-slate-200 transition cursor-pointer"
              >
                <X size={14} />
              </button>
            )}
          </div>

          <FilterSelect
            value={isCaseManager ? (filters.status || "All Status") : filters.status}
            onChange={(nextValue) => updateFilter("status", nextValue)}
            options={isCaseManager ? caseManagerStatusOptions : statusOptions}
            placeholder="All Status"
            ariaLabel="Vendor status filter"
            className="w-full sm:w-52"
          />

          <Button
            variant="outline"
            leftIcon={RefreshCw}
            isLoading={loading}
            onClick={loadVendors}
          >
            Refresh
          </Button>
        </div>
      </section>

      {error && (
        <section className="rounded-2xl border border-red-500/20 bg-red-50 dark:bg-red-950/30 p-4 sm:p-5 text-sm font-bold text-red-700 dark:text-red-400">
          {error}
        </section>
      )}

      {/* Main Table */}
      <section className="overflow-hidden rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm dark:shadow-slate-950/40">
        {loading ? (
          <div className="flex h-64 flex-col items-center justify-center gap-2.5 text-slate-400 text-sm">
            <Loader2 className="animate-spin text-blue-600" size={24} />
            <span className="font-medium text-slate-500 dark:text-slate-400">
              Loading vendor directory...
            </span>
          </div>
        ) : vendors.length ? (
          <div className="overflow-x-auto custom-scrollbar">
            <table className="min-w-full divide-y divide-slate-200/70 dark:divide-slate-800 text-sm">
              <thead className="bg-slate-50/90 dark:bg-slate-800/80 text-left text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="px-5 py-4">Vendor</th>
                  <th className="px-5 py-3.5">Contact</th>
                  <th className="px-5 py-3.5">Category</th>
                  <th className="px-5 py-3.5">Status</th>
                  <th className="px-5 py-3.5">Created By</th>
                  <th className="px-5 py-3.5 text-right whitespace-nowrap">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 bg-white dark:bg-slate-900">
                {vendors.map((vendor) => (
                  <tr
                    key={vendor.id}
                    className="group transition-colors hover:bg-slate-50/80 dark:hover:bg-slate-800/40"
                  >
                    <td className="px-5 py-4">
                      <p className="font-semibold text-slate-900">{vendor.companyName}</p>
                      <p className="mt-1 text-xs text-slate-500">{vendor.vendorCode}</p>
                    </td>

                    <td className="px-5 py-4">
                      <p className="font-semibold text-slate-800 dark:text-slate-200">
                        {vendor.contactPerson || "Not provided"}
                      </p>
                      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
                        {vendor.email && (
                          <span className="inline-flex items-center gap-1">
                            <Mail size={12} className="text-slate-400 shrink-0" />
                            <span>{vendor.email}</span>
                          </span>
                        )}
                        {vendor.phone && (
                          <span className="inline-flex items-center gap-1 font-mono text-[11px]">
                            <Phone size={11} className="text-slate-400 shrink-0" />
                            <span>{vendor.phone}</span>
                          </span>
                        )}
                      </div>
                      <div className="mt-1.5 flex items-center">
                        <button
                          type="button"
                          onClick={() => handleViewVendorDetails(vendor.id)}
                          className="group/addr inline-flex items-center gap-1.5 text-xs text-blue-600 hover:text-blue-800 dark:text-blue-400 dark:hover:text-blue-300 font-medium cursor-pointer transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded text-left"
                          title="Click to view vendor address & details"
                          aria-label={`View address for ${vendor.companyName}`}
                        >
                          <MapPin size={13} className="shrink-0 text-blue-500 dark:text-blue-400 group-hover/addr:scale-110 transition-transform" />
                          <span className="truncate max-w-[220px] underline decoration-blue-300 dark:decoration-blue-700 underline-offset-2">
                            {vendor.address || vendor.vendorAddress || "View Address"}
                          </span>
                        </button>
                      </div>
                    </td>

                    <td className="px-5 py-4">
                      <span className="inline-flex items-center rounded-lg border border-slate-200/80 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 px-2.5 py-1 text-xs font-semibold text-slate-700 dark:text-slate-300 whitespace-nowrap">
                        {vendor.category || "Not provided"}
                      </span>
                    </td>

                    <td className="px-5 py-4"><StatusBadge status={getVendorBadgeStatus(vendor)} /></td>

                    <td className="px-5 py-4">
                      <p className="text-xs font-medium text-slate-600 dark:text-slate-300">
                        {vendor.createdBy}
                      </p>
                      {vendor.createdAt && (
                        <p className="mt-0.5 text-[11px] text-slate-400 dark:text-slate-500">
                          {new Date(vendor.createdAt).toLocaleDateString("en-IN")}
                        </p>
                      )}
                    </td>

                    <td className="px-5 py-4 whitespace-nowrap text-right">
                      <div className="flex items-center justify-end gap-2 whitespace-nowrap">
                        {isFinanceHead ? (
                          <Link
                            to={`/finance-head/vendors/${vendor.id}/review`}
                            aria-label={`View details for ${vendor.companyName}`}
                            className="inline-flex h-9 items-center justify-center rounded-lg border border-blue-200 px-3 text-xs font-semibold text-blue-700 hover:bg-blue-50 dark:border-blue-800/80 dark:bg-blue-950/30 dark:text-blue-300 dark:hover:bg-blue-900/50 focus-visible:outline transition shadow-2xs"
                          >
                            View Details
                          </Link>
                        ) : (
                          <button
                            type="button"
                            aria-label={`View details for ${vendor.companyName}`}
                            className="inline-flex h-9 items-center justify-center rounded-lg border border-blue-200 px-3 text-xs font-semibold text-blue-700 hover:bg-blue-50 dark:border-blue-800/80 dark:bg-blue-950/30 dark:text-blue-300 dark:hover:bg-blue-900/50 focus-visible:outline cursor-pointer transition shadow-2xs"
                            onClick={() => handleViewVendorDetails(vendor.id)}
                          >
                            View Details
                          </button>
                        )}
                        {!isFinanceHead && (
                          <Link
                            to={`/vendors/${vendor.id}/edit`}
                            className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700/70 focus-visible:outline transition shadow-2xs"
                          >
                            <Pencil size={13} />
                            <span>Edit</span>
                          </Link>
                        )}
                        {canReviewVendors && canShowReviewActions(vendor) && (
                          <div className="flex flex-wrap items-center gap-1.5 ml-1">
                            {canShowApproveAction(vendor) && (
                              <button
                                type="button"
                                className={
                                  vendor.approvalReadiness?.ready
                                    ? "inline-flex h-9 items-center gap-1.5 rounded-xl bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-700 transition cursor-pointer shadow-2xs"
                                    : "inline-flex h-9 items-center gap-1.5 rounded-xl border border-emerald-600/40 bg-emerald-50 dark:bg-emerald-950/30 px-3 text-xs font-semibold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 transition cursor-pointer shadow-2xs"
                                }
                                onClick={() => openAction("approve", vendor)}
                                title={
                                  vendor.approvalReadiness?.ready
                                    ? "Approve"
                                    : "Approve (KYC or required details incomplete)"
                                }
                                aria-label="Approve"
                              >
                                <Check size={14} />
                                <span>Approve</span>
                              </button>
                            )}
                            <button
                              type="button"
                              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-red-600 px-3 text-xs font-semibold text-white hover:bg-red-700 transition cursor-pointer shadow-2xs"
                              onClick={() => openAction("reject", vendor)}
                              title="Reject"
                              aria-label="Reject"
                            >
                              <X size={14} />
                              <span>Reject</span>
                            </button>
                            <button
                              type="button"
                              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-amber-600 px-3 text-xs font-semibold text-white hover:bg-amber-700 transition cursor-pointer shadow-2xs"
                              onClick={() => openAction("hold", vendor)}
                              title="Place on hold"
                              aria-label="Hold"
                            >
                              <AlertTriangle size={14} />
                              <span>Hold</span>
                            </button>
                          </div>
                        )}
                        {canReviewVendors && canShowBlockAction(vendor) && (
                          <button
                            type="button"
                            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-slate-800 dark:bg-slate-700 px-3 text-xs font-semibold text-white hover:bg-slate-700 dark:hover:bg-slate-600 transition cursor-pointer shadow-2xs"
                            onClick={() => openAction("block", vendor)}
                            title="Block vendor"
                            aria-label="Block"
                          >
                            <ShieldCheck size={14} />
                            <span>Block</span>
                          </button>
                        )}
                        {canReviewVendors && canShowUnblockAction(vendor) && (
                          <button
                            type="button"
                            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-700 transition cursor-pointer shadow-2xs"
                            onClick={() => openAction("unblock", vendor)}
                            title="Unblock vendor"
                            aria-label="Unblock"
                          >
                            <Check size={14} />
                            <span>Unblock</span>
                          </button>
                        )}
                        {canReviewVendors && canShowReturnPending(vendor) && (
                          <button
                            type="button"
                            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-blue-600 px-3 text-xs font-semibold text-white hover:bg-blue-700 transition cursor-pointer shadow-2xs"
                            onClick={() => openAction("pending", vendor)}
                            title={vendor.status === "blocked" && vendor.lastReviewAction !== "block" ? "Resume review" : "Return to pending"}
                            aria-label="Return to pending"
                          >
                            <RotateCcw size={14} />
                            <span>Return to Pending</span>
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="p-4 sm:p-6">
            <EmptyState
              icon={Building2}
              title="No vendor records found"
              description="No database records match the current filters."
              action={
                !isFinanceHead && !filters.search ? (
                  <Link to="/vendors/new">
                    <Button variant="primary" leftIcon={Plus}>
                      Add Vendor
                    </Button>
                  </Link>
                ) : null
              }
            />
          </div>
        )}
      </section>

      {!loading && pagination.totalPages > 1 && (
        <Pagination
          currentPage={pagination.page}
          totalPages={pagination.totalPages}
          totalItems={pagination.total}
          itemsPerPage={filters.limit}
          onPageChange={(page) =>
            setFilters((current) => ({ ...current, page }))
          }
          isLoading={loading}
          label="vendors"
        />
      )}

      <VendorReviewDrawer
        vendor={selectedVendor}
        onClose={() => {
          setSelectedVendor(null);
          if (canReviewVendors) loadVendors();
        }}
        canManageDocuments={canReviewVendors}
        canEditVendor={!isFinanceHead}
        loading={drawerLoading && !selectedVendor?.companyName}
      />

      <ConfirmationModal
        open={Boolean(pendingAction)}
        title={actionTitle}
        description={
          pendingAction
            ? `${pendingAction.vendor.companyName} (${pendingAction.vendor.vendorCode})`
            : ""
        }
        confirmLabel={
          pendingAction?.type === "approve"
            ? "Approve"
            : pendingAction?.type === "unblock"
              ? "Unblock"
              : "Confirm"
        }
        variant={
          ["reject", "block"].includes(pendingAction?.type)
            ? "destructive"
            : pendingAction?.type === "hold"
              ? "warning"
              : "default"
        }
        loading={actionLoading}
        disabled={
          Boolean(pendingAction) &&
          ((actionRequiresReason(pendingAction.type) &&
            !reviewForm.reason.trim()) ||
            (pendingAction.type === "hold" &&
              !reviewForm.correctiveAction.trim()) ||
            (["approve", "unblock"].includes(pendingAction.type) &&
              pendingAction.vendor.approvalReadiness &&
              !pendingAction.vendor.approvalReadiness.ready))
        }
        onCancel={closeAction}
        onConfirm={submitAction}
      >
        <div className="space-y-4 min-w-0">
          {["approve", "unblock"].includes(pendingAction?.type) &&
            pendingAction.vendor.approvalReadiness && (
              <div
                className={`rounded-xl border p-3.5 text-sm ${
                  pendingAction.vendor.approvalReadiness.ready
                    ? "border-emerald-500/20 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400"
                    : "border-amber-500/20 bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-400"
                }`}
              >
                <p className="font-bold">
                  {pendingAction.vendor.approvalReadiness.ready
                    ? "Legal, tax, contact, banking, and required document checks are complete."
                    : "Approval is blocked by incomplete vendor readiness."}
                </p>
                <p className="mt-2 text-xs">
                  Bank verification:{" "}
                  {pendingAction.vendor.approvalReadiness.bankVerification
                    ?.status || "not provided"}
                </p>
                <p className="mt-1 text-xs">
                  Documents:{" "}
                  {pendingAction.vendor.approvalReadiness.documents?.uploaded ||
                    0}{" "}
                  uploaded
                </p>
                {!pendingAction.vendor.approvalReadiness.ready && (
                  <ul className="mt-2 list-disc space-y-1 pl-5 text-xs">
                    {getReadinessReasons(
                      pendingAction.vendor.approvalReadiness,
                    ).map((reason) => (
                      <li key={reason}>{reason}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}

          {actionRequiresReason(pendingAction?.type) && (
            <label className="block w-full min-w-0 text-xs font-bold uppercase tracking-wider text-slate-400">
              Reason *
              <textarea
                rows={4}
                wrap="soft"
                className={decisionTextareaClass}
                value={reviewForm.reason}
                onChange={(event) =>
                  setReviewForm((current) => ({
                    ...current,
                    reason: event.target.value,
                  }))
                }
                placeholder="Enter the decision reason"
              />
            </label>
          )}

          {pendingAction?.type === "hold" && (
            <>
              <label className="block w-full min-w-0 text-xs font-bold uppercase tracking-wider text-slate-400">
                Corrective action *
                <textarea
                  rows={3}
                  wrap="soft"
                  className={decisionTextareaClass}
                  value={reviewForm.correctiveAction}
                  onChange={(event) =>
                    setReviewForm((current) => ({
                      ...current,
                      correctiveAction: event.target.value,
                    }))
                  }
                  placeholder="Describe what the vendor must correct"
                />
              </label>
              <label className="block w-full min-w-0 text-xs font-bold uppercase tracking-wider text-slate-400">
                Follow-up date
                <DateInput
                  value={reviewForm.followUpDate}
                  onChange={(nextValue) =>
                    setReviewForm((current) => ({
                      ...current,
                      followUpDate: nextValue,
                    }))
                  }
                  className="mt-2"
                  ariaLabel="Vendor follow-up date"
                />
              </label>
            </>
          )}

          {pendingAction?.type === "block" && (
            <label className="block w-full min-w-0 text-xs font-bold uppercase tracking-wider text-slate-400">
              Block category
              <input
                className="mt-2 block h-10 w-full min-w-0 max-w-full box-border rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 px-3 text-sm font-normal normal-case tracking-normal text-slate-900 dark:text-slate-100 outline-none focus:border-blue-500"
                value={reviewForm.blockCategory}
                onChange={(event) =>
                  setReviewForm((current) => ({
                    ...current,
                    blockCategory: event.target.value,
                  }))
                }
                placeholder="Compliance, banking, legal, or operational"
              />
            </label>
          )}

          <label className="block w-full min-w-0 text-xs font-bold uppercase tracking-wider text-slate-400">
            Comments
            <textarea
              rows={4}
              wrap="soft"
              className={decisionTextareaClass}
              value={reviewForm.remarks}
              onChange={(event) =>
                setReviewForm((current) => ({
                  ...current,
                  remarks: event.target.value,
                }))
              }
              placeholder="Add optional Finance review comments"
            />
          </label>
        </div>
      </ConfirmationModal>
    </div>
  );
};

export default VendorList;
