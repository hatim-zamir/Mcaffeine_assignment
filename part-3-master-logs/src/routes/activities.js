const express = require('express');

function createActivitiesRouter(auditService) {
  const router = express.Router();

  router.get('/summary', (_req, res) => {
    return res.status(200).json(auditService.getSummary());
  });

  router.get('/export', (req, res) => {
    const csv = auditService.exportCsv(req.query);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="shopify-master-logs-ist.csv"');
    return res.status(200).send(csv);
  });

  router.get('/', (req, res) => {
    const result = auditService.queryActivities(req.query);
    return res.status(200).json(result);
  });

  router.get('/:id', (req, res, next) => {
    const activity = auditService.getActivityById(req.params.id);
    if (!activity) {
      const err = new Error('Activity not found.');
      err.statusCode = 404;
      return next(err);
    }
    return res.status(200).json({ activity });
  });

  return router;
}

module.exports = { createActivitiesRouter };
