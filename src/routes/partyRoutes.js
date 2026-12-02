const express = require('express')
const { addParty, getParties } = require('../controller/partyController')

const router = express.Router()

router.post('/add', addParty)
router.get('/get', getParties)

module.exports = router
