const { DataTypes } = require("sequelize");
const { sequelize } = require("../config/database");

const LeaveBalance = sequelize.define(
  "LeaveBalance",
  {
    id: {
      type: DataTypes.INTEGER.UNSIGNED,
      primaryKey: true,
      autoIncrement: true,
    },
    employeeId: {
      type: DataTypes.INTEGER.UNSIGNED,
      allowNull: false,
    },
    leaveTypeId: {
      type: DataTypes.INTEGER.UNSIGNED,
      allowNull: false,
    },
    year: {
      type: DataTypes.SMALLINT.UNSIGNED,
      allowNull: false,
    },
    // NULL: use the leave type's pro-rated default. A number: HR override.
    totalDays: {
      type: DataTypes.DECIMAL(5, 1),
      allowNull: true,
      defaultValue: null,
    },
    usedDays: {
      type: DataTypes.DECIMAL(5, 1),
      allowNull: false,
      defaultValue: 0,
    },
  },
  {
    tableName: "leave_balances",
    timestamps: true,
    indexes: [
      {
        unique: true,
        fields: ["employee_id", "leave_type_id", "year"],
      },
    ],
  },
);

module.exports = LeaveBalance;
