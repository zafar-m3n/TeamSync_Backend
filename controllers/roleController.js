const db = require("../models");
const catchAsync = require("../utils/catchAsync");
const { sendSuccess } = require("../utils/apiResponse");

// Live (not soft-deleted) users holding each role, shown on the Roles page.
const USER_COUNT = [
  db.sequelize.literal(
    "(SELECT COUNT(*) FROM users u WHERE u.role_id = `Role`.`id` AND u.deleted_at IS NULL)",
  ),
  "userCount",
];

const listRoles = catchAsync(async (req, res) => {
  const roles = await db.Role.findAll({
    attributes: { include: [USER_COUNT] },
    order: [["name", "ASC"]],
  });
  return sendSuccess(res, 200, roles);
});

module.exports = { listRoles };
