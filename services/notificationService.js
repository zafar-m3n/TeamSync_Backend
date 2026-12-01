const logger = require("../utils/logger");
const { sendEmail } = require("../utils/email");
const hasPermission = require("../utils/hasPermission");
const { emitToUsers } = require("../config/socket");

// Runs `task` once the response has gone out, so notifications and email never delay
// or fail a request. Errors are logged, never thrown.
const afterResponse = (res, task) => {
  res.once("finish", () => {
    Promise.resolve()
      .then(task)
      .catch((err) => logger.error(`Notification failed: ${err.message}`));
  });
};

const DEADLOCK = 1213;

// Adds to the user's unread row for this group, or starts one. The unique key on
// (user_id, unread_group_key) makes this atomic; LAST_INSERT_ID(id) returns the row id
// either way. affectedRows is 1 for an insert and 2 for an update. Times come from
// UTC_TIMESTAMP(): a JS Date in raw replacements is written in the server's local zone.
// `count` sets the row's count outright (e.g. unread chat messages); null adds one.
const upsertGrouped = async (userId, fields, attempt = 1) => {
  const db = require("../models");
  try {
    const [insertId, affectedRows] = await db.sequelize.query(
      `INSERT INTO notifications
        (user_id, type, title, body, link, entity_type, entity_id, group_key, count, created_at, updated_at)
       VALUES (:userId, :type, :title, :body, :link, :entityType, :entityId, :groupKey, COALESCE(:count, 1), UTC_TIMESTAMP(), UTC_TIMESTAMP())
       ON DUPLICATE KEY UPDATE
        id = LAST_INSERT_ID(id), count = COALESCE(:count, count + 1), type = VALUES(type), title = VALUES(title),
        body = VALUES(body), link = VALUES(link), entity_type = VALUES(entity_type),
        entity_id = VALUES(entity_id), updated_at = UTC_TIMESTAMP()`,
      { replacements: { userId, count: null, ...fields }, type: db.Sequelize.QueryTypes.INSERT },
    );
    return { id: insertId, created: affectedRows === 1 };
  } catch (err) {
    if (err.parent?.errno === DEADLOCK && attempt < 3) {
      return upsertGrouped(userId, fields, attempt + 1);
    }
    throw err;
  }
};

const emitSafely = (userId, event, payload) => {
  try {
    emitToUsers([userId], event, payload);
  } catch (err) {
    logger.error(`Notification emit failed for user ${userId}: ${err.message}`);
  }
};

// Creates in-app notifications and pushes them to connected clients. `actorId` is
// never notified about their own action. With `groupKey`, repeats fold into the
// user's single unread row for that key (count goes up) instead of adding rows.
const notify = async (
  userIds,
  { type, title, body = null, link = null, entity = null, groupKey = null, count = null, actorId = null },
) => {
  const db = require("../models");
  const recipients = [...new Set(userIds.filter((id) => id != null && id !== actorId))];
  if (!recipients.length) {
    return;
  }
  const fields = {
    type,
    title,
    body,
    link,
    entityType: entity?.type ?? null,
    entityId: entity?.id ?? null,
  };

  if (!groupKey) {
    const rows = await db.Notification.bulkCreate(recipients.map((userId) => ({ userId, ...fields })));
    rows.forEach((row) => emitSafely(row.userId, "notification:new", row.toJSON()));
    return;
  }

  // One user's failure must not stop the others.
  const results = await Promise.allSettled(
    recipients.map(async (userId) => {
      const { id, created } = await upsertGrouped(userId, { ...fields, groupKey, count });
      const row = await db.Notification.findByPk(id);
      emitSafely(userId, created ? "notification:new" : "notification:updated", row.toJSON());
    }),
  );
  results
    .filter((r) => r.status === "rejected")
    .forEach((r) => logger.error(`Grouped notification failed: ${r.reason?.message}`));
};

