import prisma from '../../config/prisma.js';

class WarehouseRepository {
  // ─── Warehouses ─────────────────────────────────────────────────────────────

  async createWarehouse(data, tx = null) {
    const client = tx || prisma;
    return client.warehouse.create({ data });
  }

  async updateWarehouse(id, data, tx = null) {
    const client = tx || prisma;
    return client.warehouse.update({
      where: { id },
      data,
    });
  }

  async findWarehouseById(id) {
    return prisma.warehouse.findUnique({
      where: { id },
      include: {
        _count: {
          select: {
            stocks: true,
            inward_receipts: true,
            outward_issues: true,
          },
        },
      },
    });
  }

  async findWarehouseByCode(code) {
    return prisma.warehouse.findUnique({
      where: { code },
    });
  }

  async findWarehouses({ where = {}, skip = 0, take = 50, orderBy = { created_at: 'desc' } }) {
    const [warehouses, total] = await Promise.all([
      prisma.warehouse.findMany({
        where,
        skip,
        take,
        orderBy,
        include: {
          _count: {
            select: {
              stocks: true,
            },
          },
        },
      }),
      prisma.warehouse.count({ where }),
    ]);
    return { warehouses, total };
  }

  // ─── Items ──────────────────────────────────────────────────────────────────

  async createItem(data, tx = null) {
    const client = tx || prisma;
    return client.inventoryItem.create({ data });
  }

  async updateItem(id, data, tx = null) {
    const client = tx || prisma;
    return client.inventoryItem.update({
      where: { id },
      data,
    });
  }

  async findItemById(id) {
    return prisma.inventoryItem.findUnique({
      where: { id },
      include: {
        warehouse_stocks: {
          include: {
            warehouse: {
              select: { id: true, code: true, name: true, city: true },
            },
          },
        },
      },
    });
  }

  async findItemByCode(item_code) {
    return prisma.inventoryItem.findUnique({
      where: { item_code },
    });
  }

  async findItems({ where = {}, skip = 0, take = 50, orderBy = { created_at: 'desc' } }) {
    const [items, total] = await Promise.all([
      prisma.inventoryItem.findMany({
        where,
        skip,
        take,
        orderBy,
        include: {
          warehouse_stocks: {
            select: {
              total_quantity: true,
              available_quantity: true,
              reserved_quantity: true,
              in_transit_quantity: true,
              damaged_quantity: true,
            },
          },
        },
      }),
      prisma.inventoryItem.count({ where }),
    ]);
    return { items, total };
  }

  // ─── Stocks ─────────────────────────────────────────────────────────────────

  async findStock(warehouse_id, item_id, tx = null) {
    const client = tx || prisma;
    return client.warehouseStock.findUnique({
      where: {
        warehouse_id_item_id: {
          warehouse_id,
          item_id,
        },
      },
      include: {
        warehouse: true,
        item: true,
      },
    });
  }

  async upsertStock(warehouse_id, item_id, data, tx = null) {
    const client = tx || prisma;
    return client.warehouseStock.upsert({
      where: {
        warehouse_id_item_id: {
          warehouse_id,
          item_id,
        },
      },
      create: {
        warehouse_id,
        item_id,
        ...data,
      },
      update: data,
      include: {
        warehouse: true,
        item: true,
      },
    });
  }

  async updateStock(id, data, tx = null) {
    const client = tx || prisma;
    return client.warehouseStock.update({
      where: { id },
      data,
      include: {
        warehouse: true,
        item: true,
      },
    });
  }

  async findStocks({ where = {}, skip = 0, take = 50, orderBy = { updated_at: 'desc' } }) {
    const [stocks, total] = await Promise.all([
      prisma.warehouseStock.findMany({
        where,
        skip,
        take,
        orderBy,
        include: {
          warehouse: {
            select: { id: true, code: true, name: true, city: true },
          },
          item: true,
        },
      }),
      prisma.warehouseStock.count({ where }),
    ]);
    return { stocks, total };
  }

