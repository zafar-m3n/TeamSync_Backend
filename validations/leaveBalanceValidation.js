const { z } = require("zod");

const setLeaveBalanceSchema = z.object({
  params: z.object({
    employeeId: z.coerce.number().int().positive(),
    year: z.coerce.number().int().min(2000).max(2100),
    leaveTypeId: z.coerce.number().int().positive(),
  }),
  body: z.object({
    // null clears the override, so the type's pro-rated default applies again.
    totalDays: z.number().min(0).nullable(),
  }),
});

module.exports = { setLeaveBalanceSchema };
