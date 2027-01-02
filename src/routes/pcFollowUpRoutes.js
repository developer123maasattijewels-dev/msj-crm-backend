const express = require('express');
const router = express.Router();
const authenticateUser = require('../middleware/authenticateUser');
const requireModuleAccess = require('../middleware/requireModuleAccess');
const {
  listFollowUps,
  getFollowUpById,
  createBatchRequest,
  createDirectFollowUp,
  acceptRequest,
  addDailyUpdate,
  editFollowUp,
  reminderAction,
  deleteFollowUp,
} = require('../controller/pcFollowUpController');

// Every route requires a verified JWT AND access to the `pcfollowups` module
// (Admins automatically bypass requireModuleAccess). Fine-grained RBAC &
// ownership checks are enforced strictly inside each controller.
router.use(authenticateUser);
router.use(requireModuleAccess('pcfollowups', 'view'));

// List & Detail
router.get('/', listFollowUps);
router.get('/:id', getFollowUpById);

// Create (CRM Batch Request → PC, or PC Direct Follow-up)
router.post('/batch-request', createBatchRequest);
router.post('/', createDirectFollowUp);

// Workflow Actions
router.patch('/:id/accept', acceptRequest);
router.post('/:id/daily-update', addDailyUpdate);
router.post('/:id/reminder', reminderAction);

// Edit Metadata (PC / Admin)
router.patch('/:id', editFollowUp);

// Soft Delete (Admin only)
router.delete('/:id', deleteFollowUp);

module.exports = router;
