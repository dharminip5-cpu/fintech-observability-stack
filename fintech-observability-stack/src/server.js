import crypto from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import { URL } from 'node:url';
import { AlertEvaluator } from './alerts.js';
import { AuditLog } from './audit.js';
import { safeConfigSummary, verifyApiKey } from './config.js';
import { renderDashboardHtml } from './dashboard.js';
import { requestContext, StructuredLogger } from './logger.js';
import { MetricsRegistry } from './metrics.js';
import { DomainError, LendingStore } from './store.js';

const MAX_BODY_BYTES = 1024 * 1024; // 1MB guard

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new DomainError('Request payload too large (max 1MB).', 413, 'PAYLOAD_TOO_LARGE'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new DomainError('Invalid JSON request body.', 400, 'INVALID_JSON'));
      }
    });
    req.on('error', reject);
  });
}

function normalizeRoute(pathname) {
  return pathname
    .replace(/\/api\/loans\/LN-[A-F0-9]+/i, '/api/loans/:id');
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function createApp(config, { loggerStream = process.stdout, enableSampler = true } = {}) {
  const logger = new StructuredLogger({
    service: config.serviceName,
    env: config.nodeEnv,
    version: config.appVersion,
    level: config.logLevel,
    logFilePath: path.join(config.dataDir, 'app.jsonl'),
    stream: loggerStream,
  });

  const metrics = new MetricsRegistry({
    windowSeconds: config.alertThresholds.windowSeconds,
  });

  const auditLog = new AuditLog({
    filePath: path.join(config.dataDir, 'audit.jsonl'),
    hmacSecret: config.auditHmacSecret,
  });

  const store = new LendingStore({
    filePath: path.join(config.dataDir, 'loans.json'),
    auditLog,
    metrics,
  });

  const alerts = new AlertEvaluator({
    metrics,
    thresholds: config.alertThresholds,
  });

  // Seed initial integrity status
  metrics.setAuditChainValid(auditLog.verifyIntegrity().valid);
  alerts.evaluate();
  metrics.recordSnapshot();

  // Periodic background snapshot for smooth dashboard sparklines
  let samplerTimer = null;
  if (enableSampler) {
    samplerTimer = setInterval(() => {
      alerts.evaluate();
      metrics.recordSnapshot();
    }, 3000);
    samplerTimer.unref();
  }

  // Safe fault-injection state (blocked in production by config validation)
  const faultState = {
    remainingFailures: 0,
    remainingSlow: 0,
    delayMs: 0,
  };

  function requireActor(req, body) {
    const actor = req.headers['x-actor-id'] || body?.actor;
    if (!actor || !String(actor).trim()) {
      throw new DomainError(
        'Missing actor identity. Provide x-actor-id header so the audit log records who made this change.',
        400,
        'ACTOR_REQUIRED'
      );
    }
    const actorRole = String(req.headers['x-actor-role'] || body?.actorRole || 'operator').trim();
    return { actor: String(actor).trim(), actorRole };
  }

  function checkAuth(req) {
    if (!config.requireAuth) return;
    const provided = req.headers['x-api-key'] || (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    if (!verifyApiKey(provided, config.apiKey)) {
      throw new DomainError('Unauthorized: valid x-api-key or Bearer token required.', 401, 'UNAUTHORIZED');
    }
  }

  const server = http.createServer(async (req, res) => {
    const startedAt = process.hrtime.bigint();
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = url.pathname;
    const method = (req.method || 'GET').toUpperCase();
    const route = normalizeRoute(pathname);
    const incomingReqId = req.headers['x-request-id'];
    const requestId = (incomingReqId && String(incomingReqId).trim()) || `req_${crypto.randomUUID()}`;
    const actorHeader = req.headers['x-actor-id'] ? String(req.headers['x-actor-id']).trim() : null;

    // Always echo requestId so clients/logs/audits share a single correlation key
    res.setHeader('X-Request-Id', requestId);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');

    const isTelemetryRoute =
      pathname === '/metrics' ||
      pathname === '/api/logs' ||
      pathname === '/api/dashboard-data' ||
      pathname === '/healthz' ||
      pathname === '/readyz' ||
      pathname === '/dashboard' ||
      pathname === '/';

    await requestContext.run({ requestId, actor: actorHeader }, async () => {
      try {
        // Optional fault injection applies only to core API routes (never /healthz, /metrics, /dashboard)
        if (config.enableFaultInjection && pathname.startsWith('/api/loans')) {
          if (faultState.remainingFailures > 0) {
            faultState.remainingFailures -= 1;
            throw new DomainError('Simulated downstream credit-bureau timeout', 500, 'SIMULATED_FAILURE');
          }
          if (faultState.remainingSlow > 0) {
            faultState.remainingSlow -= 1;
            await sleep(faultState.delayMs);
          }
        }

        // --- Dashboard / Root ---
        if (method === 'GET' && (pathname === '/' || pathname === '/dashboard')) {
          const html = renderDashboardHtml({
            serviceName: config.serviceName,
            appVersion: config.appVersion,
            nodeEnv: config.nodeEnv,
            faultInjectionEnabled: config.enableFaultInjection,
          });
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(html);
          return;
        }

        // --- Health & Readiness Probes ---
        if (method === 'GET' && pathname === '/healthz') {
          return sendJson(res, 200, {
            status: 'ok',
            service: config.serviceName,
            version: config.appVersion,
            uptimeSeconds: Number(process.uptime().toFixed(2)),
            requestId,
          });
        }

        if (method === 'GET' && pathname === '/readyz') {
          const integrity = auditLog.verifyIntegrity();
          metrics.setAuditChainValid(integrity.valid);
          const ready = integrity.valid;
          return sendJson(res, ready ? 200 : 503, {
            status: ready ? 'ready' : 'degraded',
            auditChainValid: integrity.valid,
            config: safeConfigSummary(config),
            requestId,
          });
        }

        // --- Prometheus Metrics ---
        if (method === 'GET' && pathname === '/metrics') {
          alerts.evaluate();
          res.writeHead(200, { 'Content-Type': 'text/plain; version=0.0.4; charset=utf-8' });
          res.end(metrics.toPrometheusText());
          return;
        }

        // --- Aggregated Dashboard Payload ---
        if (method === 'GET' && pathname === '/api/dashboard-data') {
          const alertReport = alerts.evaluate();
          const auditIntegrity = auditLog.verifyIntegrity();
          metrics.setAuditChainValid(auditIntegrity.valid);
          return sendJson(res, 200, {
            service: config.serviceName,
            version: config.appVersion,
            metrics: {
              windowStats: alertReport.windowStats,
              timeSeries: metrics.timeSeries,
              routes: metrics.getRouteBreakdown(),
            },
            alerts: alertReport,
            portfolio: store.getPortfolioSummary(),
            auditIntegrity,
            recentAudit: auditLog.query({ limit: 25 }),
          });
        }

        // --- Alerts Endpoint ---
        if (method === 'GET' && pathname === '/api/alerts') {
          return sendJson(res, 200, alerts.evaluate());
        }

        // --- Structured Logs Query Endpoint ---
        if (method === 'GET' && pathname === '/api/logs') {
          const logs = logger.query({
            requestId: url.searchParams.get('requestId') || undefined,
            level: url.searchParams.get('level') || undefined,
            route: url.searchParams.get('route') || undefined,
            limit: url.searchParams.get('limit') || 100,
          });
          return sendJson(res, 200, { count: logs.length, logs });
        }

        // --- Audit Trail & Tamper-Evidence Verification ---
        if (method === 'GET' && pathname === '/api/audit/verify') {
          const integrity = auditLog.verifyIntegrity();
          metrics.setAuditChainValid(integrity.valid);
          return sendJson(res, integrity.valid ? 200 : 409, integrity);
        }

        if (method === 'GET' && pathname === '/api/audit') {
          const entries = auditLog.query({
            entityId: url.searchParams.get('entityId') || undefined,
            actor: url.searchParams.get('actor') || undefined,
            requestId: url.searchParams.get('requestId') || undefined,
            action: url.searchParams.get('action') || undefined,
            limit: url.searchParams.get('limit') || 100,
          });
          return sendJson(res, 200, { count: entries.length, entries });
        }

        // --- Lending Domain API ---
        if (method === 'GET' && pathname === '/api/loans') {
          const loans = store.listLoans({
            status: url.searchParams.get('status') || undefined,
            shopName: url.searchParams.get('shopName') || undefined,
          });
          return sendJson(res, 200, { count: loans.length, loans });
        }

        if (method === 'POST' && pathname === '/api/loans') {
          checkAuth(req);
          const body = await readJsonBody(req);
          const { actor, actorRole } = requireActor(req, body);
          const { loan, audit } = store.createLoan(body, { actor, actorRole, requestId });
          logger.info('Loan application created', {
            route,
            loanId: loan.id,
            actor,
            amount: loan.amount,
            auditId: audit.auditId,
          });
          return sendJson(res, 201, { loan, audit });
        }

        const loanDetailMatch = pathname.match(/^\/api\/loans\/(LN-[A-F0-9]+)$/i);
        if (loanDetailMatch) {
          const loanId = loanDetailMatch[1].toUpperCase();
          if (method === 'GET') {
            const loan = store.getLoan(loanId);
            if (!loan) throw new DomainError(`Loan ${loanId} not found.`, 404, 'NOT_FOUND');
            const history = auditLog.query({ entityId: loanId, limit: 100 });
            return sendJson(res, 200, { loan, auditHistory: history });
          }
          if (method === 'PATCH') {
            checkAuth(req);
            const body = await readJsonBody(req);
            const { actor, actorRole } = requireActor(req, body);
            const { loan, audits } = store.updateTerms(loanId, body, { actor, actorRole, requestId });
            logger.info('Loan terms updated', {
              route,
              loanId,
              actor,
              changedFields: audits.map((a) => a.field),
            });
            return sendJson(res, 200, { loan, audits });
          }
        }

        const statusMatch = pathname.match(/^\/api\/loans\/(LN-[A-F0-9]+)\/status$/i);
        if (statusMatch && method === 'PATCH') {
          checkAuth(req);
          const loanId = statusMatch[1].toUpperCase();
          const body = await readJsonBody(req);
          const { actor, actorRole } = requireActor(req, body);
          const { loan, audit } = store.transitionStatus(loanId, body, { actor, actorRole, requestId });
          logger.info('Loan status transitioned', {
            route,
            loanId,
            actor,
            previousValue: audit.previousValue,
            newValue: audit.newValue,
            auditId: audit.auditId,
          });
          return sendJson(res, 200, { loan, audit });
        }

        const repayMatch = pathname.match(/^\/api\/loans\/(LN-[A-F0-9]+)\/repayments$/i);
        if (repayMatch && method === 'POST') {
          checkAuth(req);
          const loanId = repayMatch[1].toUpperCase();
          const body = await readJsonBody(req);
          const { actor, actorRole } = requireActor(req, body);
          const { loan, repayment, audits } = store.recordRepayment(loanId, body, { actor, actorRole, requestId });
          logger.info('Loan repayment recorded', {
            route,
            loanId,
            actor,
            repaymentId: repayment.repaymentId,
            amount: repayment.amount,
            outstandingBalance: loan.outstandingBalance,
          });
          return sendJson(res, 201, { loan, repayment, audits });
        }

        // --- Safe Fault Injection (non-production demo controls) ---
        if (pathname.startsWith('/api/simulate/')) {
          if (!config.enableFaultInjection) {
            throw new DomainError('Fault injection is disabled in this environment.', 403, 'FORBIDDEN');
          }
          if (method === 'POST' && pathname === '/api/simulate/failure') {
            const body = await readJsonBody(req);
            const count = Math.min(Math.max(Number(body.count) || 5, 1), 50);
            faultState.remainingFailures = count;
            logger.warn('Fault injection enabled: HTTP 500 spike', { count, route });
            return sendJson(res, 200, { ok: true, injected500Count: count });
          }
          if (method === 'POST' && pathname === '/api/simulate/latency') {
            const body = await readJsonBody(req);
            const delayMs = Math.min(Math.max(Number(body.delayMs) || 650, 50), 3000);
            const count = Math.min(Math.max(Number(body.count) || 5, 1), 30);
            faultState.delayMs = delayMs;
            faultState.remainingSlow = count;
            logger.warn('Fault injection enabled: latency spike', { delayMs, count, route });
            return sendJson(res, 200, { ok: true, delayMs, count });
          }
          if (method === 'POST' && pathname === '/api/simulate/reset') {
            faultState.remainingFailures = 0;
            faultState.remainingSlow = 0;
            faultState.delayMs = 0;
            logger.info('Fault injection reset', { route });
            return sendJson(res, 200, { ok: true });
          }
        }

        throw new DomainError(`Route not found: ${method} ${pathname}`, 404, 'NOT_FOUND');
      } catch (err) {
        const statusCode = err instanceof DomainError ? err.statusCode : 500;
        const code = err instanceof DomainError ? err.code : 'INTERNAL_ERROR';
        const logFn = statusCode >= 500 ? 'error' : 'warn';
        logger[logFn]('Request failed', {
          method,
          route,
          statusCode,
          errorCode: code,
          error: err.message,
        });
        if (!res.headersSent) {
          sendJson(res, statusCode, {
            error: statusCode >= 500 && config.isProd ? 'Internal server error' : err.message,
            code,
            requestId,
          });
        }
      } finally {
        const durationMs = Number(process.hrtime.bigint() - startedAt) / 1e6;
        const statusCode = res.statusCode || 500;
        metrics.observeHttpRequest({
          method,
          route,
          statusCode,
          durationMs,
          trackInWindow: !isTelemetryRoute,
        });
        if (!isTelemetryRoute) {
          const level = statusCode >= 500 ? 'error' : statusCode >= 400 ? 'warn' : 'info';
          logger[level]('http_request', {
            method,
            route,
            path: pathname,
            statusCode,
            durationMs: Number(durationMs.toFixed(2)),
            userAgent: req.headers['user-agent'] || null,
            // Intentionally included so tests can prove secret redaction works:
            authorization: req.headers.authorization ? 'present' : undefined,
            apiKey: req.headers['x-api-key'] ? 'present' : undefined,
          });
          alerts.evaluate();
        }
      }
    });
  });

  function close() {
    if (samplerTimer) clearInterval(samplerTimer);
    return new Promise((resolve) => server.close(() => resolve()));
  }

  return { server, logger, metrics, auditLog, store, alerts, close };
}
