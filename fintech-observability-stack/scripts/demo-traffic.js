const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:3000';
const mode = process.argv[2] || 'normal';

async function hit(path, opts = {}) {
  const res = await fetch(`${baseUrl}${path}`, opts);
  return { status: res.status, requestId: res.headers.get('x-request-id') };
}

async function main() {
  console.log(`Sending "${mode}" traffic to ${baseUrl}...`);
  if (mode === 'error-spike') {
    await hit('/api/simulate/failure', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ count: 6 }),
    });
  } else if (mode === 'latency-spike') {
    await hit('/api/simulate/latency', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ delayMs: 650, count: 6 }),
    });
  } else if (mode === 'reset') {
    await hit('/api/simulate/reset', { method: 'POST' });
    console.log('Fault injection reset.');
    return;
  }

  for (let i = 0; i < 8; i += 1) {
    const r = await hit('/api/loans', { headers: { 'x-request-id': `req_demo_${mode}_${i}` } });
    console.log(`  [${i + 1}] GET /api/loans -> ${r.status} (requestId=${r.requestId})`);
  }

  const alertRes = await fetch(`${baseUrl}/api/alerts`);
  const alerts = await alertRes.json();
  console.log('\nLive alert evaluation:');
  for (const rule of alerts.rules) {
    console.log(`  - ${rule.alertname}: ${rule.state} (${rule.currentValue}${rule.unit} vs threshold ${rule.thresholdValue}${rule.unit})`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
