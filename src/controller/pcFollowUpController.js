const mongoose = require('mongoose');
const Users = require('../models/usermodel');
const ActivityNotification = require('../models/activityNotificationModel');
const { getIO } = require('../sockets/socket');
const {
  PcFollowUp,
  PRODUCTION_PROCESSES,
  FOLLOWUP_STATUSES,
  PRIORITY_LEVELS,
  DELAY_REASONS,
} = require('../models/pcFollowUpModel');

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_BATCH_SIZE = 50;

const ROLE_LABELS = {
  admin: 'Admin / Management',
  pc: 'PC Team',
  crm: 'CRM Team',
  production: 'Production',
};

const normalizeKey = (value) =>
  String(value || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');

const cleanStr = (value, maxLen = 200) =>
  String(value || '')
    .trim()
    .slice(0, maxLen);

const escapeRegex = (value) =>
  String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const getTodayIST = () => {
  const now = new Date();
  const ist = new Date(now.toLocaleString('en-US', { timeZone: 'Asia/Kolkata' }));
  const y = ist.getFullYear();
  const m = String(ist.getMonth() + 1).padStart(2, '0');
  const d = String(ist.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

const addDaysISO = (baseISO, days) => {
  const [y, m, d] = (DATE_RE.test(baseISO) ? baseISO : getTodayIST()).split('-').map(Number);
  const dt = new Date(y, m - 1, d + days);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(
    dt.getDate()
  ).padStart(2, '0')}`;
};

const getProcessIndex = (processName) => {
  const idx = PRODUCTION_PROCESSES.findIndex(
    (p) => p.toLowerCase() === String(processName || '').trim().toLowerCase()
  );
  return idx >= 0 ? idx : 0;
};

const getNextProcess = (processName) => {
  const idx = getProcessIndex(processName);
  return idx < PRODUCTION_PROCESSES.length - 1 ? PRODUCTION_PROCESSES[idx + 1] : null;
};

const resolveRoleKey = (user) => {
  if (!user) return 'crm';
  const role = String(user.role || '').trim().toLowerCase();
  const dept = String(user.department || '').trim().toLowerCase();
  const desig = String(user.designation || '').trim().toLowerCase();

  if (role === 'admin' || role === 'superadmin' || role === 'owner') return 'admin';
  if (dept === 'pc' || desig.includes('production control') || desig.includes('pc ')) return 'pc';
  if (
    dept === 'production' ||
    dept === 'manufacturing' ||
    desig.includes('karigar') ||
    desig.includes('production')
  ) {
    return 'production';
  }
  if (dept === 'crm' || dept === 'sales' || desig.includes('crm') || desig.includes('sales')) {
    return 'crm';
  }
  return role === 'manager' ? 'pc' : 'crm';
};

const exactNameRegex = (name) => {
  const cleaned = cleanStr(name, 120);
  if (!cleaned) return null;
  return new RegExp(`^${escapeRegex(cleaned)}$`, 'i');
};

const resolveUserDoc = async (userId, name) => {
  if (userId && mongoose.isValidObjectId(userId)) {
    const byId = await Users.findById(userId).select('_id name department role').lean();
    if (byId) return byId;
  }
  const rx = exactNameRegex(name);
  if (rx) {
    const byName = await Users.findOne({ name: rx }).select('_id name department role').lean();
    if (byName) return byName;
  }
  return null;
};

const isOwnerOfRecord = (record, user, roleKey) => {
  if (!record || !user) return false;
  if (roleKey === 'admin') return true;

  const uid = String(user._id);
  const nameLower = String(user.name || '').trim().toLowerCase();

  if (roleKey === 'crm') {
    if (record.crmUserId && String(record.crmUserId) === uid) return true;
    if (record.requestedByUserId && String(record.requestedByUserId) === uid) return true;
    if (nameLower && String(record.crmName || '').trim().toLowerCase() === nameLower) return true;
    if (nameLower && String(record.requestedBy || '').trim().toLowerCase() === nameLower) return true;
    return false;
  }

  if (roleKey === 'pc') {
    if (record.assignedPCUserId && String(record.assignedPCUserId) === uid) return true;
    if (nameLower && String(record.assignedPC || '').trim().toLowerCase() === nameLower) return true;
    return false;
  }

  if (roleKey === 'production') {
    return true;
  }

  return false;
};

const serializeRecord = (doc, roleKey) => {
  const obj = typeof doc.toObject === 'function' ? doc.toObject() : { ...doc };
  const id = String(obj._id);

  // Strip sensitive client & internal CRM request fields for floor Production role
  const isProd = roleKey === 'production';

  return {
    id,
    _id: id,
    source: obj.source,
    requestStatus: obj.requestStatus,
    requestedBy: isProd ? '' : obj.requestedBy,
    requestedByUserId: isProd ? null : obj.requestedByUserId,
    requestedAt: obj.requestedAt,
    requestNote: isProd ? '' : obj.requestNote,
    orderRefId: obj.orderRefId || null,
    orderId: obj.orderId,
    articleNo: obj.articleNo,
    jobCardNo: obj.jobCardNo,
    jobCardDate: obj.jobCardDate,
    skuCode: obj.skuCode,
    clientCode: isProd ? '' : obj.clientCode,
    itemName: obj.itemName,
    purity: obj.purity,
    grossWeight: obj.grossWeight,
    crmName: isProd ? '' : obj.crmName,
    crmUserId: isProd ? null : obj.crmUserId,
    assignedPC: obj.assignedPC,
    assignedPCUserId: obj.assignedPCUserId,
    productionLead: obj.productionLead,
    process: obj.process,
    completedProcesses: obj.completedProcesses || [],
    priority: obj.priority,
    dueDate: obj.dueDate,
    committedDate: obj.committedDate || obj.dueDate,
    nextFollowUpDate: obj.nextFollowUpDate,
    status: obj.status,
    delayReason: obj.delayReason,
    delayNote: obj.delayNote,
    latestRemark: obj.latestRemark,
    createdAt: obj.createdAt,
    updatedAt: obj.updatedAt,
    lastFollowUpAt: obj.lastFollowUpAt,
    completedAt: obj.completedAt,
    dailyLogs: (obj.dailyLogs || []).map((l) => ({
      id: String(l._id || l.id || ''),
      date: l.date,
      timestamp: l.timestamp,
      updatedBy: l.updatedBy,
      updatedByRole: l.updatedByRole,
      karigar: l.karigar,
      process: l.process,
      completedStage: l.completedStage || null,
      status: l.status,
      delayReason: l.delayReason || '',
      committedDate: l.committedDate || '',
      nextFollowUpDate: l.nextFollowUpDate || '',
      remark: l.remark,
    })),
    history: (obj.history || [])
      .filter((h) => !(isProd && h.action === 'requested'))
      .map((h) => ({
        id: String(h._id || h.id || ''),
        action: h.action,
        actor: h.actor,
        actorRole: h.actorRole,
        timestamp: h.timestamp,
        processFrom: h.processFrom || '',
        processTo: h.processTo || '',
        statusFrom: h.statusFrom || '',
        statusTo: h.statusTo || '',
        dateFrom: h.dateFrom || '',
        dateTo: h.dateTo || '',
        delayReason: h.delayReason || '',
        employee: h.employee || '',
        note: h.note || '',
      })),
  };
};

// Safe real-time notification + Socket.IO push (never breaks primary DB write)
const emitSafeNotifications = async ({
  targetUserIds = [],
  title,
  message,
  notifType = 'order_crm_assigned',
  entityId = '',
  eventPayload = {},
}) => {
  const uniqueIds = [
    ...new Set(
      targetUserIds
        .filter((id) => id && mongoose.isValidObjectId(id))
        .map((id) => String(id))
    ),
  ];

  // In-app notification bell records (reusing existing ActivityNotification enum safely)
  if (uniqueIds.length && title && message) {
    await Promise.allSettled(
      uniqueIds.map((uid) =>
        ActivityNotification.create({
          recipient: uid,
          title: cleanStr(title, 140),
          message: cleanStr(message, 400),
          type: notifType,
          entityType: 'order',
          entityId: cleanStr(entityId, 80),
          route: '/pcfollowups',
        })
      )
    );
  }

  // Real-time Socket.IO event
  try {
    const io = getIO();
    if (io) {
      if (uniqueIds.length) {
        uniqueIds.forEach((uid) => {
          io.to(`user_${uid}`).emit('pc_followup_updated', eventPayload);
        });
      }
      io.emit('pc_followup_sync', { ts: Date.now(), ...eventPayload });
    }
  } catch {
    // Socket might not be initialized in standalone scripts; ignore safely
  }
};

const handleMongoDuplicateError = (err, res) => {
  if (err && err.code === 11000) {
    const key = Object.keys(err.keyPattern || {})[0] || '';
    const message =
      key === 'normalizedJobCardNo'
        ? 'Duplicate Job Card No. — an active follow-up already exists for this Job Card.'
        : 'Duplicate Article & Order — this article is already tracked in Follow-ups.';
    return res.status(409).json({ success: false, message });
  }
  return null;
};

// ─── GET /pc-followup ────────────────────────────────────────────────────────
const listFollowUps = async (req, res) => {
  try {
    const user = req.authUser;
    const roleKey = resolveRoleKey(user);
    const scope = String(req.query.scope || 'mine').toLowerCase();

    const filter = { isDeleted: false };

    if (roleKey === 'crm') {
      const rx = exactNameRegex(user.name);
      filter.$or = [
        { crmUserId: user._id },
        { requestedByUserId: user._id },
        ...(rx ? [{ crmName: rx }, { requestedBy: rx }] : []),
      ];
    } else if (roleKey === 'pc' && scope !== 'team') {
      const rx = exactNameRegex(user.name);
      filter.$or = [
        { assignedPCUserId: user._id },
        ...(rx ? [{ assignedPC: rx }] : []),
      ];
    } else if (roleKey === 'production') {
      const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
      filter.$or = [
        { status: { $ne: 'Completed' } },
        { completedAt: { $gte: sevenDaysAgo } },
      ];
    }

    // Optional strict query filters (validated against enums)
    const statusQ = cleanStr(req.query.status, 40);
    if (statusQ && FOLLOWUP_STATUSES.includes(statusQ)) filter.status = statusQ;

    const priorityQ = cleanStr(req.query.priority, 40);
    if (priorityQ && PRIORITY_LEVELS.includes(priorityQ)) filter.priority = priorityQ;

    const processQ = cleanStr(req.query.process, 60);
    if (processQ && PRODUCTION_PROCESSES.includes(processQ)) filter.process = processQ;

    const searchQ = cleanStr(req.query.search, 120);
    if (searchQ) {
      const rx = new RegExp(escapeRegex(searchQ), 'i');
      filter.$and = (filter.$and || []).concat([
        {
          $or: [
            { articleNo: rx },
            { jobCardNo: rx },
            { orderId: rx },
            { skuCode: rx },
            { itemName: rx },
            { assignedPC: rx },
            { productionLead: rx },
            ...(roleKey !== 'production' ? [{ crmName: rx }, { clientCode: rx }] : []),
          ],
        },
      ]);
    }

    const docs = await PcFollowUp.find(filter).sort({ updatedAt: -1 }).limit(1000).lean();

    return res.json({
      success: true,
      roleKey,
      roleLabel: ROLE_LABELS[roleKey] || 'User',
      actor: {
        id: String(user._id),
        name: user.name,
        department: user.department || '',
        role: user.role || '',
      },
      data: docs.map((d) => serializeRecord(d, roleKey)),
    });
  } catch (err) {
    console.error('[PcFollowUp] list error:', err);
    return res.status(500).json({ success: false, message: 'Failed to load follow-ups.' });
  }
};

// ─── GET /pc-followup/:id ────────────────────────────────────────────────────
const getFollowUpById = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ success: false, message: 'Invalid follow-up ID.' });
    }

    const doc = await PcFollowUp.findOne({ _id: id, isDeleted: false }).lean();
    if (!doc) {
      return res.status(404).json({ success: false, message: 'Follow-up record not found.' });
    }

    const roleKey = resolveRoleKey(req.authUser);
    if (!isOwnerOfRecord(doc, req.authUser, roleKey) && roleKey !== 'pc') {
      return res.status(403).json({ success: false, message: 'Access denied to this follow-up.' });
    }

    return res.json({ success: true, data: serializeRecord(doc, roleKey) });
  } catch (err) {
    console.error('[PcFollowUp] getById error:', err);
    return res.status(500).json({ success: false, message: 'Failed to load follow-up.' });
  }
};

// ─── POST /pc-followup/batch-request (CRM / Admin → PC) ──────────────────────
const createBatchRequest = async (req, res) => {
  try {
    const user = req.authUser;
    const roleKey = resolveRoleKey(user);

    if (!['crm', 'admin'].includes(roleKey)) {
      return res.status(403).json({
        success: false,
        message: 'Only CRM or Admin can assign follow-up requests to PC.',
      });
    }

    const { rows, assignedPC, assignedPCUserId, commonNote } = req.body || {};
    if (!Array.isArray(rows) || rows.length === 0) {
      return res.status(400).json({ success: false, message: 'Add at least one article row.' });
    }
    if (rows.length > MAX_BATCH_SIZE) {
      return res.status(400).json({
        success: false,
        message: `Maximum ${MAX_BATCH_SIZE} articles allowed in a single batch.`,
      });
    }

    const pcUser = await resolveUserDoc(assignedPCUserId, assignedPC);
    const resolvedPCName = cleanStr(pcUser?.name || assignedPC, 120);
    if (!resolvedPCName) {
      return res.status(400).json({ success: false, message: 'Select a valid PC team member.' });
    }

    const today = getTodayIST();
    const seenJC = new Set();
    const seenArtOrd = new Set();
    const docsToInsert = [];

    for (let i = 0; i < rows.length; i += 1) {
      const r = rows[i] || {};
      const orderId = cleanStr(r.orderId, 80);
      const articleNo = cleanStr(r.articleNo, 80).toUpperCase();
      const jobCardNo = cleanStr(r.jobCardNo, 80).toUpperCase();
      const itemName = cleanStr(r.itemName, 200);

      if (!orderId || !articleNo || !jobCardNo || !itemName) {
        return res.status(400).json({
          success: false,
          message: `Row ${i + 1}: Order ID, Article No., Job Card No., and Item Name are required.`,
        });
      }

      const normJC = normalizeKey(jobCardNo);
      const normArt = normalizeKey(articleNo);
      const normOrd = normalizeKey(orderId);
      const pairKey = `${normArt}|${normOrd}`;

      if (seenJC.has(normJC)) {
        return res.status(400).json({
          success: false,
          message: `Duplicate Job Card "${jobCardNo}" found in this batch.`,
        });
      }
      if (seenArtOrd.has(pairKey)) {
        return res.status(400).json({
          success: false,
          message: `Duplicate Article "${articleNo}" for Order "${orderId}" in this batch.`,
        });
      }
      seenJC.add(normJC);
      seenArtOrd.add(pairKey);

      const processName = PRODUCTION_PROCESSES.includes(r.process)
        ? r.process
        : 'Job No.';
      const priority = PRIORITY_LEVELS.includes(r.priority) ? r.priority : 'Urgent';
      const dueDate = DATE_RE.test(String(r.dueDate || ''))
        ? String(r.dueDate)
        : addDaysISO(today, 2);
      const note =
        cleanStr(r.note, 1500) ||
        cleanStr(commonNote, 1500) ||
        'CRM requested daily follow-up.';

      const stageIdx = getProcessIndex(processName);
      const now = new Date();

      docsToInsert.push({
        source: 'crm_request',
        requestStatus: 'Awaiting PC',
        requestedBy: user.name,
        requestedByUserId: user._id,
        requestedAt: now,
        requestNote: note,
        orderRefId: mongoose.isValidObjectId(r.orderRefId) ? r.orderRefId : null,
        orderId,
        articleNo,
        jobCardNo,
        jobCardDate: DATE_RE.test(String(r.jobCardDate || '')) ? String(r.jobCardDate) : '',
        skuCode: cleanStr(r.skuCode, 80).toUpperCase(),
        clientCode: cleanStr(r.clientCode, 80).toUpperCase(),
        itemName,
        purity: cleanStr(r.purity, 80),
        grossWeight: cleanStr(r.grossWeight, 40),
        normalizedOrderId: normOrd,
        normalizedArticleNo: normArt,
        normalizedJobCardNo: normJC,
        crmName: user.name,
        crmUserId: user._id,
        assignedPC: resolvedPCName,
        assignedPCUserId: pcUser?._id || null,
        productionLead: '',
        process: processName,
        completedProcesses: PRODUCTION_PROCESSES.slice(0, stageIdx),
        priority,
        dueDate,
        committedDate: dueDate,
        nextFollowUpDate: today,
        status: 'Pending',
        delayReason: '',
        delayNote: '',
        latestRemark: `Requested by ${user.name} — awaiting ${resolvedPCName}'s daily update.`,
        lastFollowUpAt: now,
        completedAt: null,
        dailyLogs: [],
        history: [
          {
            action: 'requested',
            actor: user.name,
            actorUserId: user._id,
            actorRole: ROLE_LABELS[roleKey] || 'CRM Team',
            timestamp: now,
            processTo: processName,
            statusTo: 'Awaiting PC',
            dateTo: dueDate,
            note,
          },
        ],
      });
    }

    // Pre-check existing active duplicates for clear error messaging
    const existing = await PcFollowUp.findOne({
      isDeleted: false,
      $or: [
        { normalizedJobCardNo: { $in: [...seenJC] } },
        ...docsToInsert.map((d) => ({
          normalizedArticleNo: d.normalizedArticleNo,
          normalizedOrderId: d.normalizedOrderId,
        })),
      ],
    })
      .select('articleNo jobCardNo orderId')
      .lean();

    if (existing) {
      return res.status(409).json({
        success: false,
        message: `Duplicate blocked: ${existing.articleNo} (${existing.jobCardNo} · ${existing.orderId}) is already tracked.`,
        existing,
      });
    }

    const inserted = await PcFollowUp.insertMany(docsToInsert, { ordered: true });

    // Notify assigned PC (non-blocking)
    emitSafeNotifications({
      targetUserIds: pcUser?._id ? [pcUser._id] : [],
      title: `New Follow-up Request (${inserted.length}) from ${user.name}`,
      message: `${user.name} assigned ${inserted.length} article${
        inserted.length > 1 ? 's' : ''
      } (${inserted
        .slice(0, 3)
        .map((x) => x.articleNo)
        .join(', ')}) for daily follow-up.`,
      notifType: 'order_crm_assigned',
      entityId: inserted[0]?.orderId || '',
      eventPayload: { type: 'batch_created', count: inserted.length },
    }).catch(() => {});

    return res.status(201).json({
      success: true,
      message: `Sent ${inserted.length} follow-up request${inserted.length > 1 ? 's' : ''} to ${resolvedPCName}.`,
      data: inserted.map((doc) => serializeRecord(doc, roleKey)),
    });
  } catch (err) {
    const dupRes = handleMongoDuplicateError(err, res);
    if (dupRes) return dupRes;
    console.error('[PcFollowUp] batch-request error:', err);
    return res.status(500).json({ success: false, message: 'Failed to assign follow-up requests.' });
  }
};

