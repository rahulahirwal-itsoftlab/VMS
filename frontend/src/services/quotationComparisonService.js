import api from "../api/axios";

export const COMPARISON_STATUS_OPTIONS = [
  { value: "", label: "All Status" },
  { value: "DRAFT", label: "Draft" },
  { value: "PENDING_TEAM_LEAD", label: "Pending Team Lead" },
  { value: "PENDING_MANAGER", label: "Pending Manager" },
  { value: "PENDING_FINANCE_HEAD", label: "Pending Finance Head" },
  { value: "PENDING_APPROVAL", label: "All Pending Approval" },
  { value: "UNDER_REVIEW", label: "Under Review" },
  { value: "ON_HOLD", label: "On Hold" },
  { value: "RETURNED_FOR_CORRECTION", label: "Returned for Correction" },
  { value: "APPROVED", label: "Approved" },
  { value: "REJECTED", label: "Rejected" },
  { value: "PO_GENERATED", label: "PO Generated" },
  { value: "CANCELLED", label: "Cancelled" },
];

export const QUOTATION_MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024;

export const getQuotationApprovalConfig = async () => {
  const res = await api.get("/v1/quotation-comparisons/approval-config");
  return res.data?.data || null;
};

export const getNextQuotationNumber = async () => {
  const res = await api.get("/v1/quotation-comparisons/next-quotation-number");
  return res.data?.data?.quotationNumber || "";
};

export const getQuotationComparisons = async (params = {}) => {
  const cleanParams = Object.fromEntries(
    Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== ""),
  );
  const res = await api.get("/v1/quotation-comparisons", { params: cleanParams });
  const payload = res.data || {};
  return {
    comparisons: payload.comparisons || payload.data || [],
    summary: payload.summary || {
      total: 0,
      draft: 0,
      pendingApproval: 0,
      approved: 0,
      rejected: 0,
      departments: [],
    },
    total: payload.total ?? 0,
    page: payload.page ?? 1,
    limit: payload.limit ?? 10,
    totalPages: payload.totalPages ?? 1,
  };
};

export const getQuotationComparisonById = async (id) => {
  const res = await api.get(`/v1/quotation-comparisons/${id}`);
  return res.data?.data;
};

export const createQuotationComparison = async (data) => {
  const res = await api.post("/v1/quotation-comparisons", data);
  return res.data?.data;
};

export const updateQuotationComparison = async (id, data) => {
  const res = await api.put(`/v1/quotation-comparisons/${id}`, data);
  return res.data?.data;
};

export const saveVendorQuotation = async (comparisonId, data, quotationId = null) => {
  const formData = new FormData();
  const scalarFields = [
    "vendorId",
    "quotationNumber",
    "quotationDate",
    "validUntil",
    "paymentTerms",
    "deliveryTimeline",
    "deliveryDays",
    "warranty",
    "warrantyMonths",
    "remarks",
    "currency",
  ];

  scalarFields.forEach((field) => {
    const val = data[field];
    if (val !== undefined && val !== null && val !== "") {
      formData.append(field, String(val));
    }
  });

  formData.append("items", JSON.stringify(data.items || []));

  if (data.quotationPdf instanceof File) {
    formData.append("quotationPdf", data.quotationPdf);
  }

  const endpoint = quotationId
    ? `/v1/quotation-comparisons/${comparisonId}/quotations/${quotationId}`
    : `/v1/quotation-comparisons/${comparisonId}/quotations`;

  const method = quotationId ? "put" : "post";
  const res = await api[method](endpoint, formData, {
    headers: { "Content-Type": "multipart/form-data" },
  });
  return res.data?.data;
};

export const deleteVendorQuotation = async (comparisonId, quotationId) => {
  const res = await api.delete(`/v1/quotation-comparisons/${comparisonId}/quotations/${quotationId}`);
  return res.data?.data;
};

export const saveVendorRecommendation = async (comparisonId, data) => {
  const formData = new FormData();
  formData.append("recommendedVendorId", data.recommendedVendorId);
  formData.append("recommendedQuotationId", data.recommendedQuotationId);
  formData.append("selectionReason", data.selectionReason);
  if (data.comparisonRemarks !== undefined && data.comparisonRemarks !== null) {
    formData.append("comparisonRemarks", data.comparisonRemarks);
  }
  if (Array.isArray(data.supportingDocuments)) {
    data.supportingDocuments.forEach((file) => {
      if (file instanceof File) {
        formData.append("supportingDocuments", file);
      }
    });
  }

  const res = await api.post(`/v1/quotation-comparisons/${comparisonId}/recommend`, formData, {
    headers: { "Content-Type": "multipart/form-data" },
  });
  return res.data?.data;
};

export const submitQuotationComparison = async (comparisonId, remarks = "") => {
  const res = await api.post(`/v1/quotation-comparisons/${comparisonId}/submit`, { remarks });
  return res.data?.data;
};

export const startQuotationReview = async (comparisonId) => {
  const res = await api.post(`/v1/quotation-comparisons/${comparisonId}/review`);
  return res.data?.data;
};

export const approveQuotationComparison = async (comparisonId, remarks = "") => {
  const res = await api.post(`/v1/quotation-comparisons/${comparisonId}/approve`, { remarks });
  return res.data?.data;
};

export const rejectQuotationComparison = async (comparisonId, rejectionReason) => {
  const res = await api.post(`/v1/quotation-comparisons/${comparisonId}/reject`, { rejectionReason });
  return res.data?.data;
};

export const holdQuotationComparison = async (comparisonId, holdReason) => {
  const res = await api.post(`/v1/quotation-comparisons/${comparisonId}/hold`, { holdReason });
  return res.data?.data;
};

export const returnQuotationComparison = async (comparisonId, returnReason) => {
  const res = await api.post(`/v1/quotation-comparisons/${comparisonId}/return`, { returnReason });
  return res.data?.data;
};

export const cancelQuotationComparison = async (comparisonId, remarks = "") => {
  const res = await api.post(`/v1/quotation-comparisons/${comparisonId}/cancel`, { remarks });
  return res.data?.data;
};

export const generatePoFromComparison = async (comparisonId, payload = {}) => {
  const res = await api.post(`/v1/quotation-comparisons/${comparisonId}/generate-po`, payload);
  return res.data?.data;
};

export const fetchProtectedDocumentBlob = async (apiPath) => {
  const res = await api.get(apiPath, { responseType: "blob" });
  return res.data;
};

export const downloadProtectedDocument = async (apiPath, fallbackName = "quotation.pdf") => {
  const blob = await fetchProtectedDocumentBlob(apiPath);
  const blobUrl = window.URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = blobUrl;
  link.download = fallbackName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => window.URL.revokeObjectURL(blobUrl), 1000);
};
