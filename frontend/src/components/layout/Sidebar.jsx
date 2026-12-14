import {
  Warehouse,
  ChevronLeft,
  ChevronRight,
  X,
  LayoutDashboard,
  Receipt,
  FileBarChart2,
  History,
  Bell,
  Users,
  ShoppingCart,
  PackagePlus,
  GitCompareArrows,
  ClipboardCheck,
  GitCompare,
  Wallet,
} from "lucide-react";

import LogoIcon from "../common/LogoIcon";
import { hasPermission, normalizeRoleKey, PERMISSIONS } from "../../config/permissions";
import { useAuth } from "../../context/AuthContext";
import { useNotifications } from "../../context/NotificationContext";
import { useSidebar } from "../../context/SidebarContext";
import SidebarItem from "./SidebarItem";
import { formatRoleLabel } from "../../utils/displayFormatters";

const WAREHOUSE_NAVIGATION = [
  {
    section: "WAREHOUSE",
    items: [
      {
        title: "Overview",
        icon: LayoutDashboard,
        path: "/warehouse",
        activePaths: ["/warehouse"],
        permission: PERMISSIONS.VIEW_WAREHOUSE,
      },
      {
        title: "Warehouses",
        icon: Warehouse,
        path: "/warehouse/warehouses",
        activePaths: ["/warehouse/warehouses"],
        permission: PERMISSIONS.VIEW_WAREHOUSE,
      },
      {
        title: "Item Master",
        icon: ShoppingCart,
        path: "/warehouse/items",
        activePaths: ["/warehouse/items"],
        permission: PERMISSIONS.VIEW_WAREHOUSE,
      },
      {
        title: "Stock Details",
        icon: ClipboardCheck,
        path: "/warehouse/stock",
        activePaths: ["/warehouse/stock"],
        permission: PERMISSIONS.VIEW_WAREHOUSE,
      },
      {
        title: "Receipt Documents",
        icon: ClipboardCheck,
        path: "/warehouse/receipt-documents",
        activePaths: ["/warehouse/receipt-documents", "/warehouse/receipt-documents/new", "/warehouse/receipt-documents/create"],
        permission: PERMISSIONS.VIEW_RECEIPT_DOCUMENTS,
      },
      {
        title: "Stock Inward",
        icon: Receipt,
        path: "/warehouse/inward",
        activePaths: ["/warehouse/inward"],
        permission: PERMISSIONS.MANAGE_STOCK_INWARD,
      },
      {
        title: "Stock Outward",
        icon: GitCompare,
        path: "/warehouse/outward",
        activePaths: ["/warehouse/outward"],
        permission: PERMISSIONS.MANAGE_STOCK_OUTWARD,
      },
      {
        title: "Transfers",
        icon: Wallet,
        path: "/warehouse/transfers",
        activePaths: ["/warehouse/transfers"],
        permission: PERMISSIONS.CREATE_STOCK_TRANSFER,
      },
      {
        title: "Adjustments",
        icon: Users,
        path: "/warehouse/adjustments",
        activePaths: ["/warehouse/adjustments"],
        permission: PERMISSIONS.REQUEST_STOCK_ADJUSTMENT,
      },
      {
        title: "Movements",
        icon: History,
        path: "/warehouse/movements",
        activePaths: ["/warehouse/movements"],
        permission: PERMISSIONS.VIEW_WAREHOUSE,
      },
      {
        title: "Reports",
        icon: FileBarChart2,
        path: "/warehouse/reports",
        activePaths: ["/warehouse/reports"],
        permission: PERMISSIONS.VIEW_WAREHOUSE_REPORTS,
      },
      {
        title: "Notifications",
        icon: Bell,
        path: "/notifications",
        activePaths: ["/notifications"],
        permission: PERMISSIONS.VIEW_NOTIFICATIONS,
      },
    ],
  },
];

const WAREHOUSE_ACTIVE_PATHS = [
  "/warehouse",
  "/warehouse/warehouses",
  "/warehouse/items",
  "/warehouse/stock",
  "/warehouse/receipt-documents",
  "/warehouse/inward",
  "/warehouse/outward",
  "/warehouse/transfers",
  "/warehouse/adjustments",
  "/warehouse/movements",
  "/warehouse/reports",
];

