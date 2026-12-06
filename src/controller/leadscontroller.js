const mongoose = require("mongoose")
const leadsmodel = require("../models/Leads")
const { notifyLeadEvent } = require("../comman/notificationService")

const XLSX = require("xlsx");

const addLeads = async (req, res) => {
    try {

        const {
            name, email, phone, source, interestedProduct, status, assignedTo, notes
        } = req.body


        const newlead = await leadsmodel.create({
            name,
            email,
            phone,
            source,
            interestedProduct,
            status,
            assignedTo,
            notes,
        })

        res.status(200).json({ message: 'Leads added Successfully', leadsdata: newlead })
        if (newlead.assignedTo) {
            setImmediate(() => {
                notifyLeadEvent({
                    lead: newlead,
                    senderUserId: req.user?._id
                }).catch(error => console.error("Lead create notification error:", error));
            });
        }

    } catch (error) {
        res.status(500).json({
            success: false,
            message: error.message,
        });
    }

}
const getLeads = async (req, res) => {
    try {
        const get = await leadsmodel.find().sort({ createdAt: -1 }).lean()
        res.status(200).json({ message: 'Leads Get Successfully', Leads: get })
    } catch (error) {
        res.status(500).json({
            success: false,
            message: error.message,
        });
    }
}
const getLeadsId = async (req, res) => {
    try {
        const { id } = req.params
        const get = await leadsmodel.findById(id).lean()
        res.status(200).json({ message: 'Leads Get id  Successfully', Leads: get })
    } catch (error) {
        res.status(500).json({
            success: false,
            message: error.message,
        });
    }
}
const updateLeads = async (req, res) => {
    try {
        const { id } = req.params;

        if (!mongoose.isValidObjectId(id)) {
            return res.status(400).json({
                success: false,
                message: 'Invalid lead ID'
            });
        }

        // 1. Allowed fields
        const allowedFields = [
            'name',
            'phone',
            'email',
            'source',
            'interestedProduct',
            'status',
            'assignedTo',
            'notes'
        ];

        // 2. Request body se update fields lena
        const updates = {};

        for (const field of allowedFields) {
            if (
                Object.prototype.hasOwnProperty.call(
                    req.body || {},
                    field
                )
            ) {
                updates[field] = req.body[field];
            }
        }

        if (Object.keys(updates).length === 0) {
            return res.status(400).json({
                success: false,
                message: 'No fields provided to update'
            });
        }

        // 3. Existing lead find karna
        const oldLead = await leadsmodel.findById(id);

        if (!oldLead) {
            return res.status(404).json({
                success: false,
                message: 'Lead not found'
            });
        }

        const changes = [];

        for (const field of Object.keys(updates)) {
            const oldValue = oldLead.get(field);
            const newValue = updates[field];

            changes.push({
                field: field,
                oldValue: oldValue ?? null,
                newValue: newValue ?? null
            });
        }

        const updateQuery = {
            $set: updates
        };

        const historyEntry = {
            changes: changes,
            changedBy: req.user?.name || req.user?.email || 'System',
            changedAt: new Date()
        };
        updateQuery.$push = { editHistory: historyEntry };

        // 7. Lead update + history ek query mein save karna
        const updatedLead = await leadsmodel.findByIdAndUpdate(
            id,
            updateQuery,
            {
                new: true,
                runValidators: true
            }
        );

        if (!updatedLead) {
            return res.status(404).json({
                success: false,
                message: 'Lead not found'
            });
        }

        const shouldNotifyAssignee = (
            updates.assignedTo &&
            String(updates.assignedTo).trim() &&
            updates.assignedTo !== oldLead.assignedTo
        );

        res.status(200).json({
            success: true,
            message: 'Lead updated successfully',
            lead: updatedLead,
            historyEntry: updatedLead.editHistory[updatedLead.editHistory.length - 1]
        });
        if (shouldNotifyAssignee) {
            setImmediate(() => {
                notifyLeadEvent({
                    lead: updatedLead,
                    senderUserId: req.user?._id
                }).catch(error => console.error("Lead update notification error:", error));
            });
        }

    } catch (error) {
        return res.status(500).json({
            success: false,
            message: error.message
        });
    }
};
const leadsDelete = async (req, res) => {
    try {
        const { id } = req.params
        const delet = await leadsmodel.findByIdAndDelete(id)
        res.status(200).json({ message: 'Leads delete succuessfully', Leads: delet })
    } catch (error) {
        res.status(500).json({
            success: false,
            message: error.message,
        });
    }
}
const leadsfilter = async (req, res) => {
    try {
        const { source, assignedTo, status, date } = req.query;

        const filter = {};

        if (source && source !== 'all') {
            filter.source = source;
        }

        if (assignedTo && assignedTo !== 'all') {
            filter.assignedTo = assignedTo;
        }

        if (status && status !== 'all') {
            filter.status = status;
        }

        if (date) {
            const startDate = new Date(`${date}T00:00:00.000Z`);

            if (
                Number.isNaN(startDate.getTime()) ||
                startDate.toISOString().slice(0, 10) !== date
            ) {
                return res.status(400).json({
                    success: false,
                    message: 'Invalid date format. Use YYYY-MM-DD'
                });
            }

            const endDate = new Date(startDate);
            endDate.setUTCDate(endDate.getUTCDate() + 1);

            filter.createdAt = {
                $gte: startDate,
                $lt: endDate
            };
        }

        const leads = await leadsmodel
            .find(filter)
            .sort({ createdAt: -1 });

        return res.status(200).json({
            success: true,
            total: leads.length,
            leads
        });

    } catch (error) {
        return res.status(500).json({
            success: false,
            message: error.message
        });
    }
};
const searchLeads = async (req, res) => {
    try {
        const { search } = req.query;

        if (!search || !search.trim()) {
            return res.status(400).json({
                success: false,
                message: 'Please enter a search value'
            });
        }

        const searchRegex = new RegExp(
            search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
            'i'
        );

        const leads = await leadsmodel.find({
            $or: [
                { name: searchRegex },
                { email: searchRegex },
                { phone: searchRegex },
                { interestedProduct: searchRegex }
            ]
        }).sort({ createdAt: -1 });

        return res.status(200).json({
            success: true,
            total: leads.length,
            leads
        });

    } catch (error) {
        return res.status(500).json({
            success: false,
            message: error.message
        });
    }
};
const getLeadHistory = async (req, res) => {
    try {
        const { leadId } = req.params;

        if (!mongoose.isValidObjectId(leadId)) {
            return res.status(400).json({
                success: false,
                message: 'Invalid lead ID'
            });
        }

        const lead = await leadsmodel
            .findById(leadId)
            .select('name editHistory');

        if (!lead) {
            return res.status(404).json({
                success: false,
                message: 'Lead not found'
            });
        }

        const history = lead.editHistory || [];

        return res.status(200).json({
            success: true,
            leadName: lead.name,
            total: history.length,
            history: history
                .slice()
                .sort((a, b) => new Date(b.changedAt) - new Date(a.changedAt))
                .map(({ _id, changes, changedBy, changedAt }) => ({
                    id: _id,
                    changes,
                    changedBy,
                    changedAt
                }))
        });

    } catch (error) {
        return res.status(500).json({
            success: false,
            message: error.message
        });
    }
};
const importLeadsExcel = async (req, res) => {
    try {
        if (!req.file) {
            return res.status(400).json({
                success: false,
                message: "Please upload an Excel file"
            });
        }

        const workbook = XLSX.read(req.file.buffer, {
            type: "buffer"
        });

        const sheet = workbook.Sheets[workbook.SheetNames[0]];

        const rows = XLSX.utils.sheet_to_json(sheet, {
            defval: ""
        });

        if (!rows.length) {
            return res.status(400).json({
                success: false,
                message: "Excel file is empty"
            });
        }

        // Excel column names ko normalize karna
        const normalize = (value) =>
            String(value || "")
                .trim()
                .toLowerCase()
                .replace(/[^a-z0-9]/g, "");

        const getValue = (row, aliases) => {
            const key = Object.keys(row).find((column) =>
                aliases.includes(normalize(column))
            );

            return key ? String(row[key] ?? "").trim() : "";
        };

        const validLeads = [];
        const invalidRows = [];

        rows.forEach((row, index) => {
            const lead = {
                name: getValue(row, ["name", "leadname"]),
                email: getValue(row, ["email", "emailaddress"]),
                phone: getValue(row, ["phone", "mobile", "phonenumber"]),
                source: getValue(row, ["source", "leadsource"]),
                interestedProduct: getValue(row, [
                    "interestedproduct", "product"
                ]),
                status: getValue(row, ["status", "leadstatus"]),
                assignedTo: getValue(row, ["assignedto", "assignee"]),
                notes: getValue(row, ["notes", "remarks"])
            };

            if (!lead.name) {
                invalidRows.push({
                    row: index + 2,
                    reason: "Name is required"
                });
                return;
            }

            validLeads.push(lead);
        });

        if (!validLeads.length) {
            return res.status(400).json({
                success: false,
                message: "No valid leads found. Check the Name column.",
                invalidRows
            });
        }

        const insertedLeads = await leadsmodel.insertMany(
            validLeads,
            { ordered: false }
        );


        return res.status(201).json({
            success: true,
            message: "Excel leads imported successfully",

            totalRows: rows.length,
            imported: insertedLeads.length,
            skipped: invalidRows.length,
            invalidRows,

            leads: insertedLeads
        });


    } catch (error) {
        return res.status(500).json({
            success: false,
            message: error.message
        });
    }
};

module.exports = { addLeads, getLeads, getLeadsId, updateLeads, leadsDelete, leadsfilter, searchLeads, getLeadHistory, importLeadsExcel }