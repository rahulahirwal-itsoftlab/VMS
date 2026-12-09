import { useState, useEffect, useCallback } from "react";
import {
  Plus,
  DollarSign,
  Wallet,
  TrendingUp,
  CheckCircle,
  XCircle,
  Eye,
  Clock,
  X,
  Layers,
  ArrowRight,
  Receipt,
} from "lucide-react";
import LoadingSpinner from "../../components/common/LoadingSpinner";
import DataTable from "../../components/common/DataTable";
import FilterBar from "../../components/common/FilterBar";
import StatusBadge from "../../components/common/StatusBadge";
import EmptyState from "../../components/common/EmptyState";
import { Link, useSearchParams, useLocation, useNavigate } from "react-router-dom";
import {
  getPayments,
  getCompletedPayments,
  getPaymentById,
  getPaymentHistory,
  getPaymentStats,
  getPaymentPipeline,
  approvePayment,
  executePayment,
  rejectPayment,
  returnPayment,
  cancelPayment,
  retryPayment,
} from "../../services/paymentService";
import { formatRoleLabel } from "../../utils/displayFormatters";
import { useAuth } from "../../context/AuthContext";
import { hasPermission, PERMISSIONS, ROLES } from "../../config/permissions";
import { toast } from "sonner";
import { ValidationSummary } from "../../components/common/FormValidation";
import { fieldErrorClass, focusValidationField, validateRequiredFields } from "../../utils/validationMatrix";

