const SENSITIVE_KEYS = new Set([
  'x-shopify-access-token',
  'authorization',
  'adminaccesstoken',
  'webhooksecret',
  'secret',
  'token',
  'password',
  'email',
  'phone',
  'address',
]);

function redactObject(value) {
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) return value.map(redactObject);
  if (typeof value !== 'object') {
    if (typeof value === 'string' && value.startsWith('shpat_')) {
      return '[REDACTED_SHOPIFY_TOKEN]';
    }
    return value;
  }

  const sanitized = {};
  for (const [key, val] of Object.entries(value)) {
    if (SENSITIVE_KEYS.has(key.toLowerCase())) {
      sanitized[key] = '[REDACTED]';
    } else {
      sanitized[key] = redactObject(val);
    }
  }
  return sanitized;
}

function formatEntry(level, message, meta) {
  const entry = {
    timestamp: new Date().toISOString(),
    level,
    message,
  };
  if (meta && Object.keys(meta).length > 0) {
    entry.meta = redactObject(meta);
  }
  return JSON.stringify(entry);
}

const logger = {
  info(message, meta) {
    console.log(formatEntry('INFO', message, meta));
  },
  warn(message, meta) {
    console.warn(formatEntry('WARN', message, meta));
  },
  error(message, meta) {
    console.error(formatEntry('ERROR', message, meta));
  },
};

module.exports = {
  logger,
  redactObject,
};
