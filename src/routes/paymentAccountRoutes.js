const express = require("express");
const {
    getAccounts,
    addAccount,
    updateAccount,
    deleteAccount,
    getReceipts,
    addReceipt,
    deleteReceipt,
} = require("../controller/paymentAccountController");
const authenticateUser = require("../middleware/authenticateUser");
const requireModuleAccess = require("../middleware/requireModuleAccess");

const router = express.Router();
router.use(authenticateUser);

router.get("/get", requireModuleAccess(["payment-accounts"], "view"), getAccounts);
router.post("/add", requireModuleAccess(["payment-accounts"], "create"), addAccount);
router.patch("/update/:id", requireModuleAccess(["payment-accounts"], "edit"), updateAccount);
router.delete("/delete/:id", requireModuleAccess(["payment-accounts"], "delete"), deleteAccount);

router.get("/receipts", requireModuleAccess(["payment-accounts"], "view"), getReceipts);
router.post("/receipts/add", requireModuleAccess(["payment-accounts"], "create"), addReceipt);
router.delete("/receipts/delete/:id", requireModuleAccess(["payment-accounts"], "delete"), deleteReceipt);

module.exports = router;
