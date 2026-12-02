"use strict";

// A holiday covers start_date–end_date; a single day has start = end.
module.exports = {
  async up(queryInterface) {
    const { sequelize } = queryInterface;
    await sequelize.query(
      "ALTER TABLE holidays ADD COLUMN start_date DATE NULL AFTER name, ADD COLUMN end_date DATE NULL AFTER start_date",
    );
    await sequelize.query("UPDATE holidays SET start_date = date, end_date = date, updated_at = updated_at");
    await sequelize.query(
      `ALTER TABLE holidays
         MODIFY start_date DATE NOT NULL,
         MODIFY end_date DATE NOT NULL,
         ADD INDEX idx_holidays_range (start_date, end_date),
         DROP INDEX uq_holidays_date,
         DROP COLUMN date`,
    );
  },

  async down(queryInterface) {
    const { sequelize } = queryInterface;
    const [ranges] = await sequelize.query(
      "SELECT id FROM holidays WHERE start_date <> end_date ORDER BY id",
    );
    if (ranges.length) {
      throw new Error(
        `Cannot roll back: ${ranges.length} holiday(s) span more than one day ` +
          `(ids ${ranges.map((r) => r.id).join(", ")}). Delete or split them into single days first.`,
      );
    }
    await sequelize.query("ALTER TABLE holidays ADD COLUMN date DATE NULL AFTER name");
    await sequelize.query("UPDATE holidays SET date = start_date, updated_at = updated_at");
    await sequelize.query(
      `ALTER TABLE holidays
         MODIFY date DATE NOT NULL,
         ADD UNIQUE KEY uq_holidays_date (date),
         DROP INDEX idx_holidays_range,
         DROP COLUMN start_date,
         DROP COLUMN end_date`,
    );
  },
};
