
const express = require("express");
const router = express.Router();

const upload = require("../middleware/upload");
const { uploadImages } = require("../controller/imageController");

router.post(
  "/upload",
  upload.array("images", 10),
  uploadImages
);

module.exports = router;
