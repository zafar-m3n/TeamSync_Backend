const db = require("../models");
const { Op } = db.Sequelize;
const AppError = require("../utils/AppError");
const catchAsync = require("../utils/catchAsync");
const { sendSuccess, sendDeleted } = require("../utils/apiResponse");
const { dayjs, nowTz } = require("../utils/time");
const { applyHolidayChange } = require("../services/holidayImpactService");

const MAX_HOLIDAY_DAYS = 31;

const calendarDays = (startDate, endDate) => dayjs(endDate).diff(dayjs(startDate), "day") + 1;

const describe = (h) => (h.startDate === h.endDate ? h.startDate : `${h.startDate} to ${h.endDate}`);

const rangeOf = (h) => ({ startDate: h.startDate, endDate: h.endDate });

const toResponse = (holiday, impact) => {
  const plain = holiday.get({ plain: true });
  return { ...plain, days: calendarDays(plain.startDate, plain.endDate), ...(impact && { impact }) };
};

const NO_IMPACT = { leaveRequestsAdjusted: 0, absencesCleared: 0 };

const invalidRange = (message) =>
  new AppError("Validation failed", 400, "VALIDATION_ERROR", [{ field: "endDate", message }]);

const assertValidRange = ({ startDate, endDate }) => {
  if (endDate < startDate) {
    throw invalidRange("End date cannot be before the start date");
  }
  if (calendarDays(startDate, endDate) > MAX_HOLIDAY_DAYS) {
    throw invalidRange(`A holiday can be at most ${MAX_HOLIDAY_DAYS} days long`);
  }
};

// Locking read: concurrent saves wait here, so two overlapping holidays can't both pass.
const assertNoOverlap = async ({ startDate, endDate }, exceptId, transaction) => {
  const where = { startDate: { [Op.lte]: endDate }, endDate: { [Op.gte]: startDate } };
  if (exceptId) {
    where.id = { [Op.ne]: exceptId };
  }
  const clash = await db.Holiday.findOne({
    where,
    order: [["startDate", "ASC"]],
    transaction,
    lock: transaction.LOCK.UPDATE,
  });
  if (clash) {
    const range = describe(clash);
    throw new AppError(
      `These dates overlap the holiday "${clash.name}" (${range})`,
      409,
      "HOLIDAY_OVERLAP",
      [{ field: "startDate", message: `Overlaps ${clash.name} (${range})` }],
    );
  }
};

const findHoliday = async (id, transaction) => {
  const holiday = await db.Holiday.findByPk(id, {
    transaction,
    ...(transaction && { lock: transaction.LOCK.UPDATE }),
  });
  if (!holiday) {
    throw new AppError("Holiday not found", 404, "NOT_FOUND");
  }
  return holiday;
};

// Every holiday that touches the year, including ranges across New Year.
const listHolidays = catchAsync(async (req, res) => {
  const year = req.validatedQuery?.year ?? nowTz().year();
  const holidays = await db.Holiday.findAll({
    where: { startDate: { [Op.lte]: `${year}-12-31` }, endDate: { [Op.gte]: `${year}-01-01` } },
    order: [["startDate", "ASC"]],
  });
  return sendSuccess(res, 200, holidays.map(toResponse));
});

const createHoliday = catchAsync(async (req, res) => {
  const { name, startDate, endDate = startDate } = req.body;
  const range = { startDate, endDate };
  assertValidRange(range);
  const [holiday, impact] = await db.sequelize.transaction(async (t) => {
    await assertNoOverlap(range, null, t);
    const created = await db.Holiday.create({ name, ...range }, { transaction: t });
    return [created, await applyHolidayChange({ before: null, after: range }, t)];
  });
  return sendSuccess(res, 201, toResponse(holiday, impact));
});

const updateHoliday = catchAsync(async (req, res) => {
  const [holiday, impact] = await db.sequelize.transaction(async (t) => {
    const existing = await findHoliday(req.params.id, t);
    const before = rangeOf(existing);
    const { name, startDate, endDate } = req.body;
    // A new start without an end makes it a single day.
    const range = {
      startDate: startDate ?? existing.startDate,
      endDate: endDate ?? (startDate ?? existing.endDate),
    };
    assertValidRange(range);
    await assertNoOverlap(range, existing.id, t);
    await existing.update({ ...(name !== undefined && { name }), ...range }, { transaction: t });
    const moved = before.startDate !== range.startDate || before.endDate !== range.endDate;
    return [existing, moved ? await applyHolidayChange({ before, after: range }, t) : NO_IMPACT];
  });
  return sendSuccess(res, 200, toResponse(holiday, impact));
});

const deleteHoliday = catchAsync(async (req, res) => {
  const [holiday, impact] = await db.sequelize.transaction(async (t) => {
    const existing = await findHoliday(req.params.id, t);
    await existing.destroy({ transaction: t });
    return [existing, await applyHolidayChange({ before: rangeOf(existing), after: null }, t)];
  });
  return sendDeleted(res, holiday.id, "Holiday deleted", { impact });
});

module.exports = { listHolidays, createHoliday, updateHoliday, deleteHoliday };
