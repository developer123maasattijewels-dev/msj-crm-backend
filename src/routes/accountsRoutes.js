const express = require("express");
const authenticateUser = require("../middleware/authenticateUser");
const requireModuleAccess = require("../middleware/requireModuleAccess");
const {
    getAccounts,
    getTransactions,
    receivePayment,
} = require("../controller/accountsController");

const router = express.Router();

router.use(authenticateUser);
router.get("/", requireModuleAccess("payment-accounts", "view"), getAccounts);
router.get("/transactions", requireModuleAccess("payment-accounts", "view"), getTransactions);
router.post("/receive", requireModuleAccess("payment-accounts", "create"), receivePayment);

module.exports = router;