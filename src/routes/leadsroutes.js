const express = require('express');
const { addLeads, getLeads, getLeadsId, updateLeads, leadsDelete, leadsfilter, searchLeads, getLeadHistory, importLeadsExcel } = require('../controller/leadscontroller');
const router = express.Router();
const multer = require("multer");
const authenticateUser = require('../middleware/authenticateUser');
const requireModuleAccess = require('../middleware/requireModuleAccess');

router.use(authenticateUser);

router.post('/add', requireModuleAccess('leads', 'create'), addLeads);
router.get('/get', requireModuleAccess('leads', 'view'), getLeads);
router.get('/get/:id', requireModuleAccess(['leads', 'leads-profile'], 'view'), getLeadsId);
router.patch('/update/:id', requireModuleAccess(['leads', 'leads-profile'], 'edit'), updateLeads);
router.delete('/delete/:id', requireModuleAccess(['leads', 'leads-profile'], 'delete'), leadsDelete);
router.get('/filter', requireModuleAccess('leads', 'view'), leadsfilter);
router.get('/search', requireModuleAccess('leads', 'view'), searchLeads);
router.get('/history/:leadId', requireModuleAccess(['leads', 'leads-profile'], 'view'), getLeadHistory);
const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
        fileSize: 5 * 1024 * 1024
    },
    fileFilter: (req, file, cb) => {
        const allowedExtensions = /\.(xlsx|xls|csv)$/i;

        if (!allowedExtensions.test(file.originalname)) {
            return cb(
                new Error("Only Excel or CSV files are allowed")
            );
        }

        cb(null, true);
    }
});

// Excel se multiple leads import
router.post(
    "/import-excel",
    requireModuleAccess("leads", "create"),
    upload.single("file"),
    importLeadsExcel
);


module.exports = router;