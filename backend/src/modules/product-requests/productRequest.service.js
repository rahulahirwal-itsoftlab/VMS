import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { ROLES } from '../../zodSchema/index.js';
import approvalRepository from '../approvals/approval.repository.js';
import notificationService from '../notifications/notification.service.js';
import productRequestRepository, { ensureProductRequestSchema } from './productRequest.repository.js';
import { PRODUCT_REQUEST_STATUS } from './productRequest.constants.js';
import { buildActorMeta } from '../../utils/audit-helper.js';

const roundMoney = (val) => Math.round((Number(val || 0) + Number.EPSILON) * 100) / 100;

const getRequiredApprovalRole = () => ROLES.MANAGER;

const getCurrentApprovalLevelFromStatus = (status) => {
  if (status === PRODUCT_REQUEST_STATUS.PENDING_TEAM_LEAD) return 'TEAM_LEAD';
  if (status === PRODUCT_REQUEST_STATUS.PENDING_MANAGER) return 'MANAGER';
  if (status === PRODUCT_REQUEST_STATUS.PENDING_FINANCE_HEAD) return 'FINANCE_HEAD';
  return null;
};

const canUserActAtLevel = (userRole, currentStatus) => {
  if (userRole === ROLES.SUPER_ADMIN) return true;
  if (userRole === ROLES.TEAM_LEAD && currentStatus === PRODUCT_REQUEST_STATUS.PENDING_TEAM_LEAD) {
    return true;
  }
  if (userRole === ROLES.MANAGER && currentStatus === PRODUCT_REQUEST_STATUS.PENDING_MANAGER) {
    return true;
  }
  return false;
};

const getConfiguredApprovalStages = () => [
  { level: 1, role: ROLES.TEAM_LEAD },
  { level: 2, role: ROLES.MANAGER },
];

const formatActorName = (userObj) => {
  if (!userObj) return null;
  return `${userObj.first_name || ''} ${userObj.last_name || ''}`.trim() || userObj.email || null;
};

const PHASE_ORDER = {
  SUBMITTED: 1,
  RESUBMITTED: 2,
  APPROVED_TEAM_LEAD: 3,
  APPROVED_MANAGER: 4,
  APPROVED_FINANCE_HEAD: 5,
  APPROVED_FINAL: 6,
  CLARIFICATION_REQUESTED: 7,
  ON_HOLD: 7,
  REJECTED: 8,
  BLOCKED: 9,
};

