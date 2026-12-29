const mongoose = require("mongoose");

const notificationSchema = new mongoose.Schema(
    {
        recipient: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: true,
            index: true
        },
        task: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Task",
            required: true
        },
        title: {
            type: String,
            required: true
        },
        message: {
            type: String,
            required: true
        },
        type: {
            type: String,
            enum: ["task_reminder", "task_overdue", "task_update"],
            required: true
        },
        isRead: {
            type: Boolean,
            default: false
        },
        readAt: {
            type: Date,
            default: null
        }
    },
    { timestamps: true }
);

// Prevent duplicate reminders for the same task and recipient.
notificationSchema.index(
    { task: 1, recipient: 1, type: 1 },
    { unique: true }
);

// Auto-delete notifications after 15 days to keep MongoDB storage small.
notificationSchema.index(
    { createdAt: 1 },
    { expireAfterSeconds: 15 * 24 * 60 * 60 }
);

const notification = mongoose.model("Notification", notificationSchema);
module.exports = notification