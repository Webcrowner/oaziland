import { useEffect, useState } from "react";
import { ActivityIndicator, Image, Modal, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import {
  JOB_ROLE_CATEGORIES,
  listQuarters,
  saveJobPostingMobile,
  type JobPostInputMobile,
  type JobPosting,
  type Quarter,
} from "../lib/api";
import { pickPhoto } from "../lib/pickImage";
import { useI18n } from "../i18n";
import type { MessageKey } from "../i18n/messages";

type Questions = NonNullable<JobPostInputMobile["screening_questions"]>;

/** "Post a job" / "Edit job" sheet: every field the web form has, plus a cover image. */
export default function PostJobModal({
  visible,
  job,
  onClose,
  onPosted,
}: {
  visible: boolean;
  /** When set, the sheet edits this job instead of creating one. */
  job?: JobPosting | null;
  onClose: () => void;
  onPosted: (job: JobPosting) => void;
}) {
  const { t } = useI18n();
  const [title, setTitle] = useState("");
  const [company, setCompany] = useState("");
  const [role, setRole] = useState<string>("OTHER");
  const [employmentType, setEmploymentType] = useState("FULL_TIME");
  const [workplaceType, setWorkplaceType] = useState("ON_SITE");
  const [quarter, setQuarter] = useState("");
  const [quarters, setQuarters] = useState<Quarter[]>([]);
  const [salaryMin, setSalaryMin] = useState("");
  const [salaryMax, setSalaryMax] = useState("");
  const [closesOn, setClosesOn] = useState("");
  const [description, setDescription] = useState("");
  const [requirements, setRequirements] = useState("");
  const [benefits, setBenefits] = useState("");
  const [skills, setSkills] = useState("");
  const [seniority, setSeniority] = useState("");
  const [minExp, setMinExp] = useState("");
  const [questions, setQuestions] = useState<Questions>([]);
  const [cover, setCover] = useState<{ uri: string; mimeType: string | null } | null>(null);
  const [removeCover, setRemoveCover] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const editing = Boolean(job);

  useEffect(() => {
    if (!visible) return;
    setError("");
    setCover(null);
    setRemoveCover(false);
    setTitle(job?.title ?? "");
    setCompany(job?.company_name ?? "");
    setRole(job?.role_category ?? "OTHER");
    setEmploymentType(job?.employment_type ?? "FULL_TIME");
    setWorkplaceType(job?.workplace_type ?? "ON_SITE");
    setQuarter(job?.quarter ?? "");
    setSalaryMin(job?.salary_min_xaf ? String(Math.round(Number(job.salary_min_xaf))) : "");
    setSalaryMax(job?.salary_max_xaf ? String(Math.round(Number(job.salary_max_xaf))) : "");
    setClosesOn(job?.closes_at ? job.closes_at.slice(0, 10) : "");
    setDescription(job?.description ?? "");
    setRequirements(job?.requirements ?? "");
    setBenefits(job?.benefits ?? "");
    setSkills((job?.skills ?? []).join(", "));
    setSeniority(job?.seniority_level ?? "");
    setMinExp(job?.min_experience_years != null ? String(job.min_experience_years) : "");
    setQuestions((job?.screening_questions ?? []).map((q) => ({ text: q.text, kind: q.kind, required: q.required, ideal_answer: q.ideal_answer ?? "" })));
    void listQuarters().then(setQuarters).catch(() => undefined);
  }, [visible, job]);

  const shownCover = cover?.uri ?? (removeCover ? "" : job?.cover_image_url ?? "");

  async function chooseCover() {
    setError("");
    try {
      const picked = await pickPhoto("library");
      if (picked) {
        setCover(picked);
        setRemoveCover(false);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t("careers.postFailed"));
    }
  }

  async function publish() {
    if (!title.trim() || !description.trim()) {
      setError(t("careers.postRequired"));
      return;
    }
    if (closesOn.trim() && !/^\d{4}-\d{2}-\d{2}$/.test(closesOn.trim())) {
      setError(t("careers.post.badDate"));
      return;
    }
    setBusy(true);
    setError("");
    try {
      const saved = await saveJobPostingMobile(
        {
          title: title.trim(),
          company_name: company.trim(),
          role_category: role,
          employment_type: employmentType,
          workplace_type: workplaceType,
          quarter: quarter || null,
          salary_min_xaf: salaryMin.trim() || null,
          salary_max_xaf: salaryMax.trim() || null,
          closes_at: closesOn.trim() ? new Date(`${closesOn.trim()}T23:59:59`).toISOString() : null,
          description: description.trim(),
          requirements: requirements.trim(),
          benefits: benefits.trim(),
          skills: skills.split(",").map((s) => s.trim()).filter(Boolean),
          seniority_level: seniority,
          min_experience_years: minExp.trim() && !Number.isNaN(Number.parseInt(minExp, 10)) ? Number.parseInt(minExp, 10) : null,
          screening_questions: questions.filter((q) => q.text.trim()).map((q) => ({ ...q, text: q.text.trim() })),
          ...(editing && removeCover && !cover ? { remove_cover_image: true } : {}),
        },
        cover,
        job?.id,
      );
      onPosted(saved);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("careers.postFailed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <ScrollView style={styles.screen} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text style={styles.heading}>{editing ? t("careers.edit.title") : t("careers.postTitle")}</Text>
        <Text style={styles.note}>{editing ? t("careers.post.companyLogoNote") : `${t("careers.postKycNote")} ${t("careers.post.companyLogoNote")}`}</Text>

        {shownCover ? <Image source={{ uri: shownCover }} style={styles.cover} resizeMode="cover" /> : null}
        <View style={styles.row}>
          <TouchableOpacity style={styles.secondaryBtn} onPress={() => void chooseCover()}>
            <Text style={styles.secondaryText}>{shownCover ? t("careers.postChangeCover") : t("careers.postAddCover")}</Text>
          </TouchableOpacity>
          {shownCover ? (
            <TouchableOpacity
              style={styles.secondaryBtn}
              onPress={() => {
                setCover(null);
                setRemoveCover(true);
              }}
            >
              <Text style={[styles.secondaryText, { color: "#B91C1C" }]}>{t("careers.postRemoveCover")}</Text>
            </TouchableOpacity>
          ) : null}
        </View>

        <Text style={styles.label}>{t("careers.postJobTitleLabel")}</Text>
        <TextInput style={styles.input} value={title} onChangeText={setTitle} maxLength={200} />
        <Text style={styles.label}>{t("careers.postCompanyLabel")}</Text>
        <TextInput style={styles.input} value={company} onChangeText={setCompany} maxLength={150} />

        <Text style={styles.label}>{t("careers.postRoleLabel")}</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
          {JOB_ROLE_CATEGORIES.map((value) => (
            <TouchableOpacity key={value} style={[styles.chip, role === value && styles.chipActive]} onPress={() => setRole(value)}>
              <Text style={[styles.chipText, role === value && styles.chipTextActive]}>{t(`careers.role.${value}` as MessageKey)}</Text>
            </TouchableOpacity>
          ))}
        </ScrollView>

        <Text style={styles.label}>{t("careers.post.employmentType")}</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
          {(["FULL_TIME", "PART_TIME", "CONTRACT", "INTERNSHIP"] as const).map((value) => (
            <TouchableOpacity key={value} style={[styles.chip, employmentType === value && styles.chipActive]} onPress={() => setEmploymentType(value)}>
              <Text style={[styles.chipText, employmentType === value && styles.chipTextActive]}>{t(`careers.empType.${value}` as MessageKey)}</Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
        <Text style={styles.label}>{t("careers.post.workplaceType")}</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
          {(["ON_SITE", "HYBRID", "REMOTE"] as const).map((value) => (
            <TouchableOpacity key={value} style={[styles.chip, workplaceType === value && styles.chipActive]} onPress={() => setWorkplaceType(value)}>
              <Text style={[styles.chipText, workplaceType === value && styles.chipTextActive]}>{t(`careers.workplace.${value}` as MessageKey)}</Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
        <Text style={styles.label}>{t("careers.post.neighborhood")}</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
          <TouchableOpacity style={[styles.chip, quarter === "" && styles.chipActive]} onPress={() => setQuarter("")}>
            <Text style={[styles.chipText, quarter === "" && styles.chipTextActive]}>{t("careers.post.anyNeighborhood")}</Text>
          </TouchableOpacity>
          {quarters.map((q) => (
            <TouchableOpacity key={q.id} style={[styles.chip, quarter === q.id && styles.chipActive]} onPress={() => setQuarter(q.id)}>
              <Text style={[styles.chipText, quarter === q.id && styles.chipTextActive]}>{q.village_name ? `${q.village_name} — ${q.name}` : q.name}</Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
        <Text style={styles.label}>{t("careers.post.salaryMin")}</Text>
        <TextInput style={styles.input} value={salaryMin} onChangeText={setSalaryMin} keyboardType="number-pad" />
        <Text style={styles.label}>{t("careers.post.salaryMax")}</Text>
        <TextInput style={styles.input} value={salaryMax} onChangeText={setSalaryMax} keyboardType="number-pad" />
        <Text style={styles.label}>{t("careers.post.closesOn")}</Text>
        <TextInput style={styles.input} value={closesOn} onChangeText={setClosesOn} placeholder="2026-12-31" autoCapitalize="none" maxLength={10} />

        <Text style={styles.label}>{t("careers.postDescriptionLabel")}</Text>
        <TextInput style={[styles.input, styles.multiline]} value={description} onChangeText={setDescription} multiline />
        <Text style={styles.label}>{t("careers.postRequirementsLabel")}</Text>
        <TextInput style={[styles.input, styles.multiline]} value={requirements} onChangeText={setRequirements} multiline />
        <Text style={styles.label}>{t("careers.postBenefitsLabel")}</Text>
        <TextInput style={[styles.input, styles.multiline]} value={benefits} onChangeText={setBenefits} multiline />
        <Text style={styles.label}>{t("careers.postSkillsLabel")}</Text>
        <TextInput style={styles.input} value={skills} onChangeText={setSkills} />

        <Text style={styles.label}>{t("careers.post.seniority")}</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
          {(["ENTRY", "MID", "SENIOR", "MANAGER"] as const).map((value) => (
            <TouchableOpacity key={value} style={[styles.chip, seniority === value && styles.chipActive]} onPress={() => setSeniority(seniority === value ? "" : value)}>
              <Text style={[styles.chipText, seniority === value && styles.chipTextActive]}>{t(`careers.post.seniority.${value}` as MessageKey)}</Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
        <Text style={styles.label}>{t("careers.post.minExperience")}</Text>
        <TextInput style={styles.input} value={minExp} onChangeText={setMinExp} keyboardType="number-pad" maxLength={2} />

        <Text style={styles.label}>{t("careers.post.screening")}</Text>
        {questions.map((q, i) => (
          <View key={i} style={styles.question}>
            <TextInput
              style={styles.input}
              placeholder={t("careers.post.questionPlaceholder")}
              value={q.text}
              maxLength={300}
              onChangeText={(text) => setQuestions((prev) => prev.map((x, j) => (j === i ? { ...x, text } : x)))}
            />
            <View style={styles.row}>
              {(["YES_NO", "TEXT"] as const).map((kind) => (
                <TouchableOpacity
                  key={kind}
                  style={[styles.chip, q.kind === kind && styles.chipActive]}
                  onPress={() => setQuestions((prev) => prev.map((x, j) => (j === i ? { ...x, kind, ideal_answer: "" } : x)))}
                >
                  <Text style={[styles.chipText, q.kind === kind && styles.chipTextActive]}>{t(kind === "YES_NO" ? "careers.post.yesNo" : "careers.post.shortAnswer")}</Text>
                </TouchableOpacity>
              ))}
              <TouchableOpacity
                style={[styles.chip, q.required && styles.chipActive]}
                onPress={() => setQuestions((prev) => prev.map((x, j) => (j === i ? { ...x, required: !x.required } : x)))}
              >
                <Text style={[styles.chipText, q.required && styles.chipTextActive]}>{t("careers.post.required")}</Text>
              </TouchableOpacity>
            </View>
            {q.kind === "YES_NO" && (
              <View style={styles.row}>
                <Text style={styles.chipText}>{t("careers.post.prefer")}:</Text>
                {(["", "yes", "no"] as const).map((value) => (
                  <TouchableOpacity
                    key={value || "any"}
                    style={[styles.chip, (q.ideal_answer ?? "") === value && styles.chipActive]}
                    onPress={() => setQuestions((prev) => prev.map((x, j) => (j === i ? { ...x, ideal_answer: value } : x)))}
                  >
                    <Text style={[styles.chipText, (q.ideal_answer ?? "") === value && styles.chipTextActive]}>
                      {value === "" ? t("careers.post.preferAny") : t(value === "yes" ? "careers.answerYes" : "careers.answerNo")}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            )}
            <TouchableOpacity onPress={() => setQuestions((prev) => prev.filter((_, j) => j !== i))}>
              <Text style={[styles.secondaryText, { color: "#B91C1C" }]}>{t("careers.post.removeQuestion")}</Text>
            </TouchableOpacity>
          </View>
        ))}
        {questions.length < 8 && (
          <TouchableOpacity style={[styles.secondaryBtn, { alignSelf: "flex-start", marginTop: 6 }]} onPress={() => setQuestions((prev) => [...prev, { text: "", kind: "YES_NO", required: true, ideal_answer: "" }])}>
            <Text style={styles.secondaryText}>{t("careers.post.addQuestion")}</Text>
          </TouchableOpacity>
        )}

        {error !== "" && <Text style={styles.error}>{error}</Text>}

        <View style={styles.row}>
          <TouchableOpacity style={[styles.primaryBtn, busy && { opacity: 0.5 }]} disabled={busy} onPress={() => void publish()}>
            {busy ? <ActivityIndicator color="#FCD34D" /> : <Text style={styles.primaryText}>{editing ? t("careers.edit.save") : t("careers.postPublish")}</Text>}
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
  note: { fontSize: 12, color: "#64748B", marginTop: 2, marginBottom: 14 },
  cover: { height: 150, borderRadius: 12, marginBottom: 10, backgroundColor: "#E2E8F0" },
  row: { flexDirection: "row", gap: 8, marginTop: 8, marginBottom: 4, flexWrap: "wrap", alignItems: "center" },
  question: { borderWidth: 1, borderColor: "#E2E8F0", borderRadius: 12, padding: 10, marginTop: 8, backgroundColor: "#F8FAFC" },
  label: { fontSize: 11, fontWeight: "800", color: "#475569", textTransform: "uppercase", marginTop: 12, marginBottom: 4 },
  input: { borderWidth: 1, borderColor: "#CBD5E1", borderRadius: 12, paddingHorizontal: 12, paddingVertical: 9, fontSize: 14, color: "#0F172A" },
  multiline: { minHeight: 80, textAlignVertical: "top" },
  chips: { gap: 6 },
  chip: { borderWidth: 1, borderColor: "#CBD5E1", borderRadius: 999, paddingHorizontal: 12, paddingVertical: 5 },
  chipActive: { backgroundColor: "#065F46", borderColor: "#065F46" },
  chipText: { fontSize: 12, fontWeight: "700", color: "#334155" },
  chipTextActive: { color: "#FFFFFF" },
  error: { color: "#B91C1C", fontSize: 13, fontWeight: "600", marginTop: 12 },
  primaryBtn: { backgroundColor: "#0F172A", borderRadius: 999, paddingHorizontal: 22, paddingVertical: 11, minWidth: 130, alignItems: "center" },
  primaryText: { color: "#FCD34D", fontWeight: "800", fontSize: 14 },
  secondaryBtn: { borderWidth: 1, borderColor: "#CBD5E1", borderRadius: 999, paddingHorizontal: 16, paddingVertical: 10 },
  secondaryText: { color: "#334155", fontWeight: "700", fontSize: 13 },
});
