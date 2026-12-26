# ShopLend — FinTech Observability Stack

Production-ready observability stack for a micro-lending startup serving small shop owners. Designed so failures can be diagnosed in minutes while guaranteeing every state change is **tamper-evidently auditable** (**who** did it, **when**, and the **previous value**).

## Deliverables Checklist

| Deliverable | Implementation |
| --- | --- |
| **JSON logs with request IDs** | `src/logger.js` + `X-Request-Id` via `AsyncLocalStorage`, secret redaction, `/api/logs` query endpoint |
| **Metrics dashboard (Grafana or equivalent)** | Importable Grafana dashboard [`grafana/dashboards/fintech-lending.json`](grafana/dashboards/fintech-lending.json) **plus** live built-in dashboard at `http://localhost:3000/dashboard` |
| **Two alert rules with a runbook** | `LendingHighErrorRate` (> 5% 5xx) & `LendingHighLatencyP95` (> 500ms) in [`prometheus/alerts.yml`](prometheus/alerts.yml) + live evaluator `src/alerts.js` + [`docs/RUNBOOK.md`](docs/RUNBOOK.md) |
| **Auditable state changes** | Append-only HMAC-SHA256 hash-chained `audit.jsonl` recording `actor`, `timestamp`, `previousValue`, `newValue`, `reason`, `requestId` + `GET /api/audit/verify` |
| **CI, config, secrets & deployment** | [`.github/workflows/ci.yml`](.github/workflows/ci.yml), `src/config.js` (fail-fast prod secrets), [`.env.example`](.env.example), [`Dockerfile`](Dockerfile), [`docker-compose.yml`](docker-compose.yml) |
| **Rollback plan** | [`docs/ROLLBACK_PLAN.md`](docs/ROLLBACK_PLAN.md) + automated CI health-gate rollback |
| **5-minute demo script** | [`docs/DEMO_SCRIPT.md`](docs/DEMO_SCRIPT.md) |
| **Retrospective** | [`docs/RETROSPECTIVE.md`](docs/RETROSPECTIVE.md) |

## Quick Start (Local — Zero Dependencies)

Requires **Node.js 20+**.

```bash
npm run validate    # Verify configs, Grafana JSON, alert rules & secret hygiene
npm test            # Run automated unit & integration tests
npm run seed        # Populate realistic micro-lending shops & audit trail
npm start           # Start API + live metrics dashboard on http://127.0.0.1:3000
```

Open:
- **Live Dashboard:** `http://127.0.0.1:3000/dashboard`
- **Prometheus Metrics:** `http://127.0.0.1:3000/metrics`
- **Health / Readiness:** `http://127.0.0.1:3000/healthz` · `http://127.0.0.1:3000/readyz`
- **Audit Integrity Check:** `http://127.0.0.1:3000/api/audit/verify`

Trigger live alerts via CLI or dashboard buttons:
```bash
node scripts/demo-traffic.js error-spike     # Fires LendingHighErrorRate
node scripts/demo-traffic.js latency-spike   # Fires LendingHighLatencyP95
node scripts/demo-traffic.js reset           # Clears fault injection
```

## Production Stack (Docker Compose)

```bash
cp .env.example .env
# Edit .env with strong API_KEY, AUDIT_HMAC_SECRET, and GRAFANA_ADMIN_PASSWORD
docker compose up -d --build
```

Services:
- `shoplend-api` — `:3000` (API, `/metrics`, `/healthz`, `/readyz`, `/dashboard`)
- `prometheus` — `:9090` (scrapes `/metrics` and evaluates `alerts.yml`)
- `alertmanager` — `:9093` (routes `critical` & `warning` alerts)
- `grafana` — `:3001` (auto-provisioned **ShopLend — Micro-Lending Observability** dashboard)

## Architecture

```
Shop Owner / Ops Client
        │  (X-Request-Id, X-Actor-Id, X-Api-Key)
        ▼
  shoplend-api (:3000)
   ├── AsyncLocalStorage requestId context
   ├── Structured JSON Logger (stdout + ring buffer + secret redaction)
   ├── Append-only HMAC-SHA256 Audit Log (who, when, previousValue → newValue)
   ├── Prometheus Registry (/metrics) & Live Alert Evaluator (/api/alerts)
   └── Built-in Live Dashboard (/dashboard)
        │
        ├──► Prometheus (:9090) ──► Alertmanager (:9093) ──► On-Call Webhook
        └──► Grafana (:3001)  [provisioned dashboard JSON]
```

## Key API Endpoints

| Method & Path | Purpose |
| --- | --- |
| `GET /api/loans` | List micro-loans (filter: `status`, `shopName`) |
| `POST /api/loans` | Create loan application (requires `x-actor-id`) |
| `PATCH /api/loans/:id` | Update loan terms with field-level before/after audit entries |
| `PATCH /api/loans/:id/status` | Validated lifecycle transition (`pending → under_review → approved → disbursed → repaid`) |
| `POST /api/loans/:id/repayments` | Record repayment; auto-closes loan when balance reaches 0 |
| `GET /api/audit` | Query immutable audit entries (`entityId`, `actor`, `requestId`, `action`) |
| `GET /api/audit/verify` | Verify HMAC-SHA256 hash chain integrity across all audit entries |
| `GET /api/logs` | Query recent JSON logs (`requestId`, `level`, `route`) |
| `GET /api/alerts` | Live evaluation of `LendingHighErrorRate` and `LendingHighLatencyP95` |
| `GET /metrics` | Prometheus text exposition metrics |