const SUPER_ADMIN_NAVIGATION = [
  {
    section: "MAIN",
    items: [
      {
        title: "Dashboard",
        icon: LayoutDashboard,
        path: "/dashboard",
        permission: PERMISSIONS.VIEW_DASHBOARD,
      },
    ],
  },
  {
    section: "ADMINISTRATION",
    items: [
      {
        title: "Invoices",
        icon: Receipt,
        path: "/invoices",
        activePaths: ["/invoices"],
        permission: PERMISSIONS.VIEW_INVOICES,
      },
      {
        title: "Receipt Documents",
        icon: ClipboardCheck,
        path: "/receipt-documents",
        activePaths: ["/receipt-documents"],
        permission: PERMISSIONS.VIEW_RECEIPT_DOCUMENTS,
      },
      {
        title: "Three-Way Matching",
        icon: GitCompare,
        path: "/three-way-matching",
        activePaths: ["/three-way-matching"],
        permission: PERMISSIONS.VIEW_THREE_WAY_MATCHING,
      },
      {
        title: "Reports",
        icon: FileBarChart2,
        path: "/super-admin/reports",
        activePaths: [
          "/super-admin/reports",
          "/super-admin/reports/vendors",
          "/super-admin/reports/purchase-orders",
          "/super-admin/reports/invoices",
          "/super-admin/reports/payments",
        ],
        permission: PERMISSIONS.VIEW_VENDOR_REPORTS,
      },
      {
        title: "Audit Logs",
        icon: History,
        path: "/audit-logs",
        activePaths: ["/audit-logs", "/super-admin/audit-logs"],
        permission: PERMISSIONS.VIEW_AUDIT_LOGS,
      },
      {
        title: "Notifications",
        icon: Bell,
        path: "/notifications",
        activePaths: ["/notifications"],
        permission: PERMISSIONS.VIEW_NOTIFICATIONS,
      },
      {
        title: "Users",
        icon: Users,
        path: "/users",
        activePaths: ["/users", "/users/new", "/users/create"],
        permission: PERMISSIONS.MANAGE_USERS,
      },
    ],
  },
  {
    section: "WAREHOUSE",
    items: [
      {
        title: "Warehouse",
        icon: Warehouse,
        path: "/warehouse",
        activePaths: WAREHOUSE_ACTIVE_PATHS,
        permission: PERMISSIONS.VIEW_WAREHOUSE,
      },
    ],
  },
];

const CASE_MANAGER_NAVIGATION = [
  {
    section: "MAIN",
    items: [
      {
        title: "Dashboard",
        icon: LayoutDashboard,
        path: "/dashboard",
        permission: PERMISSIONS.VIEW_DASHBOARD,
      },
    ],
  },
  {
    section: "PROCUREMENT",
    items: [
      {
        title: "Vendors",
        icon: LogoIcon,
        path: "/vendors",
        activePaths: ["/vendors"],
        permission: PERMISSIONS.VIEW_VENDORS,
      },
      {
        title: "Product Request",
        icon: PackagePlus,
        path: "/product-requests",
        activePaths: ["/product-requests"],
        permission: PERMISSIONS.VIEW_PRODUCT_REQUESTS,
      },
      {
        title: "Compare Quotation",
        icon: GitCompareArrows,
        path: "/compare-quotations",
        activePaths: ["/compare-quotations"],
        permission: PERMISSIONS.VIEW_QUOTATION_COMPARISONS,
      },
      {
        title: "Purchase Orders",
        icon: ShoppingCart,
        path: "/purchase-orders",
        activePaths: ["/purchase-orders"],
        permission: PERMISSIONS.VIEW_PURCHASE_ORDERS,
      },
      {
        title: "Receipt Documents",
        icon: ClipboardCheck,
        path: "/receipt-documents",
        activePaths: ["/receipt-documents", "/receipt-documents/new", "/receipt-documents/create"],
        permission: PERMISSIONS.VIEW_RECEIPT_DOCUMENTS,
      },
      {
        title: "Invoices",
        icon: Receipt,
        path: "/invoices",
        activePaths: ["/invoices"],
        permission: PERMISSIONS.VIEW_INVOICES,
      },
      {
        title: "Three-Way Matching",
        icon: GitCompare,
        path: "/three-way-matching",
        activePaths: ["/three-way-matching"],
        permission: PERMISSIONS.VIEW_THREE_WAY_MATCHING,
      },
      {
        title: "Payments",
        icon: Wallet,
        path: "/payments",
        activePaths: ["/payments", "/payment-history"],
        permission: PERMISSIONS.VIEW_PAYMENTS,
      },
      {
        title: "Notifications",
        icon: Bell,
        path: "/notifications",
        activePaths: ["/notifications"],
        permission: PERMISSIONS.VIEW_NOTIFICATIONS,
      },
    ],
  },
];

