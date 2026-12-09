import asyncHandler from '../../middleware/asyncHandler.middleware.js';
import auditService from './audit.service.js';

class AuditController {
  /**
   * @desc    Get paginated audit logs (system-wide activity log)
   * @route   GET /api/v1/audit-logs
   * @access  Private (SUPER_ADMIN / authorized Finance Head)
   * @query   entityType, entityId, action, performedById, role, warehouseId, status, dateFrom, dateTo, search, page, limit
   */
  getAuditLogs = asyncHandler(async (req, res) => {
    const result = await auditService.getAuditLogs(req.query, req.user);
    res.status(200).json({
      success: true,
      message: 'Audit logs retrieved successfully.',
      ...result,
    });
  });

  /**
   * @desc    Get filter lookup options for Operational Audit Logs
   * @route   GET /api/v1/audit-logs/filters
   * @access  Private (VIEW_AUDIT_LOGS)
   */
  getAuditFilterOptions = asyncHandler(async (req, res) => {
    const data = await auditService.getAuditFilterOptions(req.user);
    res.status(200).json({
      success: true,
      message: 'Audit filter options retrieved successfully.',
      data,
    });
  });

  /**
   * @desc    Get a single audit log entry with related timeline and transaction details
   * @route   GET /api/v1/audit-logs/:id
   * @access  Private (SUPER_ADMIN / authorized Finance Head)
   */
  getAuditLogById = asyncHandler(async (req, res) => {
    const log = await auditService.getAuditLogById(req.params.id, req.user);
    res.status(200).json({
      success: true,
      data: log,
    });
  });
}

export default new AuditController();
