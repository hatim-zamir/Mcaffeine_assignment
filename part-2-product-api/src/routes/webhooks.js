const express = require('express');

function createWebhooksRouter(webhookService) {
  const router = express.Router();

  // Raw body middleware is intentionally scoped here BEFORE express.json()
  // so Shopify HMAC-SHA256 verification runs against exact received bytes.
  router.post(
    '/products-update',
    express.raw({ type: 'application/json', limit: '2mb' }),
    (req, res, next) => {
      try {
        if (!Buffer.isBuffer(req.body)) {
          const err = new Error('Expected raw JSON payload with Content-Type: application/json.');
          err.statusCode = 400;
          err.code = 'INVALID_CONTENT_TYPE';
          throw err;
        }

        const result = webhookService.processProductUpdateWebhook({
          rawBody: req.body,
          headers: req.headers,
        });
        return res.status(200).json(result);
      } catch (err) {
        return next(err);
      }
    }
  );

  router.get('/events', (req, res) => {
    const limit = req.query.limit ? Number(req.query.limit) : 50;
    const events = webhookService.listRecordedEvents(Number.isNaN(limit) ? 50 : limit);
    return res.status(200).json({ count: events.length, events });
  });

  return router;
}

module.exports = { createWebhooksRouter };
