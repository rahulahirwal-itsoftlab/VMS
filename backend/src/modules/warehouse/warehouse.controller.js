import asyncHandler from '../../middleware/asyncHandler.middleware.js';
import warehouseService from './warehouse.service.js';

class WarehouseController {
  // ─── Warehouses ─────────────────────────────────────────────────────────────

  createWarehouse = asyncHandler(async (req, res) => {
    const warehouse = await warehouseService.createWarehouse(req.body, req.user, req);
    res.status(201).json({
      success: true,
      message: 'Warehouse created successfully.',
      data: warehouse,
    });
  });

  updateWarehouse = asyncHandler(async (req, res) => {
    const warehouse = await warehouseService.updateWarehouse(req.params.id, req.body, req.user, req);
    res.status(200).json({
      success: true,
      message: 'Warehouse updated successfully.',
      data: warehouse,
    });
  });

  getWarehouseById = asyncHandler(async (req, res) => {
    const warehouse = await warehouseService.getWarehouseById(req.params.id);
    res.status(200).json({
      success: true,
      data: warehouse,
    });
  });

  listWarehouses = asyncHandler(async (req, res) => {
    const result = await warehouseService.listWarehouses(req.query);
    res.status(200).json({
      success: true,
      ...result,
    });
  });

  // ─── Items ──────────────────────────────────────────────────────────────────

  createItem = asyncHandler(async (req, res) => {
    const item = await warehouseService.createItem(req.body, req.user, req);
    res.status(201).json({
      success: true,
      message: 'Item master created successfully.',
      data: item,
    });
  });

  updateItem = asyncHandler(async (req, res) => {
    const item = await warehouseService.updateItem(req.params.id, req.body, req.user, req);
    res.status(200).json({
      success: true,
      message: 'Item master updated successfully.',
      data: item,
    });
  });

  getItemById = asyncHandler(async (req, res) => {
    const item = await warehouseService.getItemById(req.params.id);
    res.status(200).json({
      success: true,
      data: item,
    });
  });

  listItems = asyncHandler(async (req, res) => {
    const result = await warehouseService.listItems(req.query);
    res.status(200).json({
      success: true,
      ...result,
    });
  });

  // ─── Stocks ─────────────────────────────────────────────────────────────────

  listStocks = asyncHandler(async (req, res) => {
    const result = await warehouseService.listStocks(req.query);
    res.status(200).json({
      success: true,
      ...result,
    });
  });

  // ─── Stock Inward ───────────────────────────────────────────────────────────

  createStockInward = asyncHandler(async (req, res) => {
    const inward = await warehouseService.createStockInward(req.body, req.user, req);
    res.status(201).json({
      success: true,
      message: 'Stock inward recorded and inventory updated successfully.',
      data: inward,
    });
  });

  getStockInwardById = asyncHandler(async (req, res) => {
    const inward = await warehouseService.getStockInwardById(req.params.id);
    res.status(200).json({
      success: true,
      data: inward,
    });
  });

  listStockInwards = asyncHandler(async (req, res) => {
    const result = await warehouseService.listStockInwards(req.query);
    res.status(200).json({
      success: true,
      ...result,
    });
  });

  // ─── Stock Outward ──────────────────────────────────────────────────────────

  createStockOutward = asyncHandler(async (req, res) => {
    const outward = await warehouseService.createStockOutward(req.body, req.user, req);
    res.status(201).json({
      success: true,
      message: 'Stock outward issued and inventory deducted successfully.',
      data: outward,
    });
  });

  getStockOutwardById = asyncHandler(async (req, res) => {
    const outward = await warehouseService.getStockOutwardById(req.params.id);
    res.status(200).json({
      success: true,
      data: outward,
    });
  });

  listStockOutwards = asyncHandler(async (req, res) => {
    const result = await warehouseService.listStockOutwards(req.query);
    res.status(200).json({
      success: true,
      ...result,
    });
  });

  // ─── Stock Transfers ────────────────────────────────────────────────────────

  createStockTransfer = asyncHandler(async (req, res) => {
    const transfer = await warehouseService.createStockTransfer(req.body, req.user, req);
    res.status(201).json({
      success: true,
      message: 'Stock transfer request submitted successfully.',
      data: transfer,
    });
  });

