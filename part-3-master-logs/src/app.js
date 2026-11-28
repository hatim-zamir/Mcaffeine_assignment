const path = require('path');
const express = require('express');
const helmet = require('helmet');
const { loadConfig } = require('./config/env');
const { AuditDatabase } = require('./db/database');
const { AsyncIngestionQueue } = require('./services/queueService');
const { AuditService } = require('./services/auditService');
const { createStoresRouter } = require('./routes/stores');
const { createWebhooksRouter } = require('./routes/webhooks');
const { createActivitiesRouter } = require('./routes/activities');
const { createSystemRouter } = require('./routes/system');

async function createApp(overrides = {}) {
  const config = overrides.config || loadConfig(overrides);
  const db = overrides.db || (await new AuditDatabase(config.databasePath).init());
  const sseClients = new Set();

  const sseBroadcast = (eventPayload) => {
    const data = `data: ${JSON.stringify(eventPayload)}\n\n`;
    for (const client of sseClients) {
      client.write(data);
    }
  };

  let auditService;
  const queue = new AsyncIngestionQueue({
    db,
    maxRetries: overrides.maxRetries ?? 2,
    baseDelayMs: overrides.baseDelayMs ?? 30,
    processorFn: (job) => auditService.processQueuedJob(job),
  });

  auditService = new AuditService({
    db,
    config,
    queue,
    sseBroadcast,
    fetchImpl: overrides.fetchImpl || globalThis.fetch,
  });

  const app = express();
  app.disable('x-powered-by');
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'"],
          connectSrc: ["'self'"],
        },
      },
    })
  );

  app.get('/health', (_req, res) => {
    res.status(200).json({
      status: 'ok',
      service: 'shopify-centralized-master-logs',
      timezone: 'Asia/Kolkata (IST)',
    });
  });

  // Mount raw-body webhooks BEFORE express.json()
  app.use('/api/webhooks', createWebhooksRouter(auditService, config));

  app.use(express.json({ limit: '1mb' }));
  app.use('/api/stores', createStoresRouter(auditService));
  app.use('/api/activities', createActivitiesRouter(auditService));
  app.use('/api', createSystemRouter({ auditService, sseClients }));

  app.use(express.static(path.resolve(__dirname, '../public')));

  app.use((err, _req, res, _next) => {
    const statusCode = err.statusCode || 500;
    res.status(statusCode).json({
      error: {
        message: err.message || 'Internal server error',
      },
    });
  });

  return { app, db, auditService, queue, config, sseClients };
}

module.exports = { createApp };
