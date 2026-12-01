const { UserActivityPresence, UserActivityLog } = require('../models/userActivity')

const ACTIVE_WINDOW_MS = 2 * 60 * 1000
const INDIA_OFFSET = '+05:30'

const routeDefinitions = [
  ['/', 'Dashboard'],
  ['/dashboard', 'Dashboard'],
  ['/crmsales', 'CRM & Sales'],
  ['/leads/add', 'Add lead'],
  ['/leads/profile/:id', 'Lead profile'],
  ['/leads', 'Leads'],
  ['/customers/add', 'Add customer'],
  ['/customers', 'Customers'],
  ['/deals/add', 'Add deal'],
  ['/deals', 'Deals'],
  ['/followups/add', 'Add follow-up'],
  ['/followups/view/:id', 'Follow-up details'],
  ['/followups', 'Follow-ups'],
  ['/orders/view/:id', 'Order details'],
  ['/orders', 'Orders'],
  ['/payment', 'Payment'],
  ['/tasks/addtask', 'Add task'],
  ['/tasks/taskview/:id', 'Task details'],
  ['/tasks', 'Tasks'],
  ['/checklists/add', 'Add checklist'],
  ['/checklists/edit/:id', 'Edit checklist'],
  ['/checklists/view/:id', 'Checklist details'],
  ['/checklists', 'Checklists'],
  ['/cheacklists', 'Checklists'],
  ['/users/add-user', 'Add user'],
  ['/users/profile/:id', 'User profile'],
  ['/users', 'Users'],
  ['/permissions', 'Permissions'],
  ['/adminpermission', 'Admin permissions'],
  ['/activity', 'User activity'],
  ['/reports', 'Reports'],
  ['/tickets', 'Tickets'],
  ['/chats', 'Chats'],
  ['/category', 'Categories'],
  ['/hr-onboarding/add', 'HR onboarding'],
  ['/hr-onboarding/candidate/:id', 'Candidate profile'],
  ['/hr-onboarding', 'HR Onboarding'],
  ['/settings', 'Settings'],
  ['/products', 'Products'],
  ['/product', 'Products']
]