// ─── POST /pc-followup (PC / Admin direct add) ───────────────────────────────
const createDirectFollowUp = async (req, res) => {
  try {
    const user = req.authUser;
    const roleKey = resolveRoleKey(user);

    if (!['pc', 'admin'].includes(roleKey)) {
      return res.status(403).json({
        success: false,
        message: 'Only PC Team or Admin can add direct follow-up records.',
      });
    }

    const b = req.body || {};
    const orderId = cleanStr(b.orderId, 80);
    const articleNo = cleanStr(b.articleNo, 80).toUpperCase();
    const jobCardNo = cleanStr(b.jobCardNo, 80).toUpperCase();
    const itemName = cleanStr(b.itemName, 200);
    const dueDate = DATE_RE.test(String(b.dueDate || '')) ? String(b.dueDate) : '';

    if (!orderId || !articleNo || !jobCardNo || !itemName || !dueDate) {
      return res.status(400).json({
        success: false,
        message: 'Order ID, Article No., Job Card No., Item Name, and Due Date are required.',
      });
    }

    const processName = PRODUCTION_PROCESSES.includes(b.process) ? b.process : 'Job No.';
    const status = FOLLOWUP_STATUSES.includes(b.status) ? b.status : 'Pending';
    const priority = PRIORITY_LEVELS.includes(b.priority) ? b.priority : 'Normal';
    const delayReason =
      ['Delayed', 'On Hold'].includes(status) && DELAY_REASONS.includes(b.delayReason)
        ? b.delayReason
        : '';

    const crmUser = await resolveUserDoc(b.crmUserId, b.crmName);
    const pcUser = await resolveUserDoc(b.assignedPCUserId, b.assignedPC || user.name);

    const resolvedCrmName = cleanStr(crmUser?.name || b.crmName, 120);
    const resolvedPCName = cleanStr(pcUser?.name || b.assignedPC || user.name, 120);
    if (!resolvedCrmName || !resolvedPCName) {
      return res.status(400).json({
        success: false,
        message: 'Select both CRM Owner and Assigned PC.',
      });
    }

    const normJC = normalizeKey(jobCardNo);
    const normArt = normalizeKey(articleNo);
    const normOrd = normalizeKey(orderId);

    const dup = await PcFollowUp.findOne({
      isDeleted: false,
      $or: [
        { normalizedJobCardNo: normJC },
        { normalizedArticleNo: normArt, normalizedOrderId: normOrd },
      ],
    })
      .select('articleNo jobCardNo orderId')
      .lean();

    if (dup) {
      return res.status(409).json({
        success: false,
        message: `Duplicate blocked: ${dup.articleNo} (${dup.jobCardNo} · ${dup.orderId}) already exists.`,
      });
    }

    const today = getTodayIST();
    const now = new Date();
    const remark = cleanStr(b.latestRemark, 1500) || 'Follow-up registered directly by PC team.';
    const committedDate = DATE_RE.test(String(b.committedDate || ''))
      ? String(b.committedDate)
      : dueDate;
    const nextFollowUpDate =
      status === 'Completed'
        ? ''
        : DATE_RE.test(String(b.nextFollowUpDate || ''))
          ? String(b.nextFollowUpDate)
          : addDaysISO(today, 1);

    const created = await PcFollowUp.create({
      source: 'pc_direct',
      requestStatus: status === 'Completed' ? 'Completed' : 'Follow-up Active',
      requestedBy: user.name,
      requestedByUserId: user._id,
      requestedAt: now,
      requestNote: remark,
      orderRefId: mongoose.isValidObjectId(b.orderRefId) ? b.orderRefId : null,
      orderId,
      articleNo,
      jobCardNo,
      jobCardDate: DATE_RE.test(String(b.jobCardDate || '')) ? String(b.jobCardDate) : today,
      skuCode: cleanStr(b.skuCode, 80).toUpperCase(),
      clientCode: cleanStr(b.clientCode, 80).toUpperCase(),
      itemName,
      purity: cleanStr(b.purity, 80),
      grossWeight: cleanStr(b.grossWeight, 40),
      normalizedOrderId: normOrd,
      normalizedArticleNo: normArt,
      normalizedJobCardNo: normJC,
      crmName: resolvedCrmName,
      crmUserId: crmUser?._id || null,
      assignedPC: resolvedPCName,
      assignedPCUserId: pcUser?._id || null,
      productionLead: cleanStr(b.productionLead, 120),
      process: processName,
      completedProcesses: PRODUCTION_PROCESSES.slice(0, getProcessIndex(processName)),
      priority,
      dueDate,
      committedDate,
      nextFollowUpDate,
      status,
      delayReason,
      delayNote: ['Delayed', 'On Hold'].includes(status) ? cleanStr(b.delayNote, 1000) : '',
      latestRemark: remark,
      lastFollowUpAt: now,
      completedAt: status === 'Completed' ? now : null,
      dailyLogs: [],
      history: [
        {
          action: 'created',
          actor: user.name,
          actorUserId: user._id,
          actorRole: ROLE_LABELS[roleKey] || 'PC Team',
          timestamp: now,
          processTo: processName,
          statusTo: status,
          dateTo: committedDate,
          note: remark,
        },
      ],
    });

    emitSafeNotifications({
      targetUserIds: [crmUser?._id, pcUser?._id].filter(
        (tid) => tid && String(tid) !== String(user._id)
      ),
      title: `Follow-up Added: ${articleNo}`,
      message: `${user.name} registered ${articleNo} (${jobCardNo}) in ${processName}.`,
      notifType: 'order_crm_assigned',
      entityId: orderId,
      eventPayload: { type: 'created', id: String(created._id) },
    }).catch(() => {});

    return res.status(201).json({
      success: true,
      data: serializeRecord(created, roleKey),
    });
  } catch (err) {
    const dupRes = handleMongoDuplicateError(err, res);
    if (dupRes) return dupRes;
    console.error('[PcFollowUp] create error:', err);
    return res.status(500).json({ success: false, message: 'Failed to create follow-up.' });
  }
};

