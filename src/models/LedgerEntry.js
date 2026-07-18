const mongoose = require('mongoose');

const ledgerEntrySchema = new mongoose.Schema(
  {
    userId: { type: String, required: true, index: true },

    type: {
      type: String,
      enum: [
        'ADVANCE_PAYOUT',       // advance paid on a pending sale (+)
        'RECONCILIATION_APPROVED', // remaining amount on approval (+)
        'RECONCILIATION_REJECTED', // clawback of unearned advance (-)
        'WITHDRAWAL',           // user withdraws money (-)
        'WITHDRAWAL_REVERSAL',  // failed/cancelled/rejected payout credited back (+)
      ],
      required: true,
    },

    amount: { type: Number, required: true }, // signed: positive = credit, negative = debit

    // Reference to the source of this entry (for traceability)
    saleId: { type: mongoose.Schema.Types.ObjectId, ref: 'Sale', default: null },
    withdrawalId: { type: mongoose.Schema.Types.ObjectId, ref: 'Withdrawal', default: null },

    balanceAfter: { type: Number, required: true }, // snapshot of balance after this entry

    description: { type: String },
  },
  { timestamps: true }
);

module.exports = mongoose.model('LedgerEntry', ledgerEntrySchema);