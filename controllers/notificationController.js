const db = require("../models");
const AppError = require("../utils/AppError");
const catchAsync = require("../utils/catchAsync");
const { sendSuccess, sendDeleted } = require("../utils/apiResponse");
const { parsePagination, buildPaginationMeta } = require("../utils/pagination");
const { markRead: markUserRead } = require("../services/notificationService");

const { Op } = db.Sequelize;

// Every query is scoped to the caller, so another user's id is simply not found.
const findOwnOr404 = async (req) => {
  const notification = await db.Notification.findOne({ where: { id: req.params.id, userId: req.user.id } });
  if (!notification) {
    throw new AppError("Notification not found", 404, "NOT_FOUND");
  }
  return notification;
};

const READ_FILTER = {
  unread: { readAt: null },
  read: { readAt: { [Op.ne]: null } },
};

const listNotifications = catchAsync(async (req, res) => {
  const { status } = req.validatedQuery;
  const { page, limit, offset } = parsePagination(req.validatedQuery);

  const { rows, count } = await db.Notification.findAndCountAll({
    where: { userId: req.user.id, ...(status ? READ_FILTER[status] : {}) },
    order: [
      ["updatedAt", "DESC"],
      ["id", "DESC"],
    ],
    limit,
    offset,
  });

  return sendSuccess(res, 200, rows, buildPaginationMeta(page, limit, count));
});

const getUnreadCount = catchAsync(async (req, res) => {
  const count = await db.Notification.count({ where: { userId: req.user.id, readAt: null } });
  return sendSuccess(res, 200, { count });
});

const markRead = catchAsync(async (req, res) => {
  const notification = await findOwnOr404(req);
  if (!notification.readAt) {
    await markUserRead(req.user.id, { id: notification.id });
    await notification.reload();
  }
  return sendSuccess(res, 200, notification);
});

const markAllRead = catchAsync(async (req, res) => {
  const updated = await markUserRead(req.user.id);
  return sendSuccess(res, 200, { updated });
});

const deleteNotification = catchAsync(async (req, res) => {
  const notification = await findOwnOr404(req);
  await notification.destroy();
  return sendDeleted(res, notification.id, "Notification deleted");
});

// Ids that aren't the caller's are ignored; `deleted` says how many went.
const bulkDelete = catchAsync(async (req, res) => {
  const deleted = await db.Notification.destroy({
    where: { id: { [Op.in]: [...new Set(req.body.ids)] }, userId: req.user.id },
  });
  return sendSuccess(res, 200, { deleted });
});

module.exports = {
  listNotifications,
  getUnreadCount,
  markRead,
  markAllRead,
  deleteNotification,
  bulkDelete,
};