const TEAM_LEAD_NAVIGATION = [
  {
    section: "MAIN",
    items: [
      {
        title: "Dashboard",
        icon: LayoutDashboard,
        path: "/dashboard",
        permission: PERMISSIONS.VIEW_DASHBOARD,
      },
    ],
  },
  {
    section: "PROCUREMENT",
    items: [
      {
        title: "Payment Approvals",
        icon: Wallet,
        path: "/approvals",
        activePaths: ["/approvals", "/payment-approvals"],
        permission: PERMISSIONS.VIEW_APPROVALS,
      },
      {
        title: "Product Requests",
        icon: PackagePlus,
        path: "/product-requests",
        activePaths: ["/product-requests"],
        permission: PERMISSIONS.VIEW_PRODUCT_REQUESTS,
      },
      {
        title: "Receipt Documents",
        icon: ClipboardCheck,
        path: "/receipt-documents",
        activePaths: ["/receipt-documents"],
        permission: PERMISSIONS.VIEW_RECEIPT_DOCUMENTS,
      },
      {
        title: "Notifications",
        icon: Bell,
        path: "/notifications",
        activePaths: ["/notifications"],
        permission: PERMISSIONS.VIEW_NOTIFICATIONS,
      },
    ],
  },
];

const MANAGER_NAVIGATION = [
  {
    section: "MAIN",
    items: [
      {
        title: "Dashboard",
        icon: LayoutDashboard,
        path: "/dashboard",
        permission: PERMISSIONS.VIEW_DASHBOARD,
      },
    ],
  },
  {
    section: "MANAGEMENT & APPROVALS",
    items: [
      {
        title: "Payment Approvals",
        icon: Wallet,
        path: "/approvals",
        activePaths: ["/approvals", "/payment-approvals"],
        permission: PERMISSIONS.VIEW_APPROVALS,
      },
      {
        title: "Product Requests",
        icon: PackagePlus,
        path: "/product-requests",
        activePaths: ["/product-requests"],
        permission: PERMISSIONS.VIEW_PRODUCT_REQUESTS,
      },
      {
        title: "Receipt Documents",
        icon: ClipboardCheck,
        path: "/receipt-documents",
        activePaths: ["/receipt-documents"],
        permission: PERMISSIONS.VIEW_RECEIPT_DOCUMENTS,
      },
      {
        title: "Notifications",
        icon: Bell,
        path: "/notifications",
        activePaths: ["/notifications"],
        permission: PERMISSIONS.VIEW_NOTIFICATIONS,
      },
    ],
  },
];

