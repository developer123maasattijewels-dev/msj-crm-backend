const Party = require('../models/Party')

const addParty = async (req, res) => {
    try {
        const party = await Party.create({
            partyName: req.body.partyName,
            crmName: req.body.crmName,
            contactNumber: req.body.contactNumber,
            email: req.body.email,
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
        const parties = await Party.find().sort({ createdAt: -1 })
        return res.status(200).json({ success: true, parties })
    } catch (error) {
        return res.status(500).json({
            success: false,
            message: error.message,
        })
    }
}

module.exports = { addParty, getParties }