const money = (val, cur = "INR") =>
  `${cur} ${Number(val || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

const utrFormatGuidance = (method = "") => {
  const m = String(method || "").trim().toUpperCase().replace(/\s+/g, "_");
  if (m === "UPI") return "Enter 12-digit NPCI UPI RRN/UTR or 10–35 char alphanumeric gateway reference containing digits.";
  if (m === "NEFT") return "Enter 10–25 char alphanumeric NEFT UTR containing digits (e.g., 16-char bank UTR).";
  if (m === "RTGS") return "Enter 12–25 char alphanumeric RTGS UTR containing digits (e.g., 22-char bank UTR).";
  if (m === "IMPS") return "Enter 12-digit IMPS RRN or 10–25 char alphanumeric reference containing digits.";
  if (m === "CHEQUE") return "Enter 6–12 digit cheque number or 6–20 char cheque reference containing digits.";
  if (m === "CASH") return "Enter 4–35 char cash receipt/voucher reference containing digits.";
  return "Enter 6–35 char bank/transaction reference (letters, digits, '-' or '/') containing digits.";
};

const historyEventMeta = (action = "") => {
  const a = action.toLowerCase();
  if (a.includes("created")) return { color: "bg-blue-500", label: "Created" };
  if (a.includes("approved")) return { color: "bg-emerald-500", label: "Approved" };
  if (a.includes("rejected") || a.includes("reject")) return { color: "bg-red-500", label: "Rejected" };
  if (a.includes("returned") || a.includes("return")) return { color: "bg-orange-500", label: "Returned for Correction" };
  if (a.includes("cancelled") || a.includes("cancel")) return { color: "bg-amber-500", label: "Cancelled" };
  if (a.includes("refund")) return { color: "bg-teal-500", label: "Refunded" };
  return { color: "bg-slate-400", label: action };
};

const PaymentsList = () => {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const paymentIdParam = searchParams.get("id");
  const location = useLocation();
  const isHistoryPage = location.pathname === "/payment-history";
  const isCaseManager = (user?.role || "").toUpperCase() === ROLES.CASE_MANAGER;

  const [payments, setPayments] = useState([]);
  const [pipeline, setPipeline] = useState([]);
  const [loading, setLoading] = useState(true);
  const [activeFilters, setActiveFilters] = useState({});
  const [showActionModal, setShowActionModal] = useState(null); // "approve" | "reject" | "cancel" | "return"
  const [selectedPayment, setSelectedPayment] = useState(null);
  const [viewPaymentModal, setViewPaymentModal] = useState(null);
  const [paymentHistory, setPaymentHistory] = useState([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [stats, setStats] = useState(null);
  const [remarks, setRemarks] = useState("");
  const [txnRef, setTxnRef] = useState("");
  const [actionError, setActionError] = useState("");
  const [validationErrors, setValidationErrors] = useState([]);
  const [execAmount, setExecAmount] = useState("");
  const [execPaymentDate, setExecPaymentDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [execOutcome, setExecOutcome] = useState("SUCCESS");
  const [execConfirmed, setExecConfirmed] = useState(false);
  const [execProofFile, setExecProofFile] = useState(null);
  const [execProofReference, setExecProofReference] = useState("");
  const [submittingAction, setSubmittingAction] = useState(false);

  const resetModalState = () => {
    setShowActionModal(null);
    setSelectedPayment(null);
    setRemarks("");
    setTxnRef("");
    setActionError("");
    setValidationErrors([]);
    setExecAmount("");
    setExecPaymentDate(new Date().toISOString().slice(0, 10));
    setExecOutcome("SUCCESS");
    setExecConfirmed(false);
    setExecProofFile(null);
    setExecProofReference("");
    setSubmittingAction(false);
  };

  const openActionModal = (row, action) => {
    const statusUpper = String(row?.status || "").toUpperCase();
    const approvalUpper = String(row?.approvalStatus || "").toUpperCase();
    let effectiveAction = action;

    if (action === "approve" && (approvalUpper === "APPROVED" || statusUpper !== "PENDING")) {
      if (["INITIATED", "PROCESSING"].includes(statusUpper) && [ROLES.FINANCE_HEAD, ROLES.SUPER_ADMIN].includes(user?.role)) {
        effectiveAction = "execute";
        toast.info("Payment is already approved. Proceeding to Process / Release Payment.");
      } else {
        toast.error("Approval has already been completed for this payment.");
        return;
      }
    }

    setSelectedPayment(row);
    setShowActionModal(effectiveAction);
    setRemarks("");
    setActionError("");
    setValidationErrors([]);
    const existingRef = row?.providerTransactionId && row.providerTransactionId !== "-" ? row.providerTransactionId : "";
    setTxnRef(["approve", "execute"].includes(effectiveAction) ? existingRef : "");
    setExecAmount(row?.amount !== undefined && row?.amount !== null ? String(row.amount) : "");
    setExecPaymentDate(
      row?.paymentDate && !Number.isNaN(new Date(row.paymentDate).getTime())
        ? new Date(row.paymentDate).toISOString().slice(0, 10)
        : new Date().toISOString().slice(0, 10),
    );
    setExecOutcome("SUCCESS");
    setExecConfirmed(false);
    setExecProofFile(null);
    setExecProofReference(row?.supportingProof?.referenceNote || "");
  };

  const handleRetryAndProcess = async (row) => {
    try {
      setSubmittingAction(true);
      const res = await retryPayment(row.id);
      const updated = res?.data;
      toast.success("Failed payment reopened. Complete Process / Release Payment to settle.");
      await loadPayments();
      if (updated) {
        openActionModal(
          {
            ...row,
            status: updated.currentStatus || updated.status || "INITIATED",
            approvalStatus: updated.approvalStatus || row.approvalStatus || "APPROVED",
            providerTransactionId: updated.providerTransactionId || row.providerTransactionId,
          },
          "execute",
        );
      }
    } catch (err) {
      toast.error(err?.response?.data?.message || "Could not reopen failed payment.");
    } finally {
      setSubmittingAction(false);
    }
  };

  const openExecuteFromPipeline = async (item) => {
    if (!item?.processingPaymentId) return;
    const matchRow = payments.find((p) => p.id === item.processingPaymentId);
    if (matchRow) {
      openActionModal(matchRow, "execute");
      return;
    }
    try {
      const fetched = await getPaymentById(item.processingPaymentId);
      if (fetched) openActionModal(fetched, "execute");
    } catch (err) {
      toast.error(err?.response?.data?.message || "Failed to load payment details for processing.");
    }
  };
  const errorsByField = validationErrors.reduce((acc, error) => ({ ...acc, [error.field]: error.message }), {});

  const isPaymentApprover = [ROLES.TEAM_LEAD, ROLES.MANAGER, ROLES.FINANCE_HEAD].includes(user?.role);
  const canCreatePayment = !isHistoryPage && hasPermission(user, PERMISSIONS.CREATE_PAYMENT_REQUEST);

  // Auto-open modal if payment ID query param is present on mount or updates
  useEffect(() => {
    if (paymentIdParam) {
      getPaymentById(paymentIdParam)
        .then((p) => {
          if (p) {
            setViewPaymentModal(p);
            setLoadingHistory(true);
            getPaymentHistory(p.id)
              .then((hist) => setPaymentHistory(hist))
              .catch((err) => console.error(err))
              .finally(() => setLoadingHistory(false));
          }
        })
        .catch((err) => console.error("Error auto-opening payment:", err));
    }
  }, [paymentIdParam]);

  const loadPayments = useCallback(async () => {
    try {
      setLoading(true);
      const [data, liveStats, livePipeline] = await Promise.all([
        isHistoryPage ? getCompletedPayments() : getPayments(),
        getPaymentStats().catch(() => null),
        isHistoryPage ? Promise.resolve([]) : getPaymentPipeline().catch(() => []),
      ]);
      let filtered = [...data];

      if (activeFilters.method) {
        filtered = filtered.filter((p) => p.paymentMethod === activeFilters.method);
      }
      if (!isCaseManager && activeFilters.status) {
        filtered = filtered.filter(
          (p) => String(p.status).toLowerCase() === String(activeFilters.status).toLowerCase()
        );
      }

      setPayments(filtered);
      setPipeline(Array.isArray(livePipeline) ? livePipeline : []);
      if (liveStats) setStats(liveStats);
    } catch (err) {
      console.error(err);
      toast.error("Failed to load payments ledger");
    } finally {
      setLoading(false);
    }
  }, [activeFilters, isCaseManager, isHistoryPage]);

  useEffect(() => {
    loadPayments();
  }, [loadPayments]);

  const openViewModal = async (payment) => {
    setViewPaymentModal(payment);
    setLoadingHistory(true);
    try {
      const history = await getPaymentHistory(payment.id);
      setPaymentHistory(history);
    } catch (err) {
      console.error(err);
      toast.error("Could not load approval history timeline");
    } finally {
      setLoadingHistory(false);
    }
  };

  const handlePaymentAction = async () => {
    if (submittingAction) return;
    try {
      setActionError("");
      setSubmittingAction(true);
      const values = { remarks, referenceNo: txnRef };

      if (showActionModal === "execute") {
        const execErrors = [];
        if (execOutcome === "SUCCESS") {
          const parsedAmt = Number(execAmount);
          const maxRemaining = Number(
            selectedPayment?.totalRemainingAmount > 0
              ? selectedPayment.totalRemainingAmount
              : selectedPayment?.amount || 0,
          );
          if (!Number.isFinite(parsedAmt) || parsedAmt <= 0) {
            execErrors.push({ field: "amount", label: "Payment Amount", message: "Actual payment amount must be greater than 0." });
          } else if (maxRemaining > 0 && parsedAmt > maxRemaining + 0.01) {
            execErrors.push({
              field: "amount",
              label: "Payment Amount",
              message: `Recorded amount cannot exceed remaining payable balance (${money(maxRemaining, selectedPayment?.currency)}).`,
            });
          }
          if (!String(txnRef || "").trim()) {
            execErrors.push({ field: "referenceNo", label: "Transaction Reference / UTR", message: "Transaction reference number / UTR is required." });
          }
          if (!execPaymentDate) {
            execErrors.push({ field: "paymentDate", label: "Payment Date", message: "Payment date is required." });
          }
          if (!execConfirmed) {
            execErrors.push({ field: "confirmed", label: "Settlement Confirmation", message: "Please confirm payment completion before marking as PAID." });
          }
        } else if (!String(remarks || "").trim()) {
          execErrors.push({ field: "remarks", label: "Failure Remarks", message: "Failure reason remarks are required when marking a payment FAILED." });
        }

        setValidationErrors(execErrors);
        if (execErrors.length) {
          toast.error(execErrors[0].message);
          window.setTimeout(() => focusValidationField(execErrors[0].field), 0);
          return;
        }

        await executePayment(selectedPayment.id, {
          remarks,
          referenceNo: txnRef,
          amount: execOutcome === "SUCCESS" ? Number(execAmount) : undefined,
          paymentDate: execOutcome === "SUCCESS" ? execPaymentDate : undefined,
          outcome: execOutcome,
          confirmed: execOutcome === "SUCCESS" ? execConfirmed : undefined,
          proofFile: execProofFile,
          proofReference: execProofReference,
        });
        toast.success(
          execOutcome === "FAILED"
            ? "Payment marked as FAILED and recorded in audit trail."
            : "Payment settled and marked PAID successfully!",
        );
      } else {
        const errors = [
          ...(showActionModal === "approve" ? validateRequiredFields("paymentApprove", values) : []),
          ...(["approve", "reject", "cancel", "return"].includes(showActionModal)
            ? validateRequiredFields("approvalReject", values)
            : []),
        ];
        setValidationErrors(errors);
        if (errors.length) {
          toast.error(`Cannot ${showActionModal} Payment. Please complete the highlighted fields.`);
          window.setTimeout(() => focusValidationField(errors[0].field), 0);
          return;
        }
        if (showActionModal === "approve") {
          await approvePayment(selectedPayment.id, remarks, txnRef);
          toast.success("Payment request approved with UTR validated. Process settlement to complete payout.");
        } else if (showActionModal === "reject") {
          await rejectPayment(selectedPayment.id, remarks);
          toast.success("Payment request rejected");
        } else if (showActionModal === "return") {
          await returnPayment(selectedPayment.id, remarks);
          toast.success("Payment request returned for correction");
        } else if (showActionModal === "cancel") {
          await cancelPayment(selectedPayment.id, remarks);
          toast.success("Payment request cancelled");
        }
      }

      resetModalState();
      loadPayments();
    } catch (err) {
      console.error(err);
      const data = err?.response?.data || {};
      const fieldErrors = data.errors && typeof data.errors === "object"
        ? Object.entries(data.errors).flatMap(([field, msgs]) =>
            (Array.isArray(msgs) ? msgs : [msgs]).filter(Boolean).map((msg) => ({
              field,
              label: field === "referenceNo" ? "Transaction Reference / UTR" : field,
              message: String(msg),
            })),
          )
        : [];
      const specificMsg =
        fieldErrors[0]?.message ||
        data.message ||
        "Payment operation failed. Please verify the transaction reference and payment details.";
      if (fieldErrors.length) {
        setValidationErrors(fieldErrors);
      }
      setActionError(specificMsg);
      toast.error(specificMsg);
    } finally {
      setSubmittingAction(false);
    }
  };

  const columns = [
    {
      key: "paymentNumber",
      label: "Payment #",
      sortable: true,
      render: (value, row) => (
        <button
          type="button"
          onClick={() => openViewModal(row)}
          className="font-semibold text-blue-600 hover:underline text-left"
        >
          {value}
        </button>
      ),
    },
    { key: "invoiceNumber", label: "Invoice #", sortable: true },
    { key: "poNumber", label: "PO Number", sortable: true },
    { key: "grnNumber", label: "GRN #", sortable: true },
    {
      key: "vendor",
      label: "Vendor",
      sortable: true,
      render: (value, row) => (
        <div>
          <p className="font-semibold text-slate-900">{value}</p>
          <p className="text-xs text-slate-500">{row.vendorCode}</p>
        </div>
      ),
    },
    {
      key: "amount",
      label: "Amount",
      sortable: true,
      render: (value, row) => {
        const isInstallment = row.poPaymentType === "INSTALLMENT";
        if (!isInstallment) {
          return <span className="font-semibold text-slate-900 dark:text-slate-100">{money(value, row.currency)}</span>;
        }
        return (
          <div className="space-y-0.5 min-w-32">
            <span className="font-bold text-slate-900 dark:text-slate-100">{money(row.totalAmount || value, row.currency)}</span>
            {["PENDING", "INITIATED", "PROCESSING", "FAILED"].includes(String(row.status || "").toUpperCase()) &&
              Math.abs(Number(value || 0) - Number(row.totalAmount || 0)) > 0.01 && (
              <div className="text-[10px] font-semibold text-blue-600 dark:text-blue-400">
                Req: {money(value, row.currency)}
              </div>
            )}
            <div className="text-[10px] flex items-center gap-1.5 font-medium">
              <span className="text-emerald-600 dark:text-emerald-400">Paid: {money(row.totalPaidAmount, row.currency)}</span>
              <span className="text-slate-300 dark:text-slate-600">•</span>
              <span className="text-amber-600 dark:text-amber-400">Rem: {money(row.totalRemainingAmount, row.currency)}</span>
            </div>
          </div>
        );
      },
    },
    { key: "paymentMethod", label: "Method", sortable: true },
    {
      key: "poPaymentType",
      label: "Payment Type",
      sortable: true,
      render: (value) => {
        // Use PO-level payment_type as canonical source — ONE_TIME | INSTALLMENT
        const isInstallment = value === "INSTALLMENT";
        return (
          <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-bold ${
            isInstallment
              ? "bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300 border border-blue-200 dark:border-blue-800"
              : "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300"
          }`}>
            {isInstallment ? <Layers size={11} /> : null}
            {isInstallment ? "Installment" : "One-Time"}
          </span>
        );
      },
    },
    {
      key: "paidInstallments",
      label: "Installments",
      render: (_, row) => {
        // For ONE_TIME POs, show a simple dash
        if (row.poPaymentType !== "INSTALLMENT" || row.totalInstallments === 0) {
          return <span className="text-xs text-slate-400 font-medium">—</span>;
        }

        const paid = row.paidInstallments || 0;
        const total = row.totalInstallments || 0;
        const remaining = row.remainingInstallments || 0;
        const pct = total > 0 ? Math.round((paid / total) * 100) : 0;
        const allPaid = remaining === 0;

        return (
          <div className="space-y-1.5 min-w-32.5">
            {/* Progress fraction */}
            <div className="flex items-center justify-between gap-2">
              <span className={`text-xs font-bold ${
                allPaid ? "text-emerald-600 dark:text-emerald-400" : "text-slate-800 dark:text-slate-200"
              }`}>
                {paid} / {total} Paid
              </span>
              <span className="text-[10px] font-semibold text-slate-400">{pct}%</span>
            </div>

            {/* Mini progress bar */}
            <div className="w-full bg-slate-200 dark:bg-slate-700 rounded-full h-1.5 overflow-hidden">
              <div
                className={`h-1.5 rounded-full transition-all duration-300 ${
                  allPaid ? "bg-emerald-500" : "bg-blue-500"
                }`}
                style={{ width: `${pct}%` }}
              />
            </div>

            {/* Next Due & "N Remaining" action */}
            {!allPaid && (
              <div className="flex flex-col gap-0.5 pt-0.5">
                {row.nextPayableInstallmentNumber && (
                  <span className="text-[10px] font-semibold text-slate-500 dark:text-slate-400">
                    Next: #{row.nextPayableInstallmentNumber}
                  </span>
                )}
                {row.invoiceId ? (
                  <button
                    type="button"
                    onClick={() => navigate(`/payments/new?invoiceId=${row.invoiceId}`)}
                    className="inline-flex items-center gap-1 text-[11px] font-bold text-blue-600 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-200 hover:underline transition"
                    title="Open Payment Store for this installment PO"
                  >
                    Remaining Payment <ArrowRight size={11} />
                  </button>
                ) : (
                  <span className="text-[11px] font-semibold text-amber-600 dark:text-amber-400">
                    {remaining} Remaining
                  </span>
                )}
              </div>
            )}
          </div>
        );
      },
    },
    { key: "createdBy", label: "Requested By", sortable: true },
    {
      key: "createdAt",
      label: "Request Date",
      render: (value) => (value ? new Date(value).toLocaleDateString("en-IN") : "—"),
    },
    {
      key: "status",
      label: "Status",
      sortable: true,
      render: (value, row) => (
        <div className="flex flex-col gap-1 items-start">
          <StatusBadge status={value} />
          {String(row.approvalStatus || "").toUpperCase() === "APPROVED" &&
            ["INITIATED", "PROCESSING", "FAILED"].includes(String(value || "").toUpperCase()) && (
              <span className="inline-flex items-center rounded-md bg-emerald-50 dark:bg-emerald-950/40 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 whitespace-nowrap">
                Approval: APPROVED
              </span>
          )}
        </div>
      ),
    },
    {
      key: "priority",
      label: "Priority",
      render: (value) => (
        <span
          className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
            value === "High" ? "bg-red-50 text-red-700 border border-red-200" : "bg-slate-100 text-slate-700"
          }`}
        >
          {value}
        </span>
      ),
    },
    {
      key: "actions",
      label: "Actions",
      render: (_, row) => {
        const statusUpper = String(row.status || "").toUpperCase();
        const approvalUpper = String(row.approvalStatus || "").toUpperCase();
        const isPendingApproval = statusUpper === "PENDING" && approvalUpper !== "APPROVED";
        const isReadyForExecution = ["INITIATED", "PROCESSING"].includes(statusUpper);
        const isFailed = statusUpper === "FAILED";
        const canProcessRelease = !isHistoryPage && [ROLES.FINANCE_HEAD, ROLES.SUPER_ADMIN].includes(user?.role);

        return (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => openViewModal(row)}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-800 px-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200 transition hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
              title="View Details & Timeline"
            >
              <Eye size={14} /> View
            </button>
            {row.poPaymentType === "INSTALLMENT" && (row.remainingInstallments || 0) > 0 && row.invoiceId && (
              <button
                type="button"
                onClick={() => navigate(`/payments/new?invoiceId=${row.invoiceId}`)}
                className="inline-flex h-8 items-center gap-1 rounded-lg bg-blue-50 text-blue-700 hover:bg-blue-600 hover:text-white dark:bg-blue-950 dark:text-blue-300 dark:hover:bg-blue-800 border border-blue-200 dark:border-blue-800 px-2.5 text-xs font-semibold transition whitespace-nowrap"
                title="Pay next installment in Payment Store"
              >
                <ArrowRight size={13} /> Remaining Payment
              </button>
            )}
            {!isHistoryPage && isPendingApproval && isPaymentApprover && (
              <>
                <button
                  onClick={() => openActionModal(row, "approve")}
                  className="rounded-lg bg-green-600 px-3 py-1 text-xs text-white hover:bg-green-700 font-semibold"
                >
                  Approve
                </button>
                <button
                  onClick={() => openActionModal(row, "reject")}
                  className="rounded-lg bg-red-600 px-3 py-1 text-xs text-white hover:bg-red-700 font-semibold"
                >
                  Reject
                </button>
                <button
                  onClick={() => openActionModal(row, "return")}
                  className="rounded-lg bg-amber-600 px-3 py-1 text-xs text-white hover:bg-amber-700 font-semibold"
                >
                  Return
                </button>
              </>
            )}
            {canProcessRelease && isReadyForExecution && (
              <button
                type="button"
                onClick={() => openActionModal(row, "execute")}
                className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs text-white hover:bg-blue-700 font-semibold whitespace-nowrap"
              >
                Process / Release Payment
              </button>
            )}
            {canProcessRelease && isFailed && (
              <button
                type="button"
                disabled={submittingAction}
                onClick={() => handleRetryAndProcess(row)}
                className="rounded-lg bg-amber-600 px-3 py-1.5 text-xs text-white hover:bg-amber-700 font-semibold whitespace-nowrap disabled:opacity-50"
              >
                Retry / Re-Process
              </button>
            )}
            {!isHistoryPage && isPendingApproval && user?.role === ROLES.CASE_MANAGER && (
              <button
                onClick={() => openActionModal(row, "cancel")}
                className="rounded-lg border border-slate-300 bg-slate-100 px-3 py-1 text-xs text-slate-700 hover:bg-slate-200 font-semibold"
              >
                Cancel
              </button>
            )}
          </div>
        );
      },
    },
  ];

  const filters = [
    {
      key: "method",
      label: "Payment Method",
      options: [
        { label: "Bank Transfer", value: "Bank Transfer" },
        { label: "Cheque", value: "Cheque" },
        { label: "NEFT", value: "NEFT" },
        { label: "RTGS", value: "RTGS" },
        { label: "UPI", value: "UPI" },
      ],
    },
    {
      key: "status",
      label: "Status",
      ...(isCaseManager
        ? {
            customOptions: [{ label: "All Status", value: "All Status" }],
            placeholder: "All Status",
            defaultValue: "All Status",
          }
        : {
            options: [
              { label: "Pending", value: "PENDING" },
              { label: "Initiated (Approved)", value: "INITIATED" },
              { label: "Approved", value: "APPROVED" },
              { label: "Failed", value: "FAILED" },
              { label: "Returned for Correction", value: "RETURNED" },
              { label: "Paid", value: "SUCCESS" },
              { label: "Cancelled", value: "CANCELLED" },
            ],
          }),
    },
  ];

  const totalPaid = payments
    .filter((p) => ["initiated", "processing", "success", "approved", "completed"].includes(p.status?.toLowerCase()))
    .reduce((sum, p) => sum + Number(p.amount || 0), 0);

  const totalPending = payments
    .filter((p) => p.status?.toLowerCase() === "pending")
    .reduce((sum, p) => sum + Number(p.amount || 0), 0);

  if (loading) {
    return (
      <div className="flex h-96 items-center justify-center">
        <LoadingSpinner size="lg" text="Loading Payments Ledger..." />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-slate-900 dark:text-slate-100 font-heading sm:text-3xl">
            {isHistoryPage ? "Payment History" : (isPaymentApprover ? "Payment Approvals" : "Payments")}
          </h1>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 sm:text-sm">
            {isHistoryPage
              ? "Track and review all processed and historical payments"
              : (isPaymentApprover
                ? "Review payment approval requests assigned to your approval limit"
                : "Track and manage all vendor disbursements and payout requests")}
          </p>
        </div>

        {canCreatePayment && (
          <Link
            to="/payments/new"
            className="inline-flex h-10 items-center gap-2 rounded-xl bg-blue-600 px-4 text-sm font-semibold text-white transition hover:bg-blue-700 shadow-sm"
          >
            <Plus size={16} /> New Payment Request
          </Link>
        )}
      </div>

      {/* Stats Cards */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
        <div className="rounded-xl sm:rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-sm dark:shadow-slate-950/40">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">Pending Approvals</p>
              <p className="mt-2 text-2xl font-extrabold font-heading text-amber-600 dark:text-amber-400">
                {stats?.pending ?? payments.filter((p) => p.status === "PENDING").length}
              </p>
              <p className="mt-1 text-xs font-medium text-slate-500 dark:text-slate-400">{money(stats?.pendingAmount || totalPending)}</p>
            </div>
            <Wallet className="h-8 w-8 text-amber-500/30" />
          </div>
        </div>

        <div className="rounded-xl sm:rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-sm dark:shadow-slate-950/40">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">Approved Payouts</p>
              <p className="mt-2 text-2xl font-extrabold font-heading text-emerald-600 dark:text-emerald-400">{stats?.approved ?? 0}</p>
              <p className="mt-1 text-xs font-medium text-slate-500 dark:text-slate-400">{money(stats?.approvedAmount ?? totalPaid)}</p>
            </div>
            <DollarSign className="h-8 w-8 text-emerald-500/30" />
          </div>
        </div>

        <div className="rounded-xl sm:rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-sm dark:shadow-slate-950/40">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">Today's Requests</p>
              <p className="mt-2 text-2xl font-extrabold font-heading text-blue-600 dark:text-blue-400">{stats?.todayRequests ?? 0}</p>
            </div>
            <Clock className="h-8 w-8 text-blue-500/30" />
          </div>
        </div>

        <div className="rounded-xl sm:rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-sm dark:shadow-slate-950/40">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">Monthly Requests</p>
              <p className="mt-2 text-2xl font-extrabold font-heading text-slate-900 dark:text-slate-100">{stats?.monthlyRequests ?? payments.length}</p>
            </div>
            <TrendingUp className="h-8 w-8 text-slate-400/40" />
          </div>
        </div>
      </div>

      {/* Three-Way Matched & Eligible Payment Request Pipeline */}
      {!isHistoryPage && pipeline.length > 0 && (
        <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-sm dark:shadow-slate-950/40 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-slate-100 font-heading">
                Matched Invoices & Eligible Payment Requests ({pipeline.length})
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Live status of Three-Way Matched invoices across Finance review, approvals, and payout readiness.
              </p>
            </div>
          </div>
          <div className="overflow-x-auto custom-scrollbar rounded-xl border border-slate-100 dark:border-slate-800">
            <table className="min-w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/80 font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 border-b border-slate-100 dark:border-slate-800">
                <tr>
                  <th className="px-4 py-3">Invoice #</th>
                  <th className="px-4 py-3">PO # / GRN #</th>
                  <th className="px-4 py-3">Vendor</th>
                  <th className="px-4 py-3 text-right">Payable Amount</th>
                  <th className="px-4 py-3">3-Way Match</th>
                  <th className="px-4 py-3">Workflow Stage</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {pipeline.map((item) => (
                  <tr key={item.invoiceId} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="px-4 py-3 font-bold text-blue-600">
                      <Link to={`/invoices/${item.invoiceId}`} className="hover:underline">
                        {item.invoiceNumber}
                      </Link>
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-semibold text-slate-800 dark:text-slate-200">{item.poNumber || "—"}</div>
                      <div className="text-[11px] text-slate-500">{item.grnNumber || "—"}</div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-semibold text-slate-900 dark:text-slate-100">{item.vendorName || "—"}</div>
                      <div className="text-[11px] text-slate-500">{item.vendorCode || ""}</div>
                    </td>
                    <td className="px-4 py-3 text-right font-bold text-slate-900 dark:text-slate-100">
                      {money(item.nextPayableAmount ?? item.remainingAmount, item.currency)}
                      {item.poPaymentType === "INSTALLMENT" && item.totalInstallments > 0 && (
                        <div className="text-[10px] font-medium text-slate-500">
                          Inst {item.paidInstallments}/{item.totalInstallments} (Total {money(item.invoiceTotal, item.currency)})
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={item.threeWayMatchStatus || "MATCHED"} />
                      <div className="mt-1 text-[10px] font-semibold text-emerald-700 dark:text-emerald-400">
                        {item.threeWayMatchPercentage}% Match
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold border ${
                        ["READY_FOR_PAYMENT", "PAYMENT_APPROVED", "PAID"].includes(item.pipelineStage)
                          ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                          : ["PARTIALLY_PAID", "PAYMENT_PENDING_RELEASE", "PAYMENT_PROCESSING"].includes(item.pipelineStage)
                            ? "bg-blue-50 text-blue-700 border-blue-200"
                            : ["REJECTED", "MATCHING_MISMATCH"].includes(item.pipelineStage)
                              ? "bg-red-50 text-red-700 border-red-200"
                              : ["FINANCE_VERIFICATION_PENDING", "AWAITING_MATCH_REVIEW"].includes(item.pipelineStage)
                                ? "bg-indigo-50 text-indigo-700 border-indigo-200"
                                : "bg-amber-50 text-amber-700 border-amber-200"
                      }`}>
                        {item.pipelineStageLabel}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      {["READY_FOR_PAYMENT", "PAYMENT_APPROVED", "PARTIALLY_PAID"].includes(item.pipelineStage) && canCreatePayment ? (
                        <button
                          type="button"
                          onClick={() => navigate(`/payments/new?invoiceId=${item.invoiceId}`)}
                          className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700"
                        >
                          <ArrowRight size={13} />
                          {isPaymentApprover ? "Process Payment" : "Create Payment Request"}
                        </button>
                      ) : item.pipelineStage === "PAYMENT_PROCESSING" && item.processingPaymentStatus === "INITIATED" && item.processingPaymentId && [ROLES.FINANCE_HEAD, ROLES.SUPER_ADMIN].includes(user?.role) ? (
                        <button
                          type="button"
                          onClick={() => openExecuteFromPipeline(item)}
                          className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                        >
                          <ArrowRight size={13} /> Process / Release Payment
                        </button>
                      ) : ["FINANCE_VERIFICATION_PENDING", "AWAITING_MATCH_REVIEW"].includes(item.pipelineStage) && item.threeWayMatchId ? (
                        <Link
                          to={`/three-way-matching/${item.threeWayMatchId}`}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          <Eye size={13} /> {user?.role === ROLES.FINANCE_HEAD ? "Verify 3-Way Match" : "View Match"}
                        </Link>
                      ) : ["PAYMENT_APPROVAL_PENDING", "ON_HOLD", "PENDING_PAYMENT_APPROVAL"].includes(item.pipelineStage) && isPaymentApprover && (user?.role === ROLES.SUPER_ADMIN || !item.paymentApprovalRole || item.paymentApprovalRole === user?.role) ? (
                        <Link
                          to={item.paymentApprovalId ? `/approvals?id=${item.paymentApprovalId}` : "/approvals"}
                          className="inline-flex items-center gap-1 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700"
                        >
                          {item.pipelineStage === "ON_HOLD" ? "Review On Hold" : "Review Approval"}
                        </Link>
                      ) : (
                        <Link
                          to={`/invoices/${item.invoiceId}`}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          <Eye size={13} /> View Invoice
                        </Link>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Data Table */}
      <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-sm dark:shadow-slate-950/40">
        {payments.length > 0 ? (
          <DataTable
            columns={columns}
            data={payments}
            searchableFields={["paymentNumber", "invoiceNumber", "grnNumber", "vendor", "poNumber"]}
            itemsPerPage={10}
            extraHeaderContent={<FilterBar filters={filters} onFilterChange={setActiveFilters} />}
          />
        ) : pipeline.length > 0 ? (
          <div className="py-8 text-center text-sm text-slate-500 dark:text-slate-400">
            No payment disbursement transactions recorded yet. Approved invoices ready for payment can be initiated from the pipeline above.
          </div>
        ) : (
          <EmptyState
            icon={Plus}
            title="No Payments"
            description="Create your first payment request to get started"
            onIconClick={canCreatePayment ? () => navigate("/payments/new") : undefined}
            iconAriaLabel="Create payment request"
            action={
              !isHistoryPage && user?.role === ROLES.CASE_MANAGER && (
                <Link
                  to="/payments/new"
                  className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm text-white transition hover:bg-blue-700"
                >
                  <Plus size={16} /> New Payment Request
                </Link>
              )
            }
          />
        )}
      </div>

      {/* Payment Details & Approval Timeline Modal (Task 3) */}
      {viewPaymentModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm">
          <div className="max-h-[90vh] w-full max-w-4xl overflow-y-auto rounded-2xl bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 p-6">
              <div>
                <h2 className="text-xl font-bold text-slate-900">Payment Details & Timeline</h2>
                <p className="mt-1 font-semibold text-blue-600">{viewPaymentModal.paymentNumber}</p>
              </div>
              <button
                onClick={() => setViewPaymentModal(null)}
                className="rounded-xl border border-slate-200 p-2 text-slate-500 hover:bg-slate-50 hover:text-red-600"
              >
                <X size={20} />
              </button>
            </div>

            <div className="space-y-6 p-6">
              <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
                <Detail label="Payment Number" value={viewPaymentModal.paymentNumber} />
                <Detail label="Invoice Number" value={viewPaymentModal.invoiceNumber} />
                <Detail label="PO Number" value={viewPaymentModal.poNumber} />
                <Detail label="GRN Number" value={viewPaymentModal.grnNumber} />
                <Detail label="Transaction / UTR Ref" value={viewPaymentModal.providerTransactionId} />
                <Detail
                  label="Payment Date"
                  value={viewPaymentModal.paymentDate ? new Date(viewPaymentModal.paymentDate).toLocaleString("en-IN") : "Pending Release"}
                />
                <Detail label="Vendor Name" value={viewPaymentModal.vendor} />
                <Detail label="Vendor Code" value={viewPaymentModal.vendorCode} />
                <Detail label="Requested Amount" value={money(viewPaymentModal.amount, viewPaymentModal.currency)} />
                {/* Use poPaymentType (PO-level) as canonical payment type */}
                <Detail
                  label="PO Payment Type"
                  value={viewPaymentModal.poPaymentType === 'INSTALLMENT' ? 'Installment Payment' : 'One-Time Payment'}
                />
                {viewPaymentModal.poPaymentType === 'INSTALLMENT' && (
                  <Detail
                    label="Installment #"
                    value={viewPaymentModal.installmentNumber != null ? `#${viewPaymentModal.installmentNumber}` : '—'}
                  />
                )}
                {viewPaymentModal.poPaymentType === 'INSTALLMENT' && viewPaymentModal.totalInstallments > 0 && (
                  <Detail
                    label="Installment Progress"
                    value={`${viewPaymentModal.paidInstallments} / ${viewPaymentModal.totalInstallments} Paid`}
                  />
                )}
                {viewPaymentModal.poPaymentType === 'INSTALLMENT' && viewPaymentModal.totalInstallments > 0 && (
                  <Detail
                    label="Total Remaining"
                    value={money(viewPaymentModal.totalRemainingAmount, viewPaymentModal.currency)}
                  />
                )}
                {viewPaymentModal.poPaymentType === 'INSTALLMENT' && (
                  <Detail
                    label="Next Payable"
                    value={
                      viewPaymentModal.nextPayableInstallmentNumber
                        ? `Installment #${viewPaymentModal.nextPayableInstallmentNumber}`
                        : viewPaymentModal.remainingInstallments === 0
                        ? 'Fully Paid'
                        : '—'
                    }
                  />
                )}
                <Detail label="Approval Status" value={viewPaymentModal.approvalStatus || "PENDING"} />
                <Detail label="Invoice Payment Status" value={viewPaymentModal.invoicePaymentStatus || "UNPAID"} />
                <Detail label="Current Status" value={<StatusBadge status={viewPaymentModal.status} />} />
                {viewPaymentModal.supportingProof && (
                  <Detail
                    label="Supporting Proof"
                    value={
                      viewPaymentModal.supportingProof.url ? (
                        <a
                          href={`${import.meta.env.VITE_API_URL?.replace(/\/api\/?$/, "") || "http://localhost:5000"}${viewPaymentModal.supportingProof.url}`}
                          target="_blank"
                          rel="noreferrer"
                          className="text-blue-600 hover:underline"
                        >
                          {viewPaymentModal.supportingProof.fileName || "View Proof"}
                        </a>
                      ) : (
                        viewPaymentModal.supportingProof.referenceNote || viewPaymentModal.supportingProof.fileName || "Attached"
                      )
                    }
                  />
                )}
                <Detail label="Priority" value={viewPaymentModal.priority} />
                <Detail label="Required Approver Role" value={formatRoleLabel(viewPaymentModal.requiredApprovalRole) || "—"} />
                <Detail label="Approval Band" value={viewPaymentModal.approvalBand || "—"} />
                <Detail label="Requested By" value={viewPaymentModal.createdBy || viewPaymentModal.requestedBy} />
                <Detail
                  label="Request Date"
                  value={viewPaymentModal.createdAt ? new Date(viewPaymentModal.createdAt).toLocaleString("en-IN") : "—"}
                />
              </div>

              {/* Installment Schedule Breakdown */}
              {viewPaymentModal.poPaymentType === "INSTALLMENT" && viewPaymentModal.poInstallments?.length > 0 && (
                <section className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-sm dark:shadow-slate-950/40">
                  <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
                    <h3 className="text-base font-bold text-slate-950 dark:text-slate-100 flex items-center gap-2">
                      <Layers size={16} className="text-blue-600" /> Installment Schedule & Progress
                    </h3>
                    <span className="text-xs font-bold px-2.5 py-0.5 rounded-full bg-blue-100 text-blue-800">
                      {viewPaymentModal.paidInstallments} / {viewPaymentModal.totalInstallments} Paid
                    </span>
                  </div>
                  <div className="overflow-x-auto mt-4">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 font-bold border-b border-slate-200 dark:border-slate-800">
                          <th className="py-2.5 px-3">#</th>
                          <th className="py-2.5 px-3">Due Date</th>
                          <th className="py-2.5 px-3 text-right">Amount</th>
                          <th className="py-2.5 px-3 text-right">Paid</th>
                          <th className="py-2.5 px-3 text-right">Remaining</th>
                          <th className="py-2.5 px-3 text-center">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {viewPaymentModal.poInstallments.map((inst, idx) => (
                          <tr key={inst.id || idx} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/40">
                            <td className="py-2.5 px-3 font-bold text-blue-600">#{inst.installmentNumber}</td>
                            <td className="py-2.5 px-3 text-slate-600 dark:text-slate-300">
                              {inst.dueDate ? new Date(inst.dueDate).toLocaleDateString("en-IN") : "—"}
                            </td>
                            <td className="py-2.5 px-3 text-right font-semibold">₹ {inst.amount?.toLocaleString("en-IN")}</td>
                            <td className="py-2.5 px-3 text-right font-medium text-emerald-600">₹ {inst.paidAmount?.toLocaleString("en-IN")}</td>
                            <td className="py-2.5 px-3 text-right font-medium text-amber-600">₹ {inst.remainingAmount?.toLocaleString("en-IN")}</td>
                            <td className="py-2.5 px-3 text-center">
                              <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                inst.status === "PAID"
                                  ? "bg-emerald-100 text-emerald-800"
                                  : "bg-amber-100 text-amber-800"
                              }`}>
                                {inst.status}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              )}

              {/* Recorded Payment Transactions / History (Section 26 & Section 38) */}
              {viewPaymentModal.transactions?.length > 0 && (
                <section className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-sm dark:shadow-slate-950/40">
                  <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
                    <h3 className="text-base font-bold text-slate-950 dark:text-slate-100 flex items-center gap-2">
                      <Receipt size={16} className="text-emerald-600" /> Recorded Payment Transactions ({viewPaymentModal.transactions.length})
                    </h3>
                    <span className="text-xs font-semibold text-slate-500">
                      Audit & Financial Records
                    </span>
                  </div>
                  <div className="overflow-x-auto mt-4">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 font-bold border-b border-slate-200 dark:border-slate-800">
                          <th className="py-2.5 px-3">Payment #</th>
                          <th className="py-2.5 px-3">Installment</th>
                          <th className="py-2.5 px-3 text-right">Amount</th>
                          <th className="py-2.5 px-3">Method</th>
                          <th className="py-2.5 px-3">Transaction / UTR</th>
                          <th className="py-2.5 px-3">Date</th>
                          <th className="py-2.5 px-3 text-center">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {viewPaymentModal.transactions.map((tx) => (
                          <tr key={tx.id} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/40">
                            <td className="py-2.5 px-3 font-semibold text-slate-900 dark:text-slate-100">{tx.paymentNumber}</td>
                            <td className="py-2.5 px-3 text-blue-600 font-medium">{tx.installmentNumber ? `#${tx.installmentNumber}` : "One-Time"}</td>
                            <td className="py-2.5 px-3 text-right font-bold text-slate-900 dark:text-slate-100">{money(tx.amount, tx.currency)}</td>
                            <td className="py-2.5 px-3 text-slate-600 dark:text-slate-300">{tx.paymentMethod || "—"}</td>
                            <td className="py-2.5 px-3 text-slate-600 dark:text-slate-300 font-mono text-[11px]">{tx.providerTransactionId || tx.gatewayReference || "—"}</td>
                            <td className="py-2.5 px-3 text-slate-600 dark:text-slate-300">{tx.paymentDate ? new Date(tx.paymentDate).toLocaleDateString("en-IN") : "—"}</td>
                            <td className="py-2.5 px-3 text-center">
                              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800">
                                {tx.status}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              )}

              {/* Complete Approval Timeline */}
              <section className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-sm dark:shadow-slate-950/40">
                <h3 className="border-b border-slate-100 dark:border-slate-800 pb-3 text-base font-bold text-slate-950 dark:text-slate-100">
                  <Clock size={16} className="mr-2 inline" /> Complete Approval Timeline
                </h3>
                {loadingHistory ? (
                  <div className="p-8 text-center text-sm text-slate-500">Loading timeline history...</div>
                ) : paymentHistory.length > 0 ? (
                  <div className="mt-5 space-y-0">
                    {paymentHistory.map((entry, idx) => {
                      const { color, label } = historyEventMeta(entry.action);
                      return (
                        <div key={entry.id || idx} className="relative flex gap-4 pb-6">
                          {idx < paymentHistory.length - 1 && (
                            <div className="absolute left-2.75 top-6 h-full w-0.5 bg-slate-200" />
                          )}
                          <div className={`mt-1 h-6 w-6 shrink-0 rounded-full ${color} flex items-center justify-center shadow-sm`}>
                            <div className="h-2 w-2 rounded-full bg-white" />
                          </div>
                          <div className="min-w-0 flex-1 rounded-xl border border-slate-100 bg-slate-50 p-3">
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div>
                                <span className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-bold text-white ${color}`}>
                                  {label}
                                </span>
                                {entry.fromStatus && entry.toStatus && (
                                  <span className="ml-2 text-xs text-slate-500">
                                    {entry.fromStatus} → {entry.toStatus}
                                  </span>
                                )}
                              </div>
                              <span className="text-xs text-slate-400">
                                {entry.createdAt ? new Date(entry.createdAt).toLocaleString("en-IN") : ""}
                              </span>
                            </div>
                            <p className="mt-1.5 text-sm font-semibold text-slate-800">
                              {entry.performedBy}
                              {entry.role && (
                                <span className="ml-2 rounded-md bg-slate-200 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-slate-600">
                                  {formatRoleLabel(entry.role)}
                                </span>
                              )}
                            </p>
                            {entry.remarks && (
                              <p className="mt-1 text-xs text-slate-600 italic">"{entry.remarks}"</p>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="mt-5 rounded-xl border border-dashed border-slate-200 p-6 text-center text-sm text-slate-500">
                    No approval timeline recorded yet.
                  </div>
                )}
              </section>
            </div>

            <div className="flex justify-end border-t border-slate-200 p-4">
              <button
                onClick={() => setViewPaymentModal(null)}
                className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Action Prompt Dialog */}
      {showActionModal && selectedPayment && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm">
          <div className="w-140 max-w-full max-h-[92vh] overflow-y-auto space-y-5 rounded-2xl bg-white p-6 shadow-2xl">
            <ValidationSummary
              title={showActionModal === "execute" ? "Cannot Process Payment." : `Cannot ${showActionModal} Payment.`}
              errors={validationErrors}
              onSelect={(field) => focusValidationField(field)}
            />
            <div>
              <h3 className="flex items-center gap-2 text-lg font-bold capitalize text-slate-900">
                {["approve", "execute"].includes(showActionModal) ? (
                  <CheckCircle className="text-green-600" />
                ) : (
                  <XCircle className="text-red-600" />
                )}
                {showActionModal === "execute" ? "Process / Release Payment" : `${showActionModal} Payment Request`}
              </h3>
              <p className="mt-1.5 text-sm text-slate-500">
                {showActionModal === "execute"
                  ? `Approval is already completed for #${selectedPayment.paymentNumber}. Confirm external UPI / bank settlement details or mark transaction failed.`
                  : `Confirm ${showActionModal === "return" ? "return for correction" : showActionModal} for payment #${selectedPayment.paymentNumber}.`}
              </p>
              <div className="mt-3 grid grid-cols-2 gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs">
                <div><span className="text-slate-500">Method:</span> <strong className="text-slate-800">{selectedPayment.paymentMethod || "NEFT"}</strong></div>
                <div><span className="text-slate-500">Request Amount:</span> <strong className="text-slate-800">{money(selectedPayment.amount, selectedPayment.currency)}</strong></div>
                <div><span className="text-slate-500">Payment Status:</span> <strong className="text-slate-800">{selectedPayment.status}</strong></div>
                <div><span className="text-slate-500">Approval Status:</span> <strong className="text-emerald-700">{selectedPayment.approvalStatus || "PENDING"}</strong></div>
                {selectedPayment.totalRemainingAmount !== undefined && (
                  <div className="col-span-2">
                    <span className="text-slate-500">Outstanding Invoice Balance:</span>{" "}
                    <strong className="text-amber-700">{money(selectedPayment.totalRemainingAmount, selectedPayment.currency)}</strong>
                  </div>
                )}
                <div className="col-span-2 truncate"><span className="text-slate-500">Vendor:</span> <strong className="text-slate-800">{selectedPayment.vendor || "-"}</strong></div>
              </div>
            </div>

            {actionError && (
              <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700">
                {actionError}
              </div>
            )}

            {showActionModal === "execute" && (
              <div className="space-y-4">
                <div>
                  <label className="mb-1.5 block text-xs font-semibold uppercase text-slate-700">
                    Transaction Outcome *
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setExecOutcome("SUCCESS")}
                      className={`rounded-xl border px-3 py-2.5 text-xs font-bold transition ${
                        execOutcome === "SUCCESS"
                          ? "border-emerald-600 bg-emerald-50 text-emerald-800"
                          : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                      }`}
                    >
                      Confirm Settled (Mark PAID)
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setExecOutcome("FAILED");
                        setExecConfirmed(false);
                      }}
                      className={`rounded-xl border px-3 py-2.5 text-xs font-bold transition ${
                        execOutcome === "FAILED"
                          ? "border-red-600 bg-red-50 text-red-800"
                          : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                      }`}
                    >
                      Mark Transaction Failed
                    </button>
                  </div>
                </div>

                {execOutcome === "SUCCESS" && (
                  <>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="mb-1.5 block text-xs font-semibold uppercase text-slate-700">
                          Actual Amount Paid ({selectedPayment.currency || "INR"}) *
                        </label>
                        <input
                          type="number"
                          step="0.01"
                          min="0.01"
                          name="amount"
                          value={execAmount}
                          onChange={(e) => setExecAmount(e.target.value)}
                          className={`w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-semibold outline-none transition focus:border-blue-600 ${fieldErrorClass(errorsByField.amount)}`}
                        />
                      </div>
                      <div>
                        <label className="mb-1.5 block text-xs font-semibold uppercase text-slate-700">
                          Payment Date *
                        </label>
                        <input
                          type="date"
                          name="paymentDate"
                          value={execPaymentDate}
                          max={new Date().toISOString().slice(0, 10)}
                          onChange={(e) => setExecPaymentDate(e.target.value)}
                          className={`w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm outline-none transition focus:border-blue-600 ${fieldErrorClass(errorsByField.paymentDate)}`}
                        />
                      </div>
                    </div>

                    <div>
                      <label className="mb-1.5 block text-xs font-semibold uppercase text-slate-700">
                        Transaction Reference Number / UTR *
                      </label>
                      <input
                        type="text"
                        value={txnRef}
                        onChange={(e) => {
                          setTxnRef(e.target.value);
                          if (actionError) setActionError("");
                        }}
                        placeholder="Enter bank UTR / UPI RRN / cheque reference"
                        name="referenceNo"
                        className={`w-full rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-mono outline-none transition focus:border-blue-600 ${fieldErrorClass(errorsByField.referenceNo)}`}
                      />
                      <p className="mt-1.5 text-[11px] text-slate-500">
                        {utrFormatGuidance(selectedPayment.paymentMethod)}
                        {selectedPayment.paymentProvider === "MANUAL"
                          ? " Note: External UPI/bank confirmation is not auto-verified."
                          : ""}
                      </p>
                    </div>

                    <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
                      <label className="block text-xs font-semibold uppercase text-slate-700">
                        Supporting Payment Proof (Optional)
                      </label>
                      <input
                        type="file"
                        accept=".pdf,.png,.jpg,.jpeg,.webp"
                        onChange={(e) => setExecProofFile(e.target.files?.[0] || null)}
                        className="block w-full text-xs text-slate-600 file:mr-3 file:rounded-lg file:border-0 file:bg-blue-50 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-blue-700 hover:file:bg-blue-100"
                      />
                      {execProofFile && (
                        <div className="flex items-center justify-between text-[11px] text-emerald-700 font-medium">
                          <span className="truncate">Selected: {execProofFile.name}</span>
                          <button type="button" onClick={() => setExecProofFile(null)} className="text-red-600 hover:underline ml-2">
                            Remove
                          </button>
                        </div>
                      )}
                      <input
                        type="text"
                        value={execProofReference}
                        onChange={(e) => setExecProofReference(e.target.value)}
                        placeholder="Optional proof reference / UPI receipt note"
                        className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs outline-none focus:border-blue-600"
                      />
                    </div>

                    <label className="flex items-start gap-2.5 rounded-xl border border-blue-200 bg-blue-50/70 p-3 text-xs text-slate-800 cursor-pointer">
                      <input
                        type="checkbox"
                        name="confirmed"
                        checked={execConfirmed}
                        onChange={(e) => setExecConfirmed(e.target.checked)}
                        className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                      />
                      <span>
                        I confirm the external bank / UPI payout for this approved request has settled and matches the recorded UTR and amount.
                      </span>
                    </label>
                  </>
                )}
              </div>
            )}

            {showActionModal === "approve" && (
              <div>
                <label className="mb-1.5 block text-xs font-semibold uppercase text-slate-700">
                  Transaction Reference Number / UTR *
                </label>
                <input
                  type="text"
                  value={txnRef}
                  onChange={(e) => {
                    setTxnRef(e.target.value);
                    if (actionError) setActionError("");
                  }}
                  placeholder="Enter bank UTR / UPI RRN / cheque reference"
                  name="referenceNo"
                  className={`w-full rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm font-mono outline-none transition focus:border-blue-600 ${fieldErrorClass(errorsByField.referenceNo)}`}
                />
                <p className="mt-1.5 text-[11px] text-slate-500">
                  {utrFormatGuidance(selectedPayment.paymentMethod)}
                  {selectedPayment.paymentProvider === "MANUAL"
                    ? " Note: External UPI/bank confirmation is not auto-verified."
                    : ""}
                </p>
              </div>
            )}

            <div>
              <label className="mb-2 block text-xs font-semibold uppercase text-slate-700">
                {showActionModal === "execute" && execOutcome === "FAILED"
                  ? "Failure Reason Remarks *"
                  : `Audit Trail Remarks ${showActionModal === "execute" ? "(Optional)" : "*"}`}
              </label>
              <textarea
                value={remarks}
                onChange={(e) => setRemarks(e.target.value)}
                placeholder={
                  showActionModal === "execute"
                    ? (execOutcome === "FAILED"
                        ? "Explain why the transaction failed (e.g., UPI timeout, bank decline)..."
                        : "Optional settlement confirmation notes...")
                    : "Include confirmation, return, or rejection comments..."
                }
                name="remarks"
                className={`h-24 w-full rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm outline-none transition focus:border-blue-600 ${fieldErrorClass(errorsByField.remarks)}`}
                required={showActionModal !== "execute" || execOutcome === "FAILED"}
              />
            </div>
            <div className="flex justify-end gap-3">
              <button
                type="button"
                disabled={submittingAction}
                onClick={resetModalState}
                className="rounded-xl border px-4 py-2 text-sm hover:bg-slate-50 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={submittingAction}
                onClick={handlePaymentAction}
                className={`rounded-xl px-4 py-2 text-sm font-semibold text-white disabled:opacity-50 ${
                  showActionModal === "reject" || (showActionModal === "execute" && execOutcome === "FAILED")
                    ? "bg-red-600 hover:bg-red-700"
                    : showActionModal === "return"
                    ? "bg-amber-600 hover:bg-amber-700"
                    : showActionModal === "execute"
                    ? "bg-blue-600 hover:bg-blue-700"
                    : "bg-green-600 hover:bg-green-700"
                }`}
              >
                {submittingAction
                  ? "Processing..."
                  : showActionModal === "execute"
                  ? (execOutcome === "FAILED" ? "Record Failed Payment" : "Confirm Settled & Mark PAID")
                  : `Confirm ${showActionModal}`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

const Detail = ({ label, value }) => (
  <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
    <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</p>
    <div className="mt-1.5 text-sm font-semibold text-slate-900">{value || "—"}</div>
  </div>
);

export default PaymentsList;
