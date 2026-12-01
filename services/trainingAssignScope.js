const db = require("../models");
const AppError = require("../utils/AppError");
const hasPermission = require("../utils/hasPermission");
const { getRequesterEmployee } = require("./requesterService");
const { statusFilter } = require("./employmentStatusService");

const { Op } = db.Sequelize;

// Who the requester may assign training to. Requesters with training.view_all (HR, Admin)
// reach everyone and need no employee record; others reach their direct reports and the
// departments they head.
const getAssignScope = async (req) => {
  if (await hasPermission(req.user.roleId, "training", "view_all")) {
    return { all: true, employeeWhere: {}, departmentWhere: {} };
  }
  const requester = await getRequesterEmployee(req);
  return {
    all: false,
    employeeWhere: { managerId: requester.id },
    departmentWhere: { departmentHeadId: requester.id },
  };
};

const findByIds = (model, ids, transaction) =>
  ids.length ? model.findAll({ where: { id: { [Op.in]: ids } }, transaction }) : [];

// Checks every target before anything is written: unknown ids → 404, out of scope → 403.
const assertCanAssignTo = async (req, { employeeIds = [], departmentIds = [] }, { transaction } = {}) => {
  const [scope, employees, departments] = await Promise.all([
    getAssignScope(req),
    findByIds(db.Employee, employeeIds, transaction),
    findByIds(db.Department, departmentIds, transaction),
  ]);

  if (employees.length !== employeeIds.length) {
    throw new AppError("Employee not found", 404, "EMPLOYEE_NOT_FOUND");
  }
  if (departments.length !== departmentIds.length) {
    throw new AppError("Department not found", 404, "DEPARTMENT_NOT_FOUND");
  }

  if (!scope.all) {
    const { managerId } = scope.employeeWhere;
    if (employees.some((e) => e.managerId !== managerId)) {
      throw new AppError("This employee is not your direct report", 403, "NOT_YOUR_DIRECT_REPORT");
    }
    const { departmentHeadId } = scope.departmentWhere;
    if (departments.some((d) => d.departmentHeadId !== departmentHeadId)) {
      throw new AppError("You are not the head of this department", 403, "NOT_YOUR_DEPARTMENT");
    }
  }

  return { employees, departments };
};

// The option lists for the assign dialog: the same scope, current employees only.
const listAssignTargets = async (req) => {
  const scope = await getAssignScope(req);
  const [employees, departments] = await Promise.all([
    db.Employee.findAll({
      where: { ...scope.employeeWhere, ...statusFilter("current", Op) },
      attributes: ["id", "fullName", "employeeCode", "departmentId"],
      order: [["fullName", "ASC"]],
    }),
    db.Department.findAll({
      where: scope.departmentWhere,
      attributes: ["id", "name"],
      order: [["name", "ASC"]],
    }),
  ]);
  return { employees, departments };
};

module.exports = { getAssignScope, assertCanAssignTo, listAssignTargets };
