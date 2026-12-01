const { emitToUsers, isViewing } = require("../config/socket");
const notifications = require("./notificationService");
const chat = require("./chatService");

const PREVIEW_LENGTH = 100;

const groupKey = (conversationId) => `chat:${conversationId}`;

const preview = (body) => (body.length > PREVIEW_LENGTH ? `${body.slice(0, PREVIEW_LENGTH - 1)}…` : body);

const titleFor = (name, count) => (count > 1 ? `New messages from ${name} (${count})` : `New message from ${name}`);

const chatEmployeeName = { association: "employee", attributes: ["fullName"], paranoid: false };

// The newest unread, undeleted message the user has in this conversation.
const latestUnread = async (conversationId, userId) => {
  const db = require("../models");
  const { Op } = db.Sequelize;
  const member = await db.ConversationMember.findOne({ where: { conversationId, userId } });
  if (!member) return null;
  return db.Message.findOne({
    where: {
      conversationId,
      senderId: { [Op.ne]: userId },
      ...(member.lastReadMessageId ? { id: { [Op.gt]: member.lastReadMessageId } } : {}),
    },
    order: [["id", "DESC"]],
    include: { association: "sender", attributes: ["id", "email"], paranoid: false, include: chatEmployeeName },
  });
};

// After a message is sent: recipients with the conversation open in a visible tab have it
// marked read on the spot; everyone else gets (or has updated) one bell item for the
// conversation, counting only unread, undeleted messages. Sending also reads the
// conversation for the sender, so their own bell item for it is brought up to date.
const notifyChatMessage = async (message, sender) => {
  await syncAfterRead(message.conversationId, sender.id);
  const recipients = (await chat.memberIds(message.conversationId)).filter((id) => id !== sender.id);
  const name = chat.chatName(sender);
  for (const userId of recipients) {
    if (await isViewing(userId, message.conversationId)) {
      const lastReadMessageId = await chat.markRead(message.conversationId, userId, message.id);
      emitToUsers(await chat.memberIds(message.conversationId), "chat:read", {
        conversationId: message.conversationId,
        userId,
        lastReadMessageId,
      });
      await notifications.markGroupRead(userId, groupKey(message.conversationId));
      continue;
    }
    const count = (await chat.unreadCounts(userId, { conversationIds: [message.conversationId] }))[message.conversationId] ?? 0;
    if (!count) continue;
    await notifications.notify([userId], {
      type: "chat_message",
      title: titleFor(name, count),
      body: preview(message.body),
      link: `/messages?c=${message.conversationId}`,
      entity: { type: "conversation", id: message.conversationId },
      groupKey: groupKey(message.conversationId),
      count,
      actorId: sender.id,
    });
  }
};

// Brings a user's bell item for the conversation in line with what is still unread. After a
// read it is marked read once nothing is left; after a delete it is removed instead (what it
// counted is gone). Otherwise its count, title and preview are rewritten.
const syncChatNotification = async (conversationId, userId, { emptied }) => {
  const key = groupKey(conversationId);
  const count = (await chat.unreadCounts(userId, { conversationIds: [conversationId] }))[conversationId] ?? 0;
  if (!count) {
    await (emptied === "remove" ? notifications.removeUnreadGroup(userId, key) : notifications.markGroupRead(userId, key));
    return;
  }
  const latest = await latestUnread(conversationId, userId);
  if (!latest) return;
  await notifications.updateUnreadGroup(userId, key, {
    title: titleFor(chat.chatName(latest.sender), count),
    body: preview(latest.body),
    count,
  });
};

const syncAfterRead = (conversationId, userId) => syncChatNotification(conversationId, userId, { emptied: "read" });

const syncAfterDelete = async (message) => {
  const recipients = (await chat.memberIds(message.conversationId)).filter((id) => id !== message.senderId);
  for (const userId of recipients) {
    await syncChatNotification(message.conversationId, userId, { emptied: "remove" });
  }
};

module.exports = { notifyChatMessage, syncAfterRead, syncAfterDelete };
