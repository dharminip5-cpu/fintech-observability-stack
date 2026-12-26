# 5-Minute Demo Script — ShopLend Observability Stack

Use this timed walkthrough when recording your 5-minute submission video.

## Setup Before Recording (30 sec prep)
```bash
cd fintech-observability-stack
npm run seed
npm start
```
Open two tabs:
- Tab 1: `http://localhost:3000/dashboard`
- Tab 2: `http://localhost:3000/metrics`

---

## Timeline (0:00 – 5:00)

### 0:00 – 0:45 | Problem & Architecture
- Introduce the client: a micro-lending startup serving small shop owners.
- State the core goal: diagnose failures in minutes with structured JSON logs, metrics, alerting, and auditable state changes.
- Highlight the production layout: `Dockerfile`, `docker-compose.yml`, `.github/workflows/ci.yml`, `prometheus/alerts.yml`, `grafana/dashboards/fintech-lending.json`, `docs/RUNBOOK.md`, `docs/ROLLBACK_PLAN.md`.

### 0:45 – 1:45 | Auditable State Changes (Special Constraint)
- On `/dashboard`, click **+ Demo Loan**, then **Advance Loan Status** twice.
- Point to the **Immutable Audit Trail** table showing:
  - **Time (UTC)** (when)
  - **Actor** (who)
  - **Previous Value → New Value** (exact change)
  - **Request ID** (correlation key)
- Click **Verify Audit** (`/api/audit/verify`) and show `"valid": true` with the HMAC-SHA256 `headHash` badge (`INTACT`).

### 1:45 – 2:30 | Structured JSON Logs with Request IDs
- Click any blue **Request ID** in the Audit Trail table.
- Show how the **Structured JSON Logs** stream filters immediately to that exact request, displaying machine-parseable JSON with `requestId`, `actor`, `previousValue`, `newValue`, `durationMs`, and redacted secrets.

### 2:30 – 3:30 | Prometheus Metrics & Firing Both Alerts
- Briefly show `/metrics` (counters, latency histogram buckets, `lending_audit_chain_valid`, `lending_alert_state`).
- Back on `/dashboard`, click **Trigger 5xx Spike**.
  - Show `LendingHighErrorRate` flip to **FIRING** (red) and error chart cross the 5% dashed threshold.
  - Expand **View Runbook Steps** directly under the alert.
- Click **Trigger Latency Spike** and show `LendingHighLatencyP95` flip to **FIRING** (p95 > 500ms).
- Click **Reset Faults** to explain recovery.

### 3:30 – 4:15 | Productionisation: CI, Config, Secrets & Rollback
- Show `src/config.js` (fail-fast secret checks in production) and `.env.example`.
- Show `.github/workflows/ci.yml` (syntax check, config/secret validation, test suite, Docker healthcheck, and automated rollback gate).
- Mention `docs/ROLLBACK_PLAN.md` (RTO < 3 minutes, append-only audit log safety).

### 4:15 – 5:00 | Live Tests & Retrospective
- Run `npm test` in terminal to show all tests passing (including secret redaction, alert firing, and audit tamper detection).
- Summarize 2 points from `docs/RETROSPECTIVE.md`: what went well (`requestId` correlation + hash-chained audit trail) and what you'd change next (PostgreSQL + OpenTelemetry + OIDC/KMS).
