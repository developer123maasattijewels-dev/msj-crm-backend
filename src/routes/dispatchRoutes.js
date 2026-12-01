const express = require("express");
const authenticateUser = require("../middleware/authenticateUser");
const { getDispatches, saveDispatch } = require("../controller/dispatchController");

const router = express.Router();

router.use(authenticateUser);
router.get("/", getDispatches);
router.post("/", saveDispatch);
router.put("/:id", saveDispatch);

module.exports = router;