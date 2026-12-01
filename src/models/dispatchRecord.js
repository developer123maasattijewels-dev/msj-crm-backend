const mongoose = require("mongoose");

const dispatchUpdateSchema = new mongoose.Schema(
    {
        message: { type: String, required: true, trim: true },
        createdBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            default: null,
        },
        createdAt: { type: Date, default: Date.now },
    },
    { _id: false }
);

const dispatchRecordSchema = new mongoose.Schema(
    {
        order: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Order",
            required: true,
            unique: true,
            index: true,
        },
        orderId: { type: String, required: true, index: true },
        client: { type: String, required: true, trim: true, index: true },
        product: { type: String, default: "", trim: true },
        amount: { type: Number, required: true, min: 0 },
        dispatchType: {
            type: String,
            enum: ["Order", "Demo", "Parcel"],
            required: true,
        },
        dispatchDate: { type: Date, required: true },
        paymentTermsStartAt: { type: Date, default: null },
        courierName: { type: String, default: "", trim: true },
        trackingNumber: { type: String, default: "", trim: true },
        trackingUrl: { type: String, default: "", trim: true },
        assignedTo: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            default: null,
        },
        assignedToName: { type: String, default: "", trim: true },
        followUpAt: { type: Date, default: null },
        feedbackStatus: {
            type: String,
            enum: ["Pending", "Correct", "Issues"],
            default: "Pending",
        },
        issueDetails: { type: String, default: "", trim: true },
        issuesResolved: { type: Boolean, default: false },
        notes: { type: String, default: "", trim: true },
        history: { type: [dispatchUpdateSchema], default: [] },
    },
    { timestamps: true }
);

module.exports = mongoose.models.DispatchRecord ||
    mongoose.model("DispatchRecord", dispatchRecordSchema);