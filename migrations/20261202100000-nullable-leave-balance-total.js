"use strict";

const { proratedDefault } = require("../utils/leaveAllowance");

// NULL total_days means "use the leave type's pro-rated default".
module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.query(
      "ALTER TABLE leave_balances MODIFY total_days DECIMAL(5,1) NULL DEFAULT NULL",
    );
  },

  // Fills each NULL with the effective total it stood for, then restores NOT NULL.
  async down(queryInterface) {
    const { sequelize } = queryInterface;
    await sequelize.transaction(async (transaction) => {
      const [rows] = await sequelize.query(
        `SELECT b.id, b.year, t.default_days AS defaultDays,
                DATE_FORMAT(e.date_of_joining, '%Y-%m-%d') AS dateOfJoining
         FROM leave_balances b
         JOIN leave_types t ON t.id = b.leave_type_id
         JOIN employees e ON e.id = b.employee_id
         WHERE b.total_days IS NULL`,
        { transaction },
      );
      for (const row of rows) {
        await sequelize.query("UPDATE leave_balances SET total_days = ? WHERE id = ?", {
          replacements: [proratedDefault(row.defaultDays, row.dateOfJoining, row.year), row.id],
          transaction,
        });
      }
    });
    await sequelize.query(
      "ALTER TABLE leave_balances MODIFY total_days DECIMAL(5,1) NOT NULL DEFAULT 0",
    );
  },
};
