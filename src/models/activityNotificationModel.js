const mongoose = require('mongoose');

const activityNotificationSchema = new mongoose.Schema(
    {
        recipient: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User',
            required: true,
            index: true
        },
        title: {
            type: String,
            required: true,
            trim: true
        },
        message: {
            type: String,
            required: true,
            trim: true
        },
        type: {
            type: String,
            enum: [
                'ticket_created',
                'ticket_updated',
                'ticket_reply',
                'ticket_assigned',
                'po_created',
                'checklist_created',
                'checklist_assigned',
                'checklist_due',
                'task_assigned',
                'task_completed',
                'lead_assigned',
                'interview_created',
                'interview_updated',
                'employee_onboarded',
                'employee_updated',
                'chat_message',
                'order_created',
                'order_crm_assigned',
                'order_inventory_verified',
                'order_jobcard_created'
            ],
            required: true
        },
        entityType: {
            type: String,
            enum: ['ticket', 'checklist', 'task', 'lead', 'interview', 'employee', 'system', 'conversation', 'order'],
            default: 'system'
        },
        entityId: {
            type: String,
            default: '',
            trim: true
        },
        route: {
            type: String,
            default: '/dashboard',
            trim: true
        },
        isRead: {
            type: Boolean,
            default: false
        },
        readAt: {
            type: Date,
            default: null
        }
    },
    {
        timestamps: true
    }
);

// Auto-delete activity notifications after 15 days to save storage.
activityNotificationSchema.index(
    { createdAt: 1 },
    { expireAfterSeconds: 15 * 24 * 60 * 60 }
);

const ActivityNotification = mongoose.models.ActivityNotification ||
    mongoose.model('ActivityNotification', activityNotificationSchema);

module.exports = ActivityNotification;

