import React, { useEffect, useState } from "react";
import {
  ArrowUpRight,
  Plus,
  Search,
  CheckCircle2,
  Trash2,
  X,
  Package,
  Calendar,
  Building,
  User,
  AlertTriangle,
} from "lucide-react";
import WarehouseNavHeader from "./WarehouseNavHeader";
import {
  getStockOutwards,
  createStockOutward,
  getWarehouses,
  getStocks,
} from "../../services/warehouseService";
import LoadingSpinner from "../../components/common/LoadingSpinner";
import { useAuth } from "../../context/AuthContext";
import { hasPermission, PERMISSIONS } from "../../config/permissions";

const PURPOSES = [
  { value: "INTERNAL_USE", label: "Internal Use" },
  { value: "PROJECT", label: "Project Consumption" },
  { value: "SAMPLE", label: "Sample Testing" },
  { value: "SCRAP", label: "Scrap / Disposal" },
  { value: "DISPATCH", label: "Dispatch / Shipping" },
];

const StockOutward = () => {
  const { user } = useAuth();
  const canCreate = hasPermission(user, PERMISSIONS.MANAGE_STOCK_OUTWARD);

  const [outwards, setOutwards] = useState([]);
  const [loading, setLoading] = useState(true);
  const [warehouses, setWarehouses] = useState([]);
  const [warehouseStocks, setWarehouseStocks] = useState([]);

  // Search & Filters
  const [search, setSearch] = useState("");
  const [warehouseFilter, setWarehouseFilter] = useState("");
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);

  // Outward Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState("");

  const [formData, setFormData] = useState({
    warehouse_id: "",
    receiving_department: "",
    receiving_person: "",
    purpose: "INTERNAL_USE",
    remarks: "",
    items: [{ item_id: "", quantity: 1, remarks: "" }],
  });

  const [selectedOutward, setSelectedOutward] = useState(null);

  const loadWarehousesList = async () => {
    try {
      const whRes = await getWarehouses({ status: "ACTIVE", limit: 100 });
      setWarehouses(whRes.warehouses || []);
    } catch (err) {
      console.error("Failed to load warehouses:", err);
    }
  };

  const loadAvailableStocksForWarehouse = async (warehouseId) => {
    if (!warehouseId) {
      setWarehouseStocks([]);
      return;
    }
    try {
      const res = await getStocks({ warehouse_id: warehouseId, limit: 200 });
      setWarehouseStocks(res.stocks || []);
    } catch (err) {
      console.error("Failed to load stocks for warehouse:", err);
    }
  };

  const loadOutwards = async () => {
    try {
      setLoading(true);
      const res = await getStockOutwards({
        search: search.trim() || undefined,
        warehouse_id: warehouseFilter || undefined,
        page,
        limit: 15,
      });
      setOutwards(res.outwards || []);
      setTotalPages(res.totalPages || 1);
    } catch (err) {
      console.error("Failed to load outwards:", err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadWarehousesList();
  }, []);

  useEffect(() => {
    loadOutwards();
  }, [search, warehouseFilter, page]);

  const handleOpenModal = () => {
    setFormError("");
    const defaultWh = warehouses[0]?.id || "";
    setFormData({
      warehouse_id: defaultWh,
      receiving_department: "",
      receiving_person: "",
      purpose: "INTERNAL_USE",
      remarks: "",
      items: [{ item_id: "", quantity: 1, remarks: "" }],
    });
    if (defaultWh) {
      loadAvailableStocksForWarehouse(defaultWh);
    }
    setModalOpen(true);
  };

  const handleWarehouseChange = (whId) => {
    setFormData({
      ...formData,
      warehouse_id: whId,
      items: [{ item_id: "", quantity: 1, remarks: "" }],
    });
    loadAvailableStocksForWarehouse(whId);
  };

  const handleAddItemRow = () => {
    setFormData({
      ...formData,
      items: [...formData.items, { item_id: "", quantity: 1, remarks: "" }],
    });
  };

  const handleRemoveItemRow = (index) => {
    if (formData.items.length === 1) return;
    setFormData({
      ...formData,
      items: formData.items.filter((_, idx) => idx !== index),
    });
  };

  const handleItemChange = (index, field, value) => {
    const updated = [...formData.items];
    updated[index][field] = value;
    setFormData({ ...formData, items: updated });
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setFormError("");

    if (!formData.warehouse_id) {
      setFormError("Please select a source warehouse.");
      return;
    }

    for (const line of formData.items) {
      if (!line.item_id) {
        setFormError("Please select an item for all rows.");
        return;
      }
      const stockItem = warehouseStocks.find((s) => s.item?.id === line.item_id);
      const available = stockItem ? Number(stockItem.available_quantity) : 0;
      if (Number(line.quantity) > available) {
        setFormError(
          `Cannot issue ${line.quantity} units for ${stockItem?.item?.item_name}. Only ${available} available.`
        );
        return;
      }
    }

    try {
      setSubmitting(true);
      await createStockOutward({
        ...formData,
        items: formData.items.map((it) => ({
          ...it,
          quantity: Number(it.quantity),
        })),
      });
      setModalOpen(false);
      loadOutwards();
    } catch (err) {
      setFormError(err.response?.data?.message || err.message || "Failed to create outward issue.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <WarehouseNavHeader
        title="Stock Outward Issues"
        subtitle="Issue goods from warehouse stock for internal use, project consumption, or dispatch."
        action={
          canCreate && (
            <button
              onClick={handleOpenModal}
              className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-emerald-700 transition-all cursor-pointer"
            >
              <Plus size={16} /> New Outward Issue
            </button>
          )
        }
      />

      {/* Filters */}
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:flex-row sm:items-center sm:justify-between shadow-xs">
        <div className="relative flex-1">
          <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            placeholder="Search outward #, department, recipient..."
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 py-2 pl-10 pr-4 text-xs font-medium text-slate-900 dark:text-white placeholder-slate-400 focus:border-[#0090B8] focus:outline-none"
          />
        </div>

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
      </div>

      {/* Outwards Table */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm overflow-hidden">
        {loading ? (
          <div className="flex h-64 items-center justify-center">
            <LoadingSpinner size="md" text="Loading outward issues..." />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400 uppercase font-black tracking-wider">
                <tr>
                  <th className="px-6 py-3.5">Outward #</th>
                  <th className="px-6 py-3.5">Warehouse</th>
                  <th className="px-6 py-3.5">Receiving Department</th>
                  <th className="px-6 py-3.5">Recipient</th>
                  <th className="px-6 py-3.5">Purpose</th>
                  <th className="px-6 py-3.5">Items Count</th>
                  <th className="px-6 py-3.5">Issue Date</th>
                  <th className="px-6 py-3.5">Status</th>
                  <th className="px-6 py-3.5 text-right">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {outwards.length > 0 ? (
                  outwards.map((out) => (
                    <tr key={out.id} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/40">
                      <td className="px-6 py-4 font-mono font-bold text-[#0090B8]">
                        {out.outward_number}
                      </td>
                      <td className="px-6 py-4 font-bold text-slate-900 dark:text-white">
                        {out.warehouse?.name}
                      </td>
                      <td className="px-6 py-4 text-slate-700 dark:text-slate-300 font-semibold">
                        {out.receiving_department || "-"}
                      </td>
                      <td className="px-6 py-4 text-slate-600 dark:text-slate-300">
                        {out.receiving_person || "-"}
                      </td>
                      <td className="px-6 py-4">
                        <span className="inline-block rounded px-2 py-0.5 text-[10px] font-extrabold uppercase bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                          {out.purpose.replace(/_/g, " ")}
                        </span>
                      </td>
                      <td className="px-6 py-4 font-mono font-bold">
                        {out.items?.length || 0} line items
                      </td>
                      <td className="px-6 py-4 text-slate-500">
                        {new Date(out.issue_date).toLocaleDateString("en-IN", {
                          dateStyle: "medium",
                        })}
                      </td>
                      <td className="px-6 py-4">
                        <span className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-extrabold uppercase bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-400">
                          <CheckCircle2 size={11} />
                          {out.status}
                        </span>
                      </td>
                      <td className="px-6 py-4 text-right">
                        <button
                          onClick={() => setSelectedOutward(out)}
                          className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1 text-[11px] font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 cursor-pointer"
                        >
                          View Items
                        </button>
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan="9" className="px-6 py-12 text-center text-slate-400">
                      No stock outward issues found.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Modal for Creating New Stock Outward */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4 animate-in fade-in duration-150">
          <div className="w-full max-w-3xl rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xl overflow-hidden max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 px-6 py-4 shrink-0">
              <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
                Issue Stock Outward
              </h3>
              <button
                onClick={() => setModalOpen(false)}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="p-6 overflow-y-auto space-y-5 custom-scrollbar">
              {formError && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-bold text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-400">
                  {formError}
                </div>
              )}

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
                    Source Warehouse *
                  </label>
                  <select
                    required
                    value={formData.warehouse_id}
                    onChange={(e) => handleWarehouseChange(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 px-3 py-2 text-xs font-bold text-slate-900 dark:text-white focus:border-[#0090B8] focus:outline-none"
                  >
                    <option value="">Select Warehouse</option>
                    {warehouses.map((wh) => (
                      <option key={wh.id} value={wh.id}>
                        {wh.name} ({wh.code})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
                    Issue Purpose
                  </label>
                  <select
                    value={formData.purpose}
                    onChange={(e) => setFormData({ ...formData, purpose: e.target.value })}
                    className="mt-1 w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 px-3 py-2 text-xs font-bold text-slate-900 dark:text-white focus:border-[#0090B8] focus:outline-none"
                  >
                    {PURPOSES.map((p) => (
                      <option key={p.value} value={p.value}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
                    Receiving Department
                  </label>
                  <input
                    type="text"
                    value={formData.receiving_department}
                    onChange={(e) => setFormData({ ...formData, receiving_department: e.target.value })}
                    placeholder="e.g. Operations, Assembly Line 2"
                    className="mt-1 w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 px-3.5 py-2 text-xs text-slate-900 dark:text-white focus:border-[#0090B8] focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
                    Receiving Person / Authorized Employee
                  </label>
                  <input
                    type="text"
                    value={formData.receiving_person}
                    onChange={(e) => setFormData({ ...formData, receiving_person: e.target.value })}
                    placeholder="e.g. Rahul Sharma"
                    className="mt-1 w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 px-3.5 py-2 text-xs text-slate-900 dark:text-white focus:border-[#0090B8] focus:outline-none"
                  />
                </div>
              </div>

              {/* Items Lines */}
              <div className="space-y-3 pt-2">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-black uppercase tracking-wider text-slate-700 dark:text-slate-200">
                    Items to Issue
                  </h4>
                  <button
                    type="button"
                    onClick={handleAddItemRow}
                    className="flex items-center gap-1 text-xs font-bold text-[#0090B8] hover:underline cursor-pointer"
                  >
                    <Plus size={14} /> Add Another Item
                  </button>
                </div>

                <div className="space-y-2">
                  {formData.items.map((row, idx) => {
                    const currentStock = warehouseStocks.find((s) => s.item?.id === row.item_id);
                    const avail = currentStock ? Number(currentStock.available_quantity) : 0;
                    return (
                      <div
                        key={idx}
                        className="grid grid-cols-12 gap-2 items-center rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/40 p-3"
                      >
                        <div className="col-span-7">
                          <label className="block text-[10px] font-bold text-slate-500">
                            Item (Available Stock)
                          </label>
                          <select
                            value={row.item_id}
                            onChange={(e) => handleItemChange(idx, "item_id", e.target.value)}
                            className="mt-1 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs font-semibold text-slate-900 dark:text-white focus:border-[#0090B8] focus:outline-none"
                          >
                            <option value="">Select Item from Warehouse</option>
                            {warehouseStocks.map((st) => (
                              <option key={st.item.id} value={st.item.id}>
                                {st.item.item_code} - {st.item.item_name} (Avail: {Number(st.available_quantity)} {st.item.uom})
                              </option>
                            ))}
                          </select>
                        </div>

                        <div className="col-span-4">
                          <label className="block text-[10px] font-bold text-slate-500">
                            Quantity to Issue (Max: {avail})
                          </label>
                          <input
                            type="number"
                            min="1"
                            max={avail || undefined}
                            required
                            value={row.quantity}
                            onChange={(e) => handleItemChange(idx, "quantity", e.target.value)}
                            className="mt-1 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1.5 text-xs font-mono font-bold text-slate-900 dark:text-white focus:border-[#0090B8] focus:outline-none"
                          />
                        </div>

                        <div className="col-span-1 flex justify-center pt-4">
                          {formData.items.length > 1 && (
                            <button
                              type="button"
                              onClick={() => handleRemoveItemRow(idx)}
                              className="text-slate-400 hover:text-rose-500 cursor-pointer"
                            >
                              <Trash2 size={16} />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="rounded-xl bg-emerald-600 px-5 py-2 text-xs font-extrabold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                >
                  {submitting ? "Issuing..." : "Confirm & Deduct Stock"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Outward Details Modal */}
      {selectedOutward && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4 animate-in fade-in duration-150">
          <div className="w-full max-w-2xl rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xl overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 px-6 py-4">
              <div>
                <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
                  Outward Issue: {selectedOutward.outward_number}
                </h3>
                <p className="text-xs text-slate-400">Warehouse: {selectedOutward.warehouse?.name}</p>
              </div>
              <button
                onClick={() => setSelectedOutward(null)}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <div className="p-6 space-y-4">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 uppercase font-black">
                  <tr>
                    <th className="px-4 py-2">Item Code</th>
                    <th className="px-4 py-2">Item Name</th>
                    <th className="px-4 py-2">Quantity Issued</th>
                    <th className="px-4 py-2">Remarks</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {selectedOutward.items?.map((it) => (
                    <tr key={it.id}>
                      <td className="px-4 py-3 font-mono font-bold text-[#0090B8]">
                        {it.item?.item_code}
                      </td>
                      <td className="px-4 py-3 font-semibold text-slate-900 dark:text-white">
                        {it.item?.item_name}
                      </td>
                      <td className="px-4 py-3 font-mono font-black text-rose-600">
                        -{Number(it.quantity)} {it.item?.uom}
                      </td>
                      <td className="px-4 py-3 text-slate-500">
                        {it.remarks || "-"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex justify-end p-4 border-t border-slate-200 dark:border-slate-800">
              <button
                onClick={() => setSelectedOutward(null)}
                className="rounded-xl bg-slate-100 dark:bg-slate-800 px-4 py-2 text-xs font-bold text-slate-700 dark:text-slate-300 hover:bg-slate-200"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default StockOutward;
