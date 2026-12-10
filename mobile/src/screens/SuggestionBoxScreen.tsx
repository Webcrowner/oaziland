import { useEffect, useState } from "react";
import { ActivityIndicator, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import * as SecureStore from "expo-secure-store";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import type { RootStackParamList } from "../navigation/AppNavigator";
import { getSuggestionBox, sendSuggestion, type SuggestionBoxInfo, type SuggestionCategory } from "../lib/api";
import { useI18n } from "../i18n";
import type { MessageKey } from "../i18n/messages";

type Props = NativeStackScreenProps<RootStackParamList, "SuggestionBox">;

const CATEGORIES: SuggestionCategory[] = ["IDEA", "PROBLEM", "OTHER"];
const MAX_LENGTH = 2000;

/**
 * The suggestion box. Whether it is open, and its wording, are set by an admin; while it is switched off the screen
 * says so instead of showing the form. Sending needs a signed-in user.
 */
export default function SuggestionBoxScreen({ navigation }: Props) {
  const { t, language } = useI18n();
  const [box, setBox] = useState<SuggestionBoxInfo | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [category, setCategory] = useState<SuggestionCategory>("IDEA");
  const [text, setText] = useState("");
  const [state, setState] = useState<{ kind: "idle" | "sending" | "sent" | "error"; message?: string }>({ kind: "idle" });

  useEffect(() => {
    SecureStore.getItemAsync("access_token").then((token) => setSignedIn(Boolean(token)));
    getSuggestionBox(language).then(setBox).catch(() => setLoadFailed(true));
  }, [language]);

  async function submit() {
    if (state.kind === "sending") return;
    setState({ kind: "sending" });
    try {
      const thanks = await sendSuggestion(text.trim(), category, language);
      setState({ kind: "sent", message: thanks });
      setText("");
    } catch (error) {
      // The admin may have just closed the box: refresh what the screen offers.
      if ((error as { status?: number }).status === 403) getSuggestionBox(language).then(setBox).catch(() => undefined);
      setState({ kind: "error", message: error instanceof Error ? error.message : t("suggestions.error") });
    }
  }

  if (loadFailed) return <Text style={styles.notice}>{t("suggestions.loadFailed")}</Text>;
  if (!box || signedIn === null) return <ActivityIndicator style={{ marginTop: 60 }} color="#1B2A4A" />;

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
        <Text style={styles.title}>{box.title}</Text>
        {!box.enabled ? (
          <Text style={styles.notice}>{t("suggestions.closed")}</Text>
        ) : !signedIn ? (
          <>
            <Text style={styles.message}>{box.message}</Text>
            <Text style={styles.notice}>{t("suggestions.signInNeeded")}</Text>
            <TouchableOpacity style={styles.send} onPress={() => navigation.navigate("Login")}>
              <Text style={styles.sendText}>{t("suggestions.signIn")}</Text>
            </TouchableOpacity>
          </>
        ) : (
          <>
            <Text style={styles.message}>{box.message}</Text>
            <Text style={styles.label}>{t("suggestions.categoryLabel")}</Text>
            <View style={styles.chips}>
              {CATEGORIES.map((key) => (
                <TouchableOpacity key={key} style={[styles.chip, category === key && styles.chipOn]} onPress={() => setCategory(key)} accessibilityState={{ selected: category === key }}>
                  <Text style={[styles.chipText, category === key && styles.chipTextOn]}>{t(`suggestions.category.${key}` as MessageKey)}</Text>
                </TouchableOpacity>
              ))}
            </View>
            <Text style={styles.label}>{t("suggestions.textLabel")}</Text>
            <TextInput
              style={styles.input} value={text} onChangeText={setText} multiline maxLength={MAX_LENGTH}
              placeholder={t("suggestions.placeholder")} placeholderTextColor="#9CA3AF"
            />
            <Text style={styles.counter}>{text.length}/{MAX_LENGTH}</Text>
            {state.kind === "sent" ? <Text style={styles.success}>{state.message}</Text> : null}
            {state.kind === "error" ? <Text style={styles.error}>{state.message}</Text> : null}
            <TouchableOpacity
              style={[styles.send, (state.kind === "sending" || text.trim().length < 5) && { opacity: 0.5 }]}
              onPress={submit} disabled={state.kind === "sending" || text.trim().length < 5}
            >
              {state.kind === "sending" ? <ActivityIndicator color="#fff" /> : <Text style={styles.sendText}>{t("suggestions.send")}</Text>}
            </TouchableOpacity>
          </>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 20, paddingBottom: 40 },
  title: { fontSize: 24, fontWeight: "800", color: "#1B2A4A", marginBottom: 8 },
  message: { color: "#475569", fontSize: 14, lineHeight: 20, marginBottom: 16 },
  notice: { color: "#334155", backgroundColor: "#F1F5F9", borderRadius: 12, padding: 16, marginVertical: 12, fontSize: 14 },
  label: { fontSize: 12, fontWeight: "700", color: "#475569", textTransform: "uppercase", marginTop: 8, marginBottom: 6 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { backgroundColor: "#F1F5F9", borderRadius: 20, paddingHorizontal: 14, paddingVertical: 9 },
  chipOn: { backgroundColor: "#1B2A4A" },
  chipText: { color: "#334155", fontWeight: "700", fontSize: 12 },
  chipTextOn: { color: "#fff" },
  input: { borderWidth: 1, borderColor: "#D1D5DB", borderRadius: 12, padding: 12, minHeight: 140, textAlignVertical: "top", backgroundColor: "#F8FAFC", fontSize: 15 },
  counter: { textAlign: "right", color: "#9CA3AF", fontSize: 11, marginTop: 4 },
  success: { color: "#166534", backgroundColor: "#DCFCE7", borderRadius: 12, padding: 12, marginTop: 12 },
  error: { color: "#B91C1C", backgroundColor: "#FEE2E2", borderRadius: 12, padding: 12, marginTop: 12 },
  send: { backgroundColor: "#1B2A4A", borderRadius: 12, paddingVertical: 14, alignItems: "center", marginTop: 16 },
  sendText: { color: "#fff", fontWeight: "800", fontSize: 15 },
});
