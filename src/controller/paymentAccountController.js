const mongoose = require("mongoose");
const ArticleAccount = require("../models/articleAccount");
const { ACCOUNT_STATUSES } = require("../models/articleAccount");
const PaymentTransaction = require("../models/paymentTransaction");

const deriveAccountStatus = (invoiceAmount, receivedAmount, requestedStatus) => {
    if (requestedStatus && ACCOUNT_STATUSES.includes(requestedStatus)) {
        return requestedStatus;
    }
    if (invoiceAmount > 0 && receivedAmount >= invoiceAmount) return "Paid";
    if (receivedAmount > 0) return "Partial";
    return "Pending";
};

const getAccounts = async (_req, res) => {
    try {
        const accounts = await ArticleAccount.find().sort({ createdAt: -1 }).lean();
        return res.status(200).json({ success: true, accounts });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

const addAccount = async (req, res) => {
    try {
        const client = String(req.body?.client || "").trim();
        const orderId = String(req.body?.orderId || "").trim().toUpperCase();
        const product = String(req.body?.product || "Custom Jewellery").trim();
        const orderDate = req.body?.orderDate ? new Date(req.body.orderDate) : new Date();
        const dueDate = req.body?.dueDate ? new Date(req.body.dueDate) : null;
        const invoiceAmount = Number(req.body?.invoiceAmount);
        const receivedAmount = Number(req.body?.receivedAmount || 0);
        const partyId =
            req.body?.partyId && mongoose.isValidObjectId(req.body.partyId)
                ? req.body.partyId
                : null;
        const remarks = String(req.body?.remarks || "").trim();

        if (!client || !orderId) {
            return res.status(400).json({
                success: false,
                message: "Party name and Order ID are required.",
            });
        }
        if (!Number.isFinite(invoiceAmount) || invoiceAmount <= 0) {
            return res.status(400).json({
                success: false,
                message: "Invoice amount must be greater than 0.",
            });
        }
        if (!Number.isFinite(receivedAmount) || receivedAmount < 0 || receivedAmount > invoiceAmount) {
            return res.status(400).json({
                success: false,
                message: "Received amount must be between 0 and invoice amount.",
            });
        }

        const balance = Math.max(0, invoiceAmount - receivedAmount);
        const status = deriveAccountStatus(invoiceAmount, receivedAmount, req.body?.status);

        const account = await ArticleAccount.create({
            partyId,
            client,
            orderId,
            product,
            orderDate,
            dueDate,
            invoiceAmount,
            receivedAmount,
            balance,
            status,
            remarks,
            createdBy: req.authUser?._id || null,
        });

        return res.status(201).json({
            success: true,
            message: "Account added successfully",
            account,
        });
    } catch (error) {
        const statusCode = error.name === "ValidationError" ? 400 : 500;
        return res.status(statusCode).json({ success: false, message: error.message });
    }
};

const updateAccount = async (req, res) => {
    try {
        const { id } = req.params;
        if (!mongoose.isValidObjectId(id)) {
            return res.status(400).json({ success: false, message: "Invalid account ID" });
        }

        const existing = await ArticleAccount.findById(id);
        if (!existing) {
            return res.status(404).json({ success: false, message: "Account not found" });
        }

        const allowed = ["orderId", "product", "orderDate", "dueDate", "invoiceAmount", "receivedAmount", "status", "remarks"];
        for (const field of allowed) {
            if (Object.prototype.hasOwnProperty.call(req.body || {}, field)) {
                existing[field] = req.body[field];
            }
        }

        const invoice = Number(existing.invoiceAmount) || 0;
        const received = Math.min(invoice, Math.max(0, Number(existing.receivedAmount) || 0));
        existing.receivedAmount = received;
        existing.balance = Math.max(0, invoice - received);

        if (req.body?.status && ACCOUNT_STATUSES.includes(req.body.status)) {
            existing.status = req.body.status;
        }

        await existing.save();
        return res.status(200).json({ success: true, message: "Account updated", account: existing });
    } catch (error) {
        const statusCode = error.name === "ValidationError" ? 400 : 500;
        return res.status(statusCode).json({ success: false, message: error.message });
    }
};

const deleteAccount = async (req, res) => {
    try {
        const { id } = req.params;
        if (!mongoose.isValidObjectId(id)) {
            return res.status(400).json({ success: false, message: "Invalid account ID" });
        }

        const account = await ArticleAccount.findByIdAndDelete(id);
        if (!account) {
            return res.status(404).json({ success: false, message: "Account not found" });
        }
        return res.status(200).json({ success: true, message: "Account deleted successfully", account });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

const getReceipts = async (_req, res) => {
    try {
        const transactions = await PaymentTransaction.find().sort({ createdAt: -1 }).lean();
        return res.status(200).json({ success: true, transactions });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

const addReceipt = async (req, res) => {
    try {
        const client = String(req.body?.client || "").trim();
        const amount = Number(req.body?.amount);
        const method = String(req.body?.method || "Bank Transfer").trim();
        const reference = String(req.body?.reference || "").trim();
        const strategy = String(req.body?.strategy || "oldest_first").trim();
        const requestedAllocations = Array.isArray(req.body?.allocations) ? req.body.allocations : [];

        if (!client) {
            return res.status(400).json({ success: false, message: "Client is required." });
        }
        if (!Number.isFinite(amount) || amount <= 0) {
            return res.status(400).json({ success: false, message: "Amount must be greater than 0." });
        }

        const escapedClient = client.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const clientAccounts = await ArticleAccount.find({
            client: new RegExp(`^${escapedClient}$`, "i"),
            balance: { $gt: 0 },
        }).sort({ orderDate: strategy === "newest_first" ? -1 : 1, createdAt: 1 });

        if (clientAccounts.length === 0) {
            return res.status(400).json({
                success: false,
                message: "No open balance accounts found for this party.",
            });
        }

        const totalDue = clientAccounts.reduce((sum, acc) => sum + (Number(acc.balance) || 0), 0);
        if (amount > totalDue + 0.01) {
            return res.status(400).json({
                success: false,
                message: "Payment amount exceeds total outstanding balance.",
            });
        }

        const appliedAllocations = [];
        const updatedAccounts = [];

        if (strategy === "manual") {
            const accountMap = new Map(clientAccounts.map((acc) => [String(acc._id), acc]));
            for (const item of requestedAllocations) {
                const allocAmt = Number(item?.amount) || 0;
                if (allocAmt <= 0) continue;
                const acc = accountMap.get(String(item.accountId));
                if (!acc) continue;
                const apply = Math.min(allocAmt, acc.balance);
                if (apply <= 0) continue;

                acc.receivedAmount += apply;
                acc.balance = Math.max(0, acc.invoiceAmount - acc.receivedAmount);
                if (acc.balance === 0) {
                    acc.status = "Paid";
                } else if (acc.receivedAmount > 0 && acc.status === "Pending") {
                    acc.status = "Partial";
                }
                await acc.save();
                updatedAccounts.push(acc);
                appliedAllocations.push({
                    account: acc._id,
                    orderId: acc.orderId,
                    product: acc.product || "",
                    amount: apply,
                });
            }
        } else {
            let remaining = amount;
            for (const acc of clientAccounts) {
                if (remaining <= 0) break;
                const apply = Math.min(remaining, acc.balance);
                if (apply <= 0) continue;

                acc.receivedAmount += apply;
                acc.balance = Math.max(0, acc.invoiceAmount - acc.receivedAmount);
                if (acc.balance === 0) {
                    acc.status = "Paid";
                } else if (acc.receivedAmount > 0 && acc.status === "Pending") {
                    acc.status = "Partial";
                }
                await acc.save();
                updatedAccounts.push(acc);
                appliedAllocations.push({
                    account: acc._id,
                    orderId: acc.orderId,
                    product: acc.product || "",
                    amount: apply,
                });
                remaining -= apply;
            }
        }

        if (appliedAllocations.length === 0) {
            return res.status(400).json({
                success: false,
                message: "Could not allocate receipt to any open account.",
            });
        }

        const year = new Date().getFullYear();
        const randomSuffix = Math.floor(1000 + Math.random() * 9000);
        const receiptNo = `PAY-${year}-${randomSuffix}-${Date.now().toString().slice(-3)}`;

        const transaction = await PaymentTransaction.create({
            receiptNo,
            client,
            amount,
            method,
            reference,
            receivedAt: new Date(),
            allocationStrategy: ["manual", "newest_first", "oldest_first"].includes(strategy)
                ? strategy
                : "oldest_first",
            allocations: appliedAllocations,
            createdBy: req.authUser?._id || null,
        });

        return res.status(201).json({
            success: true,
            message: "Payment receipt recorded successfully",
            transaction,
            updatedAccounts,
        });
    } catch (error) {
        const statusCode = error.name === "ValidationError" ? 400 : 500;
        return res.status(statusCode).json({ success: false, message: error.message });
    }
};

const deleteReceipt = async (req, res) => {
    try {
        const { id } = req.params;
        if (!mongoose.isValidObjectId(id)) {
            return res.status(400).json({ success: false, message: "Invalid receipt ID" });
        }

        const transaction = await PaymentTransaction.findByIdAndDelete(id);
        if (!transaction) {
            return res.status(404).json({ success: false, message: "Payment receipt not found" });
        }
        return res.status(200).json({ success: true, message: "Receipt deleted successfully", transaction });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

module.exports = {
    getAccounts,
    addAccount,
    updateAccount,
    deleteAccount,
    getReceipts,
    addReceipt,
    deleteReceipt,
};
