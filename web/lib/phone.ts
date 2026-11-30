/** Cameroon phone numbers: a fixed +237 prefix and 9 national digits (6XX XX XX XX for mobiles). */
export const CM_PREFIX = "+237";
export const CM_NATIONAL_LENGTH = 9;

/**
 * The national digits in whatever the person typed or pasted: spaces, dashes, a leading "+237", "237" or "00237" are
 * dropped, and the result is capped at 9 digits.
 */
export function nationalDigits(input: string): string {
  let digits = String(input ?? "").replace(/\D/g, "");
  if (digits.startsWith("00237")) digits = digits.slice(2);
  if (digits.startsWith("237") && digits.length > CM_NATIONAL_LENGTH) digits = digits.slice(3);
  return digits.slice(0, CM_NATIONAL_LENGTH);
}

/** The canonical value sent to the server ("+237677112233"), or "" while nothing has been typed. */
export function toE164(input: string): string {
  const national = nationalDigits(input);
  return national ? `${CM_PREFIX}${national}` : "";
}
