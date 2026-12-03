import api from '../api/axios';

const warehouseApi = {
  get: (url, config = {}) =>
    api.get(url, {
      ...config,
      __skipAuthRedirect: true,
      __skipAuthClear: true,
      headers: { 'x-warehouse-demo': 'true', ...(config?.headers || {}) },
    }),
  post: (url, data, config = {}) =>
    api.post(url, data, {
      ...config,
      __skipAuthRedirect: true,
      __skipAuthClear: true,
      headers: { 'x-warehouse-demo': 'true', ...(config?.headers || {}) },
    }),
  put: (url, data, config = {}) =>
    api.put(url, data, {
      ...config,
      __skipAuthRedirect: true,
      __skipAuthClear: true,
      headers: { 'x-warehouse-demo': 'true', ...(config?.headers || {}) },
    }),
  delete: (url, config = {}) =>
    api.delete(url, {
      ...config,
      __skipAuthRedirect: true,
      __skipAuthClear: true,
      headers: { 'x-warehouse-demo': 'true', ...(config?.headers || {}) },
    }),
};

// ─── Warehouses ───────────────────────────────────────────────────────────────

export const getWarehouses = async (params = {}) => {
  const res = await warehouseApi.get('/v1/warehouse/warehouses', { params });
  return res.data;
};

export const getWarehouseById = async (id) => {
  const res = await warehouseApi.get(`/v1/warehouse/warehouses/${id}`);
  return res.data.data;
};

export const createWarehouse = async (data) => {
  const res = await warehouseApi.post('/v1/warehouse/warehouses', data);
  return res.data;
};

export const updateWarehouse = async (id, data) => {
  const res = await warehouseApi.put(`/v1/warehouse/warehouses/${id}`, data);
  return res.data;
};

// ─── Item Master ──────────────────────────────────────────────────────────────

export const getItems = async (params = {}) => {
  const res = await warehouseApi.get('/v1/warehouse/items', { params });
  return res.data;
};

export const getItemById = async (id) => {
  const res = await warehouseApi.get(`/v1/warehouse/items/${id}`);
  return res.data.data;
};

export const createItem = async (data) => {
  const res = await warehouseApi.post('/v1/warehouse/items', data);
  return res.data;
};

export const updateItem = async (id, data) => {
  const res = await warehouseApi.put(`/v1/warehouse/items/${id}`, data);
  return res.data;
};

// ─── Stock Inventory ──────────────────────────────────────────────────────────

export const getStocks = async (params = {}) => {
  const res = await warehouseApi.get('/v1/warehouse/stock', { params });
  return res.data;
};

// ─── Stock Inward ─────────────────────────────────────────────────────────────

export const getStockInwards = async (params = {}) => {
  const res = await warehouseApi.get('/v1/warehouse/inward', { params });
  return res.data;
};

export const getStockInwardById = async (id) => {
  const res = await warehouseApi.get(`/v1/warehouse/inward/${id}`);
  return res.data.data;
};

export const createStockInward = async (data) => {
  const res = await warehouseApi.post('/v1/warehouse/inward', data);
  return res.data;
};

// ─── Stock Outward ────────────────────────────────────────────────────────────

export const getStockOutwards = async (params = {}) => {
  const res = await warehouseApi.get('/v1/warehouse/outward', { params });
  return res.data;
};

export const getStockOutwardById = async (id) => {
  const res = await warehouseApi.get(`/v1/warehouse/outward/${id}`);
  return res.data.data;
};

export const createStockOutward = async (data) => {
  const res = await warehouseApi.post('/v1/warehouse/outward', data);
  return res.data;
};

// ─── Stock Transfers ──────────────────────────────────────────────────────────

export const getStockTransfers = async (params = {}) => {
  const res = await warehouseApi.get('/v1/warehouse/transfers', { params });
  return res.data;
};

export const getStockTransferById = async (id) => {
  const res = await warehouseApi.get(`/v1/warehouse/transfers/${id}`);
  return res.data.data;
};

export const createStockTransfer = async (data) => {
  const res = await warehouseApi.post('/v1/warehouse/transfers', data);
  return res.data;
};

export const approveStockTransfer = async (id, data = {}) => {
  const res = await warehouseApi.post(`/v1/warehouse/transfers/${id}/approve`, data);
  return res.data;
};

export const rejectStockTransfer = async (id, data) => {
  const res = await warehouseApi.post(`/v1/warehouse/transfers/${id}/reject`, data);
  return res.data;
};

export const dispatchStockTransfer = async (id, data = {}) => {
  const res = await warehouseApi.post(`/v1/warehouse/transfers/${id}/dispatch`, data);
  return res.data;
};

export const receiveStockTransfer = async (id, data = {}) => {
  const res = await warehouseApi.post(`/v1/warehouse/transfers/${id}/receive`, data);
  return res.data;
};

export const cancelStockTransfer = async (id, data) => {
  const res = await warehouseApi.post(`/v1/warehouse/transfers/${id}/cancel`, data);
  return res.data;
};

// ─── Stock Adjustments ────────────────────────────────────────────────────────

export const getStockAdjustments = async (params = {}) => {
  const res = await warehouseApi.get('/v1/warehouse/adjustments', { params });
  return res.data;
};

export const getStockAdjustmentById = async (id) => {
  const res = await warehouseApi.get(`/v1/warehouse/adjustments/${id}`);
  return res.data.data;
};

export const requestStockAdjustment = async (data) => {
  const res = await warehouseApi.post('/v1/warehouse/adjustments', data);
  return res.data;
};

export const approveStockAdjustment = async (id, data = {}) => {
  const res = await warehouseApi.post(`/v1/warehouse/adjustments/${id}/approve`, data);
  return res.data;
};

export const rejectStockAdjustment = async (id, data) => {
  const res = await warehouseApi.post(`/v1/warehouse/adjustments/${id}/reject`, data);
  return res.data;
};

// ─── Stock Movements ──────────────────────────────────────────────────────────

export const getStockMovements = async (params = {}) => {
  const res = await warehouseApi.get('/v1/warehouse/movements', { params });
  return res.data;
};

// ─── Dashboard Summary ────────────────────────────────────────────────────────

export const getWarehouseDashboardSummary = async () => {
  const res = await warehouseApi.get('/v1/warehouse/dashboard/summary');
  return res.data.data;
};

// ─── Reports ──────────────────────────────────────────────────────────────────

export const getWarehouseReport = async (params = {}) => {
  const res = await warehouseApi.get('/v1/warehouse/reports', { params });
  return res.data;
};

export const exportWarehouseReportXlsx = async (params = {}) => {
  const res = await warehouseApi.get('/v1/warehouse/reports', {
    params: { ...params, format: 'xlsx' },
    responseType: 'blob',
  });

  const blob = new Blob([res.data], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = window.URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute(
    'download',
    `${(params.reportType || 'warehouse').toLowerCase()}_report_${Date.now()}.xlsx`
  );
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.URL.revokeObjectURL(url);
};
