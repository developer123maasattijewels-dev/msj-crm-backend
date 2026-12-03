const express = require('express');
const router = express.Router();
const authenticateUser = require('../middleware/authenticateUser');
const requireAdmin = require('../middleware/requireAdmin');
const requireModuleAccess = require('../middleware/requireModuleAccess');

const {
    getConversations,
    getConversationById,
    createConversation,
    updateConversation,
    toggleStarConversation,
    deleteConversation,
    purgeDummyConversations
} = require('../controller/chatTabsController');

const messageRoutes = require('./MessageRoutes');

router.use(authenticateUser);

// Mount message routes under /chat/messages
router.use('/messages', messageRoutes);

// Conversation management routes
router.get('/conversations', requireModuleAccess('chats', 'view'), getConversations);
router.post('/conversations', requireModuleAccess('chats', 'create'), createConversation);
router.post('/conversations/purge-dummy', requireAdmin, purgeDummyConversations);
router.get('/conversations/:id', requireModuleAccess('chats', 'view'), getConversationById);
router.patch('/conversations/:id', requireModuleAccess('chats', 'edit'), updateConversation);
router.patch('/conversations/:id/star', requireModuleAccess('chats', 'edit'), toggleStarConversation);
router.delete('/conversations/:id', requireModuleAccess('chats', 'delete'), deleteConversation);

module.exports = router;
