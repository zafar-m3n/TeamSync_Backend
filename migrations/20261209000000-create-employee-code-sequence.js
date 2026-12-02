"use strict";

// One row holding the last EMP- number issued. It only ever goes up, so numbers are never reused.
// Seeded from the highest EMP-<n> code ever issued, deleted employees included (0 on a fresh DB).
module.exports = {
  async up(queryInterface) {
    const { sequelize } = queryInterface;
    await sequelize.query(
      `CREATE TABLE employee_code_sequence (
         id TINYINT UNSIGNED NOT NULL PRIMARY KEY,
         last_value INT UNSIGNED NOT NULL,
         updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
       ) ENGINE=InnoDB`,
    );
    await sequelize.query(
      `INSERT INTO employee_code_sequence (id, last_value)
       SELECT 1, COALESCE(MAX(CAST(SUBSTRING(employee_code, 5) AS UNSIGNED)), 0)
       FROM employees WHERE employee_code REGEXP '^EMP-[0-9]+$'`,
    );
  },

  async down(queryInterface) {
    await queryInterface.sequelize.query("DROP TABLE employee_code_sequence");
  },
};
