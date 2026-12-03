import React, { useEffect, useState } from "react";
import {
  Sliders,
  Plus,
  Search,
  CheckCircle2,
  XCircle,
  Clock,
  Trash2,
  X,
  AlertTriangle,
  Warehouse,
  Check,
} from "lucide-react";
import WarehouseNavHeader from "./WarehouseNavHeader";
import {
  getStockAdjustments,
  requestStockAdjustment,
  approveStockAdjustment,
  rejectStockAdjustment,
  getWarehouses,
  getStocks,
} from "../../services/warehouseService";
import LoadingSpinner from "../../components/common/LoadingSpinner";
import { useAuth } from "../../context/AuthContext";
import { hasPermission, PERMISSIONS } from "../../config/permissions";

const REASONS = [
  { value: "PHYSICAL_COUNT", label: "Physical Count Reconciliation" },
  { value: "DAMAGED", label: "Damaged Goods" },
  { value: "MISSING", label: "Missing / Lost Items" },
  { value: "EXCESS", label: "Excess Inventory Found" },
  { value: "EXPIRED", label: "Expired Stock" },
  { value: "OTHER", label: "Other Adjustment" },
];

const StockAdjustments = () => {
  const { user } = useAuth();
  const canRequest = hasPermission(user, PERMISSIONS.REQUEST_STOCK_ADJUSTMENT);
  const canApprove = hasPermission(user, PERMISSIONS.APPROVE_STOCK_ADJUSTMENT);

  const [adjustments, setAdjustments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [warehouses, setWarehouses] = useState([]);
  const [warehouseStocks, setWarehouseStocks] = useState([]);

  // Search & Filter
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);

  // Request Modal
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState("");

  const [formData, setFormData] = useState({
    warehouse_id: "",
    reason: "PHYSICAL_COUNT",
    remarks: "",
    items: [{ item_id: "", adjustment_quantity: 0, remarks: "" }],
  });

  // Action (Approve / Reject) Modal
  const [activeActionModal, setActiveActionModal] = useState(null); // 'approve', 'reject'
  const [selectedAdjustment, setSelectedAdjustment] = useState(null);
  const [actionInput, setActionInput] = useState({ reason: "", remarks: "" });

  const loadWarehousesList = async () => {
    try {
      const whRes = await getWarehouses({ status: "ACTIVE", limit: 100 });
      setWarehouses(whRes.warehouses || []);
    } catch (err) {
      console.error("Failed to load warehouses:", err);
    }
  };

  const loadWarehouseStocks = async (whId) => {
    if (!whId) {
      setWarehouseStocks([]);
      return;
    }
    try {
      const res = await getStocks({ warehouse_id: whId, limit: 200 });
      setWarehouseStocks(res.stocks || []);
    } catch (err) {
      console.error("Failed to load stocks for warehouse:", err);
    }
  };

  const loadAdjustments = async () => {
    try {
      setLoading(true);
      const res = await getStockAdjustments({
        search: search.trim() || undefined,
        status: statusFilter || undefined,
        page,
        limit: 15,
      });
      setAdjustments(res.adjustments || []);
      setTotalPages(res.totalPages || 1);
    } catch (err) {
      console.error("Failed to load adjustments:", err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadWarehousesList();
  }, []);

  useEffect(() => {
    loadAdjustments();
  }, [search, statusFilter, page]);

  const handleOpenCreateModal = () => {
    setFormError("");
    const defaultWh = warehouses[0]?.id || "";
    setFormData({
      warehouse_id: defaultWh,
      reason: "PHYSICAL_COUNT",
      remarks: "",
      items: [{ item_id: "", adjustment_quantity: 0, remarks: "" }],
    });
    if (defaultWh) {
      loadWarehouseStocks(defaultWh);
    }
    setCreateModalOpen(true);
  };

  const handleWarehouseChange = (whId) => {
    setFormData({
      ...formData,
      warehouse_id: whId,
      items: [{ item_id: "", adjustment_quantity: 0, remarks: "" }],
    });
    loadWarehouseStocks(whId);
  };

  const handleAddItemRow = () => {
    setFormData({
      ...formData,
      items: [...formData.items, { item_id: "", adjustment_quantity: 0, remarks: "" }],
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

  const handleCreateSubmit = async (e) => {
    e.preventDefault();
    setFormError("");

    if (!formData.warehouse_id) {
      setFormError("Please select a warehouse.");
      return;
    }

    for (const line of formData.items) {
      if (!line.item_id) {
        setFormError("Please select an item for all rows.");
        return;
      }
      const stock = warehouseStocks.find((s) => s.item?.id === line.item_id);
      const current = stock ? Number(stock.total_quantity) : 0;
      const adj = Number(line.adjustment_quantity);
      if (current + adj < 0) {
        setFormError(
          `Adjustment of ${adj} would result in negative stock for ${stock?.item?.item_name}. Current: ${current}. Negative stock is strictly prevented.`
        );
        return;
      }
    }

    try {
      setSubmitting(true);
      await requestStockAdjustment({
        ...formData,
        items: formData.items.map((it) => ({
          ...it,
          adjustment_quantity: Number(it.adjustment_quantity),
        })),
      });
      setCreateModalOpen(false);
      loadAdjustments();
    } catch (err) {
      setFormError(err.response?.data?.message || err.message || "Failed to submit adjustment request.");
    } finally {
      setSubmitting(false);
    }
  };

  const openActionModal = (action, adj) => {
    setFormError("");
    setSelectedAdjustment(adj);
    setActiveActionModal(action);
    setActionInput({ reason: "", remarks: "" });
  };

  const handleActionSubmit = async (e) => {
    e.preventDefault();
    setFormError("");
    setSubmitting(true);

    try {
      if (activeActionModal === "approve") {
        await approveStockAdjustment(selectedAdjustment.id, {
          remarks: actionInput.remarks || "Adjustment approved by manager",
        });
      } else if (activeActionModal === "reject") {
        await rejectStockAdjustment(selectedAdjustment.id, {
          rejection_reason: actionInput.reason || "Rejected by reviewer",
        });
      }
      setActiveActionModal(null);
      setSelectedAdjustment(null);
      loadAdjustments();
    } catch (err) {
      setFormError(err.response?.data?.message || err.message || "Failed to process adjustment.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <WarehouseNavHeader
        title="Stock Adjustments"
        subtitle="Record inventory count discrepancies, damages, expired stock, or cycle count corrections."
        action={
          canRequest && (
            <button
              onClick={handleOpenCreateModal}
              className="flex items-center gap-1.5 rounded-lg bg-[#0090B8] px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-[#007799] transition-all cursor-pointer"
            >
              <Plus size={16} /> Request Adjustment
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
            placeholder="Search adjustment #, reason, warehouse..."
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 py-2 pl-10 pr-4 text-xs font-medium text-slate-900 dark:text-white placeholder-slate-400 focus:border-[#0090B8] focus:outline-none"
          />
        </div>

        <select
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value);
            setPage(1);
          }}
          className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 px-3 py-2 text-xs font-bold text-slate-700 dark:text-slate-300 focus:border-[#0090B8] focus:outline-none"
        >
          <option value="">All Statuses</option>
          <option value="PENDING_APPROVAL">Pending Approval</option>
          <option value="APPROVED">Approved</option>
          <option value="REJECTED">Rejected</option>
        </select>
      </div>

      {/* Adjustments Table */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm overflow-hidden">
        {loading ? (
          <div className="flex h-64 items-center justify-center">
            <LoadingSpinner size="md" text="Loading stock adjustments..." />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400 uppercase font-black tracking-wider">
                <tr>
                  <th className="px-6 py-3.5">Adjustment #</th>
                  <th className="px-6 py-3.5">Warehouse</th>
                  <th className="px-6 py-3.5">Reason</th>
                  <th className="px-6 py-3.5">Items Count</th>
                  <th className="px-6 py-3.5">Requested By</th>
                  <th className="px-6 py-3.5">Date</th>
                  <th className="px-6 py-3.5">Status</th>
                  <th className="px-6 py-3.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {adjustments.length > 0 ? (
                  adjustments.map((adj) => {
                    const isOwn = adj.requested_by?.id === user?.id;
                    return (
                      <tr key={adj.id} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/40">
                        <td className="px-6 py-4 font-mono font-bold text-[#0090B8]">
                          {adj.adjustment_number}
                        </td>
                        <td className="px-6 py-4 font-bold text-slate-900 dark:text-white">
                          {adj.warehouse?.name}
                        </td>
                        <td className="px-6 py-4">
                          <span className="inline-block rounded px-2 py-0.5 text-[10px] font-extrabold uppercase bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                            {adj.reason.replace(/_/g, " ")}
                          </span>
                        </td>
                        <td className="px-6 py-4 font-mono font-bold">
                          {adj.items?.length || 0} items
                        </td>
                        <td className="px-6 py-4 text-slate-600 dark:text-slate-300">
                          {adj.requested_by ? `${adj.requested_by.first_name} ${adj.requested_by.last_name || ""}` : "-"}
                        </td>
                        <td className="px-6 py-4 text-slate-500">
                          {new Date(adj.adjustment_date).toLocaleDateString("en-IN", {
                            dateStyle: "medium",
                          })}
                        </td>
                        <td className="px-6 py-4">
                          <span
                            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-extrabold uppercase ${
                              adj.status === "APPROVED"
                                ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                                : adj.status === "PENDING_APPROVAL"
                                ? "bg-amber-50 text-amber-700 border border-amber-200"
                                : "bg-rose-50 text-rose-700 border border-rose-200"
                            }`}
                          >
                            {adj.status === "APPROVED" && <CheckCircle2 size={11} />}
                            {adj.status === "PENDING_APPROVAL" && <Clock size={11} />}
                            {adj.status === "REJECTED" && <XCircle size={11} />}
                            {adj.status.replace(/_/g, " ")}
                          </span>
                        </td>
                        <td className="px-6 py-4 text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            {adj.status === "PENDING_APPROVAL" && canApprove && !isOwn && (
                              <>
                                <button
                                  onClick={() => openActionModal("approve", adj)}
                                  className="rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-emerald-700 cursor-pointer"
                                >
                                  Approve
                                </button>
                                <button
                                  onClick={() => openActionModal("reject", adj)}
                                  className="rounded-lg bg-rose-50 border border-rose-200 px-2 py-1 text-[11px] font-bold text-rose-700 hover:bg-rose-100 cursor-pointer"
                                >
                                  Reject
                                </button>
                              </>
                            )}
                            {adj.status === "PENDING_APPROVAL" && isOwn && (
                              <span className="text-[10px] font-semibold text-slate-400 italic">
                                Pending Review
                              </span>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                ) : (
                  <tr>
                    <td colSpan="8" className="px-6 py-12 text-center text-slate-400">
                      No stock adjustments found.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Modal for Requesting Adjustment */}
      {createModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4 animate-in fade-in duration-150">
          <div className="w-full max-w-3xl rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xl overflow-hidden max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 px-6 py-4 shrink-0">
              <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
                Request Stock Adjustment
              </h3>
              <button
                onClick={() => setCreateModalOpen(false)}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleCreateSubmit} className="p-6 overflow-y-auto space-y-5 custom-scrollbar">
              {formError && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-bold text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-400">
                  {formError}
                </div>
              )}

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
                    Warehouse *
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
                    Adjustment Reason *
                  </label>
                  <select
                    value={formData.reason}
                    onChange={(e) => setFormData({ ...formData, reason: e.target.value })}
                    className="mt-1 w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 px-3 py-2 text-xs font-bold text-slate-900 dark:text-white focus:border-[#0090B8] focus:outline-none"
                  >
                    {REASONS.map((r) => (
                      <option key={r.value} value={r.value}>
                        {r.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
                  Remarks / Findings
                </label>
                <input
                  type="text"
                  value={formData.remarks}
                  onChange={(e) => setFormData({ ...formData, remarks: e.target.value })}
                  placeholder="e.g. Annual audit count variance reconciliation"
                  className="mt-1 w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 px-3.5 py-2 text-xs text-slate-900 dark:text-white focus:border-[#0090B8] focus:outline-none"
                />
              </div>

              {/* Items Lines with Live Stock Preview */}
              <div className="space-y-3 pt-2">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-black uppercase tracking-wider text-slate-700 dark:text-slate-200">
                    Items & Quantity Adjustments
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
                    const currentQty = currentStock ? Number(currentStock.total_quantity) : 0;
                    const adjQty = Number(row.adjustment_quantity || 0);
                    const newQty = currentQty + adjQty;

                    return (
                      <div
                        key={idx}
                        className="grid grid-cols-12 gap-2 items-center rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/40 p-3"
                      >
                        <div className="col-span-6">
                          <label className="block text-[10px] font-bold text-slate-500">Item</label>
                          <select
                            value={row.item_id}
                            onChange={(e) => handleItemChange(idx, "item_id", e.target.value)}
                            className="mt-1 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs font-semibold text-slate-900 dark:text-white focus:border-[#0090B8] focus:outline-none"
                          >
                            <option value="">Select Item</option>
                            {warehouseStocks.map((st) => (
                              <option key={st.item.id} value={st.item.id}>
                                {st.item.item_code} - {st.item.item_name}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div className="col-span-3">
                          <label className="block text-[10px] font-bold text-slate-500">
                            Adjustment Delta (+ / -)
                          </label>
                          <input
                            type="number"
                            required
                            value={row.adjustment_quantity}
                            onChange={(e) => handleItemChange(idx, "adjustment_quantity", e.target.value)}
                            className="mt-1 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1.5 text-xs font-mono font-bold text-slate-900 dark:text-white focus:border-[#0090B8] focus:outline-none"
                          />
                        </div>

                        <div className="col-span-2 text-right">
                          <label className="block text-[10px] font-bold text-slate-500">Projected</label>
                          <span
                            className={`inline-block mt-1.5 text-xs font-mono font-bold ${
                              newQty < 0 ? "text-rose-600 font-black" : "text-slate-900 dark:text-white"
                            }`}
                          >
                            {currentQty} → {newQty}
                          </span>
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
                  onClick={() => setCreateModalOpen(false)}
                  className="rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="rounded-xl bg-[#0090B8] px-5 py-2 text-xs font-extrabold text-white shadow-sm hover:bg-[#007799] disabled:opacity-50 cursor-pointer"
                >
                  {submitting ? "Submitting..." : "Submit for Approval"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Action Dialog (Approve / Reject) */}
      {activeActionModal && selectedAdjustment && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4 animate-in fade-in duration-150">
          <div className="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xl overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 px-6 py-4">
              <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
                {activeActionModal === "approve" ? "Approve Stock Adjustment" : "Reject Stock Adjustment"}
              </h3>
              <button
                onClick={() => setActiveActionModal(null)}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleActionSubmit} className="p-6 space-y-4">
              {formError && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-bold text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-400">
                  {formError}
                </div>
              )}

              <p className="text-xs text-slate-600 dark:text-slate-300">
                Adjustment <strong>{selectedAdjustment.adjustment_number}</strong> for warehouse{" "}
                <strong>{selectedAdjustment.warehouse?.name}</strong>. Reason:{" "}
                <strong>{selectedAdjustment.reason}</strong>.
              </p>

              {activeActionModal === "reject" ? (
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
                    Rejection Reason *
                  </label>
                  <textarea
                    rows="3"
                    required
                    value={actionInput.reason}
                    onChange={(e) => setActionInput({ ...actionInput, reason: e.target.value })}
                    placeholder="Provide detailed justification for rejection..."
                    className="mt-1 w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 px-3.5 py-2 text-xs text-slate-900 dark:text-white focus:border-[#0090B8] focus:outline-none"
                  />
                </div>
              ) : (
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
                    Approval Notes
                  </label>
                  <input
                    type="text"
                    value={actionInput.remarks}
                    onChange={(e) => setActionInput({ ...actionInput, remarks: e.target.value })}
                    placeholder="e.g. Verified physically by supervisor"
                    className="mt-1 w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 px-3.5 py-2 text-xs text-slate-900 dark:text-white focus:border-[#0090B8] focus:outline-none"
                  />
                </div>
              )}

              <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setActiveActionModal(null)}
                  className="rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className={`rounded-xl px-5 py-2 text-xs font-extrabold text-white shadow-sm disabled:opacity-50 cursor-pointer ${
                    activeActionModal === "approve"
                      ? "bg-emerald-600 hover:bg-emerald-700"
                      : "bg-rose-600 hover:bg-rose-700"
                  }`}
                >
                  {submitting
                    ? "Processing..."
                    : activeActionModal === "approve"
                    ? "Confirm Approval"
                    : "Confirm Rejection"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default StockAdjustments;
