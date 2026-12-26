import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Writable } from 'node:stream';
import { after, before, describe, it } from 'node:test';
import { loadConfig } from '../src/config.js';
import { redactSecrets } from '../src/logger.js';
import { createApp } from '../src/server.js';

function createMemoryStream() {
  const chunks = [];
  const stream = new Writable({
    write(chunk, _enc, cb) {
      chunks.push(chunk.toString('utf8'));
      cb();
    },
  });
  return {
    stream,
    getLines: () => chunks.join('').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)),
  };
}

describe('ShopLend Observability Stack', () => {
  let tmpDir;
  let app;
  let baseUrl;
  let logSink;

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shoplend-test-'));
    logSink = createMemoryStream();
    const config = loadConfig({
      NODE_ENV: 'test',
      PORT: '0',
      HOST: '127.0.0.1',
      LOG_LEVEL: 'info',
      DATA_DIR: tmpDir,
      API_KEY: 'test-api-key-1234567890',
      AUDIT_HMAC_SECRET: 'test-audit-hmac-secret-1234567890',
      REQUIRE_AUTH: 'true',
      ENABLE_FAULT_INJECTION: 'true',
      ALERT_ERROR_RATE_THRESHOLD: '0.05',
      ALERT_LATENCY_P95_THRESHOLD_MS: '500',
      ALERT_MIN_REQUESTS: '3',
    });
    app = createApp(config, { loggerStream: logSink.stream, enableSampler: false });
    await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
    const addr = app.server.address();
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  const authHeaders = (actor = 'ops-priya', requestId = undefined) => ({
    'Content-Type': 'application/json',
    'x-api-key': 'test-api-key-1234567890',
    'x-actor-id': actor,
    'x-actor-role': 'underwriter',
    ...(requestId ? { 'x-request-id': requestId } : {}),
  });

  it('enforces fail-fast secrets validation in production', () => {
    assert.throws(
      () => loadConfig({ NODE_ENV: 'production' }),
      /API_KEY/
    );
    assert.throws(
      () =>
        loadConfig({
          NODE_ENV: 'production',
          API_KEY: 'strong-prod-api-key-value-9999',
          AUDIT_HMAC_SECRET: 'strong-prod-hmac-secret-9999',
          ENABLE_FAULT_INJECTION: 'true',
        }),
      /ENABLE_FAULT_INJECTION/
    );
  });

  it('redacts sensitive secrets from structured logs', () => {
    const clean = redactSecrets({
      actor: 'ops-priya',
      authorization: 'Bearer super-secret',
      nested: { apiKey: 'abc', password: 'pw', safeField: 42 },
    });
    assert.equal(clean.actor, 'ops-priya');
    assert.equal(clean.authorization, '[REDACTED]');
    assert.equal(clean.nested.apiKey, '[REDACTED]');
    assert.equal(clean.nested.password, '[REDACTED]');
    assert.equal(clean.nested.safeField, 42);
  });

  it('rejects unauthenticated mutating requests when REQUIRE_AUTH=true', async () => {
    const res = await fetch(`${baseUrl}/api/loans`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-actor-id': 'intruder' },
      body: JSON.stringify({ shopName: 'X', ownerName: 'Y', amount: 1000 }),
    });
    assert.equal(res.status, 401);
    assert.ok(res.headers.get('x-request-id'));
  });

  it('records full auditable trail (who, when, previousValue, newValue, requestId) across lifecycle', async () => {
    // 1. Create loan
    const createRes = await fetch(`${baseUrl}/api/loans`, {
      method: 'POST',
      headers: authHeaders('ops-priya', 'req_audit_001'),
      body: JSON.stringify({
        shopName: 'Shree Kirana',
        ownerName: 'Ramesh',
        amount: 20000,
        interestRate: 14,
        tenureMonths: 6,
      }),
    });
    assert.equal(createRes.status, 201);
    assert.equal(createRes.headers.get('x-request-id'), 'req_audit_001');
    const { loan, audit: createAudit } = await createRes.json();
    assert.equal(createAudit.actor, 'ops-priya');
    assert.equal(createAudit.previousValue, null);
    assert.equal(createAudit.newValue.status, 'pending');
    assert.equal(createAudit.requestId, 'req_audit_001');
    assert.ok(createAudit.timestamp);

    // 2. Reject missing actor header
    const noActorRes = await fetch(`${baseUrl}/api/loans/${loan.id}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'x-api-key': 'test-api-key-1234567890' },
      body: JSON.stringify({ status: 'under_review' }),
    });
    assert.equal(noActorRes.status, 400);

    // 3. Transition pending -> under_review
    const reviewRes = await fetch(`${baseUrl}/api/loans/${loan.id}/status`, {
      method: 'PATCH',
      headers: authHeaders('underwriter-raj', 'req_audit_002'),
      body: JSON.stringify({ status: 'under_review', reason: 'Docs received' }),
    });
    assert.equal(reviewRes.status, 200);
    const reviewData = await reviewRes.json();
    assert.equal(reviewData.audit.actor, 'underwriter-raj');
    assert.equal(reviewData.audit.previousValue, 'pending');
    assert.equal(reviewData.audit.newValue, 'under_review');
    assert.equal(reviewData.audit.requestId, 'req_audit_002');

    // 4. Reject invalid state machine jump (under_review -> repaid)
    const badJump = await fetch(`${baseUrl}/api/loans/${loan.id}/status`, {
      method: 'PATCH',
      headers: authHeaders('underwriter-raj'),
      body: JSON.stringify({ status: 'repaid' }),
    });
    assert.equal(badJump.status, 409);

    // 5. Update terms and verify field-level previousValue
    const patchRes = await fetch(`${baseUrl}/api/loans/${loan.id}`, {
      method: 'PATCH',
      headers: authHeaders('credit-ananya', 'req_audit_003'),
      body: JSON.stringify({ interestRate: 12.5, reason: 'Loyalty discount' }),
    });
    assert.equal(patchRes.status, 200);
    const patchData = await patchRes.json();
    assert.equal(patchData.audits[0].field, 'interestRate');
    assert.equal(patchData.audits[0].previousValue, 14);
    assert.equal(patchData.audits[0].newValue, 12.5);

    // 6. Approve -> disburse -> full repayment (auto-closes to repaid)
    await fetch(`${baseUrl}/api/loans/${loan.id}/status`, {
      method: 'PATCH',
      headers: authHeaders('underwriter-raj'),
      body: JSON.stringify({ status: 'approved' }),
    });
    await fetch(`${baseUrl}/api/loans/${loan.id}/status`, {
      method: 'PATCH',
      headers: authHeaders('treasury-neha'),
      body: JSON.stringify({ status: 'disbursed' }),
    });
    const repayRes = await fetch(`${baseUrl}/api/loans/${loan.id}/repayments`, {
      method: 'POST',
      headers: authHeaders('collections-vikram', 'req_audit_004'),
      body: JSON.stringify({ amount: 20000, reference: 'UPI-123' }),
    });
    assert.equal(repayRes.status, 201);
    const repayData = await repayRes.json();
    assert.equal(repayData.loan.status, 'repaid');
    assert.equal(repayData.loan.outstandingBalance, 0);
    assert.equal(repayData.audits[0].previousValue, 20000);
    assert.equal(repayData.audits[0].newValue, 0);
    assert.equal(repayData.audits[1].previousValue, 'disbursed');
    assert.equal(repayData.audits[1].newValue, 'repaid');

    // 7. Verify JSON logs contain requestId
    const logs = logSink.getLines();
    const matched = logs.find((l) => l.requestId === 'req_audit_002' && l.msg === 'Loan status transitioned');
    assert.ok(matched, 'Expected structured JSON log correlated to req_audit_002');
    assert.equal(matched.previousValue, 'pending');
    assert.equal(matched.newValue, 'under_review');

    // 8. Verify hash chain integrity
    const verifyRes = await fetch(`${baseUrl}/api/audit/verify`);
    assert.equal(verifyRes.status, 200);
    const verifyData = await verifyRes.json();
    assert.equal(verifyData.valid, true);
    assert.ok(verifyData.totalEntries >= 7);
  });

  it('exposes Prometheus /metrics and fires LendingHighErrorRate alert on 5xx spike', async () => {
    await fetch(`${baseUrl}/api/simulate/failure`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ count: 5 }),
    });
    for (let i = 0; i < 5; i += 1) {
      const r = await fetch(`${baseUrl}/api/loans`);
      assert.equal(r.status, 500);
    }

    const alertsRes = await fetch(`${baseUrl}/api/alerts`);
    const alerts = await alertsRes.json();
    const errAlert = alerts.rules.find((r) => r.alertname === 'LendingHighErrorRate');
    assert.equal(errAlert.state, 'FIRING');

    const metricsRes = await fetch(`${baseUrl}/metrics`);
    assert.equal(metricsRes.status, 200);
    const text = await metricsRes.text();
    assert.match(text, /http_requests_total/);
    assert.match(text, /http_request_duration_seconds_bucket/);
    assert.match(text, /lending_state_changes_total/);
    assert.match(text, /lending_audit_chain_valid 1/);
    assert.match(text, /lending_alert_state\{alertname="LendingHighErrorRate",severity="critical"\} 2/);
  });

  it('detects tampering in the append-only audit log file', () => {
    const auditFile = path.join(tmpDir, 'audit.jsonl');
    const original = fs.readFileSync(auditFile, 'utf8');
    const lines = original.trim().split('\n');
    const tampered = JSON.parse(lines[0]);
    tampered.newValue.amount = 999999; // malicious edit
    lines[0] = JSON.stringify(tampered);
    fs.writeFileSync(auditFile, lines.join('\n') + '\n', 'utf8');

    const checkApp = createApp(
      loadConfig({
        NODE_ENV: 'test',
        DATA_DIR: tmpDir,
        AUDIT_HMAC_SECRET: 'test-audit-hmac-secret-1234567890',
        API_KEY: 'test-api-key-1234567890',
      }),
      { loggerStream: createMemoryStream().stream, enableSampler: false }
    );
    const result = checkApp.auditLog.verifyIntegrity();
    assert.equal(result.valid, false);
    assert.equal(result.brokenAtSeq, 1);
    checkApp.close();
  });
});
