"use strict";

// In-app notifications. `unread_group_key` holds group_key only while the row is unread,
// so the unique key allows at most one unread row per user and group, even under
// concurrent inserts (NULLs never collide).
module.exports = {
  up: (queryInterface) =>
    queryInterface.sequelize.query(
      `CREATE TABLE notifications (
        id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        user_id INT UNSIGNED NOT NULL,
        type VARCHAR(50) NOT NULL,
        title VARCHAR(200) NOT NULL,
        body VARCHAR(500) NULL,
        link VARCHAR(255) NULL,
        entity_type VARCHAR(50) NULL,
        entity_id INT UNSIGNED NULL,
        group_key VARCHAR(100) NULL,
        count INT UNSIGNED NOT NULL DEFAULT 1,
        read_at DATETIME NULL,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        unread_group_key VARCHAR(100) AS (IF(read_at IS NULL, group_key, NULL)) STORED,
        KEY idx_notifications_user_read_created (user_id, read_at, created_at),
        UNIQUE KEY uq_notifications_user_unread_group (user_id, unread_group_key),
        CONSTRAINT fk_notifications_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci`,
    ),
  down: (queryInterface) => queryInterface.sequelize.query("DROP TABLE notifications"),
};
