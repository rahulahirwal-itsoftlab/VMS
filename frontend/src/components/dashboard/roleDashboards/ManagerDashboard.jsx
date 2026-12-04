import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowRight, Eye, PackagePlus, RefreshCw } from "lucide-react";
import StatusBadge from "../../common/StatusBadge";

const formatPrMoney = (value, currency = "INR") =>
  `${currency || "INR"} ${Number(value || 0).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

const formatDate = (value) => {
  if (!value) return "N/A";
  const d = new Date(value);
  return Number.isNaN(d.getTime())
    ? "N/A"
    : d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
};

const PRIORITY_STYLES = {
  LOW: "bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700",
  MEDIUM: "bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-800",
  HIGH: "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800",
  URGENT: "bg-red-50 text-red-700 border-red-200 dark:bg-red-950/40 dark:text-red-300 dark:border-red-800",
};
import { useAuth } from "../../../context/AuthContext";
import { getMyDashboard } from "../../../services/dashboardService";
import StatCard from "../StatCard";

const money = (value) => `₹ ${Number(value || 0).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
const dateTime = (value) => (value ? new Date(value).toLocaleString("en-IN") : "-");

const getGreeting = () => {
  const hour = new Date().getHours();
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
};

const ManagerDashboard = () => {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");

  const displayName = `${user?.first_name ?? ""} ${user?.last_name ?? ""}`.trim() || user?.name || user?.email || "User";

  const load = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setLoading(true);
    setRefreshing(silent);
    setError("");
    try {
      setData(await getMyDashboard({ preset: "thisMonth" }));
    } catch (err) {
      setError(err?.response?.data?.message || "Manager dashboard data could not be loaded.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="h-28 animate-pulse rounded-[24px] border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900" />
        <div className="grid gap-5 sm:grid-cols-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="h-44 animate-pulse rounded-[24px] border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900" />
          ))}
        </div>
      </div>
    );
  }
  if (error) return <div className="rounded-[20px] border border-red-200 bg-red-50 p-4 text-xs font-bold text-red-700">{error}</div>;

  const summary = data?.summary || {};
  const approvals = data?.paymentApprovals || [];
  const history = data?.approvalHistory || [];
  const limits = data?.approvalLimits || {};
  const pendingProductRequests = data?.pendingProductRequests || [];

  const totalAppr = Number(summary.pendingPaymentApprovals || 0) + Number(summary.approvedPayments || 0) + Number(summary.rejectedPayments || 0);
  const apprRate = totalAppr > 0 ? Math.round((Number(summary.approvedPayments || 0) / totalAppr) * 100) : 0;

  return (
    <div className="space-y-6">
      {/* Header Toolbar with Warm Greeting */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900 dark:text-slate-100 font-heading">
            {getGreeting()}, <span className="text-[#0090B8]">{displayName}</span> 👋
          </h1>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-medium">
            Approval threshold scope: {money(limits.managerMin)} to {money(limits.managerMax)}
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => load({ silent: true })}
            disabled={refreshing}
            className="flex h-10 items-center gap-2 rounded-full bg-[#0090B8] hover:bg-[#007799] text-white px-5 text-xs font-bold shadow-md shadow-sky-500/20 transition cursor-pointer"
          >
            <RefreshCw size={14} className={refreshing ? "animate-spin" : ""} />
            Refresh
          </button>
        </div>
      </div>

      {/* Top 3 Hero Cards (Pure DB Data) */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5 lg:gap-6">
        <div
          onClick={() => navigate("/product-requests?status=PENDING_MANAGER")}
          className="cursor-pointer transition-transform hover:-translate-y-0.5"
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") navigate("/product-requests?status=PENDING_MANAGER");
          }}
        >
          <StatCard
            variant="hero"
            title="Pending Product Request Approvals"
            value={summary.pendingProductRequestApprovals || 0}
            change="View Queue"
            subtitle="Product requests routed to Manager awaiting review"
          />
        </div>
        <StatCard
          variant="hero"
          title="Pending Approvals"
          value={summary.pendingPaymentApprovals || 0}
          change={money(summary.pendingAmount || 0)}
          subtitle="Awaiting your authorization in your assigned tier"
        />

        <StatCard
          variant="progress"
          title="Approved Payments"
          value={summary.approvedPayments || 0}
          change="Completed DB"
          progressPercent={apprRate}
          progressLabel="Approval clearing rate"
          progressSubtext="Based on DB records"
        />

        <StatCard
          variant="gauge"
          title="Today's Requests"
          gaugeValue={summary.todaysRequests || 0}
          gaugeSubtext={`${summary.weeksRequests || 0} requests processed this week`}
        />
      </div>

      {/* Product Request Approval Queue */}
      <section className="rounded-[24px] border border-slate-100 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-sm">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-base font-bold text-slate-900 dark:text-slate-100 font-heading">
              <PackagePlus size={18} className="text-[#0090B8]" />
              Product Request Approval Queue
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              Requests routed to Manager for approval (<code className="rounded-full bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-[10px] font-mono text-[#0090B8]">PENDING_MANAGER</code>)
            </p>
          </div>
          <button
            type="button"
            onClick={() => navigate("/product-requests?status=PENDING_MANAGER")}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs font-bold text-[#0090B8] hover:bg-sky-50 dark:hover:bg-slate-800 transition cursor-pointer"
          >
            Open Product Requests
            <ArrowRight size={14} />
          </button>
        </div>

        {pendingProductRequests.length === 0 ? (
          <div className="flex min-h-36 items-center justify-center rounded-[20px] border border-dashed border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-xs font-medium text-slate-400">
            No product requests pending your approval at this time.
          </div>
        ) : (
          <div className="overflow-hidden rounded-[20px] border border-slate-100 dark:border-slate-800">
            <div className="overflow-x-auto custom-scrollbar">
              <table className="min-w-full text-xs">
                <thead className="bg-slate-50 dark:bg-slate-800 text-left font-bold uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="px-4 py-3.5">Request ID</th>
                    <th className="px-4 py-3.5">Department</th>
                    <th className="px-4 py-3.5">Product Name</th>
                    <th className="px-4 py-3.5">Quantity</th>
                    <th className="px-4 py-3.5 text-right">Estimated Amount</th>
                    <th className="px-4 py-3.5 text-center">Priority</th>
                    <th className="px-4 py-3.5">Required Date</th>
                    <th className="px-4 py-3.5">Request Date</th>
                    <th className="px-4 py-3.5 text-center">Status</th>
                    <th className="px-4 py-3.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 bg-white dark:bg-slate-900">
                  {pendingProductRequests.map((pr) => (
                    <tr key={pr.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition">
                      <td className="px-4 py-3.5 font-mono font-bold text-[#0090B8] whitespace-nowrap">
                        {pr.requestNumber}
                      </td>
                      <td className="px-4 py-3.5 text-slate-700 dark:text-slate-300">
                        {pr.department}
                      </td>
                      <td className="px-4 py-3.5 font-semibold text-slate-900 dark:text-slate-100">
                        {pr.productName}
                      </td>
                      <td className="px-4 py-3.5 tabular-nums whitespace-nowrap text-slate-700 dark:text-slate-300">
                        {pr.quantity} {pr.unit || ""}
                      </td>
                      <td className="px-4 py-3.5 text-right font-bold tabular-nums whitespace-nowrap text-slate-900 dark:text-slate-100">
                        {formatPrMoney(pr.totalEstimatedAmount, pr.currency)}
                      </td>
                      <td className="px-4 py-3.5 text-center">
                        <span
                          className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase ${
                            PRIORITY_STYLES[pr.priority] || PRIORITY_STYLES.MEDIUM
                          }`}
                        >
                          {pr.priority}
                        </span>
                      </td>
                      <td className="px-4 py-3.5 whitespace-nowrap text-slate-600 dark:text-slate-400">
                        {formatDate(pr.requiredDate)}
                      </td>
                      <td className="px-4 py-3.5 whitespace-nowrap text-slate-600 dark:text-slate-400">
                        {formatDate(pr.requestDate)}
                      </td>
                      <td className="px-4 py-3.5 text-center">
                        <StatusBadge status={pr.status} />
                      </td>
                      <td className="px-4 py-3.5 text-right">
                        <button
                          type="button"
                          onClick={() => navigate(`/product-requests?id=${pr.id}`)}
                          className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition cursor-pointer whitespace-nowrap"
                        >
                          <Eye size={13} />
                          View Details
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>

      {/* Assigned Approvals Table */}
      <section className="rounded-[24px] border border-slate-100 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-sm">
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="text-base font-bold text-slate-900 dark:text-slate-100 font-heading">
            Assigned Payment Approvals
          </h2>
        </div>
        <div className="overflow-hidden rounded-[20px] border border-slate-100 dark:border-slate-800">
          <div className="overflow-x-auto custom-scrollbar">
            <table className="min-w-full text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800 text-left font-bold uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-4 py-3.5">Payment</th>
                  <th className="px-4 py-3.5">Invoice</th>
                  <th className="px-4 py-3.5">PO</th>
                  <th className="px-4 py-3.5">Vendor</th>
                  <th className="px-4 py-3.5 text-right">Amount</th>
                  <th className="px-4 py-3.5">Requested By</th>
                  <th className="px-4 py-3.5 text-center">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 bg-white dark:bg-slate-900">
                {approvals.map((item) => (
                  <tr key={item.id} className="transition hover:bg-slate-50/60 dark:hover:bg-slate-800/40">
                    <td className="px-4 py-3.5 font-bold text-[#0090B8]">{item.paymentNumber}</td>
                    <td className="px-4 py-3.5">{item.invoiceNumber || "-"}</td>
                    <td className="px-4 py-3.5">{item.purchaseOrderNumber || "-"}</td>
                    <td className="px-4 py-3.5">
                      <p className="font-bold text-slate-900 dark:text-slate-100">{item.vendorName || "-"}</p>
                      <p className="text-[10px] text-slate-400 font-mono">{item.vendorCode || "-"}</p>
                    </td>
                    <td className="px-4 py-3.5 text-right font-extrabold text-slate-900 dark:text-slate-100">{money(item.requestedAmount)}</td>
                    <td className="px-4 py-3.5">{item.requestedBy || "-"}</td>
                    <td className="px-4 py-3.5 text-center">
                      <span className="inline-flex items-center rounded-full bg-amber-50 text-amber-600 px-3 py-1 text-[10px] font-bold border border-amber-200">
                        {item.currentStatus}
                      </span>
                    </td>
                  </tr>
                ))}
                {!approvals.length && (
                  <tr>
                    <td colSpan="7" className="px-4 py-8 text-center text-xs text-slate-400">
                      No approval requests pending at this time.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* History */}
      <section className="rounded-[24px] border border-slate-100 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-sm">
        <h2 className="mb-4 text-base font-bold text-slate-900 dark:text-slate-100 font-heading">Approval History</h2>
        <div className="space-y-3">
          {history.map((item) => (
            <div key={item.id} className="rounded-2xl border border-slate-100 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/40 p-4">
              <p className="text-xs font-bold capitalize text-slate-900 dark:text-slate-100">{String(item.action || "").replaceAll("_", " ")}</p>
              <p className="mt-1 text-[11px] text-slate-400">{item.remarks || "No remarks"} • {dateTime(item.created_at)}</p>
            </div>
          ))}
          {!history.length && (
            <div className="flex min-h-24 items-center justify-center rounded-2xl border border-dashed border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-xs font-medium text-slate-400">
              No approval history available yet.
            </div>
          )}
        </div>
      </section>
    </div>
  );
};

export default ManagerDashboard;