const buildApprovalTimeline = (record, rawHistory = []) => {
  const stages = getConfiguredApprovalStages(record.total_estimated_amount);
  const chronological = [...rawHistory].sort((a, b) => {
    const tDiff = new Date(a.created_at || 0).getTime() - new Date(b.created_at || 0).getTime();
    if (tDiff !== 0) return tDiff;
    return (PHASE_ORDER[a.action] || 99) - (PHASE_ORDER[b.action] || 99);
  });

  let cycleStartIdx = 0;
  for (let i = chronological.length - 1; i >= 0; i -= 1) {
    if (chronological[i].action === 'RESUBMITTED') {
      cycleStartIdx = i;
      break;
    }
  }
  const cycleLogs = chronological.slice(cycleStartIdx);
  const isFinalized = ['APPROVED', 'PARTIALLY_ORDERED', 'PO_CREATED'].includes(record.status);
  const isRejected =
    record.status === PRODUCT_REQUEST_STATUS.REJECTED ||
    record.status === PRODUCT_REQUEST_STATUS.BLOCKED;
  const currentPendingApproverRole =
    getCurrentApprovalLevelFromStatus(record.status) ||
    (record.status === PRODUCT_REQUEST_STATUS.ON_HOLD ? record.current_approval_level || null : null);
  const currentPendingIdx = currentPendingApproverRole
    ? stages.findIndex((s) => s.role === currentPendingApproverRole)
    : -1;

  const timeline = stages.map(({ level, role }, stageIdx) => {
    const stagePendingStatus = `PENDING_${role}`;
    const approvalLog = cycleLogs.find(
      (entry) =>
        entry.from_status === stagePendingStatus &&
        (entry.action === `APPROVED_${role}` || entry.action === 'APPROVED_FINAL'),
    );
    if (approvalLog) {
      return {
        level,
        role,
        status: 'Approved',
        approverName: formatActorName(approvalLog.performed_by) || (isFinalized ? formatActorName(record.approved_by) : null),
        approverRole: approvalLog.performed_by?.role || role,
        decisionAt: approvalLog.created_at || null,
        remarks: approvalLog.remarks || null,
      };
    }

    const rejectLog = cycleLogs.find(
      (entry) =>
        entry.from_status === stagePendingStatus &&
        (entry.action === 'REJECTED' || entry.action === 'BLOCKED'),
    );
    if (rejectLog) {
      return {
        level,
        role,
        status: rejectLog.action === 'BLOCKED' ? 'Blocked' : 'Rejected',
        approverName: formatActorName(rejectLog.performed_by) || formatActorName(record.rejected_by),
        approverRole: rejectLog.performed_by?.role || role,
        decisionAt: rejectLog.created_at || record.rejected_at || null,
        remarks: record.rejection_reason || rejectLog.remarks || null,
      };
    }

    if (record.status === PRODUCT_REQUEST_STATUS.ON_HOLD) {
      const holdLog = [...cycleLogs]
        .reverse()
        .find((entry) => entry.from_status === stagePendingStatus && entry.action === 'ON_HOLD');
      if (holdLog) {
        return {
          level,
          role,
          status: 'On Hold',
          approverName: formatActorName(holdLog.performed_by),
          approverRole: holdLog.performed_by?.role || role,
          decisionAt: holdLog.created_at || null,
          remarks: record.clarification_remarks || holdLog.remarks || null,
        };
      }
    }

    if (record.status === PRODUCT_REQUEST_STATUS.CLARIFICATION_REQUIRED) {
      const clarifyLog = [...cycleLogs]
        .reverse()
        .find((entry) => entry.from_status === stagePendingStatus && entry.action === 'CLARIFICATION_REQUESTED');
      if (clarifyLog) {
        return {
          level,
          role,
          status: 'Returned for Correction',
          approverName: formatActorName(clarifyLog.performed_by),
          approverRole: clarifyLog.performed_by?.role || role,
          decisionAt: clarifyLog.created_at || null,
          remarks: record.clarification_remarks || clarifyLog.remarks || null,
        };
      }
    }

    if (record.status === stagePendingStatus) {
      return {
        level,
        role,
        status: 'Pending',
        approverName: null,
        approverRole: role,
        decisionAt: null,
        remarks: null,
      };
    }

    if (currentPendingIdx > stageIdx) {
      return {
        level,
        role,
        status: 'Approved',
        approverName: null,
        approverRole: role,
        decisionAt: null,
        remarks: null,
      };
    }

    if (isFinalized) {
      return {
        level,
        role,
        status: 'Completed',
        approverName: formatActorName(record.approved_by),
        approverRole: record.approved_by?.role || null,
        decisionAt: record.approved_at || null,
        remarks: 'Finalized by higher authority',
      };
    }

    if (isRejected) {
      return {
        level,
        role,
        status: 'Cancelled',
        approverName: null,
        approverRole: role,
        decisionAt: null,
        remarks: null,
      };
    }

    return {
      level,
      role,
      status: 'Not Started',
      approverName: null,
      approverRole: role,
      decisionAt: null,
      remarks: null,
    };
  });

  let nextApprovalStage = null;
  if (currentPendingApproverRole) {
    const idx = stages.findIndex((s) => s.role === currentPendingApproverRole);
    nextApprovalStage = idx !== -1 && idx + 1 < stages.length ? stages[idx + 1].role : 'FINAL_APPROVAL';
  } else if (isFinalized) {
    nextApprovalStage = 'COMPLETED';
  }

  return {
    approvalTimeline: timeline,
    currentPendingApproverRole,
    nextApprovalStage,
  };
};

