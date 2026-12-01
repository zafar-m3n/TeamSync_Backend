const db = require("../models");
const { proratedDefault } = require("../utils/leaveAllowance");
const { leaveDaysForMany } = require("./workingDayService");

const { Op } = db.Sequelize;

const isOverride = (balance) => Boolean(balance) && balance.totalDays !== null;

// The single source of a balance's total: HR's override when set, otherwise the
// type's default pro-rated by the employee's join date.
const effectiveTotal = (balance, leaveType, employee, year) =>
  isOverride(balance)
    ? parseFloat(balance.totalDays)
    : proratedDefault(leaveType.defaultDays, employee.dateOfJoining, year);

const usedDays = (balance) => (balance ? parseFloat(balance.usedDays) : 0);

const remainingDays = (balance, leaveType, employee, year) =>
  effectiveTotal(balance, leaveType, employee, year) - usedDays(balance);

// What the totals depend on; soft-deleted employees still have balances.
const loadAllowanceContext = async (employeeId, leaveTypeId, transaction) => {
  const [employee, leaveType] = await Promise.all([
    db.Employee.findByPk(employeeId, { attributes: ["id", "dateOfJoining"], paranoid: false, transaction }),
    db.LeaveType.findByPk(leaveTypeId, { transaction }),
  ]);
  return { employee, leaveType };
};

// Working days of the employee's pending requests, as { [leaveTypeId]: { [year]: days } }.
const pendingDaysByTypeAndYear = async ({ employeeId, leaveTypeId, years }, transaction) => {
  const where = {
    employeeId,
    status: "Pending",
    startDate: { [Op.lte]: `${Math.max(...years)}-12-31` },
    endDate: { [Op.gte]: `${Math.min(...years)}-01-01` },
  };
  if (leaveTypeId) {
    where.leaveTypeId = leaveTypeId;
  }
  const pending = await db.LeaveRequest.findAll({
    where,
    attributes: ["id", "employeeId", "leaveTypeId", "startDate", "endDate", "isHalfDay"],
    transaction,
  });
  const days = await leaveDaysForMany(pending, { transaction });
  const totals = {};
  for (const request of pending) {
    const perYear = (totals[request.leaveTypeId] ??= {});
    for (const [year, d] of Object.entries(days.get(request.id).byYear)) {
      perYear[year] = (perYear[year] || 0) + d;
    }
  }
  return totals;
};

const toEntry = ({ employee, year, leaveType, balance, pendingDays }) => {
  const totalDays = effectiveTotal(balance, leaveType, employee, year);
  return {
    employeeId: employee.id,
    year,
    leaveTypeId: leaveType.id,
    leaveTypeName: leaveType.name,
    totalDays,
    usedDays: usedDays(balance),
    pendingDays,
    remaining: totalDays - usedDays(balance),
    isOverride: isOverride(balance),
    defaultDays: proratedDefault(leaveType.defaultDays, employee.dateOfJoining, year),
  };
};

// One entry per leave type (or just `leaveTypeId`) for the employee and year.
const listBalances = async (employeeId, year, { leaveTypeId } = {}) => {
  const typeWhere = leaveTypeId ? { id: leaveTypeId } : {};
  const [employee, types, balances, pending] = await Promise.all([
    db.Employee.findByPk(employeeId, { attributes: ["id", "dateOfJoining"], paranoid: false }),
    db.LeaveType.findAll({ where: typeWhere, attributes: ["id", "name", "defaultDays"], order: [["name", "ASC"]] }),
    db.LeaveBalance.findAll({ where: { employeeId, year, ...(leaveTypeId && { leaveTypeId }) } }),
    pendingDaysByTypeAndYear({ employeeId, leaveTypeId, years: [year] }),
  ]);
  return types.map((leaveType) =>
    toEntry({
      employee,
      year,
      leaveType,
      balance: balances.find((b) => b.leaveTypeId === leaveType.id),
      pendingDays: pending[leaveType.id]?.[year] || 0,
    }),
  );
};

// Row-locks (SELECT … FOR UPDATE) the balance for one employee, type and year.
// Created rows have no override, so they follow the type's default.
const lockBalance = async ({ employeeId, leaveTypeId, year }, transaction, { create = false } = {}) => {
  const where = { employeeId, leaveTypeId, year };
  if (create) {
    await db.LeaveBalance.findOrCreate({
      where,
      defaults: { totalDays: null, usedDays: 0 },
      transaction,
    });
  }
  return db.LeaveBalance.findOne({ where, transaction, lock: transaction.LOCK.UPDATE });
};

module.exports = {
  effectiveTotal,
  remainingDays,
  loadAllowanceContext,
  pendingDaysByTypeAndYear,
  listBalances,
  lockBalance,
};
