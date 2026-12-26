import { AsyncLocalStorage } from 'node:async_hooks';
import fs from 'node:fs';
import path from 'node:path';

const LEVEL_PRIORITY = { debug: 10, info: 20, warn: 30, error: 40 };

const SENSITIVE_KEY_PATTERN =
  /(authorization|api[-_]?key|secret|password|passwd|token|cookie|set-cookie|ssn|pan|aadhaar|bank[-_]?account|cvv|card[-_]?number)/i;

export const requestContext = new AsyncLocalStorage();

/**
 * Deeply clones and redacts sensitive fields before writing to JSON logs.
 */
export function redactSecrets(value, depth = 0) {
  if (depth > 6) return '[MAX_DEPTH]';
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) {
    return value.map((item) => redactSecrets(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out = {};
    for (const [key, val] of Object.entries(value)) {
      if (val === undefined) continue;
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        out[key] = '[REDACTED]';
      } else {
        out[key] = redactSecrets(val, depth + 1);
      }
    }
    return out;
  }
  return value;
}

export class StructuredLogger {
  constructor({
    service = 'shoplend-api',
    env = 'development',
    version = '1.0.0',
    level = 'info',
    bufferSize = 500,
    logFilePath = null,
    stream = process.stdout,
  } = {}) {
    this.service = service;
    this.env = env;
    this.version = version;
    this.minPriority = LEVEL_PRIORITY[level] ?? LEVEL_PRIORITY.info;
    this.bufferSize = bufferSize;
    this.buffer = [];
    this.stream = stream;
    this.logFilePath = logFilePath;
    if (logFilePath) {
      fs.mkdirSync(path.dirname(logFilePath), { recursive: true });
    }
  }

  log(level, message, meta = {}) {
    const priority = LEVEL_PRIORITY[level] ?? LEVEL_PRIORITY.info;
    const ctx = requestContext.getStore();
    const entry = {
      timestamp: new Date().toISOString(),
      level,
      service: this.service,
      env: this.env,
      version: this.version,
      requestId: meta.requestId ?? ctx?.requestId ?? null,
      actor: meta.actor ?? ctx?.actor ?? null,
      msg: message,
      ...redactSecrets(meta),
    };

    // Always store in the in-memory ring buffer so /api/logs works smoothly
    this.buffer.push(entry);
    if (this.buffer.length > this.bufferSize) {
      this.buffer.shift();
    }

    if (priority < this.minPriority) return entry;

    const line = JSON.stringify(entry);
    if (this.stream && typeof this.stream.write === 'function') {
      this.stream.write(`${line}\n`);
    }
    if (this.logFilePath) {
      try {
        fs.appendFileSync(this.logFilePath, `${line}\n`, 'utf8');
      } catch {
        // Avoid crashing the request path on transient log file errors
      }
    }
    return entry;
  }

  debug(msg, meta) {
    return this.log('debug', msg, meta);
  }

  info(msg, meta) {
    return this.log('info', msg, meta);
  }

  warn(msg, meta) {
    return this.log('warn', msg, meta);
  }

  error(msg, meta) {
    return this.log('error', msg, meta);
  }

  query({ requestId, level, route, limit = 100 } = {}) {
    let items = this.buffer;
    if (requestId) {
      items = items.filter((e) => e.requestId && e.requestId.includes(requestId));
    }
    if (level) {
      const target = level.toLowerCase();
      items = items.filter((e) => e.level === target);
    }
    if (route) {
      items = items.filter((e) => e.route && e.route.includes(route));
    }
    const capped = Math.min(Math.max(Number(limit) || 100, 1), this.bufferSize);
    return items.slice(-capped).reverse();
  }
}
