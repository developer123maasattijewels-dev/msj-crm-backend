const express = require('express');
const { addCategories, getCategories, updateCategories, deleteCategories } = require('../controller/categoriesController');
const authenticateUser = require('../middleware/authenticateUser');
const requireModuleAccess = require('../middleware/requireModuleAccess');
const router = express.Router();

router.use(authenticateUser);

router.post('/add', requireModuleAccess('categories', 'create'), addCategories);
// Any authenticated user needs department categories for ticket, HR and user dropdowns
router.get('/get', getCategories);
router.put('/update/:id', requireModuleAccess('categories', 'edit'), updateCategories);
router.delete('/delete/:id', requireModuleAccess('categories', 'delete'), deleteCategories);


module.exports = router;