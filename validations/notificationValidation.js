const { z } = require("zod");
const { pageFields } = require("./queryValidation");

const MAX_BULK_IDS = 100;

const id = z.coerce.number().int().positive();

const listNotificationsSchema = z.object({
  query: z.object({
    status: z.enum(["unread", "read"]).optional(),
    ...pageFields,
  }),
});

const notificationIdSchema = z.object({ params: z.object({ id }) });

const bulkDeleteSchema = z.object({
  body: z.object({
    ids: z.array(z.number().int().positive()).min(1).max(MAX_BULK_IDS),
  }),
});

module.exports = { listNotificationsSchema, notificationIdSchema, bulkDeleteSchema };