  // ─── Inward Receipts ────────────────────────────────────────────────────────

  async createInward(data, tx = null) {
    const client = tx || prisma;
    return client.stockInward.create({
      data,
      include: {
        warehouse: true,
        vendor: true,
        purchase_order: true,
        grn: true,
        items: {
          include: {
            item: true,
          },
        },
      },
    });
  }

  async findInwardById(id) {
    return prisma.stockInward.findUnique({
      where: { id },
      include: {
        warehouse: true,
        vendor: true,
        purchase_order: {
          select: { id: true, po_number: true, status: true },
        },
        grn: {
          select: { id: true, grn_number: true, status: true },
        },
        created_by: {
          select: { id: true, first_name: true, last_name: true, email: true, role: true },
        },
        items: {
          include: {
            item: true,
          },
        },
      },
    });
  }

  async findInwardByGrnId(goods_receipt_note_id) {
    return prisma.stockInward.findFirst({
      where: { goods_receipt_note_id },
      include: {
        warehouse: true,
        items: true,
      },
    });
  }

  async findInwards({ where = {}, skip = 0, take = 50, orderBy = { created_at: 'desc' } }) {
    const [inwards, total] = await Promise.all([
      prisma.stockInward.findMany({
        where,
        skip,
        take,
        orderBy,
        include: {
          warehouse: { select: { id: true, code: true, name: true } },
          vendor: { select: { id: true, name: true, vendor_code: true } },
          purchase_order: { select: { id: true, po_number: true } },
          grn: { select: { id: true, grn_number: true } },
          created_by: { select: { id: true, first_name: true, last_name: true } },
          items: {
            include: {
              item: { select: { id: true, item_code: true, item_name: true, uom: true } },
            },
          },
        },
      }),
      prisma.stockInward.count({ where }),
    ]);
    return { inwards, total };
  }

  // ─── Outward Issues ─────────────────────────────────────────────────────────

  async createOutward(data, tx = null) {
    const client = tx || prisma;
    return client.stockOutward.create({
      data,
      include: {
        warehouse: true,
        items: {
          include: {
            item: true,
          },
        },
      },
    });
  }

  async findOutwardById(id) {
    return prisma.stockOutward.findUnique({
      where: { id },
      include: {
        warehouse: true,
        created_by: {
          select: { id: true, first_name: true, last_name: true, email: true, role: true },
        },
        items: {
          include: {
            item: true,
          },
        },
      },
    });
  }

  async findOutwards({ where = {}, skip = 0, take = 50, orderBy = { created_at: 'desc' } }) {
    const [outwards, total] = await Promise.all([
      prisma.stockOutward.findMany({
        where,
        skip,
        take,
        orderBy,
        include: {
          warehouse: { select: { id: true, code: true, name: true } },
          created_by: { select: { id: true, first_name: true, last_name: true } },
          items: {
            include: {
              item: { select: { id: true, item_code: true, item_name: true, uom: true } },
            },
          },
        },
      }),
      prisma.stockOutward.count({ where }),
    ]);
    return { outwards, total };
  }

  // ─── Transfers ──────────────────────────────────────────────────────────────

  async createTransfer(data, tx = null) {
    const client = tx || prisma;
    return client.stockTransfer.create({
      data,
      include: {
        source_warehouse: true,
        destination_warehouse: true,
        items: {
          include: { item: true },
        },
        history: true,
      },
    });
  }

  async updateTransfer(id, data, tx = null) {
    const client = tx || prisma;
    return client.stockTransfer.update({
      where: { id },
      data,
      include: {
        source_warehouse: true,
        destination_warehouse: true,
        items: {
          include: { item: true },
        },
        history: true,
      },
    });
  }

  async updateTransferItem(id, data, tx = null) {
    const client = tx || prisma;
    return client.stockTransferItem.update({
      where: { id },
      data,
    });
  }

  async addTransferHistory(data, tx = null) {
    const client = tx || prisma;
    return client.stockTransferHistory.create({
      data,
      include: {
        performed_by: {
          select: { id: true, first_name: true, last_name: true, role: true },
        },
      },
    });
  }

