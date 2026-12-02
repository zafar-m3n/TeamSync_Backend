const fs = require("fs");
const { hashPassword } = require("../utils/password");
const db = require("../models");
const { Op } = db.Sequelize;
const AppError = require("../utils/AppError");
const catchAsync = require("../utils/catchAsync");
const { sendSuccess, sendDeleted } = require("../utils/apiResponse");
const { parsePagination, buildPaginationMeta } = require("../utils/pagination");
const hasPermission = require("../utils/hasPermission");
const isValueTaken = require("../utils/isValueTaken");
const { sendUpload } = require("../utils/uploads");
const { getRequesterEmployee } = require("../services/requesterService");
const { assertCanAssignRole, assertOutranks } = require("../services/roleRankService");
const { setEmployeeShift } = require("../services/shiftAssignmentService");
const { afterResponse, notifyShiftChanged } = require("../services/notificationService");
const {
  blocksAccess,
  resolveStatusFields,
  syncUserAccess,
  statusFilter,
} = require("../services/employmentStatusService");

const NEW_EMPLOYEE_STATUS = { employmentStatus: "Active", terminationDate: null, dateOfJoining: null };

const DETAIL_INCLUDES = [
  "department",
  "shift",
  "manager",
  "contact",
  "banking",
  "documents",
  { association: "user", attributes: { exclude: db.User.SECRET_ATTRIBUTES }, include: ["role"] },
];

const limitedShape = (employee) => ({
  id: employee.id,
  fullName: employee.fullName,
  department: employee.department,
  designation: employee.designation,
});

// email and role live on the linked User, not on Employee — flatten them onto the
// employee object so the response matches the shape the frontend expects.
const fullShape = (employee) => {
  const plain = employee.get({ plain: true });
  plain.email = plain.user ? plain.user.email : null;
  plain.role = plain.user ? plain.user.role : null;
  return plain;
};

const assertReferencesExist = async ({ departmentId, shiftId, managerId }) => {
  if (departmentId != null) {
    const department = await db.Department.findByPk(departmentId);
    if (!department) {
      throw new AppError("Department not found", 404, "DEPARTMENT_NOT_FOUND");
    }
  }
  if (shiftId != null) {
    const shift = await db.Shift.findByPk(shiftId);
    if (!shift) {
      throw new AppError("Shift not found", 404, "SHIFT_NOT_FOUND");
    }
  }
  if (managerId != null) {
    const manager = await db.Employee.findByPk(managerId);
    if (!manager) {
      throw new AppError("Manager not found", 404, "MANAGER_NOT_FOUND");
    }
  }
};

const assertCanSetShift = async (req, fields) => {
  if (fields.shiftId !== undefined && !(await hasPermission(req.user.roleId, "shifts", "assign"))) {
    throw new AppError("You do not have permission to assign shifts", 403, "FORBIDDEN");
  }
};

// Walks up from the proposed manager; reaching the employee means the change would form a loop.
const assertValidManager = async (employeeId, managerId) => {
  if (managerId == null) {
    return;
  }
  if (managerId === employeeId) {
    throw new AppError("An employee cannot be their own manager", 400, "INVALID_MANAGER");
  }

  const visited = new Set();
  let currentId = managerId;
  while (currentId != null && !visited.has(currentId)) {
    if (currentId === employeeId) {
      throw new AppError("This manager change would create a reporting loop", 400, "MANAGER_LOOP");
    }
    visited.add(currentId);
    const current = await db.Employee.findByPk(currentId, { attributes: ["id", "managerId"] });
    currentId = current ? current.managerId : null;
  }
};

