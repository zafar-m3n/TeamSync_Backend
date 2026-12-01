const db = require("../models");
const { Op } = db.Sequelize;
const AppError = require("../utils/AppError");
const catchAsync = require("../utils/catchAsync");
const { withEmployeeName } = require("../utils/userInclude");
const { sendSuccess, sendDeleted } = require("../utils/apiResponse");
const { parsePagination, buildPaginationMeta } = require("../utils/pagination");
const hasPermission = require("../utils/hasPermission");
const { assertCanAssignTo, listAssignTargets } = require("../services/trainingAssignScope");

// Mirrors the unique indexes on (document_id, employee_id) and (document_id, department_id).
const assertNotAssigned = async ({ documentId, employeeId, departmentId }) => {
  const targets = [];
  if (employeeId != null) targets.push({ employeeId });
  if (departmentId != null) targets.push({ departmentId });

  const existing = await db.TrainingAssignment.findOne({ where: { documentId, [Op.or]: targets } });
  if (existing) {
    const target = employeeId != null && existing.employeeId === employeeId ? "employee" : "department";
    throw new AppError(`This document is already assigned to that ${target}`, 409, "ASSIGNMENT_EXISTS");
  }
};

const findDocumentOr404 = async (documentId, transaction) => {
  const document = await db.TrainingDocument.findByPk(documentId, { transaction });
  if (!document) {
    throw new AppError("Training document not found", 404, "DOCUMENT_NOT_FOUND");
  }
  return document;
};

const createAssignment = catchAsync(async (req, res) => {
  const { documentId, employeeId, departmentId } = req.body;

  await findDocumentOr404(documentId);
  await assertCanAssignTo(req, {
    employeeIds: employeeId != null ? [employeeId] : [],
    departmentIds: departmentId != null ? [departmentId] : [],
  });

  await assertNotAssigned({ documentId, employeeId, departmentId });

  let assignment;
  try {
    assignment = await db.TrainingAssignment.create({
      documentId,
      employeeId,
      departmentId,
      assignedBy: req.user.id,
    });
  } catch (error) {
    // A concurrent request won the race to the unique index.
    if (error.name === "SequelizeUniqueConstraintError") {
      throw new AppError("This document is already assigned to that target", 409, "ASSIGNMENT_EXISTS");
    }
    throw error;
  }

  return sendSuccess(res, 201, assignment);
});

const bulkCreateAssignments = catchAsync(async (req, res) => {
  const { documentId } = req.body;
  const employeeIds = [...new Set(req.body.employeeIds)];
  const departmentIds = [...new Set(req.body.departmentIds)];

  const result = await db.sequelize.transaction(async (transaction) => {
    await findDocumentOr404(documentId, transaction);
    const { employees, departments } = await assertCanAssignTo(req, { employeeIds, departmentIds }, { transaction });

    const targets = [];
    if (employeeIds.length) targets.push({ employeeId: { [Op.in]: employeeIds } });
    if (departmentIds.length) targets.push({ departmentId: { [Op.in]: departmentIds } });
    const existing = await db.TrainingAssignment.findAll({
      where: { documentId, [Op.or]: targets },
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    const assignedEmployees = new Set(existing.map((a) => a.employeeId));
    const assignedDepartments = new Set(existing.map((a) => a.departmentId));

    const rows = [];
    const skipped = [];
    for (const e of employees) {
      if (assignedEmployees.has(e.id)) skipped.push({ type: "employee", id: e.id, name: e.fullName });
      else rows.push({ documentId, employeeId: e.id, assignedBy: req.user.id });
    }
    for (const d of departments) {
      if (assignedDepartments.has(d.id)) skipped.push({ type: "department", id: d.id, name: d.name });
      else rows.push({ documentId, departmentId: d.id, assignedBy: req.user.id });
    }

    await db.TrainingAssignment.bulkCreate(rows, { transaction });
    return { created: rows.length, skipped };
  }).catch((error) => {
    // A concurrent request won the race to the unique index.
    if (error.name === "SequelizeUniqueConstraintError") {
      throw new AppError("Some of these assignments were just created, try again", 409, "ASSIGNMENT_EXISTS");
    }
    throw error;
  });

  return sendSuccess(res, result.created ? 201 : 200, result);
});

const listTargets = catchAsync(async (req, res) => sendSuccess(res, 200, await listAssignTargets(req)));

const getMyAssignments = catchAsync(async (req, res) => {
  const { page, limit, offset } = parsePagination(req.query);

  const { rows, count } = await db.TrainingAssignment.findAndCountAll({
    where: { assignedBy: req.user.id },
    include: ["document", "employee", "department"],
    order: [["createdAt", "DESC"]],
    limit,
    offset,
    distinct: true,
  });

  return sendSuccess(res, 200, rows, buildPaginationMeta(page, limit, count));
});

const listAllAssignments = catchAsync(async (req, res) => {
  const { page, limit, offset } = parsePagination(req.query);

  const where = {};
  if (req.query.documentId !== undefined) {
    where.documentId = req.query.documentId;
  }
  if (req.query.employeeId !== undefined) {
    where.employeeId = req.query.employeeId;
  }
  if (req.query.departmentId !== undefined) {
    where.departmentId = req.query.departmentId;
  }

  const { rows, count } = await db.TrainingAssignment.findAndCountAll({
    where,
    include: ["document", "employee", "department", withEmployeeName("assignedByUser")],
    order: [["createdAt", "DESC"]],
    limit,
    offset,
    distinct: true,
  });

  return sendSuccess(res, 200, rows, buildPaginationMeta(page, limit, count));
});

const removeAssignment = catchAsync(async (req, res) => {
  const assignment = await db.TrainingAssignment.findByPk(req.params.id);
  if (!assignment) {
    throw new AppError("Assignment not found", 404, "NOT_FOUND");
  }

  const canViewAll = await hasPermission(req.user.roleId, "training", "view_all");

  if (!canViewAll) {
    const canRemove = await hasPermission(req.user.roleId, "training", "remove_assignment");
    if (!(canRemove && assignment.assignedBy === req.user.id)) {
      throw new AppError("You do not have permission to remove this assignment", 403, "FORBIDDEN");
    }
  }

  await assignment.destroy();
  return sendDeleted(res, assignment.id, "Assignment removed");
});

module.exports = {
  createAssignment,
  bulkCreateAssignments,
  listTargets,
  getMyAssignments,
  listAllAssignments,
  removeAssignment,
};
