import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import type { HostelBoard } from "../../lib/api";
import type { Translate } from "../../i18n";

export type Act = (action: string, body: Record<string, unknown>, success: string, after?: () => void) => Promise<void>;

/** What every tab of the hostel owner screen receives. */
export interface TabProps {
  board: HostelBoard;
  busy: boolean;
  act: Act;
  /** Reports a mistake caught on the phone, before anything is sent. */
  fail: (text: string) => void;
  t: Translate;
}

export function Chip({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  return (
    <TouchableOpacity style={[styles.chip, on && styles.chipOn]} onPress={onPress}>
      <Text style={[styles.chipText, on && styles.chipTextOn]}>{label}</Text>
    </TouchableOpacity>
  );
}

export function Check({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  return (
    <TouchableOpacity style={styles.check} onPress={onPress}>
      <Text style={styles.checkBox}>{on ? "☑" : "☐"}</Text>
      <Text style={styles.checkText}>{label}</Text>
    </TouchableOpacity>
  );
}

export function Field({ label, children, style }: { label: string; children: React.ReactNode; style?: object }) {
  return (
    <View style={style}>
      <Text style={styles.label}>{label}</Text>
      {children}
    </View>
  );
}

export const styles = StyleSheet.create({
  hint: { fontSize: 12, color: "#6B7280", marginBottom: 12 },
  warn: { fontSize: 13, color: "#92400E", backgroundColor: "#FEF3C7", borderRadius: 8, padding: 10, marginBottom: 12 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginBottom: 12 },
  chip: { borderWidth: 1, borderColor: "#D1D5DB", borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6, backgroundColor: "#fff" },
  chipOn: { backgroundColor: "#1B2A4A", borderColor: "#1B2A4A" },
  chipText: { fontSize: 12, color: "#1B2A4A" },
  chipTextOn: { color: "#fff" },
  check: { flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 12 },
  checkBox: { fontSize: 20, color: "#1B2A4A" },
  checkText: { fontSize: 14, color: "#1B2A4A" },
  card: { backgroundColor: "#fff", borderRadius: 12, borderWidth: 1, borderColor: "#E5E7EB", padding: 12, marginBottom: 12 },
  cardMuted: { backgroundColor: "#F3F4F6" },
  cardTitle: { fontSize: 16, fontWeight: "800", color: "#111827" },
  price: { fontSize: 14, fontWeight: "700", color: "#B45309", marginTop: 2 },
  meta: { fontSize: 12, color: "#6B7280", marginTop: 2 },
  metaStrong: { fontSize: 12, fontWeight: "700", color: "#4B5563", marginTop: 4 },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 16, marginTop: 10 },
  link: { color: "#1B2A4A", fontWeight: "700", fontSize: 13 },
  linkWarn: { color: "#B45309", fontWeight: "700", fontSize: 13 },
  linkDanger: { color: "#DC2626", fontWeight: "700", fontSize: 13 },
  section: { fontSize: 16, fontWeight: "700", color: "#1B2A4A", marginTop: 12, marginBottom: 8 },
  label: { fontSize: 11, fontWeight: "700", color: "#4B5563", textTransform: "uppercase", marginBottom: 4 },
  input: { borderWidth: 1, borderColor: "#D1D5DB", borderRadius: 8, padding: 12, marginBottom: 12, fontSize: 14, backgroundColor: "#fff" },
  multiline: { minHeight: 80, textAlignVertical: "top" },
  row: { flexDirection: "row", gap: 12 },
  half: { flex: 1 },
  primary: { backgroundColor: "#C9A227", borderRadius: 8, paddingVertical: 14, alignItems: "center", marginTop: 4, marginBottom: 8 },
  primaryText: { color: "#1B2A4A", fontWeight: "700", fontSize: 15 },
  danger: { backgroundColor: "#DC2626" },
  dangerText: { color: "#fff" },
  disabled: { opacity: 0.5 },
  cancel: { textAlign: "center", color: "#6B7280", marginTop: 8, marginBottom: 12 },
  panel: { borderWidth: 1, borderRadius: 12, padding: 12, marginTop: 12, marginBottom: 12 },
  panelMove: { borderColor: "#FCD34D", backgroundColor: "#FFFBEB" },
  panelEnd: { borderColor: "#FECDD3", backgroundColor: "#FFF1F2" },
  thumbWrap: { marginRight: 8 },
  thumb: { width: 84, height: 60, borderRadius: 8 },
  thumbX: { position: "absolute", top: 2, right: 2, width: 20, height: 20, borderRadius: 10, backgroundColor: "rgba(15,23,42,0.75)", alignItems: "center", justifyContent: "center" },
  thumbXText: { color: "#fff", fontSize: 13, lineHeight: 15 },
  outline: { borderWidth: 1, borderColor: "#1B2A4A", borderRadius: 8, paddingVertical: 8, alignItems: "center", marginTop: 8 },
  outlineText: { color: "#1B2A4A", fontWeight: "700", fontSize: 12 },
  placeRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", backgroundColor: "#F9FAFB", borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, marginTop: 6 },
  placeText: { fontSize: 12, color: "#6B7280" },
  placeFree: { fontSize: 12, fontWeight: "700", color: "#047857" },
  placeName: { fontSize: 12, fontWeight: "700", color: "#1F2937" },
});