// Marks the user's unread notifications read: one (id), one group (groupKey) or all.
// updated_at is kept as is: it orders the list by the last activity, and reading is not
// activity (the column would otherwise bump itself via ON UPDATE CURRENT_TIMESTAMP).
const markRead = async (userId, { id, groupKey } = {}) => {
  const db = require("../models");
  const filters = [id != null && "AND id = :id", groupKey != null && "AND group_key = :groupKey"].filter(Boolean);
  const [, affected] = await db.sequelize.query(
    `UPDATE notifications SET read_at = UTC_TIMESTAMP(), updated_at = updated_at
     WHERE user_id = :userId AND read_at IS NULL ${filters.join(" ")}`,
    { replacements: { userId, id, groupKey }, type: db.Sequelize.QueryTypes.UPDATE },
  );
  return affected;
};

// Marks the user's unread grouped notification read (e.g. once they open the chat) and tells
// their open tabs so the bell updates.
const markGroupRead = async (userId, groupKey) => {
  const affected = await markRead(userId, { groupKey });
  if (affected) emitSafely(userId, "notification:read", { groupKey });
  return affected;
};

// Rewrites the user's unread grouped notification in place (count, title, body) without
// moving it up the list; does nothing if there is none. Returns whether one was changed.
const updateUnreadGroup = async (userId, groupKey, { title, body, count }) => {
  const db = require("../models");
  const row = await db.Notification.findOne({ where: { userId, groupKey, readAt: null } });
  if (!row) return false;
  await db.sequelize.query(
    `UPDATE notifications SET title = :title, body = :body, count = :count, updated_at = updated_at
     WHERE id = :id AND read_at IS NULL`,
    { replacements: { id: row.id, title, body, count }, type: db.Sequelize.QueryTypes.UPDATE },
  );
  await row.reload();
  emitSafely(userId, "notification:updated", row.toJSON());
  return true;
};

// Deletes the user's unread grouped notification, e.g. when everything it counted is gone.
const removeUnreadGroup = async (userId, groupKey) => {
  const db = require("../models");
  const removed = await db.Notification.destroy({ where: { userId, groupKey, readAt: null } });
  if (removed) emitSafely(userId, "notification:removed", { groupKey });
  return removed;
};

// ---- Leave ----

const describeLeave = (request, days) => {
  const range =
    request.startDate === request.endDate ? request.startDate : `${request.startDate} to ${request.endDate}`;
  const amount = request.isHalfDay ? "half a day" : `${days} working day${days === 1 ? "" : "s"}`;
  return `${request.leaveType?.name ?? "Leave"}, ${range} (${amount})`;
};

const displayName = (user) => user?.employee?.fullName ?? user?.email ?? null;

const leaveEntity = (request) => ({ type: "leave_request", id: request.id });

// Active users whose role may approve anyone's leave (leave.approve + leave.view_all).
const leaveApproverIds = async () => {
  const db = require("../models");
  const roles = await db.Role.findAll({ attributes: ["id"] });
  const roleIds = [];
  for (const role of roles) {
    if ((await hasPermission(role.id, "leave", "approve")) && (await hasPermission(role.id, "leave", "view_all"))) {
      roleIds.push(role.id);
    }
  }
  if (!roleIds.length) {
    return [];
  }
  const users = await db.User.findAll({ where: { roleId: roleIds, isActive: true }, attributes: ["id"] });
  return users.map((u) => u.id);
};

// The request with its type, employee (and their user and manager) and who decided it.
const loadLeaveRequest = (requestId) => {
  const db = require("../models");
  return db.LeaveRequest.findByPk(requestId, {
    include: [
      { association: "leaveType", attributes: ["name"] },
      {
        association: "employee",
        attributes: ["id", "fullName", "userId", "managerId"],
        include: [
          { association: "user", attributes: ["id", "isActive"] },
          {
            association: "manager",
            attributes: ["fullName"],
            include: { association: "user", attributes: ["id", "isActive"] },
          },
        ],
      },
      {
        association: "approvedByUser",
        attributes: ["email"],
        include: { association: "employee", attributes: ["fullName"] },
      },
    ],
  });
};

// The employee's active user id, or null (logged) when there is no one to tell.
const activeEmployeeUserId = (request, what) => {
  const user = request.employee?.user;
  if (!user?.isActive) {
    logger.info(`Leave request ${request.id}: employee has no active account, ${what} notification skipped`);
    return null;
  }
  return user.id;
};

