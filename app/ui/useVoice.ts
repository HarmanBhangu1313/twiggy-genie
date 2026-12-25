'use client';

import { useEffect, useRef, useState } from 'react';
import { listenProblem } from './speech';

// The browser's own speech recognition. TypeScript has no types for it yet.
interface Recognition {
  lang: string; interimResults: boolean; start(): void; stop(): void; abort(): void;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null; onend: (() => void) | null;
}
type RecognitionClass = new () => Recognition;
const recognitionClass = () => {
  const w = window as unknown as { SpeechRecognition?: RecognitionClass; webkitSpeechRecognition?: RecognitionClass };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
};

/** Listening starts only when the user taps the microphone, never by itself. */
export function useVoice({ onWords, onDone }: { onWords: (text: string) => void; onDone: (text: string) => void }) {
  const [supported, setSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const [problem, setProblem] = useState('');
  const active = useRef<Recognition | null>(null);
  const handlers = useRef({ onWords, onDone });
  useEffect(() => { handlers.current = { onWords, onDone }; });
  useEffect(() => {
    setSupported(!!recognitionClass());
    return () => { active.current?.abort(); window.speechSynthesis?.cancel(); };
  }, []);

  const quiet = () => window.speechSynthesis?.cancel();

  function listen() {
    if (active.current) return active.current.stop();
    quiet(); // otherwise the microphone hears Genie
    // Safari allows speech later only if some was started by a tap.
    window.speechSynthesis?.speak(new SpeechSynthesisUtterance(''));
    const recognition = new (recognitionClass()!)();
    let heard = '';
    let failed = false;
    recognition.lang = 'en-IN';
    recognition.interimResults = true;
    recognition.onresult = (e) => { heard = Array.from(e.results, (r) => r[0]!.transcript).join(' ').replace(/\s+/g, ' ').trim(); handlers.current.onWords(heard); };
    recognition.onerror = (e) => { failed = true; setProblem(listenProblem(e.error)); };
    recognition.onend = () => {
      active.current = null;
      setListening(false);
      if (heard && !failed) handlers.current.onDone(heard);
      else if (!heard && !failed) setProblem(listenProblem('no-speech'));
    };
    setProblem('');
    try { recognition.start(); active.current = recognition; setListening(true); } catch { setProblem(listenProblem('')); }
  }

  function speak(text: string) {
    if (!text || !window.speechSynthesis) return;
    quiet();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = /[\u0900-\u097F]/.test(text) ? 'hi-IN' : 'en-IN';
    window.speechSynthesis.speak(utterance);
  }

  return { supported, listening, problem, listen, speak, quiet, cancel: () => { active.current?.abort(); setProblem(''); } };
}
