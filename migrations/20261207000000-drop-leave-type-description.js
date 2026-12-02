"use strict";

// Leave types no longer have a description. Rolling back re-adds the column empty.
module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.query("ALTER TABLE leave_types DROP COLUMN description");
  },

  async down(queryInterface) {
    await queryInterface.sequelize.query(
      "ALTER TABLE leave_types ADD COLUMN description VARCHAR(255) NULL AFTER name",
    );
  },
};
