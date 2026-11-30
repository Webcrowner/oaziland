"use client";
import { useSyncExternalStore } from "react";

/**
 * Install-the-app state shared by the pop-up and the footer button.
 *
 * Chrome, Edge and Samsung Internet fire `beforeinstallprompt` once; the event is kept so the page can show its own
 * install button and trigger the browser's install dialog later. iPhones and iPads (Safari) have no such event: the
 * only way is Share > Add to Home Screen, so we detect iOS and show those steps instead.
 */
export interface InstallState {
  /** The browser is ready to show its native install dialog. */
  canPrompt: boolean;
  /** Already running as an installed app (or was just installed). */
  installed: boolean;
  /** iPhone/iPad Safari: install is manual, so show the steps. */
  ios: boolean;
}

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

const SERVER_STATE: InstallState = { canPrompt: false, installed: false, ios: false };
const DISMISS_KEY = "oaziland_install_dismissed_until";
const DISMISS_DAYS = 14;

let deferred: BeforeInstallPromptEvent | null = null;
let state: InstallState = SERVER_STATE;
let started = false;
const listeners = new Set<() => void>();

function publish(next: Partial<InstallState>) {
  state = { ...state, ...next };
  listeners.forEach((listener) => listener());
}

function runningAsApp(): boolean {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

function start() {
  if (started || typeof window === "undefined") return;
  started = true;
  const ua = navigator.userAgent;
  const ios = /iPad|iPhone|iPod/.test(ua) || (ua.includes("Mac") && navigator.maxTouchPoints > 1);
  state = { canPrompt: false, installed: runningAsApp(), ios };
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    deferred = event as BeforeInstallPromptEvent;
    publish({ canPrompt: true });
  });
  window.addEventListener("appinstalled", () => {
    deferred = null;
    publish({ canPrompt: false, installed: true });
  });
}

if (typeof window !== "undefined") start();

function subscribe(listener: () => void) {
  start();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useInstallState(): InstallState {
  return useSyncExternalStore(subscribe, () => state, () => SERVER_STATE);
}

/** Opens the browser's install dialog. Returns "unavailable" when the browser offers none (show the steps instead). */
export async function promptInstall(): Promise<"accepted" | "dismissed" | "unavailable"> {
  if (!deferred) return "unavailable";
  const event = deferred;
  deferred = null;
  publish({ canPrompt: false });
  await event.prompt();
  const { outcome } = await event.userChoice;
  if (outcome === "accepted") publish({ installed: true });
  return outcome;
}

export function installPopupSnoozed(): boolean {
  try {
    return Number(localStorage.getItem(DISMISS_KEY) ?? 0) > Date.now();
  } catch {
    return false;
  }
}

export function snoozeInstallPopup() {
  try {
    localStorage.setItem(DISMISS_KEY, String(Date.now() + DISMISS_DAYS * 24 * 60 * 60 * 1000));
  } catch {
    // Storage can be blocked; the pop-up then simply shows again next visit.
  }
}
