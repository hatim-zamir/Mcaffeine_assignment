const express = require('express');

function createStoresRouter(auditService) {
  const router = express.Router();

  router.post('/connect', (req, res, next) => {
    try {
      const store = auditService.connectStore(req.body || {});
      return res.status(201).json({ store });
    } catch (err) {
      return next(err);
    }
  });

  router.get('/', (_req, res) => {
    const stores = auditService.listStores();
    return res.status(200).json({ count: stores.length, stores });
  });

  router.post('/:id/sync-events', async (req, res, next) => {
    try {
      const limit = req.body?.limit ? Number(req.body.limit) : 25;
      const result = await auditService.syncStoreEvents(req.params.id, limit);
      return res.status(200).json(result);
    } catch (err) {
      return next(err);
    }
  });

  router.delete('/:id', (req, res, next) => {
    try {
      const store = auditService.disconnectStore(req.params.id);
      return res.status(200).json({ store });
    } catch (err) {
      return next(err);
    }
  });

  return router;
}

module.exports = { createStoresRouter };