// ─── PATCH /pc-followup/:id/accept (PC / Admin accepts CRM request) ──────────
const acceptRequest = async (req, res) => {
  try {
    const user = req.authUser;
    const roleKey = resolveRoleKey(user);

    if (!['pc', 'admin'].includes(roleKey)) {
      return res.status(403).json({
        success: false,
        message: 'Only PC Team or Admin can accept CRM follow-up requests.',
      });
    }

    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ success: false, message: 'Invalid follow-up ID.' });
    }

    const doc = await PcFollowUp.findOne({ _id: id, isDeleted: false });
    if (!doc) {
      return res.status(404).json({ success: false, message: 'Follow-up request not found.' });
    }

    if (roleKey === 'pc' && !isOwnerOfRecord(doc, user, 'pc')) {
      return res.status(403).json({
        success: false,
        message: 'This request is assigned to another PC member.',
      });
    }

    const now = new Date();
    const prevReqStatus = doc.requestStatus;
    doc.requestStatus = 'Accepted';
    if (!doc.assignedPCUserId) {
      doc.assignedPCUserId = user._id;
      doc.assignedPC = doc.assignedPC || user.name;
    }
    doc.latestRemark = `Accepted by ${user.name} — queued for daily follow-up.`;
    doc.lastFollowUpAt = now;
    doc.history.unshift({
      action: 'accepted',
      actor: user.name,
      actorUserId: user._id,
      actorRole: ROLE_LABELS[roleKey] || 'PC Team',
      timestamp: now,
      statusFrom: prevReqStatus,
      statusTo: 'Accepted',
      note: `Request accepted by ${user.name}.`,
    });

    await doc.save();

    emitSafeNotifications({
      targetUserIds: doc.crmUserId ? [doc.crmUserId] : [],
      title: `Request Accepted: ${doc.articleNo}`,
      message: `${user.name} accepted your follow-up request for ${doc.articleNo} (${doc.jobCardNo}).`,
      notifType: 'order_crm_assigned',
      entityId: doc.orderId,
      eventPayload: { type: 'accepted', id: String(doc._id) },
    }).catch(() => {});

    return res.json({ success: true, data: serializeRecord(doc, roleKey) });
  } catch (err) {
    console.error('[PcFollowUp] accept error:', err);
    return res.status(500).json({ success: false, message: 'Failed to accept request.' });
  }
};

