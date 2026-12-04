import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Activity,
  ArrowRight,
  Building2,
  CreditCard,
  FileText,
  GitCompare,
  PackageCheck,
  RefreshCw,
  ShoppingCart,
  Wallet,
} from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { useAuth } from "../../../context/AuthContext";
import { VENDOR_CHANGED_EVENT } from "../../../services/vendorService";
import {
  DATE_PRESETS,
  getMyDashboard,
} from "../../../services/dashboardService";
import FilterSelect from "../../common/FilterSelect";
import StatusBadge from "../../common/StatusBadge";

const DEFAULT_COLORS = [
  "#0090B8",
  "#1E3A5F",
  "#0EA5E9",
  "#2DD4BF",
  "#F59E0B",
  "#EF4444",
];

const STATUS_COLOR_MAP = {
  Approved: "#10B981",
  Completed: "#10B981",
  Active: "#10B981",
  Pending: "#F59E0B",
  Processing: "#0090B8",
  "Cancelled / Rejected": "#EF4444",
  "Failed / Cancelled": "#EF4444",
  Rejected: "#EF4444",
  Failed: "#EF4444",
  Cancelled: "#94A3B8",
  Draft: "#64748B",
};

const numberFormat = new Intl.NumberFormat("en-IN");

const safeNumber = (value) => {
  const numeric = Number(value || 0);
  return Number.isFinite(numeric) ? numeric : 0;
};

const formatNumber = (value) => numberFormat.format(safeNumber(value));

const formatDateTime = (value) => {
  if (!value) return "N/A";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return "N/A";
  return parsed.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
};

const normalizeChart = (items = []) =>
  Array.isArray(items)
    ? items.filter((item) => safeNumber(item.value) > 0)
    : [];

const getColorForEntry = (name, index) =>
  STATUS_COLOR_MAP[name] || DEFAULT_COLORS[index % DEFAULT_COLORS.length];

const getGreeting = () => {
  const hour = new Date().getHours();
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
};

const EmptyState = ({ message = "No data available yet" }) => (
  <div className="flex min-h-36 items-center justify-center rounded-[20px] border border-dashed border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/50 px-4 text-center text-xs font-medium text-slate-400">
    {message}
  </div>
);

