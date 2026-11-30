import { translateEnglish, type Translate } from "../i18n/translate";

export type StayKind = "hotel" | "guestHouse" | "venue";

export interface RoomDraft { name: string; category: string; capacity: string; rate: string; count: string }
export interface SpaceDraft { name: string; theatre: string; banquet: string; price: string }

export const ROOM_CATEGORIES = ["STANDARD", "DELUXE", "SUITE", "EXECUTIVE", "FAMILY", "ACCESSIBLE"] as const;
export const MAX_DRAFTS = 10;

export const newRoomDraft = (): RoomDraft => ({ name: "", category: "STANDARD", capacity: "2", rate: "", count: "1" });
export const newSpaceDraft = (): SpaceDraft => ({ name: "", theatre: "", banquet: "", price: "" });

export interface StayForm {
  kind: StayKind;
  quarterId: string;
  name: string;
  rooms: RoomDraft[];
  spaces: SpaceDraft[];
}

const WHOLE = /^\d+$/;
const inRange = (value: string, min: number, max: number) => WHOLE.test(value.trim()) && Number(value) >= min && Number(value) <= max;

/** A guest house's room section is optional: one untouched room type means "no rooms yet". */
function activeRooms(form: StayForm): RoomDraft[] {
  if (form.kind !== "guestHouse") return form.rooms;
  return form.rooms.filter((r) => form.rooms.length > 1 || r.rate.trim());
}

function roomName(form: StayForm, draft: RoomDraft, t: Translate): string {
  const typed = draft.name.trim().replace(/\s+/g, " ");
  if (typed) return typed;
  return form.kind === "guestHouse" ? t("stay.rooms.defaultName") : "";
}

/** Checks the form the way the server will, so a typo is caught before the request. Returns the message, or null. */
export function validateStay(form: StayForm, t: Translate = translateEnglish): string | null {
  if (!form.quarterId) return t("stay.error.quarter");
  if (form.kind === "guestHouse" && !form.name.trim()) return t("stay.error.guestHouseName");

  if (form.kind === "venue") {
    for (const [i, space] of form.spaces.entries()) {
      const number = i + 1;
      if (!space.name.trim()) return t("stay.error.spaceName", { number });
      const price = Number(space.price);
      if (!space.price.trim() || !Number.isFinite(price) || price <= 0) return t("stay.error.spacePrice", { number });
      for (const capacity of [space.theatre, space.banquet]) {
        if (capacity.trim() && !inRange(capacity, 1, 100000)) return t("stay.error.spaceCapacity", { number });
      }
    }
    return null;
  }

  const rooms = activeRooms(form);
  const several = form.rooms.length > 1;
  const seen = new Set<string>();
  for (const [i, room] of rooms.entries()) {
    const number = i + 1;
    if (several && !room.name.trim()) return t("stay.error.roomName", { number });
    if (!inRange(room.rate, 1, 10000000)) return t("stay.error.roomRate", { number });
    if (!inRange(room.count, 1, 500)) return t("stay.error.roomCount", { number });
    if (!inRange(room.capacity, 1, 20)) return t("stay.error.roomCapacity", { number });
    const name = roomName(form, room, t).toLowerCase();
    if (name && seen.has(name)) return t("stay.error.roomDuplicate", { name: roomName(form, room, t) });
    seen.add(name);
  }
  return null;
}

export function buildRoomTypes(form: StayForm, t: Translate = translateEnglish) {
  return activeRooms(form).map((r) => ({
    name: roomName(form, r, t) || undefined,
    category: r.category,
    capacity: Number(r.capacity),
    base_rate_xaf: String(Number(r.rate)),
    room_count: Number(r.count),
  }));
}

export function buildSpaces(form: StayForm) {
  return form.spaces.map((s) => ({
    space_name: s.name.trim(),
    capacity_theatre: s.theatre.trim() ? Number(s.theatre) : undefined,
    capacity_banquet: s.banquet.trim() ? Number(s.banquet) : undefined,
    base_price_per_hour_xaf: String(Number(s.price)),
  }));
}
