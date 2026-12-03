export const WAREHOUSE_SESSION_KEY = "vms_warehouse_session";

export const WAREHOUSE_CREDENTIALS = {
  EMAIL: "warehouse@vms.com",
  PASSWORD: "Admin@123",
};

/**
 * Check if the warehouse module has an active static login session.
 */
export const isWarehouseAuthenticated = () => {
  if (typeof window === "undefined") return false;
  try {
    const raw = sessionStorage.getItem(WAREHOUSE_SESSION_KEY);
    if (!raw) return false;
    const session = JSON.parse(raw);
    return Boolean(session && session.email === WAREHOUSE_CREDENTIALS.EMAIL);
  } catch {
    return false;
  }
};

/**
 * Get current warehouse session user data.
 */
export const getWarehouseUser = () => {
  if (typeof window === "undefined") return null;
  try {
    const raw = sessionStorage.getItem(WAREHOUSE_SESSION_KEY);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
};

/**
 * Validate credentials strictly on frontend:
 * Email: warehouse@vms.com
 * Password: Admin@123
 */
export const loginWarehouse = (email = "", password = "") => {
  const normalizedEmail = String(email || "").trim().toLowerCase();
  const rawPassword = String(password || "");

  if (
    normalizedEmail === WAREHOUSE_CREDENTIALS.EMAIL &&
    rawPassword === WAREHOUSE_CREDENTIALS.PASSWORD
  ) {
    const session = {
      email: WAREHOUSE_CREDENTIALS.EMAIL,
      name: "Warehouse Admin",
      role: "SUPER_ADMIN", // Full operational capabilities in demo
      isWarehouseUser: true,
      authenticatedAt: new Date().toISOString(),
    };
    sessionStorage.setItem(WAREHOUSE_SESSION_KEY, JSON.stringify(session));
    return { success: true, user: session };
  }

  return {
    success: false,
    error: "Invalid username or password.",
  };
};

/**
 * Clear warehouse static session.
 */
export const logoutWarehouse = () => {
  if (typeof window !== "undefined") {
    sessionStorage.removeItem(WAREHOUSE_SESSION_KEY);
  }
};
