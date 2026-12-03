import React, { useEffect, useState } from "react";
import {
  ArrowDownLeft,
  Plus,
  Search,
  CheckCircle2,
  Trash2,
  X,
  Package,
  Calendar,
  Building,
  FileText,
  AlertCircle,
} from "lucide-react";
import WarehouseNavHeader from "./WarehouseNavHeader";
import {
  getStockInwards,
  createStockInward,
  getWarehouses,
  getItems,
} from "../../services/warehouseService";
import LoadingSpinner from "../../components/common/LoadingSpinner";
import { useAuth } from "../../context/AuthContext";
import { hasPermission, PERMISSIONS } from "../../config/permissions";

const StockInward = () => {
  const { user } = useAuth();
  const canCreate = hasPermission(user, PERMISSIONS.MANAGE_STOCK_INWARD);

  const [inwards, setInwards] = useState([]);
  const [loading, setLoading] = useState(true);
  const [warehouses, setWarehouses] = useState([]);
  const [itemsList, setItemsList] = useState([]);

  // Search & Filters
  const [search, setSearch] = useState("");
  const [warehouseFilter, setWarehouseFilter] = useState("");
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);

  // Inward Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState("");

  const [formData, setFormData] = useState({
    warehouse_id: "",
    received_condition: "GOOD",
    remarks: "",
    items: [{ item_id: "", quantity: 1, unit_price: 0, batch_number: "", remarks: "" }],
  });

  // Details Modal
  const [selectedInward, setSelectedInward] = useState(null);

  const loadDependencies = async () => {
    try {
      const [whRes, itRes] = await Promise.all([
        getWarehouses({ status: "ACTIVE", limit: 100 }),
        getItems({ status: "ACTIVE", limit: 200 }),
      ]);
      setWarehouses(whRes.warehouses || []);
      setItemsList(itRes.items || []);
    } catch (err) {
      console.error("Failed to load dependency data:", err);
    }
  };

  const loadInwards = async () => {
    try {
      setLoading(true);
      const res = await getStockInwards({
        search: search.trim() || undefined,
        warehouse_id: warehouseFilter || undefined,
        page,
        limit: 15,
      });
      setInwards(res.inwards || []);
      setTotalPages(res.totalPages || 1);
    } catch (err) {
      console.error("Failed to load stock inwards:", err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDependencies();
  }, []);

  useEffect(() => {
    loadInwards();
  }, [search, warehouseFilter, page]);

  const handleOpenModal = () => {
    setFormError("");
    setFormData({
      warehouse_id: warehouses[0]?.id || "",
      received_condition: "GOOD",
      remarks: "",
      items: [{ item_id: itemsList[0]?.id || "", quantity: 1, unit_price: 0, batch_number: "", remarks: "" }],
    });
    setModalOpen(true);
  };

  const handleAddItemRow = () => {
    setFormData({
      ...formData,
      items: [
        ...formData.items,
        { item_id: itemsList[0]?.id || "", quantity: 1, unit_price: 0, batch_number: "", remarks: "" },
      ],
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
      setFormError("Please select a receiving warehouse.");
      return;
    }

    for (const line of formData.items) {
      if (!line.item_id) {
        setFormError("Please select a product for all item rows.");
        return;
      }
      if (Number(line.quantity) <= 0) {
        setFormError("Quantity must be greater than 0 for all items.");
        return;
      }
    }

    try {
      setSubmitting(true);
      await createStockInward({
        ...formData,
        items: formData.items.map((it) => ({
          ...it,
          quantity: Number(it.quantity),
          unit_price: Number(it.unit_price) || 0,
        })),
      });
      setModalOpen(false);
      loadInwards();
    } catch (err) {
      setFormError(err.response?.data?.message || err.message || "Failed to create inward receipt.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <WarehouseNavHeader
        title="Stock Inward Receipts"
        subtitle="Record vendor deliveries, purchase receipts, and stock additions into inventory."
        action={
          canCreate && (
            <button
              onClick={handleOpenModal}
              className="flex items-center gap-1.5 rounded-lg bg-[#0090B8] px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-[#007799] transition-all cursor-pointer"
            >
              <Plus size={16} /> New Inward Receipt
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
            placeholder="Search inward #, vendor, PO number..."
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

      {/* Inwards Table */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm overflow-hidden">
        {loading ? (
          <div className="flex h-64 items-center justify-center">
            <LoadingSpinner size="md" text="Loading inward receipts..." />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400 uppercase font-black tracking-wider">
                <tr>
                  <th className="px-6 py-3.5">Inward #</th>
                  <th className="px-6 py-3.5">Warehouse</th>
                  <th className="px-6 py-3.5">Vendor / Source</th>
                  <th className="px-6 py-3.5">Items Received</th>
                  <th className="px-6 py-3.5">Condition</th>
                  <th className="px-6 py-3.5">Received Date</th>
                  <th className="px-6 py-3.5">Status</th>
                  <th className="px-6 py-3.5 text-right">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {inwards.length > 0 ? (
                  inwards.map((inw) => (
                    <tr key={inw.id} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/40">
                      <td className="px-6 py-4 font-mono font-bold text-[#0090B8]">
                        {inw.inward_number}
                      </td>
                      <td className="px-6 py-4 font-bold text-slate-900 dark:text-white">
                        {inw.warehouse?.name}
                      </td>
                      <td className="px-6 py-4 text-slate-600 dark:text-slate-300">
                        {inw.vendor?.name || inw.purchase_order?.po_number || "Direct Intake"}
                      </td>
                      <td className="px-6 py-4 font-mono font-bold">
                        {inw.items?.length || 0} line items
                      </td>
                      <td className="px-6 py-4">
                        <span className="inline-block rounded px-2 py-0.5 text-[10px] font-extrabold uppercase bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                          {inw.received_condition}
                        </span>
                      </td>
                      <td className="px-6 py-4 text-slate-500">
                        {new Date(inw.received_date).toLocaleDateString("en-IN", {
                          dateStyle: "medium",
                        })}
                      </td>
                      <td className="px-6 py-4">
                        <span className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-extrabold uppercase bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-400">
                          <CheckCircle2 size={11} />
                          {inw.status}
                        </span>
                      </td>
                      <td className="px-6 py-4 text-right">
                        <button
                          onClick={() => setSelectedInward(inw)}
                          className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1 text-[11px] font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 cursor-pointer"
                        >
                          View Items
                        </button>
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan="8" className="px-6 py-12 text-center text-slate-400">
                      No stock inward receipts found.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Modal for Creating New Stock Inward */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4 animate-in fade-in duration-150">
          <div className="w-full max-w-3xl rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xl overflow-hidden max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 px-6 py-4 shrink-0">
              <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
                Record Stock Inward Receipt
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
                    Destination Warehouse *
                  </label>
                  <select
                    required
                    value={formData.warehouse_id}
                    onChange={(e) => setFormData({ ...formData, warehouse_id: e.target.value })}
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
                    Received Condition
                  </label>
                  <select
                    value={formData.received_condition}
                    onChange={(e) => setFormData({ ...formData, received_condition: e.target.value })}
                    className="mt-1 w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 px-3 py-2 text-xs font-bold text-slate-900 dark:text-white focus:border-[#0090B8] focus:outline-none"
                  >
                    <option value="GOOD">GOOD (Verified & Intact)</option>
                    <option value="DAMAGED">DAMAGED (Partial or Damaged)</option>
                    <option value="PARTIAL">PARTIAL (Partial Delivery)</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
                  Remarks / Delivery Notes
                </label>
                <input
                  type="text"
                  value={formData.remarks}
                  onChange={(e) => setFormData({ ...formData, remarks: e.target.value })}
                  placeholder="e.g. Received via BlueDart shipment, seal intact"
                  className="mt-1 w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 px-3.5 py-2 text-xs text-slate-900 dark:text-white focus:border-[#0090B8] focus:outline-none"
                />
              </div>

              {/* Inward Items Lines */}
              <div className="space-y-3 pt-2">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-black uppercase tracking-wider text-slate-700 dark:text-slate-200">
                    Received Items List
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
                  {formData.items.map((row, idx) => (
                    <div
                      key={idx}
                      className="grid grid-cols-12 gap-2 items-center rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/40 p-3"
                    >
                      <div className="col-span-5">
                        <label className="block text-[10px] font-bold text-slate-500">Item SKU</label>
                        <select
                          value={row.item_id}
                          onChange={(e) => handleItemChange(idx, "item_id", e.target.value)}
                          className="mt-1 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs font-semibold text-slate-900 dark:text-white focus:border-[#0090B8] focus:outline-none"
                        >
                          {itemsList.map((it) => (
                            <option key={it.id} value={it.id}>
                              {it.item_code} - {it.item_name}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="col-span-2">
                        <label className="block text-[10px] font-bold text-slate-500">Quantity</label>
                        <input
                          type="number"
                          min="1"
                          required
                          value={row.quantity}
                          onChange={(e) => handleItemChange(idx, "quantity", e.target.value)}
                          className="mt-1 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1.5 text-xs font-mono font-bold text-slate-900 dark:text-white focus:border-[#0090B8] focus:outline-none"
                        />
                      </div>

                      <div className="col-span-2">
                        <label className="block text-[10px] font-bold text-slate-500">Unit Cost (₹)</label>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={row.unit_price}
                          onChange={(e) => handleItemChange(idx, "unit_price", e.target.value)}
                          className="mt-1 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1.5 text-xs font-mono text-slate-900 dark:text-white focus:border-[#0090B8] focus:outline-none"
                        />
                      </div>

                      <div className="col-span-2">
                        <label className="block text-[10px] font-bold text-slate-500">Batch No</label>
                        <input
                          type="text"
                          placeholder="Batch"
                          value={row.batch_number}
                          onChange={(e) => handleItemChange(idx, "batch_number", e.target.value)}
                          className="mt-1 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1.5 text-xs text-slate-900 dark:text-white focus:border-[#0090B8] focus:outline-none"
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
                  ))}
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
                  className="rounded-xl bg-[#0090B8] px-5 py-2 text-xs font-extrabold text-white shadow-sm hover:bg-[#007799] disabled:opacity-50 cursor-pointer"
                >
                  {submitting ? "Processing..." : "Confirm & Increase Stock"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Details Modal */}
      {selectedInward && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4 animate-in fade-in duration-150">
          <div className="w-full max-w-2xl rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xl overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 px-6 py-4">
              <div>
                <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
                  Inward Details: {selectedInward.inward_number}
                </h3>
                <p className="text-xs text-slate-400">Warehouse: {selectedInward.warehouse?.name}</p>
              </div>
              <button
                onClick={() => setSelectedInward(null)}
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
                    <th className="px-4 py-2">Quantity</th>
                    <th className="px-4 py-2">Unit Price</th>
                    <th className="px-4 py-2">Batch</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {selectedInward.items?.map((it) => (
                    <tr key={it.id}>
                      <td className="px-4 py-3 font-mono font-bold text-[#0090B8]">
                        {it.item?.item_code}
                      </td>
                      <td className="px-4 py-3 font-semibold text-slate-900 dark:text-white">
                        {it.item?.item_name}
                      </td>
                      <td className="px-4 py-3 font-mono font-black text-emerald-600">
                        {Number(it.quantity)} {it.item?.uom}
                      </td>
                      <td className="px-4 py-3 font-mono">
                        ₹{Number(it.unit_price || 0).toLocaleString("en-IN")}
                      </td>
                      <td className="px-4 py-3 font-mono text-slate-500">
                        {it.batch_number || "-"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex justify-end p-4 border-t border-slate-200 dark:border-slate-800">
              <button
                onClick={() => setSelectedInward(null)}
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

export default StockInward;
