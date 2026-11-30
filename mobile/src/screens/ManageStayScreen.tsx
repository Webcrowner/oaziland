import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Alert, Image, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import * as ImagePicker from "expo-image-picker";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import {
  addOwnerRoomTypePhoto, addOwnerVenueSpacePhoto, deleteOwnerRoomType, deleteOwnerVenueSpace, listMyStayPlaces, removeOwnerRoomTypePhoto,
  removeOwnerVenueSpacePhoto, saveOwnerRoomType, saveOwnerVenueSpace, setOwnerRoomTypeVisibility, setStayListingState, uploadMediaFile,
  type ListingState, type OwnerPlace, type OwnerRoomType, type OwnerVenue, type OwnerVenueSpace, type StayEndpoint,
} from "../lib/api";
import {
  CATERING_POLICIES, emptyRoomTypeForm, emptySpaceForm, roomTypeFormFrom, roomTypePayload, spaceFormFrom, spacePayload,
  validateRoomTypeForm, validateSpaceForm, type RoomTypeForm, type SpaceForm,
} from "../lib/ownerStay";
import { ROOM_CATEGORIES } from "../lib/stayListing";
import { useI18n, type Translate } from "../i18n";
import type { RootStackParamList } from "../navigation/AppNavigator";

type Props = NativeStackScreenProps<RootStackParamList, "ManageStay">;
type Kind = Props["route"]["params"]["kind"];

const ENDPOINT: Record<Kind, StayEndpoint> = { hotel: "hotels", guestHouse: "guest-houses", venue: "venues" };
const xaf = (value: string | number) => Number(value).toLocaleString();

type Result = { ok: boolean; text: string } | null;

/** The owner's side after posting: pick one of your places, then change its room types (hotels, guest houses) or spaces
 * (venues): edit, hide, remove, and add photos. The server checks every change and says what to fix. */
