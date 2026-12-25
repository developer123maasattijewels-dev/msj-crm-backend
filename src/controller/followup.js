
const mongoose = require('mongoose');
const FollowUp = require('../models/followups');
const Access = require('../models/Access');
const { notifyFollowUpEvent } = require('../comman/notificationService');
const FOLLOW_UP_TYPES = ['client', 'sales', 'excel', 'meeting', 'daily'];

const getActorContext = (req) => {
  const userId = String(req.authUser?._id || '').trim();
  const role = String(req.authUser?.role || '').trim().toLowerCase();
  const isAdmin = ['admin', 'superadmin', 'owner'].includes(role);
  const validUserId = mongoose.Types.ObjectId.isValid(userId) ? userId : null;
  return { userId: validUserId, role, isAdmin };
};

const hasAllFollowUpsPermission = async (actor) => {
  if (actor.isAdmin) return true;
  if (!actor.userId) return false;
  const record = await Access.findOne({
    userId: actor.userId,
    resourceKey: 'followups-all',
    permissions: 'view'
  }).select('_id').lean();
  return Boolean(record);
};

const getFollowUpCreatorId = (followUp) => {
  if (!followUp) return '';
  return followUp.createdBy?._id
    ? String(followUp.createdBy._id)
    : followUp.createdBy
      ? String(followUp.createdBy)
      : '';
};

const canAccessFollowUpRecord = async (followUp, actor) => {
  if (!followUp) return false;
  if (actor.isAdmin) return true;
  if (await hasAllFollowUpsPermission(actor)) return true;
  if (!actor.userId) return false;
  return getFollowUpCreatorId(followUp) === actor.userId;
};

const getPermittedFollowUpTypes = (req) => {
  const permissions = req.moduleAccessRecords || [];
  const parent = permissions.find((access) => access.resourceKey === 'followups');
  return FOLLOW_UP_TYPES.filter((type) => {
    const child = permissions.find((access) => access.resourceKey === `followups-${type}`);
    const effectivePermissions = child ? child.permissions : parent?.permissions;
    return effectivePermissions?.includes('view');
  });
};

const canViewFollowUpType = (followUpType, req, actor) => {
  if (actor.isAdmin) return true;
  const permittedTypes = getPermittedFollowUpTypes(req);
  return !permittedTypes || permittedTypes.includes(followUpType);
};


exports.createFollowUp = async (req, res) => {
  try {
    const  data  = req.body;

    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      return res.status(400).json({
        success: false,
        message: 'Please provide valid follow up data'
      });
    }

    if (!data.followUpType) {
      return res.status(400).json({
        success: false,
        message: 'Follow Up Type is required'
      });
    }

    const actor = getActorContext(req);
    if (!actor.userId) {
      return res.status(401).json({
        success: false,
        message: 'A valid authenticated user is required to create a follow-up.'
      });
    }

    const followUp = await FollowUp.create({
      ...data,
      createdBy: actor.userId
    });

    notifyFollowUpEvent({
      followUp,
      actorName: followUp.employeeName || '',
      senderUserId: followUp.createdBy || req.headers['x-user-id']
    }).catch((err) => console.error('Follow-up notification error:', err));

    res.status(201).json({
      success: true,
      message: 'Follow Up created successfully',
      data: followUp
    });

  } catch (error) {
    res.status(400).json({
      success: false,
      message: error.message
    });
  }
};


// =====================================
// GET ALL FOLLOW UPS
// =====================================
exports.getFollowUps = async (req, res) => {
  try {
    const {
      followUpType,
      createdBy,
      department,
      status,
      search,
      startDate,
      endDate,
      page = 1,
      limit = 10
    } = req.query;

    const filter = {};

    const actor = getActorContext(req);
    const andConditions = [];

    const permittedTypes = getPermittedFollowUpTypes(req);
    if (!actor.isAdmin && permittedTypes) {
      if (followUpType && !permittedTypes.includes(followUpType)) {
        return res.status(403).json({
          success: false,
          message: 'You do not have permission to view this follow-up type.'
        });
      }

      filter.followUpType = followUpType || { $in: permittedTypes };
    }

    if (followUpType) filter.followUpType = followUpType;
    if (createdBy) filter.createdBy = createdBy;
    if (department) filter.department = department;

    // Only Admin or users with 'followups-all' view permission can see all follow-ups;
    // all other users only see their own created follow-ups.
    const canViewAll = await hasAllFollowUpsPermission(actor);
    if (!canViewAll) {
      if (!actor.userId) {
        return res.status(200).json({
          success: true,
          message: 'Follow Ups fetched successfully',
          total: 0,
          page: 1,
          limit: Math.max(1, Math.min(100, Number(limit) || 10)),
          totalPages: 0,
          data: []
        });
      }
      filter.createdBy = actor.userId;
    }

    if (status) {
      andConditions.push({
        $or: [
          { status },
          { workStatus: status },
          { performanceStatus: status }
        ]
      });
    }

    // Date Filter
    if (startDate || endDate) {
      filter.createdAt = {};

      if (startDate) {
        filter.createdAt.$gte = new Date(startDate);
      }

      if (endDate) {
        const date = new Date(endDate);
        date.setHours(23, 59, 59, 999);
        filter.createdAt.$lte = date;
      }
    }

    // Search Filter
    if (search) {
      const searchRegex = {
        $regex: search,
        $options: 'i'
      };

      andConditions.push({
        $or: [
          { employeeName: searchRegex },
          { clientName: searchRegex },
          { clientPhone: searchRegex },
          { salesPersonName: searchRegex },
          { meetingTitle: searchRegex },
          { workName: searchRegex },
          { orderNumber: searchRegex },
          { employeeId: searchRegex },
          { assignedTo: searchRegex }
        ]
      });
    }

    if (andConditions.length === 1) {
      filter.$or = andConditions[0].$or;
    } else if (andConditions.length > 1) {
      filter.$and = andConditions;
    }

    // Pagination
    const currentPage = Math.max(1, Number(page) || 1);
    const pageLimit = Math.max(1, Math.min(100, Number(limit) || 10));

    const [total, followUps] = await Promise.all([
      FollowUp.countDocuments(filter),
      FollowUp.find(filter)
        .populate('createdBy', 'name email department designation')
        .sort({ createdAt: -1 })
        .skip((currentPage - 1) * pageLimit)
        .limit(pageLimit)
        .lean()
    ]);

    res.status(200).json({
      success: true,
      message: 'Follow Ups fetched successfully',
      total,
      page: currentPage,
      limit: pageLimit,
      totalPages: Math.ceil(total / pageLimit),
      data: followUps
    });

  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message
    });
  }
};


