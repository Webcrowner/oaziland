/**
 * Cameroon's emergency numbers, offered as one-tap call links next to every SOS button. They live in one place so
 * they can be corrected (or made per-country) without touching the screens. Verify them before launch.
 */
export const EMERGENCY_NUMBERS = [
  { key: "police", number: "117" },
  { key: "ambulance", number: "119" },
  { key: "fire", number: "118" },
] as const;

export type EmergencyKey = (typeof EMERGENCY_NUMBERS)[number]["key"];
