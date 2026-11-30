import { translateEnglish, type Translate } from "../i18n/translate";

const ISO = /^\d{4}-\d{2}-\d{2}$/;
export const MAX_NIGHTS = 60;

export interface BookableRoomType { room_count: number; capacity: number }
export interface StayOption { rooms_free: number }
export type Bookability = "ok" | "unavailable" | "tooSmall" | "soldOut";

export function isIsoDate(value: string): boolean {
  if (!ISO.test(value)) return false;
  const d = new Date(`${value}T12:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

export function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function nightsBetween(checkIn: string, checkOut: string): number {
  return Math.round((Date.parse(`${checkOut}T12:00:00Z`) - Date.parse(`${checkIn}T12:00:00Z`)) / 86400000);
}

/** The device's calendar date, as YYYY-MM-DD. */
export function todayIso(now: Date = new Date()): string {
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

/** Null when the two dates can be sent for a quote; otherwise what to fix. `today` is YYYY-MM-DD. */
export function validateStayDates(checkIn: string, checkOut: string, today: string, t: Translate = translateEnglish): string | null {
  if (!isIsoDate(checkIn) || !isIsoDate(checkOut)) return t("room.error.dates");
  if (checkIn < today) return t("room.error.past");
  const nights = nightsBetween(checkIn, checkOut);
  if (nights < 1) return t("room.error.order");
  if (nights > MAX_NIGHTS) return t("room.error.tooLong");
  return null;
}

/** After the guest types a check-in: keep their check-out if it is still later, otherwise suggest the next day. */
export function suggestCheckOut(checkIn: string, checkOut: string): string {
  if (!isIsoDate(checkIn)) return checkOut;
  return isIsoDate(checkOut) && checkOut > checkIn ? checkOut : addDays(checkIn, 1);
}

/** Whether a room type can be booked by this party for the quoted stay (the server re-checks all of it). */
export function bookability(roomType: BookableRoomType, option: StayOption | undefined, guests: number): Bookability {
  if (roomType.room_count < 1) return "unavailable";
  if (guests > roomType.capacity) return "tooSmall";
  if (option && option.rooms_free < 1) return "soldOut";
  return "ok";
}

export function maxGuests(roomTypes: BookableRoomType[]): number {
  return Math.max(1, ...roomTypes.map((r) => r.capacity));
}

export function cheapestRate<T extends { base_rate_xaf: string }>(roomTypes: T[]): number | null {
  const rates = roomTypes.map((r) => Number(r.base_rate_xaf)).filter(Number.isFinite);
  return rates.length ? Math.min(...rates) : null;
}
