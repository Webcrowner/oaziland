"use client";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { raiseDriverSos } from "@/lib/api";
import EmergencyCallButtons from "./EmergencyCallButtons";

/**
 * A verified driver's always-available SOS: it works whether or not they are on a trip (on a trip the alert goes
 * out on that ride, otherwise as a standalone alert). Floats above the page so it is one tap away from every
 * OaziGo screen, and always offers the emergency numbers to call.
 */
export default function DriverSosButton() {
  const t = useTranslations("OaziGoPage");
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState("");
  const [failed, setFailed] = useState(false);

  async function send() {
    const token = localStorage.getItem("access_token");
    if (!token || sending) return;
    setSending(true);
    setFailed(false);
    // The location is sent when the browser can share it quickly; the alert goes out either way.
    const coords = await new Promise<{ latitude: number; longitude: number } | undefined>((resolve) => {
      if (!navigator.geolocation) return resolve(undefined);
      navigator.geolocation.getCurrentPosition(
        (pos) => resolve({ latitude: pos.coords.latitude, longitude: pos.coords.longitude }),
        () => resolve(undefined),
        { timeout: 4000, maximumAge: 60000 },
      );
    });
    try {
      const data = await raiseDriverSos(token, coords, note);
      const contact = data.emergency_contact;
      setResult(
        data.admins_alerted === 0 && !contact
          ? t("driverSosRepeat")
          : contact?.status === "sent"
            ? t("sosSentWithContact")
            : contact
              ? t("sosSentContactNotDelivered", { name: contact.name })
              : t("sosSent"),
      );
      setNote("");
    } catch {
      setFailed(true);
    } finally {
      setSending(false);
    }
  }

  function close() {
    setOpen(false);
    setResult("");
    setFailed(false);
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={t("driverSosOpen")}
        className="fixed bottom-24 right-4 z-40 flex h-14 w-14 items-center justify-center rounded-full bg-red-700 text-lg font-black text-white shadow-xl shadow-red-900/30 ring-4 ring-white hover:bg-red-800 md:bottom-6 cursor-pointer"
      >
        SOS
      </button>

      {open && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-4 sm:items-center">
          <div role="dialog" aria-modal="true" aria-label={t("driverSosTitle")} className="w-full max-w-md rounded-3xl bg-white p-5 shadow-2xl">
            <h2 className="text-lg font-black text-red-800">🆘 {t("driverSosTitle")}</h2>
            <p className="mt-1 text-sm text-slate-600">{t("driverSosBody")}</p>

            <EmergencyCallButtons className="mt-4" />

            {result ? (
              <p role="status" className="mt-4 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700">{result}</p>
            ) : (
              <>
                <label className="mt-4 block text-xs font-bold text-slate-700" htmlFor="driver-sos-note">{t("driverSosNote")}</label>
                <textarea
                  id="driver-sos-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} rows={2}
                  className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-slate-400"
                />
                {failed && <p role="alert" className="mt-2 text-xs text-red-700">{t("actionFailed")}</p>}
              </>
            )}

            <div className="mt-4 flex gap-2">
              {!result && (
                <button
                  type="button" onClick={send} disabled={sending}
                  className="flex-1 rounded-xl bg-red-700 px-4 py-3 text-sm font-black text-white hover:bg-red-800 disabled:opacity-60 cursor-pointer"
                >
                  {sending ? t("driverSosSending") : t("driverSosSend")}
                </button>
              )}
              <button type="button" onClick={close} className="rounded-xl border border-slate-200 px-4 py-3 text-sm font-bold text-slate-700 hover:bg-slate-50 cursor-pointer">
                {result ? t("driverSosDone") : t("driverSosCancel")}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