  approveStockTransfer = asyncHandler(async (req, res) => {
    const transfer = await warehouseService.approveStockTransfer(req.params.id, req.body, req.user, req);
    res.status(200).json({
      success: true,
      message: 'Stock transfer approved and stock reserved.',
      data: transfer,
    });
  });

  rejectStockTransfer = asyncHandler(async (req, res) => {
    const transfer = await warehouseService.rejectStockTransfer(req.params.id, req.body, req.user, req);
    res.status(200).json({
      success: true,
      message: 'Stock transfer request rejected.',
      data: transfer,
    });
  });

  dispatchStockTransfer = asyncHandler(async (req, res) => {
    const transfer = await warehouseService.dispatchStockTransfer(req.params.id, req.body, req.user, req);
    res.status(200).json({
      success: true,
      message: 'Stock transfer dispatched, stock marked in-transit.',
      data: transfer,
    });
  });

  receiveStockTransfer = asyncHandler(async (req, res) => {
    const transfer = await warehouseService.receiveStockTransfer(req.params.id, req.body, req.user, req);
    res.status(200).json({
      success: true,
      message: 'Stock transfer receipt confirmed and destination stock updated.',
      data: transfer,
    });
  });

  cancelStockTransfer = asyncHandler(async (req, res) => {
    const transfer = await warehouseService.cancelStockTransfer(req.params.id, req.body, req.user, req);
    res.status(200).json({
      success: true,
      message: 'Stock transfer cancelled and reservations released.',
      data: transfer,
    });
  });

  getStockTransferById = asyncHandler(async (req, res) => {
    const transfer = await warehouseService.getStockTransferById(req.params.id);
    res.status(200).json({
      success: true,
      data: transfer,
    });
  });

  listStockTransfers = asyncHandler(async (req, res) => {
    const result = await warehouseService.listStockTransfers(req.query);
    res.status(200).json({
      success: true,
      ...result,
    });
  });

  // ─── Stock Adjustments ──────────────────────────────────────────────────────

  requestStockAdjustment = asyncHandler(async (req, res) => {
    const adjustment = await warehouseService.requestStockAdjustment(req.body, req.user, req);
    res.status(201).json({
      success: true,
      message: 'Stock adjustment requested successfully.',
      data: adjustment,
    });
  });

  approveStockAdjustment = asyncHandler(async (req, res) => {
    const adjustment = await warehouseService.approveStockAdjustment(req.params.id, req.body, req.user, req);
    res.status(200).json({
      success: true,
      message: 'Stock adjustment approved and stock adjusted.',
      data: adjustment,
    });
  });

  rejectStockAdjustment = asyncHandler(async (req, res) => {
    const adjustment = await warehouseService.rejectStockAdjustment(req.params.id, req.body, req.user, req);
    res.status(200).json({
      success: true,
      message: 'Stock adjustment rejected.',
      data: adjustment,
    });
  });

  getStockAdjustmentById = asyncHandler(async (req, res) => {
    const adjustment = await warehouseService.getStockAdjustmentById(req.params.id);
    res.status(200).json({
      success: true,
      data: adjustment,
    });
  });

  listStockAdjustments = asyncHandler(async (req, res) => {
    const result = await warehouseService.listStockAdjustments(req.query);
    res.status(200).json({
      success: true,
      ...result,
    });
  });

  // ─── Stock Movements ────────────────────────────────────────────────────────

  listStockMovements = asyncHandler(async (req, res) => {
    const result = await warehouseService.listStockMovements(req.query);
    res.status(200).json({
      success: true,
      ...result,
    });
  });

  // ─── Dashboard Summary ──────────────────────────────────────────────────────

  getDashboardSummary = asyncHandler(async (_req, res) => {
    const result = await warehouseService.getDashboardSummary();
    res.status(200).json({
      success: true,
      data: result,
    });
  });

  // ─── Reports ────────────────────────────────────────────────────────────────

  generateReport = asyncHandler(async (req, res) => {
    const result = await warehouseService.generateReport(req.query, req.user, req);
    if (result.buffer) {
      res.setHeader('Content-Type', result.contentType);
      res.setHeader('Content-Disposition', `attachment; filename="${result.filename}"`);
      return res.status(200).send(result.buffer);
    }
    res.status(200).json({
      success: true,
      ...result,
    });
  });
}

export default new WarehouseController();