const OverviewCard = ({
  title,
  value,
  icon: Icon,
  toneClass,
  onClick,
  actionLabel = "Open module",
}) => (
  <button
    type="button"
    onClick={onClick}
    className="group relative flex min-w-0 flex-col justify-between rounded-[24px] border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 text-left shadow-sm dark:shadow-slate-950/40 transition-all duration-200 hover:-translate-y-0.5 hover:border-[#0090B8]/40 hover:shadow-md focus:outline-none focus:ring-2 focus:ring-[#0090B8]/30 cursor-pointer"
  >
    <div className="w-full">
      <div className="flex w-full items-start justify-between gap-3">
        <span className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          {title}
        </span>
        <span
          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ${toneClass}`}
        >
          <Icon size={18} />
        </span>
      </div>

      <div className="mt-3">
        <p className="text-3xl font-extrabold tracking-tight text-slate-900 dark:text-slate-100 font-heading tabular-nums">
          {value}
        </p>
      </div>
    </div>

    <div className="mt-4 flex w-full items-center justify-between border-t border-slate-100 dark:border-slate-800/80 pt-3 text-xs font-bold text-[#0090B8]">
      <span>{actionLabel}</span>
      <ArrowRight
        size={14}
        className="transition-transform group-hover:translate-x-1"
      />
    </div>
  </button>
);

const ChartCard = ({ children, title, subtitle, metrics = [], hasData }) => (
  <section className="rounded-[24px] border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-sm flex flex-col justify-between">
    <div>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="truncate text-base font-bold text-slate-900 dark:text-slate-100 font-heading">
            {title}
          </h2>
          {subtitle ? (
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              {subtitle}
            </p>
          ) : null}
        </div>
      </div>

      {metrics.length > 0 && (
        <div
          className={`mt-3 grid gap-2 ${
            metrics.length <= 1
              ? "grid-cols-1"
              : metrics.length === 2
                ? "grid-cols-2"
                : metrics.length === 3
                  ? "grid-cols-2 sm:grid-cols-3"
                  : "grid-cols-2 sm:grid-cols-4"
          }`}
        >
          {metrics.map((metric) => (
            <div
              key={metric.label}
              className="rounded-xl border border-slate-100 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-800/50 px-2.5 py-2"
            >
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                {metric.label}
              </p>
              <p
                className={`mt-0.5 text-sm font-extrabold tabular-nums ${
                  metric.valueClass || "text-slate-900 dark:text-slate-100"
                }`}
              >
                {formatNumber(metric.value)}
              </p>
            </div>
          ))}
        </div>
      )}
    </div>

    <div className="mt-4 min-w-0 w-full flex-1">
      {hasData ? children : <EmptyState />}
    </div>
  </section>
);

const PieStatusChart = ({ data }) => {
  const total = Array.isArray(data)
    ? data.reduce((sum, item) => sum + safeNumber(item.value), 0)
    : 0;

  if (!data || data.length === 0 || total === 0) {
    return <EmptyState message="No chart data available" />;
  }

  return (
    <div className="flex flex-col justify-between h-full min-h-[250px] pt-1">
      <div className="relative h-40 w-full flex items-center justify-center">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Tooltip
              content={({ active, payload }) => {
                if (active && payload && payload.length) {
                  const item = payload[0];
                  const pct =
                    total > 0 ? ((item.value / total) * 100).toFixed(0) : 0;
                  return (
                    <div className="rounded-xl border border-slate-700 bg-[#1E3A5F] p-2.5 shadow-xl text-white">
                      <div className="flex items-center gap-2">
                        <span
                          className="h-2.5 w-2.5 rounded-full"
                          style={{
                            backgroundColor: item.payload?.fill || item.color,
                          }}
                        />
                        <span className="text-xs font-bold">{item.name}</span>
                      </div>
                      <p className="mt-1 text-xs font-extrabold text-sky-300">
                        {item.value} ({pct}%)
                      </p>
                    </div>
                  );
                }
                return null;
              }}
            />
            <Pie
              data={data}
              dataKey="value"
              nameKey="name"
              cx="50%"
              cy="50%"
              outerRadius={66}
              innerRadius={42}
              paddingAngle={3}
              stroke="none"
              isAnimationActive={false}
            >
              {data.map((entry, index) => (
                <Cell
                  key={entry.name || index}
                  fill={getColorForEntry(entry.name, index)}
                />
              ))}
            </Pie>
          </PieChart>
        </ResponsiveContainer>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-xl font-extrabold text-slate-900 dark:text-white font-heading">
            {formatNumber(total)}
          </span>
          <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
            Total
          </span>
        </div>
      </div>

      <div className="mt-3 grid grid-cols-1 gap-1.5 pt-3 border-t border-slate-100 dark:border-slate-800">
        {data.map((entry, index) => {
          const color = getColorForEntry(entry.name, index);
          const pct = total > 0 ? ((entry.value / total) * 100).toFixed(0) : 0;
          return (
            <div
              key={entry.name || index}
              className="flex items-center justify-between rounded-lg bg-slate-50 dark:bg-slate-800/60 px-2.5 py-1.5 text-xs"
            >
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: color }}
                />
                <span
                  className="truncate text-xs font-bold text-slate-700 dark:text-slate-200"
                  title={entry.name}
                >
                  {entry.name}
                </span>
              </div>
              <span className="shrink-0 text-xs font-extrabold text-slate-900 dark:text-white tabular-nums">
                {formatNumber(entry.value)}{" "}
                <span className="text-[10px] text-slate-400 font-medium">
                  ({pct}%)
                </span>
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
};

const StatusBarChart = ({ data }) => (
  <div className="h-56 w-full pt-2">
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={data}>
        <CartesianGrid
          strokeDasharray="3 3"
          vertical={false}
          className="stroke-slate-200 dark:stroke-slate-800"
        />
        <XAxis
          dataKey="name"
          tick={{ fontSize: 11, fill: "#64748B" }}
          dy={6}
        />
        <YAxis
          allowDecimals={false}
          tick={{ fontSize: 11, fill: "#64748B" }}
          dx={-6}
        />
        <Tooltip
          contentStyle={{
            backgroundColor: "#1E3A5F",
            borderRadius: "12px",
            border: "none",
            color: "#FFF",
            fontSize: "11px",
          }}
        />
        <Bar
          dataKey="value"
          radius={[8, 8, 0, 0]}
          barSize={32}
          isAnimationActive={false}
        >
          {data.map((entry, index) => (
            <Cell
              key={entry.name || index}
              fill={getColorForEntry(entry.name, index)}
            />
          ))}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  </div>
);

const BarCountChart = ({ data }) => (
  <div className="h-56 w-full pt-2">
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={data}>
        <defs>
          <linearGradient id="caseBarGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#0090B8" />
            <stop offset="100%" stopColor="#1E3A5F" />
          </linearGradient>
        </defs>
        <CartesianGrid
          strokeDasharray="3 3"
          vertical={false}
          className="stroke-slate-200 dark:stroke-slate-800"
        />
        <XAxis
          dataKey="label"
          tick={{ fontSize: 11, fill: "#64748B" }}
          dy={6}
        />
        <YAxis
          allowDecimals={false}
          tick={{ fontSize: 11, fill: "#64748B" }}
          dx={-6}
        />
        <Tooltip
          contentStyle={{
            backgroundColor: "#1E3A5F",
            borderRadius: "12px",
            border: "none",
            color: "#FFF",
            fontSize: "11px",
          }}
        />
        <Bar
          dataKey="value"
          fill="url(#caseBarGrad)"
          radius={[8, 8, 0, 0]}
          barSize={26}
          isAnimationActive={false}
        />
      </BarChart>
    </ResponsiveContainer>
  </div>
);

const ACTIVITY_META = {
  vendor: {
    icon: Building2,
    badgeClass:
      "bg-sky-50 text-[#0090B8] border-sky-200/80 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-800",
  },
  purchase_order: {
    icon: ShoppingCart,
    badgeClass:
      "bg-indigo-50 text-indigo-600 border-indigo-200/80 dark:bg-indigo-950/40 dark:text-indigo-300 dark:border-indigo-800",
  },
  grn: {
    icon: PackageCheck,
    badgeClass:
      "bg-emerald-50 text-emerald-600 border-emerald-200/80 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800",
  },
  delivery_challan: {
    icon: PackageCheck,
    badgeClass:
      "bg-teal-50 text-teal-600 border-teal-200/80 dark:bg-teal-950/40 dark:text-teal-300 dark:border-teal-800",
  },
  invoice: {
    icon: FileText,
    badgeClass:
      "bg-amber-50 text-amber-600 border-amber-200/80 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800",
  },
  three_way_match: {
    icon: GitCompare,
    badgeClass:
      "bg-violet-50 text-violet-600 border-violet-200/80 dark:bg-violet-950/40 dark:text-violet-300 dark:border-violet-800",
  },
  payment: {
    icon: CreditCard,
    badgeClass:
      "bg-blue-50 text-blue-600 border-blue-200/80 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-800",
  },
};

const CaseManagerDashboard = () => {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [filters, setFilters] = useState({
    preset: "last30",
    groupBy: "day",
    startDate: "",
    endDate: "",
  });

  const displayName =
    `${user?.first_name ?? ""} ${user?.last_name ?? ""}`.trim() ||
    user?.name ||
    user?.email ||
    "User";

  const loadDashboard = useCallback(
    async ({ silent = false } = {}) => {
      if (!silent) setLoading(true);
      setRefreshing(silent);
      setError("");
      try {
        const result = await getMyDashboard(filters);
        setData(result);
      } catch (err) {
        setError(
          err?.response?.data?.message ||
            "Case Manager dashboard data could not be loaded. Please try again.",
        );
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [filters],
  );

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  useEffect(() => {
    const syncDashboard = () => loadDashboard({ refresh: true });
    const handleVisibility = () => {
      if (document.visibilityState === "visible") syncDashboard();
    };
    window.addEventListener(VENDOR_CHANGED_EVENT, syncDashboard);
    window.addEventListener("focus", syncDashboard);
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      window.removeEventListener(VENDOR_CHANGED_EVENT, syncDashboard);
      window.removeEventListener("focus", syncDashboard);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [loadDashboard]);

  const cards = data?.cards || {};
  const stats = data?.statistics || {};
  const charts = data?.charts || {};
  const recentActivity = Array.isArray(data?.recentActivity)
    ? data.recentActivity
    : [];

  const poStats = stats.purchaseOrders || {
    total: safeNumber(cards.totalPurchaseOrders),
    approved: safeNumber(cards.approvedPurchaseOrders),
    pending: safeNumber(cards.pendingPurchaseOrders),
    cancelled: safeNumber(cards.cancelledPurchaseOrders),
  };

  const invoiceStats = stats.invoices || {
    total: safeNumber(cards.totalInvoices),
    pending: safeNumber(cards.pendingInvoices),
    approved: safeNumber(cards.approvedInvoices),
    rejected: safeNumber(cards.rejectedInvoices),
  };

  const paymentStats = stats.payments || {
    total: safeNumber(cards.totalPayments),
    pending: safeNumber(cards.pendingPayments),
    completed: safeNumber(cards.completedPayments),
    failed: safeNumber(cards.failedPayments),
  };

  const poChartData = normalizeChart(
    charts.purchaseOrderStatus || [
      { name: "Approved", value: poStats.approved },
      { name: "Pending", value: poStats.pending },
      { name: "Cancelled / Rejected", value: poStats.cancelled },
    ],
  );

  const invoiceChartData = normalizeChart(
    charts.invoiceStatus || [
      { name: "Pending", value: invoiceStats.pending },
      { name: "Approved", value: invoiceStats.approved },
      { name: "Rejected", value: invoiceStats.rejected },
    ],
  );

  const paymentChartData = normalizeChart(
    charts.paymentStatus || [
      { name: "Pending", value: paymentStats.pending },
      { name: "Completed", value: paymentStats.completed },
      { name: "Failed / Cancelled", value: paymentStats.failed },
    ],
  );

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="h-16 animate-pulse rounded-[20px] border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900" />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
          {Array.from({ length: 5 }).map((_, index) => (
            <div
              key={index}
              className="h-36 animate-pulse rounded-[24px] border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
            />
          ))}
        </div>
        <div className="h-64 animate-pulse rounded-[24px] border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900" />
        <div className="grid gap-6 lg:grid-cols-3">
          {Array.from({ length: 3 }).map((_, index) => (
            <div
              key={index}
              className="h-80 animate-pulse rounded-[24px] border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
            />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header Toolbar */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900 dark:text-slate-100 font-heading">
            {getGreeting()},{" "}
            <span className="text-[#0090B8]">{displayName}</span>
          </h1>
          <p className="mt-1 text-xs sm:text-sm text-slate-500 dark:text-slate-400 font-medium">
            Overview of procurement operations, receipt documents, invoices, and payment activity.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <FilterSelect
            className="w-44"
            value={filters.preset}
            onChange={(nextValue) =>
              setFilters((current) => ({ ...current, preset: nextValue }))
            }
            options={DATE_PRESETS}
            ariaLabel="Dashboard date preset"
          />

          <button
            type="button"
            onClick={() => loadDashboard({ silent: true })}
            disabled={refreshing}
            className="flex h-10 items-center gap-2 rounded-full bg-[#0090B8] hover:bg-[#007799] text-white px-5 text-xs font-bold shadow-md shadow-sky-500/20 transition cursor-pointer disabled:opacity-60"
          >
            <RefreshCw size={14} className={refreshing ? "animate-spin" : ""} />
            Refresh
          </button>
        </div>
      </div>

      {error ? (
        <section className="flex flex-wrap items-center justify-between gap-3 rounded-[20px] border border-red-500/20 bg-red-50 dark:bg-red-950/30 p-4 text-xs font-bold text-red-700 dark:text-red-400">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => loadDashboard()}
            className="rounded-lg border border-red-300 dark:border-red-800 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-bold text-red-700 dark:text-red-300 hover:bg-red-100 dark:hover:bg-slate-800 transition cursor-pointer"
          >
            Retry
          </button>
        </section>
      ) : null}

      {/* Dashboard Overview Cards */}
      <section aria-label="Dashboard overview">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
          <OverviewCard
            title="Total Vendors"
            value={formatNumber(cards.totalVendors)}
            icon={Building2}
            toneClass="bg-sky-50 text-[#0090B8] border-sky-200/80 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-800"
            actionLabel="View Vendors"
            onClick={() => navigate("/vendors")}
          />

          <OverviewCard
            title="Total Purchase Orders"
            value={formatNumber(cards.totalPurchaseOrders)}
            icon={ShoppingCart}
            toneClass="bg-indigo-50 text-indigo-600 border-indigo-200/80 dark:bg-indigo-950/40 dark:text-indigo-300 dark:border-indigo-800"
            actionLabel="View Purchase Orders"
            onClick={() => navigate("/purchase-orders")}
          />

          <OverviewCard
            title="Pending Invoices"
            value={formatNumber(cards.pendingInvoices)}
            icon={FileText}
            toneClass="bg-amber-50 text-amber-600 border-amber-200/80 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800"
            actionLabel="View Invoices"
            onClick={() => navigate("/invoices")}
          />

          <OverviewCard
            title="Received Goods"
            value={formatNumber(cards.totalReceivedGoods)}
            icon={PackageCheck}
            toneClass="bg-emerald-50 text-emerald-600 border-emerald-200/80 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800"
            actionLabel="View Receipt Documents"
            onClick={() => navigate("/receipt-documents")}
          />

          <OverviewCard
            title="Pending Payments"
            value={formatNumber(cards.pendingPayments)}
            icon={Wallet}
            toneClass="bg-blue-50 text-blue-600 border-blue-200/80 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-800"
            actionLabel="View Payments"
            onClick={() => navigate("/payments")}
          />
        </div>
      </section>

      {/* Recent Activities Section */}
      <section className="rounded-[24px] border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-sky-50 dark:bg-sky-950/40 text-[#0090B8] border border-sky-200/80 dark:border-sky-800">
              <Activity size={18} />
            </span>
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-slate-100 font-heading">
                Recent Activities
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Latest procurement events across vendors, purchase orders, receipts, invoices, matching, and payments.
              </p>
            </div>
          </div>
          <span className="rounded-full border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/70 px-3 py-1 text-xs font-bold text-slate-600 dark:text-slate-300">
            {recentActivity.length} Latest
          </span>
        </div>

        {recentActivity.length > 0 ? (
          <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
            {recentActivity.map((activity) => {
              const meta =
                ACTIVITY_META[activity.entity_type] || ACTIVITY_META.vendor;
              const ActivityIcon = meta.icon;
              return (
                <button
                  key={activity.id}
                  type="button"
                  onClick={() => activity.path && navigate(activity.path)}
                  className="flex w-full flex-col sm:flex-row sm:items-center justify-between gap-3 py-3.5 px-2 rounded-xl text-left transition hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer"
                >
                  <div className="flex items-start sm:items-center gap-3 min-w-0">
                    <span
                      className={`mt-0.5 sm:mt-0 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ${meta.badgeClass}`}
                    >
                      <ActivityIcon size={16} />
                    </span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-bold text-slate-900 dark:text-slate-100">
                          {activity.description || "Procurement activity"}
                        </p>
                        {activity.module ? (
                          <span className="rounded-md bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                            {activity.module}
                          </span>
                        ) : null}
                      </div>
                      <p className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400">
                        {[activity.documentName, activity.vendorName]
                          .filter(Boolean)
                          .join(" • ") || "Procurement record"}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0 pl-12 sm:pl-0">
                    <span className="text-xs font-medium text-slate-400 dark:text-slate-500 whitespace-nowrap">
                      {formatDateTime(activity.created_at)}
                    </span>
                    <StatusBadge status={activity.status || "Pending"} />
                  </div>
                </button>
              );
            })}
          </div>
        ) : (
          <EmptyState message="No procurement activities recorded yet." />
        )}
      </section>

      {/* Procurement Statistics Section */}
      <section aria-label="Procurement statistics" className="space-y-4">
        <div>
          <h2 className="text-lg font-extrabold text-slate-900 dark:text-slate-100 font-heading">
            Procurement Statistics
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Status breakdown across purchase orders, invoices, and payments.
          </p>
        </div>

        <div className="grid gap-6 lg:grid-cols-3">
          <ChartCard
            title="Purchase Order Statistics"
            subtitle="Distribution of your purchase order statuses."
            hasData={poChartData.length > 0}
            metrics={[
              { label: "Total", value: poStats.total },
              {
                label: "Cancelled",
                value: poStats.cancelled,
                valueClass: "text-red-600 dark:text-red-400",
              },
            ]}
          >
            <PieStatusChart data={poChartData} />
          </ChartCard>

          <ChartCard
            title="Invoice Statistics"
            subtitle="Distribution of invoice processing statuses."
            hasData={invoiceChartData.length > 0}
            metrics={[
              { label: "Total", value: invoiceStats.total },
              {
                label: "Rejected",
                value: invoiceStats.rejected,
                valueClass: "text-red-600 dark:text-red-400",
              },
            ]}
          >
            <PieStatusChart data={invoiceChartData} />
          </ChartCard>

          <ChartCard
            title="Payment Statistics"
            subtitle="Payment disbursements by current status."
            hasData={paymentChartData.length > 0}
            metrics={[
              { label: "Total", value: paymentStats.total },
              {
                label: "Pending",
                value: paymentStats.pending,
                valueClass: "text-amber-600 dark:text-amber-400",
              },
              {
                label: "Completed",
                value: paymentStats.completed,
                valueClass: "text-emerald-600 dark:text-emerald-400",
              },
              {
                label: "Failed",
                value: paymentStats.failed,
                valueClass: "text-red-600 dark:text-red-400",
              },
            ]}
          >
            <StatusBarChart data={paymentChartData} />
          </ChartCard>
        </div>
      </section>

      {/* Monthly Trends & Vendor Status */}
      <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
        <ChartCard
          title="Monthly Vendor Registration"
          subtitle="Vendor onboarding over selected period."
          hasData={normalizeChart(charts.monthlyVendorRegistration).length > 0}
        >
          <BarCountChart
            data={normalizeChart(charts.monthlyVendorRegistration)}
          />
        </ChartCard>

        <ChartCard
          title="Monthly Invoice Count"
          subtitle="Invoices submitted over selected period."
          hasData={normalizeChart(charts.monthlyInvoiceCount).length > 0}
        >
          <BarCountChart data={normalizeChart(charts.monthlyInvoiceCount)} />
        </ChartCard>

        <ChartCard
          title="Monthly Payment Count"
          subtitle="Payments initiated over selected period."
          hasData={normalizeChart(charts.monthlyPaymentCount).length > 0}
        >
          <BarCountChart data={normalizeChart(charts.monthlyPaymentCount)} />
        </ChartCard>
      </div>
    </div>
  );
};

export default CaseManagerDashboard;