const createEmployee = catchAsync(async (req, res) => {
  const {
    email,
    initialPassword,
    roleId,
    employeeCode,
    contact,
    banking,
    ...basicAndEmployment
  } = req.body;

  await assertCanSetShift(req, basicAndEmployment);
  await assertCanAssignRole(req, roleId);

  if (await isValueTaken(db.User, "email", email)) {
    throw new AppError(
      "Email belongs to an existing or deleted account",
      409,
      "EMAIL_TAKEN",
    );
  }

  if (await isValueTaken(db.Employee, "employeeCode", employeeCode)) {
    throw new AppError(
      "Employee code belongs to an existing or deleted employee",
      409,
      "EMPLOYEE_CODE_TAKEN",
    );
  }

  await assertReferencesExist(basicAndEmployment);

  const status = resolveStatusFields(NEW_EMPLOYEE_STATUS, basicAndEmployment);

  const passwordHash = await hashPassword(initialPassword);

  const { employee, user } = await db.sequelize.transaction(async (t) => {
    const createdUser = await db.User.create(
      { email, passwordHash, roleId, isActive: !blocksAccess(status) },
      { transaction: t },
    );

    const createdEmployee = await db.Employee.create(
      { ...basicAndEmployment, ...status, employeeCode, userId: createdUser.id },
      { transaction: t },
    );

    if (contact) {
      await db.EmployeeContact.create({ ...contact, employeeId: createdEmployee.id }, { transaction: t });
    }
    if (banking) {
      await db.EmployeeBanking.create({ ...banking, employeeId: createdEmployee.id }, { transaction: t });
    }

    return { employee: createdEmployee, user: createdUser };
  });

  if (employee.shiftId != null) {
    afterResponse(res, () =>
      notifyShiftChanged({ employeeIds: [employee.id], shiftId: employee.shiftId, actorId: req.user.id }),
    );
  }

  return sendSuccess(res, 201, {
    employee,
    user: { id: user.id, email: user.email, roleId: user.roleId },
  });
});

const listEmployees = catchAsync(async (req, res) => {
  const { page, limit, offset } = parsePagination(req.query);

  const where = statusFilter(req.query.employmentStatus, Op);
  if (req.query.departmentId !== undefined) {
    where.departmentId = req.query.departmentId;
  }
  if (req.query.search) {
    where[Op.or] = [
      { fullName: { [Op.like]: `%${req.query.search}%` } },
      { employeeCode: { [Op.like]: `%${req.query.search}%` } },
    ];
  }

  const roles = req.validatedQuery?.role;
  const { rows, count } = await db.Employee.findAndCountAll({
    where,
    limit,
    offset,
    order: [["fullName", "ASC"]],
    distinct: true,
    include: [
      "department",
      "shift",
      {
        association: "user",
        attributes: ["id"],
        required: Boolean(roles),
        include: [
          {
            association: "role",
            attributes: ["id", "name", "isCustom", "rank"],
            ...(roles && { where: { name: roles }, required: true }),
          },
        ],
      },
    ],
  });

  return sendSuccess(res, 200, rows, buildPaginationMeta(page, limit, count));
});

const getMyProfile = catchAsync(async (req, res) => {
  const employee = await db.Employee.findOne({
    where: { userId: req.user.id },
    include: DETAIL_INCLUDES,
  });

  if (!employee) {
    throw new AppError("No employee profile linked to this account", 404, "NO_EMPLOYEE_PROFILE");
  }

  return sendSuccess(res, 200, fullShape(employee));
});

const getTeam = catchAsync(async (req, res) => {
  const requester = await getRequesterEmployee(req);

  const reports = await db.Employee.findAll({
    where: { managerId: requester.id, ...statusFilter(undefined, Op) },
    include: ["department"],
  });

  return sendSuccess(res, 200, reports.map(limitedShape));
});

const getEmployeeById = catchAsync(async (req, res) => {
  const target = await db.Employee.findByPk(req.params.id, { include: DETAIL_INCLUDES });

  if (!target) {
    throw new AppError("Employee not found", 404, "NOT_FOUND");
  }

  const canViewAll = await hasPermission(req.user.roleId, "employees", "view_all");
  if (canViewAll) {
    return sendSuccess(res, 200, fullShape(target));
  }

  const requester = await getRequesterEmployee(req, { required: false });

  const canViewTeam = await hasPermission(req.user.roleId, "employees", "view_team");
  if (canViewTeam && requester && target.managerId === requester.id) {
    return sendSuccess(res, 200, limitedShape(target));
  }

  const canViewOwn = await hasPermission(req.user.roleId, "employees", "view_own");
  if (canViewOwn && requester && target.id === requester.id) {
    return sendSuccess(res, 200, fullShape(target));
  }

  throw new AppError("You do not have permission to view this employee", 403, "FORBIDDEN");
});

