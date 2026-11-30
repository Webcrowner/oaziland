import { useEffect, useState } from "react";
import { ActivityIndicator, Alert, ScrollView, StyleSheet, Switch, Text, TextInput, TouchableOpacity, View } from "react-native";
import * as ImagePicker from "expo-image-picker";
import * as SecureStore from "expo-secure-store";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import {
  addStayPhoto, createGuestHouse, createHotel, createVenue, listQuarters, uploadMediaFile,
  type MediaUploadResult, type Quarter, type StayEndpoint,
} from "../lib/api";
import {
  buildRoomTypes, buildSpaces, MAX_DRAFTS, newRoomDraft, newSpaceDraft, ROOM_CATEGORIES, validateStay,
  type RoomDraft, type SpaceDraft, type StayForm,
} from "../lib/stayListing";
import MarketplaceFormLocation from "../components/MarketplaceFormLocation";
import type { Coords } from "../lib/location";
import { useI18n } from "../i18n";
import type { RootStackParamList } from "../navigation/AppNavigator";

type Props = NativeStackScreenProps<RootStackParamList, "ListStay">;

const ENDPOINT: Record<StayForm["kind"], StayEndpoint> = { hotel: "hotels", guestHouse: "guest-houses", venue: "venues" };

/** Post a hotel, guest house or event venue. Starts as one room type (or space); "Add another" is there for places
 * that rent several kinds. The server checks everything and saves nothing if one entry is wrong. */
