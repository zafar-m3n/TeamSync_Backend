const AppError = require("../utils/AppError");

const DEPARTMENT_HEAD_ROLES = ["HR", "Manager"];

// A department head must be an employee whose account role is HR or Manager.
const assertDepartmentHead = async (employeeId) => {
  const db = require("../models");
  const employee = await db.Employee.findByPk(employeeId, {
    include: [{ association: "user", attributes: ["id"], include: [{ association: "role", attributes: ["name"] }] }],
  });
  if (!employee) {
    throw new AppError("Employee not found", 404, "EMPLOYEE_NOT_FOUND");
  }
  if (!DEPARTMENT_HEAD_ROLES.includes(employee.user?.role?.name)) {
    throw new AppError("A department head must be an HR or Manager employee", 400, "INVALID_DEPARTMENT_HEAD");
  }
};

module.exports = { DEPARTMENT_HEAD_ROLES, assertDepartmentHead };
