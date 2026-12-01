const AppError = require("../utils/AppError");
const { rankOf } = require("../utils/roleRank");
const { blocksAccess } = require("./employmentStatusService");

const MAX_BODY_LENGTH = 4000;

const ADMIN = rankOf({ name: "Admin" });
const HR = rankOf({ name: "HR" });
const MANAGER = rankOf({ name: "Manager" });

const notFound = () => new AppError("Conversation not found", 404, "NOT_FOUND");

// ---- People ----

// What chat needs to know about a user: role, name and whether they can still take part.
// Soft-deleted users and employees are kept so old conversations still show a name.
const chatUserInclude = [
  { association: "role", attributes: ["id", "name", "isCustom"] },
  {
    association: "employee",
    attributes: ["id", "fullName", "employmentStatus", "terminationDate", "deletedAt"],
    paranoid: false,
  },
];

const loadChatUsers = (userIds) => {
  const db = require("../models");
  return db.User.findAll({
    where: { id: userIds },
    attributes: ["id", "email", "roleId", "isActive", "deletedAt"],
    include: chatUserInclude,
    paranoid: false,
  });
};

const loadChatUser = async (userId) => (await loadChatUsers([userId]))[0] ?? null;

const chatName = (user) => user?.employee?.fullName ?? user?.email ?? null;

// Active account, not deleted, and (if they have an employee record) not blocked by their
// employment status. Anyone else's conversations are read-only.
const isChatActive = (user) =>
  Boolean(
    user &&
      !user.deletedAt &&
      user.isActive &&
      (!user.employee || (!user.employee.deletedAt && !blocksAccess(user.employee))),
  );

// ---- Rules ----

// May `from` start a conversation with `to`, by role alone? Custom roles rank as Employee.
// Admin starts only with HR and Managers; nobody else starts with Admin.
const roleAllowsStart = (fromRole, toRole) => {
  const from = rankOf(fromRole);
  const to = rankOf(toRole);
  if (from === ADMIN) return to === HR || to === MANAGER;
  return to !== ADMIN;
};

// The single "who can message whom" rule, used by contacts search, starting and sending.
// `existing`: replying in a conversation that already exists, which is allowed when the pair
// is allowed in either direction (so HR and Managers can answer Admin). Expects users from
// loadChatUsers.
const chatAccess = (sender, recipient, { existing = false } = {}) => {
  if (!sender || !recipient || sender.id === recipient.id) return false;
  if (!isChatActive(sender) || !isChatActive(recipient)) return false;
  return (
    roleAllowsStart(sender.role, recipient.role) ||
    (existing && roleAllowsStart(recipient.role, sender.role))
  );
};

const canStart = (sender, recipient) => chatAccess(sender, recipient);

// ---- Conversations ----

const directKeyFor = (a, b) => `${Math.min(a, b)}:${Math.max(a, b)}`;

// The caller's membership in a conversation, or a 404 whether the conversation is missing
// or simply not theirs, so its existence is never revealed.
const getMembership = async (conversationId, userId, { transaction } = {}) => {
  const db = require("../models");
  const member = await db.ConversationMember.findOne({
    where: { conversationId, userId, leftAt: null },
    include: { association: "conversation" },
    transaction,
  });
  if (!member) throw notFound();
  return member;
};

// The other current members of a conversation, as chat users.
const otherMembers = async (conversationId, userId, { transaction } = {}) => {
  const db = require("../models");
  const { Op } = db.Sequelize;
  const rows = await db.ConversationMember.findAll({
    where: { conversationId, leftAt: null, userId: { [Op.ne]: userId } },
    attributes: ["userId"],
    transaction,
  });
  return rows.length ? loadChatUsers(rows.map((r) => r.userId)) : [];
};

// Sending is allowed while the rule still holds for every other member.
const canSend = async (conversation, sender) => {
  const others = await otherMembers(conversation.id, sender.id);
  return others.length > 0 && others.every((other) => chatAccess(sender, other, { existing: true }));
};

const findDirect = async (key, userId) => {
  const db = require("../models");
  return db.Conversation.findOne({
    where: { directKey: key },
    include: { association: "members", where: { userId, leftAt: null }, attributes: [] },
  });
};

