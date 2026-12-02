const { z } = require("zod");
const { parsePhoneNumberFromString } = require("libphonenumber-js/min");

// An international number (+ and dial code) normalised to E.164. Empty clears it (null).
const phoneSchema = z
  .string()
  .trim()
  .max(30)
  .transform((value, ctx) => {
    if (!value) return null;
    const parsed = parsePhoneNumberFromString(value);
    if (!parsed || !parsed.isValid()) {
      ctx.addIssue({ code: "custom", message: "Enter a valid phone number for the selected country" });
      return z.NEVER;
    }
    return parsed.number;
  });

module.exports = { phoneSchema };
