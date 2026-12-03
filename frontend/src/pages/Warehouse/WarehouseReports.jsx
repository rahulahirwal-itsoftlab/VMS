import React, { useEffect, useState } from "react";
import {
  FileSpreadsheet,
  Download,
  Filter,
  Warehouse,
  Calendar,
  Layers,
  Search,
} from "lucide-react";
import WarehouseNavHeader from "./WarehouseNavHeader";
import {
  getWarehouseReport,
  exportWarehouseReportXlsx,
  getWarehouses,
} from "../../services/warehouseService";
import LoadingSpinner from "../../components/common/LoadingSpinner";

const REPORT_DEFINITIONS = [
  { id: "CURRENT_STOCK", name: "Current Stock Levels", description: "Real-time on-hand, reserved, and in-transit inventory across facilities" },
  { id: "LOW_STOCK", name: "Low Stock & Reorders", description: "Items below minimum or reorder thresholds needing replenishment" },
  { id: "VALUATION", name: "Inventory Valuation", description: "Financial value of physical inventory calculated per SKU and facility" },
  { id: "MOVEMENTS", name: "Stock Movements Audit", description: "Chronological transaction audit trail of all receipts, issues, and transfers" },
  { id: "INWARD_SUMMARY", name: "Inward Receipts", description: "Summary of vendor delivery intake, purchase orders, and goods receipts" },
  { id: "OUTWARD_SUMMARY", name: "Outward Issues", description: "Material disbursements by department, project, and recipient" },
  { id: "TRANSFERS", name: "Stock Transfers", description: "Inter-warehouse transfers, approvals, dispatches, and fulfillment records" },
  { id: "ADJUSTMENTS", name: "Stock Adjustments", description: "Reconciliations, damages, physical counts, and audit write-offs" },
  { id: "UTILIZATION", name: "Warehouse Utilization", description: "Storage breakdown, unique product count, and facility capacity" },
  { id: "SLOW_MOVING", name: "Slow-Moving Stock", description: "Inventory with no activity in over 30 days and stagnant capital value" },
];

const WarehouseReports = () => {
  const [selectedReport, setSelectedReport] = useState("CURRENT_STOCK");
  const [reportData, setReportData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [warehouses, setWarehouses] = useState([]);

  // Filters
  const [warehouseFilter, setWarehouseFilter] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");

  const loadWarehousesList = async () => {
    try {
      const res = await getWarehouses({ limit: 100 });
      setWarehouses(res.warehouses || []);
    } catch (err) {
      console.error("Failed to load warehouses:", err);
    }
  };

  const loadReport = async () => {
    try {
      setLoading(true);
      const res = await getWarehouseReport({
        reportType: selectedReport,
        warehouse_id: warehouseFilter || undefined,
        startDate: startDate || undefined,
        endDate: endDate || undefined,
        format: "json",
      });
      setReportData(res);
    } catch (err) {
      console.error("Failed to load report data:", err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadWarehousesList();
  }, []);

  useEffect(() => {
    loadReport();
  }, [selectedReport, warehouseFilter, startDate, endDate]);

  const handleExportXlsx = async () => {
    try {
      setExporting(true);
      await exportWarehouseReportXlsx({
        reportType: selectedReport,
        warehouse_id: warehouseFilter || undefined,
        startDate: startDate || undefined,
        endDate: endDate || undefined,
      });
    } catch (err) {
      console.error("Failed to export Excel report:", err);
    } finally {
      setExporting(false);
    }
  };

  const rows = reportData?.data || [];
  const columns = rows.length > 0 ? Object.keys(rows[0]) : [];

  return (
    <div className="space-y-6">
      <WarehouseNavHeader
        title="Warehouse & Stock Reports"
        subtitle="Operational reports, inventory valuation, movement logs, and Excel exports."
        action={
          <button
            onClick={handleExportXlsx}
            disabled={exporting || rows.length === 0}
            className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-50 transition-all cursor-pointer"
          >
            <Download size={15} />
            {exporting ? "Generating Excel..." : "Export to Excel (.xlsx)"}
          </button>
        }
      />

      {/* Report Selector Pills */}
      <div className="flex items-center gap-2 overflow-x-auto pb-2 custom-scrollbar">
        {REPORT_DEFINITIONS.map((rep) => (
          <button
            key={rep.id}
            onClick={() => setSelectedReport(rep.id)}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all whitespace-nowrap cursor-pointer ${
              selectedReport === rep.id
                ? "bg-[#0090B8] text-white shadow-xs font-extrabold"
                : "border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
            }`}
          >
            {rep.name}
          </button>
        ))}
      </div>

      {/* Filters Bar */}
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:flex-row sm:items-center sm:justify-between shadow-xs">
        <div className="flex items-center gap-2">
          <Warehouse size={15} className="text-slate-400" />
          <select
            value={warehouseFilter}
            onChange={(e) => setWarehouseFilter(e.target.value)}
            className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 px-3 py-1.5 text-xs font-bold text-slate-700 dark:text-slate-300 focus:border-[#0090B8] focus:outline-none"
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
          <Calendar size={15} className="text-slate-400" />
          <input
            type="date"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 px-2 py-1 text-xs text-slate-700 dark:text-slate-300"
            title="Start Date"
          />
          <span className="text-slate-400 text-xs">to</span>
          <input
            type="date"
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
            className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 px-2 py-1 text-xs text-slate-700 dark:text-slate-300"
            title="End Date"
          />
        </div>
      </div>

      {/* Report Preview Table */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 px-6 py-4">
          <div>
            <h3 className="text-sm font-black uppercase tracking-wider text-slate-900 dark:text-white">
              {reportData?.title || "Report Preview"}
            </h3>
            <p className="text-xs text-slate-400">
              {rows.length} total records returned
            </p>
          </div>
        </div>

        {loading ? (
          <div className="flex h-64 items-center justify-center">
            <LoadingSpinner size="md" text="Compiling report data..." />
          </div>
        ) : (
          <div className="overflow-x-auto max-h-[550px] custom-scrollbar">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-slate-50 dark:bg-slate-800 text-slate-500 dark:text-slate-400 uppercase font-black tracking-wider shadow-xs">
                <tr>
                  {columns.map((col) => (
                    <th key={col} className="px-6 py-3 whitespace-nowrap">
                      {col}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {rows.length > 0 ? (
                  rows.map((row, idx) => (
                    <tr key={idx} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/40">
                      {columns.map((col) => (
                        <td key={col} className="px-6 py-3 whitespace-nowrap text-slate-700 dark:text-slate-300">
                          {typeof row[col] === "number"
                            ? row[col].toLocaleString("en-IN")
                            : String(row[col] ?? "-")}
                        </td>
                      ))}
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={columns.length || 1} className="px-6 py-12 text-center text-slate-400">
                      No records found for this report and filter criteria.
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

export default WarehouseReports;
