const mongoose = require('mongoose');
const Tickets = require('../models/ticketmodal');
const { notifyTicketEvent } = require('../comman/notificationService');
const {
  uploadTicketImagesToCloudinary,
  stripBase64ImagesDeep,
} = require('../utils/cloudinaryUpload');

const generateTicketNumberWithPrefix = async (prefix = 'TKT') => {
  let unique = false;
  let newTicketNumber = '';
  let attempts = 0;

  while (!unique && attempts < 20) {
    attempts++;
    const random = Math.floor(1000 + Math.random() * 9000);
    newTicketNumber = `${prefix}-${random}`;
    const existing = await Tickets.findOne({ ticketNumber: newTicketNumber });
    if (!existing) unique = true;
  }

  if (!unique) {
    newTicketNumber = `${prefix}-${Date.now().toString().slice(-6)}`;
  }
  return newTicketNumber;
};

const generateTicketNumber = () => generateTicketNumberWithPrefix('TKT');

const createTicket = async (req, res) => {
  try {
    const {
      ticketNumber,
      type = 'help',
      subject,
      requester,
      requesterEmail = '',
      department,
      category = '',
      priority = 'Medium',
      status = 'Open',
      requiredDate,
      description = '',
      details = {},
      quotations = [],
      approvalBy = '',
      assignee = 'Unassigned',
    } = req.body;

    // Required fields validation
    if (!requester || !department) {
      return res.status(400).json({
        success: false,
        message: 'Requester name and department are required.',
      });
    }

    // Validate ticket type
    const allowedTypes = [
      'help',
      'hiring',
      'internalStoreIssue',
      'maintenance',
      'demand',
      'po',
      'Inward',
      'outward',
    ];

    const safeType = allowedTypes.includes(type) ? type : 'help';

    // Auto-generate subject if not explicitly supplied
    let computedSubject = (subject || '').trim();
    if (!computedSubject) {
      if (safeType === 'help') {
        computedSubject = details.helpSubject || description || 'IT & Technical Assistance';
      } else if (safeType === 'hiring') {
        computedSubject = `Hiring: ${details.designation || 'Staff Requirement'}`;
      } else if (safeType === 'internalStoreIssue') {
        computedSubject = `Material Request: ${details.storeItem || 'Store Issue'} (${details.storeQuantity || '1'} ${details.storeUnit || 'Grams'})`;
      } else if (safeType === 'maintenance') {
        computedSubject = `Maintenance: ${details.assetName || 'Equipment Repair'}`;
      } else if (safeType === 'demand') {
        computedSubject = `Demand Requisition: ${details.demandName || 'Material Supply'}`;
      } else if (safeType === 'po') {
        computedSubject = `PO Request: ${details.poItemName || 'Vendor Order'}${details.vendorName ? ` - ${details.vendorName}` : ''}`;
      } else if (safeType === 'Inward') {
        computedSubject = details.inwardDetails
          ? `Inward: ${String(details.inwardDetails).trim().slice(0, 60)}`
          : 'Inward Ticket';
      } else if (safeType === 'outward') {
        computedSubject = details.outwardDetails
          ? `Outward: ${String(details.outwardDetails).trim().slice(0, 60)}`
          : 'Outward Ticket';
      } else {
        computedSubject = 'Support Ticket';
      }
    }

    // Generate unique ticket number if not provided
    const finalTicketNumber =
      ticketNumber && ticketNumber.trim()
        ? ticketNumber.trim()
        : await generateTicketNumber();

    const parsedDate = requiredDate ? new Date(requiredDate) : null;
    const rawDetails = details && typeof details === 'object' ? { ...details } : {};
    if (Array.isArray(rawDetails.images) && rawDetails.images.length > 0) {
      const uploaded = await uploadTicketImagesToCloudinary(rawDetails.images, 'msj-crm/tickets');
      rawDetails.images = uploaded.images;
    }

    const resolvedRequesterEmail = (
      (typeof requesterEmail === 'string' && requesterEmail.trim()) ||
      req.authUser?.email ||
      req.user?.email ||
      ''
    ).trim().toLowerCase();

    const ticket = await Tickets.create({
      ticketNumber: finalTicketNumber,
      type: safeType,
      subject: computedSubject,
      requester: requester.trim(),
      requesterEmail: resolvedRequesterEmail,
      department: department.trim(),
      category: (category || rawDetails?.category || '').trim(),
      priority: priority || 'Medium',
      status: status || 'Open',
      requiredDate: parsedDate,
      description: description.trim(),
      details: rawDetails,
      quotations: Array.isArray(quotations) ? quotations : [],
      approvalBy: approvalBy || '',
      assignee: assignee || 'Unassigned',
      replies: [],
    });

    res.status(201).json({
      success: true,
      message: 'Ticket created successfully.',
      ticket,
      data: ticket,
      notificationStatus: { queued: true },
    });
    setImmediate(() => {
      notifyTicketEvent({
        ticket,
        eventType: safeType === 'po' ? 'po_created' : 'created',
        senderUserId: req.body.senderUserId,
      }).catch(error => console.error('Ticket create notification error:', error));
    });
  } catch (error) {
    console.error('Create Ticket Error:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to create ticket.',
      error: error.message,
    });
  }
};

