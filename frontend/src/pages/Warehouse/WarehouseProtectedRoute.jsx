import React from "react";
import { Navigate, Outlet, useLocation } from "react-router-dom";
import { AUTH_STATUS, useAuth } from "../../context/AuthContext";
import { PERMISSIONS, canAccessPath, getRoutePermission, hasPermission } from "../../config/permissions";
import LoadingSpinner from "../../components/common/LoadingSpinner";

const WarehouseProtectedRoute = ({ children }) => {
  const location = useLocation();
  const { user, status, isAuthenticated, bootstrapping } = useAuth();
  const hasVmsAuth = Boolean(isAuthenticated && user);

  if (status === AUTH_STATUS.INITIALIZING || bootstrapping) {
    return (
      <div className="flex h-screen items-center justify-center">
        <LoadingSpinner size="lg" text="Checking session..." />
      </div>
    );
  }

  if (!hasVmsAuth) {
    const redirectTarget = encodeURIComponent(`${location.pathname}${location.search}`);
    return (
      <Navigate
        to={`/login?role=WAREHOUSE&redirect=${redirectTarget}`}
        state={{ from: location }}
        replace
      />
    );
  }

  if (!hasPermission(user, PERMISSIONS.VIEW_WAREHOUSE) || !canAccessPath(user, location.pathname)) {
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
