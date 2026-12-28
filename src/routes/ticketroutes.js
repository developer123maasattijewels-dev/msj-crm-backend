const express = require('express');
const {
  createTicket,
  getAllTickets,
  getTicketById,
  updateTicketStatus,
  addReply,
  updateTicket,
  deleteTicket,
  createDemandTicket,
  importTicketsFromExcel,
} = require('../controller/Ticket');

const router = express.Router();
const authenticateUser = require('../middleware/authenticateUser');
const requireModuleAccess = require('../middleware/requireModuleAccess');

// Public endpoint for standalone ticket submission link (no CRM login required)
router.post(
  '/public/create',
  (req, res, next) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const requesterEmail =
      typeof body.requesterEmail === 'string'
        ? body.requesterEmail.trim().toLowerCase()
        : '';

    if (!requesterEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(requesterEmail)) {
      return res.status(400).json({
        success: false,
        message: 'A valid email address is required so we can send ticket updates.',
      });
    }

    req.body = {
      ...body,
      requesterEmail,
      status: 'Open',
      quotations: [],
      approvalBy: '',
      assignee: 'Unassigned',
    };
    next();
  },
  createTicket
);

router.use(authenticateUser);

// Create Ticket
router.post('/create', requireModuleAccess('tickets', 'create'), createTicket);
router.post('/add', requireModuleAccess('tickets', 'create'), createTicket);
router.post('/import-excel', requireModuleAccess('tickets', 'create'), importTicketsFromExcel);

// Get All Tickets (supports query parameters: search, status, priority, type, department, page, limit)
router.get('/get', requireModuleAccess('tickets', 'view'), getAllTickets);
router.get('/all', requireModuleAccess('tickets', 'view'), getAllTickets);
router.get('/', requireModuleAccess('tickets', 'view'), getAllTickets);

// Get Single Ticket by ID or ticketNumber
router.get('/get/:id', requireModuleAccess('tickets', 'view'), getTicketById);

// Update Status
router.put('/status/:id', requireModuleAccess('tickets', 'edit'), updateTicketStatus);
router.patch('/status/:id', requireModuleAccess('tickets', 'edit'), updateTicketStatus);

// Add Activity Log / Reply Note
router.post('/reply/:id', requireModuleAccess('tickets', 'edit'), addReply);

// Update Ticket Details
router.put('/update/:id', requireModuleAccess('tickets', 'edit'), updateTicket);

// Delete Ticket
router.delete('/delete/:id', requireModuleAccess('tickets', 'delete'), deleteTicket);

router.post('/demand/create', requireModuleAccess('tickets', 'create'), createDemandTicket);

module.exports = router;
