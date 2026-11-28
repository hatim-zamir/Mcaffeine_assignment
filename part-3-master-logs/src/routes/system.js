const express = require('express');

function createSystemRouter({ auditService, sseClients }) {
  const router = express.Router();

  router.get('/events/stream', (req, res) => {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });
    res.write(`data: ${JSON.stringify({ type: 'connected', ts: new Date().toISOString() })}\n\n`);

    sseClients.add(res);
    req.on('close', () => {
      sseClients.delete(res);
    });
  });

  router.get('/dlq', (_req, res) => {
    const items = auditService.listDlq();
    return res.status(200).json({ count: items.length, items });
  });

  router.post('/dlq/:id/retry', (req, res, next) => {
    try {
      const result = auditService.retryDlq(req.params.id);
      return res.status(202).json(result);
    } catch (err) {
      return next(err);
    }
  });

  router.post('/demo/simulate', async (_req, res, next) => {
    try {
      const result = await auditService.simulateMultiStoreDemo();
      return res.status(201).json(result);
    } catch (err) {
      return next(err);
    }
  });

  return router;
}

module.exports = { createSystemRouter };
