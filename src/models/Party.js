const mongoose = require('mongoose')

const partySchema = new mongoose.Schema(
    {
        partyName: {
            type: String,
            required: true,
            trim: true,
        },
        crmName: {
            type: String,
            required: true,
            trim: true,
        },
        contactNumber: {
            type: String,
            required: true,
            trim: true,
        },
        email: {
            type: String,
            required: true,
            trim: true,
            lowercase: true,
        },
        accountantName: {
            type: String,
            required: true,
            trim: true,
        },
        accountantContactNumber: {
            type: String,
            required: true,
            trim: true,
        },
        accountantEmail: {
            type: String,
            required: true,
            trim: true,
            lowercase: true,
        },
    },
    { timestamps: true }
)

module.exports = mongoose.model('Party', partySchema)
