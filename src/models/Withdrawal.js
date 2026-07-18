const mongoose = require('mongoose');

const withdrawalSchema = new mongoose.Schema(
  {
    userId: { type: String, required: true, index: true },
    amount: { type: Number, required: true, min: 0 },

    status: {
      type: String,
      enum: ['initiated', 'success', 'failed', 'cancelled', 'rejected'],
      default: 'initiated',
      required: true,
      index: true,
    },

    initiatedAt: { type: Date, default: Date.now },
    resolvedAt: { type: Date, default: null }, // when it became success/failed/cancelled/rejected

    // If this withdrawal failed and the amount was reversed, track that
    reversed: { type: Boolean, default: false },
    reversalLedgerEntryId: { type: mongoose.Schema.Types.ObjectId, ref: 'LedgerEntry', default: null },

    failureReason: { type: String, default: null },
  },
  { timestamps: true }
);

module.exports = mongoose.model('Withdrawal', withdrawalSchema);