const getAllTickets = async (req, res) => {
  try {
    const {
      search,
      status,
      priority,
      type,
      department,
      page = 1,
      limit = 100,
    } = req.query;

    const filter = {};

    // Filter by status
    if (status && status !== 'all') {
      filter.status = status;
    }

    // Filter by priority
    if (priority && priority !== 'all') {
      filter.priority = priority;
    }

    // Filter by type
    if (type && type !== 'all') {
      filter.type = type;
    }

    // Filter by department
    if (department && department !== 'all') {
      filter.department = department;
    }

    // Search keyword across ticketNumber, subject, requester, department, description
    if (search && search.trim()) {
      const searchRegex = new RegExp(search.trim(), 'i');
      filter.$or = [
        { ticketNumber: searchRegex },
        { subject: searchRegex },
        { requester: searchRegex },
        { department: searchRegex },
        { description: searchRegex },
        { assignee: searchRegex },
      ];
    }

    const pageNum = parseInt(page, 10) || 1;
    const limitNum = parseInt(limit, 10) || 100;
    const skip = (pageNum - 1) * limitNum;

    // Fetch tickets, filtered count, and status counts in parallel (single aggregation for counts)
    const [tickets, totalCount, countAgg] = await Promise.all([
      Tickets.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limitNum)
        .lean(),
      Tickets.countDocuments(filter),
      Tickets.aggregate([
        {
          $group: {
            _id: null,
            total: { $sum: 1 },
            open: { $sum: { $cond: [{ $eq: ['$status', 'Open'] }, 1, 0] } },
            progress: { $sum: { $cond: [{ $eq: ['$status', 'In Progress'] }, 1, 0] } },
            resolved: { $sum: { $cond: [{ $in: ['$status', ['Resolved', 'Closed']] }, 1, 0] } },
            unassigned: { $sum: { $cond: [{ $eq: ['$assignee', 'Unassigned'] }, 1, 0] } },
          },
        },
      ]),
    ]);

    const agg = countAgg[0] || {};
    const counts = {
      total: agg.total || 0,
      open: agg.open || 0,
      progress: agg.progress || 0,
      resolved: agg.resolved || 0,
      unassigned: agg.unassigned || 0,
      myTickets: 0,
    };

    const safeTickets = tickets.map((t) => ({
      ...t,
      details: t.details && typeof t.details === 'object' ? stripBase64ImagesDeep(t.details) : t.details,
    }));

    return res.status(200).json({
      success: true,
      tickets: safeTickets,
      data: safeTickets,
      counts,
      pagination: {
        total: totalCount,
        page: pageNum,
        totalPages: Math.ceil(totalCount / limitNum) || 1,
        limit: limitNum,
      },
    });
  } catch (error) {
    console.error('Get All Tickets Error:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to fetch tickets.',
      error: error.message,
    });
  }
};

