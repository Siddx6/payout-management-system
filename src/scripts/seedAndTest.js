require('dotenv').config();
const mongoose = require('mongoose');
const connectDB = require('../config/db');
const User = require('../models/User');
const Sale = require('../models/Sale');
const LedgerEntry = require('../models/LedgerEntry');
const saleService = require('../services/saleService');

async function run() {
  await connectDB();

  // Clean slate for repeatable runs
  await User.deleteMany({ userId: 'john_doe' });
  await Sale.deleteMany({ userId: 'john_doe' });
  await LedgerEntry.deleteMany({ userId: 'john_doe' });

  // Create user
  const user = await User.create({
    userId: 'john_doe',
    name: 'John Doe',
    email: 'john_doe@example.com',
  });
  console.log('Created user:', user.userId);

  // Create 3 pending sales, each earning 40 (matches PDF example)
  const sales = await Sale.insertMany([
    { userId: 'john_doe', brand: 'brand_1', earning: 40 },
    { userId: 'john_doe', brand: 'brand_1', earning: 40 },
    { userId: 'john_doe', brand: 'brand_1', earning: 40 },
  ]);
  console.log(`Created ${sales.length} pending sales, each earning 40`);

  // Run advance payout job
  console.log('\n--- Running advance payout job ---');
  const advanceResults = await saleService.runAdvancePayoutJob();
  advanceResults.forEach((r) =>
    console.log(`Sale ${r.saleId}: advance=${r.advanceAmount}, balance=${r.newBalance}`)
  );

  let user2 = await User.findOne({ userId: 'john_doe' });
  console.log(`Total after advances (expected 12): ${user2.withdrawableBalance}`);

  // Reconcile: sale[0] rejected, sale[1] approved, sale[2] approved (matches PDF example)
  console.log('\n--- Reconciling sales ---');
  const reconcileResults = await saleService.reconcileSalesBulk([
    { saleId: sales[0]._id, status: 'rejected' },
    { saleId: sales[1]._id, status: 'approved' },
    { saleId: sales[2]._id, status: 'approved' },
  ]);
  reconcileResults.forEach((r) =>
    console.log(`Sale ${r.saleId}: status=${r.status}, adjustment=${r.finalAdjustment}, balance=${r.newBalance}`)
  );

  const finalUser = await User.findOne({ userId: 'john_doe' });
  const sumOfAdjustments = reconcileResults.reduce((sum, r) => sum + r.finalAdjustment, 0);

  console.log(`\nFinal withdrawable balance (total ever earned, expected 80): ${finalUser.withdrawableBalance}`);
  console.log(`Sum of reconciliation adjustments (matches PDF's "Total Final Payout", expected 68): ${sumOfAdjustments}`);

  if (finalUser.withdrawableBalance === 80 && sumOfAdjustments === 68) {
    console.log('✅ MATCHES PDF EXAMPLE');
  } else {
    console.log('❌ MISMATCH');
  }

  // Print full ledger for traceability
  console.log('\n--- Ledger entries ---');
  const ledger = await LedgerEntry.find({ userId: 'john_doe' }).sort({ createdAt: 1 });
  ledger.forEach((e) =>
    console.log(`${e.type}: ${e.amount >= 0 ? '+' : ''}${e.amount} → balance ${e.balanceAfter}`)
  );

  await mongoose.disconnect();
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});