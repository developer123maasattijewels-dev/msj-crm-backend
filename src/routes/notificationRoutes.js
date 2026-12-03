const express = require("express");
const router = express.Router();
const authenticateUser = require("../middleware/authenticateUser");
const requireModuleAccess = require("../middleware/requireModuleAccess");
const {
    markAllAsRead,
    markAsRead,
    getNotifications,
    createNotification,
    deleteNotification,
    clearAllNotifications
} = require("../controller/notificationController");

router.post("/create", authenticateUser, requireModuleAccess("tasks", "create"), createNotification);
router.get("/", authenticateUser, getNotifications);

router.patch("/read-all", authenticateUser, markAllAsRead);
router.patch("/:id/read", authenticateUser, markAsRead);

router.delete("/clear-all", authenticateUser, clearAllNotifications);
router.delete("/:id", authenticateUser, deleteNotification);

module.exports = router;