const express = require('express')
const { addParty, getParties, updateParty, deleteParty } = require('../controller/partyController')
const authenticateUser = require('../middleware/authenticateUser')
const requireModuleAccess = require('../middleware/requireModuleAccess')

const router = express.Router()
router.use(authenticateUser)

router.post('/add', requireModuleAccess(['customers', 'payment-accounts'], 'create'), addParty)
router.get('/get', requireModuleAccess(['customers', 'payment-accounts'], 'view'), getParties)
router.patch('/update/:id', requireModuleAccess(['customers', 'payment-accounts'], 'edit'), updateParty)
router.delete('/delete/:id', requireModuleAccess(['customers', 'payment-accounts'], 'delete'), deleteParty)

module.exports = router
