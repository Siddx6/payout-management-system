const withdrawalService = require('../services/withdrawalService');

// POST /api/withdrawals - initiate a withdrawal
async function initiateWithdrawal(req, res) {
  try {
    const { userId, amount } = req.body;
    if (!userId || !amount) {
      return res.status(400).json({ error: 'userId and amount are required' });
    }
    const withdrawal = await withdrawalService.initiateWithdrawal(userId, amount);
    res.status(201).json(withdrawal);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
}

// POST /api/withdrawals/:id/success
async function markSuccess(req, res) {
  try {
    const result = await withdrawalService.markWithdrawalSuccess(req.params.id);
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
}

// POST /api/withdrawals/:id/fail  { status: 'failed' | 'cancelled' | 'rejected', reason }
async function markFailed(req, res) {
  try {
    const { status, reason } = req.body;
    const result = await withdrawalService.markWithdrawalFailed(req.params.id, status, reason);
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
}

module.exports = { initiateWithdrawal, markSuccess, markFailed };