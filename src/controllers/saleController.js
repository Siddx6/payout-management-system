const Sale = require('../models/Sale');
const saleService = require('../services/saleService');

// POST /api/sales - create a new sale (pending by default)
async function createSale(req, res) {
  try {
    const { userId, brand, earning } = req.body;
    if (!userId || !brand || earning === undefined) {
      return res.status(400).json({ error: 'userId, brand, and earning are required' });
    }
    const sale = await Sale.create({ userId, brand, earning });
    res.status(201).json(sale);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

// GET /api/sales/:userId - list all sales for a user
async function getSalesForUser(req, res) {
  try {
    const sales = await Sale.find({ userId: req.params.userId }).sort({ createdAt: -1 });
    res.json(sales);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

// POST /api/sales/advance-payout-job - run advance payout job for all eligible sales
async function runAdvancePayoutJob(req, res) {
  try {
    const results = await saleService.runAdvancePayoutJob();
    res.json({ processed: results.length, results });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

// POST /api/sales/:saleId/reconcile - reconcile a single sale
async function reconcileSale(req, res) {
  try {
    const { status } = req.body; // 'approved' | 'rejected'
    const result = await saleService.reconcileSale(req.params.saleId, status);
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
}

// POST /api/sales/reconcile-bulk - reconcile multiple sales at once
async function reconcileSalesBulk(req, res) {
  try {
    const { reconciliations } = req.body; // [{ saleId, status }, ...]
    const results = await saleService.reconcileSalesBulk(reconciliations);
    res.json({ processed: results.length, results });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
}

module.exports = {
  createSale,
  getSalesForUser,
  runAdvancePayoutJob,
  reconcileSale,
  reconcileSalesBulk,
};