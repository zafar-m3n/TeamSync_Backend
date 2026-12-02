const db = require("../models");
const { dayjs, todayTz } = require("../utils/time");
const { holidayDateSet, countWorkingDays, workingDaysOf } = require("./workingDayService");
const { lockBalance } = require("./leaveBalanceService");
const { lockEmployee, legacyDeduction } = require("./leaveRequestService");

const { Op } = db.Sequelize;

const daysOf = (range) => {
  const days = [];
  if (!range) {
    return days;
  }
  for (let d = dayjs(range.startDate); !d.isAfter(dayjs(range.endDate), "day"); d = d.add(1, "day")) {
    days.push(d.format("YYYY-MM-DD"));
  }
  return days;
};

const touching = ({ startDate, endDate }) => ({
  startDate: { [Op.lte]: endDate },
  endDate: { [Op.gte]: startDate },
});

// Per-year difference between two { year: days } maps; zero years left out.
const diffByYear = (from, to) => {
  const diff = {};
  for (const year of new Set([...Object.keys(from), ...Object.keys(to)])) {
    const d = (to[year] || 0) - (from[year] || 0);
    if (d) {
      diff[year] = d;
    }
  }
  return diff;
};

// Approved requests touching the old or new dates are recounted against the holiday
// calendar before and after the change; each year's used_days moves by the difference.
// Locks follow approval's order: request, employee, then balances by ascending year.
const adjustApprovedLeave = async ({ before, after }, holidaysAfter, transaction) => {
  const ranges = [before, after].filter(Boolean);
  const holidaysBefore = new Set(holidaysAfter);
  daysOf(after).forEach((d) => holidaysBefore.delete(d));
  daysOf(before).forEach((d) => holidaysBefore.add(d));

  const requests = await db.LeaveRequest.findAll({
    where: { status: "Approved", [Op.or]: ranges.map(touching) },
    order: [
      ["employeeId", "ASC"],
      ["id", "ASC"],
    ],
    transaction,
    lock: transaction.LOCK.UPDATE,
  });

  let adjusted = 0;
  for (const request of requests) {
    await lockEmployee(request.employeeId, transaction);
    const employee = await db.Employee.findByPk(request.employeeId, {
      attributes: ["id"],
      include: { association: "shift", attributes: ["workingDays"] },
      paranoid: false,
      transaction,
    });
    const workingDays = workingDaysOf(employee?.shift);
    const delta = diffByYear(
      countWorkingDays(request, workingDays, holidaysBefore).byYear,
      countWorkingDays(request, workingDays, holidaysAfter).byYear,
    );
    const years = Object.keys(delta).map(Number).sort((a, b) => a - b);
    if (!years.length) {
      continue;
    }

    const stored = request.daysByYear ?? legacyDeduction(request);
    const daysByYear = { ...stored };
    for (const year of years) {
      const balance = await lockBalance(
        { employeeId: request.employeeId, leaveTypeId: request.leaveTypeId, year },
        transaction,
        { create: true },
      );
      await balance.increment("usedDays", { by: delta[year], transaction });
      const days = (daysByYear[year] || 0) + delta[year];
      if (days) {
        daysByYear[year] = days;
      } else {
        delete daysByYear[year];
      }
    }
    await request.update({ daysByYear }, { transaction });
    adjusted += 1;
  }
  return adjusted;
};

// Auto-absences the nightly job wrote on past days that are now holidays. Records
// with a clock-in, a clock-out or a manual override are never touched.
const clearAutoAbsences = async ({ before, after }, transaction) => {
  const today = todayTz();
  const old = new Set(daysOf(before));
  const newDays = daysOf(after).filter((d) => !old.has(d) && d < today);
  if (!newDays.length) {
    return 0;
  }
  return db.AttendanceRecord.destroy({
    where: {
      date: { [Op.in]: newDays },
      status: "Absent",
      clockIn: null,
      clockOut: null,
      isManualOverride: false,
    },
    transaction,
  });
};

// Call after the holiday write, inside the same transaction. `before`/`after` are the
// holiday's { startDate, endDate } (null when created / deleted).
const applyHolidayChange = async ({ before, after }, transaction) => {
  const ranges = [before, after].filter(Boolean);
  const from = ranges.reduce((min, r) => (r.startDate < min ? r.startDate : min), ranges[0].startDate);
  const to = ranges.reduce((max, r) => (r.endDate > max ? r.endDate : max), ranges[0].endDate);
  const holidaysAfter = await holidayDateSet(from, to, { transaction });

  const leaveRequestsAdjusted = await adjustApprovedLeave({ before, after }, holidaysAfter, transaction);
  const absencesCleared = await clearAutoAbsences({ before, after }, transaction);
  return { leaveRequestsAdjusted, absencesCleared };
};

module.exports = { applyHolidayChange };