export default function ManageStayScreen({ route, navigation }: Props) {
  const { t } = useI18n();
  const kind = route.params.kind;
  const [places, setPlaces] = useState<(OwnerPlace | OwnerVenue)[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [selectedId, setSelectedId] = useState("");

  useEffect(() => {
    navigation.setOptions({ title: t(`manage.title.${kind}`) });
    listMyStayPlaces<OwnerPlace | OwnerVenue>(ENDPOINT[kind])
      .then((list) => {
        setPlaces(list);
        if (list[0]) setSelectedId(list[0].id);
      })
      .catch(() => setLoadFailed(true));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind]);

  const replace = useCallback((updated: OwnerPlace | OwnerVenue) => {
    setPlaces((prev) => (prev ? prev.map((p) => (p.id === updated.id ? { ...p, ...updated } : p)) : prev));
  }, []);

  if (loadFailed) return <View style={styles.centered}><Text style={styles.error}>{t("manage.loadFailed")}</Text></View>;
  if (!places) return <View style={styles.centered}><ActivityIndicator color="#1B2A4A" size="large" /></View>;
  if (places.length === 0) return <View style={styles.centered}><Text style={styles.hint}>{t("manage.empty")}</Text></View>;

  const selected = places.find((p) => p.id === selectedId) ?? places[0];
  const label = (p: OwnerPlace | OwnerVenue, i: number) => ("name" in p && p.name ? p.name : `${p.quarter_name} #${i + 1}`);

  return (
    <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
      {places.length > 1 && (
        <View style={styles.chips}>
          {places.map((p, i) => (
            <TouchableOpacity key={p.id} style={[styles.chip, p.id === selected.id && styles.chipOn]} onPress={() => setSelectedId(p.id)}>
              <Text style={[styles.chipText, p.id === selected.id && styles.chipTextOn]}>{label(p, i)}</Text>
            </TouchableOpacity>
          ))}
        </View>
      )}
      <VisibilityControl
        key={`vis-${selected.id}`} endpoint={ENDPOINT[kind]} placeId={selected.id} state={selected.listing_state}
        onChange={(listing_state) => replace({ ...selected, listing_state })} t={t}
      />
      {kind === "venue" ? (
        <SpacesManager key={selected.id} venue={selected as OwnerVenue} onChange={replace} t={t} />
      ) : (
        <RoomTypesManager key={selected.id} endpoint={ENDPOINT[kind] as "hotels" | "guest-houses"} place={selected as OwnerPlace} onChange={replace} t={t} />
      )}
    </ScrollView>
  );
}

/** Take the place off the public listings, or put it back. A take-down by support can't be undone from here. */
function VisibilityControl({ endpoint, placeId, state, onChange, t }: { endpoint: StayEndpoint; placeId: string; state: ListingState | undefined; onChange: (s: ListingState) => void; t: Translate }) {
  const current = state ?? "live";
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function change(action: "unlist" | "relist") {
    setBusy(true);
    setError("");
    try {
      onChange(await setStayListingState(endpoint, placeId, action));
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : t("manage.failed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={[styles.visibility, current === "live" ? styles.visLive : current === "unlisted" ? styles.visUnlisted : styles.visDown]}>
      <Text style={styles.visTitle}>{t(`visibility.status.${current}`)}</Text>
      <Text style={styles.visHint}>{t(`visibility.hint.${current}`)}</Text>
      {current === "live" && (
        <TouchableOpacity
          style={[styles.outline, busy && styles.disabled]} disabled={busy}
          onPress={() => Alert.alert(t("visibility.confirmUnlist"), undefined, [
            { text: t("manage.cancelEdit"), style: "cancel" },
            { text: t("visibility.unlist"), style: "destructive", onPress: () => void change("unlist") },
          ])}
        >
          <Text style={styles.outlineText}>{t("visibility.unlist")}</Text>
        </TouchableOpacity>
      )}
      {current === "unlisted" && (
        <TouchableOpacity style={[styles.primary, busy && styles.disabled]} disabled={busy} onPress={() => void change("relist")}>
          <Text style={styles.primaryText}>{t("visibility.relist")}</Text>
        </TouchableOpacity>
      )}
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </View>
  );
}

async function pickAndUpload(folder: string): Promise<string | null> {
  const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (status !== "granted") return null;
  const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 0.7 });
  if (result.canceled || !result.assets?.[0]) return null;
  const asset = result.assets[0];
  return (await uploadMediaFile(asset.uri, asset.mimeType || "image/jpeg", folder)).url;
}

/** Runs one owner change, reporting success or the server's reason for refusing. */
function useAction<T>(onResult: (value: T) => void, t: Translate) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result>(null);
  async function run(work: () => Promise<T>, success: string, after?: () => void) {
    setBusy(true);
    setResult(null);
    try {
      onResult(await work());
      setResult({ ok: true, text: success });
      after?.();
    } catch (err) {
      setResult({ ok: false, text: err instanceof Error && err.message ? err.message : t("manage.failed") });
    } finally {
      setBusy(false);
    }
  }
  return { busy, result, run, fail: (text: string) => setResult({ ok: false, text }) };
}

function confirmRemove(name: string, t: Translate, onYes: () => void) {
  Alert.alert(t("manage.confirmDelete", { name }), undefined, [{ text: t("manage.cancelEdit"), style: "cancel" }, { text: t("manage.yes"), style: "destructive", onPress: onYes }]);
}

function PhotoStrip({ photos, busy, onRemove, onAdd, t }: { photos: { id: number; url: string }[]; busy: boolean; onRemove: (id: number) => void; onAdd: () => void; t: Translate }) {
  return (
    <View style={styles.photoBlock}>
      {photos.length > 0 && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          {photos.map((p) => (
            <View key={p.id} style={styles.thumbWrap}>
              <Image source={{ uri: p.url }} style={styles.thumb} />
              <TouchableOpacity style={styles.thumbX} disabled={busy} onPress={() => onRemove(p.id)} accessibilityLabel={t("manage.removePhoto")}><Text style={styles.thumbXText}>×</Text></TouchableOpacity>
            </View>
          ))}
        </ScrollView>
      )}
      <TouchableOpacity style={styles.outline} disabled={busy} onPress={onAdd}><Text style={styles.outlineText}>{t("manage.addPhotos")}</Text></TouchableOpacity>
    </View>
  );
}

function Banner({ result }: { result: Result }) {
  return result ? <Text style={[styles.banner, result.ok ? styles.bannerOk : styles.bannerErr]}>{result.text}</Text> : null;
}

