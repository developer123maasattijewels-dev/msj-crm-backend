const express = require("express");
const {
    addChecklist,
    getChecklists,
    getChecklistOccurrences,
    getChecklistById,
    submitChecklistResponse,
    addChecklistFollowUp,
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

const responseAttachmentUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 10 * 1024 * 1024, files: 1 },
    fileFilter: (_req, file, cb) => {
        const isImage = /^image\/(jpeg|jpg|png|webp|gif)$/i.test(file.mimetype || "");
        const isAllowedExt = /\.(jpe?g|png|webp|gif|pdf|docx?|xlsx?|csv|txt)$/i.test(file.originalname || "");
        if (!isImage && !isAllowedExt) {
            return cb(new Error("Only images (JPG, PNG, WebP, GIF) or PDF/Office/TXT files are allowed."));
        }
        cb(null, true);
    }
});

const handleResponseAttachmentUpload = (req, res, next) => {
    const contentType = String(req.headers["content-type"] || "");
    if (!contentType.toLowerCase().includes("multipart/form-data")) {
        return next();
    }
    responseAttachmentUpload.single("attachment")(req, res, err => {
        if (err) {
            const message = err.code === "LIMIT_FILE_SIZE"
                ? "Attachment must be 10 MB or smaller."
                : (err.message || "Invalid attachment upload.");
            return res.status(400).json({ success: false, message });
        }
        next();
    });
};

router.post("/", requireModuleAccess("checklists", "create"), addChecklist);
router.post("/import-excel", requireModuleAccess("checklists", "create"), handleExcelUpload, importChecklistsExcel);
router.post("/:id/responses", requireModuleAccess("checklists", "edit"), handleResponseAttachmentUpload, submitChecklistResponse);
router.post("/:id/follow-ups", requireModuleAccess("checklists", "edit"), addChecklistFollowUp);
router.get("/", requireModuleAccess("checklists", "view"), getChecklists);
router.get("/occurrences", requireModuleAccess("checklists", "view"), getChecklistOccurrences);
router.get("/:id", requireModuleAccess("checklists", "view"), getChecklistById);
router.put("/:id", requireModuleAccess("checklists", "edit"), updateChecklist);
router.delete("/:id", requireModuleAccess("checklists", "delete"), deleteChecklist);

module.exports = router;