const FINANCE_HEAD_NAVIGATION = [
  {
    section: "MAIN",
    items: [
      {
        title: "Dashboard",
        icon: LayoutDashboard,
        path: "/dashboard",
        permission: PERMISSIONS.VIEW_DASHBOARD,
      },
    ],
  },
  {
    section: "FINANCE & VERIFICATION",
    items: [
      {
        title: "Vendors",
        icon: LogoIcon,
        path: "/finance-head/vendors",
        activePaths: ["/finance-head/vendors", "/vendors"],
        permission: PERMISSIONS.VIEW_VENDORS,
      },
      {
        title: "Receipt Documents",
        icon: ClipboardCheck,
        path: "/receipt-documents",
        activePaths: ["/receipt-documents"],
        permission: PERMISSIONS.VIEW_RECEIPT_DOCUMENTS,
      },
      {
        title: "Three-Way Matching",
        icon: GitCompare,
        path: "/three-way-matching",
        activePaths: ["/three-way-matching"],
        permission: PERMISSIONS.VIEW_THREE_WAY_MATCHING,
      },
      {
        title: "Payment Approvals",
        icon: Wallet,
        path: "/approvals",
        activePaths: ["/approvals", "/payment-approvals"],
        permission: PERMISSIONS.VIEW_APPROVALS,
      },
      {
        title: "Payments",
        icon: Wallet,
        path: "/payments",
        activePaths: ["/payments", "/payment-history"],
        permission: PERMISSIONS.VIEW_PAYMENTS,
      },
      {
        title: "Audit Logs",
        icon: History,
        path: "/audit-logs",
        activePaths: ["/audit-logs", "/finance-head/audit-logs"],
        permission: PERMISSIONS.VIEW_AUDIT_LOGS,
      },
      {
        title: "Notifications",
        icon: Bell,
        path: "/notifications",
        activePaths: ["/notifications"],
        permission: PERMISSIONS.VIEW_NOTIFICATIONS,
      },
    ],
  },
];

const ROLE_NAVIGATION_MAP = {
  SUPER_ADMIN: SUPER_ADMIN_NAVIGATION,
  CASE_MANAGER: CASE_MANAGER_NAVIGATION,
  TEAM_LEAD: TEAM_LEAD_NAVIGATION,
  MANAGER: MANAGER_NAVIGATION,
  FINANCE_HEAD: FINANCE_HEAD_NAVIGATION,
  WAREHOUSE: WAREHOUSE_NAVIGATION,
  WAREHOUSE_MANAGER: WAREHOUSE_NAVIGATION,
};