// The direct conversation between `sender` and `recipient` (chat users). An existing one is
// returned as is, so HR can open the thread Admin started; a new one needs canStart.
// The unique direct_key settles a race: the loser re-reads the winner's row.
const findOrCreateDirect = async (sender, recipient) => {
  const db = require("../models");
  if (!recipient || sender.id === recipient.id) {
    throw new AppError("User not found", 404, "NOT_FOUND");
  }
  const key = directKeyFor(sender.id, recipient.id);
  const existing = await findDirect(key, sender.id);
  if (existing) return { conversation: existing, created: false };

  if (!canStart(sender, recipient)) {
    throw new AppError("You can't start a conversation with this person", 403, "CHAT_NOT_ALLOWED");
  }
  try {
    const conversation = await db.sequelize.transaction(async (transaction) => {
      const row = await db.Conversation.create(
        { type: "direct", directKey: key, createdBy: sender.id },
        { transaction },
      );
      await db.ConversationMember.bulkCreate(
        [sender.id, recipient.id].map((userId) => ({ conversationId: row.id, userId })),
        { transaction },
      );
      return row;
    });
    return { conversation, created: true };
  } catch (err) {
    if (err instanceof db.Sequelize.UniqueConstraintError) {
      const winner = await findDirect(key, sender.id);
      if (winner) return { conversation: winner, created: false };
    }
    throw err;
  }
};

// ---- Messages ----

const cleanBody = (body) => {
  const text = typeof body === "string" ? body.trim() : "";
  if (!text) throw new AppError("Message cannot be empty", 400, "VALIDATION_ERROR");
  if (text.length > MAX_BODY_LENGTH) {
    throw new AppError(`Message cannot be longer than ${MAX_BODY_LENGTH} characters`, 400, "VALIDATION_ERROR");
  }
  return text;
};

// The only write path for messages. Your own message counts as read by you.
const sendMessage = async (conversationId, sender, body) => {
  const db = require("../models");
  const text = cleanBody(body);
  const { conversation } = await getMembership(conversationId, sender.id);
  if (!(await canSend(conversation, sender))) {
    throw new AppError("This conversation is read-only", 403, "CHAT_READ_ONLY");
  }
  return db.sequelize.transaction(async (transaction) => {
    const message = await db.Message.create(
      { conversationId: conversation.id, senderId: sender.id, body: text },
      { transaction },
    );
    await conversation.update({ lastMessageAt: message.createdAt }, { transaction });
    await db.ConversationMember.update(
      { lastReadMessageId: message.id },
      { where: { conversationId: conversation.id, userId: sender.id }, transaction },
    );
    return message;
  });
};

// Sender only. A message outside the caller's conversations is a 404, like the conversation.
const deleteMessage = async (messageId, userId) => {
  const db = require("../models");
  const message = await db.Message.findByPk(messageId);
  if (!message) throw new AppError("Message not found", 404, "NOT_FOUND");
  try {
    await getMembership(message.conversationId, userId);
  } catch {
    throw new AppError("Message not found", 404, "NOT_FOUND");
  }
  if (message.senderId !== userId) {
    throw new AppError("You can only delete your own messages", 403, "NOT_OWN_MESSAGE");
  }
  await message.destroy();
  return message;
};

// Moves the caller's read marker forward to `messageId` (never back). The id must belong to
// the conversation; a since-deleted message still works as a marker.
const markRead = async (conversationId, userId, messageId) => {
  const db = require("../models");
  const { Op } = db.Sequelize;
  await getMembership(conversationId, userId);
  const message = await db.Message.findOne({
    where: { id: messageId, conversationId },
    attributes: ["id"],
    paranoid: false,
  });
  if (!message) throw new AppError("Message not found", 404, "NOT_FOUND");
  await db.ConversationMember.update(
    { lastReadMessageId: message.id },
    {
      where: {
        conversationId,
        userId,
        [Op.or]: [{ lastReadMessageId: null }, { lastReadMessageId: { [Op.lt]: message.id } }],
      },
    },
  );
  const member = await getMembership(conversationId, userId);
  return member.lastReadMessageId;
};

// { [conversationId]: n } of other people's undeleted messages after the user's read marker.
const unreadCounts = async (userId, { conversationIds } = {}) => {
  const db = require("../models");
  const rows = await db.sequelize.query(
    `SELECT m.conversation_id AS conversationId, COUNT(*) AS n
     FROM conversation_members cm
     JOIN messages m ON m.conversation_id = cm.conversation_id
     WHERE cm.user_id = :userId AND cm.left_at IS NULL
       AND m.sender_id <> :userId AND m.deleted_at IS NULL
       AND (cm.last_read_message_id IS NULL OR m.id > cm.last_read_message_id)
       ${conversationIds ? "AND cm.conversation_id IN (:conversationIds)" : ""}
     GROUP BY m.conversation_id`,
    {
      replacements: { userId, conversationIds: conversationIds?.length ? conversationIds : [0] },
      type: db.Sequelize.QueryTypes.SELECT,
    },
  );
  return Object.fromEntries(rows.map((r) => [r.conversationId, Number(r.n)]));
};

// ---- Reads ----

const MAX_CONTACTS = 50;

const personView = (user) => ({
  id: user.id,
  name: chatName(user),
  email: user.email,
  role: user.role?.name ?? null,
});

const messageView = (message) => ({
  id: message.id,
  conversationId: message.conversationId,
  senderId: message.senderId,
  body: message.body,
  createdAt: message.createdAt,
});

