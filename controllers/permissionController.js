const db = require("../models");
const catchAsync = require("../utils/catchAsync");
const { sendSuccess } = require("../utils/apiResponse");

const listPermissions = catchAsync(async (req, res) => {
  const where = {};
  if (req.query.roleId !== undefined) {
    where.roleId = req.query.roleId;
  }

  const permissions = await db.Permission.findAll({
    where,
    include: "role",
    order: [
      ["module", "ASC"],
      ["action", "ASC"],
    ],
  });

  return sendSuccess(res, 200, permissions);
});

module.exports = { listPermissions };
