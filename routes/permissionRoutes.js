const express = require("express");
const router = express.Router();

const permissionController = require("../controllers/permissionController");
const { verifyToken } = require("../middleware/auth");
const { checkPermission } = require("../middleware/permission");

router.get("/", verifyToken, checkPermission("permissions", "view"), permissionController.listPermissions);

module.exports = router;