// ─── POST /pc-followup/:id/daily-update (PC / Production / Admin) ───────────
const addDailyUpdate = async (req, res) => {
  try {
    const user = req.authUser;
    const roleKey = resolveRoleKey(user);

    if (!['pc', 'production', 'admin'].includes(roleKey)) {
      return res.status(403).json({
        success: false,
        message: 'Only PC, Production, or Admin can log daily follow-up updates.',
      });
    }

    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ success: false, message: 'Invalid follow-up ID.' });
    }

    const doc = await PcFollowUp.findOne({ _id: id, isDeleted: false });
    if (!doc) {
      return res.status(404).json({ success: false, message: 'Follow-up record not found.' });
    }

    const b = req.body || {};
    const statusInput = cleanStr(b.status, 40);
    const remarks = cleanStr(b.remarks, 1500);
    const employee = cleanStr(b.employee, 120) || doc.productionLead;
    const delayReasonInput = cleanStr(b.delayReason, 100);
    const delayNoteInput = cleanStr(b.delayNote, 1000);
    const advanceStage = Boolean(b.advanceStage);

    if (!FOLLOWUP_STATUSES.includes(statusInput)) {
      return res.status(400).json({ success: false, message: 'Select a valid status.' });
    }
    if (!remarks) {
      return res.status(400).json({
        success: false,
        message: 'Daily follow-up remark is required.',
      });
    }
    if (['Delayed', 'On Hold'].includes(statusInput) && !DELAY_REASONS.includes(delayReasonInput)) {
      return res.status(400).json({
        success: false,
        message: 'Valid delay / hold reason is required.',
      });
    }
    if (['Delayed', 'On Hold'].includes(statusInput) && delayReasonInput === 'Other' && !delayNoteInput) {
      return res.status(400).json({
        success: false,
        message: 'Please describe the delay / hold reason.',
      });
    }

    const today = getTodayIST();
    const rawCommitted = cleanStr(b.committedDate, 10);
    if (statusInput === 'Delayed' && rawCommitted && DATE_RE.test(rawCommitted) && rawCommitted < today) {
      return res.status(400).json({
        success: false,
        message: 'Revised commitment date cannot be in the past.',
      });
    }

    const nextStage = advanceStage ? getNextProcess(doc.process) : null;
    const didAdvance = Boolean(nextStage && statusInput === 'Completed');

    const prevProcess = doc.process;
    const prevStatus = doc.status;
    const prevDate = doc.committedDate || doc.dueDate;

    const finalProcess = didAdvance ? nextStage : doc.process;
    const finalStatus = didAdvance ? 'Pending' : statusInput;
    const finalRequestStatus = finalStatus === 'Completed' ? 'Completed' : 'Follow-up Active';

    const completedSet = new Set(doc.completedProcesses || []);
    if (didAdvance || finalStatus === 'Completed') {
      completedSet.add(prevProcess);
    }

    const finalDate =
      finalStatus === 'Completed'
        ? prevDate
        : DATE_RE.test(rawCommitted)
          ? rawCommitted
          : prevDate;

    const rawNextFU = cleanStr(b.nextFollowUpDate, 10);
    const nextFollowUpDate =
      finalStatus === 'Completed'
        ? ''
        : DATE_RE.test(rawNextFU)
          ? rawNextFU
          : addDaysISO(today, 1);

    const delayReason = ['Delayed', 'On Hold'].includes(finalStatus) ? delayReasonInput : '';
    const delayNote = ['Delayed', 'On Hold'].includes(finalStatus) ? delayNoteInput : '';

    const now = new Date();

    doc.dailyLogs.unshift({
      date: today,
      timestamp: now,
      updatedBy: user.name,
      updatedByUserId: user._id,
      updatedByRole: ROLE_LABELS[roleKey] || 'Team',
      karigar: employee,
      process: finalProcess,
      completedStage: didAdvance ? prevProcess : null,
      status: finalStatus,
      delayReason,
      committedDate: finalDate,
      nextFollowUpDate,
      remark: remarks,
    });

    doc.history.unshift({
      action: didAdvance ? 'stage_advance' : 'daily_followup',
      actor: user.name,
      actorUserId: user._id,
      actorRole: ROLE_LABELS[roleKey] || 'Team',
      timestamp: now,
      processFrom: prevProcess,
      processTo: finalProcess,
      statusFrom: prevStatus,
      statusTo: didAdvance ? 'Completed → Pending' : finalStatus,
      dateFrom: prevDate,
      dateTo: finalDate,
      delayReason,
      employee,
      note: remarks,
    });

    doc.requestStatus = finalRequestStatus;
    doc.process = finalProcess;
    doc.completedProcesses = Array.from(completedSet);
    doc.status = finalStatus;
    if (['pc', 'admin'].includes(roleKey) && PRIORITY_LEVELS.includes(b.priority)) {
      doc.priority = b.priority;
    }
    doc.productionLead = employee;
    doc.committedDate = finalDate;
    doc.nextFollowUpDate = nextFollowUpDate;
    doc.delayReason = delayReason;
    doc.delayNote = delayNote;
    doc.latestRemark = remarks;
    doc.lastFollowUpAt = now;
    doc.completedAt = finalStatus === 'Completed' ? now : null;

    await doc.save();

    emitSafeNotifications({
      targetUserIds: doc.crmUserId ? [doc.crmUserId] : [],
      title: `Daily Update: ${doc.articleNo} (${finalStatus})`,
      message: `${user.name} updated ${doc.articleNo} in ${finalProcess}: "${remarks}"`,
      notifType: 'order_crm_assigned',
      entityId: doc.orderId,
      eventPayload: { type: 'daily_update', id: String(doc._id) },
    }).catch(() => {});

    return res.json({
      success: true,
      didAdvance,
      nextStage: didAdvance ? nextStage : null,
      data: serializeRecord(doc, roleKey),
    });
  } catch (err) {
    console.error('[PcFollowUp] daily-update error:', err);
    return res.status(500).json({ success: false, message: 'Failed to save daily update.' });
  }
};

