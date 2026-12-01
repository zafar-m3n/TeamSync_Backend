const { z } = require("zod");

const createAssignmentSchema = z.object({
  body: z
    .object({
      documentId: z.number().int().positive(),
      employeeId: z.number().int().positive().optional(),
      departmentId: z.number().int().positive().optional(),
    })
    .refine((data) => data.employeeId != null || data.departmentId != null, {
      message: "An assignment must target an employee, a department, or both",
      path: ["employeeId"],
    }),
});

const idList = z.array(z.number().int().positive()).max(500).default([]);

const bulkAssignmentSchema = z.object({
  body: z
    .object({
      documentId: z.number().int().positive(),
      employeeIds: idList,
      departmentIds: idList,
    })
    .refine((data) => data.employeeIds.length + data.departmentIds.length > 0, {
      message: "Choose at least one employee or department",
      path: ["employeeIds"],
    }),
});

module.exports = { createAssignmentSchema, bulkAssignmentSchema };
