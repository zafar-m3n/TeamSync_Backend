const express = require("express");
const router = express.Router();

const chatController = require("../controllers/chatController");
const { verifyToken } = require("../middleware/auth");
const validate = require("../middleware/validate");
const {
  contactsSchema,
  startConversationSchema,
  listMessagesSchema,
  sendMessageSchema,
  markReadSchema,
  messageIdSchema,
} = require("../validations/chatValidation");

// Every signed-in user can chat; who may message whom is decided in chatService.
router.use(verifyToken);

router.get("/contacts", validate(contactsSchema), chatController.listContacts);
router.get("/conversations", chatController.listConversations);
router.post("/conversations", validate(startConversationSchema), chatController.startConversation);
router.get("/conversations/:id/messages", validate(listMessagesSchema), chatController.listMessages);
router.post("/conversations/:id/messages", validate(sendMessageSchema), chatController.sendMessage);
router.post("/conversations/:id/read", validate(markReadSchema), chatController.markRead);
router.delete("/messages/:id", validate(messageIdSchema), chatController.deleteMessage);

module.exports = router;