const getTicketById = async (req, res) => {
  try {
    const { id } = req.params;

    let ticket = null;
    if (mongoose.isValidObjectId(id)) {
      ticket = await Tickets.findById(id).lean();
    }

    if (!ticket) {
      ticket = await Tickets.findOne({ ticketNumber: id }).lean();
    }

    if (!ticket) {
      return res.status(404).json({
        success: false,
        message: 'Ticket not found.',
      });
    }

    return res.status(200).json({
      success: true,
      ticket,
      data: ticket,
    });
  } catch (error) {
    console.error('Get Ticket By ID Error:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to fetch ticket details.',
      error: error.message,
    });
  }
};

const updateTicketStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const { status, user = 'Admin', assignee, approvalBy } = req.body;

    const allowedStatuses = ['Open', 'In Progress', 'Resolved', 'Closed', 'Approved'];
    if (!status || !allowedStatuses.includes(status)) {
      return res.status(400).json({
        success: false,
        message: 'Valid status is required (Open, In Progress, Resolved, Closed).',
      });
    }

    const query = mongoose.isValidObjectId(id) ? { _id: id } : { ticketNumber: id };

    const ticket = await Tickets.findOne(query);
    if (!ticket) {
      return res.status(404).json({
        success: false,
        message: 'Ticket not found.',
      });
    }

    const oldStatus = ticket.status;
    ticket.status = status;
    if (typeof assignee === 'string' && assignee.trim()) {
      ticket.assignee = assignee.trim();
    }
    if (typeof approvalBy === 'string' && approvalBy.trim()) {
      ticket.approvalBy = approvalBy.trim();
    } else if (status === 'Approved' && !ticket.approvalBy) {
      ticket.approvalBy = user;
    }

    // Add activity log reply for the status change
    const timeString = new Date().toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    });
    ticket.replies.push({
      user,
      text: `Status updated from "${oldStatus}" to "${status}".`,
      time: timeString,
      createdAt: new Date(),
    });

    await ticket.save();

    const statusChanged = oldStatus !== status;
    res.status(200).json({
      success: true,
      message: `Status updated to ${status}.`,
      ticket,
      data: ticket,
      notificationStatus: statusChanged ? { queued: true } : null,
    });
    if (statusChanged) {
      setImmediate(() => {
        notifyTicketEvent({
          ticket,
          eventType: 'status_updated',
          actorName: user,
          oldStatus,
          senderUserId: req.body.senderUserId,
        }).catch(error => console.error('Ticket status notification error:', error));
      });
    }
  } catch (error) {
    console.error('Update Ticket Status Error:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to update ticket status.',
      error: error.message,
    });
  }
};

const addReply = async (req, res) => {
  try {
    const { id } = req.params;
    const { text, user = 'Admin', time } = req.body;

    if (!text || !text.trim()) {
      return res.status(400).json({
        success: false,
        message: 'Reply message cannot be empty.',
      });
    }

    const query = mongoose.isValidObjectId(id) ? { _id: id } : { ticketNumber: id };

    const ticket = await Tickets.findOne(query);
    if (!ticket) {
      return res.status(404).json({
        success: false,
        message: 'Ticket not found.',
      });
    }

    const timeString =
      time ||
      new Date().toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
      });

    const newReply = {
      user: user.trim(),
      text: text.trim(),
      time: timeString,
      createdAt: new Date(),
    };

    ticket.replies.push(newReply);
    await ticket.save();

    res.status(200).json({
      success: true,
      message: 'Note added to activity log.',
      reply: newReply,
      replies: ticket.replies,
      ticket,
      notificationStatus: { queued: true },
    });
    setImmediate(() => {
      notifyTicketEvent({
        ticket,
        eventType: 'reply',
        actorName: user,
        noteText: text.trim(),
        senderUserId: req.body.senderUserId,
      }).catch(error => console.error('Ticket reply notification error:', error));
    });
  } catch (error) {
    console.error('Add Ticket Reply Error:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to add reply note.',
      error: error.message,
    });
  }
};