// Active people the user may start a conversation with, matched on name or email.
const listContacts = async (sender, search = "") => {
  const db = require("../models");
  const { Op } = db.Sequelize;
  const users = await db.User.findAll({
    where: { id: { [Op.ne]: sender.id }, isActive: true },
    attributes: ["id", "email", "roleId", "isActive", "deletedAt"],
    include: chatUserInclude,
  });
  const term = search.trim().toLowerCase();
  return users
    .filter((user) => canStart(sender, user))
    .map(personView)
    .filter((p) => !term || p.name.toLowerCase().includes(term) || p.email.toLowerCase().includes(term))
    .sort((a, b) => a.name.localeCompare(b.name))
    .slice(0, MAX_CONTACTS);
};

// The latest undeleted message of each conversation.
const lastMessages = async (conversationIds) => {
  const db = require("../models");
  const { Op } = db.Sequelize;
  if (!conversationIds.length) return {};
  const latest = await db.Message.findAll({
    where: { conversationId: conversationIds },
    attributes: ["conversationId", [db.sequelize.fn("MAX", db.sequelize.col("id")), "id"]],
    group: ["conversationId"],
    raw: true,
  });
  const rows = latest.length ? await db.Message.findAll({ where: { id: { [Op.in]: latest.map((r) => r.id) } } }) : [];
  return Object.fromEntries(rows.map((m) => [m.conversationId, messageView(m)]));
};

// The user's conversations, newest activity first: the other person, last message, unread
// count, read-only flag and the other person's read marker (for "Seen"). An empty
// conversation shows only to the person who opened it, unless asked for by id
// (`conversationIds` narrows the list to those).
const listConversations = async (viewer, { conversationIds } = {}) => {
  const db = require("../models");
  const mine = await db.ConversationMember.findAll({
    where: { userId: viewer.id, leftAt: null, ...(conversationIds ? { conversationId: conversationIds } : {}) },
    include: { association: "conversation" },
  });
  if (!mine.length) return [];
  const ids = mine.map((m) => m.conversationId);

  const [members, latest, unread] = await Promise.all([
    db.ConversationMember.findAll({ where: { conversationId: ids, leftAt: null } }),
    lastMessages(ids),
    unreadCounts(viewer.id, { conversationIds: ids }),
  ]);
  const others = members.filter((m) => m.userId !== viewer.id);
  const users = new Map((await loadChatUsers([...new Set(others.map((m) => m.userId))])).map((u) => [u.id, u]));

  return mine
    .filter((m) => conversationIds || latest[m.conversationId] || m.conversation.createdBy === viewer.id)
    .map(({ conversation }) => {
      const otherMembers = others.filter((m) => m.conversationId === conversation.id);
      const other = otherMembers[0];
      const otherUser = other && users.get(other.userId);
      const lastMessage = latest[conversation.id] ?? null;
      return {
        id: conversation.id,
        type: conversation.type,
        otherUser: otherUser ? { ...personView(otherUser), active: isChatActive(otherUser) } : null,
        otherLastReadMessageId: other?.lastReadMessageId ?? null,
        lastMessage,
        lastActivityAt: lastMessage?.createdAt ?? conversation.createdAt,
        unreadCount: unread[conversation.id] ?? 0,
        readOnly:
          !otherMembers.length ||
          !otherMembers.every((m) => chatAccess(viewer, users.get(m.userId), { existing: true })),
      };
    })
    .sort((a, b) => new Date(b.lastActivityAt) - new Date(a.lastActivityAt) || b.id - a.id);
};

// A page of undeleted messages, oldest first, before the `before` id (newest page if absent).
const listMessages = async (conversationId, userId, { before, limit }) => {
  const db = require("../models");
  const { Op } = db.Sequelize;
  await getMembership(conversationId, userId);
  const rows = await db.Message.findAll({
    where: { conversationId, ...(before ? { id: { [Op.lt]: before } } : {}) },
    order: [["id", "DESC"]],
    limit: limit + 1,
  });
  const hasMore = rows.length > limit;
  const page = rows.slice(0, limit).reverse().map(messageView);
  return { messages: page, hasMore, nextBefore: hasMore ? page[0].id : null };
};

// Current member ids, used to address socket events.
const memberIds = async (conversationId) => {
  const db = require("../models");
  const rows = await db.ConversationMember.findAll({
    where: { conversationId, leftAt: null },
    attributes: ["userId"],
  });
  return rows.map((r) => r.userId);
};

module.exports = {
  MAX_BODY_LENGTH,
  messageView,
  listContacts,
  listConversations,
  listMessages,
  memberIds,
  loadChatUser,
  loadChatUsers,
  chatName,
  isChatActive,
  chatAccess,
  canStart,
  canSend,
  getMembership,
  otherMembers,
  findOrCreateDirect,
  sendMessage,
  deleteMessage,
  markRead,
  unreadCounts,
};
