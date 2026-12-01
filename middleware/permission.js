const AppError = require("../utils/AppError");
const catchAsync = require("../utils/catchAsync");
const hasPermission = require("../utils/hasPermission");

// Passes when the role has any one of the given actions on the module.
const checkAnyPermission = (module, actions) =>
  catchAsync(async (req, res, next) => {
    if (!req.user || !req.user.roleId) {
      throw new AppError("Authentication required", 401, "UNAUTHENTICATED");
    }

    for (const action of actions) {
      if (await hasPermission(req.user.roleId, module, action)) {
        return next();
      }
    }

    throw new AppError(`You do not have permission to ${actions.join(" or ")} ${module}`, 403, "FORBIDDEN");
  });

const checkPermission = (module, action) => checkAnyPermission(module, [action]);

module.exports = { checkPermission, checkAnyPermission };
