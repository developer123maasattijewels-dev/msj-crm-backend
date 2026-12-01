const mongoose = require('mongoose')

const userActivityPresenceSchema = new mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  sessionId: {
    type: String,
    required: true
  },
  currentPath: {
    type: String,
    required: true
  },
  pageTitle: {
    type: String,
    required: true
  },
  pageStartedAt: {
    type: Date,
    required: true
  },
  visibleSince: {
    type: Date,
    default: null
  },
  lastSeen: {
    type: Date,
    required: true
  },
  isVisible: {
    type: Boolean,
    default: true
  },
  sessionActive: {
    type: Boolean,
    default: true
  }
}, { timestamps: true })

userActivityPresenceSchema.index({ userId: 1, sessionId: 1 }, { unique: true })
userActivityPresenceSchema.index({ lastSeen: -1 })
userActivityPresenceSchema.index({ isVisible: 1, lastSeen: 1, visibleSince: 1 })

const userActivityLogSchema = new mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  sessionId: {
    type: String,
    required: true
  },
  pagePath: {
    type: String,
    required: true
  },
  pageTitle: {
    type: String,
    required: true
  },
  startedAt: {
    type: Date,
    required: true
  },
  endedAt: {
    type: Date,
    required: true
  },
  durationSeconds: {
    type: Number,
    required: true,
    min: 0
  }
}, { timestamps: true })

userActivityLogSchema.index({ startedAt: -1 })
userActivityLogSchema.index({ userId: 1, startedAt: -1 })

const UserActivityPresence = mongoose.model('UserActivityPresence', userActivityPresenceSchema)
const UserActivityLog = mongoose.model('UserActivityLog', userActivityLogSchema)

module.exports = { UserActivityPresence, UserActivityLog }