const updateEmployee = catchAsync(async (req, res) => {
  const { email, roleId, contact, banking, ...employeeFields } = req.body;
  await assertCanSetShift(req, employeeFields);

  const employee = await db.Employee.findByPk(req.params.id, { include: ["user"] });

  if (!employee) {
    throw new AppError("Employee not found", 404, "NOT_FOUND");
  }

  const roleChanged = roleId !== undefined && roleId !== employee.user.roleId;
  if (roleChanged) {
    await assertOutranks(req, employee.user.roleId);
    await assertCanAssignRole(req, roleId);
  }

  if (email && email !== employee.user.email) {
    if (await isValueTaken(db.User, "email", email, { excludeId: employee.userId })) {
      throw new AppError(
        "Email belongs to an existing or deleted account",
        409,
        "EMAIL_TAKEN",
      );
    }
  }

  if (employeeFields.employeeCode && employeeFields.employeeCode !== employee.employeeCode) {
    if (
      await isValueTaken(db.Employee, "employeeCode", employeeFields.employeeCode, {
        excludeId: employee.id,
      })
    ) {
      throw new AppError(
        "Employee code belongs to an existing or deleted employee",
        409,
        "EMPLOYEE_CODE_TAKEN",
      );
    }
  }

  await assertReferencesExist(employeeFields);
  await assertValidManager(employee.id, employeeFields.managerId);

  const shiftChanged = employeeFields.shiftId !== undefined && employeeFields.shiftId !== employee.shiftId;
  const status = resolveStatusFields(employee, employeeFields);
  const statusChanged =
    status.employmentStatus !== employee.employmentStatus ||
    status.terminationDate !== employee.terminationDate;
  const wasBlocked = blocksAccess(employee);
  if (statusChanged) {
    if (req.user.id === employee.userId) {
      if (blocksAccess(status)) {
        throw new AppError("You cannot end your own access by changing your status", 400, "CANNOT_CHANGE_OWN_STATUS");
      }
    } else if (!roleChanged) {
      await assertOutranks(req, employee.user.roleId);
    }
  }

  await db.sequelize.transaction(async (t) => {
    if (email) {
      await employee.user.update({ email }, { transaction: t });
    }

    if (roleChanged) {
      await employee.user.update({ roleId }, { transaction: t });
    }

    await employee.update({ ...employeeFields, ...status }, { transaction: t });

    if (statusChanged) {
      await syncUserAccess(employee, employee.user, { wasBlocked }, t);
    }

    if (contact) {
      const [row, created] = await db.EmployeeContact.findOrCreate({
        where: { employeeId: employee.id },
        defaults: { ...contact, employeeId: employee.id },
        transaction: t,
      });
      if (!created) {
        await row.update(contact, { transaction: t });
      }
    }

    if (banking) {
      const [row, created] = await db.EmployeeBanking.findOrCreate({
        where: { employeeId: employee.id },
        defaults: { ...banking, employeeId: employee.id },
        transaction: t,
      });
      if (!created) {
        await row.update(banking, { transaction: t });
      }
    }
  });

  const updated = await db.Employee.findByPk(employee.id, { include: DETAIL_INCLUDES });

  if (shiftChanged) {
    afterResponse(res, () =>
      notifyShiftChanged({ employeeIds: [employee.id], shiftId: updated.shiftId, actorId: req.user.id }),
    );
  }
  return sendSuccess(res, 200, fullShape(updated));
});

