const mongoose = require("mongoose");

const ACCOUNT_STATUSES = ["Pending", "Partial", "Paid", "Outgoing", "Overdue"];

const articleAccountSchema = new mongoose.Schema(
    {
        partyId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Party",
            default: null,
        },
        client: {
            type: String,
            required: true,
            trim: true,
            index: true,
        },
        orderId: {
            type: String,
            required: true,
            trim: true,
            uppercase: true,
        },
        product: {
            type: String,
            required: true,
            trim: true,
            default: "Custom Jewellery",
        },
        orderDate: {
            type: Date,
            required: true,
            default: Date.now,
        },
        dueDate: {
            type: Date,
            default: null,
        },
        invoiceAmount: {
            type: Number,
            required: true,
            min: 0.01,
        },
        receivedAmount: {
            type: Number,
            default: 0,
            min: 0,
        },
        balance: {
            type: Number,
            default: 0,
            min: 0,
        },
        status: {
            type: String,
            enum: ACCOUNT_STATUSES,
            default: "Pending",
        },
        remarks: {
            type: String,
            default: "",
            trim: true,
        },
        createdBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            default: null,
        },
    },
    { timestamps: true }
);

articleAccountSchema.index({ createdAt: -1 });
articleAccountSchema.index({ client: 1, orderDate: -1 });

module.exports =
    mongoose.models.ArticleAccount ||
    mongoose.model("ArticleAccount", articleAccountSchema);
module.exports.ACCOUNT_STATUSES = ACCOUNT_STATUSES;
