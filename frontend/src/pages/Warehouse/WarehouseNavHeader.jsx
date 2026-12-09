import React from "react";
import { NavLink, useNavigate } from "react-router-dom";
import {
  LayoutDashboard,
  Warehouse as WarehouseIcon,
  Package,
  Boxes,
  ArrowDownLeft,
  ArrowUpRight,
  ArrowLeftRight,
  Sliders,
  History,
  FileSpreadsheet,
  LogOut,
  ClipboardCheck,
} from "lucide-react";
import { useAuth } from "../../context/AuthContext";
import { hasPermission, PERMISSIONS } from "../../config/permissions";
import { isWarehouseAuthenticated, logoutWarehouse } from "./warehouseAuth";
import { toast } from "sonner";

const WAREHOUSE_TABS = [
  {
    title: "Overview",
    path: "/warehouse",
    icon: LayoutDashboard,
    permission: PERMISSIONS.VIEW_WAREHOUSE,
    exact: true,
  },
  {
    title: "Warehouses",
    path: "/warehouse/warehouses",
    icon: WarehouseIcon,
    permission: PERMISSIONS.VIEW_WAREHOUSE,
  },
  {
    title: "Items",
    path: "/warehouse/items",
    icon: Package,
    permission: PERMISSIONS.VIEW_WAREHOUSE,
  },
  {
    title: "Stock Inventory",
    path: "/warehouse/stock",
    icon: Boxes,
    permission: PERMISSIONS.VIEW_WAREHOUSE,
  },
  {
    title: "Receipt Documents",
    path: "/warehouse/receipt-documents",
    icon: ClipboardCheck,
    permission: PERMISSIONS.VIEW_WAREHOUSE,
  },
  {
    title: "Inward",
    path: "/warehouse/inward",
    icon: ArrowDownLeft,
    permission: PERMISSIONS.MANAGE_STOCK_INWARD,
  },
  {
    title: "Outward",
    path: "/warehouse/outward",
    icon: ArrowUpRight,
    permission: PERMISSIONS.MANAGE_STOCK_OUTWARD,
  },
  {
    title: "Transfers",
    path: "/warehouse/transfers",
    icon: ArrowLeftRight,
    permission: PERMISSIONS.CREATE_STOCK_TRANSFER,
  },
  {
    title: "Adjustments",
    path: "/warehouse/adjustments",
    icon: Sliders,
    permission: PERMISSIONS.REQUEST_STOCK_ADJUSTMENT,
  },
  {
    title: "Movements",
    path: "/warehouse/movements",
    icon: History,
    permission: PERMISSIONS.VIEW_WAREHOUSE,
  },
  {
    title: "Reports",
    path: "/warehouse/reports",
    icon: FileSpreadsheet,
    permission: PERMISSIONS.VIEW_WAREHOUSE_REPORTS,
  },
];

const WarehouseNavHeader = ({ title, subtitle, action }) => {
  const { user } = useAuth();
  const navigate = useNavigate();
  const isStatic = isWarehouseAuthenticated();

  const visibleTabs = WAREHOUSE_TABS.filter((tab) =>
    isStatic || !tab.permission || hasPermission(user, tab.permission)
  );

  const handleLogout = () => {
    logoutWarehouse();
    toast.success("Logged out from Warehouse Management");
    navigate("/warehouse/login", { replace: true });
  };

  return (
    <div className="mb-6 space-y-4">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-black tracking-tight text-slate-900 dark:text-white">
            {title || "Warehouse Management"}
          </h1>
          {subtitle && (
            <p className="mt-1 text-sm font-medium text-slate-500 dark:text-slate-400">
              {subtitle}
            </p>
          )}
        </div>
        <div className="flex items-center gap-3">
          {isStatic && (
            <div className="flex items-center gap-2 rounded-xl border border-sky-200 dark:border-slate-700 bg-sky-50 dark:bg-slate-800/80 px-3 py-1.5 shadow-2xs">
              <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                warehouse@vms.com
              </span>
              <button
                type="button"
                onClick={handleLogout}
                className="ml-2 flex items-center gap-1.5 rounded-lg bg-red-50 dark:bg-red-950/40 px-2.5 py-1 text-xs font-bold text-red-600 dark:text-red-400 hover:bg-red-100 dark:hover:bg-red-900/60 transition cursor-pointer"
                title="Logout from Warehouse"
              >
                <LogOut size={13} />
                <span>Logout</span>
              </button>
            </div>
          )}
          {action}
        </div>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-1.5 overflow-x-auto border-b border-slate-200 dark:border-slate-800 pb-2 custom-scrollbar">
        {visibleTabs.map((tab) => {
          const Icon = tab.icon;
          return (
            <NavLink
              key={tab.path}
              to={tab.path}
              end={tab.exact}
              className={({ isActive }) => `
                flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-bold transition-all whitespace-nowrap
                ${
                  isActive
                    ? "bg-[#0090B8] text-white shadow-sm shadow-[#0090B8]/30 font-extrabold"
                    : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white"
                }
              `}
            >
              <Icon size={15} />
              <span>{tab.title}</span>
            </NavLink>
          );
        })}
      </div>
    </div>
  );
};

export default WarehouseNavHeader;
