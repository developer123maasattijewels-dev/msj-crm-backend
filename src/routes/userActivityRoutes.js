const express = require('express')
const authenticateUser = require('../middleware/authenticateUser')
const requireAdmin = require('../middleware/requireAdmin')
const { trackPresence, endPresence, getDailyActivity } = require('../controller/userActivityController')

const router = express.Router()

router.post('/presence', authenticateUser, trackPresence)
router.post('/leave', authenticateUser, endPresence)
router.get('/daily', requireAdmin, getDailyActivity)

module.exports = router
