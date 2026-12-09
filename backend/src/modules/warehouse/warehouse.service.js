import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import warehouseRepository from './warehouse.repository.js';
import notificationRepository from '../notifications/notification.repository.js';
import {
  STOCK_STATUS,
  INWARD_STATUS,
  OUTWARD_STATUS,
  TRANSFER_STATUS,
  ADJUSTMENT_STATUS,
  MOVEMENT_TYPE,
  REPORT_TYPES,
} from './warehouse.constants.js';
import { ROLES } from '../../zodSchema/index.js';
import {
  actorDisplayName,
  createAuditEntry,
  createAuditEntrySafely,
} from '../../utils/audit-helper.js';
import XLSX from 'xlsx';

// ─── Sequence Generators ──────────────────────────────────────────────────────

const generateSequenceNumber = (prefix) => {
  const now = new Date();
  const dateStr = now.toISOString().slice(0, 10).replace(/-/g, '');
  const randomSuffix = Math.floor(1000 + Math.random() * 9000);
  return `${prefix}-${dateStr}-${randomSuffix}`;
};

// ─── Helper: Stock Status Recalculation ────────────────────────────────────────

const calculateStockStatus = (totalQty, availableQty, reorderLevel, damagedQty = 0) => {
  const total = Number(totalQty);
  const available = Number(availableQty);
  const reorder = Number(reorderLevel || 0);
  const damaged = Number(damagedQty || 0);

  if (total <= 0) return STOCK_STATUS.OUT_OF_STOCK;
  if (damaged > 0 && available <= 0) return STOCK_STATUS.DAMAGED;
  if (available <= reorder) return STOCK_STATUS.LOW_STOCK;
  return STOCK_STATUS.IN_STOCK;
};

class WarehouseService {
  // ─── 1. Warehouse Master CRUD ───────────────────────────────────────────────

  async createWarehouse(payload, user, req) {
    let code = payload.code?.trim().toUpperCase();
    if (!code) {
      code = `WH-${Math.floor(1000 + Math.random() * 9000)}`;
    }

    const existing = await warehouseRepository.findWarehouseByCode(code);
    if (existing) {
      throw new ApiError(409, `Warehouse with code "${code}" already exists.`);
    }

    const warehouse = await warehouseRepository.createWarehouse({
      code,
      name: payload.name.trim(),
      address: payload.address,
      city: payload.city,
      state: payload.state,
      country: payload.country || 'India',
      zip_code: payload.zip_code,
      contact_person: payload.contact_person,
      contact_email: payload.contact_email,
      contact_phone: payload.contact_phone,
      status: payload.status || 'ACTIVE',
    });

    await createAuditEntrySafely(prisma, {
      entityType: 'warehouse',
      entityId: warehouse.id,
      action: 'warehouse_created',
      toStatus: warehouse.status,
      user,
      remarks: `Warehouse ${warehouse.name} (${warehouse.code}) created.`,
      newValue: {
        ...warehouse,
        warehouseId: warehouse.id,
        warehouseName: warehouse.name,
        warehouseCode: warehouse.code,
        referenceNumber: warehouse.code,
      },
      req,
    });

    return warehouse;
  }

  async updateWarehouse(id, payload, user, req) {
    const existing = await warehouseRepository.findWarehouseById(id);
    if (!existing) {
      throw new ApiError(404, 'Warehouse not found.');
    }

    if (payload.code && payload.code.toUpperCase() !== existing.code) {
      const codeDuplicate = await warehouseRepository.findWarehouseByCode(payload.code.toUpperCase());
      if (codeDuplicate && codeDuplicate.id !== id) {
        throw new ApiError(409, `Warehouse code "${payload.code}" is already in use.`);
      }
    }

    const updated = await warehouseRepository.updateWarehouse(id, {
      ...(payload.code && { code: payload.code.trim().toUpperCase() }),
      ...(payload.name && { name: payload.name.trim() }),
      ...(payload.address !== undefined && { address: payload.address }),
      ...(payload.city !== undefined && { city: payload.city }),
      ...(payload.state !== undefined && { state: payload.state }),
      ...(payload.country !== undefined && { country: payload.country }),
      ...(payload.zip_code !== undefined && { zip_code: payload.zip_code }),
      ...(payload.contact_person !== undefined && { contact_person: payload.contact_person }),
      ...(payload.contact_email !== undefined && { contact_email: payload.contact_email }),
      ...(payload.contact_phone !== undefined && { contact_phone: payload.contact_phone }),
      ...(payload.status && { status: payload.status }),
    });

    await createAuditEntrySafely(prisma, {
      entityType: 'warehouse',
      entityId: id,
      action: 'warehouse_updated',
      fromStatus: existing.status,
      toStatus: updated.status,
      user,
      remarks: `Warehouse ${updated.name} (${updated.code}) updated.`,
      oldValue: {
        ...existing,
        warehouseId: existing.id,
        warehouseName: existing.name,
        warehouseCode: existing.code,
      },
      newValue: {
        ...updated,
        warehouseId: updated.id,
        warehouseName: updated.name,
        warehouseCode: updated.code,
        referenceNumber: updated.code,
      },
      req,
    });

    return updated;
  }

  async getWarehouseById(id) {
    const warehouse = await warehouseRepository.findWarehouseById(id);
    if (!warehouse) {
      throw new ApiError(404, 'Warehouse not found.');
    }
    return warehouse;
  }

