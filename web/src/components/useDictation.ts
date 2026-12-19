import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

type Recognition = {
  continuous: boolean;
  interimResults: boolean;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
};

function recognitionApi(): (new () => Recognition) | undefined {
  return (globalThis as any).SpeechRecognition ?? (globalThis as any).webkitSpeechRecognition;
}

export const canDictate = !!recognitionApi();

export function formatElapsed(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

export function joinTranscript(base: string, segments: string[]) {
  const spoken = segments.join(" ").replace(/\s+/g, " ").trim();
  if (!spoken) return base;
  if (!base || /\s$/.test(base)) return base + spoken;
  return `${base} ${spoken}`;
}

function reportError(error: string) {
  if (error === "no-speech" || error === "aborted") return;
  if (error === "not-allowed" || error === "service-not-allowed") toast.error("Microphone access is blocked", { id: "dictation", description: "Allow the microphone for this site to dictate." });
  else if (error === "audio-capture") toast.warning("No microphone found", { id: "dictation" });
  else toast.error("Dictation stopped", { id: "dictation", description: error });
}

export function useDictation(onText: (text: string) => void) {
  const active = useRef<Recognition | null>(null);
  const timer = useRef<ReturnType<typeof setInterval>>(undefined);
  const [listening, setListening] = useState(false);
  const [seconds, setSeconds] = useState(0);

  function finish() {
    clearInterval(timer.current);
    setListening(false);
  }

  function start(base: string) {
    const Api = recognitionApi();
    if (!Api || active.current) return;
    const rec = new Api();
    rec.continuous = true;
    rec.interimResults = true;
    rec.onresult = (e) => onText(joinTranscript(base, Array.from(e.results, (r) => r[0]!.transcript)));
    rec.onerror = (e) => reportError(e.error);
    rec.onend = () => {
      active.current = null;
      finish();
    };
    active.current = rec;
    setSeconds(0);
    setListening(true);
    timer.current = setInterval(() => setSeconds((s) => s + 1), 1000);
    rec.start();
  }

  function stop() {
    active.current?.stop();
    finish();
  }

  function abort() {
    const rec = active.current;
    if (!rec) return;
    rec.onresult = rec.onerror = rec.onend = null;
    rec.abort();
    active.current = null;
    finish();
  }

  useEffect(() => abort, []);

  return { listening, elapsed: formatElapsed(seconds), start, stop, abort };
}
