class AsyncIngestionQueue {
  constructor({ db, processorFn, onProcessed = null, maxRetries = 2, baseDelayMs = 50 }) {
    this.db = db;
    this.processorFn = processorFn;
    this.onProcessed = onProcessed;
    this.maxRetries = maxRetries;
    this.baseDelayMs = baseDelayMs;
    this.queue = [];
    this.processing = false;
  }

  enqueue(job) {
    this.queue.push(job);
    this._scheduleDrain();
  }

  _scheduleDrain() {
    if (this.processing) return;
    setImmediate(() => this._drain());
  }

  async _drain() {
    if (this.processing) return;
    this.processing = true;

    try {
      while (this.queue.length > 0) {
        const job = this.queue.shift();
        await this._executeWithRetry(job);
      }
    } finally {
      this.processing = false;
    }
  }

  async flush() {
    while (this.queue.length > 0 || this.processing) {
      await new Promise((r) => setTimeout(r, 15));
    }
  }

  async _executeWithRetry(job) {
    let attempt = job.attempt || 0;

    while (attempt <= this.maxRetries) {
      try {
        const activity = await this.processorFn(job);
        this.db.run(
          `UPDATE webhook_deliveries
           SET processing_status = 'processed', retry_count = ?, error_summary = NULL
           WHERE id = ?`,
          [attempt, job.deliveryRowId]
        );
        if (this.onProcessed && activity) {
          this.onProcessed(activity);
        }
        return;
      } catch (err) {
        attempt += 1;
        if (attempt > this.maxRetries) {
          this.db.run(
            `UPDATE webhook_deliveries
             SET processing_status = 'dead_letter', retry_count = ?, error_summary = ?
             WHERE id = ?`,
            [attempt - 1, String(err.message || err).slice(0, 500), job.deliveryRowId]
          );
          return;
        }

        this.db.run(
          `UPDATE webhook_deliveries
           SET processing_status = 'retrying', retry_count = ?, error_summary = ?
           WHERE id = ?`,
          [attempt, String(err.message || err).slice(0, 500), job.deliveryRowId]
        );
        await new Promise((r) => setTimeout(r, this.baseDelayMs * Math.pow(2, attempt - 1)));
      }
    }
  }
}

module.exports = { AsyncIngestionQueue };
