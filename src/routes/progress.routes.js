const router = require('express').Router();
const { requireAuth } = require('../middlewares/auth.middleware');
const ctrl = require('../controllers/progress.controller');
router.get('/summary', requireAuth, ctrl.getSummary);
router.post('/sync', requireAuth, ctrl.syncOfflineSessions);
module.exports = router;