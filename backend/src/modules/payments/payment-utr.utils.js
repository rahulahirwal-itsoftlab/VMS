import ApiError from '../../utils/ApiError.js';

const REPEATING_CHAR_REGEX = /^(.)\1+$/;
const DUMMY_TOKENS = new Set([
  'TEST',
  'TEST123',
  'TEST1234',
  'DUMMY',
  'SAMPLE',
  'NONE',
  'NULL',
  'NA',
  'N/A',
  'TBD',
  'PENDING',
  'PLACEHOLDER',
  'DEFAULT',
]);

const METHOD_RULES = {
  UPI: {
    label: 'UPI',
    minLen: 10,
    maxLen: 35,
    requireDigit: true,
    pattern: /^(?:\d{12}|[A-Za-z0-9][A-Za-z0-9/_-]{9,34})$/,
    hint: '12-digit UPI RRN/UTR (e.g., 412345678901) or 10-35 character alphanumeric gateway reference containing digits.',
  },
  NEFT: {
    label: 'NEFT',
    minLen: 10,
    maxLen: 25,
    requireDigit: true,
    pattern: /^[A-Za-z0-9][A-Za-z0-9/_-]{9,24}$/,
    hint: '10-25 character alphanumeric NEFT UTR (e.g., 16-character bank UTR such as SBINH26343123456).',
  },
  RTGS: {
    label: 'RTGS',
    minLen: 12,
    maxLen: 25,
    requireDigit: true,
    pattern: /^[A-Za-z0-9][A-Za-z0-9/_-]{11,24}$/,
    hint: '12-25 character alphanumeric RTGS UTR (e.g., 22-character bank UTR such as HDFCR52026120912345678).',
  },
  IMPS: {
    label: 'IMPS',
    minLen: 10,
    maxLen: 25,
    requireDigit: true,
    pattern: /^(?:\d{12}|[A-Za-z0-9][A-Za-z0-9/_-]{9,24})$/,
    hint: '12-digit IMPS RRN or 10-25 character alphanumeric bank reference containing digits.',
  },
  CHEQUE: {
    label: 'Cheque',
    minLen: 6,
    maxLen: 20,
    requireDigit: true,
    pattern: /^(?:\d{6,12}|[A-Za-z0-9][A-Za-z0-9/_-]{5,19})$/,
    hint: '6-12 digit cheque number or 6-20 character cheque reference containing digits.',
  },
  CASH: {
    label: 'Cash',
    minLen: 4,
    maxLen: 35,
    requireDigit: true,
    pattern: /^[A-Za-z0-9][A-Za-z0-9/_-]{3,34}$/,
    hint: '4-35 character receipt/voucher reference containing digits.',
  },
};

const DEFAULT_METHOD_RULE = {
  label: 'Bank / Electronic Transfer',
  minLen: 6,
  maxLen: 35,
  requireDigit: true,
  pattern: /^[A-Za-z0-9][A-Za-z0-9/_-]{5,34}$/,
  hint: '6-35 alphanumeric characters (letters, digits, "-" or "/") containing at least one digit.',
};

/**
 * Normalize a payment method string for lookup.
 */
export const normalizePaymentMethodKey = (paymentMethod) =>
  String(paymentMethod || 'NEFT')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '_');

/**
 * Trim a raw transaction reference / UTR value without forcing any hardcoded prefix.
 */
export const normalizeTransactionReference = (referenceNo) => {
  if (referenceNo === null || referenceNo === undefined) return '';
  return String(referenceNo).trim();
};

/**
 * Validate a transaction reference / UTR against the payment method format rules.
 * Returns { valid, normalized, code, message, hint }.
 */
export const validateTransactionReference = (referenceNo, paymentMethod = 'NEFT') => {
  const normalized = normalizeTransactionReference(referenceNo);
  const methodKey = normalizePaymentMethodKey(paymentMethod);
  const rule = METHOD_RULES[methodKey] || {
    ...DEFAULT_METHOD_RULE,
    label: paymentMethod || DEFAULT_METHOD_RULE.label,
  };

  if (!normalized) {
    return {
      valid: false,
      normalized: '',
      code: 'MISSING_UTR',
      message: `Transaction Reference Number / UTR is required for ${rule.label} payments.`,
      hint: rule.hint,
    };
  }

  if (/\s/.test(normalized)) {
    return {
      valid: false,
      normalized,
      code: 'INVALID_UTR_FORMAT',
      message: 'Transaction Reference Number / UTR cannot contain spaces.',
      hint: rule.hint,
    };
  }

  if (REPEATING_CHAR_REGEX.test(normalized) || DUMMY_TOKENS.has(normalized.toUpperCase())) {
    return {
      valid: false,
      normalized,
      code: 'INVALID_UTR_FORMAT',
      message: `Invalid ${rule.label} Transaction Reference / UTR "${normalized}": placeholder or repeated-character references are not allowed.`,
      hint: rule.hint,
    };
  }

  if (normalized.length < rule.minLen || normalized.length > rule.maxLen) {
    return {
      valid: false,
      normalized,
      code: 'INVALID_UTR_LENGTH',
      message: `Invalid ${rule.label} Transaction Reference / UTR length (${normalized.length} chars). Expected ${rule.hint}`,
      hint: rule.hint,
    };
  }

  if (rule.requireDigit && !/\d/.test(normalized)) {
    return {
      valid: false,
      normalized,
      code: 'INVALID_UTR_FORMAT',
      message: `Invalid ${rule.label} Transaction Reference / UTR: reference must include transaction digits (${rule.hint})`,
      hint: rule.hint,
    };
  }

  if (!rule.pattern.test(normalized)) {
    return {
      valid: false,
      normalized,
      code: 'INVALID_UTR_FORMAT',
      message: `Invalid ${rule.label} Transaction Reference / UTR format. Expected ${rule.hint}`,
      hint: rule.hint,
    };
  }

  return {
    valid: true,
    normalized,
    code: null,
    message: null,
    hint: rule.hint,
  };
};

/**
 * Assert valid UTR format or throw a descriptive 400 ApiError with field errors.
 */
export const assertValidTransactionReference = (referenceNo, paymentMethod = 'NEFT') => {
  const check = validateTransactionReference(referenceNo, paymentMethod);
  if (!check.valid) {
    const err = new ApiError(400, check.message);
    err.code = check.code;
    err.errors = { referenceNo: [check.message] };
    throw err;
  }
  return check.normalized;
};

/**
 * Check existing DB payment records to prevent duplicate active/settled UTR reuse.
 */
export const assertNoDuplicateTransactionReference = async (
  client,
  referenceNo,
  excludePaymentId = null,
) => {
  const normalized = normalizeTransactionReference(referenceNo);
  if (!normalized || typeof client?.payment?.findFirst !== 'function') return;

  const duplicate = await client.payment.findFirst({
    where: {
      ...(excludePaymentId && { id: { not: excludePaymentId } }),
      provider_transaction_id: { equals: normalized, mode: 'insensitive' },
      status: { notIn: ['FAILED', 'CANCELLED', 'RETURNED'] },
    },
    select: {
      id: true,
      payment_number: true,
      status: true,
      payment_method: true,
    },
  });

  if (duplicate) {
    const err = new ApiError(
      409,
      `Duplicate Transaction Reference / UTR: "${normalized}" is already linked to payment ${duplicate.payment_number} (${duplicate.status}).`,
    );
    err.code = 'DUPLICATE_UTR';
    err.errors = {
      referenceNo: [
        `UTR "${normalized}" is already used by ${duplicate.payment_number}.`,
      ],
    };
    throw err;
  }
};