// Soft delete (Employee and User are both paranoid). The employee and their login
// account are archived and hidden from every read; all history — attendance, leave,
// goals, training, banking — keeps its foreign keys and stays intact. Not reversible
// from the API. Blocked while the employee still anchors other live records.
const deleteEmployee = catchAsync(async (req, res) => {
  const employee = await db.Employee.findByPk(req.params.id, { include: ["user"] });

  if (!employee) {
    throw new AppError("Employee not found", 404, "NOT_FOUND");
  }

  if (req.user.id === employee.userId) {
    throw new AppError("You cannot delete your own account", 400, "CANNOT_DELETE_SELF");
  }

  if (employee.user) {
    await assertOutranks(req, employee.user.roleId);
  }

  const reportCount = await db.Employee.count({ where: { managerId: employee.id } });
  if (reportCount > 0) {
    throw new AppError(
      "Cannot delete an employee who still manages direct reports. Reassign them first.",
      409,
      "EMPLOYEE_HAS_REPORTS",
    );
  }

  const headedCount = await db.Department.count({ where: { departmentHeadId: employee.id } });
  if (headedCount > 0) {
    throw new AppError(
      "Cannot delete an employee who still heads a department. Reassign the department head first.",
      409,
      "EMPLOYEE_IS_DEPARTMENT_HEAD",
    );
  }

  const pendingLeaveCount = await db.LeaveRequest.count({
    where: { employeeId: employee.id, status: "Pending" },
  });
  if (pendingLeaveCount > 0) {
    throw new AppError(
      "Cannot delete an employee with pending leave requests. Resolve them first.",
      409,
      "EMPLOYEE_HAS_PENDING_LEAVE",
    );
  }

  await db.sequelize.transaction(async (t) => {
    if (employee.user) {
      await employee.user.update({ isActive: false }, { transaction: t });
      await employee.user.destroy({ transaction: t });
    }
    await employee.destroy({ transaction: t });
  });

  return sendDeleted(res, employee.id, "Employee deleted");
});

const uploadDocument = catchAsync(async (req, res) => {
  const employee = await db.Employee.findByPk(req.params.id);

  if (!employee) {
    throw new AppError("Employee not found", 404, "NOT_FOUND");
  }

  if (!req.file) {
    throw new AppError("A file is required", 400, "FILE_REQUIRED");
  }

  const document = await db.EmployeeDocument.create({
    employeeId: employee.id,
    docName: req.body.docName,
    filePath: req.file.path,
    originalName: req.file.originalname,
    mimeType: req.file.mimetype,
    uploadDate: new Date(),
  });

  return sendSuccess(res, 201, document);
});

// Documents follow the full-profile rules: view_all, or view_own for yourself.
// Team managers only get the limited shape, which has no documents.
const assertCanViewDocuments = async (req, target) => {
  if (await hasPermission(req.user.roleId, "employees", "view_all")) {
    return;
  }
  if (await hasPermission(req.user.roleId, "employees", "view_own")) {
    const requester = await getRequesterEmployee(req, { required: false });
    if (requester && requester.id === target.id) {
      return;
    }
  }
  throw new AppError("You do not have permission to view this employee's documents", 403, "FORBIDDEN");
};

const downloadDocument = catchAsync(async (req, res) => {
  const target = await db.Employee.findByPk(req.params.id);
  if (!target) {
    throw new AppError("Employee not found", 404, "NOT_FOUND");
  }

  await assertCanViewDocuments(req, target);

  const document = await db.EmployeeDocument.scope("withFilePath").findOne({
    where: { id: req.params.documentId, employeeId: target.id },
  });
  if (!document) {
    throw new AppError("Document not found", 404, "NOT_FOUND");
  }

  await sendUpload(res, document);
});

const deleteDocument = catchAsync(async (req, res) => {
  const document = await db.EmployeeDocument.scope("withFilePath").findByPk(req.params.documentId);

  if (!document || String(document.employeeId) !== String(req.params.id)) {
    throw new AppError("Document not found", 404, "NOT_FOUND");
  }

  const { filePath } = document;
  await document.destroy();

  fs.unlink(filePath, () => {
    // Best-effort cleanup — a missing file must not fail the request.
  });

  return sendDeleted(res, document.id, "Document deleted");
});

const assignShift = catchAsync(async (req, res) => {
  const { employee, changed } = await setEmployeeShift(req.params.id, req.body.shiftId);
  if (changed) {
    afterResponse(res, () =>
      notifyShiftChanged({ employeeIds: [employee.id], shiftId: employee.shiftId, actorId: req.user.id }),
    );
  }
  return sendSuccess(res, 200, employee);
});

module.exports = {
  createEmployee,
  listEmployees,
  getMyProfile,
  getTeam,
  getEmployeeById,
  updateEmployee,
  deleteEmployee,
  uploadDocument,
  downloadDocument,
  deleteDocument,
  assignShift,
};
