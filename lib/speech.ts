"use client";
import { useCallback, useEffect, useRef, useState } from "react";

// Browser speech APIs: no key, works on Chrome (Android + desktop) and Safari.
type SRResult = { isFinal: boolean; 0: { transcript: string } };
type SREvent = { resultIndex: number; results: ArrayLike<SRResult> };
type SR = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((e: SREvent) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};

function getSR(): (new () => SR) | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: new () => SR; webkitSpeechRecognition?: new () => SR };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export function useListener() {
  const [listening, setListening] = useState(false);
  const [live, setLive] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [supported, setSupported] = useState(true);
  const recRef = useRef<SR | null>(null);

  useEffect(() => setSupported(!!getSR()), []);

  const start = useCallback((onDone: (text: string) => void) => {
    const Ctor = getSR();
    if (!Ctor) {
      setSupported(false);
      return;
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.cancel();
    const rec = new Ctor();
    rec.lang = "hi-IN";
    rec.continuous = true;
    rec.interimResults = true;
    let finalText = "";
    let latest = "";
    rec.onresult = (e) => {
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) finalText += r[0].transcript + " ";
        else interim += r[0].transcript;
      }
      latest = (finalText + interim).trim();
      setLive(latest);
    };
    rec.onerror = (e) => {
      if (e.error === "not-allowed" || e.error === "service-not-allowed") setError("माइक की अनुमति नहीं मिली। नीचे टाइप करें। (Microphone blocked: type below.)");
      else if (e.error !== "no-speech" && e.error !== "aborted") setError(`Speech error: ${e.error}`);
    };
    rec.onend = () => {
      setListening(false);
      recRef.current = null;
      const text = (finalText.trim() || latest).trim();
      if (text) onDone(text);
    };
    setError(null);
    setLive("");
    recRef.current = rec;
    rec.start();
    setListening(true);
  }, []);

  const stop = useCallback(() => recRef.current?.stop(), []);
  const cancel = useCallback(() => {
    const r = recRef.current;
    if (r) {
      r.onend = null;
      r.abort();
    }
    recRef.current = null;
    setListening(false);
  }, []);

  return { listening, live, error, supported, start, stop, cancel, setLive };
}

export function speak(text: string, onEnd?: () => void) {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) {
    onEnd?.();
    return;
  }
  const synth = window.speechSynthesis;
  synth.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = "hi-IN";
  const voice = synth.getVoices().find((v) => v.lang === "hi-IN") ?? synth.getVoices().find((v) => v.lang.startsWith("hi"));
  if (voice) u.voice = voice;
  u.rate = 0.95;
  let done = false;
  const finish = () => {
    if (!done) {
      done = true;
      onEnd?.();
    }
  };
  u.onend = finish;
  u.onerror = finish;
  synth.speak(u);
}

export function stopSpeaking() {
  if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.cancel();
}
