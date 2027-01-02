const mongoose = require('mongoose');

const PRODUCTION_PROCESSES = [
  'Job No.',
  'Pre Bagging',
  'CAD Design',
  'Diamond Bagging',
  'Polki Bagging',
  'Colour Stone Bagging',
  'Camming',
  'Casting',
  'Filling 1st',
  'Ghat',
  'Filling 2nd',
  'Machine Polish',
  'Pre Polish',
  'Diamond Setting',
  'Diamond QC',
  'Final Polish',
  'Rhodium',
  'Polki Setting',
  'Puwai',
  'Final QC',
];

const FOLLOWUP_STATUSES = [
  'Pending',
  'In Progress',
  'Delayed',
  'On Hold',
  'Completed',
];

const REQUEST_STATUSES = [
  'Awaiting PC',
  'Accepted',
  'Follow-up Active',
  'Completed',
];

const PRIORITY_LEVELS = ['Urgent', 'Important', 'Normal'];

const DELAY_REASONS = [
  '',
  'Material / Stone Pending',
  'Gold / Metal Shortage',
  'CAD / Design Approval Pending',
  'Karigar Unavailable',
  'Machine Maintenance',
  'QC Rework Required',
  'Waiting for Previous Stage',
  'Client Change Request',
  'Vendor Delay',
  'Other',
];

const dailyLogSchema = new mongoose.Schema(
  {
    date: { type: String, required: true, trim: true, maxlength: 10 },
    timestamp: { type: Date, default: Date.now },
    updatedBy: { type: String, required: true, trim: true, maxlength: 120 },
    updatedByUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    updatedByRole: { type: String, default: '', trim: true, maxlength: 60 },
    karigar: { type: String, default: '', trim: true, maxlength: 120 },
    process: { type: String, enum: PRODUCTION_PROCESSES, required: true },
    completedStage: { type: String, default: null, trim: true, maxlength: 60 },
    status: { type: String, enum: FOLLOWUP_STATUSES, required: true },
    delayReason: { type: String, default: '', trim: true, maxlength: 100 },
    committedDate: { type: String, default: '', trim: true, maxlength: 10 },
    nextFollowUpDate: { type: String, default: '', trim: true, maxlength: 10 },
    remark: { type: String, required: true, trim: true, maxlength: 1500 },
  },
  { _id: true }
);

const historyEntrySchema = new mongoose.Schema(
  {
    action: {
      type: String,
      enum: [
        'requested',
        'accepted',
        'created',
        'daily_followup',
        'status_update',
        'stage_advance',
        'reminder',
        'edited',
        'deleted',
      ],
      required: true,
    },
    actor: { type: String, required: true, trim: true, maxlength: 120 },
    actorUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    actorRole: { type: String, default: '', trim: true, maxlength: 60 },
    timestamp: { type: Date, default: Date.now },
    processFrom: { type: String, default: '', trim: true, maxlength: 60 },
    processTo: { type: String, default: '', trim: true, maxlength: 60 },
    statusFrom: { type: String, default: '', trim: true, maxlength: 60 },
    statusTo: { type: String, default: '', trim: true, maxlength: 60 },
    dateFrom: { type: String, default: '', trim: true, maxlength: 10 },
    dateTo: { type: String, default: '', trim: true, maxlength: 10 },
    delayReason: { type: String, default: '', trim: true, maxlength: 100 },
    employee: { type: String, default: '', trim: true, maxlength: 120 },
    note: { type: String, default: '', trim: true, maxlength: 1500 },
  },
  { _id: true }
);

