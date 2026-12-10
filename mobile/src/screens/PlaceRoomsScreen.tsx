import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Alert, Image, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import * as SecureStore from "expo-secure-store";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import PhoneInput from "../components/PhoneInput";
import MediaGallery from "../components/MediaGallery";
import {
  createRoomReservation, getRoomPlace, getRoomReservation, getStayAvailability, payRoomReservation,
  type Hotel, type RoomTypeSummary, type StayOption,
} from "../lib/api";
import {
  bookability, maxGuests, suggestCheckOut, todayIso, validateStayDates, type Bookability,
} from "../lib/roomBooking";
import { usePollWhile } from "../lib/usePollWhile";
import { useI18n } from "../i18n";
import type { RootStackParamList } from "../navigation/AppNavigator";

type Props = NativeStackScreenProps<RootStackParamList, "PlaceRooms">;

const xaf = (value: string | number) => Number(value).toLocaleString();

/** A hotel's or guest house's room types as cards. The guest picks dates and party size once; every card then shows the
 * rooms still free and the server's exact price for that stay, and a room is reserved and paid for from here. */
export default function PlaceRoomsScreen({ route, navigation }: Props) {
  const { t } = useI18n();
  const { endpoint, placeId } = route.params;
  const [place, setPlace] = useState<Hotel | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [checkIn, setCheckIn] = useState("");
  const [checkOut, setCheckOut] = useState("");
  const [guests, setGuests] = useState(1);
  const [options, setOptions] = useState<Record<string, StayOption> | null>(null);
  const [quoted, setQuoted] = useState({ checkIn: "", checkOut: "" });
  const [checking, setChecking] = useState(false);
  const [message, setMessage] = useState("");
  const requestId = useRef(0);

  const [checkout, setCheckout] = useState<{ reservationId: string; room: RoomTypeSummary; nights: number; total: string } | null>(null);
  const [phone, setPhone] = useState("");
  const [paying, setPaying] = useState(false);
  const [awaiting, setAwaiting] = useState(false);
  const [checkoutError, setCheckoutError] = useState("");

  useEffect(() => {
    getRoomPlace(endpoint, placeId)
      .then((data) => {
        setPlace(data);
        navigation.setOptions({ title: data.name || data.quarter_name });
      })
      .catch(() => setLoadError(true));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [endpoint, placeId]);

  const refreshQuote = useCallback(async (nextIn: string, nextOut: string) => {
    const problem = validateStayDates(nextIn, nextOut, todayIso(), t);
    setOptions(null);
    if (!nextIn || !nextOut) {
      setMessage("");
      return;
    }
    if (problem) {
      setMessage(problem);
      return;
    }
    const id = ++requestId.current;
    setChecking(true);
    setMessage("");
    try {
      const list = await getStayAvailability(endpoint, placeId, nextIn, nextOut);
      if (id !== requestId.current) return;
      setOptions(Object.fromEntries(list.map((o) => [o.room_type, o])));
      setQuoted({ checkIn: nextIn, checkOut: nextOut });
    } catch (err) {
      if (id !== requestId.current) return;
      setMessage(err instanceof Error && err.message ? err.message : t("room.quoteFailed"));
    } finally {
      if (id === requestId.current) setChecking(false);
    }
  }, [endpoint, placeId, t]);

  function changeCheckIn(value: string) {
    setCheckIn(value);
    const nextOut = suggestCheckOut(value, checkOut);
    setCheckOut(nextOut);
    void refreshQuote(value, nextOut);
  }

  function changeCheckOut(value: string) {
    setCheckOut(value);
    void refreshQuote(checkIn, value);
  }

  const fresh = options && quoted.checkIn === checkIn && quoted.checkOut === checkOut ? options : null;

  async function startBooking(room: RoomTypeSummary) {
    const option = fresh?.[room.id];
    if (!option) {
      setMessage(t("room.chooseDates"));
      return;
    }
    if (!(await SecureStore.getItemAsync("access_token"))) {
      Alert.alert(t("room.error.signIn"));
      navigation.navigate("Login");
      return;
    }
    setCheckoutError("");
    try {
      const reservation = await createRoomReservation({ room_type: room.id, check_in: checkIn, check_out: checkOut, adults: guests });
      setCheckout({ reservationId: reservation.id, room, nights: option.nights, total: option.total_xaf });
      setPhone("");
    } catch (err) {
      Alert.alert(err instanceof Error && err.message ? err.message : t("room.bookFailed"));
    }
  }

  async function pay() {
    if (!checkout || !phone.trim()) return;
    setPaying(true);
    setCheckoutError("");
    try {
      const { confirmed } = await payRoomReservation(checkout.reservationId, phone.trim());
      if (confirmed) finishBooked();
      else setAwaiting(true);
    } catch (err) {
      setCheckoutError(err instanceof Error && err.message ? err.message : t("room.paymentFailed"));
    } finally {
      setPaying(false);
    }
  }

  function finishBooked() {
    setAwaiting(false);
    setCheckout(null);
    Alert.alert(t("room.bookedTitle"), t("room.bookedBody"), [{ text: t("room.viewStays"), onPress: () => navigation.navigate("Stays") }]);
  }

  // A real payment is confirmed by the provider after the guest approves it on their phone: watch until it is.
  usePollWhile(
    awaiting,
    async () => {
      if (!checkout) return;
      try {
        const fresh = await getRoomReservation(checkout.reservationId);
        if (fresh.status === "CONFIRMED") finishBooked();
        else if (fresh.status === "CANCELLED" || ["PAYMENT_FAILED", "EXPIRED", "CANCELLED"].includes(fresh.payment_status ?? "")) {
          setAwaiting(false);
          setCheckoutError(t("room.paymentFailed"));
        }
      } catch {
        // A failed check is not a failed payment: keep waiting and ask again.
      }
    },
    () => {
      setAwaiting(false);
      Alert.alert(t("room.notConfirmedTitle"), t("room.notConfirmedBody"));
    },
  );

  if (loadError) return <View style={styles.centered}><Text style={styles.error}>{t("room.loadFailed")}</Text></View>;
  if (!place) return <View style={styles.centered}><ActivityIndicator color="#1B2A4A" size="large" /></View>;

  const roomTypes = place.room_types;

  if (checkout) {
    return (
      <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
        <Text style={styles.heading}>{t("room.checkoutTitle")}</Text>
        <Text style={styles.summary}>{t("room.checkoutSummary", { room: checkout.room.name, nights: checkout.nights, guests })}</Text>
        <Text style={styles.summary}>{checkIn} → {checkOut}</Text>
        <Text style={styles.total}>{t("room.checkoutTotal", { price: xaf(checkout.total) })}</Text>
        <Text style={styles.label}>{t("room.phone")}</Text>
        <PhoneInput style={styles.input} accessibilityLabel={t("room.phone")} value={phone} onChangeText={setPhone} />
        {awaiting ? <Text style={styles.warn}>{t("room.awaiting")}</Text> : null}
        {checkoutError ? <Text style={styles.error}>{checkoutError}</Text> : null}
        <Text style={styles.note}>{t("room.escrowNote")}</Text>
        <TouchableOpacity style={[styles.primary, (!phone.trim() || paying || awaiting) && styles.disabled]} disabled={!phone.trim() || paying || awaiting} onPress={pay}>
          {paying ? <ActivityIndicator color="#1B2A4A" /> : <Text style={styles.primaryText}>{t("room.pay", { price: xaf(checkout.total) })}</Text>}
        </TouchableOpacity>
        {!awaiting ? <TouchableOpacity onPress={() => setCheckout(null)}><Text style={styles.cancel}>{t("room.cancel")}</Text></TouchableOpacity> : null}
      </ScrollView>
    );
  }

  return (
    <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
      {(place.photos?.length ?? 0) > 0 ? <MediaGallery media={place.photos ?? []} /> : null}
      <Text style={styles.heading}>{t("room.title")}</Text>
      <View style={styles.dates}>
        <View style={styles.half}>
          <Text style={styles.label}>{t("room.checkIn")}</Text>
          <TextInput style={styles.input} value={checkIn} onChangeText={changeCheckIn} placeholder="2027-03-20" autoCapitalize="none" maxLength={10} keyboardType="numbers-and-punctuation" />
        </View>
        <View style={styles.half}>
          <Text style={styles.label}>{t("room.checkOut")}</Text>
          <TextInput style={styles.input} value={checkOut} onChangeText={changeCheckOut} placeholder="2027-03-22" autoCapitalize="none" maxLength={10} keyboardType="numbers-and-punctuation" />
        </View>
      </View>
      <Text style={styles.label}>{t("room.guests")}</Text>
      <View style={styles.stepper}>
        <TouchableOpacity style={styles.stepBtn} onPress={() => setGuests((g) => Math.max(1, g - 1))}><Text style={styles.stepText}>−</Text></TouchableOpacity>
        <Text style={styles.stepValue}>{t("room.guestCount", { count: guests })}</Text>
        <TouchableOpacity style={styles.stepBtn} onPress={() => setGuests((g) => Math.min(maxGuests(roomTypes), g + 1))}><Text style={styles.stepText}>+</Text></TouchableOpacity>
      </View>
      <Text style={message ? styles.error : styles.hint}>
        {checking ? t("room.checking") : message || (fresh ? t("room.pricesForStay") : t("room.pickDates"))}
      </Text>

      {roomTypes.length === 0 ? <Text style={styles.hint}>{t("room.noRooms")}</Text> : null}
      {roomTypes.map((room) => {
        const option = fresh?.[room.id];
        const state = bookability(room, option, guests);
        return (
          <View key={room.id} style={styles.card}>
            {room.photos.length > 0 ? (
              <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                {room.photos.map((p) => <Image key={p.id} source={{ uri: p.url }} style={styles.photo} />)}
              </ScrollView>
            ) : (
              <View style={[styles.photo, styles.noPhoto]}><Text style={styles.noPhotoText}>{t("room.noPhoto")}</Text></View>
            )}
            <View style={styles.cardBody}>
              <View style={styles.titleRow}>
                <Text style={styles.roomName}>{room.name}</Text>
                <Text style={[styles.badge, state === "ok" && option ? styles.badgeOk : null]}>{badgeText(state, room, option, t)}</Text>
              </View>
              <Text style={styles.price}>{t("room.perNight", { price: xaf(room.base_rate_xaf) })}</Text>
              {option && option.rooms_free > 0 ? <Text style={styles.total}>{t("room.stayTotal", { count: option.nights, price: xaf(option.total_xaf) })}</Text> : null}
              <Text style={styles.features}>
                {[t("room.sleeps", { count: room.capacity }), room.bed_setup, room.size_sqm ? t("room.size", { size: Number(room.size_sqm) }) : null].filter(Boolean).join(" · ")}
              </Text>
              {room.description ? <Text style={styles.description}>{room.description}</Text> : null}
              {(room.amenities ?? []).length > 0 ? <Text style={styles.description}>{(room.amenities ?? []).map((a) => `✓ ${a.replace(/_/g, " ")}`).join("   ")}</Text> : null}
              <TouchableOpacity style={[styles.primary, state !== "ok" && styles.disabled]} disabled={state !== "ok"} onPress={() => startBooking(room)}>
                <Text style={styles.primaryText}>{option ? t("room.book") : t("room.chooseDates")}</Text>
              </TouchableOpacity>
            </View>
          </View>
        );
      })}
      <Text style={styles.note}>{t("room.escrowNote")}</Text>
    </ScrollView>
  );
}

function badgeText(state: Bookability, room: RoomTypeSummary, option: StayOption | undefined, t: ReturnType<typeof useI18n>["t"]): string {
  if (state === "unavailable") return t("room.unavailable");
  if (state === "tooSmall") return t("room.sleepsOnly", { count: room.capacity });
  if (state === "soldOut") return t("room.soldOut");
  return option ? t("room.roomsLeft", { count: option.rooms_free }) : t("room.roomCount", { count: room.room_count });
}

const styles = StyleSheet.create({
  centered: { flex: 1, justifyContent: "center", alignItems: "center", padding: 24 },
  container: { padding: 16, paddingBottom: 48 },
  heading: { fontSize: 18, fontWeight: "700", color: "#1B2A4A", marginBottom: 12 },
  dates: { flexDirection: "row", gap: 12 },
  half: { flex: 1 },
  label: { fontSize: 11, fontWeight: "700", color: "#4B5563", textTransform: "uppercase", marginBottom: 4 },
  input: { borderWidth: 1, borderColor: "#D1D5DB", borderRadius: 8, padding: 12, marginBottom: 12, fontSize: 14, backgroundColor: "#fff" },
  stepper: { flexDirection: "row", alignItems: "center", gap: 16, marginBottom: 8 },
  stepBtn: { width: 40, height: 40, borderRadius: 20, borderWidth: 1, borderColor: "#1B2A4A", alignItems: "center", justifyContent: "center" },
  stepText: { fontSize: 20, color: "#1B2A4A" },
  stepValue: { fontSize: 15, color: "#1B2A4A", fontWeight: "600" },
  hint: { fontSize: 12, color: "#6B7280", marginBottom: 16 },
  error: { fontSize: 13, color: "#DC2626", marginBottom: 16 },
  warn: { fontSize: 13, color: "#92400E", backgroundColor: "#FEF3C7", borderRadius: 8, padding: 10, marginBottom: 12 },
  note: { fontSize: 12, color: "#6B7280", marginVertical: 12 },
  card: { backgroundColor: "#fff", borderRadius: 12, marginBottom: 16, overflow: "hidden", borderWidth: 1, borderColor: "#E5E7EB" },
  photo: { width: 260, height: 150, marginRight: 2 },
  noPhoto: { width: "100%", backgroundColor: "#E5E7EB", alignItems: "center", justifyContent: "center" },
  noPhotoText: { color: "#4B5563" },
  cardBody: { padding: 12 },
  titleRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", gap: 8 },
  roomName: { flex: 1, fontSize: 16, fontWeight: "700", color: "#1B2A4A" },
  badge: { fontSize: 11, fontWeight: "700", color: "#fff", backgroundColor: "#475569", paddingHorizontal: 8, paddingVertical: 3, borderRadius: 4, overflow: "hidden" },
  badgeOk: { backgroundColor: "#059669" },
  price: { fontSize: 18, fontWeight: "800", color: "#111827", marginTop: 4 },
  total: { fontSize: 13, fontWeight: "700", color: "#047857", marginTop: 2 },
  features: { fontSize: 12, color: "#4B5563", marginTop: 6 },
  description: { fontSize: 13, color: "#374151", marginTop: 8 },
  summary: { fontSize: 14, color: "#374151", marginBottom: 4 },
  primary: { backgroundColor: "#C9A227", borderRadius: 8, paddingVertical: 12, alignItems: "center", marginTop: 12 },
  primaryText: { color: "#1B2A4A", fontWeight: "700", fontSize: 15 },
  disabled: { opacity: 0.45 },
  cancel: { textAlign: "center", color: "#6B7280", marginTop: 12 },
});
