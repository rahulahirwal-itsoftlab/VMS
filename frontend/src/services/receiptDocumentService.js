import api from '../api/axios';
import { isWarehouseAuthenticated } from '../pages/Warehouse/warehouseAuth';

const getReceiptHeaders = () => {
  const hasJwt = Boolean(
    localStorage.getItem('vms_access_token') || sessionStorage.getItem('vms_access_token'),
  );
  if (!hasJwt && isWarehouseAuthenticated()) {
    return { 'x-warehouse-demo': 'true' };
  }
  return {};
};

const requestConfig = (config = {}) => {
  const demoHeaders = getReceiptHeaders();
  const isDemo = Boolean(demoHeaders['x-warehouse-demo']);
  return {
    ...config,
    ...(isDemo ? { __skipAuthRedirect: true, __skipAuthClear: true } : {}),
    headers: {
      ...demoHeaders,
      ...(config?.headers || {}),
    },
  };
};

export const RECEIPT_STATUS_OPTIONS = [
  { value: 'DRAFT', label: 'Draft' },
  { value: 'SUBMITTED', label: 'Submitted' },
  { value: 'PENDING_VERIFICATION', label: 'Pending Verification' },
  { value: 'UNDER_REVIEW', label: 'Under Review' },
  { value: 'ON_HOLD', label: 'On Hold' },
  { value: 'PARTIALLY_ACCEPTED', label: 'Partially Accepted' },
  { value: 'ACCEPTED', label: 'Accepted' },
  { value: 'REJECTED', label: 'Rejected' },
  { value: 'RETURNED_FOR_CORRECTION', label: 'Returned for Correction' },
  { value: 'CANCELLED', label: 'Cancelled' },
];

export const GOODS_CONDITION_OPTIONS = [
  { value: 'GOOD_CONDITION', label: 'Good Condition' },
  { value: 'DAMAGED', label: 'Damaged' },
  { value: 'DEFECTIVE', label: 'Defective' },
  { value: 'INCOMPLETE', label: 'Incomplete' },
  { value: 'OTHER', label: 'Other' },
];

export const ATTACHMENT_CATEGORY_OPTIONS = [
  { value: 'DELIVERY_CHALLAN', label: 'Delivery Challan (PDF / Image)' },
  { value: 'GRN', label: 'Goods Receipt Note (GRN)' },
  { value: 'VENDOR_INVOICE_COPY', label: 'Vendor Invoice Copy' },
  { value: 'QUALITY_INSPECTION_REPORT', label: 'Quality Inspection Report' },
  { value: 'GOODS_PHOTOGRAPH', label: 'Goods Photograph (Accepted / Damaged)' },
  { value: 'SUPPORTING_DOCUMENT', label: 'Supporting Document' },
];

export const getReceiptDocuments = async (params = {}) => {
  const cleanParams = Object.fromEntries(
    Object.entries(params).filter(([, v]) => v !== '' && v !== null && v !== undefined),
  );
  const res = await api.get(
    '/v1/receipt-documents',
    requestConfig({ params: cleanParams }),
  );
  return res.data?.data || res.data;
};

export const getReceiptDocumentById = async (id) => {
  const res = await api.get(`/v1/receipt-documents/${id}`, requestConfig());
  return res.data?.data || res.data;
};

export const getEligiblePurchaseOrders = async (search = '') => {
  const res = await api.get(
    '/v1/receipt-documents/eligible-purchase-orders',
    requestConfig({ params: search ? { search } : {} }),
  );
  return res.data?.data || [];
};

export const getPurchaseOrderReceivingContext = async (poId, excludeReceiptId = null) => {
  const res = await api.get(
    `/v1/receipt-documents/purchase-orders/${poId}/context`,
    requestConfig({ params: excludeReceiptId ? { excludeReceiptId } : {} }),
  );
  return res.data?.data;
};

export const getReceiptApprovalConfig = async () => {
  const res = await api.get('/v1/receipt-documents/approval-config', requestConfig());
  return res.data?.data;
};

export const createReceiptDocument = async (payload) => {
  const res = await api.post('/v1/receipt-documents', payload, requestConfig());
  return res.data?.data;
};

export const updateReceiptDocument = async (id, payload) => {
  const res = await api.put(`/v1/receipt-documents/${id}`, payload, requestConfig());
  return res.data?.data;
};

export const uploadReceiptAttachments = async (id, category, files = []) => {
  const formData = new FormData();
  formData.append('category', category);
  for (const file of files) {
    formData.append('files', file);
  }
  const res = await api.post(
    `/v1/receipt-documents/${id}/attachments`,
    formData,
    requestConfig({ headers: { 'Content-Type': 'multipart/form-data' } }),
  );
  return res.data?.data;
};

export const deleteReceiptAttachment = async (id, attachmentId) => {
  const res = await api.delete(
    `/v1/receipt-documents/${id}/attachments/${attachmentId}`,
    requestConfig(),
  );
  return res.data;
};

export const fetchReceiptAttachmentBlob = async (id, attachmentId, inline = true) => {
  const res = await api.get(
    `/v1/receipt-documents/${id}/attachments/${attachmentId}`,
    requestConfig({
      params: { inline: inline ? 'true' : 'false' },
      responseType: 'blob',
    }),
  );
  return res.data;
};

export const submitReceiptDocument = async (id) => {
  const res = await api.post(`/v1/receipt-documents/${id}/submit`, {}, requestConfig());
  return res.data?.data;
};

export const startReceiptReview = async (id) => {
  const res = await api.post(`/v1/receipt-documents/${id}/start-review`, {}, requestConfig());
  return res.data?.data;
};

export const approveReceiptDocument = async (id, payload) => {
  const res = await api.post(`/v1/receipt-documents/${id}/approve`, payload, requestConfig());
  return res.data?.data;
};

export const rejectReceiptDocument = async (id, payload) => {
  const res = await api.post(`/v1/receipt-documents/${id}/reject`, payload, requestConfig());
  return res.data?.data;
};

export const holdReceiptDocument = async (id, payload) => {
  const res = await api.post(`/v1/receipt-documents/${id}/hold`, payload, requestConfig());
  return res.data?.data;
};

export const returnReceiptDocument = async (id, payload) => {
  const res = await api.post(`/v1/receipt-documents/${id}/return`, payload, requestConfig());
  return res.data?.data;
};

export const cancelReceiptDocument = async (id, payload) => {
  const res = await api.post(`/v1/receipt-documents/${id}/cancel`, payload, requestConfig());
  return res.data?.data;
};

export const retryReceiptInventoryPosting = async (id) => {
  const res = await api.post(
    `/v1/receipt-documents/${id}/retry-inventory`,
    {},
    requestConfig(),
  );
  return res.data?.data;
};

export const getReceiptInvoiceComparison = async (id) => {
  const res = await api.get(
    `/v1/receipt-documents/${id}/invoice-comparison`,
    requestConfig(),
  );
  return res.data?.data;
};
