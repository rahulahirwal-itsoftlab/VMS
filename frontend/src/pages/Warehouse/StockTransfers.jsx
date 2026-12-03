import React, { useEffect, useState } from "react";
import {
  ArrowLeftRight,
  Plus,
  Search,
  CheckCircle2,
  XCircle,
  Truck,
  Clock,
  Ban,
  Trash2,
  X,
  Warehouse,
  AlertCircle,
  Calendar,
  Send,
  Check,
} from "lucide-react";
import WarehouseNavHeader from "./WarehouseNavHeader";
import {
  getStockTransfers,
  createStockTransfer,
  approveStockTransfer,
  rejectStockTransfer,
  dispatchStockTransfer,
  receiveStockTransfer,
  cancelStockTransfer,
  getWarehouses,
  getItems,
} from "../../services/warehouseService";
import LoadingSpinner from "../../components/common/LoadingSpinner";
import { useAuth } from "../../context/AuthContext";
import { hasPermission, PERMISSIONS, ROLES } from "../../config/permissions";

const STATUS_BADGES = {
  PENDING_APPROVAL: {
    label: "Pending Approval",
    bg: "bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-400 border-amber-200",
    icon: Clock,
  },
  APPROVED: {
    label: "Approved & Reserved",
    bg: "bg-sky-50 text-sky-700 dark:bg-sky-950/60 dark:text-sky-400 border-sky-200",
    icon: CheckCircle2,
  },
  REJECTED: {
    label: "Rejected",
    bg: "bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-400 border-rose-200",
    icon: XCircle,
  },
  IN_TRANSIT: {
    label: "In Transit",
    bg: "bg-purple-50 text-purple-700 dark:bg-purple-950/60 dark:text-purple-400 border-purple-200",
    icon: Truck,
  },
  PARTIALLY_FULFILLED: {
    label: "Partially Fulfilled",
    bg: "bg-orange-50 text-orange-700 dark:bg-orange-950/60 dark:text-orange-400 border-orange-200",
    icon: AlertCircle,
  },
  FULFILLED: {
    label: "Fulfilled",
    bg: "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-400 border-emerald-200",
    icon: CheckCircle2,
  },
  CANCELLED: {
    label: "Cancelled",
    bg: "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400 border-slate-300",
    icon: Ban,
  },
};

