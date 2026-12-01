const express = require("express");
const router = express.Router();

const shiftController = require("../controllers/shiftController");
const { verifyToken } = require("../middleware/auth");
const { checkPermission, checkAnyPermission } = require("../middleware/permission");
const validate = require("../middleware/validate");
const {
  createShiftSchema,
  updateShiftSchema,
  shiftIdSchema,
  previewAssignmentSchema,
  createAssignmentSchema,
} = require("../validations/shiftValidation");

router.post(
  "/",
  verifyToken,
  checkPermission("shifts", "manage"),
  validate(createShiftSchema),
  shiftController.createShift,
);
router.get("/", verifyToken, checkAnyPermission("shifts", ["manage", "assign"]), shiftController.listShifts);
router.get("/:id", verifyToken, checkPermission("shifts", "manage"), shiftController.getShift);
router.patch(
  "/:id",
  verifyToken,
  checkPermission("shifts", "manage"),
  validate(updateShiftSchema),
  shiftController.updateShift,
);
router.delete(
  "/:id",
  verifyToken,
  checkPermission("shifts", "manage"),
  validate(shiftIdSchema),
  shiftController.deleteShift,
);
router.post(
  "/:id/assignments/preview",
  verifyToken,
  checkPermission("shifts", "assign"),
  validate(previewAssignmentSchema),
  shiftController.previewAssignment,
);
router.post(
  "/:id/assignments",
  verifyToken,
  checkPermission("shifts", "assign"),
  validate(createAssignmentSchema),
  shiftController.createAssignment,
);

module.exports = router;
