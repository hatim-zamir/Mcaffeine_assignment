const fs = require('fs');
const path = require('path');

class IdempotencyStore {
  constructor(filePath, maxRecords = 1000) {
    this.filePath = filePath;
    this.maxRecords = maxRecords;
    this.eventsByKey = new Map();
    this.eventsList = [];
    this._loaded = false;
  }

  _ensureLoaded() {
    if (this._loaded) return;
    this._loaded = true;

    try {
      if (fs.existsSync(this.filePath)) {
        const raw = fs.readFileSync(this.filePath, 'utf8');
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          for (const record of parsed) {
            if (record && record.idempotencyKey) {
              this.eventsByKey.set(record.idempotencyKey, record);
              this.eventsList.push(record);
            }
          }
        }
      }
    } catch {
      this.eventsByKey.clear();
      this.eventsList = [];
    }
  }

  _persist() {
    const dir = path.dirname(this.filePath);
    fs.mkdirSync(dir, { recursive: true });
    const tmpPath = `${this.filePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(this.eventsList, null, 2), 'utf8');
    fs.renameSync(tmpPath, this.filePath);
  }

  has(idempotencyKey) {
    this._ensureLoaded();
    return this.eventsByKey.has(idempotencyKey);
  }

  get(idempotencyKey) {
    this._ensureLoaded();
    return this.eventsByKey.get(idempotencyKey) || null;
  }

  save(record) {
    this._ensureLoaded();
    if (this.eventsByKey.has(record.idempotencyKey)) {
      return { created: false, record: this.eventsByKey.get(record.idempotencyKey) };
    }

    this.eventsByKey.set(record.idempotencyKey, record);
    this.eventsList.unshift(record);

    if (this.eventsList.length > this.maxRecords) {
      const removed = this.eventsList.splice(this.maxRecords);
      for (const old of removed) {
        this.eventsByKey.delete(old.idempotencyKey);
      }
    }

    this._persist();
    return { created: true, record };
  }

  list(limit = 50) {
    this._ensureLoaded();
    return this.eventsList.slice(0, Math.max(1, Math.min(limit, 200)));
  }
}

module.exports = { IdempotencyStore };
