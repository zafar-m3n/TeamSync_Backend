// A leave type's yearly default, pro-rated by join date: full months left in the
// year (joining month included) out of 12, rounded to the nearest 0.5.
// No join date or joined before the year → full default; joins after it → 0.
const proratedDefault = (defaultDays, dateOfJoining, year) => {
  const full = Number(defaultDays) || 0;
  if (!dateOfJoining) {
    return full;
  }
  const [joinYear, joinMonth] = String(dateOfJoining).slice(0, 10).split("-").map(Number);
  if (joinYear < year) {
    return full;
  }
  if (joinYear > year) {
    return 0;
  }
  const monthsLeft = 13 - joinMonth;
  return Math.round((full * monthsLeft) / 6) / 2;
};

module.exports = { proratedDefault };
