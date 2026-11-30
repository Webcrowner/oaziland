import { useState } from "react";
import { ActivityIndicator, Alert, Text, TextInput, TouchableOpacity, View } from "react-native";
import { emptySemesterForm, semesterPayload, validateSemesterForm, type SemesterForm } from "../../lib/hostelOwner";
import { Chip, Field, styles, type TabProps } from "./shared";

/** Partner institutions and their semesters: students are placed in the hostel for a semester. */
export default function HostelSemestersTab({ board, busy, act, fail, t }: TabProps) {
  const [institution, setInstitution] = useState("");
  const [form, setForm] = useState<SemesterForm>(emptySemesterForm());
  const set = (patch: Partial<SemesterForm>) => setForm((f) => ({ ...f, ...patch }));

  function saveSemester() {
    const problem = validateSemesterForm(form, t);
    if (problem) return fail(problem);
    void act("semesters", semesterPayload(form), t("hostelOwn.added"), () => setForm(emptySemesterForm()));
  }

  return (
    <View>
      <Text style={styles.hint}>{t("hostelOwn.sem.intro")}</Text>

      <Text style={styles.label}>{t("hostelOwn.sem.institutions")}</Text>
      {board.institutions.length === 0 ? <Text style={styles.hint}>{t("hostelOwn.sem.noInstitutions")}</Text> : (
        <View style={styles.chips}>
          {board.institutions.map((i) => (
            <TouchableOpacity
              key={i.id}
              style={styles.chip}
              disabled={busy}
              onPress={() => Alert.alert(t("hostelOwn.confirmDelete", { name: i.name }), undefined, [
                { text: t("hostelOwn.cancel"), style: "cancel" },
                { text: t("hostelOwn.confirmYes"), style: "destructive", onPress: () => void act("remove-institution", { institution: i.id }, t("hostelOwn.removed")) },
              ])}
            >
              <Text style={styles.chipText}>{i.name}  ×</Text>
            </TouchableOpacity>
          ))}
        </View>
      )}
      <Field label={t("hostelOwn.sem.institutionName")}>
        <TextInput style={styles.input} value={institution} onChangeText={setInstitution} maxLength={200} placeholder={t("hostelOwn.sem.institutionPlaceholder")} />
      </Field>
      <TouchableOpacity
        style={[styles.primary, (busy || !institution.trim()) && styles.disabled]}
        disabled={busy || !institution.trim()}
        onPress={() => void act("institutions", { name: institution.trim() }, t("hostelOwn.added"), () => setInstitution(""))}
      >
        <Text style={styles.primaryText}>{t("hostelOwn.sem.addInstitution")}</Text>
      </TouchableOpacity>

      {board.institutions.length > 0 && (
        <>
          <Text style={styles.section}>{t("hostelOwn.sem.new")}</Text>
          <Field label={`${t("hostelOwn.sem.institution")} *`}>
            <View style={styles.chips}>
              {board.institutions.map((i) => <Chip key={i.id} label={i.name} on={form.institution === i.id} onPress={() => set({ institution: i.id })} />)}
            </View>
          </Field>
          <Field label={`${t("hostelOwn.sem.name")} *`}>
            <TextInput style={styles.input} value={form.name} onChangeText={(v) => set({ name: v })} maxLength={100} placeholder={t("hostelOwn.sem.namePlaceholder")} />
          </Field>
          <View style={styles.row}>
            <Field style={styles.half} label={t("hostelOwn.sem.start")}><TextInput style={styles.input} value={form.start} onChangeText={(v) => set({ start: v })} maxLength={10} autoCapitalize="none" placeholder="2027-09-01" keyboardType="numbers-and-punctuation" /></Field>
            <Field style={styles.half} label={t("hostelOwn.sem.end")}><TextInput style={styles.input} value={form.end} onChangeText={(v) => set({ end: v })} maxLength={10} autoCapitalize="none" placeholder="2028-01-31" keyboardType="numbers-and-punctuation" /></Field>
          </View>
          <Field label={t("hostelOwn.sem.billing")}>
            <TextInput style={styles.input} value={form.billing} onChangeText={(v) => set({ billing: v })} maxLength={10} autoCapitalize="none" placeholder="2027-09-15" keyboardType="numbers-and-punctuation" />
          </Field>
          <TouchableOpacity style={[styles.primary, busy && styles.disabled]} disabled={busy} onPress={saveSemester}>
            {busy ? <ActivityIndicator color="#1B2A4A" /> : <Text style={styles.primaryText}>{t("hostelOwn.sem.add")}</Text>}
          </TouchableOpacity>
        </>
      )}

      {board.semesters.length === 0 ? <Text style={styles.warn}>{t("hostelOwn.sem.none")}</Text> : board.semesters.map((s) => (
        <View key={s.id} style={styles.card}>
          <Text style={styles.cardTitle}>{t("hostelOwn.sem.row", { name: s.name, institution: s.institution })}</Text>
          <Text style={styles.meta}>{t("hostelOwn.sem.dates", { start: s.start_date, end: s.end_date })}</Text>
        </View>
      ))}
    </View>
  );
}
