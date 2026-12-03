import React, { useEffect, useState } from "react";
import {
  Boxes,
  Search,
  Filter,
  Warehouse,
  Package,
  AlertTriangle,
  Clock,
  Truck,
  Ban,
  CheckCircle2,
} from "lucide-react";
import WarehouseNavHeader from "./WarehouseNavHeader";
import { getStocks, getWarehouses } from "../../services/warehouseService";
import LoadingSpinner from "../../components/common/LoadingSpinner";

const STATUS_CONFIG = {
  IN_STOCK: {
    label: "In Stock",
    bg: "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-400 border-emerald-200 dark:border-emerald-800",
    icon: CheckCircle2,
  },
  LOW_STOCK: {
    label: "Low Stock",
    bg: "bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-400 border-amber-200 dark:border-amber-800",
    icon: AlertTriangle,
  },
  OUT_OF_STOCK: {
    label: "Out of Stock",
    bg: "bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-400 border-rose-200 dark:border-rose-800",
    icon: Ban,
  },
  RESERVED: {
    label: "Reserved",
    bg: "bg-purple-50 text-purple-700 dark:bg-purple-950/60 dark:text-purple-400 border-purple-200 dark:border-purple-800",
    icon: Clock,
  },
  DAMAGED: {
    label: "Damaged",
    bg: "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300 border-slate-300 dark:border-slate-700",
    icon: AlertTriangle,
  },
};

const StockDetails = () => {
  const [stocks, setStocks] = useState([]);
  const [warehouses, setWarehouses] = useState([]);
  const [loading, setLoading] = useState(true);

  // Filters
  const [search, setSearch] = useState("");
  const [warehouseFilter, setWarehouseFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);

  const loadWarehousesList = async () => {
    try {
      const res = await getWarehouses({ limit: 100 });
      setWarehouses(res.warehouses || []);
    } catch (err) {
      console.error("Failed to load warehouses list:", err);
    }
  };

  const loadStockData = async () => {
    try {
      setLoading(true);
      const res = await getStocks({
        search: search.trim() || undefined,
        warehouse_id: warehouseFilter || undefined,
        status: statusFilter || undefined,
        page,
        limit: 20,
      });
      setStocks(res.stocks || []);
      setTotalPages(res.totalPages || 1);
    } catch (err) {
      console.error("Failed to load stocks:", err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadWarehousesList();
  }, []);

  useEffect(() => {
    loadStockData();
  }, [search, warehouseFilter, statusFilter, page]);

  return (
    <div className="space-y-6">
      <WarehouseNavHeader
        title="Stock Inventory by Warehouse"
        subtitle="Live multi-location inventory levels, reserved stock, and goods in-transit."
      />

      {/* Filters Bar */}
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:flex-row sm:items-center sm:justify-between shadow-xs">
        <div className="relative flex-1">
          <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            placeholder="Search by SKU, item name, or warehouse..."
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 py-2 pl-10 pr-4 text-xs font-medium text-slate-900 dark:text-white placeholder-slate-400 focus:border-[#0090B8] focus:outline-none"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={warehouseFilter}
            onChange={(e) => {
              setWarehouseFilter(e.target.value);
              setPage(1);
            }}
            className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 px-3 py-2 text-xs font-bold text-slate-700 dark:text-slate-300 focus:border-[#0090B8] focus:outline-none"
          >
            <option value="">All Warehouses</option>
            {warehouses.map((wh) => (
              <option key={wh.id} value={wh.id}>
                {wh.name} ({wh.code})
              </option>
            ))}
          </select>

          <select
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
            className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 px-3 py-2 text-xs font-bold text-slate-700 dark:text-slate-300 focus:border-[#0090B8] focus:outline-none"
          >
            <option value="">All Statuses</option>
            <option value="IN_STOCK">In Stock</option>
            <option value="LOW_STOCK">Low Stock</option>
            <option value="OUT_OF_STOCK">Out of Stock</option>
            <option value="DAMAGED">Damaged</option>
          </select>
        </div>
      </div>

      {/* Stocks Table */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm overflow-hidden">
        {loading ? (
          <div className="flex h-64 items-center justify-center">
            <LoadingSpinner size="md" text="Loading warehouse inventory..." />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400 uppercase font-black tracking-wider">
                <tr>
                  <th className="px-6 py-3.5">Warehouse</th>
                  <th className="px-6 py-3.5">SKU / Item Code</th>
                  <th className="px-6 py-3.5">Item Name</th>
                  <th className="px-6 py-3.5">Category</th>
                  <th className="px-6 py-3.5">Available Qty</th>
                  <th className="px-6 py-3.5">Reserved Qty</th>
                  <th className="px-6 py-3.5">In Transit</th>
                  <th className="px-6 py-3.5">Total Physical</th>
                  <th className="px-6 py-3.5">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {stocks.length > 0 ? (
                  stocks.map((st) => {
                    const statusInfo = STATUS_CONFIG[st.status] || STATUS_CONFIG.IN_STOCK;
                    const StatusIcon = statusInfo.icon;
                    return (
                      <tr key={st.id} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/40">
                        <td className="px-6 py-4 font-bold text-slate-900 dark:text-white">
                          <div className="flex items-center gap-1.5">
                            <Warehouse size={13} className="text-[#0090B8] shrink-0" />
                            <span>{st.warehouse?.name}</span>
                          </div>
                          <span className="text-[10px] font-mono text-slate-400">
                            {st.warehouse?.code}
                          </span>
                        </td>
                        <td className="px-6 py-4 font-mono font-bold text-[#0090B8]">
                          {st.item?.item_code}
                        </td>
                        <td className="px-6 py-4 font-semibold text-slate-900 dark:text-white">
                          {st.item?.item_name}
                        </td>
                        <td className="px-6 py-4 text-slate-500">
                          {st.item?.category?.replace(/_/g, " ")}
                        </td>
                        <td className="px-6 py-4 font-mono font-black text-emerald-600 text-sm">
                          {Number(st.available_quantity)} {st.item?.uom}
                        </td>
                        <td className="px-6 py-4 font-mono font-bold text-purple-600">
                          {Number(st.reserved_quantity)} {st.item?.uom}
                        </td>
                        <td className="px-6 py-4 font-mono font-bold text-sky-600">
                          {Number(st.in_transit_quantity)} {st.item?.uom}
                        </td>
                        <td className="px-6 py-4 font-mono font-black text-slate-900 dark:text-white text-sm">
                          {Number(st.total_quantity)} {st.item?.uom}
                        </td>
                        <td className="px-6 py-4">
                          <span
                            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10px] font-extrabold uppercase ${statusInfo.bg}`}
                          >
                            <StatusIcon size={11} />
                            {statusInfo.label}
                          </span>
                        </td>
                      </tr>
                    );
                  })
                ) : (
                  <tr>
                    <td colSpan="9" className="px-6 py-12 text-center text-slate-400">
                      No stock inventory records match the current filters.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};

export default StockDetails;