// New leave request: the employee's manager, or HR/Admin approvers if there is no
// manager with an active account.
const notifyLeaveSubmitted = async (requestId) => {
  const { leaveDaysFor } = require("./workingDayService");
  const request = await loadLeaveRequest(requestId);
  if (!request) {
    return;
  }

  const { employee } = request;
  const managerUser = employee.manager?.user;
  const toManager = Boolean(managerUser?.isActive);
  const recipients = toManager ? [managerUser.id] : await leaveApproverIds();
  if (!recipients.length) {
    logger.info(`Leave request ${request.id}: no manager or approver to notify`);
    return;
  }

  const { total } = await leaveDaysFor(employee.id, request);
  await notify(recipients, {
    type: "leave_submitted",
    title: `Leave request from ${employee.fullName}`,
    body: `${describeLeave(request, total)}. Waiting for a decision.`,
    link: toManager ? "/team-leave" : "/leave",
    entity: leaveEntity(request),
    actorId: employee.userId,
  });
};

// Approved or rejected: tell the employee, with dates, type, day count and who decided.
const notifyLeaveDecision = async (requestId) => {
  const { withLeaveDays } = require("./leaveRequestService");
  const request = await loadLeaveRequest(requestId);
  if (!request || !["Approved", "Rejected"].includes(request.status)) {
    return;
  }
  const userId = activeEmployeeUserId(request, "decision");
  if (!userId) {
    return;
  }

  const [{ days }] = await withLeaveDays([request]);
  const decision = request.status.toLowerCase();
  const decidedBy = displayName(request.approvedByUser);
  await notify([userId], {
    type: `leave_${decision}`,
    title: `Your leave request was ${decision}`,
    body: `${describeLeave(request, days)}${decidedBy ? `. ${request.status} by ${decidedBy}` : ""}.`,
    link: "/my-leave",
    entity: leaveEntity(request),
    actorId: request.approvedBy,
  });
};

// Approved leave cancelled by someone else; nobody is told about their own cancel.
const notifyLeaveCancelled = async (requestId, actorId) => {
  const db = require("../models");
  const { withLeaveDays } = require("./leaveRequestService");
  const request = await loadLeaveRequest(requestId);
  if (!request || request.status !== "Cancelled") {
    return;
  }
  const userId = activeEmployeeUserId(request, "cancellation");
  if (!userId || userId === actorId) {
    return;
  }

  const [[{ days }], actor] = await Promise.all([
    withLeaveDays([request]),
    db.User.findByPk(actorId, {
      attributes: ["email"],
      include: { association: "employee", attributes: ["fullName"] },
    }),
  ]);
  const cancelledBy = displayName(actor);
  await notify([userId], {
    type: "leave_cancelled",
    title: "Your approved leave was cancelled",
    body: `${describeLeave(request, days)}${cancelledBy ? `. Cancelled by ${cancelledBy}` : ""}.`,
    link: "/my-leave",
    entity: leaveEntity(request),
    actorId,
  });
};

// ---- Training, shifts and goals ----

// Active login accounts behind these employees (current employees in these departments,
// when departmentIds are given).
const activeUserIdsFor = async ({ employeeIds = [], departmentIds = [] }) => {
  const db = require("../models");
  const { Op } = db.Sequelize;
  const { statusFilter } = require("./employmentStatusService");
  const targets = [];
  if (employeeIds.length) targets.push({ id: { [Op.in]: employeeIds } });
  if (departmentIds.length) {
    targets.push({ [Op.and]: [{ departmentId: { [Op.in]: departmentIds } }, statusFilter("current", Op)] });
  }
  if (!targets.length) {
    return [];
  }
  const employees = await db.Employee.findAll({
    where: { [Op.or]: targets },
    attributes: ["userId"],
    include: { association: "user", attributes: [], where: { isActive: true } },
  });
  return employees.map((e) => e.userId);
};

// New assignments only: the assigned employees plus the current members of assigned departments.
const notifyTrainingAssigned = async ({ documentId, employeeIds, departmentIds, actorId }) => {
  const db = require("../models");
  const [document, userIds] = await Promise.all([
    db.TrainingDocument.findByPk(documentId, { attributes: ["id", "title"] }),
    activeUserIdsFor({ employeeIds, departmentIds }),
  ]);
  if (!document) {
    return;
  }
  await notify(userIds, {
    type: "training_assigned",
    title: "New training assigned",
    body: document.title,
    link: "/my-training",
    entity: { type: "training_document", id: document.id },
    actorId,
  });
};

