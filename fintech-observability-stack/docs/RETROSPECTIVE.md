# Capstone Retrospective — Observability Stack (FinTech)

## Context
Built **ShopLend Observability Stack** for a micro-lending startup serving small shop owners, with the goal of diagnosing failures in minutes while enforcing tamper-evident auditability on every state change (`who`, `when`, and `previousValue`).

## What Went Well
- **End-to-end correlation with `requestId`:** Propagating `X-Request-Id` via `AsyncLocalStorage` across every HTTP response, structured JSON log line, and audit trail entry makes tracing a failing loan transition effortless.
- **Auditability by design (not an afterthought):** Enforcing `x-actor-id` on every mutating endpoint, rejecting invalid loan state transitions with a strict state machine, and HMAC-SHA256 hash-chaining every append-only record guarantees compliance-grade traceability (`GET /api/audit/verify` detects even a single modified field).
- **Zero-dependency portability + production parity:** Keeping the API runtime on pure Node.js built-ins made local execution and `node:test` CI super fast and reliable, while shipping real `Dockerfile`, `docker-compose.yml`, Prometheus `alerts.yml`, Alertmanager config, and an importable Grafana dashboard JSON ensures drop-in production deployment.
- **Actionable alerts with live proof:** Mirroring the two Prometheus alert rules (`LendingHighErrorRate` > 5% and `LendingHighLatencyP95` > 500ms) inside the app's evaluator and built-in `/dashboard` lets reviewers trigger real failures and verify alerts + runbooks in seconds—even without Docker running locally.
- **Secrets hygiene & fail-fast config:** Production startup strictly fails if `API_KEY` or `AUDIT_HMAC_SECRET` are missing/default or if fault injection is enabled, and log redaction strips sensitive keys automatically.

## What I Would Change Next Time
1. **Replace file-backed storage with PostgreSQL + append-only triggers:** `loans.json` and `audit.jsonl` are great for a single-instance capstone, but production needs transactional locking, horizontal scaling, and DB-level `REVOKE UPDATE, DELETE` enforcement on the audit table.
2. **Add distributed tracing (OpenTelemetry):** Structured JSON logs with `requestId` cover single-service debugging well, but once payment gateways, KYC, and credit-bureau services are split out, OpenTelemetry spans (OTLP → Tempo/Jaeger) will pinpoint cross-service latency bottlenecks faster.
3. **Ship logs off-box & add alert delivery tests:** Pair JSON stdout logs with Loki/Fluent Bit or CloudWatch so logs survive container restarts, and run `promtool check rules` plus automated Alertmanager webhook smoke tests inside CI.
4. **Add RBAC & JWT/OIDC identity:** Today `x-api-key` + `x-actor-id` demonstrate auth and actor attribution cleanly; production should derive `actor` and `actorRole` cryptographically from a verified OIDC/JWT token so a caller can never spoof another underwriter's ID.
5. **Externalize the audit HMAC key & rotate with key IDs (`kid`):** Storing the signing secret in AWS KMS / Vault and tagging each audit row with `keyVersion` allows seamless secret rotation without breaking historical hash-chain verification.