// ─── PATCH /pc-followup/:id (PC / Admin edit article metadata) ───────────────
const editFollowUp = async (req, res) => {
  try {
    const user = req.authUser;
    const roleKey = resolveRoleKey(user);

    if (!['pc', 'admin'].includes(roleKey)) {
      return res.status(403).json({
        success: false,
        message: 'Only PC Team or Admin can edit follow-up details.',
      });
    }

    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ success: false, message: 'Invalid follow-up ID.' });
    }

    const doc = await PcFollowUp.findOne({ _id: id, isDeleted: false });
    if (!doc) {
      return res.status(404).json({ success: false, message: 'Follow-up record not found.' });
    }

    const b = req.body || {};
    const changes = [];

    if (b.orderId !== undefined) {
      const val = cleanStr(b.orderId, 80);
      if (val && val !== doc.orderId) {
        changes.push(`Order: ${doc.orderId} → ${val}`);
        doc.orderId = val;
        doc.normalizedOrderId = normalizeKey(val);
      }
    }
    if (b.articleNo !== undefined) {
      const val = cleanStr(b.articleNo, 80).toUpperCase();
      if (val && val !== doc.articleNo) {
        changes.push(`Article: ${doc.articleNo} → ${val}`);
        doc.articleNo = val;
        doc.normalizedArticleNo = normalizeKey(val);
      }
    }
    if (b.jobCardNo !== undefined) {
      const val = cleanStr(b.jobCardNo, 80).toUpperCase();
      if (val && val !== doc.jobCardNo) {
        changes.push(`Job Card: ${doc.jobCardNo} → ${val}`);
        doc.jobCardNo = val;
        doc.normalizedJobCardNo = normalizeKey(val);
      }
    }
    if (b.itemName !== undefined && cleanStr(b.itemName, 200)) doc.itemName = cleanStr(b.itemName, 200);
    if (b.skuCode !== undefined) doc.skuCode = cleanStr(b.skuCode, 80).toUpperCase();
    if (b.clientCode !== undefined) doc.clientCode = cleanStr(b.clientCode, 80).toUpperCase();
    if (b.purity !== undefined) doc.purity = cleanStr(b.purity, 80);
    if (b.grossWeight !== undefined) doc.grossWeight = cleanStr(b.grossWeight, 40);
    if (b.jobCardDate !== undefined && DATE_RE.test(String(b.jobCardDate))) {
      doc.jobCardDate = String(b.jobCardDate);
    }

    if (b.priority && PRIORITY_LEVELS.includes(b.priority) && b.priority !== doc.priority) {
      changes.push(`Priority: ${doc.priority} → ${b.priority}`);
      doc.priority = b.priority;
    }
    if (b.process && PRODUCTION_PROCESSES.includes(b.process) && b.process !== doc.process) {
      changes.push(`Stage: ${doc.process} → ${b.process}`);
      doc.process = b.process;
      doc.completedProcesses = PRODUCTION_PROCESSES.slice(0, getProcessIndex(b.process));
    }
    if (b.dueDate && DATE_RE.test(String(b.dueDate)) && String(b.dueDate) !== doc.dueDate) {
      changes.push(`Due: ${doc.dueDate} → ${b.dueDate}`);
      doc.dueDate = String(b.dueDate);
    }
    if (b.committedDate && DATE_RE.test(String(b.committedDate))) {
      doc.committedDate = String(b.committedDate);
    }
    if (b.nextFollowUpDate !== undefined && (!b.nextFollowUpDate || DATE_RE.test(String(b.nextFollowUpDate)))) {
      doc.nextFollowUpDate = String(b.nextFollowUpDate || '');
    }
    if (b.crmName && cleanStr(b.crmName, 120) !== doc.crmName) {
      const crmUser = await resolveUserDoc(b.crmUserId, b.crmName);
      changes.push(`CRM: ${doc.crmName} → ${crmUser?.name || cleanStr(b.crmName, 120)}`);
      doc.crmName = crmUser?.name || cleanStr(b.crmName, 120);
      doc.crmUserId = crmUser?._id || null;
    }
    if (b.assignedPC && cleanStr(b.assignedPC, 120) !== doc.assignedPC) {
      const pcUser = await resolveUserDoc(b.assignedPCUserId, b.assignedPC);
      changes.push(`PC: ${doc.assignedPC} → ${pcUser?.name || cleanStr(b.assignedPC, 120)}`);
      doc.assignedPC = pcUser?.name || cleanStr(b.assignedPC, 120);
      doc.assignedPCUserId = pcUser?._id || null;
    }

    doc.history.unshift({
      action: 'edited',
      actor: user.name,
      actorUserId: user._id,
      actorRole: ROLE_LABELS[roleKey] || 'PC Team',
      timestamp: new Date(),
      note: changes.length ? `Updated details — ${changes.join(' · ')}` : 'Article details updated.',
    });

    await doc.save();

    emitSafeNotifications({
      targetUserIds: [],
      eventPayload: { type: 'edited', id: String(doc._id) },
    }).catch(() => {});

    return res.json({ success: true, data: serializeRecord(doc, roleKey) });
  } catch (err) {
    const dupRes = handleMongoDuplicateError(err, res);
    if (dupRes) return dupRes;
    console.error('[PcFollowUp] edit error:', err);
    return res.status(500).json({ success: false, message: 'Failed to update follow-up.' });
  }
};

