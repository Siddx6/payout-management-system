const mongoose = require('mongoose');

const saleSchema = new mongoose.Schema(
  {
    userId: { type: String, required: true, index: true },
    brand: { type: String, required: true },
    earning: { type: Number, required: true, min: 0 },

    status: {
      type: String,
      enum: ['pending', 'approved', 'rejected'],
      default: 'pending',
      required: true,
      index: true,
    },

    // --- Advance payout tracking ---
    advancePaid: { type: Boolean, default: false },
    advanceAmount: { type: Number, default: 0 },
    advancePaidAt: { type: Date, default: null },

    // --- Reconciliation tracking ---
    reconciledAt: { type: Date, default: null },
    finalAdjustment: { type: Number, default: null }, // null until reconciled
  },
  { timestamps: true }
);

module.exports = mongoose.model('Sale', saleSchema);