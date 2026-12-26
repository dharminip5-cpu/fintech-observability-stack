# Production Rollback Plan — ShopLend API

## 1. Rollback Triggers (When to Roll Back)

Roll back immediately (no committee needed) if **any** of the following persist for **> 2 minutes** after a deployment:

- `LendingHighErrorRate` (`5xx` > 5%) is `FIRING`
- `LendingHighLatencyP95` (`p95` > 500ms) is `FIRING` and degrading UX
- `GET /readyz` returns HTTP `503` or `auditChainValid: false`
- Any state change is observed without a matching `actor`, `timestamp`, and `previousValue` in `audit.jsonl`

## 2. Automated Rollback (CI/CD Gate)

In `.github/workflows/ci.yml`, the `deploy-with-rollback-gate` job automatically:
1. Triggers the deployment webhook with the new Git SHA.
2. Waits 10s, then probes `$HEALTHCHECK_URL/readyz` with retries.
3. If the probe fails, invokes `$ROLLBACK_WEBHOOK` automatically and fails the pipeline.

## 3. Manual Rollback Procedure (Target RTO: < 3 minutes)

### Option A: Docker Compose / Container Host
```bash
# 1. Identify last known-good image tag
docker images shoplend-api

# 2. Point service to previous known-good tag (without touching /app/data volume!)
docker tag shoplend-api:<PREVIOUS_GOOD_SHA> shoplend-api:current
docker compose up -d --no-deps shoplend-api

# 3. Verify health, readiness, and audit hash chain
curl -fsS http://127.0.0.1:3000/healthz
curl -fsS http://127.0.0.1:3000/readyz
curl -fsS http://127.0.0.1:3000/api/audit/verify
```

### Option B: Git Revert (Code-Level Rollback)
```bash
git revert --no-edit <BAD_COMMIT_SHA>
git push origin main   # CI validates & deploys reverted image automatically
```

## 4. Data & Audit-Trail Safety Guarantee

- **Never delete or rewrite `data/audit.jsonl`.** The audit log is strictly append-only and HMAC-SHA256 hash-chained.
- All schema changes must remain **backward-compatible** (expand-then-contract), so rolling back the application binary never breaks reading existing loans or audit records.
- If a bad release wrote an erroneous loan state change, do **not** edit `audit.jsonl`; instead issue a compensating `PATCH` transition with a clear `reason` referencing the rollback ticket (preserving complete forensic history).

## 5. Post-Rollback Verification Checklist

- [ ] `GET /healthz` returns `200 OK` with previous stable `version`
- [ ] `GET /readyz` returns `200 OK` with `auditChainValid: true`
- [ ] `LendingHighErrorRate` and `LendingHighLatencyP95` return to `OK`
- [ ] Smoke test: read `GET /api/loans` and `GET /metrics`
- [ ] Post status update to `#fintech-incidents` with rollback time, offending SHA, and link to incident ticket