  async findTransferById(id) {
    return prisma.stockTransfer.findUnique({
      where: { id },
      include: {
        source_warehouse: true,
        destination_warehouse: true,
        created_by: {
          select: { id: true, first_name: true, last_name: true, email: true, role: true },
        },
        approved_by: {
          select: { id: true, first_name: true, last_name: true, email: true, role: true },
        },
        items: {
          include: {
            item: true,
          },
        },
        history: {
          orderBy: { created_at: 'asc' },
          include: {
            performed_by: {
              select: { id: true, first_name: true, last_name: true, role: true },
            },
          },
        },
      },
    });
  }

  async findTransfers({ where = {}, skip = 0, take = 50, orderBy = { created_at: 'desc' } }) {
    const [transfers, total] = await Promise.all([
      prisma.stockTransfer.findMany({
        where,
        skip,
        take,
        orderBy,
        include: {
          source_warehouse: { select: { id: true, code: true, name: true } },
          destination_warehouse: { select: { id: true, code: true, name: true } },
          created_by: { select: { id: true, first_name: true, last_name: true } },
          approved_by: { select: { id: true, first_name: true, last_name: true } },
          items: {
            include: {
              item: { select: { id: true, item_code: true, item_name: true, uom: true } },
            },
          },
        },
      }),
      prisma.stockTransfer.count({ where }),
    ]);
    return { transfers, total };
  }

  // ─── Adjustments ────────────────────────────────────────────────────────────

  async createAdjustment(data, tx = null) {
    const client = tx || prisma;
    return client.stockAdjustment.create({
      data,
      include: {
        warehouse: true,
        items: {
          include: { item: true },
        },
      },
    });
  }

  async updateAdjustment(id, data, tx = null) {
    const client = tx || prisma;
    return client.stockAdjustment.update({
      where: { id },
      data,
      include: {
        warehouse: true,
        items: {
          include: { item: true },
        },
      },
    });
  }

  async findAdjustmentById(id) {
    return prisma.stockAdjustment.findUnique({
      where: { id },
      include: {
        warehouse: true,
        requested_by: {
          select: { id: true, first_name: true, last_name: true, email: true, role: true },
        },
        approved_by: {
          select: { id: true, first_name: true, last_name: true, email: true, role: true },
        },
        items: {
          include: {
            item: true,
          },
        },
      },
    });
  }

  async findAdjustments({ where = {}, skip = 0, take = 50, orderBy = { created_at: 'desc' } }) {
    const [adjustments, total] = await Promise.all([
      prisma.stockAdjustment.findMany({
        where,
        skip,
        take,
        orderBy,
        include: {
          warehouse: { select: { id: true, code: true, name: true } },
          requested_by: { select: { id: true, first_name: true, last_name: true } },
          approved_by: { select: { id: true, first_name: true, last_name: true } },
          items: {
            include: {
              item: { select: { id: true, item_code: true, item_name: true, uom: true } },
            },
          },
        },
      }),
      prisma.stockAdjustment.count({ where }),
    ]);
    return { adjustments, total };
  }

  // ─── Movements ──────────────────────────────────────────────────────────────

  async createMovement(data, tx = null) {
    const client = tx || prisma;
    return client.stockMovement.create({
      data,
      include: {
        item: true,
        warehouse: true,
      },
    });
  }

  async findMovements({ where = {}, skip = 0, take = 50, orderBy = { transaction_date: 'desc' } }) {
    const [movements, total] = await Promise.all([
      prisma.stockMovement.findMany({
        where,
        skip,
        take,
        orderBy,
        include: {
          warehouse: { select: { id: true, code: true, name: true } },
          item: { select: { id: true, item_code: true, item_name: true, uom: true } },
          performed_by: { select: { id: true, first_name: true, last_name: true } },
        },
      }),
      prisma.stockMovement.count({ where }),
    ]);
    return { movements, total };
  }
}

export default new WarehouseRepository();