// ─── POST /pc-followup/:id/reminder (Remind PC / Snooze / Acknowledge) ────────
const reminderAction = async (req, res) => {
  try {
    const user = req.authUser;
    const roleKey = resolveRoleKey(user);

    if (!['crm', 'pc', 'admin'].includes(roleKey)) {
      return res.status(403).json({
        success: false,
        message: 'You do not have permission to manage reminders.',
      });
    }

    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ success: false, message: 'Invalid follow-up ID.' });
    }

    const doc = await PcFollowUp.findOne({ _id: id, isDeleted: false });
    if (!doc) {
      return res.status(404).json({ success: false, message: 'Follow-up record not found.' });
    }

    if (roleKey === 'crm' && !isOwnerOfRecord(doc, user, 'crm')) {
      return res.status(403).json({ success: false, message: 'Access denied to this follow-up.' });
    }

    const snoozeDays = Math.min(Math.max(Number(req.body?.snoozeDays) || 0, 0), 30);
    const customNote = cleanStr(req.body?.note, 500);
    const prevDate = doc.nextFollowUpDate;
    const nextDate = snoozeDays > 0 ? addDaysISO(getTodayIST(), snoozeDays) : doc.nextFollowUpDate;
    const now = new Date();

    doc.nextFollowUpDate = nextDate;
    doc.lastFollowUpAt = now;
    doc.history.unshift({
      action: 'reminder',
      actor: user.name,
      actorUserId: user._id,
      actorRole: ROLE_LABELS[roleKey] || 'Team',
      timestamp: now,
      dateFrom: prevDate,
      dateTo: nextDate,
      note:
        customNote ||
        (snoozeDays > 0
          ? `Reminder snoozed for ${snoozeDays} day${snoozeDays > 1 ? 's' : ''} (next check: ${nextDate}).`
          : 'Reminder pinged / acknowledged.'),
    });

    await doc.save();

    if (roleKey === 'crm' && doc.assignedPCUserId) {
      emitSafeNotifications({
        targetUserIds: [doc.assignedPCUserId],
        title: `Follow-up Reminder: ${doc.articleNo}`,
        message: `${user.name} sent a reminder for daily update on ${doc.articleNo} (${doc.jobCardNo}).`,
        notifType: 'order_crm_assigned',
        entityId: doc.orderId,
        eventPayload: { type: 'reminder', id: String(doc._id) },
      }).catch(() => {});
    }

    return res.json({ success: true, data: serializeRecord(doc, roleKey) });
  } catch (err) {
    console.error('[PcFollowUp] reminder error:', err);
    return res.status(500).json({ success: false, message: 'Failed to process reminder.' });
  }
};

