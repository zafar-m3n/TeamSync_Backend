const { z } = require("zod");

const defaultDays = z
  .number()
  .min(0)
  .max(365)
  .refine((n) => Number.isInteger(n * 2), "Must be a multiple of 0.5");

const createLeaveTypeSchema = z.object({
  body: z.object({
    name: z.string().min(1).max(100),
    description: z.string().max(255).optional(),
    defaultDays: defaultDays.optional(),
  }),
});

const updateLeaveTypeSchema = z.object({
  params: z.object({ id: z.coerce.number().int().positive() }),
  body: z.object({
    name: z.string().min(1).max(100).optional(),
    description: z.string().max(255).optional(),
    defaultDays: defaultDays.optional(),
  }),
});

module.exports = { createLeaveTypeSchema, updateLeaveTypeSchema };
