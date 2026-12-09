import prisma from '../config/prisma.js';

const SENSITIVE_KEY_FRAGMENTS = [
  'password',
  'password_hash',
  'refresh_token',
  'access_token',
  'temporary_password',
  'reset_token',
  'token',
  'authorization',
  'cookie',
  'secret',
  'otp',
  'bank_account_no',
  'account_number',
  'ifsc',
  'cvv',
];

export const sanitizeAuditPayload = (value) => {
  if (Array.isArray(value)) return value.map(sanitizeAuditPayload);
  if (value instanceof Date) return value.toISOString();
  if (!value || typeof value !== 'object') return value;

  return Object.entries(value).reduce((safe, [key, item]) => {
    const normalized = String(key).toLowerCase();
    if (SENSITIVE_KEY_FRAGMENTS.some((frag) => normalized.includes(frag))) {
      return safe;
    }
    safe[key] = sanitizeAuditPayload(item);
    return safe;
  }, {});
};

export const actorDisplayName = (user) => {
  if (!user) return 'System';
  const fullName = `${user.first_name || ''} ${user.last_name || ''}`.trim();
  return fullName || user.email || 'System';
};

export const buildActorMeta = (user) => ({
  actorId: user?.id || null,
  actorName: actorDisplayName(user),
  actorRole: user?.role || null,
});

/**
 * Write a sanitized audit record safely inside an existing transaction (`tx`) or root Prisma client.
 * Never overrides authenticated `performed_by_id` from client input.
 */
export const createAuditEntry = async (
  client,
  {
    entityType,
    entityId,
    action,
    fromStatus = null,
    toStatus = null,
    user = null,
    performedById = null,
    remarks = null,
    oldValue = null,
    newValue = null,
    req = null,
  },
) => {
  const db = client || prisma;
  const resolvedActorId = user?.id || performedById || null;
  const safeOld = oldValue !== null && oldValue !== undefined ? sanitizeAuditPayload(oldValue) : undefined;
  const enrichedNew =
    newValue && typeof newValue === 'object' && !Array.isArray(newValue)
      ? sanitizeAuditPayload({
          ...(user ? buildActorMeta(user) : {}),
          ...newValue,
        })
      : newValue !== null && newValue !== undefined
        ? sanitizeAuditPayload(newValue)
        : user
          ? buildActorMeta(user)
          : undefined;

  return db.auditLog.create({
    data: {
      entity_type: entityType,
      entity_id: String(entityId),
      action,
      from_status: fromStatus || null,
      to_status: toStatus || null,
      performed_by_id: resolvedActorId,
      remarks: remarks || null,
      old_value: safeOld,
      new_value: enrichedNew,
      ip_address: req?.ip || null,
      user_agent: req?.headers?.['user-agent'] || null,
    },
  });
};

/**
 * Safely log non-transactional audit events (swallows only if non-critical outer write, never inside tx).
 */
export const createAuditEntrySafely = async (client, payload) => {
  try {
    return await createAuditEntry(client, payload);
  } catch {
    return null;
  }
};