const StockTransfers = () => {
  const { user } = useAuth();
  const canCreate = hasPermission(user, PERMISSIONS.CREATE_STOCK_TRANSFER);
  const canApprove = hasPermission(user, PERMISSIONS.APPROVE_STOCK_TRANSFER);
  const canDispatch = hasPermission(user, PERMISSIONS.DISPATCH_STOCK_TRANSFER);
  const canReceive = hasPermission(user, PERMISSIONS.RECEIVE_STOCK_TRANSFER);

  const [transfers, setTransfers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [warehouses, setWarehouses] = useState([]);
  const [itemsList, setItemsList] = useState([]);

  // Search & Filter
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);

  // New Transfer Modal
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState("");
  const [formData, setFormData] = useState({
    source_warehouse_id: "",
    destination_warehouse_id: "",
    required_date: "",
    reason: "",
    remarks: "",
    items: [{ item_id: "", requested_quantity: 1 }],
  });

  // Action Modals
  const [activeActionModal, setActiveActionModal] = useState(null); // 'approve', 'reject', 'dispatch', 'receive', 'cancel', 'timeline'
  const [selectedTransfer, setSelectedTransfer] = useState(null);
  const [actionInput, setActionInput] = useState({
    reason: "",
    remarks: "",
    items: [],
  });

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

  const loadTransfers = async () => {
    try {
      setLoading(true);
      const res = await getStockTransfers({
        search: search.trim() || undefined,
        status: statusFilter || undefined,
        page,
        limit: 15,
      });
      setTransfers(res.transfers || []);
      setTotalPages(res.totalPages || 1);
    } catch (err) {
      console.error("Failed to load transfers:", err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDependencies();
  }, []);

  useEffect(() => {
    loadTransfers();
  }, [search, statusFilter, page]);

  const handleOpenCreateModal = () => {
    setFormError("");
    setFormData({
      source_warehouse_id: warehouses[0]?.id || "",
      destination_warehouse_id: warehouses[1]?.id || "",
      required_date: "",
      reason: "",
      remarks: "",
      items: [{ item_id: itemsList[0]?.id || "", requested_quantity: 1 }],
    });
    setCreateModalOpen(true);
  };

  const handleAddItemRow = () => {
    setFormData({
      ...formData,
      items: [...formData.items, { item_id: itemsList[0]?.id || "", requested_quantity: 1 }],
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

    if (formData.source_warehouse_id === formData.destination_warehouse_id) {
      setFormError("Source and Destination warehouses cannot be the same.");
      return;
    }

    try {
      setSubmitting(true);
      await createStockTransfer({
        ...formData,
        items: formData.items.map((it) => ({
          ...it,
          requested_quantity: Number(it.requested_quantity),
        })),
      });
      setCreateModalOpen(false);
      loadTransfers();
    } catch (err) {
      setFormError(err.response?.data?.message || err.message || "Failed to create transfer request.");
    } finally {
      setSubmitting(false);
    }
  };

  const openActionModal = (action, transfer) => {
    setFormError("");
    setSelectedTransfer(transfer);
    setActiveActionModal(action);

    if (action === "approve") {
      setActionInput({
        remarks: "Approved by manager",
        items: transfer.items.map((it) => ({
          item_id: it.item_id,
          name: it.item?.item_name,
          requested_quantity: Number(it.requested_quantity),
          approved_quantity: Number(it.requested_quantity),
        })),
      });
    } else if (action === "dispatch") {
      setActionInput({
        remarks: "Dispatched from warehouse",
        items: transfer.items.map((it) => ({
          item_id: it.item_id,
          name: it.item?.item_name,
          approved_quantity: Number(it.approved_quantity),
          dispatched_quantity: Number(it.approved_quantity),
        })),
      });
    } else if (action === "receive") {
      setActionInput({
        remarks: "Goods received and verified at destination warehouse",
        items: transfer.items.map((it) => ({
          item_id: it.item_id,
          name: it.item?.item_name,
          dispatched_quantity: Number(it.dispatched_quantity),
          received_quantity: Number(it.dispatched_quantity),
        })),
      });
    } else {
      setActionInput({ reason: "", remarks: "", items: [] });
    }
  };

  const handleActionSubmit = async (e) => {
    e.preventDefault();
    setFormError("");
    setSubmitting(true);

    try {
      if (activeActionModal === "approve") {
        await approveStockTransfer(selectedTransfer.id, {
          remarks: actionInput.remarks,
          approved_items: actionInput.items.map((it) => ({
            item_id: it.item_id,
            approved_quantity: Number(it.approved_quantity),
          })),
        });
      } else if (activeActionModal === "reject") {
        await rejectStockTransfer(selectedTransfer.id, {
          rejection_reason: actionInput.reason || "Rejected by reviewer",
        });
      } else if (activeActionModal === "dispatch") {
        await dispatchStockTransfer(selectedTransfer.id, {
          remarks: actionInput.remarks,
          dispatched_items: actionInput.items.map((it) => ({
            item_id: it.item_id,
            dispatched_quantity: Number(it.dispatched_quantity),
          })),
        });
      } else if (activeActionModal === "receive") {
        await receiveStockTransfer(selectedTransfer.id, {
          remarks: actionInput.remarks,
          received_items: actionInput.items.map((it) => ({
            item_id: it.item_id,
            received_quantity: Number(it.received_quantity),
          })),
        });
      } else if (activeActionModal === "cancel") {
        await cancelStockTransfer(selectedTransfer.id, {
          cancellation_reason: actionInput.reason || "Cancelled by user",
        });
      }

      setActiveActionModal(null);
      setSelectedTransfer(null);
      loadTransfers();
    } catch (err) {
      setFormError(err.response?.data?.message || err.message || "Failed to process transfer action.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <WarehouseNavHeader
        title="Inter-Warehouse Stock Transfers"
        subtitle="Tiered approval workflow, source stock reservation, transit tracking, and destination receipt."
        action={
          canCreate && (
            <button
              onClick={handleOpenCreateModal}
              className="flex items-center gap-1.5 rounded-lg bg-[#0090B8] px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-[#007799] transition-all cursor-pointer"
            >
              <Plus size={16} /> Request Transfer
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
            placeholder="Search transfer #, reason, warehouse..."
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
          <option value="">All Transfer Statuses</option>
          <option value="PENDING_APPROVAL">Pending Approval</option>
          <option value="APPROVED">Approved / Reserved</option>
          <option value="IN_TRANSIT">In Transit</option>
          <option value="PARTIALLY_FULFILLED">Partially Fulfilled</option>
          <option value="FULFILLED">Fulfilled</option>
          <option value="REJECTED">Rejected</option>
          <option value="CANCELLED">Cancelled</option>
        </select>
      </div>

      {/* Transfers Table */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm overflow-hidden">
        {loading ? (
          <div className="flex h-64 items-center justify-center">
            <LoadingSpinner size="md" text="Loading stock transfers..." />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400 uppercase font-black tracking-wider">
                <tr>
                  <th className="px-6 py-3.5">Transfer #</th>
                  <th className="px-6 py-3.5">Route</th>
                  <th className="px-6 py-3.5">Items</th>
                  <th className="px-6 py-3.5">Requested By</th>
                  <th className="px-6 py-3.5">Required Date</th>
                  <th className="px-6 py-3.5">Status</th>
                  <th className="px-6 py-3.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {transfers.length > 0 ? (
                  transfers.map((trf) => {
                    const badge = STATUS_BADGES[trf.status] || STATUS_BADGES.PENDING_APPROVAL;
                    const BadgeIcon = badge.icon;
                    const isOwnRequest = trf.created_by?.id === user?.id;

                    return (
                      <tr key={trf.id} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/40">
                        <td className="px-6 py-4 font-mono font-bold text-[#0090B8]">
                          {trf.transfer_number}
                        </td>
                        <td className="px-6 py-4">
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-slate-900 dark:text-white">
                              {trf.source_warehouse?.name}
                            </span>
                            <span className="text-slate-400">→</span>
                            <span className="font-bold text-slate-900 dark:text-white">
                              {trf.destination_warehouse?.name}
                            </span>
                          </div>
                          {trf.reason && (
                            <p className="text-[11px] text-slate-400 mt-0.5 truncate max-w-xs">
                              {trf.reason}
                            </p>
                          )}
                        </td>
                        <td className="px-6 py-4 font-mono font-bold">
                          {trf.items?.length || 0} line items
                        </td>
                        <td className="px-6 py-4 text-slate-600 dark:text-slate-300">
                          {trf.created_by ? `${trf.created_by.first_name} ${trf.created_by.last_name || ""}` : "-"}
                        </td>
                        <td className="px-6 py-4 text-slate-500">
                          {trf.required_date
                            ? new Date(trf.required_date).toLocaleDateString("en-IN", {
                                dateStyle: "medium",
                              })
                            : "Standard"}
                        </td>
                        <td className="px-6 py-4">
                          <span
                            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10px] font-extrabold uppercase ${badge.bg}`}
                          >
                            <BadgeIcon size={11} />
                            {badge.label}
                          </span>
                        </td>
                        <td className="px-6 py-4 text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            {/* Pending: Approve / Reject (Cannot self-approve!) */}
                            {trf.status === "PENDING_APPROVAL" && canApprove && !isOwnRequest && (
                              <>
                                <button
                                  onClick={() => openActionModal("approve", trf)}
                                  className="rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-emerald-700 cursor-pointer"
                                >
                                  Approve
                                </button>
                                <button
                                  onClick={() => openActionModal("reject", trf)}
                                  className="rounded-lg bg-rose-50 border border-rose-200 px-2 py-1 text-[11px] font-bold text-rose-700 hover:bg-rose-100 cursor-pointer"
                                >
                                  Reject
                                </button>
                              </>
                            )}

                            {/* Self-approval badge */}
                            {trf.status === "PENDING_APPROVAL" && isOwnRequest && (
                              <span className="text-[10px] font-semibold text-slate-400 italic">
                                Awaiting Review
                              </span>
                            )}

                            {/* Approved: Dispatch */}
                            {trf.status === "APPROVED" && canDispatch && (
                              <button
                                onClick={() => openActionModal("dispatch", trf)}
                                className="rounded-lg bg-purple-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-purple-700 cursor-pointer flex items-center gap-1"
                              >
                                <Truck size={12} /> Dispatch
                              </button>
                            )}

                            {/* In-Transit: Receive at destination */}
                            {trf.status === "IN_TRANSIT" && canReceive && (
                              <button
                                onClick={() => openActionModal("receive", trf)}
                                className="rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-emerald-700 cursor-pointer flex items-center gap-1"
                              >
                                <Check size={12} /> Confirm Receipt
                              </button>
                            )}

                            {/* Cancel allowed if not fulfilled/cancelled */}
                            {trf.status !== "FULFILLED" &&
                              trf.status !== "CANCELLED" &&
                              trf.status !== "REJECTED" && (
                                <button
                                  onClick={() => openActionModal("cancel", trf)}
                                  className="rounded-lg border border-slate-200 dark:border-slate-700 px-2 py-1 text-[11px] font-bold text-slate-500 hover:text-rose-600 cursor-pointer"
                                >
                                  Cancel
                                </button>
                              )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                ) : (
                  <tr>
                    <td colSpan="7" className="px-6 py-12 text-center text-slate-400">
                      No stock transfers found matching the criteria.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Modal for Creating New Stock Transfer */}
      {createModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4 animate-in fade-in duration-150">
          <div className="w-full max-w-3xl rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xl overflow-hidden max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 px-6 py-4 shrink-0">
              <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
                Request Stock Transfer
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
                    Source Warehouse (Origin) *
                  </label>
                  <select
                    required
                    value={formData.source_warehouse_id}
                    onChange={(e) => setFormData({ ...formData, source_warehouse_id: e.target.value })}
                    className="mt-1 w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 px-3 py-2 text-xs font-bold text-slate-900 dark:text-white focus:border-[#0090B8] focus:outline-none"
                  >
                    <option value="">Select Origin Warehouse</option>
                    {warehouses.map((wh) => (
                      <option key={wh.id} value={wh.id}>
                        {wh.name} ({wh.code})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
                    Destination Warehouse (Target) *
                  </label>
                  <select
                    required
                    value={formData.destination_warehouse_id}
                    onChange={(e) => setFormData({ ...formData, destination_warehouse_id: e.target.value })}
                    className="mt-1 w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 px-3 py-2 text-xs font-bold text-slate-900 dark:text-white focus:border-[#0090B8] focus:outline-none"
                  >
                    <option value="">Select Target Warehouse</option>
                    {warehouses.map((wh) => (
                      <option key={wh.id} value={wh.id}>
                        {wh.name} ({wh.code})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
                    Reason for Transfer
                  </label>
                  <input
                    type="text"
                    value={formData.reason}
                    onChange={(e) => setFormData({ ...formData, reason: e.target.value })}
                    placeholder="e.g. Branch stock shortage, seasonal demand"
                    className="mt-1 w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 px-3.5 py-2 text-xs text-slate-900 dark:text-white focus:border-[#0090B8] focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
                    Required Delivery Date
                  </label>
                  <input
                    type="date"
                    value={formData.required_date}
                    onChange={(e) => setFormData({ ...formData, required_date: e.target.value })}
                    className="mt-1 w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 px-3.5 py-2 text-xs text-slate-900 dark:text-white focus:border-[#0090B8] focus:outline-none"
                  />
                </div>
              </div>

              {/* Items Lines */}
              <div className="space-y-3 pt-2">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-black uppercase tracking-wider text-slate-700 dark:text-slate-200">
                    Items to Transfer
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
                      <div className="col-span-8">
                        <label className="block text-[10px] font-bold text-slate-500">Item</label>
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

                      <div className="col-span-3">
                        <label className="block text-[10px] font-bold text-slate-500">Requested Qty</label>
                        <input
                          type="number"
                          min="1"
                          required
                          value={row.requested_quantity}
                          onChange={(e) => handleItemChange(idx, "requested_quantity", e.target.value)}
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
                  ))}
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

      {/* Action Dialog (Approve, Reject, Dispatch, Receive, Cancel) */}
      {activeActionModal && selectedTransfer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4 animate-in fade-in duration-150">
          <div className="w-full max-w-xl rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xl overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 px-6 py-4">
              <h3 className="text-base font-extrabold text-slate-900 dark:text-white capitalize">
                {activeActionModal === "approve" && "Approve & Reserve Transfer Stock"}
                {activeActionModal === "reject" && "Reject Transfer Request"}
                {activeActionModal === "dispatch" && "Dispatch Goods (Mark In-Transit)"}
                {activeActionModal === "receive" && "Confirm Receipt at Destination"}
                {activeActionModal === "cancel" && "Cancel Stock Transfer"}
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

              <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-3.5 text-xs text-slate-600 dark:text-slate-300">
                <p>
                  <strong>Transfer:</strong> {selectedTransfer.transfer_number}
                </p>
                <p className="mt-1">
                  <strong>Route:</strong> {selectedTransfer.source_warehouse?.name} → {selectedTransfer.destination_warehouse?.name}
                </p>
              </div>

              {/* Items Table for Action (Approve, Dispatch, Receive) */}
              {actionInput.items.length > 0 && (
                <div className="space-y-2">
                  <h4 className="text-xs font-bold text-slate-700 dark:text-slate-300">
                    Item Quantities:
                  </h4>
                  {actionInput.items.map((it, idx) => (
                    <div
                      key={it.item_id}
                      className="flex items-center justify-between rounded-lg border border-slate-200 dark:border-slate-800 p-2.5 text-xs"
                    >
                      <span className="font-semibold text-slate-900 dark:text-white">
                        {it.name || "Item"}
                      </span>
                      <div className="flex items-center gap-2">
                        {activeActionModal === "approve" && (
                          <>
                            <span className="text-slate-400 font-mono text-[11px]">
                              Req: {it.requested_quantity}
                            </span>
                            <input
                              type="number"
                              min="0"
                              max={it.requested_quantity}
                              value={it.approved_quantity}
                              onChange={(e) => {
                                const updated = [...actionInput.items];
                                updated[idx].approved_quantity = Number(e.target.value);
                                setActionInput({ ...actionInput, items: updated });
                              }}
                              className="w-20 rounded-md border border-slate-200 dark:border-slate-700 px-2 py-1 font-mono font-bold text-xs"
                            />
                          </>
                        )}
                        {activeActionModal === "dispatch" && (
                          <>
                            <span className="text-slate-400 font-mono text-[11px]">
                              Approved: {it.approved_quantity}
                            </span>
                            <input
                              type="number"
                              min="1"
                              max={it.approved_quantity}
                              value={it.dispatched_quantity}
                              onChange={(e) => {
                                const updated = [...actionInput.items];
                                updated[idx].dispatched_quantity = Number(e.target.value);
                                setActionInput({ ...actionInput, items: updated });
                              }}
                              className="w-20 rounded-md border border-slate-200 dark:border-slate-700 px-2 py-1 font-mono font-bold text-xs"
                            />
                          </>
                        )}
                        {activeActionModal === "receive" && (
                          <>
                            <span className="text-slate-400 font-mono text-[11px]">
                              Dispatched: {it.dispatched_quantity}
                            </span>
                            <input
                              type="number"
                              min="1"
                              max={it.dispatched_quantity}
                              value={it.received_quantity}
                              onChange={(e) => {
                                const updated = [...actionInput.items];
                                updated[idx].received_quantity = Number(e.target.value);
                                setActionInput({ ...actionInput, items: updated });
                              }}
                              className="w-20 rounded-md border border-slate-200 dark:border-slate-700 px-2 py-1 font-mono font-bold text-xs"
                            />
                          </>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {(activeActionModal === "reject" || activeActionModal === "cancel") && (
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
                    Reason *
                  </label>
                  <textarea
                    rows="3"
                    required
                    value={actionInput.reason}
                    onChange={(e) => setActionInput({ ...actionInput, reason: e.target.value })}
                    placeholder="Provide detailed justification..."
                    className="mt-1 w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 px-3.5 py-2 text-xs text-slate-900 dark:text-white focus:border-[#0090B8] focus:outline-none"
                  />
                </div>
              )}

              {activeActionModal !== "reject" && activeActionModal !== "cancel" && (
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
                    Remarks / Dispatch Notes
                  </label>
                  <input
                    type="text"
                    value={actionInput.remarks}
                    onChange={(e) => setActionInput({ ...actionInput, remarks: e.target.value })}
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
                  className="rounded-xl bg-[#0090B8] px-5 py-2 text-xs font-extrabold text-white shadow-sm hover:bg-[#007799] disabled:opacity-50 cursor-pointer"
                >
                  {submitting ? "Processing..." : "Confirm Action"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default StockTransfers;
