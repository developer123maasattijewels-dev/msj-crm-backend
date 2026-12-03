const express = require('express');
const router = express.Router();
const authenticateUser = require('../middleware/authenticateUser');
const requireModuleAccess = require('../middleware/requireModuleAccess');
const path = require('path');
const fs = require('fs');
const multer = require('multer');

const {
    getMessages,
    sendMessage,
    uploadAttachment,
    markMessagesAsRead,
    clearConversationMessages,
    editMessage,
    deleteMessage,
    reactToMessage
} = require('../controller/MessageController');

// Multer Storage Configuration for Chat Uploads
const uploadDirectory = path.resolve(__dirname, '../../public/Uploads');
if (!fs.existsSync(uploadDirectory)) {
    fs.mkdirSync(uploadDirectory, { recursive: true });
}

const storage = multer.diskStorage({
    destination: function (req, file, cb) {
        cb(null, uploadDirectory);
    },
    filename: function (req, file, cb) {
        const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1e9);
        const ext = path.extname(file.originalname);
        const base = path.basename(file.originalname, ext).replace(/[^a-zA-Z0-9_-]/g, '_');
        cb(null, `chat-${uniqueSuffix}-${base}${ext}`);
    }
});

const upload = multer({
    storage,
    limits: { fileSize: 25 * 1024 * 1024 } // 25 MB max
});

router.use(authenticateUser);

// Message Endpoints
router.get('/:conversationId', requireModuleAccess('chats', 'view'), getMessages);
router.get('/conversation/:conversationId', requireModuleAccess('chats', 'view'), getMessages);
router.post('/send', requireModuleAccess('chats', 'create'), sendMessage);
router.post('/upload', requireModuleAccess('chats', 'create'), upload.single('file'), uploadAttachment);
router.patch('/read/:conversationId', requireModuleAccess('chats', 'view'), markMessagesAsRead);
router.delete('/clear/:conversationId', requireModuleAccess('chats', 'delete'), clearConversationMessages);

// WhatsApp style message actions
router.patch('/edit/:messageId', requireModuleAccess('chats', 'edit'), editMessage);
router.delete('/:messageId', requireModuleAccess('chats', 'delete'), deleteMessage);
router.post('/react/:messageId', requireModuleAccess('chats', 'edit'), reactToMessage);

module.exports = router;

