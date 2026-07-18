const mongoose = require('mongoose');
const User = require('../models/User');
const Withdrawal = require('../models/Withdrawal');
const LedgerEntry = require('../models/LedgerEntry');
const { creditUser, round2 } = require('./saleService');

const WITHDRAWAL_COOLDOWN_MS = 24 * 60 * 60 * 1000; // 24 hours

/**
 * Initiates a withdrawal for a user.
 * Enforces: 24h cooldown, sufficient balance.
 * Deducts balance immediately (money is "locked" the moment withdrawal starts).
 */
async function initiateWithdrawal(userId, amount) {
  if (amount <= 0) throw new Error('Withdrawal amount must be positive');

  const user = await User.findOne({ userId });
  if (!user) throw new Error('User not found');

  // 24-hour cooldown check
  if (user.lastWithdrawalAt) {
    const elapsed = Date.now() - user.lastWithdrawalAt.getTime();
    if (elapsed < WITHDRAWAL_COOLDOWN_MS) {
      const hoursLeft = ((WITHDRAWAL_COOLDOWN_MS - elapsed) / (1000 * 60 * 60)).toFixed(1);
      throw new Error(`Withdrawal not allowed yet. Try again in ${hoursLeft} hours.`);
    }
  }

  if (user.withdrawableBalance < amount) {
    throw new Error('Insufficient balance');
  }

  // Atomic: deduct balance AND set lastWithdrawalAt only if balance is still sufficient
  const updatedUser = await User.findOneAndUpdate(
    { userId, withdrawableBalance: { $gte: amount } }, // guard against race conditions
    {
      $inc: { withdrawableBalance: -amount },
      $set: { lastWithdrawalAt: new Date() },
    },
    { new: true }
  );

  if (!updatedUser) {
    throw new Error('Insufficient balance (concurrent withdrawal in progress)');
  }

  const withdrawal = await Withdrawal.create({
    userId,
    amount,
    status: 'initiated',
  });

  await LedgerEntry.create({
    userId,
    type: 'WITHDRAWAL',
    amount: -amount,
    withdrawalId: withdrawal._id,
    balanceAfter: updatedUser.withdrawableBalance,
    description: `Withdrawal initiated: ${withdrawal._id}`,
  });

  return withdrawal;
}

/**
 * Resolves a withdrawal as successful (called by whatever confirms
 * the external payout actually went through, e.g. a payment gateway webhook).
 */
async function markWithdrawalSuccess(withdrawalId) {
  const withdrawal = await Withdrawal.findOneAndUpdate(
    { _id: withdrawalId, status: 'initiated' }, // idempotency guard
    { $set: { status: 'success', resolvedAt: new Date() } },
    { new: true }
  );

  if (!withdrawal) {
    return { skipped: true, reason: 'Withdrawal not in initiated state' };
  }

  return { skipped: false, withdrawal };
}

/**
 * Question 2: Failed Payout Recovery.
 * Marks a withdrawal as failed/cancelled/rejected and credits the amount
 * back to the user's withdrawable balance. Idempotent via the `reversed` flag.
 *
 * Also resets lastWithdrawalAt to null so the user can immediately retry —
 * this is a deliberate design decision: it's the SAME money being recovered,
 * not a new withdrawal, so it shouldn't be subject to a fresh 24h lock.
 */
async function markWithdrawalFailed(withdrawalId, newStatus, reason = '') {
  if (!['failed', 'cancelled', 'rejected'].includes(newStatus)) {
    throw new Error('Invalid status for failure recovery');
  }

  // Atomic guard: only process if not already reversed
  const withdrawal = await Withdrawal.findOneAndUpdate(
    { _id: withdrawalId, reversed: false },
    {
      $set: {
        status: newStatus,
        resolvedAt: new Date(),
        reversed: true,
        failureReason: reason,
      },
    },
    { new: true }
  );

  if (!withdrawal) {
    return { skipped: true, reason: 'Withdrawal already reversed or not found' };
  }

  // Credit the amount back
  const user = await creditUser(
    withdrawal.userId,
    withdrawal.amount,
    'WITHDRAWAL_REVERSAL',
    null,
    withdrawal._id,
    `Reversal of ${newStatus} withdrawal ${withdrawal._id}`
  );

  // Store which ledger entry did the reversal, for traceability
  const lastEntry = await LedgerEntry.findOne({ withdrawalId: withdrawal._id, type: 'WITHDRAWAL_REVERSAL' }).sort({ createdAt: -1 });
  withdrawal.reversalLedgerEntryId = lastEntry?._id || null;
  await withdrawal.save();

  // Reset the cooldown so the user can retry immediately
  await User.findOneAndUpdate({ userId: withdrawal.userId }, { $set: { lastWithdrawalAt: null } });

  return { skipped: false, withdrawal, newBalance: user.withdrawableBalance };
}

module.exports = {
  initiateWithdrawal,
  markWithdrawalSuccess,
  markWithdrawalFailed,
};