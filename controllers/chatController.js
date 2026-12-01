const AppError = require("../utils/AppError");
const catchAsync = require("../utils/catchAsync");
const { sendSuccess, sendDeleted } = require("../utils/apiResponse");
const { emitToUsers } = require("../config/socket");
const { afterResponse } = require("../services/notificationService");
const chat = require("../services/chatService");
const chatNotifications = require("../services/chatNotificationService");

// Sockets only push: every write happens here, then members' rooms hear about it once the
// response has gone out (afterResponse: failures are logged, never returned).
const emitToMembers = async (conversationId, event, payload) =>
  emitToUsers(await chat.memberIds(conversationId), event, payload);

const requester = async (req) => {
  const user = await chat.loadChatUser(req.user.id);
  if (!user) throw new AppError("Account is inactive or no longer exists", 401, "ACCOUNT_INACTIVE");
  return user;
};

const listContacts = catchAsync(async (req, res) => {
  const contacts = await chat.listContacts(await requester(req), req.validatedQuery.search);
  return sendSuccess(res, 200, contacts);
});

const listConversations = catchAsync(async (req, res) => {
  return sendSuccess(res, 200, await chat.listConversations(await requester(req)));
});

const startConversation = catchAsync(async (req, res) => {
  const sender = await requester(req);
  const recipient = await chat.loadChatUser(req.body.userId);
  const { conversation, created } = await chat.findOrCreateDirect(sender, recipient);
  const [view] = await chat.listConversations(sender, { conversationIds: [conversation.id] });
  return sendSuccess(res, created ? 201 : 200, view);
});

const listMessages = catchAsync(async (req, res) => {
  const { messages, hasMore, nextBefore } = await chat.listMessages(req.params.id, req.user.id, req.validatedQuery);
  return sendSuccess(res, 200, messages, { hasMore, nextBefore });
});

const sendMessage = catchAsync(async (req, res) => {
  const sender = await requester(req);
  const message = chat.messageView(await chat.sendMessage(req.params.id, sender, req.body.body));
  // The message goes out first, then bell items (or an instant read for anyone viewing it).
  afterResponse(res, async () => {
    await emitToMembers(message.conversationId, "chat:message", {
      conversationId: message.conversationId,
      message,
      senderName: chat.chatName(sender),
    });
    await chatNotifications.notifyChatMessage(message, sender);
  });
  return sendSuccess(res, 201, message);
});

const deleteMessage = catchAsync(async (req, res) => {
  const message = await chat.deleteMessage(req.params.id, req.user.id);
  afterResponse(res, async () => {
    await emitToMembers(message.conversationId, "chat:message_deleted", {
      conversationId: message.conversationId,
      messageId: message.id,
    });
    await chatNotifications.syncAfterDelete(message);
  });
  return sendDeleted(res, message.id, "Message deleted");
});

const markRead = catchAsync(async (req, res) => {
  const conversationId = req.params.id;
  const lastReadMessageId = await chat.markRead(conversationId, req.user.id, req.body.messageId);
  afterResponse(res, async () => {
    await emitToMembers(conversationId, "chat:read", { conversationId, userId: req.user.id, lastReadMessageId });
    await chatNotifications.syncAfterRead(conversationId, req.user.id);
  });
  return sendSuccess(res, 200, { conversationId, lastReadMessageId });
});

module.exports = {
  listContacts,
  listConversations,
  startConversation,
  listMessages,
  sendMessage,
  deleteMessage,
  markRead,
};
