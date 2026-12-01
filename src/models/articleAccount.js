const mongoose = require("mongoose");

const articleAccountSchema = new mongoose.Schema(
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
        invoiceAmount: { type: Number, required: true, min: 0 },
        receivedAmount: { type: Number, default: 0, min: 0 },
        orderDate: { type: String, default: "" },
        orderCreatedAt: { type: Date, default: null },
    },
    { timestamps: true }
);

module.exports = mongoose.models.ArticleAccount ||
    mongoose.model("ArticleAccount", articleAccountSchema);