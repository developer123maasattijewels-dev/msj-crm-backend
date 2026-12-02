const express = require('express')
const { addParty, getParties, updateParty, deleteParty } = require('../controller/partyController')

const router = express.Router()

router.post('/add', addParty)
router.get('/get', getParties)
router.patch('/update/:id', updateParty)
router.delete('/delete/:id', deleteParty)

module.exports = router
