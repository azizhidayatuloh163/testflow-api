const router = require('express').Router();
const { requireAuth } = require('../middlewares/auth.middleware');
const ctrl = require('../controllers/auth.controller');

router.post('/register', ctrl.registerUser);
router.post('/login', ctrl.loginUser);
router.post('/sync', requireAuth, ctrl.syncUser);
router.post('/logout', requireAuth, ctrl.logoutUser);
router.get('/me', requireAuth, ctrl.getMe);
router.patch('/profile', requireAuth, ctrl.updateProfile);
router.patch('/password', requireAuth, ctrl.changePassword);

module.exports = router;