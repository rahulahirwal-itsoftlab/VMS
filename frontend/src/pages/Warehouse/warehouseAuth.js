export const WAREHOUSE_SESSION_KEY = "vms_warehouse_session";

export const isWarehouseAuthenticated = () => false;

export const getWarehouseUser = () => null;

export const loginWarehouse = () => ({
  success: false,
  error: "Static demo authentication has been removed. Sign in via the main VMS login page.",
});

export const logoutWarehouse = () => {
  if (typeof window !== "undefined") {
    sessionStorage.removeItem(WAREHOUSE_SESSION_KEY);
  }
};
