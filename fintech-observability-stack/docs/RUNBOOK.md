# Incident Runbook — ShopLend Micro-Lending API

Every alert rule in [`prometheus/alerts.yml`](../prometheus/alerts.yml) and `src/alerts.js` links directly to a section below so on-call engineers can diagnose and resolve failures in minutes.

---

## Quick Triage Links

| Resource | Local / Dev | Production (Docker Compose) |
| --- | --- | --- |
| Live Dashboard | `http://localhost:3000/dashboard` | `http://localhost:3001/d/shoplend-observability` |
| Prometheus Metrics | `http://localhost:3000/metrics` | `http://localhost:9090` |
| Readiness Probe | `http://localhost:3000/readyz` | `https://<prod-host>/readyz` |
| Audit Chain Verify | `http://localhost:3000/api/audit/verify` | `https://<prod-host>/api/audit/verify` |
| Structured Logs | `GET /api/logs?level=error` | Log aggregator (Loki / CloudWatch / Datadog) |

---

## `LendingHighErrorRate`

- **Severity:** `critical` (pages on-call immediately)
- **Trigger:** 5xx error rate > **5%** over a 1-minute window (minimum 5 requests in live evaluator; `for: 1m` in Prometheus).
- **PromQL:**
  ```promql
  (
    sum(rate(http_requests_total{status_class="5xx"}[1m]))
    /
    clamp_min(sum(rate(http_requests_total[1m])), 0.001)
  ) > 0.05
  ```
- **Customer Impact:** Shop owners cannot submit loan applications, approve disbursements, or record repayments.

### Diagnosis Steps (target: < 5 min)
1. **Check active deploy & health:**
   ```bash
   curl -sS http://localhost:3000/readyz | jq
   ```
   - If `auditChainValid: false`, **stop writes immediately** and escalate to Security — do not overwrite `audit.jsonl`.
2. **Pull failing JSON logs & grab a `requestId`:**
   ```bash
   curl -sS "http://localhost:3000/api/logs?level=error&limit=10" | jq
   ```
   - Note `route`, `errorCode`, `statusCode`, and `requestId`.
3. **Trace the full request lifecycle:**
   ```bash
   curl -sS "http://localhost:3000/api/logs?requestId=<REQUEST_ID>" | jq
   curl -sS "http://localhost:3000/api/audit?requestId=<REQUEST_ID>" | jq
   ```
4. **Identify root cause:**
   - `SIMULATED_FAILURE` (dev/staging demo only): run `POST /api/simulate/reset`.
   - Spike started within 15 minutes of a deployment: execute [`docs/ROLLBACK_PLAN.md`](./ROLLBACK_PLAN.md) immediately.
   - Disk full / write error on `data/audit.jsonl` or `data/loans.json`: check disk usage and volume mounts.
   - Downstream payment/credit-bureau timeout: enable graceful retry/circuit-breaker and notify stakeholders.

### Resolution & Verification
- Confirm error rate drops **below 2%** for at least **5 consecutive minutes** on `/dashboard` or Grafana.
- Confirm `GET /api/audit/verify` returns `{"valid": true}`.
- Record the incident timeline, `requestId` examples, and follow-up action items in a post-incident note.

---

## `LendingHighLatencyP95`

- **Severity:** `warning` (posts to on-call Slack / webhook)
- **Trigger:** p95 HTTP request latency > **500ms** over a 1-minute window.
- **PromQL:**
  ```promql
  histogram_quantile(
    0.95,
    sum(rate(http_request_duration_seconds_bucket[1m])) by (le)
  ) > 0.5
  ```
- **Customer Impact:** Slow checkout/approval flows; risk of mobile client timeouts and duplicate retries.

### Diagnosis Steps (target: < 5 min)
1. **Isolate the slow route** via the *HTTP Traffic by Route* table on `/dashboard` or Prometheus:
   ```promql
   histogram_quantile(0.95, sum(rate(http_request_duration_seconds_bucket[5m])) by (le, route))
   ```
2. **Inspect slow JSON log entries:**
   ```bash
   curl -sS "http://localhost:3000/api/logs?limit=25" | jq '.logs[] | select((.durationMs // 0) > 500)'
   ```
3. **Check common causes:**
   - Fault injection active in dev/staging: `POST /api/simulate/reset`.
   - Large synchronous file I/O on `audit.jsonl` or `loans.json`: check file size (`ls -lh data/`) and rotate/archive completed loans or move persistence to PostgreSQL.
   - Sudden traffic burst or noisy scraper hitting `/api/loans`: verify `http_requests_total` RPS and scale API replicas horizontally.

### Resolution & Verification
- Verify p95 latency returns **below 300ms** for **5 consecutive minutes**.
- If caused by a recent release, follow [`docs/ROLLBACK_PLAN.md`](./ROLLBACK_PLAN.md).
- Confirm no duplicate repayments or skipped state transitions occurred by inspecting `/api/audit`.
