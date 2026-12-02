const { z } = require("zod");
const { isSupportedCountry, parsePhoneNumberFromString } = require("libphonenumber-js/min");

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

// An ISO 3166-1 alpha-2 code ('LK'). Empty clears it (null).
const countrySchema = z
  .string()
  .trim()
  .transform((value, ctx) => {
    if (!value) return null;
    const code = value.toUpperCase();
    if (!/^[A-Z]{2}$/.test(code) || !isSupportedCountry(code)) {
      ctx.addIssue({ code: "custom", message: "Select a valid country" });
      return z.NEVER;
    }
    return code;
  });

module.exports = { phoneSchema, countrySchema };
