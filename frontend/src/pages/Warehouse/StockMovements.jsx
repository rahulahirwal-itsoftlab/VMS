import React, { useEffect, useState } from "react";
import {
  History,
  Search,
  Filter,
  Calendar,
  Warehouse,
  Package,
  ArrowDownLeft,
  ArrowUpRight,
  ArrowLeftRight,
  Sliders,
  Clock,
  Unlock,
} from "lucide-react";
import WarehouseNavHeader from "./WarehouseNavHeader";
import {
  getStockMovements,
  getWarehouses,
  getItems,
} from "../../services/warehouseService";
import LoadingSpinner from "../../components/common/LoadingSpinner";

const MOVEMENT_TYPES = [
  { value: "STOCK_INWARD", label: "Stock Inward", color: "bg-emerald-100 text-emerald-800" },
  { value: "STOCK_OUTWARD", label: "Stock Outward", color: "bg-rose-100 text-rose-800" },
  { value: "STOCK_TRANSFER_OUT", label: "Transfer Out", color: "bg-purple-100 text-purple-800" },
  { value: "STOCK_TRANSFER_IN", label: "Transfer In", color: "bg-sky-100 text-sky-800" },
  { value: "STOCK_ADJUSTMENT", label: "Stock Adjustment", color: "bg-amber-100 text-amber-800" },
  { value: "STOCK_RESERVATION", label: "Stock Reservation", color: "bg-indigo-100 text-indigo-800" },
  { value: "STOCK_RELEASE", label: "Stock Release", color: "bg-slate-100 text-slate-800" },
];

