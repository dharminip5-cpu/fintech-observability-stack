import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const LOAN_STATUSES = [
  'pending',
  'under_review',
  'approved',
  'disbursed',
  'repaid',
  'rejected',
  'defaulted',
];

export const ALLOWED_TRANSITIONS = Object.freeze({
  pending: ['under_review', 'rejected'],
  under_review: ['approved', 'rejected'],
  approved: ['disbursed', 'rejected'],
  disbursed: ['repaid', 'defaulted'],
  repaid: [],
  rejected: [],
  defaulted: ['repaid'],
});

export class DomainError extends Error {
  constructor(message, statusCode = 400, code = 'DOMAIN_ERROR') {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

export class LendingStore {
  constructor({ filePath, auditLog, metrics }) {
    this.filePath = filePath;
    this.auditLog = auditLog;
    this.metrics = metrics;
    this.loans = new Map();
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    this._load();
    this._syncGauges();
  }

  _load() {
    if (!fs.existsSync(this.filePath)) return;
    const raw = fs.readFileSync(this.filePath, 'utf8').trim();
    if (!raw) return;
    const list = JSON.parse(raw);
    for (const loan of list) {
      this.loans.set(loan.id, loan);
    }
  }

  _persist() {
    const tmpPath = `${this.filePath}.tmp`;
    const data = JSON.stringify([...this.loans.values()], null, 2);
    fs.writeFileSync(tmpPath, data, 'utf8');
    fs.renameSync(tmpPath, this.filePath);
    this._syncGauges();
  }

  _syncGauges() {
    if (!this.metrics) return;
    const counts = Object.fromEntries(LOAN_STATUSES.map((s) => [s, 0]));
    for (const loan of this.loans.values()) {
      counts[loan.status] = (counts[loan.status] || 0) + 1;
    }
    this.metrics.setLoanStatusCounts(counts);
  }

  listLoans({ status, shopName } = {}) {
    let items = [...this.loans.values()];
    if (status) items = items.filter((l) => l.status === status);
    if (shopName) {
      const q = shopName.toLowerCase();
      items = items.filter((l) => l.shopName.toLowerCase().includes(q));
    }
    return items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  getLoan(id) {
    return this.loans.get(id) || null;
  }

  createLoan(input, { actor, actorRole = 'loan_officer', requestId }) {
    const shopName = String(input.shopName || '').trim();
    const ownerName = String(input.ownerName || '').trim();
    const amount = Number(input.amount);
    const interestRate = input.interestRate !== undefined ? Number(input.interestRate) : 14.5;
    const tenureMonths = input.tenureMonths !== undefined ? Number(input.tenureMonths) : 6;
    const purpose = String(input.purpose || 'working_capital').trim();

    if (!shopName || !ownerName) {
      throw new DomainError('shopName and ownerName are required.', 400, 'VALIDATION_ERROR');
    }
    if (!Number.isFinite(amount) || amount < 500 || amount > 500000) {
      throw new DomainError('amount must be between 500 and 500000.', 400, 'VALIDATION_ERROR');
    }
    if (!Number.isFinite(interestRate) || interestRate < 0 || interestRate > 60) {
      throw new DomainError('interestRate must be between 0 and 60.', 400, 'VALIDATION_ERROR');
    }
    if (!Number.isInteger(tenureMonths) || tenureMonths < 1 || tenureMonths > 36) {
      throw new DomainError('tenureMonths must be an integer between 1 and 36.', 400, 'VALIDATION_ERROR');
    }

    const now = new Date().toISOString();
    const id = `LN-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    const loan = {
      id,
      shopName,
      ownerName,
      amount,
      outstandingBalance: amount,
      interestRate,
      tenureMonths,
      purpose,
      status: 'pending',
      repayments: [],
      createdAt: now,
      updatedAt: now,
      createdBy: actor,
      updatedBy: actor,
    };

    this.loans.set(id, loan);
    this._persist();

    const audit = this.auditLog.record({
      actor,
      actorRole,
      action: 'LOAN_CREATED',
      entityType: 'loan',
      entityId: id,
      field: 'loan',
      previousValue: null,
      newValue: {
        shopName,
        ownerName,
        amount,
        interestRate,
        tenureMonths,
        purpose,
        status: 'pending',
      },
      reason: input.reason || 'New micro-loan application submitted',
      requestId,
    });

    this.metrics?.incStateChange({
      entity: 'loan',
      action: 'LOAN_CREATED',
      fromStatus: 'none',
      toStatus: 'pending',
    });

    return { loan, audit };
  }

  transitionStatus(id, { status: newStatus, reason = '' }, { actor, actorRole = 'underwriter', requestId }) {
    const loan = this.loans.get(id);
    if (!loan) throw new DomainError(`Loan ${id} not found.`, 404, 'NOT_FOUND');

    if (!LOAN_STATUSES.includes(newStatus)) {
      throw new DomainError(`Invalid status "${newStatus}".`, 400, 'INVALID_STATUS');
    }

    const prevStatus = loan.status;
    if (prevStatus === newStatus) {
      throw new DomainError(`Loan ${id} is already in status "${prevStatus}".`, 409, 'NO_STATE_CHANGE');
    }

    const allowed = ALLOWED_TRANSITIONS[prevStatus] || [];
    if (!allowed.includes(newStatus)) {
      throw new DomainError(
        `Invalid transition from "${prevStatus}" to "${newStatus}". Allowed: ${allowed.join(', ') || 'none'}.`,
        409,
        'INVALID_TRANSITION'
      );
    }

    loan.status = newStatus;
    loan.updatedAt = new Date().toISOString();
    loan.updatedBy = actor;
    this._persist();

    const audit = this.auditLog.record({
      actor,
      actorRole,
      action: 'LOAN_STATUS_CHANGED',
      entityType: 'loan',
      entityId: id,
      field: 'status',
      previousValue: prevStatus,
      newValue: newStatus,
      reason: reason || `Transitioned loan from ${prevStatus} to ${newStatus}`,
      requestId,
    });

    this.metrics?.incStateChange({
      entity: 'loan',
      action: 'LOAN_STATUS_CHANGED',
      fromStatus: prevStatus,
      toStatus: newStatus,
    });

    if (newStatus === 'disbursed') {
      this.metrics?.incDisbursedAmount(loan.amount);
    }

    return { loan, audit };
  }

  updateTerms(id, patch, { actor, actorRole = 'underwriter', requestId }) {
    const loan = this.loans.get(id);
    if (!loan) throw new DomainError(`Loan ${id} not found.`, 404, 'NOT_FOUND');

    if (['repaid', 'rejected'].includes(loan.status)) {
      throw new DomainError(`Cannot modify terms for a ${loan.status} loan.`, 409, 'LOAN_LOCKED');
    }

    const editable = ['amount', 'interestRate', 'tenureMonths', 'purpose'];
    const previousValues = {};
    const newValues = {};

    for (const field of editable) {
      if (patch[field] === undefined) continue;
      let val = patch[field];
      if (field === 'amount') {
        val = Number(val);
        if (!Number.isFinite(val) || val < 500 || val > 500000) {
          throw new DomainError('amount must be between 500 and 500000.', 400, 'VALIDATION_ERROR');
        }
      } else if (field === 'interestRate') {
        val = Number(val);
        if (!Number.isFinite(val) || val < 0 || val > 60) {
          throw new DomainError('interestRate must be between 0 and 60.', 400, 'VALIDATION_ERROR');
        }
      } else if (field === 'tenureMonths') {
        val = Number(val);
        if (!Number.isInteger(val) || val < 1 || val > 36) {
          throw new DomainError('tenureMonths must be an integer between 1 and 36.', 400, 'VALIDATION_ERROR');
        }
      } else {
        val = String(val).trim();
      }

      if (loan[field] !== val) {
        previousValues[field] = loan[field];
        newValues[field] = val;
      }
    }

    if (Object.keys(newValues).length === 0) {
      throw new DomainError('No changed fields provided.', 400, 'NO_STATE_CHANGE');
    }

    const audits = [];
    for (const field of Object.keys(newValues)) {
      if (field === 'amount') {
        const delta = newValues.amount - loan.amount;
        loan.outstandingBalance = Math.max(0, Number((loan.outstandingBalance + delta).toFixed(2)));
      }
      loan[field] = newValues[field];
      audits.push(
        this.auditLog.record({
          actor,
          actorRole,
          action: 'LOAN_TERMS_UPDATED',
          entityType: 'loan',
          entityId: id,
          field,
          previousValue: previousValues[field],
          newValue: newValues[field],
          reason: patch.reason || `Updated ${field}`,
          requestId,
        })
      );
    }

    loan.updatedAt = new Date().toISOString();
    loan.updatedBy = actor;
    this._persist();

    this.metrics?.incStateChange({
      entity: 'loan',
      action: 'LOAN_TERMS_UPDATED',
      fromStatus: loan.status,
      toStatus: loan.status,
    });

    return { loan, audits };
  }

  recordRepayment(id, { amount, reference = '', reason = '' }, { actor, actorRole = 'collections', requestId }) {
    const loan = this.loans.get(id);
    if (!loan) throw new DomainError(`Loan ${id} not found.`, 404, 'NOT_FOUND');

    if (!['disbursed', 'defaulted'].includes(loan.status)) {
      throw new DomainError(
        `Repayments can only be recorded for disbursed or defaulted loans (current: ${loan.status}).`,
        409,
        'INVALID_STATUS'
      );
    }

    const paidAmount = Number(amount);
    if (!Number.isFinite(paidAmount) || paidAmount <= 0) {
      throw new DomainError('Repayment amount must be positive.', 400, 'VALIDATION_ERROR');
    }

    const prevBalance = loan.outstandingBalance;
    const prevStatus = loan.status;
    const nextBalance = Math.max(0, Number((prevBalance - paidAmount).toFixed(2)));
    const repayment = {
      repaymentId: `REP-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
      amount: paidAmount,
      reference: String(reference || `TXN-${Date.now()}`),
      paidAt: new Date().toISOString(),
      recordedBy: actor,
    };

    loan.repayments.push(repayment);
    loan.outstandingBalance = nextBalance;
    loan.updatedAt = repayment.paidAt;
    loan.updatedBy = actor;

    const audits = [];
    audits.push(
      this.auditLog.record({
        actor,
        actorRole,
        action: 'REPAYMENT_RECORDED',
        entityType: 'loan',
        entityId: id,
        field: 'outstandingBalance',
        previousValue: prevBalance,
        newValue: nextBalance,
        reason: reason || `Repayment ${repayment.repaymentId} of ${paidAmount}`,
        requestId,
      })
    );

    if (nextBalance === 0) {
      loan.status = 'repaid';
      audits.push(
        this.auditLog.record({
          actor,
          actorRole,
          action: 'LOAN_STATUS_CHANGED',
          entityType: 'loan',
          entityId: id,
          field: 'status',
          previousValue: prevStatus,
          newValue: 'repaid',
          reason: `Auto-closed loan after full repayment (${repayment.repaymentId})`,
          requestId,
        })
      );
      this.metrics?.incStateChange({
        entity: 'loan',
        action: 'LOAN_STATUS_CHANGED',
        fromStatus: prevStatus,
        toStatus: 'repaid',
      });
    }

    this._persist();
    this.metrics?.incRepaymentAmount(paidAmount);

    return { loan, repayment, audits };
  }

  getPortfolioSummary() {
    const counts = Object.fromEntries(LOAN_STATUSES.map((s) => [s, 0]));
    let totalRequested = 0;
    let totalDisbursed = 0;
    let totalOutstanding = 0;
    let totalRepaid = 0;

    for (const loan of this.loans.values()) {
      counts[loan.status] = (counts[loan.status] || 0) + 1;
      totalRequested += loan.amount;
      if (['disbursed', 'repaid', 'defaulted'].includes(loan.status)) {
        totalDisbursed += loan.amount;
        totalOutstanding += loan.outstandingBalance;
      }
      for (const r of loan.repayments) {
        totalRepaid += r.amount;
      }
    }

    return {
      totalLoans: this.loans.size,
      countsByStatus: counts,
      totalRequested: Number(totalRequested.toFixed(2)),
      totalDisbursed: Number(totalDisbursed.toFixed(2)),
      totalOutstanding: Number(totalOutstanding.toFixed(2)),
      totalRepaid: Number(totalRepaid.toFixed(2)),
    };
  }
}
