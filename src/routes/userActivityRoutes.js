const express = require('express')
const authenticateUser = require('../middleware/authenticateUser')
const requireModuleAccess = require('../middleware/requireModuleAccess')
const { trackPresence, endPresence, getDailyActivity } = require('../controller/userActivityController')

const router = express.Router()

router.post('/presence', authenticateUser, trackPresence)
router.post('/leave', authenticateUser, endPresence)
router.get('/daily', authenticateUser, requireModuleAccess('user-activity', 'view'), getDailyActivity)

module.exports = router
