const express = require('express');
const mongoose = require('mongoose');
const router = express.Router();
const authenticateUser = require('../middleware/authenticateUser');
const requireModuleAccess = require('../middleware/requireModuleAccess');
const FollowUp = require('../models/followups');

const FOLLOW_UP_TYPES = ['client', 'sales', 'excel', 'meeting', 'daily'];
const FOLLOW_UP_RESOURCE_KEYS = [
    'followups',
    ...FOLLOW_UP_TYPES.map((type) => `followups-${type}`)
];

const getFollowUpResourceKeys = async (req) => {
    let followUpType =
        req.body?.followUpType ||
        req.body?.data?.followUpType ||
        req.query?.followUpType;

    if (req.params.id && mongoose.Types.ObjectId.isValid(req.params.id)) {
        const record = await FollowUp.findById(req.params.id).select('followUpType').lean();
        followUpType = record?.followUpType || followUpType;
    }

    if (FOLLOW_UP_TYPES.includes(String(followUpType || '').toLowerCase())) {
        return {
            keys: FOLLOW_UP_RESOURCE_KEYS,
            requiredKeys: [`followups-${String(followUpType).toLowerCase()}`],
            containerKey: 'followups'
        };
    }

    return {
        keys: FOLLOW_UP_RESOURCE_KEYS,
        requiredKeys: FOLLOW_UP_RESOURCE_KEYS,
        containerKey: 'followups'
    };
};

const {
    createFollowUp,
    getFollowUps,
    getFollowUpById,
    updateFollowUp,
    deleteFollowUp
} = require('../controller/followup');

router.use(authenticateUser);

// Create Follow Up
router.post('/add', requireModuleAccess(getFollowUpResourceKeys, 'create'), createFollowUp);

// Get All Follow Ups
router.get('/followup', requireModuleAccess(getFollowUpResourceKeys, 'view'), getFollowUps);

// Get Follow Up by ID
router.get('/followup/:id', requireModuleAccess(getFollowUpResourceKeys, 'view'), getFollowUpById);

// Update Follow Up
router.put('/followup/:id', requireModuleAccess(getFollowUpResourceKeys, 'edit'), updateFollowUp);

// Delete Follow Up
router.delete('/followup/:id', requireModuleAccess(getFollowUpResourceKeys, 'delete'), deleteFollowUp);

module.exports = router;