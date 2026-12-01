const { z } = require("zod");
const { ASSIGN_MODES } = require("../services/shiftAssignmentService");

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const TIME_REGEX = /^([01]\d|2[0-3]):([0-5]\d)(:[0-5]\d)?$/;

const createShiftSchema = z.object({
  body: z.object({
    name: z.string().min(1).max(100),
    startTime: z.string().regex(TIME_REGEX, "Expected HH:MM or HH:MM:SS"),
    endTime: z.string().regex(TIME_REGEX, "Expected HH:MM or HH:MM:SS"),
    gracePeriodMinutes: z.number().int().min(0).default(0),
    workingDays: z.array(z.enum(WEEKDAYS)).min(1),
  }),
});

const shiftIdParams = z.object({ id: z.coerce.number().int().positive() });

const shiftIdSchema = z.object({ params: shiftIdParams });

const updateShiftSchema = z.object({
  params: shiftIdParams,
  body: z.object({
    name: z.string().min(1).max(100).optional(),
    startTime: z.string().regex(TIME_REGEX).optional(),
    endTime: z.string().regex(TIME_REGEX).optional(),
    gracePeriodMinutes: z.number().int().min(0).optional(),
    workingDays: z.array(z.enum(WEEKDAYS)).min(1).optional(),
  }),
});

const TARGET_KEYS = ["employeeIds", "departmentId", "managerId"];

const targetFields = {
  employeeIds: z.array(z.number().int().positive()).min(1).max(500).optional(),
  departmentId: z.number().int().positive().optional(),
  managerId: z.number().int().positive().optional(),
};

const assignmentSchema = (extraFields = {}) =>
  z.object({
    params: shiftIdParams,
    body: z
      .strictObject({ ...targetFields, ...extraFields })
      .refine((b) => TARGET_KEYS.filter((k) => b[k] !== undefined).length === 1, {
        message: "Provide exactly one of employeeIds, departmentId or managerId",
      }),
  });

const previewAssignmentSchema = assignmentSchema();
const createAssignmentSchema = assignmentSchema({ mode: z.enum(ASSIGN_MODES) });

module.exports = {
  createShiftSchema,
  updateShiftSchema,
  shiftIdSchema,
  previewAssignmentSchema,
  createAssignmentSchema,
};