const generateRequestNumber = async () => {
  await ensureProductRequestSchema();
  const year = new Date().getFullYear();
  let nextValue;

  try {
    const rows = await prisma.$queryRaw`SELECT nextval('product_request_number_seq')::bigint AS value`;
    nextValue = Number(rows?.[0]?.value || 0);
  } catch {
    const lastRecord = await prisma.productRequest.findFirst({
      where: { request_number: { startsWith: `PR-${year}` } },
      orderBy: { request_number: 'desc' },
      select: { request_number: true },
    });
    const match = lastRecord?.request_number?.match(/(\d+)$/);
    nextValue = (match ? parseInt(match[1], 10) : 0) + 1;
  }

  let candidate = `PR-${year}-${String(nextValue).padStart(4, '0')}`;
  let existing = await prisma.productRequest.findUnique({
    where: { request_number: candidate },
    select: { id: true },
  });
  while (existing) {
    nextValue += 1;
    candidate = `PR-${year}-${String(nextValue).padStart(4, '0')}`;
    existing = await prisma.productRequest.findUnique({
      where: { request_number: candidate },
      select: { id: true },
    });
  }

  return candidate;
};

const formatRecord = (record, approvalHistory = null, timelineMeta = null) => {
  const quantity = Number(record.quantity || 0);
  const orderedQuantity = Number(record.ordered_quantity || 0);
  const remainingQuantity = Math.max(0, Number((quantity - orderedQuantity).toFixed(3)));

  return {
    id: record.id,
    requestNumber: record.request_number,
    requesterId: record.requester_id,
    requesterName: record.requester_name,
    requesterEmail: record.requester_email || record.requester?.email || null,
    department: record.department,
    productName: record.product_name,
    productCode: record.product_code || null,
    productDescription: record.product_description || '',
    unit: record.unit || '',
    quantity,
    orderedQuantity,
    remainingQuantity,
    estimatedUnitPrice: Number(record.estimated_unit_price || 0),
    totalEstimatedAmount: Number(record.total_estimated_amount || 0),
    currency: record.currency || 'INR',
    priority: record.priority || 'MEDIUM',
    requiredDate: record.required_date,
    requestDate: record.request_date || record.created_at,
    businessJustification: record.business_justification,
    attachments: Array.isArray(record.attachments) ? record.attachments : [],
    status: record.status,
    currentApprovalLevel: record.current_approval_level,
    requiredApprovalRole: record.required_approval_role,
    clarificationRemarks: record.clarification_remarks || null,
    rejectionReason: record.rejection_reason || null,
    approvedAt: record.approved_at || null,
    rejectedAt: record.rejected_at || null,
    createdAt: record.created_at,
    updatedAt: record.updated_at,
    createdBy: record.created_by
      ? `${record.created_by.first_name || ''} ${record.created_by.last_name || ''}`.trim() || record.created_by.email
      : null,
    approvedBy: record.approved_by
      ? `${record.approved_by.first_name || ''} ${record.approved_by.last_name || ''}`.trim() || record.approved_by.email
      : null,
    rejectedBy: record.rejected_by
      ? `${record.rejected_by.first_name || ''} ${record.rejected_by.last_name || ''}`.trim() || record.rejected_by.email
      : null,
    purchaseOrders: Array.isArray(record.purchase_orders)
      ? record.purchase_orders.map((po) => ({
          id: po.id,
          poNumber: po.po_number,
          amount: Number(po.amount || 0),
          currency: po.currency || 'INR',
          status: po.status,
          orderDate: po.order_date,
          createdAt: po.created_at,
          vendorName: po.vendor?.name || null,
          vendorCode: po.vendor?.vendor_code || null,
        }))
      : [],
    ...(approvalHistory !== null && { approvalHistory }),
    ...(timelineMeta || {}),
  };
};

