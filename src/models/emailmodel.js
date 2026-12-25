
const mongoose = require("mongoose");

const emailSchema = new mongoose.Schema(
    {
        // Record Type
        recordType: {
            type: String,
            enum: ["account", "email", "template", "signature"],
            required: true,
            default: "email",
            index: true,
        },

        // Owner
        userId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: true,
            index: true,
        },

        // Account Details
        emailAccount: {
            type: String,
            lowercase: true,
            trim: true,
        },

        provider: {
            type: String,
            enum: ["gmail"],
            default: "gmail",
        },

        accessToken: {
            type: String,
            select: false,
        },

        refreshToken: {
            type: String,
            select: false,
        },

        tokenExpiry: Date,

        isConnected: {
            type: Boolean,
            default: false,
        },

        // Email Details
        gmailMessageId: String,
        gmailThreadId: String,
        gmailDraftId: String,

        from: {
            name: String,
            email: String,
        },

        to: [{ name: String, email: String }],
        cc: [{ name: String, email: String }],
        bcc: [{ name: String, email: String }],

        subject: {
            type: String,
            default: "",
            trim: true,
        },

        body: {
            text: String,
            html: String,
        },

        // Email Folder
        folder: {
            type: String,
            enum: [
                "inbox",
                "sent",
                "drafts",
                "starred",
                "trash",
                "archive",
            ],
            default: "inbox",
            index: true,
        },

        // Email Status
        isRead: {
            type: Boolean,
            default: false,
        },

        isStarred: {
            type: Boolean,
            default: false,
        },

        isImportant: {
            type: Boolean,
            default: false,
        },

        receivedAt: Date,
        sentAt: Date,

        // Attachments
        attachments: [
            {
                filename: String,
                mimeType: String,
                size: Number,
                attachmentId: String,
                storageUrl: String,
            },
        ],

        // Templates
        templateName: String,

        category: {
            type: String,
            enum: [
                "invoice",
                "order",
                "payment",
                "followup",
                "general",
                "other",
            ],
            default: "general",
        },

        // Signature
        signatureName: String,
        signatureHtml: String,

        // Sync
        lastSyncAt: Date,

        // General Settings
        isActive: {
            type: Boolean,
            default: true,
        },
    },
    {
        timestamps: true,
    }
);

emailSchema.index({
    userId: 1,
    recordType: 1,
    folder: 1,
    receivedAt: -1,
});

emailSchema.index(
    { userId: 1, gmailMessageId: 1 },
    {
        unique: true,
        partialFilterExpression: {
            recordType: "email",
            gmailMessageId: { $type: "string" },
        },
    }
);

emailSchema.index({
    userId: 1,
    emailAccount: 1,
    recordType: 1,
});

const emailModel = mongoose.model("Email", emailSchema);

module.exports = emailModel