const Sidebar = () => {
  const {
    closeMobileSidebar,
    collapsed,
    mobileOpen,
    toggleSidebar,
  } = useSidebar();
  const { user } = useAuth();
  const { unreadCount } = useNotifications();

  const normalizedRole = normalizeRoleKey(user?.role);
  const activeUser = user;

  const getNavigationSections = () => {
    const roleSections = ROLE_NAVIGATION_MAP[normalizedRole] || [];

    return roleSections
      .map((section) => ({
        ...section,
        items: section.items.filter(
          (item) =>
            (!item.permission || hasPermission(user, item.permission)) &&
            !item.excludedRoles?.includes(user?.role),
        ),
      }))
      .filter((section) => section.items.length > 0);
  };

  const currentNavigation = getNavigationSections();

  const compact = collapsed && !mobileOpen;

  const profileName = activeUser
    ? `${activeUser.first_name ?? ""} ${activeUser.last_name ?? ""}`.trim() || activeUser.name || activeUser.email || "User"
    : "User";
  const notificationBadge = unreadCount > 99 ? "99+" : unreadCount > 0 ? String(unreadCount) : undefined;

  return (
    <>
      {mobileOpen && (
        <button
          aria-label="Close navigation menu"
          className="fixed inset-0 z-40 bg-slate-950/70 backdrop-blur-sm md:hidden animate-in fade-in duration-200"
          onClick={closeMobileSidebar}
          type="button"
        />
      )}

      {/* Animated Shimmering Sidebar Canvas */}
      <aside
        aria-label="Primary navigation"
        className={`
          fixed inset-y-0 left-0 z-50 flex h-full min-h-0 flex-col overflow-hidden animate-sidebar-bg
          text-slate-900 dark:text-white border-r border-sky-200/60 dark:border-slate-800/80 shadow-xl transition-all duration-300 ease-in-out
          md:relative md:z-auto md:h-full md:translate-x-0 md:shadow-none
          ${collapsed ? "md:w-20" : "md:w-64"}
          ${mobileOpen ? "translate-x-0" : "-translate-x-full"}
          w-72 max-w-[85vw] sm:w-64
        `}
      >
        {/* Brand Header with Glow Icon */}
        <div className="flex h-16 shrink-0 items-center justify-between border-b border-sky-200/60 dark:border-slate-800/80 px-4">
          <div
            className={`flex items-center gap-3 overflow-hidden transition-all duration-300 ${compact ? "md:w-0 md:opacity-0" : "opacity-100"
              }`}
          >
            <div className="group relative flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white shadow-md transition-transform hover:scale-105 overflow-hidden">
              <img src="/logo.png" className="h-7 w-7 object-contain" alt="Logo" />
              <span className="absolute -top-0.5 -right-0.5 h-2.5 w-2.5 rounded-full bg-emerald-400 border-2 border-white dark:border-slate-900 animate-pulse" />
            </div>

            <div className="min-w-0 flex flex-col justify-center">
              <h1 className="truncate text-base font-extrabold leading-tight text-slate-900 dark:text-white font-heading tracking-wide">
                VMS Portal
              </h1>
              <p className="truncate text-[11px] font-bold leading-normal text-[#0090B8] dark:text-[#00E5FF]">
                Enterprise Suite
              </p>
            </div>
          </div>

          <button
            aria-label={compact ? "Expand sidebar" : "Collapse sidebar"}
            className="hidden h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white/80 dark:bg-white/10 text-slate-700 dark:text-white transition-all hover:bg-sky-100 dark:hover:bg-white/20 hover:scale-105 md:flex cursor-pointer shadow-2xs"
            onClick={toggleSidebar}
            type="button"
          >
            {compact ? <ChevronRight size={16} /> : <ChevronLeft size={16} />}
          </button>

          <button
            aria-label="Close navigation menu"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white/80 dark:bg-white/10 text-slate-700 dark:text-white transition-all hover:bg-sky-100 dark:hover:bg-white/20 md:hidden cursor-pointer shadow-2xs"
            onClick={closeMobileSidebar}
            type="button"
          >
            <X size={16} />
          </button>
        </div>

        {/* Animated Menu Navigation */}
        <nav className="min-h-0 flex-1 overflow-hidden overflow-y-auto custom-scrollbar px-3 py-4" aria-label="Sidebar menu">
          <div className="space-y-6">
            {currentNavigation.map((section, index) => (
              <section key={section.section || `section-${index}`}>
                {section.section && !compact && (
                  <h2 className="mb-3 px-3.5 text-xs font-black uppercase tracking-[0.2em] text-[#0090B8] dark:text-[#00E5FF] font-heading drop-shadow-2xs">
                    {section.section}
                  </h2>
                )}

                <div className="flex flex-col gap-3">
                  {section.items.map((item) => (
                    <SidebarItem
                      activePaths={item.activePaths}
                      badge={item.path === "/notifications" ? notificationBadge : item.badge}
                      icon={item.icon}
                      key={item.pathByRole?.[user?.role] || item.path}
                      onNavigate={closeMobileSidebar}
                      path={item.pathByRole?.[user?.role] || item.path}
                      title={item.titleByRole?.[user?.role] || item.title}
                    />
                  ))}
                </div>
              </section>
            ))}
          </div>
        </nav>

        {/* Animated Profile Footer with Soft Lift & Glass Card */}
        <div className="shrink-0 border-t border-sky-200/60 dark:border-slate-800/80 p-3 bg-sky-100/40 dark:bg-slate-900/60 backdrop-blur-md">
          {!compact && activeUser && (
            <div className="group flex items-center gap-3 rounded-2xl border border-sky-200/80 dark:border-slate-800 bg-white/90 dark:bg-slate-800/80 p-2.5 shadow-sm transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md hover:border-[#0090B8]/40">
              <div className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-tr from-[#0090B8] to-sky-400 text-white font-extrabold text-sm shadow-md shadow-sky-500/20 group-hover:scale-105 transition-transform">
                {profileName.charAt(0).toUpperCase()}
                <span className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full bg-emerald-400 border-2 border-white dark:border-slate-900" />
              </div>

              <div className="min-w-0 flex-1">
                <h3 className="truncate text-xs font-extrabold text-slate-900 dark:text-white capitalize">
                  {profileName}
                </h3>
                <p className="truncate text-[10px] font-bold text-[#0090B8] dark:text-[#00E5FF] uppercase tracking-wider">
                  {formatRoleLabel(activeUser?.role)}
                </p>
              </div>
            </div>
          )}
        </div>
      </aside>
    </>
  );
};

export default Sidebar;
