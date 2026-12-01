const express = require("express");
const authenticateUser = require("../middleware/authenticateUser");
const requireModuleAccess = require("../middleware/requireModuleAccess");
const {
    getDispatches,
    getDispatchableOrders,
    getDispatchOwners,
    saveDispatch,
} = require("../controller/dispatchController");

const router = express.Router();

router.use(authenticateUser);
router.get("/orders", requireModuleAccess("payment-dispatch", "create"), getDispatchableOrders);
router.get("/owners", requireModuleAccess("payment-dispatch", ["create", "edit"]), getDispatchOwners);
router.get("/", requireModuleAccess("payment-dispatch", "view"), getDispatches);
router.post("/", requireModuleAccess("payment-dispatch", "create"), saveDispatch);
router.put("/:id", requireModuleAccess("payment-dispatch", "edit"), saveDispatch);

module.exports = router;