const db = require("../models");
const AppError = require("../utils/AppError");
const { statusFilter } = require("./employmentStatusService");

const { Op } = db.Sequelize;

const ASSIGN_MODES = ["replace", "unassigned_only"];

const assertShiftExists = async (shiftId, transaction) => {
  if (shiftId == null) {
    return;
  }
  if (!(await db.Shift.findByPk(shiftId, { transaction }))) {
    throw new AppError("Shift not found", 404, "SHIFT_NOT_FOUND");
  }
};

const targetWhere = async ({ employeeIds, departmentId, managerId }, transaction) => {
  if (employeeIds) {
    return { id: { [Op.in]: employeeIds } };
  }
  if (departmentId != null) {
    if (!(await db.Department.findByPk(departmentId, { transaction }))) {
      throw new AppError("Department not found", 404, "DEPARTMENT_NOT_FOUND");
    }
    return { departmentId };
  }
  if (!(await db.Employee.findByPk(managerId, { transaction }))) {
    throw new AppError("Manager not found", 404, "MANAGER_NOT_FOUND");
  }
  return { managerId };
};

// The single source of who a target covers: archived employees are excluded by the
// paranoid model, and leavers past their termination date by the "current" filter.
const resolveTargets = async (target, { transaction, lock } = {}) =>
  db.Employee.findAll({
    where: { ...(await targetWhere(target, transaction)), ...statusFilter("current", Op) },
    attributes: ["id", "shiftId"],
    transaction,
    lock,
  });

const summarize = (employees, shiftId) => {
  const alreadyOnShift = employees.filter((e) => e.shiftId === shiftId).length;
  const withoutShift = employees.filter((e) => e.shiftId == null && shiftId != null).length;
  return {
    total: employees.length,
    alreadyOnShift,
    onOtherShift: employees.length - alreadyOnShift - withoutShift,
    withoutShift,
  };
};

const excludedCount = (target, employees) =>
  target.employeeIds ? new Set(target.employeeIds).size - employees.length : 0;

const previewAssignment = async (shiftId, target) => {
  await assertShiftExists(shiftId);
  const employees = await resolveTargets(target);
  return { ...summarize(employees, shiftId), excluded: excludedCount(target, employees) };
};

const shouldChange = (employee, shiftId, mode) =>
  employee.shiftId !== shiftId && (mode === "replace" || employee.shiftId == null);

const applyAssignment = (shiftId, target, mode) =>
  db.sequelize.transaction(async (transaction) => {
    await assertShiftExists(shiftId, transaction);
    const employees = await resolveTargets(target, { transaction, lock: transaction.LOCK.UPDATE });
    const ids = employees.filter((e) => shouldChange(e, shiftId, mode)).map((e) => e.id);
    if (ids.length > 0) {
      await db.Employee.update({ shiftId }, { where: { id: { [Op.in]: ids } }, transaction });
    }
    return {
      changedEmployeeIds: ids,
      updated: ids.length,
      skipped: employees.length - ids.length,
      excluded: excludedCount(target, employees),
    };
  });

// Single-employee change (shiftId may be null to clear it), through the same resolver.
// Resolves to { employee, changed }.
const setEmployeeShift = async (employeeId, shiftId) => {
  const result = await applyAssignment(shiftId, { employeeIds: [employeeId] }, "replace");
  if (result.excluded > 0) {
    if (!(await db.Employee.findByPk(employeeId))) {
      throw new AppError("Employee not found", 404, "NOT_FOUND");
    }
    throw new AppError("This employee has left and cannot be given a shift", 400, "EMPLOYEE_NOT_ELIGIBLE");
  }
  return { employee: await db.Employee.findByPk(employeeId), changed: result.updated > 0 };
};

module.exports = { ASSIGN_MODES, resolveTargets, previewAssignment, applyAssignment, setEmployeeShift };
