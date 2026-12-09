import React from "react";
import { Navigate, Outlet, useLocation } from "react-router-dom";
import { AUTH_STATUS, useAuth } from "../../context/AuthContext";
import { canAccessPath, getRoutePermission } from "../../config/permissions";
import LoadingSpinner from "../../components/common/LoadingSpinner";
import { isWarehouseAuthenticated } from "./warehouseAuth";

const WarehouseProtectedRoute = ({ children }) => {
  const location = useLocation();
  const { user, status, isAuthenticated, bootstrapping } = useAuth();
  const hasStaticAuth = isWarehouseAuthenticated();
  const hasVmsAuth = Boolean(isAuthenticated && user);

  if (!hasStaticAuth && (status === AUTH_STATUS.INITIALIZING || bootstrapping)) {
    return (
      <div className="flex h-screen items-center justify-center">
        <LoadingSpinner size="lg" text="Checking session..." />
      </div>
    );
  }

  if (!hasStaticAuth && !hasVmsAuth) {
    return (
      <Navigate
        to="/warehouse/login"
        state={{ from: location }}
        replace
      />
    );
  }

  if (hasVmsAuth && !hasStaticAuth && !canAccessPath(user, location.pathname)) {
    return (
      <Navigate
        to="/403"
        state={{
          from: location.pathname,
          requiredPermission: getRoutePermission(location.pathname),
          role: user?.role,
        }}
        replace
      />
    );
  }

  return children ? children : <Outlet />;
};

export default WarehouseProtectedRoute;
