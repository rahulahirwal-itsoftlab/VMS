import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  Warehouse,
  Package,
  TrendingDown,
  AlertTriangle,
  ArrowLeftRight,
  Sliders,
  DollarSign,
  Plus,
  ArrowDownLeft,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  Truck,
} from "lucide-react";
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  PieChart,
  Pie,
  Cell,
  Legend,
} from "recharts";
import WarehouseNavHeader from "./WarehouseNavHeader";
import { getWarehouseDashboardSummary } from "../../services/warehouseService";
import LoadingSpinner from "../../components/common/LoadingSpinner";
import StatusBadge from "../../components/common/StatusBadge";
import { useAuth } from "../../context/AuthContext";
import { hasPermission, PERMISSIONS } from "../../config/permissions";

const COLORS = ["#0090B8", "#0284c7", "#0ea5e9", "#38bdf8", "#7dd3fc", "#059669", "#d97706", "#dc2626"];

const WarehouseDashboard = () => {
  const { user } = useAuth();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);

  const loadData = async () => {
    try {
      setLoading(true);
      const res = await getWarehouseDashboardSummary();
      setData(res);
    } catch (err) {
      console.error("Failed to load warehouse dashboard:", err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  if (loading) {
    return (
      <div className="flex h-96 items-center justify-center">
        <LoadingSpinner size="lg" text="Loading warehouse metrics..." />
      </div>
    );
  }

  const kpi = data?.kpi || {};
  const warehouseBreakdown = data?.warehouseBreakdown || [];
  const categoryDistribution = data?.categoryDistribution || [];
  const recentMovements = data?.recentMovements || [];

  return (
    <div className="space-y-6">
      <WarehouseNavHeader
        title="Warehouse & Inventory Dashboard"
        subtitle="Real-time multi-location stock levels, movements, and transfers tracking."
        action={
          <div className="flex flex-wrap gap-2">
            {hasPermission(user, PERMISSIONS.MANAGE_STOCK_INWARD) && (
              <Link
                to="/warehouse/inward"
                className="flex items-center gap-1.5 rounded-lg bg-[#0090B8] px-3.5 py-2 text-xs font-bold text-white shadow-sm hover:bg-[#007799] transition-all"
              >
                <ArrowDownLeft size={14} /> Stock Inward
              </Link>
            )}
            {hasPermission(user, PERMISSIONS.MANAGE_STOCK_OUTWARD) && (
              <Link
                to="/warehouse/outward"
                className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white shadow-sm hover:bg-emerald-700 transition-all"
              >
                <ArrowUpRight size={14} /> Issue Outward
              </Link>
            )}
            {hasPermission(user, PERMISSIONS.CREATE_STOCK_TRANSFER) && (
              <Link
                to="/warehouse/transfers"
                className="flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 py-2 text-xs font-bold text-slate-700 dark:text-slate-200 shadow-sm hover:bg-slate-50 dark:hover:bg-slate-700 transition-all"
              >
                <ArrowLeftRight size={14} /> Transfer Stock
              </Link>
            )}
          </div>
        }
      />

      {/* KPI Cards Grid */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {/* Total Warehouses */}
        <div className="rounded-2xl border border-sky-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Warehouses
            </span>
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-sky-100 text-[#0090B8] dark:bg-sky-950/60 dark:text-sky-400">
              <Warehouse size={18} />
            </div>
          </div>
          <div className="mt-3 flex items-baseline gap-2">
            <span className="text-2xl font-black text-slate-900 dark:text-white">
              {kpi.totalWarehouses || 0}
            </span>
            <span className="text-xs font-bold text-emerald-600">
              ({kpi.activeWarehouses || 0} Active)
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-400">Multi-location storage facilities</p>
        </div>

        {/* Total Items & Valuation */}
        <div className="rounded-2xl border border-sky-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Total Stock Valuation
            </span>
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-100 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-400">
              <DollarSign size={18} />
            </div>
          </div>
          <div className="mt-3 flex items-baseline gap-2">
            <span className="text-2xl font-black text-slate-900 dark:text-white">
              ₹{(kpi.totalValuation || 0).toLocaleString("en-IN", { maximumFractionDigits: 0 })}
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-400">
            {kpi.totalItems || 0} catalog items ({kpi.totalStockUnits || 0} units)
          </p>
        </div>

        {/* Low Stock & Out of Stock Alerts */}
        <div className="rounded-2xl border border-sky-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Stock Alerts
            </span>
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-100 text-amber-600 dark:bg-amber-950/60 dark:text-amber-400">
              <AlertTriangle size={18} />
            </div>
          </div>
          <div className="mt-3 flex items-baseline gap-3">
            <span className="text-2xl font-black text-amber-600">
              {kpi.lowStockCount || 0}
            </span>
            <span className="text-xs font-bold text-slate-500">Low</span>
            <span className="text-2xl font-black text-rose-600 ml-2">
              {kpi.outOfStockCount || 0}
            </span>
            <span className="text-xs font-bold text-slate-500">Out</span>
          </div>
          <p className="mt-1 text-xs text-slate-400">Items requiring reorder or restock</p>
        </div>

        {/* Transfers & In Transit */}
        <div className="rounded-2xl border border-sky-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Active Transfers
            </span>
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-purple-100 text-purple-600 dark:bg-purple-950/60 dark:text-purple-400">
              <Truck size={18} />
            </div>
          </div>
          <div className="mt-3 flex items-baseline gap-3">
            <span className="text-2xl font-black text-purple-600">
              {kpi.pendingTransfers || 0}
            </span>
            <span className="text-xs font-bold text-slate-500">Pending</span>
            <span className="text-2xl font-black text-sky-600 ml-2">
              {kpi.inTransitTransfers || 0}
            </span>
            <span className="text-xs font-bold text-slate-500">In Transit</span>
          </div>
          <p className="mt-1 text-xs text-slate-400">Inter-warehouse stock requests</p>
        </div>
      </div>

      {/* Visual Analytics Charts */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Stock Breakdown by Warehouse */}
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-sm">
          <h2 className="text-sm font-black uppercase tracking-wider text-slate-700 dark:text-slate-200">
            Stock Volume by Warehouse
          </h2>
          <p className="mt-1 text-xs text-slate-400">Total units stored vs available units</p>
          <div className="mt-4 h-64 w-full">
            {warehouseBreakdown.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={warehouseBreakdown}>
                  <XAxis dataKey="code" stroke="#888888" fontSize={12} />
                  <YAxis stroke="#888888" fontSize={12} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: "#0f172a",
                      borderColor: "#334155",
                      color: "#fff",
                      borderRadius: "8px",
                      fontSize: "12px",
                    }}
                  />
                  <Bar dataKey="totalUnits" name="Total Units" fill="#0090B8" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="totalAvail" name="Available Units" fill="#10b981" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <div className="flex h-full items-center justify-center text-xs text-slate-400">
                No warehouse data recorded yet
              </div>
            )}
          </div>
        </div>

        {/* Category Distribution */}
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-sm">
          <h2 className="text-sm font-black uppercase tracking-wider text-slate-700 dark:text-slate-200">
            Stock by Category Distribution
          </h2>
          <p className="mt-1 text-xs text-slate-400">Item quantities categorized by family</p>
          <div className="mt-4 h-64 w-full">
            {categoryDistribution.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={categoryDistribution}
                    dataKey="count"
                    nameKey="category"
                    cx="50%"
                    cy="50%"
                    outerRadius={80}
                    label
                  >
                    {categoryDistribution.map((entry, index) => (
                      <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip
                    contentStyle={{
                      backgroundColor: "#0f172a",
                      borderColor: "#334155",
                      color: "#fff",
                      borderRadius: "8px",
                      fontSize: "12px",
                    }}
                  />
                  <Legend />
                </PieChart>
              </ResponsiveContainer>
            ) : (
              <div className="flex h-full items-center justify-center text-xs text-slate-400">
                No category data available
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Recent Movements Live Audit Log */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 px-6 py-4">
          <div>
            <h2 className="text-sm font-black uppercase tracking-wider text-slate-900 dark:text-white">
              Recent Stock Movements
            </h2>
            <p className="text-xs text-slate-400">Immutable chronological audit trail of stock modifications</p>
          </div>
          <Link
            to="/warehouse/movements"
            className="text-xs font-bold text-[#0090B8] hover:underline"
          >
            View Full History →
          </Link>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400 uppercase font-black tracking-wider">
              <tr>
                <th className="px-6 py-3">Movement #</th>
                <th className="px-6 py-3">Type</th>
                <th className="px-6 py-3">Item / SKU</th>
                <th className="px-6 py-3">Warehouse</th>
                <th className="px-6 py-3">In / Out</th>
                <th className="px-6 py-3">Closing Stock</th>
                <th className="px-6 py-3">Reference</th>
                <th className="px-6 py-3">Date</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {recentMovements.length > 0 ? (
                recentMovements.map((mov) => (
                  <tr key={mov.id} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/40">
                    <td className="px-6 py-3 font-mono font-bold text-slate-700 dark:text-slate-300">
                      {mov.movement_number}
                    </td>
                    <td className="px-6 py-3">
                      <span className="inline-block rounded px-2 py-0.5 text-[10px] font-extrabold uppercase bg-sky-100 text-[#0090B8] dark:bg-sky-950 dark:text-sky-300">
                        {mov.movement_type.replace(/_/g, " ")}
                      </span>
                    </td>
                    <td className="px-6 py-3 font-semibold text-slate-900 dark:text-white">
                      {mov.item?.item_name} ({mov.item?.item_code})
                    </td>
                    <td className="px-6 py-3 text-slate-600 dark:text-slate-300">
                      {mov.warehouse?.name}
                    </td>
                    <td className="px-6 py-3 font-bold">
                      {Number(mov.quantity_in) > 0 ? (
                        <span className="text-emerald-600">+{Number(mov.quantity_in)}</span>
                      ) : Number(mov.quantity_out) > 0 ? (
                        <span className="text-rose-600">-{Number(mov.quantity_out)}</span>
                      ) : (
                        <span>0</span>
                      )}
                    </td>
                    <td className="px-6 py-3 font-mono font-bold text-slate-900 dark:text-white">
                      {Number(mov.closing_stock)} {mov.item?.uom || ""}
                    </td>
                    <td className="px-6 py-3 font-mono text-slate-500">
                      {mov.reference_number || "-"}
                    </td>
                    <td className="px-6 py-3 text-slate-500">
                      {new Date(mov.transaction_date).toLocaleString("en-IN", {
                        dateStyle: "medium",
                        timeStyle: "short",
                      })}
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan="8" className="px-6 py-8 text-center text-slate-400">
                    No recent inventory movements recorded.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

export default WarehouseDashboard;
