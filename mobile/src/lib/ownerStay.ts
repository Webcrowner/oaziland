import { translateEnglish, type Translate } from "../i18n/translate";
import type { OwnerRoomType, OwnerVenueSpace, RoomTypeInput, VenueSpaceInput } from "./api";

const WHOLE = /^\d+$/;
const inRange = (value: string, min: number, max: number) => WHOLE.test(value.trim()) && Number(value) >= min && Number(value) <= max;

// ---------------------------------------------------------------- hotel / guest house room types

export interface RoomTypeForm {
  name: string; category: string; capacity: string; rate: string; count: string;
  bedSetup: string; size: string; amenities: string; description: string;
}

export const emptyRoomTypeForm = (): RoomTypeForm => ({
  name: "", category: "STANDARD", capacity: "2", rate: "", count: "1", bedSetup: "", size: "", amenities: "", description: "",
});

export function roomTypeFormFrom(rt: OwnerRoomType): RoomTypeForm {
  return {
    name: rt.name, category: rt.category, capacity: String(rt.capacity), rate: String(Math.round(Number(rt.base_rate_xaf))),
    count: String(rt.total_rooms ?? rt.room_count), bedSetup: rt.bed_setup ?? "", size: rt.size_sqm ? String(Number(rt.size_sqm)) : "",
    amenities: (rt.amenities ?? []).join(", "), description: rt.description ?? "",
  };
}

/** Checks the form the way the server will. Returns the message, or null. */
export function validateRoomTypeForm(f: RoomTypeForm, t: Translate = translateEnglish): string | null {
  if (!f.name.trim() || f.name.trim().length > 120) return t("manage.error.name");
  if (!inRange(f.rate, 1, 10000000)) return t("manage.error.rate");
  if (!inRange(f.count, 0, 500)) return t("manage.error.count");
  if (!inRange(f.capacity, 1, 20)) return t("manage.error.capacity");
  if (f.size.trim()) {
    const size = Number(f.size);
    if (!Number.isFinite(size) || size < 1 || size > 1000) return t("manage.error.size");
  }
  if (f.description.length > 2000) return t("manage.error.description");
  if (splitAmenities(f.amenities).length > 30) return t("manage.error.amenities");
  return null;
}

export function splitAmenities(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of text.split(",")) {
    const item = raw.trim().replace(/\s+/g, " ").slice(0, 60);
    if (item && !seen.has(item.toLowerCase())) {
      seen.add(item.toLowerCase());
      out.push(item);
    }
  }
  return out;
}

export function roomTypePayload(f: RoomTypeForm, editingId?: string | null): RoomTypeInput {
  return {
    ...(editingId ? { room_type: editingId } : {}),
    name: f.name.trim().replace(/\s+/g, " "), category: f.category, capacity: Number(f.capacity), base_rate_xaf: String(Number(f.rate)),
    room_count: Number(f.count), bed_setup: f.bedSetup.trim(), size_sqm: f.size.trim() ? String(Number(f.size)) : null,
    description: f.description.trim(), amenities: splitAmenities(f.amenities),
  };
}

// ---------------------------------------------------------------- venue spaces

export interface SpaceForm {
  name: string; price: string; theatre: string; banquet: string; cocktail: string; classroom: string; catering: string;
}

export const CATERING_POLICIES = ["APPROVED_EXTERNAL", "IN_HOUSE", "BYOC"] as const;

export const emptySpaceForm = (): SpaceForm => ({ name: "", price: "", theatre: "", banquet: "", cocktail: "", classroom: "", catering: "APPROVED_EXTERNAL" });

export function spaceFormFrom(s: OwnerVenueSpace): SpaceForm {
  const n = (v: number | null | undefined) => (v ? String(v) : "");
  return {
    name: s.space_name, price: String(Math.round(Number(s.base_price_per_hour_xaf))), theatre: n(s.capacity_theatre), banquet: n(s.capacity_banquet),
    cocktail: n(s.capacity_cocktail), classroom: n(s.capacity_classroom), catering: s.catering_policy ?? "APPROVED_EXTERNAL",
  };
}

export function validateSpaceForm(f: SpaceForm, t: Translate = translateEnglish): string | null {
  if (!f.name.trim()) return t("manage.error.spaceName");
  const price = Number(f.price);
  if (!f.price.trim() || !Number.isFinite(price) || price <= 0) return t("manage.error.spacePrice");
  for (const capacity of [f.theatre, f.banquet, f.cocktail, f.classroom]) {
    if (capacity.trim() && !inRange(capacity, 1, 100000)) return t("manage.error.spaceCapacity");
  }
  return null;
}

export function spacePayload(f: SpaceForm, editingId?: string | null): VenueSpaceInput {
  const cap = (v: string) => (v.trim() ? Number(v) : null);
  return {
    ...(editingId ? { space: editingId } : {}),
    space_name: f.name.trim(), base_price_per_hour_xaf: String(Number(f.price)),
    capacity_theatre: cap(f.theatre), capacity_banquet: cap(f.banquet), capacity_cocktail: cap(f.cocktail), capacity_classroom: cap(f.classroom),
    catering_policy: f.catering,
  };
}
