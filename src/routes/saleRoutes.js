const express = require('express');
const router = express.Router();
const saleController = require('../controllers/saleController');

router.post('/', saleController.createSale);
router.get('/:userId', saleController.getSalesForUser);
router.post('/advance-payout-job', saleController.runAdvancePayoutJob);
router.post('/reconcile-bulk', saleController.reconcileSalesBulk);
router.post('/:saleId/reconcile', saleController.reconcileSale);

module.exports = router;