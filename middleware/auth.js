const jwt = require("jsonwebtoken");
const AppError = require("../utils/AppError");
const catchAsync = require("../utils/catchAsync");

// Shared by HTTP requests and socket handshakes: valid signature, active user,
// matching token version. Resolves to { user, decoded } or throws a 401 AppError.
const authenticateToken = async (token) => {
  const db = require("../models");

  if (!token) {
    throw new AppError("Authentication required", 401, "UNAUTHENTICATED");
  }

  let decoded;
  try {
    decoded = jwt.verify(token, process.env.NODE_TEAMSYNC_JWT_SECRET);
  } catch (err) {
    throw new AppError("Invalid or expired token", 401, "INVALID_TOKEN");
  }

  const user = await db.User.findByPk(decoded.userId, {
    include: [{ model: db.Role, as: "role" }],
  });

  if (!user || !user.isActive) {
    throw new AppError("Account is inactive or no longer exists", 401, "ACCOUNT_INACTIVE");
  }

  // Tokens issued before token versions existed carry no `tv` and count as version 0.
  if ((decoded.tv ?? 0) !== user.tokenVersion) {
    throw new AppError("Session has ended, please log in again", 401, "TOKEN_REVOKED");
  }

  return { user, decoded };
};

const verifyToken = catchAsync(async (req, res, next) => {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    throw new AppError("Authentication required", 401, "UNAUTHENTICATED");
  }

  const { user } = await authenticateToken(authHeader.split(" ")[1]);

  req.user = {
    id: user.id,
    roleId: user.roleId,
    roleName: user.role ? user.role.name : null,
  };

  next();
});

module.exports = { verifyToken, authenticateToken };
