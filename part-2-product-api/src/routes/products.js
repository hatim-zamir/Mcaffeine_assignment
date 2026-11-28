const express = require('express');
const {
  validateListProductsQuery,
  validateCreateProductBody,
  validateUpdateProductBody,
} = require('../middleware/validate');

function createProductsRouter(productService) {
  const router = express.Router();

  router.get('/', validateListProductsQuery, async (req, res, next) => {
    try {
      const limit = req.query.limit ? Number(req.query.limit) : 20;
      const after = req.query.after ? String(req.query.after) : null;
      const status = req.query.status ? String(req.query.status).toUpperCase() : null;
      const search = req.query.search ? String(req.query.search) : null;

      const result = await productService.listProducts({ limit, after, status, search });
      return res.status(200).json(result);
    } catch (err) {
      return next(err);
    }
  });

  router.post('/', validateCreateProductBody, async (req, res, next) => {
    try {
      const result = await productService.createProduct(req.body);
      return res.status(201).json(result);
    } catch (err) {
      return next(err);
    }
  });

  router.put('/:id', validateUpdateProductBody, async (req, res, next) => {
    try {
      const result = await productService.updateProduct(req.params.id, req.body);
      return res.status(200).json(result);
    } catch (err) {
      return next(err);
    }
  });

  return router;
}

module.exports = { createProductsRouter };
