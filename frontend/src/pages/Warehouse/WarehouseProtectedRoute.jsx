import React from "react";
import { Navigate, Outlet, useLocation } from "react-router-dom";
import { AUTH_STATUS, useAuth } from "../../context/AuthContext";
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

  return children ? children : <Outlet />;
};

export default WarehouseProtectedRoute;
