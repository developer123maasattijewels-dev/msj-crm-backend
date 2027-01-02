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

const PC_FOLLOWUP_VIEW_KEYS = [
  'pcfollowups',
  'pcfollowups-requests',
  'pcfollowups-active',
  'pcfollowups-daily',
  'pcfollowups-pipeline',
  'pcfollowups-reminders',
  'pcfollowups-all',
];

// Every route requires a verified JWT AND view access to `pcfollowups` or any sub-module
// (Admins automatically bypass). Fine-grained action/ownership checks are strictly
// enforced inside each controller against MongoDB Access records + user role.
router.use(authenticateUser);
router.use(requireModuleAccess(PC_FOLLOWUP_VIEW_KEYS, 'view'));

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

// Edit Metadata (PC / Admin / permitted users)
router.patch('/:id', editFollowUp);

// Soft Delete (Admin / explicitly permitted users)
router.delete('/:id', deleteFollowUp);

module.exports = router;
