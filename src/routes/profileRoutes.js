const express = require("express");
const authenticateUser = require("../middleware/authenticateUser");
const requireModuleAccess = require("../middleware/requireModuleAccess");
const { getByid, update } = require("../controller/Users");
const {
    getEmailProfile,
    updateEmailProfile,
    testEmailProfile,
    requireEmailProfileAccess
} = require("../controller/profileController");

const router = express.Router();

// Workspace Email / SMTP Profile API (email & appPassword default to blank "")
router.get("/", authenticateUser, requireModuleAccess("settings", "view"), getEmailProfile);
router.put("/", authenticateUser, requireModuleAccess("settings", "edit"), requireEmailProfileAccess, updateEmailProfile);
router.get("/email", authenticateUser, requireModuleAccess("settings", "view"), getEmailProfile);
router.put("/email", authenticateUser, requireModuleAccess("settings", "edit"), requireEmailProfileAccess, updateEmailProfile);
router.post("/email/test", authenticateUser, requireModuleAccess("settings", "edit"), requireEmailProfileAccess, testEmailProfile);
router.post("/test-email", authenticateUser, requireModuleAccess("settings", "edit"), requireEmailProfileAccess, testEmailProfile);

// Individual User Profile aliases
router.get("/:id", authenticateUser, requireModuleAccess("users", "view"), getByid);
router.put("/:id", authenticateUser, requireModuleAccess("users", "edit"), update);

module.exports = router;

