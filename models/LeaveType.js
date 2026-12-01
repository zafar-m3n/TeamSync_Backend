const { DataTypes } = require("sequelize");
const { sequelize } = require("../config/database");

const LeaveType = sequelize.define(
  "LeaveType",
  {
    id: {
      type: DataTypes.INTEGER.UNSIGNED,
      primaryKey: true,
      autoIncrement: true,
    },
    name: {
      type: DataTypes.STRING(100),
      allowNull: false,
      unique: true,
    },
    description: {
      type: DataTypes.STRING(255),
      allowNull: true,
    },
    defaultDays: {
      type: DataTypes.DECIMAL(5, 1),
      allowNull: false,
      defaultValue: 0,
      get() {
        return parseFloat(this.getDataValue("defaultDays"));
      },
    },
  },
  {
    tableName: "leave_types",
    timestamps: true,
  },
);

module.exports = LeaveType;
