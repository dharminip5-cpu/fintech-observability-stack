import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const GENESIS_HASH = '0'.repeat(64);

function canonicalize(obj) {
  if (obj === null || typeof obj !== 'object') return JSON.stringify(obj);
  if (Array.isArray(obj)) return `[${obj.map(canonicalize).join(',')}]`;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalize(obj[k])}`).join(',')}}`;
}

/**
 * Append-only, HMAC-SHA256 hash-chained audit trail.
 * Satisfies the special constraint: every state change records WHO did it,
 * WHEN (ISO-8601 UTC), and the PREVIOUS VALUE (plus new value, reason, and requestId).
 */
export class AuditLog {
  constructor({ filePath, hmacSecret }) {
    this.filePath = filePath;
    this.hmacSecret = hmacSecret;
    this.entries = [];
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    this._load();
  }

  _load() {
    if (!fs.existsSync(this.filePath)) return;
    const raw = fs.readFileSync(this.filePath, 'utf8').trim();
    if (!raw) return;
    for (const line of raw.split(/\r?\n/)) {
      if (!line.trim()) continue;
      this.entries.push(JSON.parse(line));
    }
  }

  _computeHash(payload) {
    return crypto
      .createHmac('sha256', this.hmacSecret)
      .update(canonicalize(payload))
      .digest('hex');
  }

  record({
    actor,
    actorRole = 'operator',
    action,
    entityType = 'loan',
    entityId,
    field = null,
    previousValue = null,
    newValue = null,
    reason = '',
    requestId = null,
  }) {
    if (!actor || !String(actor).trim()) {
      throw new Error('AuditLog.record requires a non-empty actor ("who did it").');
    }
    if (!action || !entityId) {
      throw new Error('AuditLog.record requires action and entityId.');
    }

    const prevHash = this.entries.length > 0
      ? this.entries[this.entries.length - 1].hash
      : GENESIS_HASH;

    const unsigned = {
      auditId: `aud_${crypto.randomUUID()}`,
      seq: this.entries.length + 1,
      timestamp: new Date().toISOString(),
      actor: String(actor).trim(),
      actorRole,
      action,
      entityType,
      entityId,
      field,
      previousValue: previousValue === undefined ? null : structuredClone(previousValue),
      newValue: newValue === undefined ? null : structuredClone(newValue),
      reason: String(reason || ''),
      requestId,
      prevHash,
    };

    const entry = {
      ...unsigned,
      hash: this._computeHash(unsigned),
    };

    // Append-only write: never mutates or deletes prior rows
    fs.appendFileSync(this.filePath, `${JSON.stringify(entry)}\n`, 'utf8');
    this.entries.push(entry);
    return entry;
  }

  query({ entityId, actor, requestId, action, limit = 100 } = {}) {
    let items = this.entries;
    if (entityId) items = items.filter((e) => e.entityId === entityId);
    if (actor) items = items.filter((e) => e.actor.toLowerCase().includes(actor.toLowerCase()));
    if (requestId) items = items.filter((e) => e.requestId && e.requestId.includes(requestId));
    if (action) items = items.filter((e) => e.action === action);
    const capped = Math.min(Math.max(Number(limit) || 100, 1), 1000);
    return items.slice(-capped).reverse();
  }

  verifyIntegrity() {
    let expectedPrevHash = GENESIS_HASH;
    for (let i = 0; i < this.entries.length; i += 1) {
      const entry = this.entries[i];
      if (entry.prevHash !== expectedPrevHash) {
        return {
          valid: false,
          totalEntries: this.entries.length,
          brokenAtSeq: entry.seq,
          auditId: entry.auditId,
          reason: 'prevHash mismatch (missing, reordered, or edited prior entry)',
        };
      }
      const { hash, ...unsigned } = entry;
      const recalculated = this._computeHash(unsigned);
      if (hash !== recalculated) {
        return {
          valid: false,
          totalEntries: this.entries.length,
          brokenAtSeq: entry.seq,
          auditId: entry.auditId,
          reason: 'HMAC hash mismatch (entry payload was modified)',
        };
      }
      expectedPrevHash = hash;
    }

    return {
      valid: true,
      totalEntries: this.entries.length,
      headHash: expectedPrevHash,
      verifiedAt: new Date().toISOString(),
    };
  }
}
