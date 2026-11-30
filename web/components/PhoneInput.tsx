"use client";
import type { InputHTMLAttributes } from "react";
import { CM_PREFIX, nationalDigits, toE164 } from "@/lib/phone";

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "type" | "pattern" | "maxLength"> & {
  /** The full number ("+237677112233") or "" — the same shape the forms already send to the server. */
  value: string;
  onChange: (value: string) => void;
};

/**
 * A Cameroon phone field with the +237 country code fixed in front, like most mobile-money apps: people type only the
 * 9 digits (pasting "+237 677 11 22 33" works too) and the form gets the canonical "+237677112233" back. `className`
 * styles the whole field (border, padding), so it can replace a plain input without changing its look.
 */
export default function PhoneInput({ value, onChange, className = "", placeholder = "6XX XX XX XX", ...rest }: Props) {
  return (
    <div
      className={`flex items-center gap-2 focus-within:ring-2 focus-within:ring-amber-500/30 ${className}`}
    >
      <span className="shrink-0 select-none border-r border-slate-300 pr-2 font-semibold text-slate-600" aria-hidden="true">
        🇨🇲 {CM_PREFIX}
      </span>
      <input
        {...rest}
        type="tel"
        inputMode="numeric"
        autoComplete={rest.autoComplete ?? "tel-national"}
        pattern="[0-9]{9}"
        title={`${CM_PREFIX} + 9`}
        placeholder={placeholder}
        value={nationalDigits(value)}
        onChange={(e) => onChange(toE164(e.target.value))}
        className="min-w-0 flex-1 border-0 bg-transparent p-0 outline-none focus:outline-none focus:ring-0"
      />
    </div>
  );
}
