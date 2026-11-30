import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { getHostelBoard, hostelAction, listManagedHostels, type HostelBoard, type HostelSummary } from "../lib/api";
import HostelTypesTab from "../components/hostel/HostelTypesTab";
import HostelRoomsTab from "../components/hostel/HostelRoomsTab";
import HostelSemestersTab from "../components/hostel/HostelSemestersTab";
import HostelStudentsTab from "../components/hostel/HostelStudentsTab";
import { Chip, styles as shared } from "../components/hostel/shared";
import { useI18n } from "../i18n";
import type { RootStackParamList } from "../navigation/AppNavigator";

type Props = NativeStackScreenProps<RootStackParamList, "HostelOwner">;
type Tab = "types" | "rooms" | "semesters" | "students";
const TABS: Tab[] = ["types", "rooms", "semesters", "students"];

/** Run a student hostel from the phone: its room types, rooms, partner institutions and semesters, and who is housed
 * where. The server checks every change and answers with the refreshed hostel. */
export default function HostelOwnerScreen({ route, navigation }: Props) {
  const { t } = useI18n();
  const [hostels, setHostels] = useState<HostelSummary[] | null>(null);
  const [hostelId, setHostelId] = useState(route.params?.hostelId ?? "");
  const [semesterId, setSemesterId] = useState<number | null>(null);
  const [board, setBoard] = useState<HostelBoard | null>(null);
  const [tab, setTab] = useState<Tab>("types");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [nameDraft, setNameDraft] = useState("");

  useEffect(() => {
    navigation.setOptions({ title: t("hostelOwn.title") });
    listManagedHostels()
      .then((list) => {
        setHostels(list);
        setHostelId((current) => current || list[0]?.id || "");
      })
      .catch(() => setLoadFailed(true));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadBoard = useCallback(async () => {
    if (!hostelId) return;
    try {
      const next = await getHostelBoard(hostelId, semesterId);
      setBoard(next);
      setNameDraft(next.hostel.name);
    } catch {
      setLoadFailed(true);
    }
  }, [hostelId, semesterId]);

  useEffect(() => {
    void loadBoard();
  }, [loadBoard]);

  async function act(action: string, body: Record<string, unknown>, success: string, after?: () => void) {
    if (!hostelId || busy) return;
    setBusy(true);
    setMessage(null);
    try {
      const next = await hostelAction(hostelId, action, { ...body, semester: body.semester ?? board?.semester_id });
      setBoard(next);
      setNameDraft(next.hostel.name);
      setMessage({ ok: true, text: success });
      after?.();
    } catch (err) {
      setMessage({ ok: false, text: err instanceof Error && err.message ? err.message : t("hostelOwn.failed") });
    } finally {
      setBusy(false);
    }
  }

  const fail = (text: string) => setMessage({ ok: false, text });

  if (loadFailed) return <View style={styles.centered}><Text style={styles.error}>{t("hostelOwn.loadFailed")}</Text></View>;
  if (!hostels) return <View style={styles.centered}><ActivityIndicator color="#1B2A4A" size="large" /></View>;
  if (hostels.length === 0) return <View style={styles.centered}><Text style={shared.hint}>{t("hostelOwn.empty")}</Text></View>;

  const tabProps = board ? { board, busy, act, fail, t } : null;

  return (
    <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
      {hostels.length > 1 && (
        <View style={shared.chips}>
          {hostels.map((h) => (
            <Chip key={h.id} label={h.name || h.label} on={h.id === hostelId} onPress={() => { setHostelId(h.id); setSemesterId(null); setBoard(null); setMessage(null); }} />
          ))}
        </View>
      )}

      {board ? (
        <>
          <Text style={styles.stats}>
            {t("hostelOwn.stats", { housed: board.hostel.housed_now, places: board.hostel.places, waiting: board.hostel.waiting })}
          </Text>
          <Text style={shared.label}>{t("hostelOwn.nameLabel")}</Text>
          <View style={styles.nameRow}>
            <TextInput style={[shared.input, styles.nameInput]} value={nameDraft} onChangeText={setNameDraft} maxLength={120} />
            <TouchableOpacity style={[styles.saveName, busy && shared.disabled]} disabled={busy} onPress={() => void act("details", { name: nameDraft }, t("hostelOwn.nameSaved"))}>
              <Text style={styles.saveNameText}>{t("hostelOwn.saveName")}</Text>
            </TouchableOpacity>
          </View>

          <View style={shared.chips}>
            {TABS.map((id) => <Chip key={id} label={t(`hostelOwn.tab.${id}`)} on={tab === id} onPress={() => { setTab(id); setMessage(null); }} />)}
          </View>

          {message ? <Text style={[styles.banner, message.ok ? styles.bannerOk : styles.bannerErr]}>{message.text}</Text> : null}

          {tab === "types" && tabProps && <HostelTypesTab {...tabProps} />}
          {tab === "rooms" && tabProps && <HostelRoomsTab {...tabProps} />}
          {tab === "semesters" && tabProps && <HostelSemestersTab {...tabProps} />}
          {tab === "students" && tabProps && <HostelStudentsTab {...tabProps} semesterId={semesterId} onSemester={setSemesterId} />}
        </>
      ) : (
        <ActivityIndicator color="#1B2A4A" style={{ marginTop: 24 }} />
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  centered: { flex: 1, justifyContent: "center", alignItems: "center", padding: 24 },
  container: { padding: 16, paddingBottom: 48 },
  error: { color: "#DC2626", fontSize: 13 },
  stats: { fontSize: 12, color: "#6B7280", marginBottom: 12 },
  nameRow: { flexDirection: "row", gap: 8, alignItems: "flex-start" },
  nameInput: { flex: 1 },
  saveName: { backgroundColor: "#1B2A4A", borderRadius: 8, paddingHorizontal: 14, paddingVertical: 13 },
  saveNameText: { color: "#fff", fontWeight: "700", fontSize: 12 },
  banner: { fontSize: 13, fontWeight: "600", borderRadius: 8, padding: 10, marginBottom: 12 },
  bannerOk: { color: "#065F46", backgroundColor: "#D1FAE5" },
  bannerErr: { color: "#9F1239", backgroundColor: "#FFE4E6" },
});
