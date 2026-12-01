const mongoose = require("mongoose");

const paymentAllocationSchema = new mongoose.Schema(
    {
        account: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "ArticleAccount",
            required: true,
        },
        orderId: { type: String, required: true },
        product: { type: String, default: "" },
        amount: { type: Number, required: true, min: 0.01 },
    },
    { _id: false }
);

const paymentTransactionSchema = new mongoose.Schema(
    {
        receiptNo: { type: String, required: true, unique: true },
        client: { type: String, required: true, trim: true, index: true },
        amount: { type: Number, required: true, min: 0.01 },
        method: {
            type: String,
            required: true,
            enum: ["Bank Transfer", "UPI", "NEFT", "RTGS", "Cheque", "Cash"],
        },
        reference: { type: String, default: "", trim: true },
        receivedAt: { type: Date, required: true, default: Date.now },
        allocationStrategy: {
            type: String,
            enum: ["manual", "newest_first", "oldest_first"],
            required: true,
        },
        allocations: { type: [paymentAllocationSchema], required: true },
        createdBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            default: null,
        },
    },
    { timestamps: true }
);

module.exports = mongoose.models.PaymentTransaction ||
    mongoose.model("PaymentTransaction", paymentTransactionSchema);