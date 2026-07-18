const express = require('express');
const router = express.Router();
const withdrawalController = require('../controllers/withdrawalController');

router.post('/', withdrawalController.initiateWithdrawal);
router.post('/:id/success', withdrawalController.markSuccess);
router.post('/:id/fail', withdrawalController.markFailed);

module.exports = router;