// Employees whose shift actually changed; shiftId null means it was removed.
const notifyShiftChanged = async ({ employeeIds, shiftId, actorId }) => {
  const db = require("../models");
  const [shift, userIds] = await Promise.all([
    shiftId ? db.Shift.findByPk(shiftId, { attributes: ["id", "name", "startTime", "endTime"] }) : null,
    activeUserIdsFor({ employeeIds }),
  ]);
  const hhmm = (time) => String(time).slice(0, 5);
  await notify(userIds, {
    type: "shift_changed",
    title: shift ? "Your shift has changed" : "Your shift was removed",
    body: shift ? `${shift.name} (${hhmm(shift.startTime)}–${hhmm(shift.endTime)})` : null,
    link: "/my-profile",
    entity: shift ? { type: "shift", id: shift.id } : null,
    actorId,
  });
};

const GOAL_MESSAGES = {
  created: { type: "goal_created", title: (g) => `New goal: ${g.title}` },
  updated: { type: "goal_updated", title: (g) => `Goal updated: ${g.title}` },
  actual: { type: "goal_progress", title: (g) => `Progress recorded: ${g.title}` },
};

const notifyGoalChange = async (goalId, change, actorId) => {
  const db = require("../models");
  const goal = await db.Goal.findByPk(goalId, {
    include: { association: "employee", attributes: ["userId"], include: { association: "user", attributes: ["isActive"] } },
  });
  if (!goal?.employee?.user?.isActive) {
    return;
  }
  const message = GOAL_MESSAGES[change];
  const body =
    change === "actual"
      ? `${Number(goal.actualValue)} of ${Number(goal.numericTarget)} (${Number(goal.percentComplete)}%)`
      : `Target ${Number(goal.numericTarget)} by ${goal.targetDate}`;
  await notify([goal.employee.userId], {
    type: message.type,
    title: message.title(goal),
    body,
    link: "/my-goals",
    entity: { type: "goal", id: goal.id },
    actorId,
  });
};

// ---- Email (password reset only) ----

const escapeHtml = (value) =>
  String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const appLink = (path) => `${(process.env.NODE_TEAMSYNC_CLIENT_URL || "").replace(/\/$/, "")}${path}`;

// Plain message: a greeting, a few lines, and an optional link. `lines` are plain text.
const compose = ({ greeting, lines, link }) => {
  const all = [greeting, "", ...lines, ...(link ? ["", `${link.label}: ${link.url}`] : [])];
  const html = [
    `<p>${escapeHtml(greeting)}</p>`,
    ...lines.map((l) => `<p>${escapeHtml(l)}</p>`),
    link ? `<p><a href="${escapeHtml(link.url)}">${escapeHtml(link.label)}</a></p>` : "",
  ].join("\n");
  return { text: all.join("\n"), html };
};

// An administrator reset this user's password. Never includes the password itself.
// Email only: the user has just been signed out, so an in-app notice would go unseen.
const notifyPasswordReset = async (userId) => {
  const db = require("../models");
  const user = await db.User.findByPk(userId, {
    attributes: ["email"],
    include: { association: "employee", attributes: ["fullName"] },
  });
  if (!user) {
    return;
  }
  await sendEmail({
    to: user.email,
    subject: "Your TeamSync password was reset",
    ...compose({
      greeting: `Hi ${user.employee?.fullName ?? "there"},`,
      lines: [
        "An administrator has reset your TeamSync password, and you have been signed out everywhere.",
        "Ask them for your new password. If you did not expect this, contact HR.",
      ],
      link: { label: "Sign in to TeamSync", url: appLink("/login") },
    }),
  });
};

module.exports = {
  afterResponse,
  notify,
  markRead,
  markGroupRead,
  updateUnreadGroup,
  removeUnreadGroup,
  notifyLeaveSubmitted,
  notifyLeaveDecision,
  notifyLeaveCancelled,
  notifyTrainingAssigned,
  notifyShiftChanged,
  notifyGoalChange,
  notifyPasswordReset,
};
