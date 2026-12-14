import React from "react";
import { Navigate } from "react-router-dom";

const WarehouseLogin = () => <Navigate to="/login?role=WAREHOUSE" replace />;

export default WarehouseLogin;
