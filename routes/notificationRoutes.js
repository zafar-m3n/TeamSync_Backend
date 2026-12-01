const express = require("express");
const router = express.Router();

const notificationController = require("../controllers/notificationController");
const { verifyToken } = require("../middleware/auth");
const validate = require("../middleware/validate");
const {
  listNotificationsSchema,
  notificationIdSchema,
  bulkDeleteSchema,
} = require("../validations/notificationValidation");

// Every signed-in user manages their own notifications; no extra permission.
router.use(verifyToken);

router.get("/", validate(listNotificationsSchema), notificationController.listNotifications);
router.get("/unread-count", notificationController.getUnreadCount);
router.patch("/read-all", notificationController.markAllRead);
router.patch("/:id/read", validate(notificationIdSchema), notificationController.markRead);
router.post("/delete", validate(bulkDeleteSchema), notificationController.bulkDelete);
router.delete("/:id", validate(notificationIdSchema), notificationController.deleteNotification);

module.exports = router;
