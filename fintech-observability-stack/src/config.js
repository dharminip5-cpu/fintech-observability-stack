import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const VALID_ENVS = new Set(['development', 'test', 'staging', 'production']);
const VALID_LOG_LEVELS = new Set(['debug', 'info', 'warn', 'error']);

const INSECURE_DEFAULTS = new Set([
  'dev-local-api-key-change-me',
  'dev-local-audit-hmac-secret-change-me',
  'changeme',
  'secret',
  'default',
]);

/**
 * Lightweight .env loader (no external dependency) that never overrides
 * variables already injected by the runtime/secret manager.
 */
export function loadDotEnv(filePath = path.resolve(process.cwd(), '.env')) {
  if (!fs.existsSync(filePath)) return;
  const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = line.slice(0, eqIndex).trim();
    let val = line.slice(eqIndex + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = val;
    }
  }
}

function parseBool(value, fallback) {
  if (value === undefined || value === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(value).toLowerCase());
}

function parseNumber(value, fallback, { min = -Infinity, max = Infinity, name }) {
  if (value === undefined || value === '') return fallback;
  const num = Number(value);
  if (!Number.isFinite(num) || num < min || num > max) {
    throw new Error(`Invalid numeric configuration for ${name}: ${value}`);
  }
  return num;
}

export function loadConfig(env = process.env) {
  const nodeEnv = (env.NODE_ENV || 'development').toLowerCase();
  if (!VALID_ENVS.has(nodeEnv)) {
    throw new Error(`Invalid NODE_ENV "${nodeEnv}". Expected one of: ${[...VALID_ENVS].join(', ')}`);
  }

  const logLevel = (env.LOG_LEVEL || (nodeEnv === 'test' ? 'error' : 'info')).toLowerCase();
  if (!VALID_LOG_LEVELS.has(logLevel)) {
    throw new Error(`Invalid LOG_LEVEL "${logLevel}". Expected one of: ${[...VALID_LOG_LEVELS].join(', ')}`);
  }

  const isProd = nodeEnv === 'production';
  const apiKey = env.API_KEY || (isProd ? '' : 'dev-local-api-key-change-me');
  const auditHmacSecret = env.AUDIT_HMAC_SECRET || (isProd ? '' : 'dev-local-audit-hmac-secret-change-me');

  // Fail-fast secret enforcement in production
  if (isProd) {
    if (!apiKey || apiKey.length < 16 || INSECURE_DEFAULTS.has(apiKey)) {
      throw new Error('Production requires a strong API_KEY (>= 16 chars, non-default) from your secret manager.');
    }
    if (!auditHmacSecret || auditHmacSecret.length < 16 || INSECURE_DEFAULTS.has(auditHmacSecret)) {
      throw new Error('Production requires a strong AUDIT_HMAC_SECRET (>= 16 chars, non-default) from your secret manager.');
    }
  }

  const enableFaultInjection = parseBool(env.ENABLE_FAULT_INJECTION, !isProd);
  if (isProd && enableFaultInjection) {
    throw new Error('ENABLE_FAULT_INJECTION must be false in production.');
  }

  const dataDir = path.resolve(env.DATA_DIR || path.join(process.cwd(), 'data'));

  return Object.freeze({
    nodeEnv,
    isProd,
    serviceName: env.SERVICE_NAME || 'shoplend-api',
    appVersion: env.APP_VERSION || '1.0.0',
    host: env.HOST || '127.0.0.1',
    port: parseNumber(env.PORT, 3000, { min: 0, max: 65535, name: 'PORT' }),
    logLevel,
    apiKey,
    auditHmacSecret,
    requireAuth: parseBool(env.REQUIRE_AUTH, isProd),
    dataDir,
    enableFaultInjection,
    alertThresholds: Object.freeze({
      errorRate: parseNumber(env.ALERT_ERROR_RATE_THRESHOLD, 0.05, {
        min: 0.001,
        max: 1,
        name: 'ALERT_ERROR_RATE_THRESHOLD',
      }),
      latencyP95Ms: parseNumber(env.ALERT_LATENCY_P95_THRESHOLD_MS, 500, {
        min: 10,
        max: 60000,
        name: 'ALERT_LATENCY_P95_THRESHOLD_MS',
      }),
      windowSeconds: parseNumber(env.ALERT_WINDOW_SECONDS, 60, {
        min: 5,
        max: 3600,
        name: 'ALERT_WINDOW_SECONDS',
      }),
      minRequests: parseNumber(env.ALERT_MIN_REQUESTS, 5, {
        min: 1,
        max: 10000,
        name: 'ALERT_MIN_REQUESTS',
      }),
    }),
  });
}

/**
 * Constant-time API key verification to prevent timing side-channel attacks.
 */
export function verifyApiKey(providedKey, expectedKey) {
  if (!providedKey || !expectedKey) return false;
  const a = Buffer.from(String(providedKey));
  const b = Buffer.from(String(expectedKey));
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Returns a redacted summary of active config safe for logging/health output.
 */
export function safeConfigSummary(config) {
  return {
    nodeEnv: config.nodeEnv,
    serviceName: config.serviceName,
    appVersion: config.appVersion,
    host: config.host,
    port: config.port,
    logLevel: config.logLevel,
    requireAuth: config.requireAuth,
    enableFaultInjection: config.enableFaultInjection,
    apiKeyConfigured: Boolean(config.apiKey),
    auditHmacSecretConfigured: Boolean(config.auditHmacSecret),
    alertThresholds: config.alertThresholds,
  };
}
