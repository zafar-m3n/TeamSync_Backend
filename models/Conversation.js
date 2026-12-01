const { DataTypes } = require("sequelize");
const { sequelize } = require("../config/database");

// Only `direct` is used for now. directKey is "<minUserId>:<maxUserId>" for direct chats.
const Conversation = sequelize.define(
  "Conversation",
  {
    id: {
      type: DataTypes.INTEGER.UNSIGNED,
      primaryKey: true,
      autoIncrement: true,
    },
    type: {
      type: DataTypes.ENUM("direct", "group", "department"),
      allowNull: false,
      defaultValue: "direct",
    },
    name: {
      type: DataTypes.STRING(100),
      allowNull: true,
    },
    departmentId: {
      type: DataTypes.INTEGER.UNSIGNED,
      allowNull: true,
    },
    directKey: {
      type: DataTypes.STRING(30),
      allowNull: true,
      unique: true,
    },
    createdBy: {
      type: DataTypes.INTEGER.UNSIGNED,
      allowNull: true,
    },
    lastMessageAt: {
      type: DataTypes.DATE,
      allowNull: true,
    },
  },
  {
    tableName: "conversations",
    timestamps: true,
  },
);

module.exports = Conversation;
