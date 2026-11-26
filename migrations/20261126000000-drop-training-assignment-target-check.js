"use strict";

// The baseline used to create chk_training_assignments_target (employee_id OR
// department_id must be set). MySQL 8 and MariaDB 10.5+ reject a CHECK on columns
// that have a cascading foreign key, so the baseline no longer creates it and the
// rule is enforced by the request validator instead. This drops the constraint from
// databases created before that change, so every database ends up the same.
const CONSTRAINT = "chk_training_assignments_target";

module.exports = {
  up: async (queryInterface) => {
    const [rows] = await queryInterface.sequelize.query(
      `SELECT CONSTRAINT_NAME FROM information_schema.CHECK_CONSTRAINTS
        WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME = :name`,
      { replacements: { name: CONSTRAINT } },
    );
    if (rows.length > 0) {
      await queryInterface.sequelize.query(`ALTER TABLE training_assignments DROP CONSTRAINT ${CONSTRAINT}`);
    }
  },

  // Not re-added on the way down: newer MySQL/MariaDB versions can't hold it.
  down: async () => {},
};
