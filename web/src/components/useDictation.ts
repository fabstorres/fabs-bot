import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

export type Recognition = {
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

interface ControllerDeps {
  create: () => Recognition | null;
  onText: (text: string) => void;
  onListening: (listening: boolean) => void;
  onSeconds: (seconds: number) => void;
  onError: (error: string) => void;
}

export function createDictationController(deps: ControllerDeps) {
  let active: Recognition | null = null;
  let listening = false;
  let seconds = 0;
  let timer: ReturnType<typeof setInterval> | undefined;

  function stopTimer() {
    clearInterval(timer);
    timer = undefined;
    listening = false;
    deps.onListening(false);
  }

  function retire(callAbort: boolean) {
    const rec = active;
    active = null;
    stopTimer();
    if (!rec) return;
    rec.onresult = rec.onerror = rec.onend = null;
    if (callAbort) {
      try {
        rec.abort();
      } catch {}
    }
  }

  return {
    start(base: string) {
      if (listening) return;
      if (active) retire(true);
      const rec = deps.create();
      if (!rec) return;
      rec.continuous = true;
      rec.interimResults = true;
      rec.onresult = (e) => deps.onText(joinTranscript(base, Array.from(e.results, (r) => r[0]!.transcript)));
      rec.onerror = (e) => {
        retire(true);
        deps.onError(e.error);
      };
      rec.onend = () => {
        if (active === rec) active = null;
        stopTimer();
      };
      active = rec;
      listening = true;
      seconds = 0;
      deps.onSeconds(0);
      deps.onListening(true);
      timer = setInterval(() => {
        seconds += 1;
        deps.onSeconds(seconds);
      }, 1000);
      try {
        rec.start();
      } catch (err) {
        retire(false);
        deps.onError(err instanceof Error ? err.message : "Could not start dictation");
      }
    },
    stop() {
      stopTimer();
      try {
        active?.stop();
      } catch {
        retire(false);
      }
    },
    abort() {
      retire(true);
    },
  };
}

export function useDictation(onText: (text: string) => void) {
  const onTextRef = useRef(onText);
  onTextRef.current = onText;
  const [listening, setListening] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const controller = useRef<ReturnType<typeof createDictationController> | null>(null);
  if (!controller.current) {
    controller.current = createDictationController({
      create: () => {
        const Api = recognitionApi();
        return Api ? new Api() : null;
      },
      onText: (t) => onTextRef.current(t),
      onListening: setListening,
      onSeconds: setSeconds,
      onError: reportError,
    });
  }

  useEffect(() => () => controller.current?.abort(), []);

  return {
    listening,
    elapsed: formatElapsed(seconds),
    start: (base: string) => controller.current!.start(base),
    stop: () => controller.current!.stop(),
    abort: () => controller.current!.abort(),
  };
}
