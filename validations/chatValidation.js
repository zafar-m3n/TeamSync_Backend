const { z } = require("zod");
const { MAX_BODY_LENGTH } = require("../services/chatService");

const id = z.coerce.number().int().positive();

const contactsSchema = z.object({
  query: z.object({ search: z.string().max(100).optional() }),
});

const startConversationSchema = z.object({
  body: z.object({ userId: z.number().int().positive() }),
});

const conversationIdSchema = z.object({ params: z.object({ id }) });

const listMessagesSchema = z.object({
  params: z.object({ id }),
  query: z.object({
    before: id.optional(),
    limit: z.coerce.number().int().min(1).max(100).default(30),
  }),
});

const sendMessageSchema = z.object({
  params: z.object({ id }),
  body: z.object({
    body: z
      .string()
      .trim()
      .min(1, "Message cannot be empty")
      .max(MAX_BODY_LENGTH, `Message cannot be longer than ${MAX_BODY_LENGTH} characters`),
  }),
});

const markReadSchema = z.object({
  params: z.object({ id }),
  body: z.object({ messageId: z.number().int().positive() }),
});

const messageIdSchema = z.object({ params: z.object({ id }) });

module.exports = {
  contactsSchema,
  startConversationSchema,
  conversationIdSchema,
  listMessagesSchema,
  sendMessageSchema,
  markReadSchema,
  messageIdSchema,
};
