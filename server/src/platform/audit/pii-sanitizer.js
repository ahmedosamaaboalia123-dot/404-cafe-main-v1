/**
 * AUD-D20: Financial PII & Token Redaction Engine
 * Sanitizes and redacts payment card numbers, CVVs, wallet tokens, discount secrets,
 * and sensitive banking credentials from audit payloads to ensure zero leakage.
 */

const FINANCIAL_SENSITIVE_KEYS = new Set([
  'cardnumber',
  'pan',
  'creditcard',
  'debitcard',
  'cvv',
  'cvc',
  'cvv2',
  'pin',
  'pincode',
  'secret',
  'secretcode',
  'discountsecret',
  'voucherpin',
  'refreshtoken',
  'accesstoken',
  'authheader',
  'authorization',
  'iban',
  'bankaccount',
  'walletsecret',
  'financialintegrityhash'
]);

// Credit card number pattern: 13 to 19 digits (optionally grouped by hyphens or spaces)
const CARD_NUMBER_REGEX = /\b(?:\d[ -]*?){13,19}\b/g;

/**
 * Masks credit card numbers, preserving only the last 4 digits (e.g., ****-****-****-1234)
 */
export function maskCardNumber(cardNumberStr) {
  if (typeof cardNumberStr !== 'string') return cardNumberStr;
  const digitsOnly = cardNumberStr.replace(/\D/g, '');
  if (digitsOnly.length < 13 || digitsOnly.length > 19) return cardNumberStr;
  const last4 = digitsOnly.slice(-4);
  return `****-****-****-${last4}`;
}

/**
 * Redacts financial PII from text or primitive values
 */
export function redactPrimitiveFinancial(val) {
  if (typeof val === 'string') {
    // If the string itself is a credit card pattern, mask it
    if (CARD_NUMBER_REGEX.test(val)) {
      return val.replace(CARD_NUMBER_REGEX, (match) => maskCardNumber(match));
    }
  }
  return val;
}

/**
 * Deeply redacts financial PII, payment secrets, and tokens from any object or array
 */
export function redactFinancialPii(data, depth = 0, seen = new WeakSet()) {
  if (data === null || data === undefined) return data;
  if (depth > 6) return '[MAX_DEPTH]';

  if (typeof data !== 'object') {
    return redactPrimitiveFinancial(data);
  }

  if (seen.has(data)) return '[CIRCULAR]';

  if (data instanceof Date) return data;

  if (Array.isArray(data)) {
    seen.add(data);
    return data.map((item) => redactFinancialPii(item, depth + 1, seen));
  }

  seen.add(data);
  const sanitized = {};

  for (const [key, value] of Object.entries(data)) {
    const lowerKey = key.toLowerCase().replace(/[-_]/g, '');

    // Check if key is inherently sensitive
    if (FINANCIAL_SENSITIVE_KEYS.has(lowerKey) || lowerKey.includes('token') || lowerKey.includes('secret')) {
      if (typeof value === 'string' && (lowerKey.includes('card') || lowerKey.includes('pan'))) {
        sanitized[key] = maskCardNumber(value);
      } else {
        sanitized[key] = '[REDACTED]';
      }
    } else if (typeof value === 'object' && value !== null) {
      sanitized[key] = redactFinancialPii(value, depth + 1, seen);
    } else {
      sanitized[key] = redactPrimitiveFinancial(value);
    }
  }

  return sanitized;
}

export default redactFinancialPii;
