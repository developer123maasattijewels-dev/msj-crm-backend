const express = require("express");
const {
    addChecklist,
    getChecklists,
    getChecklistOccurrences,
    getChecklistById,
    submitChecklistResponse,
    importChecklistsExcel,
    updateChecklist,
    deleteChecklist
} = require("../controller/checklistController");
const multer = require("multer");
const authenticateUser = require("../middleware/authenticateUser");
const requireModuleAccess = require("../middleware/requireModuleAccess");

const router = express.Router();
router.use(authenticateUser);
const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 5 * 1024 * 1024 },
    fileFilter: (req, file, cb) => {
        if (!/\.(xlsx|xls|csv)$/i.test(file.originalname)) {
            return cb(new Error("Only Excel or CSV files are allowed."));
        }
        cb(null, true);
    }
});

const handleExcelUpload = (req, res, next) => {
    upload.single("file")(req, res, err => {
        if (err) {
            return res.status(400).json({
                success: false,
                message: err.message || "Invalid Excel or CSV upload."
            });
        }
        next();
    });
};

router.post("/", requireModuleAccess("checklists", "create"), addChecklist);
router.post("/import-excel", requireModuleAccess("checklists", "create"), handleExcelUpload, importChecklistsExcel);
router.post("/:id/responses", requireModuleAccess("checklists", "edit"), submitChecklistResponse);
router.get("/", requireModuleAccess("checklists", "view"), getChecklists);
router.get("/occurrences", requireModuleAccess("checklists", "view"), getChecklistOccurrences);
router.get("/:id", requireModuleAccess("checklists", "view"), getChecklistById);
router.put("/:id", requireModuleAccess("checklists", "edit"), updateChecklist);
router.delete("/:id", requireModuleAccess("checklists", "delete"), deleteChecklist);

module.exports = router;
