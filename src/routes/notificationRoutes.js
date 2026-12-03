const express = require("express");
const router = express.Router();
const authenticateUser = require("../middleware/authenticateUser");
const requireModuleAccess = require("../middleware/requireModuleAccess");
const { markAllAsRead, markAsRead, getNotifications, createNotification } = require("../controller/notificationController")

router.post("/create", authenticateUser, requireModuleAccess("tasks", "create"), createNotification)
router.get("/", authenticateUser, getNotifications);

router.patch("/read-all", authenticateUser, markAllAsRead);

router.patch("/:id/read", authenticateUser, markAsRead);

module.exports = router;