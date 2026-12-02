const { DataTypes } = require("sequelize");
const { sequelize } = require("../config/database");

const Holiday = sequelize.define(
  "Holiday",
  {
    id: {
      type: DataTypes.INTEGER.UNSIGNED,
      primaryKey: true,
      autoIncrement: true,
    },
    name: {
      type: DataTypes.STRING(100),
      allowNull: false,
    },
    startDate: {
      type: DataTypes.DATEONLY,
      allowNull: false,
    },
    endDate: {
      type: DataTypes.DATEONLY,
      allowNull: false,
    },
  },
  {
    tableName: "holidays",
    timestamps: true,
    indexes: [{ name: "idx_holidays_range", fields: ["start_date", "end_date"] }],
  },
);

module.exports = Holiday;
