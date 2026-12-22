const mongoose = require("mongoose");

const checklistOccurrenceSchema = new mongoose.Schema(
    {
        checklistId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Cheacklist",
            required: true,
            index: true
        },
        checklistOccurrenceKey: {
            type: String,
            unique: true,
            sparse: true
        },
        title: {
            type: String,
            required: true,
            trim: true
        },
        description: {
            type: String,
            trim: true,
            default: ""
        },
        instructions: {
            type: String,
            default: "",
            trim: true
        },
        assignedBy: {
            type: String,
            default: "Checklist scheduler"
        },
        assignedTo: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            default: null
        },
        assignPC: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            default: null
        },
        notifyPCTeamWhenDue: {
            type: Boolean,
            default: false
        },
        notifyPCTeamUsersWhenDue: [{
            type: mongoose.Schema.Types.ObjectId,
            ref: "User"
        }],
        dueDate: {
            type: Date,
            default: null
        },
        dueAt: {
            type: Date,
            default: null,
            index: true
        },
        dueTime: {
            type: String,
            default: "09:00"
        },
        reminderMinutesBefore: {
            type: Number,
            min: 0,
            max: 1440,
            default: null
        },
        priority: {
            type: String,
            enum: ["Low", "Medium", "High", "Urgent"],
            default: "Medium"
        },
        status: {
            type: String,
            enum: ["Pending", "In Progress", "Completed", "Overdue", "Cancelled"],
            default: "Pending"
        },
        submission: {
            summary: { type: String, default: "" },
            notes: { type: String, default: "" },
            evidenceUrl: { type: String, default: "" },
            status: { type: String, default: "" },
            submittedBy: { type: String, default: "" },
            submittedById: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
            timeliness: { type: String, enum: ["On Time", "Delayed", ""], default: "" },
            minutesAfterCutoff: { type: Number, default: 0 },
            followUpTrackedAt: { type: Date, default: null }
        },
        submittedAt: {
            type: Date,
            default: null
        },
        dueNotificationPending: {
            type: Boolean,
            default: false
        },
        dueNotificationSentAt: {
            type: Date,
            default: null
        }
    },
    { timestamps: true }
);

checklistOccurrenceSchema.index({ checklistId: 1, dueAt: -1, dueDate: -1, createdAt: -1 });
checklistOccurrenceSchema.index({ dueNotificationPending: 1, status: 1 });

module.exports = mongoose.model("ChecklistOccurrence", checklistOccurrenceSchema);
