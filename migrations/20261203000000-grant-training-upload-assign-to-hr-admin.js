"use strict";

// training.upload / assign: now also allowed for the built-in HR and Admin roles. Rows that
// are already allowed are left alone; missing rows are added. Custom roles are untouched.
const ROLES = "r.is_custom = 0 AND r.name IN ('HR', 'Admin')";
const ACTIONS = ["upload", "assign"];

module.exports = {
  up: async (queryInterface) => {
    for (const action of ACTIONS) {
      await queryInterface.sequelize.query(
        `UPDATE permissions p
         JOIN roles r ON r.id = p.role_id
         SET p.allowed = 1
         WHERE p.module = 'training' AND p.action = :action AND p.allowed = 0 AND ${ROLES}`,
        { replacements: { action } },
      );
      await queryInterface.sequelize.query(
        `INSERT IGNORE INTO permissions (role_id, module, action, allowed)
         SELECT r.id, 'training', :action, 1 FROM roles r WHERE ${ROLES}`,
        { replacements: { action } },
      );
    }
  },
  down: (queryInterface) =>
    queryInterface.sequelize.query(
      `UPDATE permissions p
       JOIN roles r ON r.id = p.role_id
       SET p.allowed = 0
       WHERE p.module = 'training' AND p.action IN (:actions) AND ${ROLES}`,
      { replacements: { actions: ACTIONS } },
    ),
};
