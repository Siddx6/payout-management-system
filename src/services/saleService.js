const mongoose = require('mongoose');
const Sale = require('../models/Sale');
const User = require('../models/User');
const LedgerEntry = require('../models/LedgerEntry');

const ADVANCE_PERCENTAGE = 0.10;

/**
 * Pays advance payout for ALL eligible pending sales across all users.
 * Safe to run multiple times / concurrently — each sale can only be
 * advanced once, enforced atomically at the DB level.
 */
async function runAdvancePayoutJob() {
  const eligibleSales = await Sale.find({
    status: 'pending',
    advancePaid: false,
  });

  const results = [];

  for (const sale of eligibleSales) {
    const result = await payAdvanceForSale(sale._id);
    results.push(result);
  }

  return results;
}

/**
 * Pays advance for a single sale. Idempotent: if called twice for the
 * same sale (even concurrently), only the first call succeeds.
 */
async function payAdvanceForSale(saleId) {
  const advanceAmount = null; // computed after atomic fetch below

  // ATOMIC step: flip advancePaid to true ONLY if it's currently false.
  // This is the actual concurrency guard — not a read-then-write.
  const sale = await Sale.findOne({ _id: saleId });
  if (!sale) throw new Error('Sale not found');

  if (sale.status !== 'pending') {
    return { saleId, skipped: true, reason: 'Sale is not pending' };
  }

  const computedAdvance = round2(sale.earning * ADVANCE_PERCENTAGE);

  const updatedSale = await Sale.findOneAndUpdate(
    { _id: saleId, advancePaid: false, status: 'pending' }, // guard in the filter itself
    {
      $set: {
        advancePaid: true,
        advanceAmount: computedAdvance,
        advancePaidAt: new Date(),
      },
    },
    { new: true }
  );

  if (!updatedSale) {
    // Someone else already paid it (race lost) — safe no-op
    return { saleId, skipped: true, reason: 'Advance already paid' };
  }

  // Credit user's withdrawable balance + write ledger entry
  const user = await creditUser(
    updatedSale.userId,
    computedAdvance,
    'ADVANCE_PAYOUT',
    updatedSale._id,
    null,
    `Advance payout (10%) for sale ${updatedSale._id}`
  );

  return { saleId, skipped: false, advanceAmount: computedAdvance, newBalance: user.withdrawableBalance };
}

/**
 * Helper: atomically credits/debits a user's balance and writes a ledger entry.
 * amount can be positive (credit) or negative (debit).
 */
async function creditUser(userId, amount, type, saleId = null, withdrawalId = null, description = '') {
  const user = await User.findOneAndUpdate(
    { userId },
    { $inc: { withdrawableBalance: amount } },
    { new: true, upsert: false }
  );

  if (!user) throw new Error(`User ${userId} not found`);

  await LedgerEntry.create({
    userId,
    type,
    amount,
    saleId,
    withdrawalId,
    balanceAfter: user.withdrawableBalance,
    description,
  });

  return user;
}

function round2(num) {
  return Math.round(num * 100) / 100;
}

/**
 * Reconciles a sale: admin sets it to 'approved' or 'rejected'.
 * Idempotent: a sale can only be reconciled once.
 *
 * Approved: user gets (earning - advancePaid) more.
 * Rejected: user loses the advance they already received (negative adjustment).
 */
async function reconcileSale(saleId, newStatus) {
  if (!['approved', 'rejected'].includes(newStatus)) {
    throw new Error('Invalid reconciliation status. Must be "approved" or "rejected".');
  }

  const sale = await Sale.findOne({ _id: saleId });
  if (!sale) throw new Error('Sale not found');

  if (sale.status !== 'pending') {
    // Already reconciled — safe no-op, same idempotency pattern as advance payout
    return { saleId, skipped: true, reason: `Sale already ${sale.status}` };
  }

  // Compute the adjustment BEFORE flipping status
  const advanceAlreadyPaid = sale.advancePaid ? sale.advanceAmount : 0;
  let finalAdjustment;

  if (newStatus === 'approved') {
    // User gets remaining earning minus whatever advance they already took
    finalAdjustment = round2(sale.earning - advanceAlreadyPaid);
  } else {
    // Rejected: claw back the unearned advance (0 if no advance was ever paid)
    finalAdjustment = round2(-advanceAlreadyPaid);
  }

  // ATOMIC guard: only update if still pending (same race-safety pattern as advance payout)
  const updatedSale = await Sale.findOneAndUpdate(
    { _id: saleId, status: 'pending' },
    {
      $set: {
        status: newStatus,
        reconciledAt: new Date(),
        finalAdjustment,
      },
    },
    { new: true }
  );

  if (!updatedSale) {
    return { saleId, skipped: true, reason: 'Sale was reconciled concurrently' };
  }

  // Apply the adjustment to the user's balance (skip ledger entry if adjustment is 0)
  let user = await User.findOne({ userId: updatedSale.userId });

  if (finalAdjustment !== 0) {
    const ledgerType = newStatus === 'approved' ? 'RECONCILIATION_APPROVED' : 'RECONCILIATION_REJECTED';
    user = await creditUser(
      updatedSale.userId,
      finalAdjustment,
      ledgerType,
      updatedSale._id,
      null,
      `Final payout adjustment (${newStatus}) for sale ${updatedSale._id}`
    );
  }

  return {
    saleId,
    skipped: false,
    status: newStatus,
    finalAdjustment,
    newBalance: user.withdrawableBalance,
  };
}

/**
 * Bulk reconciliation — takes an array of { saleId, status } and processes each.
 * Useful for matching the PDF's example (3 sales reconciled together).
 */
async function reconcileSalesBulk(reconciliations) {
  const results = [];
  for (const { saleId, status } of reconciliations) {
    results.push(await reconcileSale(saleId, status));
  }
  return results;
}

module.exports = {
  runAdvancePayoutJob,
  payAdvanceForSale,
  reconcileSale,
  reconcileSalesBulk,
  creditUser,
  round2,
};