  async listWarehouses(query = {}) {
    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.min(200, Math.max(1, Number(query.limit) || 20));
    const skip = (page - 1) * limit;

    const where = {
      ...(query.status && { status: query.status }),
      ...(query.search && {
        OR: [
          { name: { contains: query.search, mode: 'insensitive' } },
          { code: { contains: query.search, mode: 'insensitive' } },
          { city: { contains: query.search, mode: 'insensitive' } },
          { state: { contains: query.search, mode: 'insensitive' } },
          { address: { contains: query.search, mode: 'insensitive' } },
          { contact_person: { contains: query.search, mode: 'insensitive' } },
        ],
      }),
    };

    const { warehouses, total } = await warehouseRepository.findWarehouses({
      where,
      skip,
      take: limit,
      orderBy: { [query.sortBy || 'created_at']: query.sortOrder || 'desc' },
    });

    const formattedWarehouses = warehouses.map((w) => ({
      ...w,
      location: [w.city, w.state].filter(Boolean).join(', ') || w.address || '',
    }));

    return {
      warehouses: formattedWarehouses,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit) || 1,
    };
  }

  // ─── 2. Item Master CRUD ────────────────────────────────────────────────────

  async createItem(payload, user, req) {
    let item_code = payload.item_code?.trim().toUpperCase();
    if (!item_code) {
      item_code = `SKU-${Math.floor(1000 + Math.random() * 9000)}`;
    }

    const existing = await warehouseRepository.findItemByCode(item_code);
    if (existing) {
      throw new ApiError(409, `Item with SKU/code "${item_code}" already exists.`);
    }

    const item = await warehouseRepository.createItem({
      item_code,
      item_name: payload.item_name.trim(),
      category: payload.category.trim(),
      description: payload.description,
      uom: payload.uom || 'PCS',
      minimum_stock_level: payload.minimum_stock_level || 0,
      reorder_level: payload.reorder_level || 0,
      unit_price: payload.unit_price || 0,
      status: payload.status || 'ACTIVE',
    });

    await createAuditEntrySafely(prisma, {
      entityType: 'inventory_item',
      entityId: item.id,
      action: 'item_created',
      toStatus: item.status,
      user,
      remarks: `Inventory item ${item.item_name} (${item.item_code}) created.`,
      newValue: {
        ...item,
        itemId: item.id,
        itemCode: item.item_code,
        sku: item.item_code,
        itemName: item.item_name,
        referenceNumber: item.item_code,
      },
      req,
    });

    return item;
  }

  async updateItem(id, payload, user, req) {
    const existing = await warehouseRepository.findItemById(id);
    if (!existing) {
      throw new ApiError(404, 'Item not found.');
    }

    if (payload.item_code && payload.item_code.toUpperCase() !== existing.item_code) {
      const codeDuplicate = await warehouseRepository.findItemByCode(payload.item_code.toUpperCase());
      if (codeDuplicate && codeDuplicate.id !== id) {
        throw new ApiError(409, `Item code "${payload.item_code}" is already in use.`);
      }
    }

    const updated = await warehouseRepository.updateItem(id, {
      ...(payload.item_code && { item_code: payload.item_code.trim().toUpperCase() }),
      ...(payload.item_name && { item_name: payload.item_name.trim() }),
      ...(payload.category && { category: payload.category.trim() }),
      ...(payload.description !== undefined && { description: payload.description }),
      ...(payload.uom && { uom: payload.uom }),
      ...(payload.minimum_stock_level !== undefined && { minimum_stock_level: payload.minimum_stock_level }),
      ...(payload.reorder_level !== undefined && { reorder_level: payload.reorder_level }),
      ...(payload.unit_price !== undefined && { unit_price: payload.unit_price }),
      ...(payload.status && { status: payload.status }),
    });

    await createAuditEntrySafely(prisma, {
      entityType: 'inventory_item',
      entityId: id,
      action: 'item_updated',
      fromStatus: existing.status,
      toStatus: updated.status,
      user,
      remarks: `Inventory item ${updated.item_name} (${updated.item_code}) updated.`,
      oldValue: {
        ...existing,
        itemId: existing.id,
        itemCode: existing.item_code,
        sku: existing.item_code,
        itemName: existing.item_name,
      },
      newValue: {
        ...updated,
        itemId: updated.id,
        itemCode: updated.item_code,
        sku: updated.item_code,
        itemName: updated.item_name,
        referenceNumber: updated.item_code,
      },
      req,
    });

    return updated;
  }

  async getItemById(id) {
    const item = await warehouseRepository.findItemById(id);
    if (!item) {
      throw new ApiError(404, 'Item not found.');
    }
    return item;
  }

  async listItems(query = {}) {
    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.min(200, Math.max(1, Number(query.limit) || 20));
    const skip = (page - 1) * limit;

    const where = {
      ...(query.status && { status: query.status }),
      ...(query.category && { category: query.category }),
      ...(query.search && {
        OR: [
          { item_name: { contains: query.search, mode: 'insensitive' } },
          { item_code: { contains: query.search, mode: 'insensitive' } },
          { category: { contains: query.search, mode: 'insensitive' } },
          { description: { contains: query.search, mode: 'insensitive' } },
        ],
      }),
    };

    const { items, total } = await warehouseRepository.findItems({
      where,
      skip,
      take: limit,
      orderBy: { [query.sortBy || 'created_at']: query.sortOrder || 'desc' },
    });

    // Calculate aggregated inventory across all warehouses for each item
    const formattedItems = items.map((item) => {
      let totalStock = 0;
      let totalAvailable = 0;
      let totalReserved = 0;
      let totalInTransit = 0;
      let totalDamaged = 0;

      for (const st of item.warehouse_stocks || []) {
        totalStock += Number(st.total_quantity || 0);
        totalAvailable += Number(st.available_quantity || 0);
        totalReserved += Number(st.reserved_quantity || 0);
        totalInTransit += Number(st.in_transit_quantity || 0);
        totalDamaged += Number(st.damaged_quantity || 0);
      }

      return {
        ...item,
        totalStock,
        totalAvailable,
        totalReserved,
        totalInTransit,
        totalDamaged,
      };
    });

    return {
      items: formattedItems,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit) || 1,
    };
  }

  // ─── 3. Stock Details / Inventory ───────────────────────────────────────────

  async listStocks(query = {}) {
    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.min(200, Math.max(1, Number(query.limit) || 20));
    const skip = (page - 1) * limit;

    const where = {
      ...(query.warehouse_id && { warehouse_id: query.warehouse_id }),
      ...(query.status && { status: query.status }),
      ...(query.category && {
        item: {
          category: query.category,
        },
      }),
      ...(query.search && {
        OR: [
          { item: { item_name: { contains: query.search, mode: 'insensitive' } } },
          { item: { item_code: { contains: query.search, mode: 'insensitive' } } },
          { warehouse: { name: { contains: query.search, mode: 'insensitive' } } },
          { warehouse: { code: { contains: query.search, mode: 'insensitive' } } },
        ],
      }),
    };

    const { stocks, total } = await warehouseRepository.findStocks({
      where,
      skip,
      take: limit,
      orderBy: { [query.sortBy || 'updated_at']: query.sortOrder || 'desc' },
    });

    return {
      stocks,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit) || 1,
    };
  }

  // ─── 4. Stock Inward ────────────────────────────────────────────────────────

  async createStockInward(payload, user, req) {
    const warehouse = await warehouseRepository.findWarehouseById(payload.warehouse_id);
    if (!warehouse) {
      throw new ApiError(404, 'Destination warehouse not found.');
    }
    if (warehouse.status !== 'ACTIVE') {
      throw new ApiError(400, 'Cannot receive stock into an inactive warehouse.');
    }

    // Duplicate check for GRN
    if (payload.goods_receipt_note_id) {
      const existingInwardForGrn = await warehouseRepository.findInwardByGrnId(payload.goods_receipt_note_id);
      if (existingInwardForGrn) {
        throw new ApiError(
          409,
          `Stock has already been inwarded for this GRN (Inward Ref: ${existingInwardForGrn.inward_number}). Duplicate stock increase is strictly prevented.`
        );
      }
    }

    const inwardNumber = generateSequenceNumber('INW');

    // Execute atomic transaction for inward & stock updates & movements
    const result = await prisma.$transaction(async (tx) => {
      // 1. Create Stock Inward header & items
      const stockInward = await tx.stockInward.create({
        data: {
          inward_number: inwardNumber,
          warehouse_id: payload.warehouse_id,
          vendor_id: payload.vendor_id || null,
          purchase_order_id: payload.purchase_order_id || null,
          goods_receipt_note_id: payload.goods_receipt_note_id || null,
          received_date: payload.received_date || new Date(),
          status: INWARD_STATUS.CONFIRMED,
          received_condition: payload.received_condition || 'GOOD',
          remarks: payload.remarks || null,
          document_url: payload.document_url || null,
          created_by_id: user?.id || null,
          verified_by_id: user?.id || null,
          items: {
            create: payload.items.map((it) => ({
              item_id: it.item_id,
              quantity: it.quantity,
              unit_price: it.unit_price || null,
              batch_number: it.batch_number || null,
              expiry_date: it.expiry_date || null,
              remarks: it.remarks || null,
            })),
          },
        },
        include: {
          warehouse: true,
          items: {
            include: { item: true },
          },
        },
      });

      // 2. Process each item: update stock & log movement
      const stockChanges = [];
      for (const inwardItem of stockInward.items) {
        const itemQty = Number(inwardItem.quantity);
        const itemRecord = inwardItem.item;

        // Upsert stock record
        const currentStock = await tx.warehouseStock.findUnique({
          where: {
            warehouse_id_item_id: {
              warehouse_id: payload.warehouse_id,
              item_id: inwardItem.item_id,
            },
          },
        });

        const openingStock = currentStock ? Number(currentStock.total_quantity) : 0;
        const newTotalQty = openingStock + itemQty;
        const newAvailableQty = (currentStock ? Number(currentStock.available_quantity) : 0) + itemQty;
        const newStatus = calculateStockStatus(
          newTotalQty,
          newAvailableQty,
          itemRecord.reorder_level,
          currentStock ? currentStock.damaged_quantity : 0
        );
        const movementNumber = generateSequenceNumber('MOV');

        await tx.warehouseStock.upsert({
          where: {
            warehouse_id_item_id: {
              warehouse_id: payload.warehouse_id,
              item_id: inwardItem.item_id,
            },
          },
          create: {
            warehouse_id: payload.warehouse_id,
            item_id: inwardItem.item_id,
            total_quantity: newTotalQty,
            available_quantity: newAvailableQty,
            reserved_quantity: 0,
            in_transit_quantity: 0,
            damaged_quantity: 0,
            status: newStatus,
          },
          update: {
            total_quantity: newTotalQty,
            available_quantity: newAvailableQty,
            status: newStatus,
          },
        });

        // Create immutable StockMovement
        await tx.stockMovement.create({
          data: {
            movement_number: movementNumber,
            item_id: inwardItem.item_id,
            warehouse_id: payload.warehouse_id,
            movement_type: MOVEMENT_TYPE.STOCK_INWARD,
            opening_stock: openingStock,
            quantity_in: itemQty,
            quantity_out: 0,
            closing_stock: newTotalQty,
            reference_type: 'STOCK_INWARD',
            reference_id: stockInward.id,
            reference_number: stockInward.inward_number,
            performed_by_id: user?.id || null,
            transaction_date: stockInward.received_date,
            remarks: `Inward receipt ${stockInward.inward_number}`,
          },
        });

        stockChanges.push({
          itemId: inwardItem.item_id,
          itemCode: itemRecord?.item_code || null,
          sku: itemRecord?.item_code || null,
          itemName: itemRecord?.item_name || 'Item',
          inwardQuantity: itemQty,
          previousStock: openingStock,
          changeQuantity: itemQty,
          updatedStock: newTotalQty,
          unitPrice: inwardItem.unit_price !== null ? Number(inwardItem.unit_price) : null,
          movementNumber,
        });
      }

      let linkedGrn = null;
      if (stockInward.goods_receipt_note_id && typeof tx.goodsReceiptNote?.findUnique === 'function') {
        linkedGrn = await tx.goodsReceiptNote.findUnique({
          where: { id: stockInward.goods_receipt_note_id },
          select: {
            id: true,
            grn_number: true,
            purchase_order_id: true,
            vendor_name: true,
            purchase_order: { select: { po_number: true } },
          },
        });
      }

      await createAuditEntry(tx, {
        entityType: 'stock_inward',
        entityId: stockInward.id,
        action: 'stock_inward_created',
        toStatus: stockInward.status,
        user,
        remarks: `Stock inward ${stockInward.inward_number} confirmed at ${stockInward.warehouse?.name || warehouse.name} with ${stockChanges.length} item(s).`,
        oldValue: {
          warehouseId: stockInward.warehouse_id,
          warehouseName: stockInward.warehouse?.name || warehouse.name,
          stockChanges: stockChanges.map((c) => ({ itemName: c.itemName, sku: c.sku, previousStock: c.previousStock })),
        },
        newValue: {
          inwardNumber: stockInward.inward_number,
          referenceNumber: stockInward.inward_number,
          warehouseId: stockInward.warehouse_id,
          warehouseName: stockInward.warehouse?.name || warehouse.name,
          warehouseCode: stockInward.warehouse?.code || warehouse.code,
          linkedGrnId: stockInward.goods_receipt_note_id || null,
          linkedGrnNumber: linkedGrn?.grn_number || null,
          purchaseOrderId: stockInward.purchase_order_id || linkedGrn?.purchase_order_id || null,
          poNumber: linkedGrn?.purchase_order?.po_number || null,
          vendorName: linkedGrn?.vendor_name || null,
          status: stockInward.status,
          stockChanges,
          items: stockChanges,
          itemCount: stockChanges.length,
        },
        req,
      });

      return stockInward;
    });

    return result;
  }

  async getStockInwardById(id) {
    const inward = await warehouseRepository.findInwardById(id);
    if (!inward) {
      throw new ApiError(404, 'Stock inward record not found.');
    }
    return inward;
  }

  async listStockInwards(query = {}) {
    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.min(200, Math.max(1, Number(query.limit) || 20));
    const skip = (page - 1) * limit;

    const where = {
      ...(query.warehouse_id && { warehouse_id: query.warehouse_id }),
      ...(query.search && {
        OR: [
          { inward_number: { contains: query.search, mode: 'insensitive' } },
          { remarks: { contains: query.search, mode: 'insensitive' } },
          { vendor: { name: { contains: query.search, mode: 'insensitive' } } },
          { purchase_order: { po_number: { contains: query.search, mode: 'insensitive' } } },
          { grn: { grn_number: { contains: query.search, mode: 'insensitive' } } },
        ],
      }),
      ...((query.startDate || query.endDate) && {
        received_date: {
          ...(query.startDate && { gte: new Date(query.startDate) }),
          ...(query.endDate && { lte: new Date(query.endDate) }),
        },
      }),
    };

    const { inwards, total } = await warehouseRepository.findInwards({
      where,
      skip,
      take: limit,
      orderBy: { [query.sortBy || 'received_date']: query.sortOrder || 'desc' },
    });

    return {
      inwards,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit) || 1,
    };
  }

  // ─── 5. Stock Outward ───────────────────────────────────────────────────────

  async createStockOutward(payload, user, req) {
    const warehouse = await warehouseRepository.findWarehouseById(payload.warehouse_id);
    if (!warehouse) {
      throw new ApiError(404, 'Warehouse not found.');
    }

    const outwardNumber = generateSequenceNumber('OUT');

    const result = await prisma.$transaction(async (tx) => {
      // 1. Validate available stock for each item first (prevent negative stock!)
      for (const item of payload.items) {
        const stock = await tx.warehouseStock.findUnique({
          where: {
            warehouse_id_item_id: {
              warehouse_id: payload.warehouse_id,
              item_id: item.item_id,
            },
          },
          include: { item: true },
        });

        const available = stock ? Number(stock.available_quantity) : 0;
        const requested = Number(item.quantity);

        if (!stock || available < requested) {
          const itemName = stock?.item?.item_name || 'Item';
          throw new ApiError(
            400,
            `Insufficient available stock for "${itemName}". Available: ${available}, Requested: ${requested}. Negative stock is strictly prevented.`
          );
        }
      }

      // 2. Create Stock Outward record
      const stockOutward = await tx.stockOutward.create({
        data: {
          outward_number: outwardNumber,
          warehouse_id: payload.warehouse_id,
          issue_date: payload.issue_date || new Date(),
          receiving_department: payload.receiving_department || null,
          receiving_person: payload.receiving_person || null,
          purpose: payload.purpose || 'INTERNAL_USE',
          status: OUTWARD_STATUS.COMPLETED,
          remarks: payload.remarks || null,
          created_by_id: user?.id || null,
          items: {
            create: payload.items.map((it) => ({
              item_id: it.item_id,
              quantity: it.quantity,
              remarks: it.remarks || null,
            })),
          },
        },
        include: {
          warehouse: true,
          items: {
            include: { item: true },
          },
        },
      });

      // 3. Deduct stock and log movement
      const stockChanges = [];
      for (const outwardItem of stockOutward.items) {
        const itemQty = Number(outwardItem.quantity);
        const itemRecord = outwardItem.item;

        const currentStock = await tx.warehouseStock.findUnique({
          where: {
            warehouse_id_item_id: {
              warehouse_id: payload.warehouse_id,
              item_id: outwardItem.item_id,
            },
          },
        });

        const openingStock = Number(currentStock.total_quantity);
        const newTotalQty = openingStock - itemQty;
        const newAvailableQty = Number(currentStock.available_quantity) - itemQty;
        const newStatus = calculateStockStatus(
          newTotalQty,
          newAvailableQty,
          itemRecord.reorder_level,
          currentStock.damaged_quantity
        );
        const movementNumber = generateSequenceNumber('MOV');

        await tx.warehouseStock.update({
          where: { id: currentStock.id },
          data: {
            total_quantity: newTotalQty,
            available_quantity: newAvailableQty,
            status: newStatus,
          },
        });

        await tx.stockMovement.create({
          data: {
            movement_number: movementNumber,
            item_id: outwardItem.item_id,
            warehouse_id: payload.warehouse_id,
            movement_type: MOVEMENT_TYPE.STOCK_OUTWARD,
            opening_stock: openingStock,
            quantity_in: 0,
            quantity_out: itemQty,
            closing_stock: newTotalQty,
            reference_type: 'STOCK_OUTWARD',
            reference_id: stockOutward.id,
            reference_number: stockOutward.outward_number,
            performed_by_id: user?.id || null,
            transaction_date: stockOutward.issue_date,
            remarks: `Outward issue ${stockOutward.outward_number}`,
          },
        });

        stockChanges.push({
          itemId: outwardItem.item_id,
          itemCode: itemRecord?.item_code || null,
          sku: itemRecord?.item_code || null,
          itemName: itemRecord?.item_name || 'Item',
          issuedQuantity: itemQty,
          previousStock: openingStock,
          changeQuantity: -itemQty,
          updatedStock: newTotalQty,
          movementNumber,
        });
      }

      await createAuditEntry(tx, {
        entityType: 'stock_outward',
        entityId: stockOutward.id,
        action: 'stock_outward_created',
        toStatus: stockOutward.status,
        user,
        remarks: `Stock outward ${stockOutward.outward_number} issued from ${stockOutward.warehouse?.name || 'Warehouse'} (${stockChanges.length} item(s)).`,
        oldValue: {
          warehouseId: stockOutward.warehouse_id,
          warehouseName: stockOutward.warehouse?.name || null,
          stockChanges: stockChanges.map((c) => ({ itemName: c.itemName, sku: c.sku, previousStock: c.previousStock })),
        },
        newValue: {
          outwardNumber: stockOutward.outward_number,
          referenceNumber: stockOutward.outward_number,
          warehouseId: stockOutward.warehouse_id,
          warehouseName: stockOutward.warehouse?.name || null,
          warehouseCode: stockOutward.warehouse?.code || null,
          receivingDepartment: stockOutward.receiving_department || null,
          receivingPerson: stockOutward.receiving_person || null,
          purpose: stockOutward.purpose || null,
          reason: stockOutward.remarks || stockOutward.purpose || null,
          status: stockOutward.status,
          stockChanges,
          items: stockChanges,
          itemCount: stockChanges.length,
        },
        req,
      });

      return stockOutward;
    });

    return result;
  }

  async getStockOutwardById(id) {
    const outward = await warehouseRepository.findOutwardById(id);
    if (!outward) {
      throw new ApiError(404, 'Stock outward record not found.');
    }
    return outward;
  }

  async listStockOutwards(query = {}) {
    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.min(200, Math.max(1, Number(query.limit) || 20));
    const skip = (page - 1) * limit;

    const where = {
      ...(query.warehouse_id && { warehouse_id: query.warehouse_id }),
      ...(query.search && {
        OR: [
          { outward_number: { contains: query.search, mode: 'insensitive' } },
          { receiving_department: { contains: query.search, mode: 'insensitive' } },
          { receiving_person: { contains: query.search, mode: 'insensitive' } },
          { remarks: { contains: query.search, mode: 'insensitive' } },
        ],
      }),
      ...((query.startDate || query.endDate) && {
        issue_date: {
          ...(query.startDate && { gte: new Date(query.startDate) }),
          ...(query.endDate && { lte: new Date(query.endDate) }),
        },
      }),
    };

    const { outwards, total } = await warehouseRepository.findOutwards({
      where,
      skip,
      take: limit,
      orderBy: { [query.sortBy || 'issue_date']: query.sortOrder || 'desc' },
    });

    return {
      outwards,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit) || 1,
    };
  }

  // ─── 6. Stock Transfers Lifecycle ───────────────────────────────────────────

  async createStockTransfer(payload, user, req) {
    if (payload.source_warehouse_id === payload.destination_warehouse_id) {
      throw new ApiError(400, 'Source and destination warehouses cannot be the same.');
    }

    const [source, destination] = await Promise.all([
      warehouseRepository.findWarehouseById(payload.source_warehouse_id),
      warehouseRepository.findWarehouseById(payload.destination_warehouse_id),
    ]);

    if (!source || !destination) {
      throw new ApiError(404, 'Source or destination warehouse not found.');
    }

    const transferNumber = generateSequenceNumber('TRF');

    const transfer = await warehouseRepository.createTransfer({
      transfer_number: transferNumber,
      source_warehouse_id: payload.source_warehouse_id,
      destination_warehouse_id: payload.destination_warehouse_id,
      required_date: payload.required_date || null,
      reason: payload.reason || null,
      remarks: payload.remarks || null,
      status: TRANSFER_STATUS.PENDING_APPROVAL,
      created_by_id: user?.id || null,
      items: {
        create: payload.items.map((it) => ({
          item_id: it.item_id,
          requested_quantity: it.requested_quantity,
          remarks: it.remarks || null,
        })),
      },
      history: {
        create: {
          action: 'SUBMITTED',
          from_status: null,
          to_status: TRANSFER_STATUS.PENDING_APPROVAL,
          performed_by_id: user?.id || null,
          remarks: payload.remarks || 'Transfer request submitted for approval.',
        },
      },
    });

    await createAuditEntrySafely(prisma, {
      entityType: 'stock_transfer',
      entityId: transfer.id,
      action: 'stock_transfer_requested',
      toStatus: transfer.status,
      user,
      remarks: `Stock transfer ${transfer.transfer_number} requested from ${source.name} to ${destination.name}.`,
      newValue: {
        transferNumber: transfer.transfer_number,
        referenceNumber: transfer.transfer_number,
        warehouseId: source.id,
        warehouseName: source.name,
        sourceWarehouseId: source.id,
        sourceWarehouseName: source.name,
        sourceWarehouseCode: source.code,
        destinationWarehouseId: destination.id,
        destinationWarehouseName: destination.name,
        destinationWarehouseCode: destination.code,
        reason: payload.reason || null,
        status: transfer.status,
        items: (transfer.items || []).map((it) => ({
          itemId: it.item_id,
          itemCode: it.item?.item_code || null,
          sku: it.item?.item_code || null,
          itemName: it.item?.item_name || 'Item',
          requestedQuantity: Number(it.requested_quantity),
        })),
      },
      req,
    });

    return transfer;
  }

  async approveStockTransfer(id, payload, user, req) {
    const transfer = await warehouseRepository.findTransferById(id);
    if (!transfer) {
      throw new ApiError(404, 'Stock transfer not found.');
    }

    if (transfer.status !== TRANSFER_STATUS.PENDING_APPROVAL && transfer.status !== TRANSFER_STATUS.DRAFT) {
      throw new ApiError(400, `Cannot approve transfer in "${transfer.status}" status.`);
    }

    // Role check & self-approval guard
    if (transfer.created_by_id === user.id) {
      throw new ApiError(403, 'Tiered approval violation: You cannot approve your own stock transfer request.');
    }

    const result = await prisma.$transaction(async (tx) => {
      const stockChanges = [];
      // Check stock availability and reserve items
      for (const item of transfer.items) {
        const approvedQty = payload.approved_items?.find((p) => p.item_id === item.item_id)?.approved_quantity ?? item.requested_quantity;
        const approvedNum = Number(approvedQty);

        const stock = await tx.warehouseStock.findUnique({
          where: {
            warehouse_id_item_id: {
              warehouse_id: transfer.source_warehouse_id,
              item_id: item.item_id,
            },
          },
          include: { item: true },
        });

        const available = stock ? Number(stock.available_quantity) : 0;
        if (!stock || available < approvedNum) {
          const itemName = stock?.item?.item_name || 'Item';
          throw new ApiError(
            400,
            `Cannot approve transfer: Insufficient available stock for "${itemName}". Available: ${available}, Required: ${approvedNum}.`
          );
        }

        // Reserve stock at source
        const newReserved = Number(stock.reserved_quantity) + approvedNum;
        const newAvailable = available - approvedNum;

        await tx.warehouseStock.update({
          where: { id: stock.id },
          data: {
            reserved_quantity: newReserved,
            available_quantity: newAvailable,
          },
        });

        // Update transfer item approved_quantity
        await tx.stockTransferItem.update({
          where: { id: item.id },
          data: { approved_quantity: approvedNum },
        });

        // Log StockMovement (reservation)
        const movementNumber = generateSequenceNumber('MOV');
        await tx.stockMovement.create({
          data: {
            movement_number: movementNumber,
            item_id: item.item_id,
            warehouse_id: transfer.source_warehouse_id,
            movement_type: MOVEMENT_TYPE.STOCK_RESERVATION,
            opening_stock: Number(stock.total_quantity),
            quantity_in: 0,
            quantity_out: approvedNum,
            closing_stock: Number(stock.total_quantity),
            reference_type: 'STOCK_TRANSFER',
            reference_id: transfer.id,
            reference_number: transfer.transfer_number,
            performed_by_id: user?.id || null,
            remarks: `Stock reserved for transfer ${transfer.transfer_number}`,
          },
        });

        stockChanges.push({
          itemId: item.item_id,
          itemCode: stock?.item?.item_code || null,
          sku: stock?.item?.item_code || null,
          itemName: stock?.item?.item_name || 'Item',
          approvedQuantity: approvedNum,
          previousStock: available,
          changeQuantity: -approvedNum,
          updatedStock: newAvailable,
          movementNumber,
        });
      }

      // Update transfer status
      const updated = await tx.stockTransfer.update({
        where: { id },
        data: {
          status: TRANSFER_STATUS.APPROVED,
          approved_by_id: user.id,
        },
        include: {
          source_warehouse: true,
          destination_warehouse: true,
          items: { include: { item: true } },
          history: true,
        },
      });

      await tx.stockTransferHistory.create({
        data: {
          stock_transfer_id: id,
          action: 'APPROVED',
          from_status: transfer.status,
          to_status: TRANSFER_STATUS.APPROVED,
          performed_by_id: user.id,
          remarks: payload.remarks || 'Transfer approved and stock reserved.',
        },
      });

      await createAuditEntry(tx, {
        entityType: 'stock_transfer',
        entityId: id,
        action: 'stock_transfer_approved',
        fromStatus: transfer.status,
        toStatus: TRANSFER_STATUS.APPROVED,
        user,
        remarks: `Stock transfer ${transfer.transfer_number} approved by ${actorDisplayName(user)} (${user.role}) from ${updated.source_warehouse?.name || 'Source'} to ${updated.destination_warehouse?.name || 'Destination'}.`,
        oldValue: { status: transfer.status, transferNumber: transfer.transfer_number },
        newValue: {
          transferNumber: transfer.transfer_number,
          referenceNumber: transfer.transfer_number,
          warehouseId: updated.source_warehouse_id,
          warehouseName: updated.source_warehouse?.name || null,
          sourceWarehouseId: updated.source_warehouse_id,
          sourceWarehouseName: updated.source_warehouse?.name || null,
          destinationWarehouseId: updated.destination_warehouse_id,
          destinationWarehouseName: updated.destination_warehouse?.name || null,
          approverName: actorDisplayName(user),
          approverRole: user.role,
          reason: payload.remarks || transfer.reason || null,
          status: TRANSFER_STATUS.APPROVED,
          stockChanges,
          items: stockChanges,
        },
        req,
      });

      return updated;
    });

    return result;
  }

  async rejectStockTransfer(id, payload, user, req) {
    const transfer = await warehouseRepository.findTransferById(id);
    if (!transfer) {
      throw new ApiError(404, 'Stock transfer not found.');
    }

    if (transfer.status !== TRANSFER_STATUS.PENDING_APPROVAL) {
      throw new ApiError(400, `Cannot reject transfer in "${transfer.status}" status.`);
    }

    if (transfer.created_by_id === user.id) {
      throw new ApiError(403, 'Tiered approval violation: You cannot reject your own stock transfer request.');
    }

    const updated = await warehouseRepository.updateTransfer(id, {
      status: TRANSFER_STATUS.REJECTED,
      rejection_reason: payload.rejection_reason,
    });

    await warehouseRepository.addTransferHistory({
      stock_transfer_id: id,
      action: 'REJECTED',
      from_status: transfer.status,
      to_status: TRANSFER_STATUS.REJECTED,
      performed_by_id: user.id,
      remarks: payload.rejection_reason,
    });

    await createAuditEntrySafely(prisma, {
      entityType: 'stock_transfer',
      entityId: id,
      action: 'stock_transfer_rejected',
      fromStatus: transfer.status,
      toStatus: TRANSFER_STATUS.REJECTED,
      user,
      remarks: `Stock transfer ${transfer.transfer_number} rejected by ${actorDisplayName(user)} (${user.role}). Reason: ${payload.rejection_reason}`,
      oldValue: { status: transfer.status, transferNumber: transfer.transfer_number },
      newValue: {
        transferNumber: transfer.transfer_number,
        referenceNumber: transfer.transfer_number,
        warehouseId: transfer.source_warehouse_id,
        warehouseName: transfer.source_warehouse?.name || null,
        sourceWarehouseId: transfer.source_warehouse_id,
        sourceWarehouseName: transfer.source_warehouse?.name || null,
        destinationWarehouseId: transfer.destination_warehouse_id,
        destinationWarehouseName: transfer.destination_warehouse?.name || null,
        reason: payload.rejection_reason,
        approverName: actorDisplayName(user),
        approverRole: user.role,
        status: TRANSFER_STATUS.REJECTED,
      },
      req,
    });

    return updated;
  }

  async dispatchStockTransfer(id, payload, user, req) {
    const transfer = await warehouseRepository.findTransferById(id);
    if (!transfer) {
      throw new ApiError(404, 'Stock transfer not found.');
    }

    if (transfer.status !== TRANSFER_STATUS.APPROVED) {
      throw new ApiError(400, `Cannot dispatch transfer in "${transfer.status}" status. It must be APPROVED first.`);
    }

    const result = await prisma.$transaction(async (tx) => {
      const stockChanges = [];
      for (const item of transfer.items) {
        const dispatchQty = payload.dispatched_items?.find((p) => p.item_id === item.item_id)?.dispatched_quantity ?? item.approved_quantity;
        const dispatchNum = Number(dispatchQty);

        // Deduct from source warehouse physical stock & reservation
        const sourceStock = await tx.warehouseStock.findUnique({
          where: {
            warehouse_id_item_id: {
              warehouse_id: transfer.source_warehouse_id,
              item_id: item.item_id,
            },
          },
          include: { item: true },
        });

        const newSourceTotal = Number(sourceStock.total_quantity) - dispatchNum;
        const newSourceReserved = Math.max(0, Number(sourceStock.reserved_quantity) - dispatchNum);
        const sourceStatus = calculateStockStatus(
          newSourceTotal,
          sourceStock.available_quantity,
          sourceStock.item.reorder_level,
          sourceStock.damaged_quantity
        );

        await tx.warehouseStock.update({
          where: { id: sourceStock.id },
          data: {
            total_quantity: newSourceTotal,
            reserved_quantity: newSourceReserved,
            status: sourceStatus,
          },
        });

        // Add to destination in-transit quantity
        const destStock = await tx.warehouseStock.findUnique({
          where: {
            warehouse_id_item_id: {
              warehouse_id: transfer.destination_warehouse_id,
              item_id: item.item_id,
            },
          },
        });

        if (destStock) {
          await tx.warehouseStock.update({
            where: { id: destStock.id },
            data: {
              in_transit_quantity: Number(destStock.in_transit_quantity) + dispatchNum,
            },
          });
        } else {
          await tx.warehouseStock.create({
            data: {
              warehouse_id: transfer.destination_warehouse_id,
              item_id: item.item_id,
              total_quantity: 0,
              available_quantity: 0,
              reserved_quantity: 0,
              in_transit_quantity: dispatchNum,
              damaged_quantity: 0,
              status: STOCK_STATUS.OUT_OF_STOCK,
            },
          });
        }

        await tx.stockTransferItem.update({
          where: { id: item.id },
          data: { dispatched_quantity: dispatchNum },
        });

        // Stock movement: transfer out at source
        const movementNumber = generateSequenceNumber('MOV');
        const openingSourceTotal = Number(sourceStock.total_quantity);
        await tx.stockMovement.create({
          data: {
            movement_number: movementNumber,
            item_id: item.item_id,
            warehouse_id: transfer.source_warehouse_id,
            movement_type: MOVEMENT_TYPE.STOCK_TRANSFER_OUT,
            opening_stock: openingSourceTotal,
            quantity_in: 0,
            quantity_out: dispatchNum,
            closing_stock: newSourceTotal,
            reference_type: 'STOCK_TRANSFER',
            reference_id: transfer.id,
            reference_number: transfer.transfer_number,
            performed_by_id: user?.id || null,
            remarks: `Dispatched in transfer ${transfer.transfer_number}`,
          },
        });

        stockChanges.push({
          itemId: item.item_id,
          itemCode: sourceStock?.item?.item_code || item.item?.item_code || null,
          sku: sourceStock?.item?.item_code || item.item?.item_code || null,
          itemName: sourceStock?.item?.item_name || item.item?.item_name || 'Item',
          transferType: 'TRANSFER_OUT',
          dispatchedQuantity: dispatchNum,
          previousStock: openingSourceTotal,
          changeQuantity: -dispatchNum,
          updatedStock: newSourceTotal,
          movementNumber,
        });
      }

      const updated = await tx.stockTransfer.update({
        where: { id },
        data: {
          status: TRANSFER_STATUS.IN_TRANSIT,
          dispatched_by_id: user.id,
          dispatched_at: new Date(),
        },
        include: {
          source_warehouse: true,
          destination_warehouse: true,
          items: { include: { item: true } },
          history: true,
        },
      });

      await tx.stockTransferHistory.create({
        data: {
          stock_transfer_id: id,
          action: 'DISPATCHED',
          from_status: transfer.status,
          to_status: TRANSFER_STATUS.IN_TRANSIT,
          performed_by_id: user.id,
          remarks: payload.remarks || 'Transfer dispatched, goods in transit.',
        },
      });

      await createAuditEntry(tx, {
        entityType: 'stock_transfer',
        entityId: id,
        action: 'stock_transfer_dispatched',
        fromStatus: transfer.status,
        toStatus: TRANSFER_STATUS.IN_TRANSIT,
        user,
        remarks: `Stock transfer ${transfer.transfer_number} dispatched from ${updated.source_warehouse?.name || 'Source'} to ${updated.destination_warehouse?.name || 'Destination'}.`,
        oldValue: {
          status: transfer.status,
          transferNumber: transfer.transfer_number,
          stockChanges: stockChanges.map((c) => ({ itemName: c.itemName, sku: c.sku, previousStock: c.previousStock })),
        },
        newValue: {
          transferNumber: transfer.transfer_number,
          referenceNumber: transfer.transfer_number,
          warehouseId: updated.source_warehouse_id,
          warehouseName: updated.source_warehouse?.name || null,
          sourceWarehouseId: updated.source_warehouse_id,
          sourceWarehouseName: updated.source_warehouse?.name || null,
          destinationWarehouseId: updated.destination_warehouse_id,
          destinationWarehouseName: updated.destination_warehouse?.name || null,
          status: TRANSFER_STATUS.IN_TRANSIT,
          stockChanges,
          items: stockChanges,
        },
        req,
      });

      return updated;
    });

    return result;
  }

  async receiveStockTransfer(id, payload, user, req) {
    const transfer = await warehouseRepository.findTransferById(id);
    if (!transfer) {
      throw new ApiError(404, 'Stock transfer not found.');
    }

    if (transfer.status !== TRANSFER_STATUS.IN_TRANSIT) {
      throw new ApiError(400, `Cannot confirm receipt for transfer in "${transfer.status}" status.`);
    }

    const result = await prisma.$transaction(async (tx) => {
      let isPartial = false;
      const stockChanges = [];

      for (const item of transfer.items) {
        const receivedQty = payload.received_items?.find((p) => p.item_id === item.item_id)?.received_quantity ?? item.dispatched_quantity;
        const receivedNum = Number(receivedQty);
        const dispatchedNum = Number(item.dispatched_quantity);

        if (receivedNum < dispatchedNum) {
          isPartial = true;
        }

        // Increment destination warehouse physical stock & clear in_transit
        const destStock = await tx.warehouseStock.findUnique({
          where: {
            warehouse_id_item_id: {
              warehouse_id: transfer.destination_warehouse_id,
              item_id: item.item_id,
            },
          },
          include: { item: true },
        });

        const openingStock = destStock ? Number(destStock.total_quantity) : 0;
        const newDestTotal = openingStock + receivedNum;
        const newDestAvailable = (destStock ? Number(destStock.available_quantity) : 0) + receivedNum;
        const newInTransit = Math.max(0, (destStock ? Number(destStock.in_transit_quantity) : 0) - dispatchedNum);
        const destStatus = calculateStockStatus(
          newDestTotal,
          newDestAvailable,
          destStock?.item?.reorder_level || 0,
          destStock?.damaged_quantity || 0
        );

        await tx.warehouseStock.upsert({
          where: {
            warehouse_id_item_id: {
              warehouse_id: transfer.destination_warehouse_id,
              item_id: item.item_id,
            },
          },
          create: {
            warehouse_id: transfer.destination_warehouse_id,
            item_id: item.item_id,
            total_quantity: newDestTotal,
            available_quantity: newDestAvailable,
            reserved_quantity: 0,
            in_transit_quantity: 0,
            damaged_quantity: 0,
            status: destStatus,
          },
          update: {
            total_quantity: newDestTotal,
            available_quantity: newDestAvailable,
            in_transit_quantity: newInTransit,
            status: destStatus,
          },
        });

        await tx.stockTransferItem.update({
          where: { id: item.id },
          data: { received_quantity: receivedNum },
        });

        // Stock movement: transfer in at destination
        const movementNumber = generateSequenceNumber('MOV');
        await tx.stockMovement.create({
          data: {
            movement_number: movementNumber,
            item_id: item.item_id,
            warehouse_id: transfer.destination_warehouse_id,
            movement_type: MOVEMENT_TYPE.STOCK_TRANSFER_IN,
            opening_stock: openingStock,
            quantity_in: receivedNum,
            quantity_out: 0,
            closing_stock: newDestTotal,
            reference_type: 'STOCK_TRANSFER',
            reference_id: transfer.id,
            reference_number: transfer.transfer_number,
            performed_by_id: user?.id || null,
            remarks: `Received from transfer ${transfer.transfer_number}`,
          },
        });

        stockChanges.push({
          itemId: item.item_id,
          itemCode: destStock?.item?.item_code || item.item?.item_code || null,
          sku: destStock?.item?.item_code || item.item?.item_code || null,
          itemName: destStock?.item?.item_name || item.item?.item_name || 'Item',
          transferType: 'TRANSFER_IN',
          dispatchedQuantity: dispatchedNum,
          receivedQuantity: receivedNum,
          previousStock: openingStock,
          changeQuantity: receivedNum,
          updatedStock: newDestTotal,
          movementNumber,
        });

        // If dispatched < approved, release unused reservation at source
        const approvedNum = Number(item.approved_quantity);
        if (dispatchedNum < approvedNum) {
          const unusedReservation = approvedNum - dispatchedNum;
          const sourceStock = await tx.warehouseStock.findUnique({
            where: {
              warehouse_id_item_id: {
                warehouse_id: transfer.source_warehouse_id,
                item_id: item.item_id,
              },
            },
          });

          if (sourceStock) {
            await tx.warehouseStock.update({
              where: { id: sourceStock.id },
              data: {
                reserved_quantity: Math.max(0, Number(sourceStock.reserved_quantity) - unusedReservation),
                available_quantity: Number(sourceStock.available_quantity) + unusedReservation,
              },
            });

            await tx.stockMovement.create({
              data: {
                movement_number: generateSequenceNumber('MOV'),
                item_id: item.item_id,
                warehouse_id: transfer.source_warehouse_id,
                movement_type: MOVEMENT_TYPE.STOCK_RELEASE,
                opening_stock: Number(sourceStock.total_quantity),
                quantity_in: unusedReservation,
                quantity_out: 0,
                closing_stock: Number(sourceStock.total_quantity),
                reference_type: 'STOCK_TRANSFER',
                reference_id: transfer.id,
                reference_number: transfer.transfer_number,
                performed_by_id: user?.id || null,
                remarks: `Unused reserved stock released for transfer ${transfer.transfer_number}`,
              },
            });
          }
        }
      }

      const finalStatus = isPartial ? TRANSFER_STATUS.PARTIALLY_FULFILLED : TRANSFER_STATUS.FULFILLED;

      const updated = await tx.stockTransfer.update({
        where: { id },
        data: {
          status: finalStatus,
          received_by_id: user.id,
          received_at: new Date(),
        },
        include: {
          source_warehouse: true,
          destination_warehouse: true,
          items: { include: { item: true } },
          history: true,
        },
      });

      await tx.stockTransferHistory.create({
        data: {
          stock_transfer_id: id,
          action: 'RECEIVED',
          from_status: transfer.status,
          to_status: finalStatus,
          performed_by_id: user.id,
          remarks: payload.remarks || `Goods received at destination (${finalStatus}).`,
        },
      });

      await createAuditEntry(tx, {
        entityType: 'stock_transfer',
        entityId: id,
        action: 'stock_transfer_received',
        fromStatus: transfer.status,
        toStatus: finalStatus,
        user,
        remarks: `Stock transfer ${transfer.transfer_number} received at ${updated.destination_warehouse?.name || 'Destination'} (${finalStatus}).`,
        oldValue: {
          status: transfer.status,
          transferNumber: transfer.transfer_number,
          stockChanges: stockChanges.map((c) => ({ itemName: c.itemName, sku: c.sku, previousStock: c.previousStock })),
        },
        newValue: {
          transferNumber: transfer.transfer_number,
          referenceNumber: transfer.transfer_number,
          warehouseId: updated.destination_warehouse_id,
          warehouseName: updated.destination_warehouse?.name || null,
          sourceWarehouseId: updated.source_warehouse_id,
          sourceWarehouseName: updated.source_warehouse?.name || null,
          destinationWarehouseId: updated.destination_warehouse_id,
          destinationWarehouseName: updated.destination_warehouse?.name || null,
          status: finalStatus,
          stockChanges,
          items: stockChanges,
        },
        req,
      });

      return updated;
    });

    return result;
  }

  async cancelStockTransfer(id, payload, user, req) {
    const transfer = await warehouseRepository.findTransferById(id);
    if (!transfer) {
      throw new ApiError(404, 'Stock transfer not found.');
    }

    if (transfer.status === TRANSFER_STATUS.FULFILLED || transfer.status === TRANSFER_STATUS.CANCELLED) {
      throw new ApiError(400, `Cannot cancel transfer in "${transfer.status}" status.`);
    }

    const result = await prisma.$transaction(async (tx) => {
      // If approved, release reservations
      if (transfer.status === TRANSFER_STATUS.APPROVED) {
        for (const item of transfer.items) {
          const approvedNum = Number(item.approved_quantity);
          const sourceStock = await tx.warehouseStock.findUnique({
            where: {
              warehouse_id_item_id: {
                warehouse_id: transfer.source_warehouse_id,
                item_id: item.item_id,
              },
            },
          });

          if (sourceStock) {
            await tx.warehouseStock.update({
              where: { id: sourceStock.id },
              data: {
                reserved_quantity: Math.max(0, Number(sourceStock.reserved_quantity) - approvedNum),
                available_quantity: Number(sourceStock.available_quantity) + approvedNum,
              },
            });

            await tx.stockMovement.create({
              data: {
                movement_number: generateSequenceNumber('MOV'),
                item_id: item.item_id,
                warehouse_id: transfer.source_warehouse_id,
                movement_type: MOVEMENT_TYPE.STOCK_RELEASE,
                opening_stock: Number(sourceStock.total_quantity),
                quantity_in: approvedNum,
                quantity_out: 0,
                closing_stock: Number(sourceStock.total_quantity),
                reference_type: 'STOCK_TRANSFER',
                reference_id: transfer.id,
                reference_number: transfer.transfer_number,
                performed_by_id: user?.id || null,
                remarks: `Stock reservation released due to cancellation of ${transfer.transfer_number}`,
              },
            });
          }
        }
      }

      const updated = await tx.stockTransfer.update({
        where: { id },
        data: {
          status: TRANSFER_STATUS.CANCELLED,
          cancellation_reason: payload.cancellation_reason,
        },
        include: {
          source_warehouse: true,
          destination_warehouse: true,
          items: { include: { item: true } },
          history: true,
        },
      });

      await tx.stockTransferHistory.create({
        data: {
          stock_transfer_id: id,
          action: 'CANCELLED',
          from_status: transfer.status,
          to_status: TRANSFER_STATUS.CANCELLED,
          performed_by_id: user.id,
          remarks: payload.cancellation_reason,
        },
      });

      await createAuditEntry(tx, {
        entityType: 'stock_transfer',
        entityId: id,
        action: 'stock_transfer_cancelled',
        fromStatus: transfer.status,
        toStatus: TRANSFER_STATUS.CANCELLED,
        user,
        remarks: `Stock transfer ${transfer.transfer_number} cancelled. Reason: ${payload.cancellation_reason}`,
        oldValue: { status: transfer.status, transferNumber: transfer.transfer_number },
        newValue: {
          transferNumber: transfer.transfer_number,
          referenceNumber: transfer.transfer_number,
          warehouseId: updated.source_warehouse_id,
          warehouseName: updated.source_warehouse?.name || null,
          sourceWarehouseId: updated.source_warehouse_id,
          sourceWarehouseName: updated.source_warehouse?.name || null,
          destinationWarehouseId: updated.destination_warehouse_id,
          destinationWarehouseName: updated.destination_warehouse?.name || null,
          reason: payload.cancellation_reason,
          status: TRANSFER_STATUS.CANCELLED,
        },
        req,
      });

      return updated;
    });

    return result;
  }

  async getStockTransferById(id) {
    const transfer = await warehouseRepository.findTransferById(id);
    if (!transfer) {
      throw new ApiError(404, 'Stock transfer not found.');
    }
    return transfer;
  }

  async listStockTransfers(query = {}) {
    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.min(200, Math.max(1, Number(query.limit) || 20));
    const skip = (page - 1) * limit;

    const where = {
      ...(query.status && { status: query.status }),
      ...(query.source_warehouse_id && { source_warehouse_id: query.source_warehouse_id }),
      ...(query.destination_warehouse_id && { destination_warehouse_id: query.destination_warehouse_id }),
      ...(query.search && {
        OR: [
          { transfer_number: { contains: query.search, mode: 'insensitive' } },
          { reason: { contains: query.search, mode: 'insensitive' } },
          { remarks: { contains: query.search, mode: 'insensitive' } },
          { source_warehouse: { name: { contains: query.search, mode: 'insensitive' } } },
          { destination_warehouse: { name: { contains: query.search, mode: 'insensitive' } } },
        ],
      }),
      ...((query.startDate || query.endDate) && {
        request_date: {
          ...(query.startDate && { gte: new Date(query.startDate) }),
          ...(query.endDate && { lte: new Date(query.endDate) }),
        },
      }),
    };

    const { transfers, total } = await warehouseRepository.findTransfers({
      where,
      skip,
      take: limit,
      orderBy: { [query.sortBy || 'request_date']: query.sortOrder || 'desc' },
    });

    return {
      transfers,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit) || 1,
    };
  }

  // ─── 7. Stock Adjustments ───────────────────────────────────────────────────

  async requestStockAdjustment(payload, user, req) {
    const warehouse = await warehouseRepository.findWarehouseById(payload.warehouse_id);
    if (!warehouse) {
      throw new ApiError(404, 'Warehouse not found.');
    }

    const adjustmentNumber = generateSequenceNumber('ADJ');

    // Fetch current quantities for snapshot
    const itemSnapshots = [];
    for (const it of payload.items) {
      const stock = await warehouseRepository.findStock(payload.warehouse_id, it.item_id);
      const prevQty = stock ? Number(stock.total_quantity) : 0;
      const adjQty = Number(it.adjustment_quantity);
      const newQty = prevQty + adjQty;

      if (newQty < 0) {
        throw new ApiError(
          400,
          `Adjustment would result in negative total stock. Current: ${prevQty}, Adjustment: ${adjQty}. Negative stock is strictly prevented.`
        );
      }

      itemSnapshots.push({
        item_id: it.item_id,
        previous_quantity: prevQty,
        adjustment_quantity: adjQty,
        new_quantity: newQty,
        remarks: it.remarks || null,
      });
    }

    const adjustment = await warehouseRepository.createAdjustment({
      adjustment_number: adjustmentNumber,
      warehouse_id: payload.warehouse_id,
      reason: payload.reason,
      status: ADJUSTMENT_STATUS.PENDING_APPROVAL,
      remarks: payload.remarks || null,
      requested_by_id: user?.id || null,
      items: {
        create: itemSnapshots,
      },
    });

    await createAuditEntrySafely(prisma, {
      entityType: 'stock_adjustment',
      entityId: adjustment.id,
      action: 'stock_adjustment_requested',
      toStatus: adjustment.status,
      user,
      remarks: `Stock adjustment ${adjustment.adjustment_number} requested at ${warehouse.name} (${payload.reason}).`,
      newValue: {
        adjustmentNumber: adjustment.adjustment_number,
        referenceNumber: adjustment.adjustment_number,
        warehouseId: warehouse.id,
        warehouseName: warehouse.name,
        warehouseCode: warehouse.code,
        adjustmentType: payload.reason,
        reason: payload.reason,
        status: adjustment.status,
        stockChanges: itemSnapshots.map((it) => ({
          itemId: it.item_id,
          previousStock: it.previous_quantity,
          changeQuantity: it.adjustment_quantity,
          updatedStock: it.new_quantity,
        })),
      },
      req,
    });

    return adjustment;
  }

  async approveStockAdjustment(id, payload, user, req) {
    const adjustment = await warehouseRepository.findAdjustmentById(id);
    if (!adjustment) {
      throw new ApiError(404, 'Stock adjustment not found.');
    }

    if (adjustment.status !== ADJUSTMENT_STATUS.PENDING_APPROVAL) {
      throw new ApiError(400, `Cannot approve adjustment in "${adjustment.status}" status.`);
    }

    if (adjustment.requested_by_id === user.id) {
      throw new ApiError(403, 'Tiered approval violation: You cannot approve your own stock adjustment request.');
    }

    const result = await prisma.$transaction(async (tx) => {
      const stockChanges = [];
      for (const it of adjustment.items) {
        const stock = await tx.warehouseStock.findUnique({
          where: {
            warehouse_id_item_id: {
              warehouse_id: adjustment.warehouse_id,
              item_id: it.item_id,
            },
          },
          include: { item: true },
        });

        const currentTotal = stock ? Number(stock.total_quantity) : 0;
        const currentAvail = stock ? Number(stock.available_quantity) : 0;
        const adjQty = Number(it.adjustment_quantity);

        const newTotal = currentTotal + adjQty;
        const newAvail = currentAvail + adjQty;

        if (newTotal < 0 || newAvail < 0) {
          throw new ApiError(
            400,
            `Cannot approve adjustment: Resulting stock would be negative. Total: ${newTotal}, Available: ${newAvail}. Negative stock is strictly prevented.`
          );
        }

        const isDamaged = adjustment.reason === 'DAMAGED';
        const newDamaged = isDamaged
          ? (stock ? Number(stock.damaged_quantity) : 0) + Math.abs(adjQty)
          : stock ? Number(stock.damaged_quantity) : 0;

        const newStatus = calculateStockStatus(
          newTotal,
          newAvail,
          stock?.item?.reorder_level || 0,
          newDamaged
        );

        await tx.warehouseStock.upsert({
          where: {
            warehouse_id_item_id: {
              warehouse_id: adjustment.warehouse_id,
              item_id: it.item_id,
            },
          },
          create: {
            warehouse_id: adjustment.warehouse_id,
            item_id: it.item_id,
            total_quantity: newTotal,
            available_quantity: newAvail,
            reserved_quantity: 0,
            in_transit_quantity: 0,
            damaged_quantity: newDamaged,
            status: newStatus,
          },
          update: {
            total_quantity: newTotal,
            available_quantity: newAvail,
            damaged_quantity: newDamaged,
            status: newStatus,
          },
        });

        const movementNumber = generateSequenceNumber('MOV');
        await tx.stockMovement.create({
          data: {
            movement_number: movementNumber,
            item_id: it.item_id,
            warehouse_id: adjustment.warehouse_id,
            movement_type: MOVEMENT_TYPE.STOCK_ADJUSTMENT,
            opening_stock: currentTotal,
            quantity_in: adjQty > 0 ? adjQty : 0,
            quantity_out: adjQty < 0 ? Math.abs(adjQty) : 0,
            closing_stock: newTotal,
            reference_type: 'STOCK_ADJUSTMENT',
            reference_id: adjustment.id,
            reference_number: adjustment.adjustment_number,
            performed_by_id: user?.id || null,
            remarks: `Adjustment approved: ${adjustment.reason}`,
          },
        });

        stockChanges.push({
          itemId: it.item_id,
          itemCode: stock?.item?.item_code || it.item?.item_code || null,
          sku: stock?.item?.item_code || it.item?.item_code || null,
          itemName: stock?.item?.item_name || it.item?.item_name || 'Item',
          adjustmentType: adjustment.reason,
          previousStock: currentTotal,
          changeQuantity: adjQty,
          updatedStock: newTotal,
          movementNumber,
        });
      }

      const updated = await tx.stockAdjustment.update({
        where: { id },
        data: {
          status: ADJUSTMENT_STATUS.APPROVED,
          approved_by_id: user.id,
          approved_at: new Date(),
          remarks: payload.remarks ? `${adjustment.remarks || ''}\nApproval Note: ${payload.remarks}`.trim() : adjustment.remarks,
        },
        include: {
          warehouse: true,
          items: { include: { item: true } },
        },
      });

      await createAuditEntry(tx, {
        entityType: 'stock_adjustment',
        entityId: id,
        action: 'stock_adjustment_approved',
        fromStatus: adjustment.status,
        toStatus: ADJUSTMENT_STATUS.APPROVED,
        user,
        remarks: `Stock adjustment ${adjustment.adjustment_number} approved by ${actorDisplayName(user)} (${user.role}) at ${updated.warehouse?.name || 'Warehouse'} (${adjustment.reason}).`,
        oldValue: {
          status: adjustment.status,
          adjustmentNumber: adjustment.adjustment_number,
          stockChanges: stockChanges.map((c) => ({ itemName: c.itemName, sku: c.sku, previousStock: c.previousStock })),
        },
        newValue: {
          adjustmentNumber: adjustment.adjustment_number,
          referenceNumber: adjustment.adjustment_number,
          warehouseId: adjustment.warehouse_id,
          warehouseName: updated.warehouse?.name || null,
          warehouseCode: updated.warehouse?.code || null,
          adjustmentType: adjustment.reason,
          reason: payload.remarks || adjustment.reason,
          approverName: actorDisplayName(user),
          approverRole: user.role,
          approvedById: user.id,
          requestedById: adjustment.requested_by_id || null,
          status: ADJUSTMENT_STATUS.APPROVED,
          stockChanges,
          items: stockChanges,
        },
        req,
      });

      return updated;
    });

    return result;
  }

  async rejectStockAdjustment(id, payload, user, req) {
    const adjustment = await warehouseRepository.findAdjustmentById(id);
    if (!adjustment) {
      throw new ApiError(404, 'Stock adjustment not found.');
    }

    if (adjustment.status !== ADJUSTMENT_STATUS.PENDING_APPROVAL) {
      throw new ApiError(400, `Cannot reject adjustment in "${adjustment.status}" status.`);
    }

    if (adjustment.requested_by_id === user.id) {
      throw new ApiError(403, 'Tiered approval violation: You cannot reject your own stock adjustment request.');
    }

    const updated = await warehouseRepository.updateAdjustment(id, {
      status: ADJUSTMENT_STATUS.REJECTED,
      rejection_reason: payload.rejection_reason,
    });

    await createAuditEntrySafely(prisma, {
      entityType: 'stock_adjustment',
      entityId: id,
      action: 'stock_adjustment_rejected',
      fromStatus: adjustment.status,
      toStatus: ADJUSTMENT_STATUS.REJECTED,
      user,
      remarks: `Stock adjustment ${adjustment.adjustment_number} rejected by ${actorDisplayName(user)} (${user.role}). Reason: ${payload.rejection_reason}`,
      oldValue: { status: adjustment.status, adjustmentNumber: adjustment.adjustment_number },
      newValue: {
        adjustmentNumber: adjustment.adjustment_number,
        referenceNumber: adjustment.adjustment_number,
        warehouseId: adjustment.warehouse_id,
        warehouseName: adjustment.warehouse?.name || null,
        adjustmentType: adjustment.reason,
        reason: payload.rejection_reason,
        approverName: actorDisplayName(user),
        approverRole: user.role,
        status: ADJUSTMENT_STATUS.REJECTED,
      },
      req,
    });

    return updated;
  }

  async getStockAdjustmentById(id) {
    const adjustment = await warehouseRepository.findAdjustmentById(id);
    if (!adjustment) {
      throw new ApiError(404, 'Stock adjustment not found.');
    }
    return adjustment;
  }

  async listStockAdjustments(query = {}) {
    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.min(200, Math.max(1, Number(query.limit) || 20));
    const skip = (page - 1) * limit;

    const where = {
      ...(query.status && { status: query.status }),
      ...(query.warehouse_id && { warehouse_id: query.warehouse_id }),
      ...(query.search && {
        OR: [
          { adjustment_number: { contains: query.search, mode: 'insensitive' } },
          { reason: { contains: query.search, mode: 'insensitive' } },
          { remarks: { contains: query.search, mode: 'insensitive' } },
          { warehouse: { name: { contains: query.search, mode: 'insensitive' } } },
        ],
      }),
      ...((query.startDate || query.endDate) && {
        adjustment_date: {
          ...(query.startDate && { gte: new Date(query.startDate) }),
          ...(query.endDate && { lte: new Date(query.endDate) }),
        },
      }),
    };

    const { adjustments, total } = await warehouseRepository.findAdjustments({
      where,
      skip,
      take: limit,
      orderBy: { [query.sortBy || 'adjustment_date']: query.sortOrder || 'desc' },
    });

    return {
      adjustments,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit) || 1,
    };
  }

  // ─── 8. Stock Movement History ──────────────────────────────────────────────

  async listStockMovements(query = {}) {
    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.min(200, Math.max(1, Number(query.limit) || 20));
    const skip = (page - 1) * limit;

    const where = {
      ...(query.warehouse_id && { warehouse_id: query.warehouse_id }),
      ...(query.item_id && { item_id: query.item_id }),
      ...(query.movement_type && { movement_type: query.movement_type }),
      ...(query.search && {
        OR: [
          { movement_number: { contains: query.search, mode: 'insensitive' } },
          { reference_number: { contains: query.search, mode: 'insensitive' } },
          { item: { item_name: { contains: query.search, mode: 'insensitive' } } },
          { item: { item_code: { contains: query.search, mode: 'insensitive' } } },
          { warehouse: { name: { contains: query.search, mode: 'insensitive' } } },
        ],
      }),
      ...((query.startDate || query.endDate) && {
        transaction_date: {
          ...(query.startDate && { gte: new Date(query.startDate) }),
          ...(query.endDate && { lte: new Date(query.endDate) }),
        },
      }),
    };

    const { movements, total } = await warehouseRepository.findMovements({
      where,
      skip,
      take: limit,
      orderBy: { [query.sortBy || 'transaction_date']: query.sortOrder || 'desc' },
    });

    return {
      movements,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit) || 1,
    };
  }

  // ─── 9. Warehouse Dashboard KPIs & Summary ──────────────────────────────────

  async getDashboardSummary() {
    const [
      totalWarehouses,
      activeWarehouses,
      totalItems,
      allStocks,
      pendingTransfers,
      inTransitTransfers,
      pendingAdjustments,
      recentMovements,
      warehouses,
    ] = await Promise.all([
      prisma.warehouse.count(),
      prisma.warehouse.count({ where: { status: 'ACTIVE' } }),
      prisma.inventoryItem.count(),
      prisma.warehouseStock.findMany({
        include: {
          item: {
            select: {
              category: true,
              unit_price: true,
              reorder_level: true,
            },
          },
        },
      }),
      prisma.stockTransfer.count({ where: { status: TRANSFER_STATUS.PENDING_APPROVAL } }),
      prisma.stockTransfer.count({ where: { status: TRANSFER_STATUS.IN_TRANSIT } }),
      prisma.stockAdjustment.count({ where: { status: ADJUSTMENT_STATUS.PENDING_APPROVAL } }),
      prisma.stockMovement.findMany({
        take: 8,
        orderBy: { transaction_date: 'desc' },
        include: {
          item: { select: { item_name: true, item_code: true, uom: true } },
          warehouse: { select: { name: true, code: true } },
          performed_by: { select: { first_name: true, last_name: true } },
        },
      }),
      prisma.warehouse.findMany({
        where: { status: 'ACTIVE' },
        select: {
          id: true,
          code: true,
          name: true,
          city: true,
          stocks: {
            select: {
              total_quantity: true,
              available_quantity: true,
            },
          },
        },
      }),
    ]);

    let totalValuation = 0;
    let lowStockCount = 0;
    let outOfStockCount = 0;
    let inStockCount = 0;
    let totalStockUnits = 0;
    const categoryMap = {};

    for (const st of allStocks) {
      const qty = Number(st.total_quantity || 0);
      const avail = Number(st.available_quantity || 0);
      const price = Number(st.item?.unit_price || 0);
      const reorder = Number(st.item?.reorder_level || 0);

      totalStockUnits += qty;
      totalValuation += qty * price;

      if (qty <= 0) {
        outOfStockCount++;
      } else if (avail <= reorder) {
        lowStockCount++;
      } else {
        inStockCount++;
      }

      const cat = st.item?.category || 'OTHER';
      categoryMap[cat] = (categoryMap[cat] || 0) + qty;
    }

    const warehouseBreakdown = warehouses.map((wh) => {
      const totalUnits = wh.stocks.reduce((acc, curr) => acc + Number(curr.total_quantity || 0), 0);
      const totalAvail = wh.stocks.reduce((acc, curr) => acc + Number(curr.available_quantity || 0), 0);
      return {
        id: wh.id,
        code: wh.code,
        name: wh.name,
        city: wh.city,
        totalUnits,
        totalAvail,
        itemCount: wh.stocks.length,
      };
    });

    const categoryDistribution = Object.entries(categoryMap).map(([category, count]) => ({
      category,
      count,
    }));

    return {
      kpi: {
        totalWarehouses,
        activeWarehouses,
        totalItems,
        totalStockUnits,
        totalValuation,
        inStockCount,
        lowStockCount,
        outOfStockCount,
        pendingTransfers,
        inTransitTransfers,
        pendingAdjustments,
      },
      warehouseBreakdown,
      categoryDistribution,
      recentMovements,
    };
  }

  // ─── 10. Warehouse Reports ──────────────────────────────────────────────────

  async generateReport(query = {}, user = null, req = null) {
    const reportType = query.reportType || REPORT_TYPES.CURRENT_STOCK;
    const format = query.format || 'json';

    let data = [];
    let title = '';

    switch (reportType) {
      case REPORT_TYPES.CURRENT_STOCK: {
        title = 'Current Stock Levels Report';
        const stocks = await prisma.warehouseStock.findMany({
          where: {
            ...(query.warehouse_id && { warehouse_id: query.warehouse_id }),
            ...(query.category && { item: { category: query.category } }),
          },
          include: {
            warehouse: { select: { code: true, name: true, city: true } },
            item: true,
          },
          orderBy: { updated_at: 'desc' },
        });

        data = stocks.map((s) => ({
          'Warehouse Code': s.warehouse.code,
          'Warehouse Name': s.warehouse.name,
          'City': s.warehouse.city || '-',
          'SKU / Item Code': s.item.item_code,
          'Item Name': s.item.item_name,
          'Category': s.item.category,
          'UOM': s.item.uom,
          'Total Qty': Number(s.total_quantity),
          'Available Qty': Number(s.available_quantity),
          'Reserved Qty': Number(s.reserved_quantity),
          'In Transit Qty': Number(s.in_transit_quantity),
          'Damaged Qty': Number(s.damaged_quantity),
          'Reorder Level': Number(s.item.reorder_level),
          'Status': s.status,
        }));
        break;
      }

      case REPORT_TYPES.LOW_STOCK: {
        title = 'Low Stock & Reorder Alert Report';
        const stocks = await prisma.warehouseStock.findMany({
          where: {
            status: { in: [STOCK_STATUS.LOW_STOCK, STOCK_STATUS.OUT_OF_STOCK] },
            ...(query.warehouse_id && { warehouse_id: query.warehouse_id }),
          },
          include: {
            warehouse: { select: { code: true, name: true } },
            item: true,
          },
        });

        data = stocks.map((s) => ({
          'Warehouse': s.warehouse.name,
          'SKU': s.item.item_code,
          'Item Name': s.item.item_name,
          'Category': s.item.category,
          'Available Qty': Number(s.available_quantity),
          'Reorder Level': Number(s.item.reorder_level),
          'Min Stock Level': Number(s.item.minimum_stock_level),
          'Deficit': Math.max(0, Number(s.item.reorder_level) - Number(s.available_quantity)),
          'Status': s.status,
        }));
        break;
      }

      case REPORT_TYPES.VALUATION: {
        title = 'Warehouse Inventory Valuation Report';
        const stocks = await prisma.warehouseStock.findMany({
          where: {
            ...(query.warehouse_id && { warehouse_id: query.warehouse_id }),
          },
          include: {
            warehouse: { select: { code: true, name: true } },
            item: true,
          },
        });

        data = stocks.map((s) => {
          const qty = Number(s.total_quantity);
          const price = Number(s.item.unit_price || 0);
          return {
            'Warehouse': s.warehouse.name,
            'SKU': s.item.item_code,
            'Item Name': s.item.item_name,
            'Category': s.item.category,
            'Quantity': qty,
            'Unit Price (INR)': price,
            'Total Valuation (INR)': qty * price,
          };
        });
        break;
      }

      case REPORT_TYPES.MOVEMENTS: {
        title = 'Stock Movement Audit Log Report';
        const movements = await prisma.stockMovement.findMany({
          where: {
            ...(query.warehouse_id && { warehouse_id: query.warehouse_id }),
            ...((query.startDate || query.endDate) && {
              transaction_date: {
                ...(query.startDate && { gte: new Date(query.startDate) }),
                ...(query.endDate && { lte: new Date(query.endDate) }),
              },
            }),
          },
          include: {
            warehouse: { select: { name: true } },
            item: { select: { item_code: true, item_name: true } },
            performed_by: { select: { first_name: true, last_name: true } },
          },
          orderBy: { transaction_date: 'desc' },
        });

        data = movements.map((m) => ({
          'Movement Number': m.movement_number,
          'Date': m.transaction_date.toISOString().slice(0, 10),
          'Warehouse': m.warehouse.name,
          'SKU': m.item.item_code,
          'Item Name': m.item.item_name,
          'Type': m.movement_type,
          'Opening': Number(m.opening_stock),
          'Qty In': Number(m.quantity_in),
          'Qty Out': Number(m.quantity_out),
          'Closing': Number(m.closing_stock),
          'Ref Number': m.reference_number || '-',
          'User': m.performed_by ? `${m.performed_by.first_name} ${m.performed_by.last_name}` : '-',
        }));
        break;
      }

      case REPORT_TYPES.INWARD_SUMMARY: {
        title = 'Inward Receipts Summary Report';
        const inwards = await prisma.stockInward.findMany({
          where: {
            ...(query.warehouse_id && { warehouse_id: query.warehouse_id }),
            ...((query.startDate || query.endDate) && {
              received_date: {
                ...(query.startDate && { gte: new Date(query.startDate) }),
                ...(query.endDate && { lte: new Date(query.endDate) }),
              },
            }),
          },
          include: {
            warehouse: { select: { name: true } },
            vendor: { select: { name: true } },
            purchase_order: { select: { po_number: true } },
            grn: { select: { grn_number: true } },
            items: { include: { item: true } },
          },
          orderBy: { received_date: 'desc' },
        });

        data = inwards.flatMap((inw) =>
          inw.items.map((it) => ({
            'Inward No': inw.inward_number,
            'Date': inw.received_date.toISOString().slice(0, 10),
            'Warehouse': inw.warehouse.name,
            'Vendor': inw.vendor?.name || '-',
            'PO No': inw.purchase_order?.po_number || '-',
            'GRN No': inw.grn?.grn_number || '-',
            'SKU': it.item.item_code,
            'Item Name': it.item.item_name,
            'Qty Received': Number(it.quantity),
            'Condition': inw.received_condition,
          }))
        );
        break;
      }

      case REPORT_TYPES.OUTWARD_SUMMARY: {
        title = 'Outward Issues Summary Report';
        const outwards = await prisma.stockOutward.findMany({
          where: {
            ...(query.warehouse_id && { warehouse_id: query.warehouse_id }),
            ...((query.startDate || query.endDate) && {
              issue_date: {
                ...(query.startDate && { gte: new Date(query.startDate) }),
                ...(query.endDate && { lte: new Date(query.endDate) }),
              },
            }),
          },
          include: {
            warehouse: { select: { name: true } },
            items: { include: { item: true } },
          },
          orderBy: { issue_date: 'desc' },
        });

        data = outwards.flatMap((out) =>
          out.items.map((it) => ({
            'Outward No': out.outward_number,
            'Date': out.issue_date.toISOString().slice(0, 10),
            'Warehouse': out.warehouse.name,
            'Dept': out.receiving_department || '-',
            'Recipient': out.receiving_person || '-',
            'Purpose': out.purpose,
            'SKU': it.item.item_code,
            'Item Name': it.item.item_name,
            'Qty Issued': Number(it.quantity),
          }))
        );
        break;
      }

      case REPORT_TYPES.TRANSFERS: {
        title = 'Stock Transfer History Report';
        const transfers = await prisma.stockTransfer.findMany({
          where: {
            ...((query.startDate || query.endDate) && {
              request_date: {
                ...(query.startDate && { gte: new Date(query.startDate) }),
                ...(query.endDate && { lte: new Date(query.endDate) }),
              },
            }),
          },
          include: {
            source_warehouse: { select: { name: true } },
            destination_warehouse: { select: { name: true } },
            items: { include: { item: true } },
          },
          orderBy: { request_date: 'desc' },
        });

        data = transfers.flatMap((trf) =>
          trf.items.map((it) => ({
            'Transfer No': trf.transfer_number,
            'Date': trf.request_date.toISOString().slice(0, 10),
            'Source Warehouse': trf.source_warehouse.name,
            'Destination Warehouse': trf.destination_warehouse.name,
            'Status': trf.status,
            'SKU': it.item.item_code,
            'Item Name': it.item.item_name,
            'Requested Qty': Number(it.requested_quantity),
            'Approved Qty': Number(it.approved_quantity),
            'Dispatched Qty': Number(it.dispatched_quantity),
            'Received Qty': Number(it.received_quantity),
          }))
        );
        break;
      }

      case REPORT_TYPES.ADJUSTMENTS: {
        title = 'Stock Adjustments Report';
        const adjustments = await prisma.stockAdjustment.findMany({
          where: {
            ...(query.warehouse_id && { warehouse_id: query.warehouse_id }),
            ...((query.startDate || query.endDate) && {
              adjustment_date: {
                ...(query.startDate && { gte: new Date(query.startDate) }),
                ...(query.endDate && { lte: new Date(query.endDate) }),
              },
            }),
          },
          include: {
            warehouse: { select: { name: true } },
            items: { include: { item: true } },
          },
          orderBy: { adjustment_date: 'desc' },
        });

        data = adjustments.flatMap((adj) =>
          adj.items.map((it) => ({
            'Adjustment No': adj.adjustment_number,
            'Date': adj.adjustment_date.toISOString().slice(0, 10),
            'Warehouse': adj.warehouse.name,
            'Reason': adj.reason,
            'Status': adj.status,
            'SKU': it.item.item_code,
            'Item Name': it.item.item_name,
            'Previous Qty': Number(it.previous_quantity),
            'Adjustment Qty': Number(it.adjustment_quantity),
            'New Qty': Number(it.new_quantity),
          }))
        );
        break;
      }

      case REPORT_TYPES.UTILIZATION: {
        title = 'Warehouse Utilization / Item Count Report';
        const warehouses = await prisma.warehouse.findMany({
          include: {
            stocks: {
              include: {
                item: { select: { unit_price: true } },
              },
            },
          },
        });

        data = warehouses.map((wh) => {
          const totalUnits = wh.stocks.reduce((acc, curr) => acc + Number(curr.total_quantity || 0), 0);
          const totalVal = wh.stocks.reduce(
            (acc, curr) => acc + Number(curr.total_quantity || 0) * Number(curr.item?.unit_price || 0),
            0
          );
          return {
            'Warehouse Code': wh.code,
            'Warehouse Name': wh.name,
            'City': wh.city || '-',
            'Status': wh.status,
            'Unique Items Stored': wh.stocks.length,
            'Total Units in Stock': totalUnits,
            'Total Value (INR)': totalVal,
          };
        });
        break;
      }

      case REPORT_TYPES.SLOW_MOVING: {
        title = 'Slow Moving / Dead Stock Report';
        const cutoffDate = new Date();
        cutoffDate.setDate(cutoffDate.getDate() - 30); // No movements in 30 days

        const stocks = await prisma.warehouseStock.findMany({
          where: {
            updated_at: { lte: cutoffDate },
            total_quantity: { gt: 0 },
            ...(query.warehouse_id && { warehouse_id: query.warehouse_id }),
          },
          include: {
            warehouse: { select: { name: true } },
            item: true,
          },
        });

        data = stocks.map((s) => ({
          'Warehouse': s.warehouse.name,
          'SKU': s.item.item_code,
          'Item Name': s.item.item_name,
          'Category': s.item.category,
          'Quantity Sitting': Number(s.total_quantity),
          'Last Activity Date': s.updated_at.toISOString().slice(0, 10),
          'Total Stagnant Value (INR)': Number(s.total_quantity) * Number(s.item.unit_price || 0),
        }));
        break;
      }

      default:
        throw new ApiError(400, 'Invalid report type requested.');
    }

    if (format === 'xlsx') {
      const worksheet = XLSX.utils.json_to_sheet(data);
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, worksheet, 'Report');
      const buffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });

      try {
        await prisma.auditLog.create({
          data: {
            entity_type: 'warehouse_report',
            entity_id: reportType,
            action: 'exported',
            performed_by_id: user?.id || null,
            remarks: `Exported ${title} as XLSX (${data.length} records).`,
            ip_address: req?.ip || null,
          },
        });
      } catch {
        // Non-fatal
      }

      return {
        buffer,
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        filename: `${reportType.toLowerCase()}_report_${Date.now()}.xlsx`,
      };
    }

    return {
      title,
      reportType,
      recordCount: data.length,
      data,
    };
  }
}

export default new WarehouseService();
