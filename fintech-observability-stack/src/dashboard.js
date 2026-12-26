export function renderDashboardHtml({ serviceName, appVersion, nodeEnv, faultInjectionEnabled }) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>ShopLend Observability Dashboard</title>
<style>
  :root {
    --bg: #0b0e14;
    --panel: #131823;
    --panel-alt: #181f2e;
    --border: #252f44;
    --text: #e6edf7;
    --muted: #8b9ab5;
    --green: #22c55e;
    --green-bg: rgba(34,197,94,0.14);
    --amber: #f59e0b;
    --amber-bg: rgba(245,158,11,0.16);
    --red: #ef4444;
    --red-bg: rgba(239,68,68,0.16);
    --blue: #38bdf8;
    --purple: #a78bfa;
    --mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    background: var(--bg);
    color: var(--text);
    font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    font-size: 13px;
    line-height: 1.45;
  }
  header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 14px 20px;
    background: #0f141e;
    border-bottom: 1px solid var(--border);
    position: sticky;
    top: 0;
    z-index: 20;
  }
  .brand {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .dot {
    width: 10px;
    height: 10px;
    border-radius: 50%;
    background: var(--green);
    box-shadow: 0 0 10px var(--green);
  }
  .brand h1 {
    margin: 0;
    font-size: 16px;
    font-weight: 650;
    letter-spacing: -0.01em;
  }
  .pill {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 2px 8px;
    border-radius: 999px;
    font-size: 11px;
    font-weight: 600;
    border: 1px solid var(--border);
    background: var(--panel-alt);
    color: var(--muted);
  }
  .pill.ok { color: var(--green); background: var(--green-bg); border-color: rgba(34,197,94,0.35); }
  .pill.warn { color: var(--amber); background: var(--amber-bg); border-color: rgba(245,158,11,0.35); }
  .pill.crit { color: var(--red); background: var(--red-bg); border-color: rgba(239,68,68,0.35); }
  .controls {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    align-items: center;
  }
  button, a.btn {
    background: var(--panel-alt);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: 6px;
    padding: 6px 11px;
    font-size: 12px;
    font-weight: 550;
    cursor: pointer;
    text-decoration: none;
    transition: background 0.15s, border-color 0.15s;
  }
  button:hover, a.btn:hover { background: #222c40; border-color: #3a4a6b; }
  button.primary { background: #0ea5e9; border-color: #0284c7; color: #04131c; font-weight: 650; }
  button.danger { border-color: rgba(239,68,68,0.45); color: #fca5a5; }
  button.warning { border-color: rgba(245,158,11,0.45); color: #fcd34d; }
  main { padding: 18px 20px 36px; max-width: 1460px; margin: 0 auto; display: grid; gap: 16px; }
  .kpi-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(190px, 1fr));
    gap: 12px;
  }
  .card {
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 14px 16px;
  }
  .card-title {
    font-size: 11px;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--muted);
    margin-bottom: 6px;
    display: flex;
    justify-content: space-between;
    align-items: center;
  }
  .kpi-val {
    font-size: 26px;
    font-weight: 700;
    letter-spacing: -0.02em;
    font-variant-numeric: tabular-nums;
  }
  .kpi-sub { font-size: 11px; color: var(--muted); margin-top: 3px; }
  .grid-2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(460px, 1fr)); gap: 14px; }
  .chart-wrap { height: 165px; width: 100%; position: relative; }
  svg.chart { width: 100%; height: 100%; display: block; overflow: visible; }
  .alert-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(380px, 1fr)); gap: 12px; }
  .alert-card {
    border: 1px solid var(--border);
    background: var(--panel-alt);
    border-radius: 8px;
    padding: 12px 14px;
  }
  .alert-card.FIRING { border-color: var(--red); box-shadow: inset 3px 0 0 var(--red); }
  .alert-card.PENDING { border-color: var(--amber); box-shadow: inset 3px 0 0 var(--amber); }
  .alert-card.OK { box-shadow: inset 3px 0 0 var(--green); }
  .alert-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 6px; }
  .alert-name { font-weight: 700; font-size: 14px; font-family: var(--mono); }
  .promql {
    font-family: var(--mono);
    font-size: 11px;
    background: #0b0e14;
    border: 1px solid var(--border);
    border-radius: 5px;
    padding: 6px 8px;
    color: #93c5fd;
    overflow-x: auto;
    margin: 8px 0;
  }
  table { width: 100%; border-collapse: collapse; font-size: 12px; }
  th {
    text-align: left;
    color: var(--muted);
    font-weight: 600;
    font-size: 11px;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    padding: 8px 8px;
    border-bottom: 1px solid var(--border);
    white-space: nowrap;
  }
  td {
    padding: 7px 8px;
    border-bottom: 1px solid rgba(37,47,68,0.55);
    vertical-align: top;
  }
  .mono { font-family: var(--mono); font-size: 11.5px; }
  .table-scroll { max-height: 290px; overflow: auto; }
  .status-bar { display: grid; grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); gap: 8px; margin-top: 8px; }
  .status-chip {
    background: var(--panel-alt);
    border: 1px solid var(--border);
    border-radius: 6px;
    padding: 8px 10px;
  }
  .status-chip .label { font-size: 10.5px; text-transform: uppercase; color: var(--muted); }
  .status-chip .count { font-size: 19px; font-weight: 700; }
  input[type="text"], select {
    background: #0b0e14;
    border: 1px solid var(--border);
    color: var(--text);
    border-radius: 6px;
    padding: 5px 9px;
    font-size: 12px;
    font-family: var(--mono);
  }
  .log-line {
    font-family: var(--mono);
    font-size: 11.2px;
    padding: 5px 8px;
    border-bottom: 1px solid rgba(37,47,68,0.45);
    word-break: break-all;
  }
  .log-line.error { background: rgba(239,68,68,0.08); color: #fecaca; }
  .log-line.warn { background: rgba(245,158,11,0.07); color: #fde68a; }
  .log-req { color: #38bdf8; cursor: pointer; text-decoration: underline dotted; }
  .toast {
    position: fixed;
    right: 20px;
    bottom: 20px;
    background: #1e293b;
    border: 1px solid #38bdf8;
    color: var(--text);
    padding: 10px 14px;
    border-radius: 8px;
    font-size: 12px;
    display: none;
    z-index: 50;
  }
  details summary { cursor: pointer; color: var(--blue); font-size: 12px; margin-top: 6px; }
  details ol { margin: 6px 0 0 18px; padding: 0; color: #cbd5e1; font-size: 12px; }
  details li { margin-bottom: 3px; }
</style>
</head>
<body>
<header>
  <div class="brand">
    <span class="dot" id="healthDot"></span>
    <h1>ShopLend Observability Stack</h1>
    <span class="pill">${serviceName} v${appVersion}</span>
    <span class="pill">${nodeEnv}</span>
    <span class="pill ok" id="auditBadge">Audit Chain: checking...</span>
  </div>
  <div class="controls">
    <button class="primary" onclick="createDemoLoan()">+ Demo Loan</button>
    <button onclick="advanceLatestLoan()">Advance Loan Status</button>
    ${faultInjectionEnabled ? `
      <button class="danger" onclick="triggerErrors()">Trigger 5xx Spike</button>
      <button class="warning" onclick="triggerLatency()">Trigger Latency Spike</button>
      <button onclick="resetFaults()">Reset Faults</button>
    ` : ''}
    <a class="btn" href="/metrics" target="_blank">/metrics</a>
    <a class="btn" href="/api/audit/verify" target="_blank">Verify Audit</a>
  </div>
</header>

<main>
  <section class="kpi-grid">
    <div class="card">
      <div class="card-title">Request Rate (1m)</div>
      <div class="kpi-val" id="kpiRps">0.00</div>
      <div class="kpi-sub"><span id="kpiTotalReqs">0</span> reqs in window</div>
    </div>
    <div class="card">
      <div class="card-title">5xx Error Rate (1m)</div>
      <div class="kpi-val" id="kpiErrRate">0.00%</div>
      <div class="kpi-sub">Threshold: &gt; 5.0% (<span id="kpiErrCount">0</span> errors)</div>
    </div>
    <div class="card">
      <div class="card-title">p95 Latency (1m)</div>
      <div class="kpi-val" id="kpiP95">0ms</div>
      <div class="kpi-sub">p50: <span id="kpiP50">0ms</span> · Threshold: &gt; 500ms</div>
    </div>
    <div class="card">
      <div class="card-title">Active Alerts</div>
      <div class="kpi-val" id="kpiAlerts">0</div>
      <div class="kpi-sub">2 rules monitored live</div>
    </div>
    <div class="card">
      <div class="card-title">Loan Portfolio</div>
      <div class="kpi-val" id="kpiLoans">0</div>
      <div class="kpi-sub">Disbursed: ₹<span id="kpiDisbursed">0</span></div>
    </div>
    <div class="card">
      <div class="card-title">Audit Entries</div>
      <div class="kpi-val" id="kpiAuditCount">0</div>
      <div class="kpi-sub">HMAC-SHA256 hash-chained</div>
    </div>
  </section>

  <section class="grid-2">
    <div class="card">
      <div class="card-title"><span>5xx Error Rate (%) vs 5% Alert Threshold</span><span class="mono" id="errChartLabel">0%</span></div>
      <div class="chart-wrap"><svg id="errChart" class="chart" viewBox="0 0 500 150"></svg></div>
    </div>
    <div class="card">
      <div class="card-title"><span>p95 Latency (ms) vs 500ms Alert Threshold</span><span class="mono" id="latChartLabel">0ms</span></div>
      <div class="chart-wrap"><svg id="latChart" class="chart" viewBox="0 0 500 150"></svg></div>
    </div>
  </section>

  <section class="card">
    <div class="card-title"><span>Alert Rules (mirrored from prometheus/alerts.yml)</span><span class="mono" id="alertEvalTime">—</span></div>
    <div class="alert-grid" id="alertGrid"></div>
  </section>

  <section class="grid-2">
    <div class="card">
      <div class="card-title"><span>Micro-Loan Lifecycle Distribution</span><span class="mono" id="repaidSummary">Repaid: ₹0</span></div>
      <div class="status-bar" id="statusBar"></div>
    </div>
    <div class="card">
      <div class="card-title"><span>HTTP Traffic by Route</span></div>
      <div class="table-scroll" style="max-height:175px;">
        <table>
          <thead><tr><th>Route</th><th>Total</th><th>4xx</th><th>5xx</th></tr></thead>
          <tbody id="routeBody"></tbody>
        </table>
      </div>
    </div>
  </section>

  <section class="card">
    <div class="card-title">
      <span>Immutable Audit Trail — Who · When · Previous Value → New Value</span>
      <span class="mono" id="auditHeadHash">head: —</span>
    </div>
    <div class="table-scroll">
      <table>
        <thead>
          <tr>
            <th>Time (UTC)</th>
            <th>Actor (Who)</th>
            <th>Loan</th>
            <th>Action / Field</th>
            <th>Previous Value</th>
            <th>New Value</th>
            <th>Request ID</th>
          </tr>
        </thead>
        <tbody id="auditBody"></tbody>
      </table>
    </div>
  </section>

  <section class="card">
    <div class="card-title">
      <span>Structured JSON Logs (Live Ring Buffer)</span>
      <div style="display:flex; gap:6px; align-items:center;">
        <input id="logReqFilter" type="text" placeholder="Filter by requestId..." oninput="refreshLogs()" />
        <select id="logLevelFilter" onchange="refreshLogs()">
          <option value="">All levels</option>
          <option value="error">error</option>
          <option value="warn">warn</option>
          <option value="info">info</option>
        </select>
        <button onclick="clearLogFilters()">Clear</button>
      </div>
    </div>
    <div class="table-scroll" id="logStream" style="background:#070a0f; border:1px solid var(--border); border-radius:6px;"></div>
  </section>
</main>

<div class="toast" id="toast"></div>

<script>
const SHOP_SAMPLES = [
  { shopName: 'Shree Ganesh Kirana', ownerName: 'Ramesh Patel', amount: 45000, purpose: 'inventory_restock' },
  { shopName: 'Meera Tailoring Studio', ownerName: 'Meera Nair', amount: 28000, purpose: 'sewing_machine' },
  { shopName: 'Asha Medical Store', ownerName: 'Deepak Verma', amount: 75000, purpose: 'cold_storage' },
  { shopName: 'Fresh Bite Bakery', ownerName: 'Imran Khan', amount: 36000, purpose: 'oven_upgrade' },
  { shopName: 'Lakshmi Hardware', ownerName: 'Suresh Reddy', amount: 62000, purpose: 'working_capital' }
];
const NEXT_STATUS = {
  pending: 'under_review',
  under_review: 'approved',
  approved: 'disbursed',
  disbursed: 'repaid'
};
const ACTORS = ['ops-priya', 'underwriter-raj', 'credit-ananya', 'collections-vikram'];

function toast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.style.display = 'block';
  clearTimeout(window._toastTimer);
  window._toastTimer = setTimeout(() => { el.style.display = 'none'; }, 3200);
}

function escapeHtml(s) {
  return String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
}

function shortJson(v) {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'object') {
    const s = JSON.stringify(v);
    return s.length > 52 ? s.slice(0, 49) + '...' : s;
  }
  return String(v);
}

function drawChart(svgId, points, key, threshold, color, unit) {
  const svg = document.getElementById(svgId);
  const w = 500, h = 150, padL = 38, padR = 10, padT = 10, padB = 22;
  const maxVal = Math.max(threshold * 1.4, ...points.map(p => p[key] || 0), 1);
  const cw = w - padL - padR;
  const ch = h - padT - padB;
  const y = (val) => padT + ch - (Math.min(val, maxVal) / maxVal) * ch;
  const x = (i) => points.length <= 1 ? padL + cw : padL + (i / (points.length - 1)) * cw;

  const threshY = y(threshold);
  const linePath = points.map((p, i) => (i === 0 ? 'M' : 'L') + x(i).toFixed(1) + ',' + y(p[key] || 0).toFixed(1)).join(' ');
  const areaPath = points.length
    ? linePath + ' L' + x(points.length - 1).toFixed(1) + ',' + (padT + ch) + ' L' + x(0).toFixed(1) + ',' + (padT + ch) + ' Z'
    : '';

  svg.innerHTML = \`
    <line x1="\${padL}" y1="\${padT}" x2="\${w - padR}" y2="\${padT}" stroke="#1f2937" stroke-width="1"/>
    <line x1="\${padL}" y1="\${(padT + ch / 2).toFixed(1)}" x2="\${w - padR}" y2="\${(padT + ch / 2).toFixed(1)}" stroke="#1f2937" stroke-width="1"/>
    <line x1="\${padL}" y1="\${padT + ch}" x2="\${w - padR}" y2="\${padT + ch}" stroke="#334155" stroke-width="1"/>
    <text x="2" y="\${padT + 8}" fill="#64748b" font-size="10">\${Math.round(maxVal)}\${unit}</text>
    <text x="2" y="\${padT + ch}" fill="#64748b" font-size="10">0\${unit}</text>
    <line x1="\${padL}" y1="\${threshY.toFixed(1)}" x2="\${w - padR}" y2="\${threshY.toFixed(1)}" stroke="#ef4444" stroke-dasharray="5,4" stroke-width="1.2"/>
    <text x="\${w - padR - 86}" y="\${Math.max(12, threshY - 4).toFixed(1)}" fill="#fca5a5" font-size="9.5">Alert: \${threshold}\${unit}</text>
    \${areaPath ? \`<path d="\${areaPath}" fill="\${color}" fill-opacity="0.16" />\` : ''}
    \${linePath ? \`<path d="\${linePath}" fill="none" stroke="\${color}" stroke-width="2.2" />\` : ''}
  \`;
}

async function refreshAll() {
  const res = await fetch('/api/dashboard-data');
  const data = await res.json();

  const s = data.metrics.windowStats;
  document.getElementById('kpiRps').textContent = s.rps.toFixed(2);
  document.getElementById('kpiTotalReqs').textContent = s.totalRequests;
  document.getElementById('kpiErrRate').textContent = s.errorRatePercent.toFixed(2) + '%';
  document.getElementById('kpiErrRate').style.color = s.errorRatePercent > 5 ? 'var(--red)' : 'var(--green)';
  document.getElementById('kpiErrCount').textContent = s.errors5xx;
  document.getElementById('kpiP95').textContent = s.p95LatencyMs.toFixed(0) + 'ms';
  document.getElementById('kpiP95').style.color = s.p95LatencyMs > 500 ? 'var(--amber)' : 'var(--text)';
  document.getElementById('kpiP50').textContent = s.p50LatencyMs.toFixed(0) + 'ms';
  document.getElementById('kpiAlerts').textContent = data.alerts.activeCount;
  document.getElementById('kpiAlerts').style.color = data.alerts.activeCount > 0 ? 'var(--red)' : 'var(--green)';
  document.getElementById('kpiLoans').textContent = data.portfolio.totalLoans;
  document.getElementById('kpiDisbursed').textContent = Number(data.portfolio.totalDisbursed).toLocaleString('en-IN');
  document.getElementById('repaidSummary').textContent = 'Repaid: ₹' + Number(data.portfolio.totalRepaid).toLocaleString('en-IN');
  document.getElementById('kpiAuditCount').textContent = data.auditIntegrity.totalEntries;
  document.getElementById('auditHeadHash').textContent = 'head: ' + (data.auditIntegrity.headHash || '—').slice(0, 16) + '...';

  const auditBadge = document.getElementById('auditBadge');
  if (data.auditIntegrity.valid) {
    auditBadge.className = 'pill ok';
    auditBadge.textContent = 'Audit Chain: INTACT (' + data.auditIntegrity.totalEntries + ')';
  } else {
    auditBadge.className = 'pill crit';
    auditBadge.textContent = 'Audit Chain: TAMPERED!';
  }

  document.getElementById('errChartLabel').textContent = s.errorRatePercent.toFixed(2) + '%';
  document.getElementById('latChartLabel').textContent = s.p95LatencyMs.toFixed(0) + 'ms';
  drawChart('errChart', data.metrics.timeSeries, 'errorRatePercent', 5, '#ef4444', '%');
  drawChart('latChart', data.metrics.timeSeries, 'p95LatencyMs', 500, '#f59e0b', 'ms');

  document.getElementById('alertEvalTime').textContent = 'evaluated ' + data.alerts.evaluatedAt.slice(11, 19) + 'Z';
  document.getElementById('alertGrid').innerHTML = data.alerts.rules.map(r => \`
    <div class="alert-card \${r.state}">
      <div class="alert-head">
        <span class="alert-name">\${r.alertname}</span>
        <span>
          <span class="pill">\${r.severity}</span>
          <span class="pill \${r.state === 'FIRING' ? 'crit' : r.state === 'PENDING' ? 'warn' : 'ok'}">\${r.state}</span>
        </span>
      </div>
      <div style="color:#cbd5e1;font-size:12px;">\${escapeHtml(r.description)}</div>
      <div class="promql">\${escapeHtml(r.promql)}</div>
      <details>
        <summary>View Runbook Steps (\${r.runbookUrl})</summary>
        <ol>\${r.runbookSteps.map(st => \`<li>\${escapeHtml(st)}</li>\`).join('')}</ol>
      </details>
    </div>
  \`).join('');

  document.getElementById('statusBar').innerHTML = Object.entries(data.portfolio.countsByStatus).map(([k, v]) => \`
    <div class="status-chip"><div class="label">\${k.replace('_',' ')}</div><div class="count">\${v}</div></div>
  \`).join('');

  document.getElementById('routeBody').innerHTML = data.metrics.routes.map(rt => \`
    <tr>
      <td class="mono">\${rt.method} \${escapeHtml(rt.route)}</td>
      <td class="mono">\${rt.total}</td>
      <td class="mono" style="color:\${rt.errors4xx ? 'var(--amber)' : 'var(--muted)'}">\${rt.errors4xx}</td>
      <td class="mono" style="color:\${rt.errors5xx ? 'var(--red)' : 'var(--muted)'}">\${rt.errors5xx}</td>
    </tr>
  \`).join('') || '<tr><td colspan="4" style="color:var(--muted)">No traffic recorded yet.</td></tr>';

  document.getElementById('auditBody').innerHTML = data.recentAudit.map(a => \`
    <tr>
      <td class="mono" style="white-space:nowrap;">\${a.timestamp.replace('T',' ').slice(0,19)}</td>
      <td><strong>\${escapeHtml(a.actor)}</strong><br><span style="color:var(--muted);font-size:10.5px">\${escapeHtml(a.actorRole)}</span></td>
      <td class="mono">\${escapeHtml(a.entityId)}</td>
      <td class="mono">\${escapeHtml(a.action)}<br><span style="color:var(--muted)">\${escapeHtml(a.field || '')}</span></td>
      <td class="mono" style="color:#fca5a5;">\${escapeHtml(shortJson(a.previousValue))}</td>
      <td class="mono" style="color:#86efac;">\${escapeHtml(shortJson(a.newValue))}</td>
      <td class="mono"><span class="log-req" onclick="filterByRequestId('\${escapeHtml(a.requestId || '')}')">\${escapeHtml((a.requestId || '—').slice(0,18))}</span></td>
    </tr>
  \`).join('') || '<tr><td colspan="7" style="color:var(--muted)">No audit entries yet.</td></tr>';

  await refreshLogs();
}

async function refreshLogs() {
  const reqId = document.getElementById('logReqFilter').value.trim();
  const level = document.getElementById('logLevelFilter').value;
  const params = new URLSearchParams({ limit: '40' });
  if (reqId) params.set('requestId', reqId);
  if (level) params.set('level', level);
  const res = await fetch('/api/logs?' + params.toString());
  const data = await res.json();
  document.getElementById('logStream').innerHTML = data.logs.map(l => \`
    <div class="log-line \${l.level}">\${escapeHtml(JSON.stringify(l))}</div>
  \`).join('') || '<div class="log-line" style="color:var(--muted)">No matching log entries.</div>';
}

function filterByRequestId(id) {
  if (!id) return;
  document.getElementById('logReqFilter').value = id;
  refreshLogs();
  toast('Filtered JSON logs by requestId: ' + id);
}

function clearLogFilters() {
  document.getElementById('logReqFilter').value = '';
  document.getElementById('logLevelFilter').value = '';
  refreshLogs();
}

async function createDemoLoan() {
  const sample = SHOP_SAMPLES[Math.floor(Math.random() * SHOP_SAMPLES.length)];
  const actor = ACTORS[Math.floor(Math.random() * ACTORS.length)];
  const res = await fetch('/api/loans', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-actor-id': actor, 'x-actor-role': 'loan_officer' },
    body: JSON.stringify(sample)
  });
  const data = await res.json();
  toast(res.ok ? \`Created \${data.loan.id} (\${sample.shopName}) by \${actor}\` : data.error);
  refreshAll();
}

async function advanceLatestLoan() {
  const listRes = await fetch('/api/loans');
  const { loans } = await listRes.json();
  const target = loans.find(l => NEXT_STATUS[l.status]);
  if (!target) return toast('All loans are already closed. Create a new demo loan first.');
  const next = NEXT_STATUS[target.status];
  const actor = ACTORS[Math.floor(Math.random() * ACTORS.length)];
  const res = await fetch('/api/loans/' + target.id + '/status', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', 'x-actor-id': actor, 'x-actor-role': 'underwriter' },
    body: JSON.stringify({ status: next, reason: 'Dashboard demo lifecycle transition' })
  });
  const data = await res.json();
  toast(res.ok ? \`\${target.id}: \${target.status} → \${next} (actor: \${actor})\` : data.error);
  refreshAll();
}

async function triggerErrors() {
  await fetch('/api/simulate/failure', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ count: 6 }) });
  for (let i = 0; i < 6; i++) await fetch('/api/loans');
  toast('Injected 6 x HTTP 500 errors — LendingHighErrorRate alert should FIRE!');
  refreshAll();
}

async function triggerLatency() {
  await fetch('/api/simulate/latency', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ delayMs: 650, count: 6 }) });
  for (let i = 0; i < 6; i++) await fetch('/api/loans');
  toast('Injected 650ms latency spike — LendingHighLatencyP95 alert should FIRE!');
  refreshAll();
}

async function resetFaults() {
  await fetch('/api/simulate/reset', { method: 'POST' });
  toast('Fault injection cleared.');
  refreshAll();
}

refreshAll();
setInterval(refreshAll, 3000);
</script>
</body>
</html>`;
}