// ---------------------------------------------------------------- hotels and guest houses

function RoomTypesManager({ endpoint, place, onChange, t }: { endpoint: "hotels" | "guest-houses"; place: OwnerPlace; onChange: (p: OwnerPlace) => void; t: Translate }) {
  const { busy, result, run, fail } = useAction<OwnerPlace>(onChange, t);
  const [form, setForm] = useState<RoomTypeForm>(emptyRoomTypeForm());
  const [editingId, setEditingId] = useState<string | null>(null);
  const reset = () => { setEditingId(null); setForm(emptyRoomTypeForm()); };
  const set = (patch: Partial<RoomTypeForm>) => setForm((f) => ({ ...f, ...patch }));

  async function addPhoto(roomType: OwnerRoomType) {
    try {
      const url = await pickAndUpload(endpoint);
      if (url) await run(() => addOwnerRoomTypePhoto(endpoint, place.id, roomType.id, url), t("manage.added"));
    } catch {
      fail(t("manage.failed"));
    }
  }

  function save() {
    const problem = validateRoomTypeForm(form, t);
    if (problem) return fail(problem);
    void run(() => saveOwnerRoomType(endpoint, place.id, roomTypePayload(form, editingId)), editingId ? t("manage.saved") : t("manage.added"), reset);
  }

  return (
    <View>
      <Text style={styles.hint}>{t("manage.rooms.intro")}</Text>
      <Banner result={result} />
      {place.room_types.length === 0 && <Text style={styles.warn}>{t("manage.rooms.none")}</Text>}
      {place.room_types.map((rt) => {
        const active = rt.is_active !== false;
        return (
          <View key={rt.id} style={[styles.card, !active && styles.cardMuted]}>
            <Text style={styles.cardTitle}>{rt.name}</Text>
            <Text style={styles.price}>{t("room.perNight", { price: xaf(rt.base_rate_xaf) })}</Text>
            <Text style={styles.meta}>{t("room.sleeps", { count: rt.capacity })} · {t("manage.rooms.count", { count: rt.total_rooms ?? rt.room_count })}</Text>
            {!active && <Text style={styles.metaStrong}>{t("manage.rooms.hidden")}</Text>}
            {active && rt.room_count < 1 && <Text style={styles.metaWarn}>{t("manage.rooms.noRooms")}</Text>}
            <View style={styles.actions}>
              <TouchableOpacity disabled={busy} onPress={() => { setEditingId(rt.id); setForm(roomTypeFormFrom(rt)); }}><Text style={styles.link}>{t("manage.edit")}</Text></TouchableOpacity>
              <TouchableOpacity disabled={busy} onPress={() => run(() => setOwnerRoomTypeVisibility(endpoint, place.id, rt.id, !active), t("manage.saved"))}>
                <Text style={styles.link}>{active ? t("manage.hide") : t("manage.show")}</Text>
              </TouchableOpacity>
              <TouchableOpacity disabled={busy} onPress={() => confirmRemove(rt.name, t, () => void run(() => deleteOwnerRoomType(endpoint, place.id, rt.id), t("manage.removed"), editingId === rt.id ? reset : undefined))}>
                <Text style={styles.linkDanger}>{t("manage.delete")}</Text>
              </TouchableOpacity>
            </View>
            <PhotoStrip
              photos={rt.photos} busy={busy} t={t} onAdd={() => addPhoto(rt)}
              onRemove={(id) => run(() => removeOwnerRoomTypePhoto(endpoint, place.id, rt.id, id), t("manage.removed"))}
            />
          </View>
        );
      })}

      <Text style={styles.section}>{editingId ? t("manage.rooms.editTitle") : t("manage.rooms.createTitle")}</Text>
      <Text style={styles.label}>{t("stay.rooms.name")} *</Text>
      <TextInput style={styles.input} value={form.name} onChangeText={(v) => set({ name: v })} maxLength={120} placeholder={t("stay.rooms.namePlaceholder")} />
      <Text style={styles.label}>{t("stay.rooms.category")}</Text>
      <View style={styles.chips}>
        {ROOM_CATEGORIES.map((c) => (
          <TouchableOpacity key={c} style={[styles.chip, form.category === c && styles.chipOn]} onPress={() => set({ category: c })}>
            <Text style={[styles.chipText, form.category === c && styles.chipTextOn]}>{t(`stay.category.${c}`)}</Text>
          </TouchableOpacity>
        ))}
      </View>
      <Text style={styles.label}>{t("stay.rooms.rate")} *</Text>
      <TextInput style={styles.input} value={form.rate} onChangeText={(v) => set({ rate: v })} keyboardType="number-pad" />
      <View style={styles.row}>
        <View style={styles.third}><Text style={styles.label}>{t("stay.rooms.count")}</Text><TextInput style={styles.input} value={form.count} onChangeText={(v) => set({ count: v })} keyboardType="number-pad" /></View>
        <View style={styles.third}><Text style={styles.label}>{t("stay.rooms.capacity")}</Text><TextInput style={styles.input} value={form.capacity} onChangeText={(v) => set({ capacity: v })} keyboardType="number-pad" /></View>
        <View style={styles.third}><Text style={styles.label}>{t("manage.rooms.size")}</Text><TextInput style={styles.input} value={form.size} onChangeText={(v) => set({ size: v })} keyboardType="decimal-pad" /></View>
      </View>
      <Text style={styles.label}>{t("manage.rooms.bedSetup")}</Text>
      <TextInput style={styles.input} value={form.bedSetup} onChangeText={(v) => set({ bedSetup: v })} maxLength={120} placeholder={t("manage.rooms.bedSetupPlaceholder")} />
      <Text style={styles.label}>{t("manage.rooms.amenities")}</Text>
      <TextInput style={styles.input} value={form.amenities} onChangeText={(v) => set({ amenities: v })} />
      <Text style={styles.label}>{t("manage.rooms.description")}</Text>
      <TextInput style={[styles.input, styles.multiline]} value={form.description} onChangeText={(v) => set({ description: v })} multiline maxLength={2000} />
      <TouchableOpacity style={[styles.primary, busy && styles.disabled]} disabled={busy} onPress={save}>
        {busy ? <ActivityIndicator color="#1B2A4A" /> : <Text style={styles.primaryText}>{editingId ? t("manage.save") : t("manage.create")}</Text>}
      </TouchableOpacity>
      {editingId ? <TouchableOpacity onPress={reset}><Text style={styles.cancel}>{t("manage.cancelEdit")}</Text></TouchableOpacity> : null}
    </View>
  );
}

