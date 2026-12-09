import prisma from '../../config/prisma.js';

const PENDING_RECEIPT_NOTIFICATION_TYPES = [
  'RECEIPT_SUBMITTED',
  'RECEIPT_VERIFICATION_ASSIGNED',
];

const VERIFIABLE_RECEIPT_STATUSES = [
  'PENDING_VERIFICATION',
  'UNDER_REVIEW',
  'ON_HOLD',
  'HOLD',
];

const resolveReceiptTierRole = (receipt) => {
  if (!receipt) return null;
  if (receipt.required_approval_role) return receipt.required_approval_role;
  const amount = Number(receipt.total_amount || 0);
  if (amount > 100000) return 'FINANCE_HEAD';
  if (amount > 10000) return 'MANAGER';
  return 'TEAM_LEAD';
};

class NotificationRepository {
  /**
   * Build Prisma where-filter ensuring receipt_document notifications point only
   * to existing (non-deleted) GRNs, and pending verification notifications only
   * surface when the GRN is still awaiting verification by this user's role.
   */
  async buildReceiptNotificationScopeWhere(userId) {
    if (
      !userId ||
      typeof prisma?.notification?.findMany !== 'function' ||
      typeof prisma?.goodsReceiptNote?.findMany !== 'function'
    ) {
      return null;
    }

    const [user, receiptEntityRows] = await Promise.all([
      typeof prisma?.user?.findUnique === 'function'
        ? prisma.user.findUnique({ where: { id: userId }, select: { role: true } })
        : Promise.resolve(null),
      prisma.notification.findMany({
        where: {
          user_id: userId,
          entity_type: 'receipt_document',
          entity_id: { not: null },
        },
        select: { entity_id: true },
        distinct: ['entity_id'],
      }),
    ]);

    const receiptEntityIds = receiptEntityRows.map((r) => r.entity_id).filter(Boolean);
    if (receiptEntityIds.length === 0) return null;

    const liveReceipts = await prisma.goodsReceiptNote.findMany({
      where: {
        id: { in: receiptEntityIds },
        deleted_at: null,
      },
      select: {
        id: true,
        status: true,
        required_approval_role: true,
        total_amount: true,
      },
    });

    const userRole = user?.role || null;
    const existingReceiptIds = [];
    const activePendingReceiptIds = [];

    for (const grn of liveReceipts) {
      existingReceiptIds.push(grn.id);
      const status = String(grn.status || '').trim().toUpperCase();
      if (!VERIFIABLE_RECEIPT_STATUSES.includes(status)) continue;

      const requiredRole = resolveReceiptTierRole(grn);
      if (userRole === 'SUPER_ADMIN' || !userRole || !requiredRole || requiredRole === userRole) {
        activePendingReceiptIds.push(grn.id);
      }
    }

    return {
      OR: [
        { entity_type: null },
        { entity_type: { not: 'receipt_document' } },
        {
          AND: [
            { entity_type: 'receipt_document' },
            { entity_id: { in: existingReceiptIds } },
            { type: { notIn: PENDING_RECEIPT_NOTIFICATION_TYPES } },
          ],
        },
        {
          AND: [
            { entity_type: 'receipt_document' },
            { entity_id: { in: activePendingReceiptIds } },
            { type: { in: PENDING_RECEIPT_NOTIFICATION_TYPES } },
          ],
        },
      ],
    };
  }

  /**
   * Create a new notification for a user.
   */
  async create(data, tx = null) {
    const client = tx || prisma;
    return client.notification.create({ data });
  }

  /**
   * Create multiple notifications at once (bulk).
   */
  async createMany(notifications, tx = null) {
    const client = tx || prisma;
    return client.notification.createMany({ data: notifications });
  }

  /**
   * Find all notifications for a user with pagination.
   */
  async findAll({ userId, isRead, type, entityType, createdFrom, createdTo, skip = 0, take = 20 }) {
    const receiptScope = await this.buildReceiptNotificationScopeWhere(userId);
    const baseWhere = {
      user_id: userId,
      ...(isRead !== undefined && { is_read: isRead }),
      ...(type && { type }),
      ...(entityType && { entity_type: entityType }),
      ...((createdFrom || createdTo) && {
        created_at: {
          ...(createdFrom && { gte: createdFrom }),
          ...(createdTo && { lte: createdTo }),
        },
      }),
    };

    const where = receiptScope ? { AND: [baseWhere, receiptScope] } : baseWhere;
    const unreadWhere = receiptScope
      ? { AND: [{ user_id: userId, is_read: false }, receiptScope] }
      : { user_id: userId, is_read: false };

    const [notifications, total, unreadCount] = await Promise.all([
      prisma.notification.findMany({
        where,
        skip,
        take,
        orderBy: { created_at: 'desc' },
      }),
      prisma.notification.count({ where }),
      prisma.notification.count({ where: unreadWhere }),
    ]);

    return { notifications, total, unreadCount };
  }

  async findByIdForUser(id, userId) {
    const receiptScope = await this.buildReceiptNotificationScopeWhere(userId);
    const where = receiptScope
      ? { AND: [{ id, user_id: userId }, receiptScope] }
      : { id, user_id: userId };
    return prisma.notification.findFirst({ where });
  }

  /**
   * Mark a single notification as read.
   */
  async markAsRead(id, userId) {
    return prisma.notification.updateMany({
      where: { id, user_id: userId },
      data: { is_read: true, read_at: new Date() },
    });
  }

  /**
   * Mark all notifications as read for a user.
   */
  async markAllAsRead(userId) {
    return prisma.notification.updateMany({
      where: { user_id: userId, is_read: false },
      data: { is_read: true, read_at: new Date() },
    });
  }

  /**
   * Count unread notifications for a user.
   */
  async countUnread(userId) {
    const receiptScope = await this.buildReceiptNotificationScopeWhere(userId);
    const where = receiptScope
      ? { AND: [{ user_id: userId, is_read: false }, receiptScope] }
      : { user_id: userId, is_read: false };
    return prisma.notification.count({ where });
  }

  async deleteForUser(id, userId) {
    return prisma.notification.deleteMany({
      where: { id, user_id: userId },
    });
  }
}

export default new NotificationRepository();