const pcFollowUpSchema = new mongoose.Schema(
  {
    source: {
      type: String,
      enum: ['crm_request', 'pc_direct'],
      default: 'crm_request',
      index: true,
    },
    requestStatus: {
      type: String,
      enum: REQUEST_STATUSES,
      default: 'Awaiting PC',
      index: true,
    },
    requestedBy: { type: String, required: true, trim: true, maxlength: 120 },
    requestedByUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null, index: true },
    requestedAt: { type: Date, default: Date.now },
    requestNote: { type: String, default: '', trim: true, maxlength: 1500 },

    orderRefId: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', default: null },
    orderId: { type: String, required: true, trim: true, maxlength: 80 },
    articleNo: { type: String, required: true, trim: true, uppercase: true, maxlength: 80 },
    jobCardNo: { type: String, required: true, trim: true, uppercase: true, maxlength: 80 },
    jobCardDate: { type: String, default: '', trim: true, maxlength: 10 },
    skuCode: { type: String, default: '', trim: true, uppercase: true, maxlength: 80 },
    clientCode: { type: String, default: '', trim: true, uppercase: true, maxlength: 80 },
    itemName: { type: String, required: true, trim: true, maxlength: 200 },
    purity: { type: String, default: '', trim: true, maxlength: 80 },
    grossWeight: { type: String, default: '', trim: true, maxlength: 40 },

    // Normalized keys for DB-level duplicate protection (only active non-deleted records)
    normalizedOrderId: { type: String, required: true, trim: true, uppercase: true },
    normalizedArticleNo: { type: String, required: true, trim: true, uppercase: true },
    normalizedJobCardNo: { type: String, required: true, trim: true, uppercase: true },

    crmName: { type: String, required: true, trim: true, maxlength: 120 },
    crmUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null, index: true },
    assignedPC: { type: String, required: true, trim: true, maxlength: 120 },
    assignedPCUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null, index: true },
    productionLead: { type: String, default: '', trim: true, maxlength: 120 },
    productionLeadUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },

    process: {
      type: String,
      enum: PRODUCTION_PROCESSES,
      default: 'Job No.',
      index: true,
    },
    completedProcesses: {
      type: [String],
      default: [],
    },
    priority: {
      type: String,
      enum: PRIORITY_LEVELS,
      default: 'Normal',
      index: true,
    },
    dueDate: { type: String, required: true, trim: true, maxlength: 10, index: true },
    committedDate: { type: String, default: '', trim: true, maxlength: 10, index: true },
    nextFollowUpDate: { type: String, default: '', trim: true, maxlength: 10, index: true },

    status: {
      type: String,
      enum: FOLLOWUP_STATUSES,
      default: 'Pending',
      index: true,
    },
    delayReason: { type: String, enum: DELAY_REASONS, default: '' },
    delayNote: { type: String, default: '', trim: true, maxlength: 1000 },
    latestRemark: { type: String, default: '', trim: true, maxlength: 1500 },

    lastFollowUpAt: { type: Date, default: Date.now },
    completedAt: { type: Date, default: null },

    dailyLogs: { type: [dailyLogSchema], default: [] },
    history: { type: [historyEntrySchema], default: [] },

    // Soft-delete preserves full accountability audit trail
    isDeleted: { type: Boolean, default: false, index: true },
    deletedAt: { type: Date, default: null },
    deletedBy: { type: String, default: '', trim: true, maxlength: 120 },
    deletedByUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  {
    timestamps: true,
  }
);

// Prevent duplicate active Job Cards even under concurrent requests
pcFollowUpSchema.index(
  { normalizedJobCardNo: 1 },
  {
    unique: true,
    partialFilterExpression: { isDeleted: false },
    name: 'uniq_active_jobcard',
  }
);

// Prevent duplicate active Article + Order combinations
pcFollowUpSchema.index(
  { normalizedArticleNo: 1, normalizedOrderId: 1 },
  {
    unique: true,
    partialFilterExpression: { isDeleted: false },
    name: 'uniq_active_article_order',
  }
);

pcFollowUpSchema.index({ isDeleted: 1, status: 1, priority: 1, committedDate: 1 });
pcFollowUpSchema.index({ isDeleted: 1, assignedPCUserId: 1, requestStatus: 1 });
pcFollowUpSchema.index({ isDeleted: 1, crmUserId: 1, status: 1 });

const PcFollowUp =
  mongoose.models.PcFollowUp || mongoose.model('PcFollowUp', pcFollowUpSchema);

module.exports = {
  PcFollowUp,
  PRODUCTION_PROCESSES,
  FOLLOWUP_STATUSES,
  REQUEST_STATUSES,
  PRIORITY_LEVELS,
  DELAY_REASONS,
};
