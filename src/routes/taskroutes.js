const express = require('express');
const {
    add,
    getTask,
    getById,
    update,
    updateStatus,
    deleteTask,
    seedTasks
} = require('../controller/taskcontroller');

const router = express.Router();
const authenticateUser = require('../middleware/authenticateUser');
const requireModuleAccess = require('../middleware/requireModuleAccess');
router.use(authenticateUser);

router.post('/addtask', requireModuleAccess('tasks', 'create'), add);
router.post('/add', requireModuleAccess('tasks', 'create'), add);
router.get('/get', requireModuleAccess('tasks', 'view'), getTask);
router.get('/get/:id', requireModuleAccess('tasks', 'view'), getById);
router.put('/update/:id', requireModuleAccess('tasks', 'edit'), update);
router.patch('/update/:id', requireModuleAccess('tasks', 'edit'), update);
router.patch('/status/:id', requireModuleAccess('tasks', ['edit', 'approve']), updateStatus);
router.delete('/delete/:id', requireModuleAccess('tasks', 'delete'), deleteTask);
// router.post('/seed', seedTasks);

module.exports = router;