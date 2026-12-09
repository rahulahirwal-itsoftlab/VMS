import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  ArrowRight,
  Eye,
  PackagePlus,
  RefreshCw,
} from "lucide-react";
import { useAuth } from "../../../context/AuthContext";
import { getMyDashboard } from "../../../services/dashboardService";
import StatCard from "../StatCard";
import StatusBadge from "../../common/StatusBadge";

const safeNumber = (value) => {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
};

const formatNumber = (value) =>
  new Intl.NumberFormat("en-IN").format(safeNumber(value));

const formatMoney = (value, currency = "INR") =>
  `${currency || "INR"} ${safeNumber(value).toLocaleString("en-IN", {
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

const getGreeting = () => {
  const hour = new Date().getHours();
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
};

const TeamLeadDashboard = () => {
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
      const result = await getMyDashboard({ preset: "thisMonth" });
      setData(result);
    } catch (err) {
      setError(
        err?.response?.data?.message ||
          "Team Lead dashboard data could not be loaded."
      );
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    const id = window.setInterval(() => load({ silent: true }), 60_000);
    return () => window.clearInterval(id);
  }, [load]);

  const pending = data?.pendingActions ?? {};
  const pendingProductRequests = Array.isArray(data?.pendingProductRequests)
    ? data.pendingProductRequests
    : [];
  const summary = data?.summary ?? {};
  const invoices = summary.invoices ?? {};
  const payments = summary.payments ?? {};

  const totalInv = safeNumber(invoices.total);
  const apprInv = safeNumber(invoices.approved);
  const invRatio = totalInv > 0 ? Math.round((apprInv / totalInv) * 100) : 0;

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="h-28 animate-pulse rounded-[24px] border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900" />
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-44 animate-pulse rounded-[24px] border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900" />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header Toolbar with Warm Greeting */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900 dark:text-slate-100 font-heading">
            {getGreeting()}, <span className="text-[#0090B8]">{displayName}</span> 👋
          </h1>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-medium">
            Product request & invoice approval queues based on database records
          </p>
        </div>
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

      {error && (
        <section className="rounded-[20px] border border-red-200 bg-red-50 p-4 text-xs font-bold text-red-700">
          {error}
        </section>
      )}

      {/* Top 4 Hero Cards (Pure DB Data) */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5 lg:gap-6">
        <div
          onClick={() => navigate("/product-requests?status=PENDING_TEAM_LEAD")}
          className="cursor-pointer transition-transform hover:-translate-y-0.5"
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") navigate("/product-requests?status=PENDING_TEAM_LEAD");
          }}
        >
          <StatCard
            variant="hero"
            title="Pending Product Request Approvals"
            value={formatNumber(pending.pendingProductRequestApprovals || 0)}
            change="View Queue"
            subtitle="Product requests routed to Team Lead awaiting review"
          />
        </div>

        <StatCard
          variant="hero"
          title="Pending Invoice Approvals"
          value={formatNumber(pending.pendingInvoiceApprovals || 0)}
          change="Real-time DB"
          subtitle="Invoices routed to Team Lead queue awaiting review"
        />

        <StatCard
          variant="progress"
          title="Invoice Clearance"
          value={formatNumber(invoices.total || 0)}
          change={`${formatNumber(invoices.approved || 0)} Approved`}
          progressPercent={invRatio}
          progressLabel="Clearance rate"
          progressSubtext="Based on DB records"
        />

        <StatCard
          variant="gauge"
          title="Total Payments"
          gaugeValue={safeNumber(payments.total || 0)}
          gaugeSubtext={`${formatNumber(payments.success ?? payments.completed ?? 0)} successful payments`}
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
              Requests routed to Team Lead for approval (<code className="rounded-full bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-[10px] font-mono text-[#0090B8]">PENDING_TEAM_LEAD</code>)
            </p>
          </div>
          <button
            type="button"
            onClick={() => navigate("/product-requests?status=PENDING_TEAM_LEAD")}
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
                        {formatMoney(pr.totalEstimatedAmount, pr.currency)}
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

      {/* Invoice Approval Queue Table */}
      <section className="rounded-[24px] border border-slate-100 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-sm">
        <div className="mb-4 flex items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-slate-100 font-heading">
              Invoice Approval Queue
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              Invoices routed to Team Lead for approval (<code className="rounded-full bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-[10px] font-mono text-[#0090B8]">PENDING_TEAM_LEAD</code>)
            </p>
          </div>
          <button
            type="button"
            onClick={() => navigate("/approvals?tab=invoices")}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs font-bold text-[#0090B8] hover:bg-sky-50 dark:hover:bg-slate-800 transition cursor-pointer"
          >
            Open Invoice Approvals
            <ArrowRight size={14} />
          </button>
        </div>

        {safeNumber(pending.pendingInvoiceApprovals) === 0 ? (
          <div className="flex min-h-36 items-center justify-center rounded-[20px] border border-dashed border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-xs font-medium text-slate-400">
            No invoices pending your approval at this time.
          </div>
        ) : (
          <div className="overflow-hidden rounded-[20px] border border-slate-100 dark:border-slate-800">
            <div className="overflow-x-auto custom-scrollbar">
              <table className="min-w-full text-xs">
                <thead className="bg-slate-50 dark:bg-slate-800 text-left font-bold uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="px-4 py-3.5">Invoice</th>
                    <th className="px-4 py-3.5">Vendor</th>
                    <th className="px-4 py-3.5 text-right">Amount</th>
                    <th className="px-4 py-3.5 text-center">Status</th>
                    <th className="px-4 py-3.5">Date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 bg-white dark:bg-slate-900">
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-xs text-slate-400">
                      {safeNumber(pending.pendingInvoiceApprovals)} invoice(s) awaiting approval — open the approval queue to review them.
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>
    </div>
  );
};

export default TeamLeadDashboard;
