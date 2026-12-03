
const express = require("express");
const fs = require("fs");
const path = require("path");
const multer = require("multer");
const { randomUUID } = require("crypto");
const authenticateUser = require("../middleware/authenticateUser");
const requireModuleAccess = require("../middleware/requireModuleAccess");
const {
    createInterview,
    getAllInterviews,
    getInterviewById,
    updateInterview,
    deleteInterview,
} = require("../controller/interview");
const router = express.Router();
router.use(authenticateUser);

const uploadDirectory = path.resolve(__dirname, "../../public/Uploads");
fs.mkdirSync(uploadDirectory, { recursive: true });

const allowedResumeTypes = new Map([
    [".pdf", "application/pdf"],
    [".doc", "application/msword"],
    [".docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
]);

const resumeUpload = multer({
    storage: multer.diskStorage({
        destination: uploadDirectory,
        filename: (req, file, callback) => {
            callback(null, `${randomUUID()}${path.extname(file.originalname).toLowerCase()}`);
        },
    }),
    limits: {
        fileSize: 5 * 1024 * 1024,
        files: 1,
    },
    fileFilter: (req, file, callback) => {
        const extension = path.extname(file.originalname).toLowerCase();
        if (allowedResumeTypes.get(extension) !== file.mimetype) {
            return callback(new Error("Upload a PDF, DOC, or DOCX resume."));
        }
        callback(null, true);
    },
});

const handleResumeUpload = (req, res, next) => {
    resumeUpload.single("resume")(req, res, (error) => {
        if (error) {
            const message = error.code === "LIMIT_FILE_SIZE"
                ? "Resume must be 5 MB or smaller."
                : error.message;
            return res.status(400).json({ success: false, message });
        }
        next();
    });
};

// Candidate registration and dashboard
router.post("/add", requireModuleAccess("hr-hiring", "create"), handleResumeUpload, createInterview);
router.get("/candidate/:id", requireModuleAccess("hr-hiring", "view"), getInterviewById);
router.patch("/candidate/:id", requireModuleAccess("hr-hiring", "edit"), handleResumeUpload, updateInterview);
router.put("/candidate/:id", requireModuleAccess("hr-hiring", "edit"), handleResumeUpload, updateInterview);
router.delete("/candidate/:id", requireModuleAccess("hr-hiring", "delete"), deleteInterview);
router.get("/", requireModuleAccess("hr-hiring", "view"), getAllInterviews);

// Individual candidate aliases
router.get("/:id", requireModuleAccess("hr-hiring", "view"), getInterviewById);
router.put("/:id", requireModuleAccess("hr-hiring", "edit"), handleResumeUpload, updateInterview);
router.patch("/:id", requireModuleAccess("hr-hiring", "edit"), handleResumeUpload, updateInterview);
router.delete("/:id", requireModuleAccess("hr-hiring", "delete"), deleteInterview);

// // Hiring workflow
// router.patch("/:id/stage", updateHiringStage);
// router.patch("/:id/training", assignTraining);
// router.patch("/:id/review", submitReview);
// router.patch("/:id/joining", updateJoining);
// router.patch("/:id/salary", updateSalary);

module.exports = router;