// =====================================
// GET FOLLOW UP BY ID
// =====================================
exports.getFollowUpById = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid Follow Up ID'
      });
    }

    const followUp = await FollowUp.findById(id)
      .populate('createdBy', 'name email department designation');

    if (!followUp) {
      return res.status(404).json({
        success: false,
        message: 'Follow Up not found'
      });
    }

    const actor = getActorContext(req);
    if (!(await canAccessFollowUpRecord(followUp, actor))) {
      return res.status(403).json({
        success: false,
        message: 'Only admin, permitted users, or the creator can view this follow-up record'
      });
    }
    if (!canViewFollowUpType(followUp.followUpType, req, actor)) {
      return res.status(403).json({
        success: false,
        message: 'You do not have permission to view this follow-up type.'
      });
    }

    res.status(200).json({
      success: true,
      message: 'Follow Up fetched successfully',
      data: followUp
    });

  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message
    });
  }
};


// =====================================
// UPDATE FOLLOW UP
// =====================================
exports.updateFollowUp = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid Follow Up ID'
      });
    }

    const rawBody = req.body;
    const data =
      rawBody && rawBody.data && typeof rawBody.data === 'object' && !Array.isArray(rawBody.data)
        ? rawBody.data
        : rawBody;

    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      return res.status(400).json({
        success: false,
        message: 'Please provide valid update data'
      });
    }

    const existing = await FollowUp.findById(id);
    if (!existing) {
      return res.status(404).json({
        success: false,
        message: 'Follow Up not found'
      });
    }

    const actor = getActorContext(req);
    if (!(await canAccessFollowUpRecord(existing, actor))) {
      return res.status(403).json({
        success: false,
        message: 'Only admin, permitted users, or the creator can update this follow-up record'
      });
    }
    if (
      (Object.prototype.hasOwnProperty.call(data, 'createdBy') &&
        String(data.createdBy) !== String(existing.createdBy)) ||
      (data.followUpType !== undefined && data.followUpType !== existing.followUpType)
    ) {
      return res.status(400).json({
        success: false,
        message: 'Follow-up owner and type cannot be changed.'
      });
    }

    const followUp = await FollowUp.findByIdAndUpdate(
      id,
      { $set: data },
      {
        new: true,
        runValidators: true
      }
    ).populate('createdBy', 'name email department designation');

    if (!(await canAccessFollowUpRecord(followUp, actor))) {
      return res.status(403).json({
        success: false,
        message: 'Only admin, permitted users, or the creator can view this follow-up record'
      });
    }

    res.status(200).json({
      success: true,
      message: 'Follow Up updated successfully',
      data: followUp
    });

  } catch (error) {
    res.status(400).json({
      success: false,
      message: error.message
    });
  }
};


// =====================================
// DELETE FOLLOW UP
// =====================================
exports.deleteFollowUp = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid Follow Up ID'
      });
    }

    const existing = await FollowUp.findById(id);
    if (!existing) {
      return res.status(404).json({
        success: false,
        message: 'Follow Up not found'
      });
    }

    const actor = getActorContext(req);
    if (!(await canAccessFollowUpRecord(existing, actor))) {
      return res.status(403).json({
        success: false,
        message: 'Only admin, permitted users, or the creator can delete this follow-up record'
      });
    }

    await FollowUp.findByIdAndDelete(id);

    res.status(200).json({
      success: true,
      message: 'Follow Up deleted successfully'
    });

  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message
    });
  }
};
