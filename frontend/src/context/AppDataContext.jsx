import { createContext, useContext, useEffect, useState } from "react";
import { AUTH_SESSION_CLEARED_EVENT } from "../services/authSession";

const AppDataContext = createContext();

export const AppDataProvider = ({ children }) => {
  const [vendors, setVendors] = useState([]);
  const [purchaseOrders, setPurchaseOrders] = useState([]);
  const [invoices, setInvoices] = useState([]);
  const [payments, setPayments] = useState([]);

  useEffect(() => {
    const handleSessionCleared = () => {
      setVendors([]);
      setPurchaseOrders([]);
      setInvoices([]);
      setPayments([]);
    };

    window.addEventListener(AUTH_SESSION_CLEARED_EVENT, handleSessionCleared);
    return () => window.removeEventListener(AUTH_SESSION_CLEARED_EVENT, handleSessionCleared);
  }, []);

  const value = {
    vendors,
    setVendors,

    purchaseOrders,
    setPurchaseOrders,

    invoices,
    setInvoices,

    payments,
    setPayments,
  };

  return (
    <AppDataContext.Provider value={value}>
      {children}
    </AppDataContext.Provider>
  );
};

export const useAppData = () => useContext(AppDataContext);
