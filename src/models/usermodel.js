
const mongoose = require('mongoose');

const userSchema = new mongoose.Schema(
    {
        name: {
            type: String,
            required: true,
            trim: true
        },
        email: {
            type: String,
            required: true,
            unique: true,
            lowercase: true,
            trim: true
        },
        password: {
            type: String,
            required: true
        },
        department: {
            type: String,
            required: true,
            trim: true
        },
        designation: {
            type: String,
            trim: true
        },
        role: {
            type: String,
            required: true,
            enum: ['Admin', 'Manager', 'Employee']
        },
        image: {
            type: String,
            default: ''
        },
        senderEmail: {
            type: String,
            trim: true,
            lowercase: true,
            default: ''
        },
        appPassword: {
            type: String,
            trim: true,
            default: ''
        },
        emailNotificationsEnabled: {
            type: Boolean,
            default: true
        },
        isOnline: {
            type: Boolean,
            default: false
        },
        lastActiveAt: {
            type: Date,
            default: null
        },
        currentTab: {
            type: String,
            trim: true,
            default: ''
        },
        currentPath: {
            type: String,
            trim: true,
            default: ''
        }
    },
    {
        timestamps: true
    }
);


userSchema.index({ department: 1 });
userSchema.index({ role: 1 });
userSchema.index({ isOnline: 1 });

const Users = new mongoose.model('User', userSchema);

module.exports = Users