// ---------------------------------------------------------------- event venues

function SpacesManager({ venue, onChange, t }: { venue: OwnerVenue; onChange: (v: OwnerVenue) => void; t: Translate }) {
  const { busy, result, run, fail } = useAction<OwnerVenue>(onChange, t);
  const [form, setForm] = useState<SpaceForm>(emptySpaceForm());
  const [editingId, setEditingId] = useState<string | null>(null);
  const reset = () => { setEditingId(null); setForm(emptySpaceForm()); };
  const set = (patch: Partial<SpaceForm>) => setForm((f) => ({ ...f, ...patch }));

  async function addPhoto(space: OwnerVenueSpace) {
    try {
      const url = await pickAndUpload("venues");
      if (url) await run(() => addOwnerVenueSpacePhoto(venue.id, space.id, url), t("manage.added"));
    } catch {
      fail(t("manage.failed"));
    }
  }

  function save() {
    const problem = validateSpaceForm(form, t);
    if (problem) return fail(problem);
    void run(() => saveOwnerVenueSpace(venue.id, spacePayload(form, editingId)), editingId ? t("manage.saved") : t("manage.added"), reset);
  }

  return (
    <View>
      <Text style={styles.hint}>{t("manage.spaces.intro")}</Text>
      <Banner result={result} />
      {venue.spaces.map((space) => (
        <View key={space.id} style={styles.card}>
          <Text style={styles.cardTitle}>{space.space_name}</Text>
          <Text style={styles.price}>{t("manage.spaces.perHour", { price: xaf(space.base_price_per_hour_xaf) })}</Text>
          <Text style={styles.meta}>
            {[
              space.capacity_theatre ? `${t("stay.spaces.theatre")}: ${space.capacity_theatre}` : null,
              space.capacity_banquet ? `${t("stay.spaces.banquet")}: ${space.capacity_banquet}` : null,
              space.capacity_cocktail ? `${t("manage.spaces.cocktail")}: ${space.capacity_cocktail}` : null,
              space.capacity_classroom ? `${t("manage.spaces.classroom")}: ${space.capacity_classroom}` : null,
            ].filter(Boolean).join(" · ")}
          </Text>
          <View style={styles.actions}>
            <TouchableOpacity disabled={busy} onPress={() => { setEditingId(space.id); setForm(spaceFormFrom(space)); }}><Text style={styles.link}>{t("manage.edit")}</Text></TouchableOpacity>
            {venue.spaces.length > 1 && (
              <TouchableOpacity disabled={busy} onPress={() => confirmRemove(space.space_name, t, () => void run(() => deleteOwnerVenueSpace(venue.id, space.id), t("manage.removed"), editingId === space.id ? reset : undefined))}>
                <Text style={styles.linkDanger}>{t("manage.delete")}</Text>
              </TouchableOpacity>
            )}
          </View>
          <PhotoStrip
            photos={space.photos ?? []} busy={busy} t={t} onAdd={() => addPhoto(space)}
            onRemove={(id) => run(() => removeOwnerVenueSpacePhoto(venue.id, space.id, id), t("manage.removed"))}
          />
        </View>
      ))}

      <Text style={styles.section}>{editingId ? t("manage.spaces.editTitle") : t("manage.spaces.createTitle")}</Text>
      <Text style={styles.label}>{t("stay.spaces.name")} *</Text>
      <TextInput style={styles.input} value={form.name} onChangeText={(v) => set({ name: v })} maxLength={120} placeholder={t("stay.spaces.namePlaceholder")} />
      <Text style={styles.label}>{t("stay.spaces.price")} *</Text>
      <TextInput style={styles.input} value={form.price} onChangeText={(v) => set({ price: v })} keyboardType="number-pad" />
      <View style={styles.row}>
        <View style={styles.half}><Text style={styles.label}>{t("stay.spaces.theatre")}</Text><TextInput style={styles.input} value={form.theatre} onChangeText={(v) => set({ theatre: v })} keyboardType="number-pad" /></View>
        <View style={styles.half}><Text style={styles.label}>{t("stay.spaces.banquet")}</Text><TextInput style={styles.input} value={form.banquet} onChangeText={(v) => set({ banquet: v })} keyboardType="number-pad" /></View>
      </View>
      <View style={styles.row}>
        <View style={styles.half}><Text style={styles.label}>{t("manage.spaces.cocktail")}</Text><TextInput style={styles.input} value={form.cocktail} onChangeText={(v) => set({ cocktail: v })} keyboardType="number-pad" /></View>
        <View style={styles.half}><Text style={styles.label}>{t("manage.spaces.classroom")}</Text><TextInput style={styles.input} value={form.classroom} onChangeText={(v) => set({ classroom: v })} keyboardType="number-pad" /></View>
      </View>
      <Text style={styles.label}>{t("manage.spaces.catering")}</Text>
      <View style={styles.chips}>
        {CATERING_POLICIES.map((p) => (
          <TouchableOpacity key={p} style={[styles.chip, form.catering === p && styles.chipOn]} onPress={() => set({ catering: p })}>
            <Text style={[styles.chipText, form.catering === p && styles.chipTextOn]}>{t(`manage.policy.${p}`)}</Text>
          </TouchableOpacity>
        ))}
      </View>
      <TouchableOpacity style={[styles.primary, busy && styles.disabled]} disabled={busy} onPress={save}>
        {busy ? <ActivityIndicator color="#1B2A4A" /> : <Text style={styles.primaryText}>{editingId ? t("manage.save") : t("manage.create")}</Text>}
      </TouchableOpacity>
      {editingId ? <TouchableOpacity onPress={reset}><Text style={styles.cancel}>{t("manage.cancelEdit")}</Text></TouchableOpacity> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  visibility: { borderWidth: 1, borderRadius: 12, padding: 12, marginBottom: 14 },
  visLive: { borderColor: "#A7F3D0", backgroundColor: "#ECFDF5" },
  visUnlisted: { borderColor: "#FDE68A", backgroundColor: "#FFFBEB" },
  visDown: { borderColor: "#FECDD3", backgroundColor: "#FFF1F2" },
  visTitle: { fontSize: 14, fontWeight: "700", color: "#111827" },
  visHint: { fontSize: 12, color: "#4B5563", marginTop: 2 },
  centered: { flex: 1, justifyContent: "center", alignItems: "center", padding: 24 },
  container: { padding: 16, paddingBottom: 48 },
  hint: { fontSize: 12, color: "#6B7280", marginBottom: 12 },
  error: { color: "#DC2626", fontSize: 13 },
  warn: { fontSize: 13, color: "#92400E", backgroundColor: "#FEF3C7", borderRadius: 8, padding: 10, marginBottom: 12 },
  banner: { fontSize: 13, fontWeight: "600", borderRadius: 8, padding: 10, marginBottom: 12 },
  bannerOk: { color: "#065F46", backgroundColor: "#D1FAE5" },
  bannerErr: { color: "#9F1239", backgroundColor: "#FFE4E6" },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginBottom: 12 },
  chip: { borderWidth: 1, borderColor: "#D1D5DB", borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6, backgroundColor: "#fff" },
  chipOn: { backgroundColor: "#1B2A4A", borderColor: "#1B2A4A" },
  chipText: { fontSize: 12, color: "#1B2A4A" },
  chipTextOn: { color: "#fff" },
  card: { backgroundColor: "#fff", borderRadius: 12, borderWidth: 1, borderColor: "#E5E7EB", padding: 12, marginBottom: 12 },
  cardMuted: { backgroundColor: "#F3F4F6", borderStyle: "dashed" },
  cardTitle: { fontSize: 16, fontWeight: "800", color: "#111827" },
  price: { fontSize: 14, fontWeight: "700", color: "#B45309", marginTop: 2 },
  meta: { fontSize: 12, color: "#6B7280", marginTop: 2 },
  metaStrong: { fontSize: 12, fontWeight: "700", color: "#4B5563", marginTop: 4 },
  metaWarn: { fontSize: 12, fontWeight: "700", color: "#B45309", marginTop: 4 },
  actions: { flexDirection: "row", gap: 16, marginTop: 10 },
  link: { color: "#1B2A4A", fontWeight: "700", fontSize: 13 },
  linkDanger: { color: "#DC2626", fontWeight: "700", fontSize: 13 },
  photoBlock: { marginTop: 10 },
  thumbWrap: { marginRight: 8 },
  thumb: { width: 84, height: 60, borderRadius: 8 },
  thumbX: { position: "absolute", top: 2, right: 2, width: 20, height: 20, borderRadius: 10, backgroundColor: "rgba(15,23,42,0.75)", alignItems: "center", justifyContent: "center" },
  thumbXText: { color: "#fff", fontSize: 13, lineHeight: 15 },
  outline: { borderWidth: 1, borderColor: "#1B2A4A", borderRadius: 8, paddingVertical: 8, alignItems: "center", marginTop: 8 },
  outlineText: { color: "#1B2A4A", fontWeight: "700", fontSize: 12 },
  section: { fontSize: 16, fontWeight: "700", color: "#1B2A4A", marginTop: 12, marginBottom: 8 },
  label: { fontSize: 11, fontWeight: "700", color: "#4B5563", textTransform: "uppercase", marginBottom: 4 },
  input: { borderWidth: 1, borderColor: "#D1D5DB", borderRadius: 8, padding: 12, marginBottom: 12, fontSize: 14, backgroundColor: "#fff" },
  multiline: { minHeight: 80, textAlignVertical: "top" },
  row: { flexDirection: "row", gap: 12 },
  half: { flex: 1 },
  third: { flex: 1 },
  primary: { backgroundColor: "#C9A227", borderRadius: 8, paddingVertical: 14, alignItems: "center", marginTop: 4 },
  primaryText: { color: "#1B2A4A", fontWeight: "700", fontSize: 15 },
  disabled: { opacity: 0.5 },
  cancel: { textAlign: "center", color: "#6B7280", marginTop: 12 },
});
