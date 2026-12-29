import { useSyncExternalStore } from "react";
import { create } from "zustand";
import { useStore } from "./store";

const speech = window.speechSynthesis as SpeechSynthesis | undefined;

let last: SpeechSynthesisUtterance | undefined;

export const useReading = create<{ messageId: string | null }>(() => ({ messageId: null }));

function deviceVoice() {
  const voices = speech?.getVoices().filter((v) => v.localService) ?? [];
  const language = navigator.language.split("-")[0]!;
  const familiar = voices.filter((v) => v.lang.startsWith(language));
  return familiar.find((v) => v.default) ?? familiar[0] ?? voices[0];
}

function subscribeVoices(onChange: () => void) {
  speech?.addEventListener("voiceschanged", onChange);
  return () => speech?.removeEventListener("voiceschanged", onChange);
}

export function useCanReadAloud() {
  return useSyncExternalStore(subscribeVoices, () => !!deviceVoice());
}

export function stopReading() {
  last = undefined;
  speech?.cancel();
  useReading.setState({ messageId: null });
}

export function readAloud(messageId: string, lines: string[]) {
  stopReading();
  const voice = deviceVoice();
  if (!speech || !voice) return;
  const utterances = lines.map((line) => Object.assign(new SpeechSynthesisUtterance(line), { voice, lang: voice.lang }));
  const final = utterances.at(-1)!;
  final.onend = final.onerror = () => {
    if (last === final) stopReading();
  };
  last = final;
  utterances.forEach((u) => speech.speak(u));
  useReading.setState({ messageId });
}

useStore.subscribe((s, before) => {
  if (s.openThreadId !== before.openThreadId) stopReading();
});
window.addEventListener("pagehide", stopReading);
speech?.getVoices();
