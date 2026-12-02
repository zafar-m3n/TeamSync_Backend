"use strict";

// Only the four built-in roles remain. Custom roles and their permission rows are deleted
// (rolling back re-adds the column as 0 but cannot bring them back).
module.exports = {
  async up(queryInterface) {
    const { sequelize } = queryInterface;
    await sequelize.transaction(async (transaction) => {
      const [live] = await sequelize.query(
        `SELECT r.name, COUNT(*) AS users FROM users u JOIN roles r ON r.id = u.role_id
         WHERE r.is_custom = 1 AND u.deleted_at IS NULL GROUP BY r.id`,
        { transaction },
      );
      if (live.length) {
        throw new Error(
          `Cannot remove custom roles: users still hold ${live.map((r) => `${r.name} (${r.users})`).join(", ")}. ` +
            "Move them to a built-in role first.",
        );
      }
      // Soft-deleted users still reference the role; they move to Employee, as a role delete did.
      await sequelize.query(
        `UPDATE users u JOIN roles r ON r.id = u.role_id
         SET u.role_id = (SELECT id FROM (SELECT id FROM roles WHERE name = 'Employee' AND is_custom = 0) e)
         WHERE r.is_custom = 1`,
        { transaction },
      );
      await sequelize.query(
        "DELETE p FROM permissions p JOIN roles r ON r.id = p.role_id WHERE r.is_custom = 1",
        { transaction },
      );
      await sequelize.query("DELETE FROM roles WHERE is_custom = 1", { transaction });
      await sequelize.query(
        `UPDATE roles SET description = 'Full system access, including role assignment'
         WHERE name = 'Admin' AND description = 'Full system access, including permission configuration and role management'`,
        { transaction },
      );
    });
    await sequelize.query("ALTER TABLE roles DROP COLUMN is_custom");
  },

  async down(queryInterface) {
    await queryInterface.sequelize.query(
      "ALTER TABLE roles ADD COLUMN is_custom TINYINT(1) NOT NULL DEFAULT 0 AFTER name",
    );
  },
};
