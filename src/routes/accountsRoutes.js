const express = require("express");
const authenticateUser = require("../middleware/authenticateUser");
const {
    getAccounts,
    getTransactions,
    receivePayment,
} = require("../controller/accountsController");

const router = express.Router();

router.use(authenticateUser);
router.get("/", getAccounts);
router.get("/transactions", getTransactions);
router.post("/receive", receivePayment);

module.exports = router;