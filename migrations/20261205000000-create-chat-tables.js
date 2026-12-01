"use strict";

// Chat. Only `direct` conversations are used for now; `direct_key` ("<minUserId>:<maxUserId>")
// is unique so two people can only ever share one direct conversation, even under races.
// Membership lives in conversation_members so group conversations need no schema change.
const TABLE_OPTIONS = "ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci";

module.exports = {
  up: async (queryInterface) => {
    const q = (sql) => queryInterface.sequelize.query(sql);
    await q(
      `CREATE TABLE conversations (
        id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        type ENUM('direct','group','department') NOT NULL DEFAULT 'direct',
        name VARCHAR(100) NULL,
        department_id INT UNSIGNED NULL,
        direct_key VARCHAR(30) NULL,
        created_by INT UNSIGNED NULL,
        last_message_at DATETIME NULL,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        UNIQUE KEY uq_conversations_direct_key (direct_key),
        CONSTRAINT fk_conversations_department FOREIGN KEY (department_id) REFERENCES departments (id) ON DELETE SET NULL,
        CONSTRAINT fk_conversations_created_by FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL
      ) ${TABLE_OPTIONS}`,
    );
    await q(
      `CREATE TABLE messages (
        id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        conversation_id INT UNSIGNED NOT NULL,
        sender_id INT UNSIGNED NOT NULL,
        body TEXT NOT NULL,
        deleted_at DATETIME NULL,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        KEY idx_messages_conversation_id (conversation_id, id),
        CONSTRAINT fk_messages_conversation FOREIGN KEY (conversation_id) REFERENCES conversations (id) ON DELETE CASCADE,
        CONSTRAINT fk_messages_sender FOREIGN KEY (sender_id) REFERENCES users (id) ON DELETE CASCADE
      ) ${TABLE_OPTIONS}`,
    );
    await q(
      `CREATE TABLE conversation_members (
        id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        conversation_id INT UNSIGNED NOT NULL,
        user_id INT UNSIGNED NOT NULL,
        last_read_message_id INT UNSIGNED NULL,
        joined_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        left_at DATETIME NULL,
        UNIQUE KEY uq_conversation_members (conversation_id, user_id),
        KEY idx_conversation_members_user (user_id),
        CONSTRAINT fk_conversation_members_conversation FOREIGN KEY (conversation_id) REFERENCES conversations (id) ON DELETE CASCADE,
        CONSTRAINT fk_conversation_members_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
        CONSTRAINT fk_conversation_members_last_read FOREIGN KEY (last_read_message_id) REFERENCES messages (id) ON DELETE SET NULL
      ) ${TABLE_OPTIONS}`,
    );
  },
  down: async (queryInterface) => {
    const q = (sql) => queryInterface.sequelize.query(sql);
    await q("DROP TABLE conversation_members");
    await q("DROP TABLE messages");
    await q("DROP TABLE conversations");
  },
};