const updateTicket = async (req, res) => {
  try {
    const { id } = req.params;
    const updateData = { ...req.body };
    delete updateData._id;
    delete updateData.createdAt;
    delete updateData.senderUserId;
    delete updateData.updatedBy;

    const query = mongoose.isValidObjectId(id) ? { _id: id } : { ticketNumber: id };

    const existingTicket = await Tickets.findOne(query).lean();
    if (!existingTicket) {
      return res.status(404).json({
        success: false,
        message: 'Ticket not found.',
      });
    }

    if (updateData.details && Array.isArray(updateData.details.images) && updateData.details.images.length > 0) {
      const uploaded = await uploadTicketImagesToCloudinary(updateData.details.images, 'msj-crm/tickets');
      updateData.details = {
        ...updateData.details,
        images: uploaded.images,
      };
    }

    const updatedTicket = await Tickets.findOneAndUpdate(
      query,
      { $set: updateData },
      { new: true, runValidators: true }
    );

    const notifications = [];
    if (
      updateData.assignee !== undefined &&
      updateData.assignee !== existingTicket.assignee &&
      updateData.assignee &&
      !/^unassigned$/i.test(updateData.assignee)
    ) {
      notifications.push({
        eventType: 'assigned',
        actorName: req.body.updatedBy || 'Admin',
      });
    }
    if (
      updateData.status !== undefined &&
      updateData.status !== existingTicket.status
    ) {
      notifications.push({
        eventType: 'status_updated',
        actorName: req.body.updatedBy || 'Admin',
        oldStatus: existingTicket.status,
      });
    }

    res.status(200).json({
      success: true,
      message: 'Ticket updated successfully.',
      ticket: updatedTicket,
    });
    if (notifications.length) {
      setImmediate(() => {
        Promise.allSettled(
          notifications.map((n) =>
            notifyTicketEvent({
              ticket: updatedTicket,
              ...n,
              senderUserId: req.body.senderUserId,
            })
          )
        ).catch((error) => console.error('Ticket update notification error:', error));
      });
    }
  } catch (error) {
    console.error('Update Ticket Error:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to update ticket.',
      error: error.message,
    });
  }
};

const deleteTicket = async (req, res) => {
  try {
    const { id } = req.params;
    const query = mongoose.isValidObjectId(id) ? { _id: id } : { ticketNumber: id };

    const deleted = await Tickets.findOneAndDelete(query);
    if (!deleted) {
      return res.status(404).json({
        success: false,
        message: 'Ticket not found.',
      });
    }

    return res.status(200).json({
      success: true,
      message: 'Ticket deleted successfully.',
    });
  } catch (error) {
    console.error('Delete Ticket Error:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to delete ticket.',
      error: error.message,
    });
  }
};

// ─── Generate DMD ticket number ───────────────────────────────────────────────
const generateDemandNumber = () => generateTicketNumberWithPrefix('DMD');

