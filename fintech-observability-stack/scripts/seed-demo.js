import path from 'node:path';
import { AuditLog } from '../src/audit.js';
import { loadConfig, loadDotEnv } from '../src/config.js';
import { MetricsRegistry } from '../src/metrics.js';
import { LendingStore } from '../src/store.js';

loadDotEnv();
const config = loadConfig();

const auditLog = new AuditLog({
  filePath: path.join(config.dataDir, 'audit.jsonl'),
  hmacSecret: config.auditHmacSecret,
});
const metrics = new MetricsRegistry();
const store = new LendingStore({
  filePath: path.join(config.dataDir, 'loans.json'),
  auditLog,
  metrics,
});

if (store.listLoans().length > 0) {
  console.log(`Seed skipped: ${store.listLoans().length} loans already exist in ${config.dataDir}`);
  process.exit(0);
}

const seedLoans = [
  {
    shopName: 'Shree Ganesh Kirana',
    ownerName: 'Ramesh Patel',
    amount: 45000,
    interestRate: 14,
    tenureMonths: 6,
    purpose: 'festival_inventory',
    steps: [
      { type: 'status', status: 'under_review', actor: 'ops-priya', role: 'loan_officer', reason: 'KYC and GST verified' },
      { type: 'terms', interestRate: 13.5, actor: 'underwriter-raj', role: 'underwriter', reason: 'Repeat borrower discount' },
      { type: 'status', status: 'approved', actor: 'underwriter-raj', role: 'underwriter', reason: 'Cashflow ratio 1.8x' },
      { type: 'status', status: 'disbursed', actor: 'treasury-neha', role: 'treasury', reason: 'NEFT UTR-20261222-001' },
      { type: 'repay', amount: 15000, actor: 'collections-vikram', role: 'collections', reference: 'UPI-99281721', reason: 'Installment #1' },
    ],
  },
  {
    shopName: 'Meera Tailoring Studio',
    ownerName: 'Meera Nair',
    amount: 25000,
    interestRate: 15,
    tenureMonths: 4,
    purpose: 'sewing_machine',
    steps: [
      { type: 'status', status: 'under_review', actor: 'ops-priya', role: 'loan_officer', reason: 'Shop visit completed' },
      { type: 'status', status: 'approved', actor: 'underwriter-raj', role: 'underwriter', reason: 'Low leverage profile' },
      { type: 'status', status: 'disbursed', actor: 'treasury-neha', role: 'treasury', reason: 'IMPS transfer completed' },
      { type: 'repay', amount: 25000, actor: 'collections-vikram', role: 'collections', reference: 'UPI-99281888', reason: 'Early full settlement' },
    ],
  },
  {
    shopName: 'Asha Medical Store',
    ownerName: 'Deepak Verma',
    amount: 80000,
    interestRate: 13.8,
    tenureMonths: 9,
    purpose: 'cold_storage_fridge',
    steps: [
      { type: 'status', status: 'under_review', actor: 'ops-kavita', role: 'loan_officer', reason: 'Drug license verified' },
      { type: 'status', status: 'approved', actor: 'underwriter-raj', role: 'underwriter', reason: 'Approved under priority SME tier' },
    ],
  },
  {
    shopName: 'Fresh Bite Bakery',
    ownerName: 'Imran Khan',
    amount: 35000,
    interestRate: 15.5,
    tenureMonths: 6,
    purpose: 'deck_oven',
    steps: [
      { type: 'status', status: 'under_review', actor: 'ops-kavita', role: 'loan_officer', reason: 'Bank statement uploaded' },
    ],
  },
  {
    shopName: 'Kaveri Mobile Repair',
    ownerName: 'Arjun Shetty',
    amount: 18000,
    interestRate: 16,
    tenureMonths: 3,
    purpose: 'spare_parts',
    steps: [
      { type: 'status', status: 'rejected', actor: 'underwriter-raj', role: 'underwriter', reason: 'Active overdue account on bureau pull' },
    ],
  },
];

let idx = 1;
for (const s of seedLoans) {
  const { loan } = store.createLoan(
    {
      shopName: s.shopName,
      ownerName: s.ownerName,
      amount: s.amount,
      interestRate: s.interestRate,
      tenureMonths: s.tenureMonths,
      purpose: s.purpose,
    },
    { actor: 'ops-priya', actorRole: 'loan_officer', requestId: `req_seed_${String(idx++).padStart(3, '0')}` }
  );

  for (const step of s.steps) {
    const requestId = `req_seed_${String(idx++).padStart(3, '0')}`;
    if (step.type === 'status') {
      store.transitionStatus(loan.id, { status: step.status, reason: step.reason }, { actor: step.actor, actorRole: step.role, requestId });
    } else if (step.type === 'terms') {
      store.updateTerms(loan.id, { interestRate: step.interestRate, reason: step.reason }, { actor: step.actor, actorRole: step.role, requestId });
    } else if (step.type === 'repay') {
      store.recordRepayment(loan.id, { amount: step.amount, reference: step.reference, reason: step.reason }, { actor: step.actor, actorRole: step.role, requestId });
    }
  }
}

const integrity = auditLog.verifyIntegrity();
console.log(`Seeded ${store.listLoans().length} micro-loans and ${integrity.totalEntries} tamper-evident audit entries.`);
console.log(`Audit chain integrity: ${integrity.valid ? 'INTACT' : 'BROKEN'} (head=${integrity.headHash.slice(0, 16)}...)`);
