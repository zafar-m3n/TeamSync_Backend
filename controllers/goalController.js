const dayjs = require("dayjs");

const db = require("../models");
const { Op } = db.Sequelize;
const AppError = require("../utils/AppError");
const catchAsync = require("../utils/catchAsync");
const { sendSuccess, sendDeleted } = require("../utils/apiResponse");
const { parsePagination, buildPaginationMeta } = require("../utils/pagination");
const hasPermission = require("../utils/hasPermission");
const { getRequesterEmployee } = require("../services/requesterService");
const { afterResponse, notifyGoalChange } = require("../services/notificationService");

const assertIsDirectReport = async (req, targetEmployeeId) => {
  const requesterEmployee = await getRequesterEmployee(req);

  const target = await db.Employee.findByPk(targetEmployeeId);
  if (!target) {
    throw new AppError("Employee not found", 404, "EMPLOYEE_NOT_FOUND");
  }

  if (target.managerId !== requesterEmployee.id) {
    throw new AppError("This employee is not your direct report", 403, "NOT_YOUR_DIRECT_REPORT");
  }

  return { requesterEmployee, target };
};

// Create, edit and record actual: anyone who can see every goal (HR/Admin) may act on any
// employee except themselves — their own goals belong to their manager. Everyone else
// (managers) only on their current direct reports, which already excludes themselves.
const assertCanManageGoalFor = async (req, targetEmployeeId) => {
  const canManageAny = await hasPermission(req.user.roleId, "goals", "view_all");
  if (!canManageAny) {
    return assertIsDirectReport(req, targetEmployeeId);
  }

  const target = await db.Employee.findByPk(targetEmployeeId);
  if (!target) {
    throw new AppError("Employee not found", 404, "EMPLOYEE_NOT_FOUND");
  }

  const requesterEmployee = await getRequesterEmployee(req, { required: false });
  if (requesterEmployee && requesterEmployee.id === target.id) {
    throw new AppError("You cannot manage your own goals", 403, "CANNOT_MANAGE_OWN_GOAL");
  }

  return { requesterEmployee, target };
};

const createGoal = catchAsync(async (req, res) => {
  const { employeeId, title, description, numericTarget, targetDate } = req.body;

  await assertCanManageGoalFor(req, employeeId);

  const goal = await db.Goal.create({
    employeeId,
    managerId: req.user.id,
    title,
    description,
    numericTarget,
    targetDate,
  });

  afterResponse(res, () => notifyGoalChange(goal.id, "created", req.user.id));
  return sendSuccess(res, 201, goal);
});

const getMyGoals = catchAsync(async (req, res) => {
  const requester = await getRequesterEmployee(req);

  const { page, limit, offset } = parsePagination(req.query);

  const { rows, count } = await db.Goal.findAndCountAll({
    where: { employeeId: requester.id },
    order: [["targetDate", "DESC"]],
    limit,
    offset,
  });

  return sendSuccess(res, 200, rows, buildPaginationMeta(page, limit, count));
});

const getTeamGoals = catchAsync(async (req, res) => {
  const requester = await getRequesterEmployee(req);

  const reports = await db.Employee.findAll({
    where: { managerId: requester.id },
    attributes: ["id"],
  });
  const reportIds = reports.map((r) => r.id);

  const { page, limit, offset } = parsePagination(req.query);

  const { rows, count } = await db.Goal.findAndCountAll({
    where: { employeeId: { [Op.in]: reportIds } },
    include: "employee",
    order: [["targetDate", "DESC"]],
    limit,
    offset,
    distinct: true,
  });

  return sendSuccess(res, 200, rows, buildPaginationMeta(page, limit, count));
});

const listAllGoals = catchAsync(async (req, res) => {
  const { page, limit, offset } = parsePagination(req.query);

  const where = {};
  if (req.query.employeeId !== undefined) {
    where.employeeId = req.query.employeeId;
  }

  const { month, year } = req.query;
  if (month && year) {
    const start = dayjs(`${year}-${String(month).padStart(2, "0")}-01`);
    where.targetDate = {
      [Op.between]: [start.format("YYYY-MM-DD"), start.endOf("month").format("YYYY-MM-DD")],
    };
  } else if (year) {
    where.targetDate = { [Op.between]: [`${year}-01-01`, `${year}-12-31`] };
  }

  const { rows, count } = await db.Goal.findAndCountAll({
    where,
    include: "employee",
    order: [["targetDate", "DESC"]],
    limit,
    offset,
    distinct: true,
  });

  return sendSuccess(res, 200, rows, buildPaginationMeta(page, limit, count));
});

const getGoalById = catchAsync(async (req, res) => {
  const goal = await db.Goal.findByPk(req.params.id, { include: "employee" });
  if (!goal) {
    throw new AppError("Goal not found", 404, "NOT_FOUND");
  }

  const canViewAll = await hasPermission(req.user.roleId, "goals", "view_all");
  if (canViewAll) {
    return sendSuccess(res, 200, goal);
  }

  const requester = await getRequesterEmployee(req, { required: false });

  const canViewTeam = await hasPermission(req.user.roleId, "goals", "view_team");
  if (canViewTeam && requester && goal.employee && goal.employee.managerId === requester.id) {
    return sendSuccess(res, 200, goal);
  }

  const canViewOwn = await hasPermission(req.user.roleId, "goals", "view_own");
  if (canViewOwn && requester && goal.employee && goal.employee.id === requester.id) {
    return sendSuccess(res, 200, goal);
  }

  throw new AppError("You do not have permission to view this goal", 403, "FORBIDDEN");
});

const updateGoal = catchAsync(async (req, res) => {
  const goal = await db.Goal.findByPk(req.params.id, { include: "employee" });
  if (!goal) {
    throw new AppError("Goal not found", 404, "NOT_FOUND");
  }

  await assertCanManageGoalFor(req, goal.employeeId);

  await goal.update(req.body);

  afterResponse(res, () => notifyGoalChange(goal.id, "updated", req.user.id));
  return sendSuccess(res, 200, goal);
});

const recordActual = catchAsync(async (req, res) => {
  const goal = await db.Goal.findByPk(req.params.id, { include: "employee" });
  if (!goal) {
    throw new AppError("Goal not found", 404, "NOT_FOUND");
  }

  await assertCanManageGoalFor(req, goal.employeeId);

  const { actualValue } = req.body;
  const percentComplete = Math.round((actualValue / goal.numericTarget) * 10000) / 100;

  await goal.update({ actualValue, percentComplete });

  afterResponse(res, () => notifyGoalChange(goal.id, "actual", req.user.id));
  return sendSuccess(res, 200, goal);
});

// Goals are hard-deleted; nothing references them (the actual lives on the row).
const deleteGoal = catchAsync(async (req, res) => {
  const goal = await db.Goal.findByPk(req.params.id);
  if (!goal) {
    throw new AppError("Goal not found", 404, "NOT_FOUND");
  }

  // Like view and edit, deleting follows the employee's *current* manager, not the
  // manager who set the goal; anyone who can see every goal (HR/Admin) can delete any.
  const canDeleteAny = await hasPermission(req.user.roleId, "goals", "view_all");
  if (!canDeleteAny) {
    await assertIsDirectReport(req, goal.employeeId);
  }

  await goal.destroy();
  return sendDeleted(res, goal.id, "Goal deleted");
});

module.exports = {
  createGoal,
  getMyGoals,
  getTeamGoals,
  listAllGoals,
  getGoalById,
  updateGoal,
  recordActual,
  deleteGoal,
};