const resolvePage = rawPath => {
  const path = typeof rawPath === 'string'
    ? (rawPath.split(/[?#]/, 1)[0].replace(/\/+$/, '') || '/').toLowerCase()
    : ''

  for (const [pattern, title] of routeDefinitions) {
    const matcher = new RegExp(`^${pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/:[^/]+/g, '[^/]+')}$`)
    if (matcher.test(path)) return { path: pattern, title }
  }

  return { path: '/other', title: 'Other page' }
}

const parseSessionId = value => (
  typeof value === 'string' && /^[a-zA-Z0-9_-]{8,100}$/.test(value)
    ? value
    : null
)

const trackPresence = async (req, res, next) => {
  try {
    const sessionId = parseSessionId(req.body?.sessionId)
    const page = resolvePage(req.body?.path)

    if (!sessionId || !req.body?.path) {
      return res.status(400).json({ success: false, message: 'A valid session and page path are required.' })
    }

    const now = new Date()
    if (req.authUser.role?.toLowerCase() === 'admin') {
      await UserActivityPresence.updateOne(
        { userId: req.authUser._id, sessionId },
        { $set: { isVisible: false, sessionActive: false, visibleSince: null, lastSeen: now } }
      )
      return res.status(200).json({ success: true, tracked: false })
    }

    const presence = await UserActivityPresence.findOne({
      userId: req.authUser._id,
      sessionId
    })

    const isVisible = req.body.isVisible === true
    const routeChanged = presence && presence.currentPath !== page.path
    const visibilityChanged = presence && presence.isVisible !== isVisible
    const shouldCloseVisibleSegment = presence?.isVisible &&
      presence.visibleSince &&
      (routeChanged || (visibilityChanged && !isVisible))

    if (shouldCloseVisibleSegment && presence.visibleSince < now) {
      const durationSeconds = Math.max(0, Math.floor((now - presence.visibleSince) / 1000))
      await UserActivityLog.create({
        userId: req.authUser._id,
        sessionId,
        pagePath: presence.currentPath,
        pageTitle: presence.pageTitle,
        startedAt: presence.visibleSince,
        endedAt: now,
        durationSeconds
      })
    }

    const presenceUpdate = {
      $set: {
        currentPath: page.path,
        pageTitle: page.title,
        lastSeen: now,
        isVisible,
        sessionActive: true,
        ...(routeChanged ? { pageStartedAt: now } : {}),
        ...(isVisible && (routeChanged || visibilityChanged) ? { visibleSince: now } : {}),
        ...(!isVisible && (routeChanged || visibilityChanged) ? { visibleSince: null } : {})
      }
    }

    if (!presence) {
      presenceUpdate.$setOnInsert = { pageStartedAt: now }
      if (isVisible) presenceUpdate.$setOnInsert.visibleSince = now
      else presenceUpdate.$setOnInsert.visibleSince = null
    }

    await UserActivityPresence.findOneAndUpdate(
      { userId: req.authUser._id, sessionId },
      presenceUpdate,
      { new: true, upsert: true, runValidators: true }
    )

    return res.status(200).json({ success: true })
  } catch (error) {
    return next(error)
  }
}

const endPresence = async (req, res, next) => {
  try {
    const sessionId = parseSessionId(req.body?.sessionId)
    if (!sessionId) {
      return res.status(400).json({ success: false, message: 'A valid session is required.' })
    }

    const presence = await UserActivityPresence.findOne({
      userId: req.authUser._id,
      sessionId
    })
    if (!presence) return res.status(200).json({ success: true })

    const now = new Date()
    if (presence.isVisible && presence.visibleSince && presence.visibleSince < now) {
      await UserActivityLog.create({
        userId: req.authUser._id,
        sessionId,
        pagePath: presence.currentPath,
        pageTitle: presence.pageTitle,
        startedAt: presence.visibleSince,
        endedAt: now,
        durationSeconds: Math.max(0, Math.floor((now - presence.visibleSince) / 1000))
      })
    }

    await UserActivityPresence.updateOne(
      { userId: req.authUser._id, sessionId },
      { $set: { isVisible: false, sessionActive: false, visibleSince: null, lastSeen: now } }
    )

    return res.status(200).json({ success: true })
  } catch (error) {
    return next(error)
  }
}

const getDailyActivity = async (req, res, next) => {
  try {
    const date = typeof req.query.date === 'string' ? req.query.date : ''
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return res.status(400).json({ success: false, message: 'Provide a date in YYYY-MM-DD format.' })
    }

    const [year, month, day] = date.split('-').map(Number)
    const calendarDate = new Date(Date.UTC(year, month - 1, day))
    if (
      Number.isNaN(calendarDate.getTime()) ||
      calendarDate.getUTCFullYear() !== year ||
      calendarDate.getUTCMonth() !== month - 1 ||
      calendarDate.getUTCDate() !== day
    ) {
      return res.status(400).json({ success: false, message: 'The requested date is invalid.' })
    }
    const dayStart = new Date(`${date}T00:00:00.000${INDIA_OFFSET}`)
    const dayEnd = new Date(dayStart.getTime() + 24 * 60 * 60 * 1000)
    const now = new Date()
    const cutoff = new Date(now.getTime() - ACTIVE_WINDOW_MS)

    const [activePresence, visits] = await Promise.all([
      UserActivityPresence.find({ lastSeen: { $gte: cutoff }, sessionActive: true })
        .populate('userId', 'name role department designation')
        .sort({ lastSeen: -1 })
        .lean(),
      UserActivityLog.find({ startedAt: { $lt: dayEnd }, endedAt: { $gt: dayStart } })
        .populate('userId', 'name role department designation')
        .sort({ startedAt: -1 })
        .lean()
    ])
    const employeePresence = activePresence.filter(
      presence => presence.userId && presence.userId.role?.toLowerCase() !== 'admin'
    )
    const employeeVisits = visits.filter(
      visit => visit.userId && visit.userId.role?.toLowerCase() !== 'admin'
    )

    const dailyVisits = employeeVisits.map(visit => {
      const startedAt = new Date(Math.max(new Date(visit.startedAt).getTime(), dayStart.getTime()))
      const endedAt = new Date(Math.min(new Date(visit.endedAt).getTime(), dayEnd.getTime()))
      return {
        ...visit,
        startedAt,
        endedAt,
        durationSeconds: Math.max(0, Math.floor((endedAt - startedAt) / 1000)),
        inProgress: false
      }
    })

    const openPresence = await UserActivityPresence.find({
      isVisible: true,
      visibleSince: { $lt: dayEnd },
      lastSeen: { $gte: dayStart }
    })
      .populate('userId', 'name role department designation')
      .lean()

    for (const presence of openPresence) {
      if (!presence.userId || presence.userId.role?.toLowerCase() === 'admin') continue
      const startedAt = new Date(Math.max(new Date(presence.visibleSince).getTime(), dayStart.getTime()))
      const endedAt = new Date(Math.min(
        new Date(presence.lastSeen).getTime(),
        dayEnd.getTime(),
        now.getTime()
      ))
      if (endedAt <= startedAt) continue

      dailyVisits.push({
        _id: `open-${presence._id}`,
        userId: presence.userId,
        sessionId: presence.sessionId,
        pagePath: presence.currentPath,
        pageTitle: presence.pageTitle,
        startedAt,
        endedAt,
        durationSeconds: Math.floor((endedAt - startedAt) / 1000),
        inProgress: dayStart <= now && now < dayEnd &&
          presence.lastSeen >= cutoff && presence.isVisible
      })
    }

    dailyVisits.sort((first, second) => new Date(second.startedAt) - new Date(first.startedAt))

    return res.status(200).json({
      success: true,
      date,
      activeUsers: employeePresence.map(presence => ({
        sessionId: presence.sessionId,
        user: presence.userId,
        currentPath: presence.currentPath,
        pageTitle: presence.pageTitle,
        pageStartedAt: presence.pageStartedAt,
        lastSeen: presence.lastSeen,
        isVisible: presence.isVisible
      })),
      visits: dailyVisits
    })
  } catch (error) {
    return next(error)
  }
}

module.exports = { trackPresence, endPresence, getDailyActivity }
