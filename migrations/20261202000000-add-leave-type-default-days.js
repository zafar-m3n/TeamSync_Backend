"use strict";

module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.query(
      "ALTER TABLE leave_types ADD COLUMN default_days DECIMAL(5,1) NOT NULL DEFAULT 0 AFTER description",
    );
  },

  async down(queryInterface) {
    await queryInterface.sequelize.query("ALTER TABLE leave_types DROP COLUMN default_days");
  },
};