export default function ListStayScreen({ route, navigation }: Props) {
  const { t } = useI18n();
  const kind = route.params.kind;
  const [quarters, setQuarters] = useState<Quarter[]>([]);
  const [quarterId, setQuarterId] = useState("");
  const [coords, setCoords] = useState<Coords | null>(null);
  const [name, setName] = useState("");
  const [coastal, setCoastal] = useState(false);
  const [rooms, setRooms] = useState<RoomDraft[]>([newRoomDraft()]);
  const [spaces, setSpaces] = useState<SpaceDraft[]>([newSpaceDraft()]);
  const [media, setMedia] = useState<MediaUploadResult[]>([]);
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    navigation.setOptions({ title: t(`stay.title.${kind}`) });
    listQuarters().then(setQuarters).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind]);

  const patchRoom = (i: number, patch: Partial<RoomDraft>) => setRooms((prev) => prev.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));
  const patchSpace = (i: number, patch: Partial<SpaceDraft>) => setSpaces((prev) => prev.map((s, idx) => (idx === i ? { ...s, ...patch } : s)));

  async function pickPhoto() {
    const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (status !== "granted") return;
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 0.7 });
    if (result.canceled || !result.assets?.[0]) return;
    setUploading(true);
    try {
      const asset = result.assets[0];
      const uploaded = await uploadMediaFile(asset.uri, asset.mimeType || "image/jpeg", ENDPOINT[kind]);
      setMedia((prev) => [...prev, uploaded]);
    } catch {
      setError(t("stay.uploadFailed"));
    } finally {
      setUploading(false);
    }
  }

  async function submit() {
    if (!(await SecureStore.getItemAsync("access_token"))) {
      setError(t("stay.error.signIn"));
      return;
    }
    const form: StayForm = { kind, quarterId, name, rooms, spaces };
    const invalid = validateStay(form, t);
    if (invalid) {
      setError(invalid);
      return;
    }
    setSubmitting(true);
    setError("");
    const where = { latitude: coords?.latitude, longitude: coords?.longitude };
    try {
      const created =
        kind === "venue" ? await createVenue({ quarter: quarterId, spaces: buildSpaces(form), ...where })
        : kind === "hotel" ? await createHotel({ quarter: quarterId, name: name.trim() || undefined, room_types: buildRoomTypes(form, t), ...where })
        : await createGuestHouse({ quarter: quarterId, name: name.trim(), is_coastal_leisure: coastal, room_types: buildRoomTypes(form, t), ...where });
      await Promise.all(media.map((m) => addStayPhoto(ENDPOINT[kind], created.id, m.url, m.media_type))).catch(() => undefined);
      Alert.alert(t("stay.postedTitle"), t("stay.postedBody"), [{ text: t("stay.ok"), onPress: () => navigation.goBack() }]);
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : t("stay.submitFailed"));
    } finally {
      setSubmitting(false);
    }
  }

  const severalRooms = rooms.length > 1;
  const severalSpaces = spaces.length > 1;

  return (
    <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
      {kind !== "venue" && (
        <>
          <Text style={styles.label}>{t(`stay.nameLabel.${kind}`)}</Text>
          <TextInput style={styles.input} value={name} onChangeText={setName} maxLength={200} placeholder={t(`stay.namePlaceholder.${kind}`)} />
        </>
      )}

      <Text style={styles.label}>{t("stay.quarterLabel")}</Text>
      <MarketplaceFormLocation quarters={quarters} quarterId={quarterId} onQuarterChange={setQuarterId} coords={coords} onCoordsChange={setCoords} />

      {kind === "guestHouse" && (
        <View style={styles.switchRow}>
          <Text style={styles.switchText}>{t("stay.coastal")}</Text>
          <Switch value={coastal} onValueChange={setCoastal} />
        </View>
      )}

      {kind !== "venue" ? (
        <>
          <Text style={styles.section}>{t(kind === "guestHouse" ? "stay.rooms.titleOptional" : "stay.rooms.title")}</Text>
          <Text style={styles.hint}>{t("stay.rooms.hint")}</Text>
          {rooms.map((room, i) => (
            <View key={i} style={severalRooms ? styles.card : undefined}>
              {severalRooms && (
                <View style={styles.cardHeader}>
                  <Text style={styles.cardTitle}>{t("stay.rooms.typeN", { number: i + 1 })}</Text>
                  <TouchableOpacity onPress={() => setRooms((prev) => prev.filter((_, idx) => idx !== i))}><Text style={styles.remove}>{t("stay.remove")}</Text></TouchableOpacity>
                </View>
              )}
              <Text style={styles.label}>{t("stay.rooms.name")}{severalRooms ? " *" : ""}</Text>
              <TextInput style={styles.input} value={room.name} onChangeText={(v) => patchRoom(i, { name: v })} maxLength={120} placeholder={t("stay.rooms.namePlaceholder")} />
              <Text style={styles.label}>{t("stay.rooms.category")}</Text>
              <View style={styles.chips}>
                {ROOM_CATEGORIES.map((c) => (
                  <TouchableOpacity key={c} style={[styles.chip, room.category === c && styles.chipOn]} onPress={() => patchRoom(i, { category: c })}>
                    <Text style={[styles.chipText, room.category === c && styles.chipTextOn]}>{t(`stay.category.${c}`)}</Text>
                  </TouchableOpacity>
                ))}
              </View>
              <Text style={styles.label}>{t("stay.rooms.rate")}{kind === "hotel" || severalRooms ? " *" : ""}</Text>
              <TextInput style={styles.input} value={room.rate} onChangeText={(v) => patchRoom(i, { rate: v })} keyboardType="number-pad" />
              <View style={styles.row}>
                <View style={styles.half}>
                  <Text style={styles.label}>{t("stay.rooms.count")}</Text>
                  <TextInput style={styles.input} value={room.count} onChangeText={(v) => patchRoom(i, { count: v })} keyboardType="number-pad" />
                </View>
                <View style={styles.half}>
                  <Text style={styles.label}>{t("stay.rooms.capacity")}</Text>
                  <TextInput style={styles.input} value={room.capacity} onChangeText={(v) => patchRoom(i, { capacity: v })} keyboardType="number-pad" />
                </View>
              </View>
            </View>
          ))}
          {rooms.length < MAX_DRAFTS && (
            <View style={styles.addBox}>
              <TouchableOpacity onPress={() => setRooms((prev) => [...prev, newRoomDraft()])}><Text style={styles.addText}>{t("stay.rooms.add")}</Text></TouchableOpacity>
              <Text style={styles.hint}>{t(severalRooms ? "stay.rooms.severalHint" : "stay.rooms.singleHint")}</Text>
            </View>
          )}
        </>
      ) : (
        <>
          <Text style={styles.section}>{t("stay.spaces.title")}</Text>
          <Text style={styles.hint}>{t("stay.spaces.hint")}</Text>
          {spaces.map((space, i) => (
            <View key={i} style={severalSpaces ? styles.card : undefined}>
              {severalSpaces && (
                <View style={styles.cardHeader}>
                  <Text style={styles.cardTitle}>{t("stay.spaces.spaceN", { number: i + 1 })}</Text>
                  <TouchableOpacity onPress={() => setSpaces((prev) => prev.filter((_, idx) => idx !== i))}><Text style={styles.remove}>{t("stay.remove")}</Text></TouchableOpacity>
                </View>
              )}
              <Text style={styles.label}>{t("stay.spaces.name")} *</Text>
              <TextInput style={styles.input} value={space.name} onChangeText={(v) => patchSpace(i, { name: v })} maxLength={120} placeholder={t("stay.spaces.namePlaceholder")} />
              <View style={styles.row}>
                <View style={styles.half}>
                  <Text style={styles.label}>{t("stay.spaces.theatre")}</Text>
                  <TextInput style={styles.input} value={space.theatre} onChangeText={(v) => patchSpace(i, { theatre: v })} keyboardType="number-pad" />
                </View>
                <View style={styles.half}>
                  <Text style={styles.label}>{t("stay.spaces.banquet")}</Text>
                  <TextInput style={styles.input} value={space.banquet} onChangeText={(v) => patchSpace(i, { banquet: v })} keyboardType="number-pad" />
                </View>
              </View>
              <Text style={styles.label}>{t("stay.spaces.price")} *</Text>
              <TextInput style={styles.input} value={space.price} onChangeText={(v) => patchSpace(i, { price: v })} keyboardType="number-pad" />
            </View>
          ))}
          {spaces.length < MAX_DRAFTS && (
            <View style={styles.addBox}>
              <TouchableOpacity onPress={() => setSpaces((prev) => [...prev, newSpaceDraft()])}><Text style={styles.addText}>{t("stay.spaces.add")}</Text></TouchableOpacity>
              <Text style={styles.hint}>{t(severalSpaces ? "stay.spaces.severalHint" : "stay.spaces.singleHint")}</Text>
            </View>
          )}
        </>
      )}

      <TouchableOpacity style={styles.photoButton} onPress={pickPhoto} disabled={uploading}>
        {uploading ? <ActivityIndicator color="#1B2A4A" /> : <Text style={styles.photoText}>{t("stay.addPhoto")}</Text>}
      </TouchableOpacity>
      {media.length > 0 && <Text style={styles.hint}>{t("stay.photosAttached", { count: media.length })}</Text>}

      <Text style={styles.notice}>{t("stay.reviewNotice")}</Text>
      {error ? <Text style={styles.error}>{error}</Text> : null}

      <TouchableOpacity style={styles.submit} onPress={submit} disabled={submitting}>
        {submitting ? <ActivityIndicator color="#1B2A4A" /> : <Text style={styles.submitText}>{t("stay.submit")}</Text>}
      </TouchableOpacity>
      <TouchableOpacity onPress={() => navigation.goBack()}><Text style={styles.cancel}>{t("stay.cancel")}</Text></TouchableOpacity>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 20, paddingBottom: 48 },
  label: { fontSize: 11, fontWeight: "700", color: "#4B5563", textTransform: "uppercase", marginBottom: 4 },
  input: { borderWidth: 1, borderColor: "#D1D5DB", borderRadius: 8, padding: 12, marginBottom: 12, fontSize: 14, backgroundColor: "#fff" },
  section: { fontSize: 16, fontWeight: "700", color: "#1B2A4A", marginTop: 12 },
  hint: { fontSize: 12, color: "#6B7280", marginBottom: 12 },
  switchRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 8 },
  switchText: { flex: 1, color: "#1B2A4A", marginRight: 12 },
  card: { borderWidth: 1, borderColor: "#E5E7EB", borderRadius: 12, padding: 12, marginBottom: 12, backgroundColor: "#F9FAFB" },
  cardHeader: { flexDirection: "row", justifyContent: "space-between", marginBottom: 8 },
  cardTitle: { fontWeight: "700", color: "#B45309", textTransform: "uppercase", fontSize: 12 },
  remove: { color: "#DC2626", fontWeight: "700", fontSize: 12 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginBottom: 12 },
  chip: { borderWidth: 1, borderColor: "#D1D5DB", borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6, backgroundColor: "#fff" },
  chipOn: { backgroundColor: "#1B2A4A", borderColor: "#1B2A4A" },
  chipText: { fontSize: 12, color: "#1B2A4A" },
  chipTextOn: { color: "#fff" },
  row: { flexDirection: "row", gap: 12 },
  half: { flex: 1 },
  addBox: { borderWidth: 1, borderStyle: "dashed", borderColor: "#9CA3AF", borderRadius: 12, padding: 12, marginBottom: 16 },
  addText: { color: "#B45309", fontWeight: "700", marginBottom: 4 },
  photoButton: { borderWidth: 1, borderColor: "#1B2A4A", borderRadius: 8, paddingVertical: 12, alignItems: "center", marginBottom: 8 },
  photoText: { color: "#1B2A4A", fontWeight: "700", fontSize: 13 },
  notice: { fontSize: 12, color: "#92400E", backgroundColor: "#FEF3C7", borderRadius: 8, padding: 10, marginVertical: 12 },
  error: { color: "#DC2626", fontSize: 13, marginBottom: 12 },
  submit: { backgroundColor: "#C9A227", borderRadius: 8, paddingVertical: 14, alignItems: "center", marginBottom: 12 },
  submitText: { color: "#1B2A4A", fontWeight: "700", fontSize: 16 },
  cancel: { textAlign: "center", color: "#6B7280" },
});
