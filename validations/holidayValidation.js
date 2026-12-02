const { z } = require("zod");
const { ymdSchema: ymd } = require("./dateValidation");

const idParams = z.object({ id: z.coerce.number().int().positive() });
const name = z.string().trim().min(1).max(100);

const listHolidaysSchema = z.object({
  query: z.object({
    year: z.coerce.number().int().min(2000).max(2100).optional(),
  }),
});

// Range rules (end ≥ start, length) need the stored dates on update, so the controller checks them.
const createHolidaySchema = z.object({
  body: z.object({ name, startDate: ymd, endDate: ymd.optional() }),
});

const updateHolidaySchema = z.object({
  params: idParams,
  body: z
    .object({ name: name.optional(), startDate: ymd.optional(), endDate: ymd.optional() })
    .refine((b) => Object.values(b).some((v) => v !== undefined), "Nothing to update"),
});

const deleteHolidaySchema = z.object({ params: idParams });

module.exports = { listHolidaysSchema, createHolidaySchema, updateHolidaySchema, deleteHolidaySchema };
