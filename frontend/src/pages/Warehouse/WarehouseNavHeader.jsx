import React from "react";
import { useAuth } from "../../context/AuthContext";
import { formatRoleLabel } from "../../utils/displayFormatters";

const WarehouseNavHeader = ({ title, subtitle, actions }) => {
  const { user } = useAuth();
  const roleLabel = formatRoleLabel(user?.role);

  return (
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4 mb-6">
      <div>
        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="text-2xl font-extrabold text-slate-900 dark:text-white tracking-tight font-heading">
            {title || "Warehouse Management"}
          </h1>
          {roleLabel && (
            <span className="inline-flex items-center rounded-full border border-[#0090B8]/30 bg-[#0090B8]/10 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider text-[#007799] dark:text-[#00E5FF]">
              {roleLabel}
            </span>
          )}
        </div>
        {subtitle && (
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">{subtitle}</p>
        )}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>}
    </div>
  );
};

export default WarehouseNavHeader;
