const HISTOGRAM_BUCKETS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5];

function escapeLabel(value) {
  return String(value ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/\n/g, '\\n')
    .replace(/"/g, '\\"');
}

function formatLabels(labels) {
  const entries = Object.entries(labels);
  if (entries.length === 0) return '';
  return `{${entries.map(([k, v]) => `${k}="${escapeLabel(v)}"`).join(',')}}`;
}

function keyOf(labels) {
  return Object.entries(labels)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${v}`)
    .join('|');
}

export class MetricsRegistry {
  constructor({ windowSeconds = 60, maxHistoryPoints = 30 } = {}) {
    this.startedAt = Date.now();
    this.windowMs = windowSeconds * 1000;
    this.maxHistoryPoints = maxHistoryPoints;

    this.httpRequests = new Map(); // key -> { labels, value }
    this.httpDuration = new Map(); // key -> { labels, buckets: number[], sum, count }
    this.stateChanges = new Map(); // key -> { labels, value }
    this.loanStatusCounts = new Map(); // status -> count
    this.alertStates = new Map(); // alertname -> { labels, value }

    this.disbursedAmountTotal = 0;
    this.repaymentsAmountTotal = 0;
    this.auditChainValid = 1;

    // Sliding window of recent API requests for live alert evaluation & dashboard sparklines
    this.recentRequests = []; // { ts, status, durationMs, route }
    this.timeSeries = []; // sampled snapshots
  }

  observeHttpRequest({ method, route, statusCode, durationMs, trackInWindow = true }) {
    const statusClass = `${Math.floor(statusCode / 100)}xx`;
    const reqLabels = { method, route, status_class: statusClass, status: String(statusCode) };
    const reqKey = keyOf(reqLabels);
    const existing = this.httpRequests.get(reqKey) || { labels: reqLabels, value: 0 };
    existing.value += 1;
    this.httpRequests.set(reqKey, existing);

    const durSec = durationMs / 1000;
    const durLabels = { method, route };
    const durKey = keyOf(durLabels);
    let hist = this.httpDuration.get(durKey);
    if (!hist) {
      hist = {
        labels: durLabels,
        buckets: new Array(HISTOGRAM_BUCKETS.length).fill(0),
        sum: 0,
        count: 0,
      };
      this.httpDuration.set(durKey, hist);
    }
    for (let i = 0; i < HISTOGRAM_BUCKETS.length; i += 1) {
      if (durSec <= HISTOGRAM_BUCKETS[i]) {
        hist.buckets[i] += 1;
      }
    }
    hist.sum += durSec;
    hist.count += 1;

    if (trackInWindow) {
      const now = Date.now();
      this.recentRequests.push({ ts: now, status: statusCode, durationMs, route });
      this._pruneWindow(now);
    }
  }

  _pruneWindow(now = Date.now()) {
    const cutoff = now - this.windowMs;
    while (this.recentRequests.length > 0 && this.recentRequests[0].ts < cutoff) {
      this.recentRequests.shift();
    }
  }

  incStateChange({ entity, action, fromStatus, toStatus }) {
    const labels = { entity, action, from_status: fromStatus, to_status: toStatus };
    const k = keyOf(labels);
    const existing = this.stateChanges.get(k) || { labels, value: 0 };
    existing.value += 1;
    this.stateChanges.set(k, existing);
  }

  incDisbursedAmount(amount) {
    this.disbursedAmountTotal += Number(amount) || 0;
  }

  incRepaymentAmount(amount) {
    this.repaymentsAmountTotal += Number(amount) || 0;
  }

  setLoanStatusCounts(counts) {
    this.loanStatusCounts.clear();
    for (const [status, count] of Object.entries(counts)) {
      this.loanStatusCounts.set(status, count);
    }
  }

  setAuditChainValid(isValid) {
    this.auditChainValid = isValid ? 1 : 0;
  }

  setAlertState(alertname, severity, state) {
    // 0 = OK, 1 = PENDING, 2 = FIRING
    const value = state === 'FIRING' ? 2 : state === 'PENDING' ? 1 : 0;
    this.alertStates.set(alertname, { labels: { alertname, severity }, value });
  }

  getWindowStats(now = Date.now()) {
    this._pruneWindow(now);
    const items = this.recentRequests;
    const total = items.length;
    const errors5xx = items.filter((r) => r.status >= 500).length;
    const errors4xx = items.filter((r) => r.status >= 400 && r.status < 500).length;
    const errorRate = total > 0 ? errors5xx / total : 0;
    const rps = total / Math.max(this.windowMs / 1000, 1);

    let p50Ms = 0;
    let p95Ms = 0;
    let p99Ms = 0;
    let avgMs = 0;
    if (total > 0) {
      const sorted = items.map((r) => r.durationMs).sort((a, b) => a - b);
      const pct = (p) => sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)];
      p50Ms = pct(0.5);
      p95Ms = pct(0.95);
      p99Ms = pct(0.99);
      avgMs = sorted.reduce((acc, v) => acc + v, 0) / total;
    }

    return {
      windowSeconds: this.windowMs / 1000,
      totalRequests: total,
      errors5xx,
      errors4xx,
      errorRate: Number(errorRate.toFixed(4)),
      errorRatePercent: Number((errorRate * 100).toFixed(2)),
      rps: Number(rps.toFixed(2)),
      avgLatencyMs: Number(avgMs.toFixed(1)),
      p50LatencyMs: Number(p50Ms.toFixed(1)),
      p95LatencyMs: Number(p95Ms.toFixed(1)),
      p99LatencyMs: Number(p99Ms.toFixed(1)),
    };
  }

  recordSnapshot() {
    const stats = this.getWindowStats();
    const point = {
      ts: new Date().toISOString(),
      errorRatePercent: stats.errorRatePercent,
      p95LatencyMs: stats.p95LatencyMs,
      rps: stats.rps,
      totalRequests: stats.totalRequests,
    };
    this.timeSeries.push(point);
    if (this.timeSeries.length > this.maxHistoryPoints) {
      this.timeSeries.shift();
    }
    return point;
  }

  getRouteBreakdown() {
    const map = new Map();
    for (const { labels, value } of this.httpRequests.values()) {
      const key = `${labels.method} ${labels.route}`;
      const row = map.get(key) || { method: labels.method, route: labels.route, total: 0, errors5xx: 0, errors4xx: 0 };
      row.total += value;
      if (labels.status_class === '5xx') row.errors5xx += value;
      if (labels.status_class === '4xx') row.errors4xx += value;
      map.set(key, row);
    }
    return [...map.values()].sort((a, b) => b.total - a.total);
  }

  toPrometheusText() {
    const lines = [];
    const uptimeSec = (Date.now() - this.startedAt) / 1000;

    lines.push('# HELP http_requests_total Total number of HTTP requests processed.');
    lines.push('# TYPE http_requests_total counter');
    for (const { labels, value } of this.httpRequests.values()) {
      lines.push(`http_requests_total${formatLabels(labels)} ${value}`);
    }

    lines.push('');
    lines.push('# HELP http_request_duration_seconds HTTP request latency histogram in seconds.');
    lines.push('# TYPE http_request_duration_seconds histogram');
    for (const { labels, buckets, sum, count } of this.httpDuration.values()) {
      for (let i = 0; i < HISTOGRAM_BUCKETS.length; i += 1) {
        lines.push(`http_request_duration_seconds_bucket${formatLabels({ ...labels, le: String(HISTOGRAM_BUCKETS[i]) })} ${buckets[i]}`);
      }
      lines.push(`http_request_duration_seconds_bucket${formatLabels({ ...labels, le: '+Inf' })} ${count}`);
      lines.push(`http_request_duration_seconds_sum${formatLabels(labels)} ${sum.toFixed(6)}`);
      lines.push(`http_request_duration_seconds_count${formatLabels(labels)} ${count}`);
    }

    lines.push('');
    lines.push('# HELP lending_state_changes_total Total auditable loan state changes recorded.');
    lines.push('# TYPE lending_state_changes_total counter');
    for (const { labels, value } of this.stateChanges.values()) {
      lines.push(`lending_state_changes_total${formatLabels(labels)} ${value}`);
    }

    lines.push('');
    lines.push('# HELP lending_loans_by_status Current count of micro-loans by lifecycle status.');
    lines.push('# TYPE lending_loans_by_status gauge');
    for (const [status, count] of this.loanStatusCounts.entries()) {
      lines.push(`lending_loans_by_status${formatLabels({ status })} ${count}`);
    }

    lines.push('');
    lines.push('# HELP lending_disbursed_amount_total Cumulative principal disbursed.');
    lines.push('# TYPE lending_disbursed_amount_total counter');
    lines.push(`lending_disbursed_amount_total ${this.disbursedAmountTotal.toFixed(2)}`);

    lines.push('');
    lines.push('# HELP lending_repayments_amount_total Cumulative repayments collected.');
    lines.push('# TYPE lending_repayments_amount_total counter');
    lines.push(`lending_repayments_amount_total ${this.repaymentsAmountTotal.toFixed(2)}`);

    lines.push('');
    lines.push('# HELP lending_audit_chain_valid Integrity status of the HMAC-SHA256 audit hash chain (1=valid, 0=tampered).');
    lines.push('# TYPE lending_audit_chain_valid gauge');
    lines.push(`lending_audit_chain_valid ${this.auditChainValid}`);

    lines.push('');
    lines.push('# HELP lending_alert_state Live alert rule state (0=OK, 1=PENDING, 2=FIRING).');
    lines.push('# TYPE lending_alert_state gauge');
    for (const { labels, value } of this.alertStates.values()) {
      lines.push(`lending_alert_state${formatLabels(labels)} ${value}`);
    }

    lines.push('');
    lines.push('# HELP process_uptime_seconds Application uptime in seconds.');
    lines.push('# TYPE process_uptime_seconds gauge');
    lines.push(`process_uptime_seconds ${uptimeSec.toFixed(2)}`);

    return `${lines.join('\n')}\n`;
  }
}
