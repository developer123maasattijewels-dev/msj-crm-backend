const express = require('express')
const { addParty, getParties, updateParty, deleteParty } = require('../controller/partyController')
const authenticateUser = require('../middleware/authenticateUser')
const requireModuleAccess = require('../middleware/requireModuleAccess')

const router = express.Router()
router.use(authenticateUser)

router.post('/add', requireModuleAccess('customers', 'create'), addParty)
router.get('/get', requireModuleAccess('customers', 'view'), getParties)
router.patch('/update/:id', requireModuleAccess('customers', 'edit'), updateParty)
router.delete('/delete/:id', requireModuleAccess('customers', 'delete'), deleteParty)

module.exports = router
