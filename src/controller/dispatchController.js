const mongoose = require("mongoose");
const Order = require("../models/orders");
const User = require("../models/usermodel");
const DispatchRecord = require("../models/dispatchRecord");

const dispatchTypes = ["Order", "Demo", "Parcel"];
const feedbackStatuses = ["Pending", "Correct", "Issues"];

const getOrder = async (id) => {
    if (mongoose.isValidObjectId(id)) {
        return Order.findById(id).select("_id orderId customer product amount");
    }
    return Order.findOne({ orderId: id }).select("_id orderId customer product amount");
};

const getDispatches = async (_req, res) => {
    try {
        const records = await DispatchRecord.find()
            .sort({ dispatchDate: -1 })
            .lean();
        return res.status(200).json({ success: true, data: records });
    } catch (error) {
        console.error("[Dispatch] Failed to fetch dispatch records:", error);
        return res.status(500).json({ success: false, message: "Failed to fetch dispatch records." });
    }
};

const getDispatchableOrders = async (_req, res) => {
    try {
        const orders = await Order.find({ amount: { $gt: 0 } })
            .select("_id orderId customer product amount")
            .sort({ createdAt: -1 })
            .lean();
        return res.status(200).json({ success: true, data: orders });
    } catch (error) {
        console.error("[Dispatch] Failed to fetch orders:", error);
        return res.status(500).json({ success: false, message: "Failed to fetch orders for dispatch." });
    }
};

const getDispatchOwners = async (_req, res) => {
    try {
        const users = await User.find()
            .select("_id name department designation role")
            .sort({ name: 1 })
            .lean();
        return res.status(200).json({ success: true, data: users });
    } catch (error) {
        console.error("[Dispatch] Failed to fetch follow-up owners:", error);
        return res.status(500).json({ success: false, message: "Failed to fetch follow-up owners." });
    }
};

const saveDispatch = async (req, res) => {
    const isUpdate = req.method === "PUT";
    const {
        orderId,
        dispatchType,
        dispatchDate,
        courierName = "",
        trackingNumber = "",
        trackingUrl = "",
        assignedTo = "",
        followUpAt = "",
        feedbackStatus = "Pending",
        issueDetails = "",
        issuesResolved = false,
        notes = "",
    } = req.body;

    if (!dispatchTypes.includes(dispatchType)) {
        return res.status(400).json({ success: false, message: "Select Order, Demo, or Parcel." });
    }
    if (!feedbackStatuses.includes(feedbackStatus)) {
        return res.status(400).json({ success: false, message: "Select a valid client feedback status." });
    }
    const dispatchedAt = new Date(dispatchDate);
    if (!dispatchDate || Number.isNaN(dispatchedAt.getTime())) {
        return res.status(400).json({ success: false, message: "Enter a valid dispatch date." });
    }
    const nextFollowUpAt = followUpAt ? new Date(followUpAt) : null;
    if (followUpAt && Number.isNaN(nextFollowUpAt.getTime())) {
        return res.status(400).json({ success: false, message: "Enter a valid follow-up date." });
    }
    if (trackingUrl) {
        try {
            const parsedTrackingUrl = new URL(trackingUrl);
            if (!["http:", "https:"].includes(parsedTrackingUrl.protocol)) {
                return res.status(400).json({ success: false, message: "Tracking link must use HTTP or HTTPS." });
            }
        } catch (_error) {
            return res.status(400).json({ success: false, message: "Enter a valid tracking link." });
        }
    }

    try {
        let order;
        let existingRecord = null;
        if (isUpdate) {
            if (!mongoose.isValidObjectId(req.params.id)) {
                return res.status(400).json({ success: false, message: "Invalid dispatch record." });
            }
            existingRecord = await DispatchRecord.findById(req.params.id);
            if (!existingRecord) {
                return res.status(404).json({ success: false, message: "Dispatch record not found." });
            }
            order = await getOrder(String(existingRecord.order));
        } else {
            if (!orderId) {
                return res.status(400).json({ success: false, message: "Select an order to dispatch." });
            }
            order = await getOrder(orderId);
            if (order) {
                existingRecord = await DispatchRecord.findOne({ order: order._id });
            }
        }

        if (!order) {
            return res.status(404).json({ success: false, message: "Order not found." });
        }

        let assignedUser = null;
        if (assignedTo) {
            if (!mongoose.isValidObjectId(assignedTo)) {
                return res.status(400).json({ success: false, message: "Select a valid follow-up owner." });
            }
            assignedUser = await User.findById(assignedTo).select("_id name");
            if (!assignedUser) {
                return res.status(400).json({ success: false, message: "Follow-up owner not found." });
            }
        }

        const clientApproved = feedbackStatus === "Correct";
        const resolvedIssues = clientApproved || issuesResolved === true;
        const update = {
            dispatchType,
            dispatchDate: dispatchedAt,
            courierName: String(courierName).trim(),
            trackingNumber: String(trackingNumber).trim(),
            trackingUrl: String(trackingUrl).trim(),
            assignedTo: assignedUser?._id || null,
            assignedToName: assignedUser?.name || "",
            followUpAt: nextFollowUpAt,
            feedbackStatus,
            issueDetails: String(issueDetails).trim(),
            issuesResolved: resolvedIssues,
            paymentTermsStartAt: existingRecord?.paymentTermsStartAt ||
                (clientApproved && resolvedIssues ? new Date() : null),
            notes: String(notes).trim(),
        };
        const historyItem = {
            message: String(notes).trim() || (isUpdate ? "Dispatch follow-up updated." : "Dispatch created."),
            createdBy: req.authUser?._id || null,
            createdAt: new Date(),
        };

        let record;
        if (isUpdate) {
            record = await DispatchRecord.findByIdAndUpdate(
                req.params.id,
                { $set: update, $push: { history: historyItem } },
                { new: true, runValidators: true }
            );
        } else {
            if (existingRecord) {
                record = await DispatchRecord.findByIdAndUpdate(
                    existingRecord._id,
                    { $set: update, $push: { history: historyItem } },
                    { new: true, runValidators: true }
                );
            } else {
                record = await DispatchRecord.create({
                    order: order._id,
                    orderId: order.orderId || String(order._id),
                    client: order.customer || "Unknown client",
                    product: order.product || "",
                    amount: Number(order.amount) || 0,
                    ...update,
                    history: [historyItem],
                });
            }
        }
        return res.status(isUpdate ? 200 : 201).json({ success: true, data: record });
    } catch (error) {
        if (error.code === 11000) {
            return res.status(409).json({
                success: false,
                message: "A dispatch record already exists for this order. Refresh and update it.",
            });
        }
        console.error("[Dispatch] Failed to save dispatch record:", error);
        return res.status(500).json({ success: false, message: "Failed to save dispatch record." });
    }
};

module.exports = {
    getDispatches,
    getDispatchableOrders,
    getDispatchOwners,
    saveDispatch,
};