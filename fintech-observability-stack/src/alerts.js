/**
 * Live evaluator for the two production alert rules mirrored in prometheus/alerts.yml.
 * Lets both Prometheus/Alertmanager and the built-in dashboard surface identical alerts.
 */
export class AlertEvaluator {
  constructor({ metrics, thresholds }) {
    this.metrics = metrics;
    this.thresholds = thresholds;
    this.firedSince = new Map();
  }

  evaluate(now = Date.now()) {
    const stats = this.metrics.getWindowStats(now);
    const hasEnoughTraffic = stats.totalRequests >= this.thresholds.minRequests;

    const rules = [
      this._evalRule({
        alertname: 'LendingHighErrorRate',
        severity: 'critical',
        summary: 'Micro-lending API 5xx error rate exceeded 5% threshold',
        description: `5xx error rate is ${stats.errorRatePercent}% over the last ${stats.windowSeconds}s (${stats.errors5xx}/${stats.totalRequests} requests). Threshold: ${(this.thresholds.errorRate * 100).toFixed(1)}%.`,
        promql: 'sum(rate(http_requests_total{status_class="5xx"}[1m])) / sum(rate(http_requests_total[1m])) > 0.05',
        currentValue: stats.errorRatePercent,
        unit: '%',
        thresholdValue: Number((this.thresholds.errorRate * 100).toFixed(1)),
        breached: hasEnoughTraffic && stats.errorRate > this.thresholds.errorRate,
        hasEnoughTraffic,
        runbookUrl: '/docs/runbook#lendinghigherrorrate',
        runbookSteps: [
          'Open JSON logs filtered by level=error and grab the latest requestId.',
          'Verify whether failures cluster on one route (e.g., /api/loans/:id/status) or all routes.',
          'Check downstream dependency / config health at GET /readyz and audit chain at GET /api/audit/verify.',
          'If triggered right after a deploy, execute docs/ROLLBACK_PLAN.md immediately.',
          'Confirm error rate drops below 2% for 5 minutes before resolving the incident.',
        ],
        now,
      }),
      this._evalRule({
        alertname: 'LendingHighLatencyP95',
        severity: 'warning',
        summary: 'Micro-lending API p95 latency exceeded 500ms SLO',
        description: `p95 request latency is ${stats.p95LatencyMs}ms over the last ${stats.windowSeconds}s (${stats.totalRequests} requests). Threshold: ${this.thresholds.latencyP95Ms}ms.`,
        promql: 'histogram_quantile(0.95, sum(rate(http_request_duration_seconds_bucket[1m])) by (le)) > 0.5',
        currentValue: stats.p95LatencyMs,
        unit: 'ms',
        thresholdValue: this.thresholds.latencyP95Ms,
        breached: hasEnoughTraffic && stats.p95LatencyMs > this.thresholds.latencyP95Ms,
        hasEnoughTraffic,
        runbookUrl: '/docs/runbook#lendinghighlatencyp95',
        runbookSteps: [
          'Inspect per-route request table on /dashboard to isolate slow endpoints.',
          'Check recent JSON logs for elevated durationMs and correlate with requestId.',
          'Check if audit log file size or synchronous I/O is causing tail latency spikes.',
          'Disable any active demo fault injection (POST /api/simulate/reset) or scale replicas.',
          'Verify p95 returns below 300ms for 5 consecutive minutes.',
        ],
        now,
      }),
    ];

    for (const rule of rules) {
      this.metrics.setAlertState(rule.alertname, rule.severity, rule.state);
    }

    return {
      evaluatedAt: new Date(now).toISOString(),
      windowStats: stats,
      activeCount: rules.filter((r) => r.state === 'FIRING').length,
      rules,
    };
  }

  _evalRule({
    alertname,
    severity,
    summary,
    description,
    promql,
    currentValue,
    unit,
    thresholdValue,
    breached,
    hasEnoughTraffic,
    runbookUrl,
    runbookSteps,
    now,
  }) {
    let state = 'OK';
    let firingSince = null;

    if (breached) {
      if (!this.firedSince.has(alertname)) {
        this.firedSince.set(alertname, new Date(now).toISOString());
      }
      state = 'FIRING';
      firingSince = this.firedSince.get(alertname);
    } else {
      this.firedSince.delete(alertname);
      if (!hasEnoughTraffic && currentValue > thresholdValue) {
        state = 'PENDING';
      }
    }

    return {
      alertname,
      severity,
      state,
      summary,
      description,
      promql,
      currentValue,
      unit,
      thresholdValue,
      firingSince,
      runbookUrl,
      runbookSteps,
    };
  }
}
