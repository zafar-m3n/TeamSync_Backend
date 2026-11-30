"use strict";

// goals.create / edit / record_actual: now also allowed for the built-in HR and Admin roles
// (they act on any employee except themselves). The rows already exist with allowed = 0 and
// the seed only adds missing rows, so existing databases need this. Custom roles are untouched.
const ACTIONS = "('create', 'edit', 'record_actual')";

module.exports = {
  up: (queryInterface) =>
    queryInterface.sequelize.query(
      `UPDATE permissions p
       JOIN roles r ON r.id = p.role_id
       SET p.allowed = 1
       WHERE p.module = 'goals' AND p.action IN ${ACTIONS}
         AND r.is_custom = 0 AND r.name IN ('HR', 'Admin')`,
    ),
  down: (queryInterface) =>
    queryInterface.sequelize.query(
      `UPDATE permissions p
       JOIN roles r ON r.id = p.role_id
       SET p.allowed = 0
       WHERE p.module = 'goals' AND p.action IN ${ACTIONS}
         AND r.is_custom = 0 AND r.name IN ('HR', 'Admin')`,
    ),
};
