import api from "../api/axios";

export const PRODUCT_REQUEST_STATUS_OPTIONS = [
  { value: "", label: "All Statuses" },
  { value: "PENDING_TEAM_LEAD", label: "Pending Team Lead" },
  { value: "PENDING_MANAGER", label: "Pending Manager" },
  { value: "PENDING_FINANCE_HEAD", label: "Pending Finance Head" },
  { value: "CLARIFICATION_REQUIRED", label: "Clarification Required" },
  { value: "ON_HOLD", label: "On Hold" },
  { value: "BLOCKED", label: "Blocked" },
  { value: "APPROVED", label: "Approved" },
  { value: "PARTIALLY_ORDERED", label: "Partially Ordered" },
  { value: "PO_CREATED", label: "PO Created" },
  { value: "REJECTED", label: "Rejected" },
];

export const PRODUCT_REQUEST_PRIORITY_OPTIONS = [
  { value: "", label: "All Priorities" },
  { value: "LOW", label: "Low" },
  { value: "MEDIUM", label: "Medium" },
  { value: "HIGH", label: "High" },
  { value: "URGENT", label: "Urgent" },
];

export const DEPARTMENT_OPTIONS = [
  "IT & Infrastructure",
  "Operations",
  "Procurement",
  "Finance",
  "Administration",
  "Warehouse & Logistics",
  "Engineering",
  "Human Resources",
];

const buildFormData = (data = {}) => {
  const formData = new FormData();
  const fields = [
    "requesterName",
    "requesterEmail",
    "department",
    "productName",
    "productCode",
    "productDescription",
    "unit",
    "quantity",
    "estimatedUnitPrice",
    "currency",
    "priority",
    "requiredDate",
    "businessJustification",
    "remarks",
  ];

  fields.forEach((field) => {
    if (data[field] !== undefined && data[field] !== null && data[field] !== "") {
      formData.append(field, String(data[field]));
    }
  });

  if (Array.isArray(data.attachments)) {
    data.attachments.forEach((file) => {
      if (file instanceof File) {
        formData.append("attachments", file);
      }
    });
  }

  return formData;
};

export const getProductRequests = async (params = {}) => {
  const cleanParams = Object.fromEntries(
    Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== ""),
  );
  const res = await api.get("/v1/product-requests", { params: cleanParams });
  const payload = res.data || {};
  return {
    productRequests: payload.productRequests || payload.data || [],
    summary: payload.summary || { total: 0, pending: 0, approved: 0, rejected: 0, departments: [] },
    total: payload.total ?? 0,
    page: payload.page ?? 1,
    limit: payload.limit ?? 10,
    totalPages: payload.totalPages ?? 1,
  };
};

export const getProductRequestById = async (id) => {
  const res = await api.get(`/v1/product-requests/${id}`);
  return res.data.data;
};

export const createProductRequest = async (data) => {
  const hasFiles = Array.isArray(data.attachments) && data.attachments.some((f) => f instanceof File);
  if (hasFiles) {
    const formData = buildFormData(data);
    const res = await api.post("/v1/product-requests", formData, {
      headers: { "Content-Type": "multipart/form-data" },
    });
    return res.data.data;
  }

  const res = await api.post("/v1/product-requests", data);
  return res.data.data;
};

export const resubmitProductRequest = async (id, data) => {
  const hasFiles = Array.isArray(data.attachments) && data.attachments.some((f) => f instanceof File);
  if (hasFiles) {
    const formData = buildFormData(data);
    const res = await api.put(`/v1/product-requests/${id}/resubmit`, formData, {
      headers: { "Content-Type": "multipart/form-data" },
    });
    return res.data.data;
  }

  const res = await api.put(`/v1/product-requests/${id}/resubmit`, data);
  return res.data.data;
};

export const approveProductRequest = async (id, remarks = "") => {
  const res = await api.post(`/v1/product-requests/${id}/approve`, { remarks });
  return res.data.data;
};

export const rejectProductRequest = async (id, rejectionReason) => {
  const res = await api.post(`/v1/product-requests/${id}/reject`, { rejectionReason });
  return res.data.data;
};

export const requestProductRequestClarification = async (id, remarks) => {
  const res = await api.post(`/v1/product-requests/${id}/clarify`, { remarks });
  return res.data.data;
};

export const holdProductRequest = async (id, reason) => {
  const res = await api.post(`/v1/product-requests/${id}/hold`, { reason });
  return res.data.data;
};

export const blockProductRequest = async (id, reason) => {
  const res = await api.post(`/v1/product-requests/${id}/block`, { reason });
  return res.data.data;
};