const StockMovements = () => {
  const [movements, setMovements] = useState([]);
  const [loading, setLoading] = useState(true);
  const [warehouses, setWarehouses] = useState([]);
  const [itemsList, setItemsList] = useState([]);

  // Search & Filter
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [warehouseFilter, setWarehouseFilter] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);

  const loadDependencies = async () => {
    try {
      const [whRes, itRes] = await Promise.all([
        getWarehouses({ limit: 100 }),
        getItems({ limit: 200 }),
      ]);
      setWarehouses(whRes.warehouses || []);
      setItemsList(itRes.items || []);
    } catch (err) {
      console.error("Failed to load dependency data:", err);
    }
  };

  const loadMovements = async () => {
    try {
      setLoading(true);
      const res = await getStockMovements({
        search: search.trim() || undefined,
        movement_type: typeFilter || undefined,
        warehouse_id: warehouseFilter || undefined,
        startDate: startDate || undefined,
        endDate: endDate || undefined,
        page,
        limit: 20,
      });
      setMovements(res.movements || []);
      setTotalPages(res.totalPages || 1);
    } catch (err) {
      console.error("Failed to load stock movements:", err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDependencies();
  }, []);

  useEffect(() => {
    loadMovements();
  }, [search, typeFilter, warehouseFilter, startDate, endDate, page]);

  return (
    <div className="space-y-6">
      <WarehouseNavHeader
        title="Stock Movement Audit Trail"
        subtitle="Complete, tamper-evident log of every inventory adjustment, transfer, receipt, and issue."
      />

      {/* Filters Bar */}
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-xs">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <div className="relative lg:col-span-2">
            <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              placeholder="Search movement #, SKU, reference..."
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 py-2 pl-10 pr-4 text-xs font-medium text-slate-900 dark:text-white placeholder-slate-400 focus:border-[#0090B8] focus:outline-none"
            />
          </div>

          <div>
            <select
              value={typeFilter}
              onChange={(e) => {
                setTypeFilter(e.target.value);
                setPage(1);
              }}
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 px-3 py-2 text-xs font-bold text-slate-700 dark:text-slate-300 focus:border-[#0090B8] focus:outline-none"
            >
              <option value="">All Movement Types</option>
              {MOVEMENT_TYPES.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <select
              value={warehouseFilter}
              onChange={(e) => {
                setWarehouseFilter(e.target.value);
                setPage(1);
              }}
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 px-3 py-2 text-xs font-bold text-slate-700 dark:text-slate-300 focus:border-[#0090B8] focus:outline-none"
            >
              <option value="">All Warehouses</option>
              {warehouses.map((wh) => (
                <option key={wh.id} value={wh.id}>
                  {wh.name} ({wh.code})
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-2">
            <input
              type="date"
              value={startDate}
              onChange={(e) => {
                setStartDate(e.target.value);
                setPage(1);
              }}
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 px-2 py-1.5 text-xs text-slate-700 dark:text-slate-300"
              title="Start Date"
            />
            <span className="text-slate-400 text-xs">to</span>
            <input
              type="date"
              value={endDate}
              onChange={(e) => {
                setEndDate(e.target.value);
                setPage(1);
              }}
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 px-2 py-1.5 text-xs text-slate-700 dark:text-slate-300"
              title="End Date"
            />
          </div>
        </div>
      </div>

      {/* Movements Table */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm overflow-hidden">
        {loading ? (
          <div className="flex h-64 items-center justify-center">
            <LoadingSpinner size="md" text="Loading stock movement history..." />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400 uppercase font-black tracking-wider">
                <tr>
                  <th className="px-6 py-3.5">Movement #</th>
                  <th className="px-6 py-3.5">Type</th>
                  <th className="px-6 py-3.5">Warehouse</th>
                  <th className="px-6 py-3.5">SKU / Item</th>
                  <th className="px-6 py-3.5">Opening</th>
                  <th className="px-6 py-3.5">Qty Change</th>
                  <th className="px-6 py-3.5">Closing</th>
                  <th className="px-6 py-3.5">Reference</th>
                  <th className="px-6 py-3.5">Performed By</th>
                  <th className="px-6 py-3.5">Date & Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {movements.length > 0 ? (
                  movements.map((mov) => {
                    const typeConfig = MOVEMENT_TYPES.find((t) => t.value === mov.movement_type);
                    const qtyIn = Number(mov.quantity_in);
                    const qtyOut = Number(mov.quantity_out);

                    return (
                      <tr key={mov.id} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/40">
                        <td className="px-6 py-4 font-mono font-bold text-[#0090B8]">
                          {mov.movement_number}
                        </td>
                        <td className="px-6 py-4">
                          <span
                            className={`inline-block rounded px-2.5 py-0.5 text-[10px] font-extrabold uppercase ${
                              typeConfig?.color || "bg-slate-100 text-slate-800"
                            }`}
                          >
                            {mov.movement_type.replace(/_/g, " ")}
                          </span>
                        </td>
                        <td className="px-6 py-4 font-semibold text-slate-900 dark:text-white">
                          {mov.warehouse?.name}
                        </td>
                        <td className="px-6 py-4">
                          <div className="font-semibold text-slate-900 dark:text-white">
                            {mov.item?.item_name}
                          </div>
                          <div className="font-mono text-[10px] text-slate-400">
                            {mov.item?.item_code}
                          </div>
                        </td>
                        <td className="px-6 py-4 font-mono font-bold text-slate-500">
                          {Number(mov.opening_stock)} {mov.item?.uom}
                        </td>
                        <td className="px-6 py-4 font-mono font-black text-sm">
                          {qtyIn > 0 ? (
                            <span className="text-emerald-600">+{qtyIn}</span>
                          ) : qtyOut > 0 ? (
                            <span className="text-rose-600">-{qtyOut}</span>
                          ) : (
                            <span className="text-slate-400">0</span>
                          )}
                        </td>
                        <td className="px-6 py-4 font-mono font-black text-slate-900 dark:text-white text-sm">
                          {Number(mov.closing_stock)} {mov.item?.uom}
                        </td>
                        <td className="px-6 py-4 font-mono text-slate-600 dark:text-slate-300">
                          {mov.reference_number || "-"}
                        </td>
                        <td className="px-6 py-4 text-slate-600 dark:text-slate-300">
                          {mov.performed_by ? `${mov.performed_by.first_name} ${mov.performed_by.last_name || ""}` : "System"}
                        </td>
                        <td className="px-6 py-4 text-slate-500">
                          {new Date(mov.transaction_date).toLocaleString("en-IN", {
                            dateStyle: "medium",
                            timeStyle: "short",
                          })}
                        </td>
                      </tr>
                    );
                  })
                ) : (
                  <tr>
                    <td colSpan="10" className="px-6 py-12 text-center text-slate-400">
                      No stock movement audit entries found.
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

export default StockMovements;
