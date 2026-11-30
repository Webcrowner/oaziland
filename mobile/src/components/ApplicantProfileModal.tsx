import { useEffect, useState } from "react";
import { ActivityIndicator, Modal, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import { saveMyApplicantProfileMobile, type MobileApplicantProfile } from "../lib/api";
import { useI18n } from "../i18n";

/** Create or edit the job seeker's reusable profile, so they can apply without a CV. */
export default function ApplicantProfileModal({
  visible,
  initial,
  onClose,
  onSaved,
}: {
  visible: boolean;
  initial: MobileApplicantProfile | null;
  onClose: () => void;
  onSaved: (profile: MobileApplicantProfile) => void;
}) {
  const { t } = useI18n();
  const [headline, setHeadline] = useState("");
  const [summary, setSummary] = useState("");
  const [years, setYears] = useState("");
  const [skills, setSkills] = useState("");
  const [languages, setLanguages] = useState("");
  const [experience, setExperience] = useState("");
  const [education, setEducation] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!visible) return;
    setHeadline(initial?.headline ?? "");
    setSummary(initial?.summary ?? "");
    setYears(initial?.years_experience != null ? String(initial.years_experience) : "");
    setSkills((initial?.skills ?? []).join(", "));
    setLanguages(initial?.languages ?? "");
    setExperience(initial?.experience ?? "");
    setEducation(initial?.education ?? "");
    setError("");
  }, [visible, initial]);

  async function save() {
    if (!headline.trim()) {
      setError(t("careers.profile.headlineRequired"));
      return;
    }
    setBusy(true);
    setError("");
    try {
      const parsedYears = years.trim() ? Number.parseInt(years, 10) : null;
      const saved = await saveMyApplicantProfileMobile({
        headline: headline.trim(),
        summary: summary.trim(),
        skills: skills.split(",").map((s) => s.trim()).filter(Boolean),
        years_experience: parsedYears !== null && !Number.isNaN(parsedYears) ? parsedYears : null,
        education: education.trim(),
        experience: experience.trim(),
        languages: languages.trim(),
      });
      onSaved(saved);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("careers.applyFailed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <ScrollView style={styles.screen} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text style={styles.heading}>{t("careers.profile.title")}</Text>
        <Text style={styles.note}>{t("careers.profile.hint")}</Text>

        <Text style={styles.label}>{t("careers.profile.headline")}</Text>
        <TextInput style={styles.input} value={headline} onChangeText={setHeadline} maxLength={150} />
        <Text style={styles.label}>{t("careers.profile.summary")}</Text>
        <TextInput style={[styles.input, styles.multiline]} value={summary} onChangeText={setSummary} multiline maxLength={2000} />
        <Text style={styles.label}>{t("careers.profile.years")}</Text>
        <TextInput style={styles.input} value={years} onChangeText={setYears} keyboardType="number-pad" maxLength={2} />
        <Text style={styles.label}>{t("careers.profile.skills")}</Text>
        <TextInput style={styles.input} value={skills} onChangeText={setSkills} />
        <Text style={styles.label}>{t("careers.profile.languages")}</Text>
        <TextInput style={styles.input} value={languages} onChangeText={setLanguages} maxLength={150} />
        <Text style={styles.label}>{t("careers.profile.experience")}</Text>
        <TextInput style={[styles.input, styles.multiline]} value={experience} onChangeText={setExperience} multiline maxLength={3000} />
        <Text style={styles.label}>{t("careers.profile.education")}</Text>
        <TextInput style={[styles.input, styles.multiline]} value={education} onChangeText={setEducation} multiline maxLength={1500} />

        {error !== "" && <Text style={styles.error}>{error}</Text>}

        <View style={styles.row}>
          <TouchableOpacity style={[styles.primaryBtn, busy && { opacity: 0.5 }]} disabled={busy} onPress={() => void save()}>
            {busy ? <ActivityIndicator color="#FCD34D" /> : <Text style={styles.primaryText}>{t("careers.profile.save")}</Text>}
          </TouchableOpacity>
          <TouchableOpacity style={styles.secondaryBtn} onPress={onClose}>
            <Text style={styles.secondaryText}>{t("common.cancel")}</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#FFFFFF" },
  content: { padding: 18, paddingTop: 48, paddingBottom: 48 },
  heading: { fontSize: 20, fontWeight: "900", color: "#0F172A" },
  note: { fontSize: 12, color: "#64748B", marginTop: 2, marginBottom: 10 },
  label: { fontSize: 11, fontWeight: "800", color: "#475569", textTransform: "uppercase", marginTop: 12, marginBottom: 4 },
  input: { borderWidth: 1, borderColor: "#CBD5E1", borderRadius: 12, paddingHorizontal: 12, paddingVertical: 9, fontSize: 14, color: "#0F172A" },
  multiline: { minHeight: 80, textAlignVertical: "top" },
  error: { color: "#B91C1C", fontSize: 13, fontWeight: "600", marginTop: 12 },
  row: { flexDirection: "row", gap: 8, marginTop: 16, flexWrap: "wrap" },
  primaryBtn: { backgroundColor: "#0F172A", borderRadius: 999, paddingHorizontal: 22, paddingVertical: 11, minWidth: 130, alignItems: "center" },
  primaryText: { color: "#FCD34D", fontWeight: "800", fontSize: 14 },
  secondaryBtn: { borderWidth: 1, borderColor: "#CBD5E1", borderRadius: 999, paddingHorizontal: 16, paddingVertical: 10 },
  secondaryText: { color: "#334155", fontWeight: "700", fontSize: 13 },
});
