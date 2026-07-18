const User = require('../models/User');
const LedgerEntry = require('../models/LedgerEntry');

async function createUser(req, res) {
  try {
    const { userId, name, email } = req.body;
    const user = await User.create({ userId, name, email });
    res.status(201).json(user);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

async function getUser(req, res) {
  try {
    const user = await User.findOne({ userId: req.params.userId });
    if (!user) return res.status(404).json({ error: 'User not found' });
    res.json(user);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

async function getLedger(req, res) {
  try {
    const entries = await LedgerEntry.find({ userId: req.params.userId }).sort({ createdAt: 1 });
    res.json(entries);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

module.exports = { createUser, getUser, getLedger };