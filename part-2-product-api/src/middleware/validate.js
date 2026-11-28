const VALID_STATUSES = new Set(['ACTIVE', 'DRAFT', 'ARCHIVED']);

function validationError(details) {
  const err = new Error('Request validation failed.');
  err.statusCode = 400;
  err.code = 'VALIDATION_ERROR';
  err.details = details;
  return err;
}

function isValidMoneyValue(val) {
  if (val === null || val === undefined) return false;
  return /^\d+(\.\d{1,2})?$/.test(String(val).trim());
}

function validateListProductsQuery(req, _res, next) {
  const errors = [];
  const { limit, status } = req.query;

  if (limit !== undefined) {
    const parsed = Number(limit);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 50) {
      errors.push({ field: 'limit', message: 'limit must be an integer between 1 and 50.' });
    }
  }

  if (status !== undefined && status !== '') {
    if (!VALID_STATUSES.has(String(status).toUpperCase())) {
      errors.push({
        field: 'status',
        message: 'status must be one of ACTIVE, DRAFT, or ARCHIVED.',
      });
    }
  }

  if (errors.length > 0) return next(validationError(errors));
  return next();
}

function validateVariantFields(variants, errors, { requireId = false } = {}) {
  variants.forEach((v, index) => {
    if (!v || typeof v !== 'object') {
      errors.push({ field: `variants[${index}]`, message: 'Variant must be an object.' });
      return;
    }
    if (requireId && !v.id && variants.length > 1) {
      errors.push({
        field: `variants[${index}].id`,
        message: 'Variant id is required when updating multiple variants.',
      });
    }
    if (v.price !== undefined && !isValidMoneyValue(v.price)) {
      errors.push({
        field: `variants[${index}].price`,
        message: 'price must be a valid non-negative decimal (e.g. "29.99").',
      });
    }
    if (
      v.compareAtPrice !== undefined &&
      v.compareAtPrice !== null &&
      !isValidMoneyValue(v.compareAtPrice)
    ) {
      errors.push({
        field: `variants[${index}].compareAtPrice`,
        message: 'compareAtPrice must be null or a valid non-negative decimal.',
      });
    }
    if (v.inventoryQuantity !== undefined) {
      const qty = Number(v.inventoryQuantity);
      if (!Number.isInteger(qty) || qty < 0) {
        errors.push({
          field: `variants[${index}].inventoryQuantity`,
          message: 'inventoryQuantity must be a non-negative integer.',
        });
      }
    }
  });
}

function validateCreateProductBody(req, _res, next) {
  const body = req.body;
  const errors = [];

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return next(validationError([{ field: 'body', message: 'JSON object body is required.' }]));
  }

  if (!body.title || typeof body.title !== 'string' || !body.title.trim()) {
    errors.push({ field: 'title', message: 'title is required and must be a non-empty string.' });
  }

  if (body.status !== undefined && !VALID_STATUSES.has(String(body.status).toUpperCase())) {
    errors.push({
      field: 'status',
      message: 'status must be one of ACTIVE, DRAFT, or ARCHIVED.',
    });
  }

  if (body.tags !== undefined && !Array.isArray(body.tags)) {
    errors.push({ field: 'tags', message: 'tags must be an array of strings.' });
  }

  if (body.price !== undefined && !isValidMoneyValue(body.price)) {
    errors.push({ field: 'price', message: 'price must be a valid non-negative decimal.' });
  }

  if (
    body.compareAtPrice !== undefined &&
    body.compareAtPrice !== null &&
    !isValidMoneyValue(body.compareAtPrice)
  ) {
    errors.push({
      field: 'compareAtPrice',
      message: 'compareAtPrice must be null or a valid non-negative decimal.',
    });
  }

  if (body.inventoryQuantity !== undefined) {
    const qty = Number(body.inventoryQuantity);
    if (!Number.isInteger(qty) || qty < 0) {
      errors.push({
        field: 'inventoryQuantity',
        message: 'inventoryQuantity must be a non-negative integer.',
      });
    }
  }

  if (body.variants !== undefined) {
    if (!Array.isArray(body.variants)) {
      errors.push({ field: 'variants', message: 'variants must be an array.' });
    } else {
      validateVariantFields(body.variants, errors);
    }
  }

  if (errors.length > 0) return next(validationError(errors));
  return next();
}

function validateUpdateProductBody(req, _res, next) {
  const body = req.body;
  const errors = [];
  const rawId = req.params.id || '';

  if (!/^(\d+|gid:\/\/shopify\/Product\/\d+)$/.test(rawId)) {
    errors.push({
      field: 'params.id',
      message: 'Product id must be a numeric Shopify ID or gid://shopify/Product/<id>.',
    });
  }

  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length === 0) {
    return next(
      validationError([
        ...errors,
        { field: 'body', message: 'Non-empty JSON object body is required.' },
      ])
    );
  }

  if (body.title !== undefined && (typeof body.title !== 'string' || !body.title.trim())) {
    errors.push({ field: 'title', message: 'title must be a non-empty string.' });
  }

  if (body.status !== undefined && !VALID_STATUSES.has(String(body.status).toUpperCase())) {
    errors.push({
      field: 'status',
      message: 'status must be one of ACTIVE, DRAFT, or ARCHIVED.',
    });
  }

  if (body.tags !== undefined && !Array.isArray(body.tags)) {
    errors.push({ field: 'tags', message: 'tags must be an array of strings.' });
  }

  if (body.price !== undefined && !isValidMoneyValue(body.price)) {
    errors.push({ field: 'price', message: 'price must be a valid non-negative decimal.' });
  }

  if (
    body.compareAtPrice !== undefined &&
    body.compareAtPrice !== null &&
    !isValidMoneyValue(body.compareAtPrice)
  ) {
    errors.push({
      field: 'compareAtPrice',
      message: 'compareAtPrice must be null or a valid non-negative decimal.',
    });
  }

  if (body.variants !== undefined) {
    if (!Array.isArray(body.variants)) {
      errors.push({ field: 'variants', message: 'variants must be an array.' });
    } else {
      validateVariantFields(body.variants, errors, { requireId: true });
    }
  }

  if (body.inventory !== undefined) {
    const ops = Array.isArray(body.inventory) ? body.inventory : [body.inventory];
    ops.forEach((op, idx) => {
      if (!op || typeof op !== 'object') {
        errors.push({ field: `inventory[${idx}]`, message: 'Inventory operation must be an object.' });
        return;
      }
      const mode = op.mode === 'adjust' || op.delta !== undefined ? 'adjust' : 'set';
      if (mode === 'adjust') {
        if (!Number.isInteger(Number(op.delta))) {
          errors.push({
            field: `inventory[${idx}].delta`,
            message: 'delta must be an integer when adjusting inventory.',
          });
        }
      } else if (!Number.isInteger(Number(op.quantity)) || Number(op.quantity) < 0) {
        errors.push({
          field: `inventory[${idx}].quantity`,
          message: 'quantity must be a non-negative integer when setting inventory.',
        });
      }

      if (
        op.changeFromQuantity !== undefined &&
        op.changeFromQuantity !== null &&
        !Number.isInteger(Number(op.changeFromQuantity))
      ) {
        errors.push({
          field: `inventory[${idx}].changeFromQuantity`,
          message: 'changeFromQuantity must be null or an integer.',
        });
      }
    });
  }

  if (errors.length > 0) return next(validationError(errors));
  return next();
}

module.exports = {
  validateListProductsQuery,
  validateCreateProductBody,
  validateUpdateProductBody,
};
