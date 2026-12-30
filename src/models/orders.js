const mongoose = require('mongoose');

const customFieldDefinitionSchema = new mongoose.Schema(
    {
        id: {
            type: String,
            required: true
        },
        label: {
            type: String,
            required: true
        },
        type: {
            type: String,
            required: true
        },
        placeholder: {
            type: String,
            default: ''
        },
        required: {
            type: Boolean,
            default: false
        },
        options: {
            type: [String],
            default: []
        }
    },
    { _id: false }
);

const orderSchema = new mongoose.Schema(
    {
        orderId: {
            type: String,
            unique: true,
            required: true
        },

        formId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'OrderForm'
        },

        formType: {
            type: String,
            default: ''
        },

        customer: {
            type: String,
            default: ''
        },

        product: {
            type: String,
            default: ''
        },

        phone: {
            type: String,
            default: ''
        },

        amount: {
            type: Number,
            default: 0
        },

        date: {
            type: String,
            default: ''
        },

        customFieldDefinitions: {
            type: [customFieldDefinitionSchema],
            default: []
        },

        customFields: {
            type: mongoose.Schema.Types.Mixed,
            default: {}
        },

        status: {
            type: String,
            default: 'Processing'
        },

        inventoryStatus: {
            type: String,
            default: 'Pending Verification'
        },

        inventoryDetails: {
            type: mongoose.Schema.Types.Mixed,
            default: () => ({})
        },

        workflowStage: {
            type: String,
            enum: ['pending_inventory', 'pending_jobcard', 'completed'],
            default: 'pending_inventory'
        },

        inventoryCategory: {
            type: String,
            default: '',
            trim: true
        },

        jobCardCategory: {
            type: String,
            default: '',
            trim: true
        },

        crmName: {
            type: String,
            default: '',
            trim: true
        },

        crmEmail: {
            type: String,
            default: '',
            trim: true,
            lowercase: true
        },

        jobCardNo: {
            type: String,
            default: '',
            trim: true
        },

        jobCardDate: {
            type: String,
            default: ''
        },

        jobCardCreatedBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User',
            default: null
        },

        jobCardCreatedAt: {
            type: Date,
            default: null
        },

        deletedJobCards: {
            type: [
                {
                    jobCardNo: {
                        type: String,
                        default: '',
                        trim: true
                    },
                    jobCardDate: {
                        type: String,
                        default: ''
                    },
                    createdBy: {
                        type: mongoose.Schema.Types.ObjectId,
                        ref: 'User',
                        default: null
                    },
                    createdAt: {
                        type: Date,
                        default: null
                    },
                    deletedBy: {
                        type: mongoose.Schema.Types.ObjectId,
                        ref: 'User',
                        default: null
                    },
                    deletedByName: {
                        type: String,
                        default: '',
                        trim: true
                    },
                    deletedAt: {
                        type: Date,
                        default: Date.now
                    }
                }
            ],
            default: []
        },

        payment: {
            type: String,
            default: 'Pending'
        },

        hasReceipt: {
            type: Boolean,
            default: false
        },

        receiptNo: {
            type: String,
            default: ''
        },

        receiptDate: {
            type: Date
        },

        images: {
            type: [String],
            default: []
        },

        createdBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User'
        },

        isDeleted: {
            type: Boolean,
            default: false
        },

        deletedAt: {
            type: Date,
            default: null
        },

        deletedBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User',
            default: null
        }
    },
    { timestamps: true }
);

// Indexes for fast filtering, sorting, and permission-scoped pagination
orderSchema.index({ isDeleted: 1, createdAt: -1, _id: -1 });
orderSchema.index({ isDeleted: 1, status: 1, createdAt: -1 });
orderSchema.index({ isDeleted: 1, payment: 1, createdAt: -1 });
orderSchema.index({ isDeleted: 1, workflowStage: 1, createdAt: -1 });
orderSchema.index({ isDeleted: 1, amount: -1, createdAt: -1 });
orderSchema.index({ createdBy: 1 });
orderSchema.index({ crmEmail: 1 });
orderSchema.index({ jobCardNo: 1 });

const Order = mongoose.model('Order', orderSchema);
module.exports = Order;
