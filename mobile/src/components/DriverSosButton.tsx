import { useState } from "react";
import { ActivityIndicator, KeyboardAvoidingView, Modal, Platform, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import { raiseDriverSos } from "../lib/api";
import { getCurrentCoords } from "../lib/location";
import EmergencyCallButtons from "./EmergencyCallButtons";
import { useI18n } from "../i18n";

/**
 * A verified driver's always-visible SOS: it works whether or not they are on a trip (on a trip the alert goes out
 * on that ride, otherwise as a standalone alert). Shown as a round button over the screen; opens a sheet with the
 * emergency numbers and a note field.
 */
export default function DriverSosButton() {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState("");
  const [failed, setFailed] = useState("");

  async function send() {
    if (sending) return;
    setSending(true);
    setFailed("");
    try {
      const data = await raiseDriverSos(await getCurrentCoords(), note);
      const contact = data.emergency_contact;
      setResult(
        data.admins_alerted === 0 && !contact
          ? t("oazigo.driverSosRepeat")
          : contact?.status === "sent"
            ? t("oazigo.sosSentWithContact")
            : contact
              ? t("oazigo.sosContactNotTexted", { name: contact.name })
              : t("oazigo.sosSentBody"),
      );
      setNote("");
    } catch (err) {
      setFailed(err instanceof Error ? err.message : t("oazigo.sosFailedBody"));
    } finally {
      setSending(false);
    }
  }

  function close() {
    setOpen(false);
    setResult("");
    setFailed("");
  }

  return (
    <>
      <TouchableOpacity style={styles.fab} onPress={() => setOpen(true)} accessibilityRole="button" accessibilityLabel={t("oazigo.sosButton")}>
        <Text style={styles.fabText}>SOS</Text>
      </TouchableOpacity>

      <Modal transparent animationType="slide" visible={open} onRequestClose={close}>
        <KeyboardAvoidingView style={styles.backdrop} behavior={Platform.OS === "ios" ? "padding" : undefined}>
          <TouchableOpacity style={styles.dismiss} onPress={close} accessibilityLabel={t("videos.close")} />
          <View style={styles.sheet}>
            <Text style={styles.title}>🆘 {t("oazigo.driverSosTitle")}</Text>
            <Text style={styles.body}>{t("oazigo.driverSosBody")}</Text>
            <EmergencyCallButtons />

            {result ? (
              <Text style={styles.result}>{result}</Text>
            ) : (
              <>
                <Text style={styles.label}>{t("oazigo.driverSosNote")}</Text>
                <TextInput style={styles.input} value={note} onChangeText={setNote} maxLength={500} multiline />
                {failed ? <Text style={styles.error}>{failed}</Text> : null}
                <TouchableOpacity style={[styles.send, sending && { opacity: 0.6 }]} onPress={send} disabled={sending}>
                  {sending ? <ActivityIndicator color="#fff" /> : <Text style={styles.sendText}>{t("oazigo.driverSosSend")}</Text>}
                </TouchableOpacity>
              </>
            )}
            <TouchableOpacity style={styles.close} onPress={close}><Text style={styles.closeText}>{t("videos.close")}</Text></TouchableOpacity>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  fab: { position: "absolute", right: 16, bottom: 24, width: 58, height: 58, borderRadius: 29, backgroundColor: "#B91C1C", alignItems: "center", justifyContent: "center", elevation: 8, borderWidth: 3, borderColor: "#fff" },
  fabText: { color: "#fff", fontWeight: "900", fontSize: 15 },
  backdrop: { flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(0,0,0,0.5)" },
  dismiss: { flex: 1 },
  sheet: { backgroundColor: "#fff", borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 18, paddingBottom: 28 },
  title: { fontSize: 18, fontWeight: "900", color: "#991B1B" },
  body: { color: "#475569", marginTop: 4, fontSize: 13 },
  label: { marginTop: 14, fontWeight: "700", color: "#334155", fontSize: 12 },
  input: { borderWidth: 1, borderColor: "#E2E8F0", borderRadius: 12, padding: 10, minHeight: 60, marginTop: 4, textAlignVertical: "top" },
  error: { color: "#B91C1C", fontSize: 12, marginTop: 6 },
  send: { backgroundColor: "#B91C1C", borderRadius: 12, paddingVertical: 14, alignItems: "center", marginTop: 12 },
  sendText: { color: "#fff", fontWeight: "800", fontSize: 15 },
  result: { marginTop: 14, backgroundColor: "#F8FAFC", borderWidth: 1, borderColor: "#E2E8F0", borderRadius: 12, padding: 12, color: "#334155", fontSize: 13 },
  close: { alignItems: "center", paddingVertical: 12, marginTop: 6 },
  closeText: { color: "#475569", fontWeight: "700" },
});
