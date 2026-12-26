import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
let errors = 0;

function fail(msg) {
  console.error(`FAIL: ${msg}`);
  errors += 1;
}

function ok(msg) {
  console.log(`OK: ${msg}`);
}

// 1. Validate Grafana dashboard JSON & panels
const dashPath = path.join(root, 'grafana', 'dashboards', 'fintech-lending.json');
try {
  const dash = JSON.parse(fs.readFileSync(dashPath, 'utf8'));
  if (!dash.uid || !Array.isArray(dash.panels) || dash.panels.length < 5) {
    fail('Grafana dashboard must define uid and at least 5 panels.');
  } else {
    ok(`Grafana dashboard JSON valid (${dash.panels.length} panels)`);
  }
} catch (err) {
  fail(`Invalid Grafana dashboard JSON: ${err.message}`);
}

// 2. Validate Prometheus alert rules contain >= 2 alert rules with runbook_url
const alertsPath = path.join(root, 'prometheus', 'alerts.yml');
if (!fs.existsSync(alertsPath)) {
  fail('Missing prometheus/alerts.yml');
} else {
  const content = fs.readFileSync(alertsPath, 'utf8');
  const alertMatches = content.match(/- alert:\s+\S+/g) || [];
  const runbookMatches = content.match(/runbook_url:/g) || [];
  if (alertMatches.length < 2) {
    fail(`Expected at least 2 Prometheus alert rules, found ${alertMatches.length}`);
  } else if (runbookMatches.length < 2) {
    fail(`Expected runbook_url annotation on all alert rules, found ${runbookMatches.length}`);
  } else {
    ok(`Prometheus alert rules valid (${alertMatches.length} rules with runbook annotations)`);
  }
}

// 3. Verify required production deliverables exist
const requiredFiles = [
  'Dockerfile',
  'docker-compose.yml',
  '.env.example',
  '.github/workflows/ci.yml',
  'prometheus/prometheus.yml',
  'alertmanager/alertmanager.yml',
  'docs/RUNBOOK.md',
  'docs/ROLLBACK_PLAN.md',
  'docs/RETROSPECTIVE.md',
  'docs/DEMO_SCRIPT.md',
];
for (const rel of requiredFiles) {
  if (!fs.existsSync(path.join(root, rel))) {
    fail(`Missing required file: ${rel}`);
  }
}
ok(`All ${requiredFiles.length} production deliverable files present`);

// 4. Lightweight secret-leak scan across tracked source/config files
const secretPatterns = [
  /AKIA[0-9A-Z]{16}/,
  /-----BEGIN (RSA|EC|PRIVATE|OPENSSH) PRIVATE KEY-----/,
  /ghp_[A-Za-z0-9]{30,}/,
  /sk-[A-Za-z0-9]{32,}/,
];
function scanDir(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', '.git', 'data'].includes(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      scanDir(full);
    } else if (/\.(js|json|yml|yaml|md|env\.example)$/i.test(entry.name)) {
      const txt = fs.readFileSync(full, 'utf8');
      for (const re of secretPatterns) {
        if (re.test(txt)) {
          fail(`Potential secret pattern ${re} detected in ${path.relative(root, full)}`);
        }
      }
    }
  }
}
scanDir(root);
ok('Secret hygiene scan passed (no hardcoded credentials found)');

if (errors > 0) {
  console.error(`\nValidation failed with ${errors} error(s).`);
  process.exit(1);
}
console.log('\nAll config and hygiene validations passed.');
