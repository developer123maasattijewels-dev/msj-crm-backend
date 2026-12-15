
const express = require("express");
const router = express.Router();
const authenticateUser = require("../middleware/authenticateUser");

const upload = require("../middleware/upload");
const { uploadImages } = require("../controller/imageController");

router.post(
  "/upload",
  authenticateUser,
  upload.array("images", 10),
  uploadImages
);

module.exports = router;