// ─── DELETE /pc-followup/:id (Admin-only soft delete) ────────────────────────
const deleteFollowUp = async (req, res) => {
  try {
    const user = req.authUser;
    const roleKey = resolveRoleKey(user);

    if (roleKey !== 'admin') {
      return res.status(403).json({
        success: false,
        message: 'Only Administrators can delete follow-up records.',
      });
    }

    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ success: false, message: 'Invalid follow-up ID.' });
    }

    const doc = await PcFollowUp.findOne({ _id: id, isDeleted: false });
    if (!doc) {
      return res.status(404).json({ success: false, message: 'Follow-up record not found.' });
    }

    const now = new Date();
    doc.isDeleted = true;
    doc.deletedAt = now;
    doc.deletedBy = user.name;
    doc.deletedByUserId = user._id;
    doc.history.unshift({
      action: 'deleted',
      actor: user.name,
      actorUserId: user._id,
      actorRole: 'Admin / Management',
      timestamp: now,
      note: 'Record soft-deleted by Administrator.',
    });

    await doc.save();

    emitSafeNotifications({
      targetUserIds: [],
      eventPayload: { type: 'deleted', id: String(doc._id) },
    }).catch(() => {});

    return res.json({ success: true, message: `Deleted ${doc.articleNo}.` });
  } catch (err) {
    console.error('[PcFollowUp] delete error:', err);
    return res.status(500).json({ success: false, message: 'Failed to delete follow-up.' });
  }
};

module.exports = {
  listFollowUps,
  getFollowUpById,
  createBatchRequest,
  createDirectFollowUp,
  acceptRequest,
  addDailyUpdate,
  editFollowUp,
  reminderAction,
  deleteFollowUp,
};
