import { useEffect, useState } from "react";
import { ActivityIndicator, Alert, ScrollView, StyleSheet, Switch, Text, TextInput, TouchableOpacity, View } from "react-native";
import * as ImagePicker from "expo-image-picker";
import * as SecureStore from "expo-secure-store";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { addStayPhoto, createStudentHostel, listQuarters, uploadMediaFile, type MediaUploadResult, type Quarter } from "../lib/api";
import MarketplaceFormLocation from "../components/MarketplaceFormLocation";
import type { Coords } from "../lib/location";
import { useI18n } from "../i18n";
import type { RootStackParamList } from "../navigation/AppNavigator";

type Props = NativeStackScreenProps<RootStackParamList, "ListHostel">;

const TYPES = ["BLOCK", "SELF_CONTAIN_COMPOUND", "STUDIO_COMPLEX", "APARTMENT_BUILDING", "MIXED"] as const;

/** Post a student hostel. Its room types (prices, rooms, places) are set up afterwards on the website. */
export default function ListHostelScreen({ navigation }: Props) {
  const { t } = useI18n();
  const [quarters, setQuarters] = useState<Quarter[]>([]);
  const [quarterId, setQuarterId] = useState("");
  const [coords, setCoords] = useState<Coords | null>(null);
  const [name, setName] = useState("");
  const [type, setType] = useState<(typeof TYPES)[number]>("BLOCK");
  const [forLandlord, setForLandlord] = useState(false);
  const [landlord, setLandlord] = useState("");
  const [media, setMedia] = useState<MediaUploadResult[]>([]);
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    listQuarters().then(setQuarters).catch(() => {});
  }, []);

  async function pickPhoto() {
    const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (status !== "granted") return;
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 0.7 });
    if (result.canceled || !result.assets?.[0]) return;
    setUploading(true);
    try {
      const asset = result.assets[0];
      const uploaded = await uploadMediaFile(asset.uri, asset.mimeType || "image/jpeg", "student-hostels");
      setMedia((prev) => [...prev, uploaded]);
    } catch {
      setError(t("stay.uploadFailed"));
    } finally {
      setUploading(false);
    }
  }

  async function submit() {
    if (!(await SecureStore.getItemAsync("access_token"))) return setError(t("stay.error.signIn"));
    if (!quarterId) return setError(t("stay.error.quarter"));
    if (!name.trim()) return setError(t("hostel.error.name"));
    if (forLandlord && !landlord.trim()) return setError(t("hostel.error.landlord"));
    setSubmitting(true);
    setError("");
    try {
      const created = await createStudentHostel({
        quarter: quarterId, name: name.trim(), property_type: type, ...(forLandlord ? { landlord: landlord.trim() } : {}),
        latitude: coords?.latitude, longitude: coords?.longitude,
      });
      await Promise.all(media.map((m) => addStayPhoto("student-hostels", created.id, m.url, m.media_type))).catch(() => undefined);
      Alert.alert(t("hostel.postedTitle"), t("hostel.postedBody"), [{ text: t("hostelOwn.button"), onPress: () => navigation.replace("HostelOwner", { hostelId: created.id }) }]);
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : t("stay.submitFailed"));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
      <Text style={styles.label}>{t("hostel.name")} *</Text>
      <TextInput style={styles.input} value={name} onChangeText={setName} maxLength={120} placeholder={t("hostel.namePlaceholder")} />

      <Text style={styles.label}>{t("stay.quarterLabel")}</Text>
      <MarketplaceFormLocation quarters={quarters} quarterId={quarterId} onQuarterChange={setQuarterId} coords={coords} onCoordsChange={setCoords} />

      <Text style={styles.label}>{t("hostel.type")}</Text>
      <View style={styles.chips}>
        {TYPES.map((value) => (
          <TouchableOpacity key={value} style={[styles.chip, type === value && styles.chipOn]} onPress={() => setType(value)}>
            <Text style={[styles.chipText, type === value && styles.chipTextOn]}>{t(`hostel.type.${value}`)}</Text>
          </TouchableOpacity>
        ))}
      </View>

      <View style={styles.switchRow}>
        <Text style={styles.switchText}>{t("hostel.agent")}</Text>
        <Switch value={forLandlord} onValueChange={setForLandlord} />
      </View>
      {forLandlord && <TextInput style={styles.input} value={landlord} onChangeText={setLandlord} autoCapitalize="none" placeholder={t("hostel.landlord")} />}

      <TouchableOpacity style={styles.photoButton} onPress={pickPhoto} disabled={uploading}>
        {uploading ? <ActivityIndicator color="#1B2A4A" /> : <Text style={styles.photoText}>{t("stay.addPhoto")}</Text>}
      </TouchableOpacity>
      {media.length > 0 && <Text style={styles.hint}>{t("stay.photosAttached", { count: media.length })}</Text>}

      <Text style={styles.notice}>{t("stay.reviewNotice")}</Text>
      {error ? <Text style={styles.error}>{error}</Text> : null}
      <TouchableOpacity style={styles.submit} onPress={submit} disabled={submitting}>
        {submitting ? <ActivityIndicator color="#1B2A4A" /> : <Text style={styles.submitText}>{t("hostel.submit")}</Text>}
      </TouchableOpacity>
      <TouchableOpacity onPress={() => navigation.goBack()}><Text style={styles.cancel}>{t("stay.cancel")}</Text></TouchableOpacity>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 20, paddingBottom: 48 },
  label: { fontSize: 11, fontWeight: "700", color: "#4B5563", textTransform: "uppercase", marginBottom: 4 },
  input: { borderWidth: 1, borderColor: "#D1D5DB", borderRadius: 8, padding: 12, marginBottom: 12, fontSize: 14, backgroundColor: "#fff" },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginBottom: 12 },
  chip: { borderWidth: 1, borderColor: "#D1D5DB", borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6, backgroundColor: "#fff" },
  chipOn: { backgroundColor: "#1B2A4A", borderColor: "#1B2A4A" },
  chipText: { fontSize: 12, color: "#1B2A4A" },
  chipTextOn: { color: "#fff" },
  switchRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 8 },
  switchText: { flex: 1, color: "#1B2A4A", marginRight: 12 },
  photoButton: { borderWidth: 1, borderColor: "#1B2A4A", borderRadius: 8, paddingVertical: 12, alignItems: "center", marginBottom: 8 },
  photoText: { color: "#1B2A4A", fontWeight: "700", fontSize: 13 },
  hint: { fontSize: 12, color: "#6B7280", marginBottom: 8 },
  notice: { fontSize: 12, color: "#92400E", backgroundColor: "#FEF3C7", borderRadius: 8, padding: 10, marginVertical: 12 },
  error: { color: "#DC2626", fontSize: 13, marginBottom: 12 },
  submit: { backgroundColor: "#C9A227", borderRadius: 8, paddingVertical: 14, alignItems: "center", marginBottom: 12 },
  submitText: { color: "#1B2A4A", fontWeight: "700", fontSize: 16 },
  cancel: { textAlign: "center", color: "#6B7280" },
});
