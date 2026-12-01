const { randomUUID } = require("crypto");
const ArticleAccount = require("../models/articleAccount");
const PaymentTransaction = require("../models/paymentTransaction");
const Order = require("../models/orders");

const paymentMethods = ["Bank Transfer", "UPI", "NEFT", "RTGS", "Cheque", "Cash"];
const allocationStrategies = ["manual", "newest_first", "oldest_first"];

const syncArticleAccounts = async () => {
    const orders = await Order.find({ amount: { $gt: 0 } })
        .select("_id orderId customer product amount date createdAt")
        .lean();

    if (!orders.length) return [];

    await ArticleAccount.bulkWrite(
        orders.map((order) => ({
            updateOne: {
                filter: { order: order._id },
                update: {
                    $set: {
                        orderId: order.orderId || String(order._id),
                        client: order.customer || "Unknown client",
                        product: order.product || "",
                        invoiceAmount: Number(order.amount) || 0,
                        orderDate: order.date || "",
                        orderCreatedAt: order.createdAt || null,
                    },
                    $setOnInsert: { receivedAmount: 0 },
                },
                upsert: true,
            },
        })),
        { ordered: false }
    );

    return ArticleAccount.find({ order: { $in: orders.map((order) => order._id) } })
        .sort({ createdAt: -1 })
        .lean();
};

const getAccounts = async (_req, res) => {
    try {
        const accounts = await syncArticleAccounts();
        const data = accounts.map((account) => ({
            ...account,
            balance: Math.max(0, account.invoiceAmount - account.receivedAmount),
        }));
        return res.status(200).json({ success: true, data });
    } catch (error) {
        console.error("[Accounts] Failed to fetch article accounts:", error);
        return res.status(500).json({ success: false, message: "Failed to fetch accounts." });
    }
};

const getTransactions = async (_req, res) => {
    try {
        const transactions = await PaymentTransaction.find()
            .populate("createdBy", "name")
            .sort({ receivedAt: -1 })
            .limit(500)
            .lean();
        return res.status(200).json({ success: true, data: transactions });
    } catch (error) {
        console.error("[Accounts] Failed to fetch payment transactions:", error);
        return res.status(500).json({ success: false, message: "Failed to fetch payment history." });
    }
};

const receivePayment = async (req, res) => {
    const { client, amount, method, reference = "", strategy = "manual", allocations = [] } = req.body;
    const paymentAmount = Number(amount);

    if (!client || typeof client !== "string" || !client.trim()) {
        return res.status(400).json({ success: false, message: "Client is required." });
    }
    if (!Number.isFinite(paymentAmount) || paymentAmount <= 0) {
        return res.status(400).json({ success: false, message: "Enter a valid payment amount." });
    }
    if (!paymentMethods.includes(method)) {
        return res.status(400).json({ success: false, message: "Select a valid payment method." });
    }
    if (!allocationStrategies.includes(strategy)) {
        return res.status(400).json({ success: false, message: "Select a valid allocation strategy." });
    }

    const reserved = [];
    try {
        const allAccounts = await syncArticleAccounts();
        const clientAccounts = allAccounts.filter(
            (account) => account.client.trim().toLowerCase() === client.trim().toLowerCase()
        );
        const openAccounts = clientAccounts.filter(
            (account) => account.invoiceAmount > account.receivedAmount
        );

        let requestedAllocations;
        if (strategy === "manual") {
            if (!Array.isArray(allocations) || allocations.length === 0) {
                return res.status(400).json({ success: false, message: "Allocate this receipt to at least one article." });
            }
            requestedAllocations = allocations.map((item) => ({
                accountId: String(item.accountId || ""),
                amount: Number(item.amount),
            }));
        } else {
            const ordered = [...openAccounts].sort((a, b) => {
                const delta = new Date(a.orderCreatedAt || a.createdAt).getTime() -
                    new Date(b.orderCreatedAt || b.createdAt).getTime();
                return strategy === "newest_first" ? -delta : delta;
            });
            let remaining = paymentAmount;
            requestedAllocations = [];
            for (const account of ordered) {
                if (remaining <= 0) break;
                const allocation = Math.min(remaining, account.invoiceAmount - account.receivedAmount);
                requestedAllocations.push({ accountId: String(account._id), amount: allocation });
                remaining -= allocation;
            }
            if (remaining > 0) {
                return res.status(400).json({
                    success: false,
                    message: "Payment exceeds this client's total outstanding balance.",
                });
            }
        }

        if (requestedAllocations.some((item) => !item.accountId || !Number.isFinite(item.amount) || item.amount <= 0)) {
            return res.status(400).json({ success: false, message: "Each article allocation must be a positive amount." });
        }
        if (new Set(requestedAllocations.map((item) => item.accountId)).size !== requestedAllocations.length) {
            return res.status(400).json({ success: false, message: "Allocate each article only once per receipt." });
        }
        const allocatedTotal = requestedAllocations.reduce((sum, item) => sum + item.amount, 0);
        if (Math.abs(allocatedTotal - paymentAmount) > 0.001) {
            return res.status(400).json({ success: false, message: "Article allocations must equal the receipt amount." });
        }

        const allocationDetails = [];
        for (const allocation of requestedAllocations) {
            const account = clientAccounts.find(
                (item) => String(item._id) === allocation.accountId
            );
            if (!account) {
                for (const item of reserved) {
                    await ArticleAccount.updateOne(
                        { _id: item.account._id },
                        { $inc: { receivedAmount: -item.amount } }
                    );
                }
                return res.status(400).json({ success: false, message: "An allocation does not belong to this client." });
            }

            const updatedAccount = await ArticleAccount.findOneAndUpdate(
                {
                    _id: account._id,
                    $expr: {
                        $lte: [
                            { $add: ["$receivedAmount", allocation.amount] },
                            "$invoiceAmount",
                        ],
                    },
                },
                { $inc: { receivedAmount: allocation.amount } },
                { new: true }
            );
            if (!updatedAccount) {
                for (const item of reserved) {
                    await ArticleAccount.updateOne(
                        { _id: item.account._id },
                        { $inc: { receivedAmount: -item.amount } }
                    );
                }
                return res.status(409).json({
                    success: false,
                    message: "An article balance changed while saving. Refresh the accounts and try again.",
                });
            }
            reserved.push({ account: updatedAccount, amount: allocation.amount });
            allocationDetails.push({
                account: updatedAccount._id,
                orderId: updatedAccount.orderId,
                product: updatedAccount.product,
                amount: allocation.amount,
            });
        }

        const transaction = await PaymentTransaction.create({
            receiptNo: `PAY-${Date.now()}-${randomUUID().slice(0, 6).toUpperCase()}`,
            client: client.trim(),
            amount: paymentAmount,
            method,
            reference: String(reference || "").trim(),
            receivedAt: new Date(),
            allocationStrategy: strategy,
            allocations: allocationDetails,
            createdBy: req.authUser?._id || null,
        });

        return res.status(201).json({ success: true, data: transaction });
    } catch (error) {
        for (const item of reserved) {
            await ArticleAccount.updateOne(
                { _id: item.account._id },
                { $inc: { receivedAmount: -item.amount } }
            );
        }
        console.error("[Accounts] Failed to record payment:", error);
        return res.status(500).json({ success: false, message: "Failed to save the payment." });
    }
};

module.exports = { getAccounts, getTransactions, receivePayment };