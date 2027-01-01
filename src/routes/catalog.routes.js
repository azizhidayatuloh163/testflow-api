const router = require('express').Router();
const ctrl = require('../controllers/catalog.controller');

router.get('/categories', ctrl.getCategories);
router.get('/topics', ctrl.getTopics);
router.get('/overview', ctrl.getCatalogOverview);

module.exports = router;