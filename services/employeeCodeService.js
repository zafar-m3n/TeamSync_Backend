// Employee numbers: EMP- plus a running number, at least 3 digits (EMP-001 … EMP-999, EMP-1000).
const formatEmployeeCode = (n) => `EMP-${String(n).padStart(3, "0")}`;

// Issues the next code inside `transaction`. The row lock makes a concurrent create wait until
// this one commits, so two creates never get the same number; a rollback gives the number back.
const issueEmployeeCode = async (transaction) => {
  const db = require("../models");
  const [[row]] = await db.sequelize.query(
    "SELECT last_value FROM employee_code_sequence WHERE id = 1 FOR UPDATE",
    { transaction },
  );
  const next = Number(row.last_value) + 1;
  await db.sequelize.query("UPDATE employee_code_sequence SET last_value = ? WHERE id = 1", {
    replacements: [next],
    transaction,
  });
  return formatEmployeeCode(next);
};

// What the next create will probably get (another create may take it first).
const previewEmployeeCode = async () => {
  const db = require("../models");
  const [[row]] = await db.sequelize.query("SELECT last_value FROM employee_code_sequence WHERE id = 1");
  return formatEmployeeCode(Number(row.last_value) + 1);
};

module.exports = { formatEmployeeCode, issueEmployeeCode, previewEmployeeCode };
