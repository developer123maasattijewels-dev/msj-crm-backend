const express = require('express');
const authenticateUser = require('../middleware/authenticateUser');
const requireAdmin = require('../middleware/requireAdmin');
const requireModuleAccess = require('../middleware/requireModuleAccess');
const {
    add,
    get,
    getByid,
    deleteUsers,
    update,
    login,
    registerAdmin,
    loginAdmin,
    updatePresence,
    markOffline,
    getActivePresence,
    getChatRecipients,
    getTeamMembers
} = require('../controller/Users');
const {
    getEmailProfile,
    updateEmailProfile,
    testEmailProfile,
    requireEmailProfileAccess
} = require('../controller/profileController');

const router = express.Router();

router.post('/login', login);
router.post('/add', authenticateUser, requireModuleAccess('users', 'create'), add);
router.post('/register', registerAdmin);
router.post('/admin/register', requireAdmin, registerAdmin);
router.post('/admin/login', loginAdmin);

router.get('/email-profile', authenticateUser, requireModuleAccess('settings', 'view'), getEmailProfile);
router.put('/email-profile', authenticateUser, requireModuleAccess('settings', 'edit'), requireEmailProfileAccess, updateEmailProfile);
router.post('/email-profile/test', authenticateUser, requireModuleAccess('settings', 'edit'), requireEmailProfileAccess, testEmailProfile);

router.post('/presence/heartbeat', authenticateUser, updatePresence);
router.post('/presence/offline', authenticateUser, markOffline);
router.get('/presence/active', requireAdmin, getActivePresence);
router.get(
    '/chat-recipients',
    authenticateUser,
    requireModuleAccess('chats', 'create'),
    getChatRecipients
);
router.get('/team-members', authenticateUser, getTeamMembers);
router.get('/', authenticateUser, requireModuleAccess('users', 'view'), get);
router.get('/users', authenticateUser, requireModuleAccess('users', 'view'), get);
router.get('/profile/:id', authenticateUser, requireModuleAccess('users', 'view'), getByid);
router.get('/users/:id', authenticateUser, requireModuleAccess('users', 'view'), getByid);
router.get('/:id', authenticateUser, requireModuleAccess('users', 'view'), getByid);
router.delete('/deleteuser/:id', authenticateUser, requireModuleAccess('users', 'delete'), deleteUsers);
router.delete('/:id', authenticateUser, requireModuleAccess('users', 'delete'), deleteUsers);
router.put('/profile/:id', authenticateUser, requireModuleAccess('users', 'edit'), update);
router.put('/updateuser/:id', authenticateUser, requireModuleAccess('users', 'edit'), update);
router.put('/:id', authenticateUser, requireModuleAccess('users', 'edit'), update);

module.exports = router;