// ─── Create Demand Ticket ─────────────────────────────────────────────────────
const createDemandTicket = async (req, res) => {
  try {
    const {
      requester,
      requesterEmail = '',
      department,
      targetDepartment = 'Inventory & Bullion Stores',
      priority = 'Medium',
      requiredDate,
      description = '',
      assignee = 'Unassigned',
      demandItems = [],   // Array of { itemName, category, quantity, unit, availableStock, purpose }
    } = req.body;

    // Required field check
    if (!requester || !requester.trim()) {
      return res.status(400).json({ success: false, message: 'Requester name is required.' });
    }
    if (!department || !department.trim()) {
      return res.status(400).json({ success: false, message: 'Department is required.' });
    }
    if (!Array.isArray(demandItems) || demandItems.length === 0) {
      return res.status(400).json({ success: false, message: 'At least one demand item is required.' });
    }

    // Validate each item
    for (let i = 0; i < demandItems.length; i++) {
      const item = demandItems[i];
      if (!item.itemName || !item.itemName.trim()) {
        return res.status(400).json({ success: false, message: `Item ${i + 1}: itemName is required.` });
      }
      if (!item.quantity && item.quantity !== 0) {
        return res.status(400).json({ success: false, message: `Item ${i + 1}: quantity is required.` });
      }
    }

    // Build subject
    const itemNames = demandItems.map((it) => (it.itemName || '').trim()).filter(Boolean);
    let subject = '';
    if (demandItems.length === 1) {
      subject = `Demand: ${itemNames[0]} (${demandItems[0].quantity} ${demandItems[0].unit || 'Grams'})`;
    } else {
      const preview = itemNames.slice(0, 2).join(', ');
      const extra = itemNames.length > 2 ? ` +${itemNames.length - 2} more` : '';
      subject = `Demand Requisition (${demandItems.length} items): ${preview}${extra}`;
    }

    const isPO = req.body.type === 'po';
    const ticketNumber = isPO
      ? await generateTicketNumberWithPrefix('PO')
      : await generateDemandNumber();
    const parsedDate = requiredDate ? new Date(requiredDate) : null;

    if (isPO) {
      if (demandItems.length === 1) {
        subject = `Purchase Order: ${itemNames[0]} (${demandItems[0].quantity} ${demandItems[0].unit || 'Units'})`;
      } else {
        const preview = itemNames.slice(0, 2).join(', ');
        const extra = itemNames.length > 2 ? ` +${itemNames.length - 2} more` : '';
        subject = `Purchase Order (${demandItems.length} items): ${preview}${extra}`;
      }
    }

    const rawImages = Array.isArray(req.body.images)
      ? req.body.images
      : (Array.isArray(req.body.details?.images) ? req.body.details.images : []);
    const uploadedTicketImages = rawImages.length > 0
      ? (await uploadTicketImagesToCloudinary(rawImages, 'msj-crm/tickets')).images
      : [];

    const resolvedRequesterEmail = (
      (typeof requesterEmail === 'string' && requesterEmail.trim()) ||
      req.authUser?.email ||
      req.user?.email ||
      ''
    ).trim().toLowerCase();

    const ticket = await Tickets.create({
      ticketNumber,
      type: isPO ? 'po' : 'demand',
      subject: req.body.subject || subject,
      requester: requester.trim(),
      requesterEmail: resolvedRequesterEmail,
      department: department.trim(),
      category: isPO ? 'Purchase Order' : 'Demand Ticket',
      priority,
      status: 'Open',
      requiredDate: parsedDate,
      description: description.trim() || subject,
      assignee: assignee || 'Unassigned',
      details: {
        ...(req.body.details || {}),
        requesterDepartment: department.trim(),
        targetDepartment,
        demandItems,
        images: uploadedTicketImages,
        poNumber: req.body.poNumber || req.body.details?.poNumber || '',
        vendorName: req.body.vendorName || req.body.details?.vendorName || '',
        paymentTerms: req.body.paymentTerms || req.body.details?.paymentTerms || '',
        deliveryAddress: req.body.deliveryAddress || req.body.details?.deliveryAddress || '',
      },
      quotations: [],
      approvalBy: '',
      replies: [],
    });

    res.status(201).json({
      success: true,
      message: isPO ? 'Purchase Order created successfully.' : 'Demand ticket created successfully.',
      ticket,
      data: ticket,
      notificationStatus: { queued: true },
    });
    setImmediate(() => {
      notifyTicketEvent({
        ticket,
        eventType: isPO ? 'po_created' : 'created',
        senderUserId: req.body.senderUserId,
      }).catch(error => console.error('Demand ticket create notification error:', error));
    });
  } catch (error) {
    console.error('Create Demand Ticket Error:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to create demand ticket.',
      error: error.message,
    });
  }
};
const importTicketsFromExcel = async (req, res) => {
  try {
    const rawTickets = Array.isArray(req.body?.tickets) ? req.body.tickets : [];
    if (!rawTickets.length) {
      return res.status(400).json({
        success: false,
        message: 'No ticket rows provided for import.',
      });
    }

    const allowedTypes = [
      'help',
      'hiring',
      'internalStoreIssue',
      'maintenance',
      'demand',
      'po',
      'Inward',
      'outward',
    ];
    const allowedPriorities = ['Low', 'Medium', 'High', 'Urgent'];
    const allowedStatuses = ['Open', 'In Progress', 'Resolved', 'Closed', 'Approved'];

    const normalizeEnum = (val, allowed, fallback) => {
      const s = String(val || '').trim();
      if (!s) return fallback;
      const match = allowed.find((a) => a.toLowerCase() === s.toLowerCase());
      return match || fallback;
    };

    const createdTickets = [];
    const errors = [];

    for (let idx = 0; idx < rawTickets.length; idx++) {
      const row = rawTickets[idx] || {};
      const requester = String(row.requester || '').trim();
      const department = String(row.department || '').trim();

      if (!requester || !department) {
        errors.push(`Row ${idx + 1}: Requester and Department are required.`);
        continue;
      }

      const safeType = normalizeEnum(row.type, allowedTypes, 'help');
      const safePriority = normalizeEnum(row.priority, allowedPriorities, 'Medium');
      const safeStatus = normalizeEnum(row.status, allowedStatuses, 'Open');

      let finalTicketNumber = '';
      if (row.ticketNumber && String(row.ticketNumber).trim()) {
        const candidate = String(row.ticketNumber).trim();
        const exists = await Tickets.findOne({ ticketNumber: candidate });
        finalTicketNumber = exists ? await generateTicketNumber() : candidate;
      } else {
        finalTicketNumber = await generateTicketNumber();
      }

      let parsedDate = null;
      if (row.requiredDate) {
        const d = new Date(row.requiredDate);
        if (!Number.isNaN(d.getTime())) parsedDate = d;
      }

      const description = String(row.description || '').trim();
      const subject =
        String(row.subject || '').trim() ||
        (description ? description.slice(0, 80) : 'Support Request');

      try {
        const ticket = await Tickets.create({
          ticketNumber: finalTicketNumber,
          type: safeType,
          subject,
          requester,
          requesterEmail: String(row.requesterEmail || '').trim().toLowerCase(),
          department,
          category: String(row.category || '').trim(),
          priority: safePriority,
          status: safeStatus,
          requiredDate: parsedDate,
          description,
          details: row.details && typeof row.details === 'object' ? row.details : {},
          quotations: [],
          approvalBy: String(row.approvalBy || '').trim(),
          assignee: String(row.assignee || '').trim() || 'Unassigned',
          replies: [],
        });

        createdTickets.push(ticket);
      } catch (rowErr) {
        errors.push(`Row ${idx + 1}: ${rowErr.message}`);
      }
    }

    res.status(201).json({
      success: true,
      message: `Imported ${createdTickets.length} ticket(s)${errors.length ? ` (${errors.length} skipped)` : ''}.`,
      importedCount: createdTickets.length,
      skippedCount: errors.length,
      tickets: createdTickets,
      errors,
    });
    if (createdTickets.length) {
      setImmediate(() => {
        Promise.allSettled(
          createdTickets.map((ticket) =>
            notifyTicketEvent({
              ticket,
              eventType: ticket.type === 'po' ? 'po_created' : 'created',
              senderUserId: req.body?.senderUserId,
            })
          )
        ).catch((error) => console.error('Imported ticket notifications error:', error));
      });
    }
    return;
  } catch (error) {
    console.error('Import Tickets Error:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to import tickets.',
      error: error.message,
    });
  }
};

module.exports = {
  createTicket,
  getAllTickets,
  getTicketById,
  updateTicketStatus,
  addReply,
  updateTicket,
  deleteTicket,
  createDemandTicket,
  importTicketsFromExcel,
};
