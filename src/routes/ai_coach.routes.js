const router = require('express').Router();
const { requireAuth } = require('../middlewares/auth.middleware');
const ctrl = require('../controllers/ai_coach.controller');

router.get('/', requireAuth, ctrl.getAiStudyCoach);
router.post('/sessions', requireAuth, ctrl.recordTryoutSession);

module.exports = router;