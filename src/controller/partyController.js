const Party = require('../models/Party')
const mongoose = require('mongoose')

const partyFields = [
    'partyName',
    'crmName',
    'contactNumber',
    'email',
    'address',
    'accountantName',
    'accountantContactNumber',
    'accountantEmail',
]

const addParty = async (req, res) => {
    try {
        const party = await Party.create({
            partyName: req.body.partyName,
            crmName: req.body.crmName,
            contactNumber: req.body.contactNumber,
            email: req.body.email,
            address: req.body.address,
            accountantName: req.body.accountantName,
            accountantContactNumber: req.body.accountantContactNumber,
            accountantEmail: req.body.accountantEmail,
        })

        return res.status(201).json({
            success: true,
            message: 'Party added successfully',
            party,
        })
    } catch (error) {
        const statusCode = error.name === 'ValidationError' ? 400 : 500
        return res.status(statusCode).json({
            success: false,
            message: error.message,
        })
    }
}

const getParties = async (_req, res) => {
    try {
        const parties = await Party.find().sort({ createdAt: -1 }).lean()
        return res.status(200).json({ success: true, parties })
    } catch (error) {
        return res.status(500).json({
            success: false,
            message: error.message,
        })
    }
}

const updateParty = async (req, res) => {
    try {
        const { id } = req.params
        if (!mongoose.isValidObjectId(id)) {
            return res.status(400).json({ success: false, message: 'Invalid party ID' })
        }

        const updates = {}
        for (const field of partyFields) {
            if (Object.prototype.hasOwnProperty.call(req.body || {}, field)) {
                updates[field] = req.body[field]
            }
        }
        if (Object.keys(updates).length === 0) {
            return res.status(400).json({ success: false, message: 'No party fields provided to update' })
        }

        const party = await Party.findByIdAndUpdate(id, updates, {
            new: true,
            runValidators: true,
        })
        if (!party) {
            return res.status(404).json({ success: false, message: 'Party not found' })
        }

        return res.status(200).json({ success: true, message: 'Party updated successfully', party })
    } catch (error) {
        const statusCode = error.name === 'ValidationError' ? 400 : 500
        return res.status(statusCode).json({ success: false, message: error.message })
    }
}

const deleteParty = async (req, res) => {
    try {
        const { id } = req.params
        if (!mongoose.isValidObjectId(id)) {
            return res.status(400).json({ success: false, message: 'Invalid party ID' })
        }

        const party = await Party.findByIdAndDelete(id)
        if (!party) {
            return res.status(404).json({ success: false, message: 'Party not found' })
        }
        return res.status(200).json({ success: true, message: 'Party deleted successfully', party })
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message })
    }
}

module.exports = { addParty, getParties, updateParty, deleteParty }