class ProductRequestService {
  async listProductRequests(query, user) {
    const page = Number(query.page || 1);
    const limit = Number(query.limit || 10);
    const baseWhere = {
      deleted_at: null,
      ...(user.role === ROLES.CASE_MANAGER && { created_by_id: user.id }),
    };

    const where = {
      ...baseWhere,
      ...(query.department && { department: { equals: query.department, mode: 'insensitive' } }),
      ...(query.status && { status: query.status }),
      ...(query.priority && { priority: query.priority }),
    };

    if (query.startDate || query.endDate) {
      where.request_date = {};
      if (query.startDate) {
        const start = new Date(`${query.startDate}T00:00:00.000Z`);
        if (!Number.isNaN(start.getTime())) where.request_date.gte = start;
      }
      if (query.endDate) {
        const end = new Date(`${query.endDate}T23:59:59.999Z`);
        if (!Number.isNaN(end.getTime())) where.request_date.lte = end;
      }
    }

    if (query.search && typeof query.search === 'string' && query.search.trim()) {
      const s = query.search.trim();
      where.OR = [
        { request_number: { contains: s, mode: 'insensitive' } },
        { product_name: { contains: s, mode: 'insensitive' } },
        { requester_name: { contains: s, mode: 'insensitive' } },
        { department: { contains: s, mode: 'insensitive' } },
      ];
    }

    const [{ records, total }, summary] = await Promise.all([
      productRequestRepository.findAll({
        where,
        skip: (page - 1) * limit,
        take: limit,
      }),
      productRequestRepository.getSummary(baseWhere),
    ]);

    return {
      productRequests: records.map((r) => formatRecord(r)),
      summary,
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  }

  async getProductRequestById(id, user) {
    const record = await productRequestRepository.findById(id);
    if (!record || record.deleted_at) {
      throw new ApiError(404, 'Product request not found.');
    }

    if (user.role === ROLES.CASE_MANAGER && record.created_by_id !== user.id) {
      throw new ApiError(403, 'You do not have permission to view this product request.');
    }

    const history = await approvalRepository.findByEntity('product_request', id);
    const formattedHistory = history.map((entry) => ({
      id: entry.id,
      action: entry.action,
      fromStatus: entry.from_status,
      toStatus: entry.to_status,
      remarks: entry.remarks,
      createdAt: entry.created_at,
      performedBy: entry.performed_by
        ? `${entry.performed_by.first_name || ''} ${entry.performed_by.last_name || ''}`.trim() || entry.performed_by.email
        : 'System',
      performedByRole: entry.performed_by?.role || null,
    }));

    return formatRecord(
      record,
      formattedHistory,
      buildApprovalTimeline(record, history),
    );
  }

  async createProductRequest(payload, files = [], user, req = null) {
    const quantity = Number(payload.quantity);
    const unitPrice = Number(payload.estimatedUnitPrice);
    const totalEstimatedAmount = roundMoney(quantity * unitPrice);
    const requiredApprovalRole = getRequiredApprovalRole(totalEstimatedAmount);
    const requestNumber = await generateRequestNumber();

    const uploadedAttachments = Array.isArray(files)
      ? files.map((file) => ({
          name: file.originalname,
          url: `/uploads/product-requests/${file.filename}`,
          mime: file.mimetype,
          size: file.size,
        }))
      : [];

    const created = await productRequestRepository.create({
      request_number: requestNumber,
      requester_id: user.id,
      requester_name: payload.requesterName,
      requester_email: payload.requesterEmail || user.email || null,
      department: payload.department,
      product_name: payload.productName,
      product_code: payload.productCode || null,
      product_description: payload.productDescription || null,
      unit: payload.unit || null,
      quantity,
      ordered_quantity: 0,
      estimated_unit_price: unitPrice,
      total_estimated_amount: totalEstimatedAmount,
      currency: payload.currency || 'INR',
      priority: payload.priority || 'MEDIUM',
      required_date: new Date(payload.requiredDate),
      request_date: new Date(),
      business_justification: payload.businessJustification,
      attachments: uploadedAttachments,
      status: PRODUCT_REQUEST_STATUS.PENDING_TEAM_LEAD,
      current_approval_level: 'TEAM_LEAD',
      required_approval_role: requiredApprovalRole,
      created_by_id: user.id,
    });

    await Promise.all([
      prisma.approvalLog.create({
        data: {
          entity_type: 'product_request',
          entity_id: created.id,
          action: 'SUBMITTED',
          from_status: null,
          to_status: PRODUCT_REQUEST_STATUS.PENDING_TEAM_LEAD,
          performed_by_id: user.id,
          remarks: `Product request ${requestNumber} submitted for Team Lead approval.`,
        },
      }),
      prisma.auditLog.create({
        data: {
          entity_type: 'product_request',
          entity_id: created.id,
          action: 'created',
          from_status: null,
          to_status: PRODUCT_REQUEST_STATUS.PENDING_TEAM_LEAD,
          performed_by_id: user.id,
          remarks: `Product request ${requestNumber} created for ${payload.productName}.`,
          new_value: {
            productRequestId: created.id,
            requestNumber,
            referenceNumber: requestNumber,
            productName: payload.productName,
            department: payload.department,
            quantity,
            totalEstimatedAmount,
            status: PRODUCT_REQUEST_STATUS.PENDING_TEAM_LEAD,
            ...buildActorMeta(user),
          },
          ip_address: req?.ip || null,
          user_agent: req?.headers?.['user-agent'] || null,
        },
      }),
      notificationService
        .createNotificationsForRole(
          ROLES.TEAM_LEAD,
          'PRODUCT_REQUEST_SUBMITTED',
          'New Product Request Submitted',
          `${requestNumber} (${payload.productName}) requires Team Lead approval.`,
          'product_request',
          created.id,
        )
        .catch(() => {}),
    ]);

    return formatRecord(created);
  }

  async resubmitProductRequest(id, payload, files = [], user, req = null) {
    const existing = await productRequestRepository.findById(id);
    if (!existing || existing.deleted_at) {
      throw new ApiError(404, 'Product request not found.');
    }

    if (user.role === ROLES.CASE_MANAGER && existing.created_by_id !== user.id) {
      throw new ApiError(403, 'You can only resubmit your own product requests.');
    }

    if (
      existing.status !== PRODUCT_REQUEST_STATUS.CLARIFICATION_REQUIRED &&
      existing.status !== PRODUCT_REQUEST_STATUS.ON_HOLD
    ) {
      throw new ApiError(400, 'Only requests awaiting clarification or on hold can be resubmitted.');
    }

    const quantity = payload.quantity !== undefined ? Number(payload.quantity) : Number(existing.quantity);
    const unitPrice = payload.estimatedUnitPrice !== undefined
      ? Number(payload.estimatedUnitPrice)
      : Number(existing.estimated_unit_price);
    const totalEstimatedAmount = roundMoney(quantity * unitPrice);
    const requiredApprovalRole = getRequiredApprovalRole(totalEstimatedAmount);

    const existingAttachments = Array.isArray(existing.attachments) ? existing.attachments : [];
    const newAttachments = Array.isArray(files)
      ? files.map((file) => ({
          name: file.originalname,
          url: `/uploads/product-requests/${file.filename}`,
          mime: file.mimetype,
          size: file.size,
        }))
      : [];

    const updated = await productRequestRepository.update(id, {
      ...(payload.requesterName && { requester_name: payload.requesterName }),
      ...(payload.requesterEmail !== undefined && { requester_email: payload.requesterEmail || null }),
      ...(payload.department && { department: payload.department }),
      ...(payload.productName && { product_name: payload.productName }),
      ...(payload.productCode !== undefined && { product_code: payload.productCode || null }),
      ...(payload.productDescription !== undefined && { product_description: payload.productDescription || null }),
      ...(payload.unit !== undefined && { unit: payload.unit || null }),
      quantity,
      estimated_unit_price: unitPrice,
      total_estimated_amount: totalEstimatedAmount,
      ...(payload.priority && { priority: payload.priority }),
      ...(payload.requiredDate && { required_date: new Date(payload.requiredDate) }),
      ...(payload.businessJustification && { business_justification: payload.businessJustification }),
      attachments: [...existingAttachments, ...newAttachments],
      status: PRODUCT_REQUEST_STATUS.PENDING_TEAM_LEAD,
      current_approval_level: 'TEAM_LEAD',
      required_approval_role: requiredApprovalRole,
      clarification_remarks: null,
    });

    await Promise.all([
      prisma.approvalLog.create({
        data: {
          entity_type: 'product_request',
          entity_id: id,
          action: 'RESUBMITTED',
          from_status: existing.status,
          to_status: PRODUCT_REQUEST_STATUS.PENDING_TEAM_LEAD,
          performed_by_id: user.id,
          remarks: payload.remarks?.trim() || 'Clarification provided and request resubmitted for approval.',
        },
      }),
      prisma.auditLog.create({
        data: {
          entity_type: 'product_request',
          entity_id: id,
          action: 'resubmitted',
          from_status: existing.status,
          to_status: PRODUCT_REQUEST_STATUS.PENDING_TEAM_LEAD,
          performed_by_id: user.id,
          remarks: `Product request ${existing.request_number} resubmitted after clarification.`,
          new_value: {
            productRequestId: id,
            requestNumber: existing.request_number,
            referenceNumber: existing.request_number,
            productName: updated.product_name || existing.product_name,
            department: updated.department || existing.department,
            status: PRODUCT_REQUEST_STATUS.PENDING_TEAM_LEAD,
            ...buildActorMeta(user),
          },
          ip_address: req?.ip || null,
          user_agent: req?.headers?.['user-agent'] || null,
        },
      }),
    ]);

    return formatRecord(updated);
  }

  async approveProductRequest(id, remarks = '', user, req = null) {
    const existing = await productRequestRepository.findById(id);
    if (!existing || existing.deleted_at) {
      throw new ApiError(404, 'Product request not found.');
    }

    const currentLevel = getCurrentApprovalLevelFromStatus(existing.status);
    if (!currentLevel) {
      throw new ApiError(400, `Product request in status "${existing.status}" cannot be approved.`);
    }

    if (!canUserActAtLevel(user.role, existing.status)) {
      throw new ApiError(
        403,
        `Your role (${user.role}) does not have approval authority at stage ${existing.status}.`,
      );
    }

    if (existing.created_by_id === user.id && user.role !== ROLES.SUPER_ADMIN) {
      throw new ApiError(403, 'You cannot approve your own product request.');
    }

    let nextStatus = PRODUCT_REQUEST_STATUS.APPROVED;
    let nextLevel = null;

    if (existing.status === PRODUCT_REQUEST_STATUS.PENDING_TEAM_LEAD) {
      if (user.role !== ROLES.SUPER_ADMIN) {
        nextStatus = PRODUCT_REQUEST_STATUS.PENDING_MANAGER;
        nextLevel = 'MANAGER';
      }
    }

    const isFinalApproval = nextStatus === PRODUCT_REQUEST_STATUS.APPROVED;

    const updated = await productRequestRepository.update(id, {
      status: nextStatus,
      current_approval_level: nextLevel,
      clarification_remarks: null,
      rejection_reason: null,
      ...(isFinalApproval && {
        approved_by_id: user.id,
        approved_at: new Date(),
      }),
    });

    const actionLabel = isFinalApproval ? 'APPROVED_FINAL' : `APPROVED_${currentLevel}`;
    await Promise.all([
      prisma.approvalLog.create({
        data: {
          entity_type: 'product_request',
          entity_id: id,
          action: actionLabel,
          from_status: existing.status,
          to_status: nextStatus,
          performed_by_id: user.id,
          remarks: remarks?.trim() || `Approved at ${currentLevel} stage.`,
        },
      }),
      prisma.auditLog.create({
        data: {
          entity_type: 'product_request',
          entity_id: id,
          action: 'approved',
          from_status: existing.status,
          to_status: nextStatus,
          performed_by_id: user.id,
          remarks: remarks?.trim() || `Product request ${existing.request_number} approved (${existing.status} -> ${nextStatus}).`,
          new_value: {
            productRequestId: id,
            requestNumber: existing.request_number,
            referenceNumber: existing.request_number,
            productName: existing.product_name,
            department: existing.department,
            status: nextStatus,
            ...buildActorMeta(user),
          },
          ip_address: req?.ip || null,
          user_agent: req?.headers?.['user-agent'] || null,
        },
      }),
      ...(existing.created_by_id
        ? [
            notificationService
              .createNotification(
                existing.created_by_id,
                'PRODUCT_REQUEST_APPROVED',
                isFinalApproval ? 'Product Request Approved' : 'Product Request Progressed',
                isFinalApproval
                  ? `${existing.request_number} is approved and ready for Purchase Order creation.`
                  : `${existing.request_number} moved to ${nextStatus}.`,
                'product_request',
                id,
              )
              .catch(() => {}),
          ]
        : []),
      ...(nextLevel
        ? [
            notificationService
              .createNotificationsForRole(
                nextLevel,
                'PRODUCT_REQUEST_APPROVAL_REQUIRED',
                'Product Request Requires Approval',
                `${existing.request_number} (${existing.product_name}) requires ${nextLevel === 'MANAGER' ? 'Manager' : 'Finance Head'} approval.`,
                'product_request',
                id,
              )
              .catch(() => {}),
          ]
        : []),
    ]);

    return formatRecord(updated);
  }

  async _applyDecisionWithReason(
    id,
    user,
    req,
    {
      actionVerb,
      actionErrorVerb,
      nextStatus,
      nextApprovalLevel = null,
      updateFields = {},
      approvalAction,
      auditAction,
      auditRemarks,
      remarks,
      notificationType,
      notificationTitle,
      notificationMessage,
    },
  ) {
    const existing = await productRequestRepository.findById(id);
    if (!existing || existing.deleted_at) {
      throw new ApiError(404, 'Product request not found.');
    }

    const currentLevel = getCurrentApprovalLevelFromStatus(existing.status);
    if (!currentLevel) {
      throw new ApiError(400, `Product request in status "${existing.status}" cannot be ${actionErrorVerb}.`);
    }

    if (!canUserActAtLevel(user.role, existing.status)) {
      throw new ApiError(
        403,
        `Your role (${user.role}) cannot ${actionVerb} requests at stage ${existing.status}.`,
      );
    }

    if (existing.created_by_id === user.id && user.role !== ROLES.SUPER_ADMIN) {
      throw new ApiError(403, `You cannot ${actionVerb} your own product request.`);
    }

    const cleanRemarks = String(remarks || '').trim();
    const resolvedLevel = nextApprovalLevel === 'KEEP_CURRENT' ? currentLevel : nextApprovalLevel;

    const updated = await productRequestRepository.update(id, {
      status: nextStatus,
      current_approval_level: resolvedLevel,
      ...updateFields,
    });

    await Promise.all([
      prisma.approvalLog.create({
        data: {
          entity_type: 'product_request',
          entity_id: id,
          action: approvalAction,
          from_status: existing.status,
          to_status: nextStatus,
          performed_by_id: user.id,
          remarks: cleanRemarks,
        },
      }),
      prisma.auditLog.create({
        data: {
          entity_type: 'product_request',
          entity_id: id,
          action: auditAction,
          from_status: existing.status,
          to_status: nextStatus,
          performed_by_id: user.id,
          remarks: auditRemarks(existing, cleanRemarks),
          new_value: {
            productRequestId: id,
            requestNumber: existing.request_number,
            referenceNumber: existing.request_number,
            productName: existing.product_name,
            department: existing.department,
            reason: cleanRemarks || null,
            status: nextStatus,
            ...buildActorMeta(user),
          },
          ip_address: req?.ip || null,
          user_agent: req?.headers?.['user-agent'] || null,
        },
      }),
      ...(existing.created_by_id
        ? [
            notificationService
              .createNotification(
                existing.created_by_id,
                notificationType,
                notificationTitle,
                notificationMessage(existing, cleanRemarks),
                'product_request',
                id,
              )
              .catch(() => {}),
          ]
        : []),
    ]);

    return formatRecord(updated);
  }

  async rejectProductRequest(id, rejectionReason, user, req = null) {
    const cleanReason = String(rejectionReason || '').trim();
    return this._applyDecisionWithReason(id, user, req, {
      actionVerb: 'reject',
      actionErrorVerb: 'rejected',
      nextStatus: PRODUCT_REQUEST_STATUS.REJECTED,
      updateFields: {
        rejection_reason: cleanReason,
        rejected_by_id: user.id,
        rejected_at: new Date(),
      },
      approvalAction: 'REJECTED',
      auditAction: 'rejected',
      remarks: cleanReason,
      auditRemarks: (existing, r) => `Product request ${existing.request_number} rejected: ${r}`,
      notificationType: 'PRODUCT_REQUEST_REJECTED',
      notificationTitle: 'Product Request Rejected',
      notificationMessage: (existing, r) => `${existing.request_number} was rejected: ${r}`,
    });
  }

  async requestClarification(id, remarks, user, req = null) {
    const cleanRemarks = String(remarks || '').trim();
    return this._applyDecisionWithReason(id, user, req, {
      actionVerb: 'request clarification on',
      actionErrorVerb: 'returned for clarification',
      nextStatus: PRODUCT_REQUEST_STATUS.CLARIFICATION_REQUIRED,
      updateFields: {
        clarification_remarks: cleanRemarks,
      },
      approvalAction: 'CLARIFICATION_REQUESTED',
      auditAction: 'clarification_requested',
      remarks: cleanRemarks,
      auditRemarks: (existing, r) => `Clarification requested on ${existing.request_number}: ${r}`,
      notificationType: 'PRODUCT_REQUEST_CLARIFICATION',
      notificationTitle: 'Clarification Requested',
      notificationMessage: (existing, r) => `${existing.request_number} requires clarification: ${r}`,
    });
  }

  async holdProductRequest(id, reason, user, req = null) {
    const cleanReason = String(reason || '').trim();
    return this._applyDecisionWithReason(id, user, req, {
      actionVerb: 'place on hold',
      actionErrorVerb: 'placed on hold',
      nextStatus: PRODUCT_REQUEST_STATUS.ON_HOLD,
      nextApprovalLevel: 'KEEP_CURRENT',
      updateFields: {
        clarification_remarks: cleanReason,
      },
      approvalAction: 'ON_HOLD',
      auditAction: 'on_hold',
      remarks: cleanReason,
      auditRemarks: (existing, r) => `Product request ${existing.request_number} placed on hold: ${r}`,
      notificationType: 'PRODUCT_REQUEST_ON_HOLD',
      notificationTitle: 'Product Request On Hold',
      notificationMessage: (existing, r) => `${existing.request_number} was placed on hold: ${r}`,
    });
  }

  async blockProductRequest(id, reason, user, req = null) {
    const cleanReason = String(reason || '').trim();
    return this._applyDecisionWithReason(id, user, req, {
      actionVerb: 'block',
      actionErrorVerb: 'blocked',
      nextStatus: PRODUCT_REQUEST_STATUS.BLOCKED,
      updateFields: {
        rejection_reason: cleanReason,
        rejected_by_id: user.id,
        rejected_at: new Date(),
      },
      approvalAction: 'BLOCKED',
      auditAction: 'blocked',
      remarks: cleanReason,
      auditRemarks: (existing, r) => `Product request ${existing.request_number} blocked: ${r}`,
      notificationType: 'PRODUCT_REQUEST_BLOCKED',
      notificationTitle: 'Product Request Blocked',
      notificationMessage: (existing, r) => `${existing.request_number} was blocked: ${r}`,
    });
  }
}

export default new ProductRequestService();
