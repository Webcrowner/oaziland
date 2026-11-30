import { useState } from "react";
import { ActivityIndicator, Text, TextInput, TouchableOpacity, View } from "react-native";
import { freePlaceCount, roomsWithSpace, validateAllocation } from "../../lib/hostelOwner";
import { Chip, Field, styles, type TabProps } from "./shared";

type Pending = { kind: "end" | "move"; allocationId: string; name: string } | null;

/** Place students in free beds and rooms for a semester, end or move a stay, and see who is waiting. */
export default function HostelStudentsTab({ board, busy, act, fail, t, semesterId, onSemester }: TabProps & { semesterId: number | null; onSemester: (id: number) => void }) {
  const [student, setStudent] = useState("");
  const [unit, setUnit] = useState("");
  const [pending, setPending] = useState<Pending>(null);
  const [pendingValue, setPendingValue] = useState("");

  if (board.semesters.length === 0) return <Text style={styles.warn}>{t("hostelOwn.stu.needSemester")}</Text>;

  const open = roomsWithSpace(board);
  const roomLabel = (room: (typeof board.rooms)[number]) => `${room.room_code} · ${t(`hostelOwn.unit.${room.unit_type}` as "hostelOwn.unit.STUDIO")}`;
  const activeSemester = semesterId ?? board.semester_id;

  function allocate() {
    const problem = validateAllocation(student, unit, t);
    if (problem) return fail(problem);
    void act("allocate", { student: student.trim(), unit }, t("hostelOwn.stu.placed"), () => { setStudent(""); setUnit(""); });
  }

  function confirmPending() {
    if (!pending) return;
    if (!pendingValue.trim()) return fail(t(pending.kind === "end" ? "hostelOwn.error.reason" : "hostelOwn.error.room"));
    if (pending.kind === "end") void act("end-allocation", { allocation: pending.allocationId, reason: pendingValue.trim() }, t("hostelOwn.stu.ended"), () => setPending(null));
    else void act("move-allocation", { allocation: pending.allocationId, unit: pendingValue }, t("hostelOwn.stu.moved"), () => setPending(null));
  }

  return (
    <View>
      <Text style={styles.label}>{t("hostelOwn.stu.semester")}</Text>
      <View style={styles.chips}>
        {board.semesters.map((s) => <Chip key={s.id} label={`${s.name} — ${s.institution}`} on={activeSemester === s.id} onPress={() => onSemester(s.id)} />)}
      </View>
      <Text style={styles.hint}>{t("hostelOwn.stu.free", { count: freePlaceCount(board) })}</Text>

      {open.length > 0 && (
        <View style={styles.card}>
          <Text style={styles.section}>{t("hostelOwn.stu.place")}</Text>
          <Field label={`${t("hostelOwn.stu.student")} *`}>
            <TextInput style={styles.input} value={student} onChangeText={setStudent} autoCapitalize="none" />
          </Field>
          <Field label={`${t("hostelOwn.stu.room")} *`}>
            <View style={styles.chips}>{open.map((room) => <Chip key={room.id} label={roomLabel(room)} on={unit === room.id} onPress={() => setUnit(room.id)} />)}</View>
          </Field>
          <TouchableOpacity style={[styles.primary, busy && styles.disabled]} disabled={busy} onPress={allocate}>
            {busy ? <ActivityIndicator color="#1B2A4A" /> : <Text style={styles.primaryText}>{t("hostelOwn.stu.allocate")}</Text>}
          </TouchableOpacity>
        </View>
      )}

      {board.rooms.length === 0 ? <Text style={styles.hint}>{t("hostelOwn.stu.noRooms")}</Text> : null}
      {board.rooms.map((room) => (
        <View key={room.id} style={styles.card}>
          <Text style={styles.cardTitle}>{roomLabel(room)}</Text>
          {room.places.map((place, i) => (
            <View key={i} style={styles.placeRow}>
              <Text style={styles.placeText}>{place.bed !== null ? t("hostelOwn.rooms.bed", { n: place.bed }) : t("hostelOwn.rooms.whole")}</Text>
              {place.allocation ? (
                <View style={{ flexDirection: "row", gap: 12, alignItems: "center" }}>
                  <Text style={styles.placeName}>{place.allocation.student?.name}</Text>
                  <TouchableOpacity disabled={busy} onPress={() => { setPending({ kind: "move", allocationId: place.allocation!.id, name: place.allocation!.student?.name ?? "" }); setPendingValue(""); }}>
                    <Text style={styles.linkWarn}>{t("hostelOwn.stu.move")}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity disabled={busy} onPress={() => { setPending({ kind: "end", allocationId: place.allocation!.id, name: place.allocation!.student?.name ?? "" }); setPendingValue(""); }}>
                    <Text style={styles.linkDanger}>{t("hostelOwn.stu.end")}</Text>
                  </TouchableOpacity>
                </View>
              ) : <Text style={styles.placeFree}>{t("hostelOwn.rooms.free")}</Text>}
            </View>
          ))}
        </View>
      ))}

      {pending && (
        <View style={[styles.panel, pending.kind === "end" ? styles.panelEnd : styles.panelMove]}>
          <Text style={styles.cardTitle}>{pending.kind === "end" ? t("hostelOwn.stu.endTitle", { name: pending.name }) : t("hostelOwn.stu.moveTo", { name: pending.name })}</Text>
          {pending.kind === "end" ? (
            <Field label={t("hostelOwn.stu.reason")}>
              <TextInput style={styles.input} value={pendingValue} onChangeText={setPendingValue} maxLength={300} />
            </Field>
          ) : (
            <Field label={t("hostelOwn.stu.room")}>
              <View style={styles.chips}>{open.map((room) => <Chip key={room.id} label={roomLabel(room)} on={pendingValue === room.id} onPress={() => setPendingValue(room.id)} />)}</View>
            </Field>
          )}
          <TouchableOpacity style={[styles.primary, pending.kind === "end" && styles.danger, busy && styles.disabled]} disabled={busy} onPress={confirmPending}>
            <Text style={[styles.primaryText, pending.kind === "end" && styles.dangerText]}>{pending.kind === "end" ? t("hostelOwn.stu.confirmEnd") : t("hostelOwn.stu.confirmMove")}</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={() => setPending(null)}><Text style={styles.cancel}>{t("hostelOwn.cancel")}</Text></TouchableOpacity>
        </View>
      )}

      <Text style={styles.section}>{t("hostelOwn.stu.waitlist")}</Text>
      {board.waitlist.length === 0 ? <Text style={styles.hint}>{t("hostelOwn.stu.waitlistEmpty")}</Text> : board.waitlist.map((entry) => (
        <View key={entry.id} style={styles.placeRow}>
          <Text style={styles.placeName}>{entry.position}. {entry.student?.name}</Text>
          <Text style={styles.placeText}>
            {t(`hostelOwn.unit.${entry.desired_unit_type}` as "hostelOwn.unit.STUDIO")}{entry.already_housed ? ` · ${t("hostelOwn.stu.alreadyHoused")}` : ""}
          </Text>
        </View>
      ))}
      <Text style={[styles.hint, { marginTop: 8 }]}>{t("hostelOwn.stu.waitlistHint")}</Text>
    </View>
  );
}
