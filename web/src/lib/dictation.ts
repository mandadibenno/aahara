// Speech to text in the browser (Chrome/Edge/Safari). Nothing is recorded or uploaded by this: the
// browser's own speech service turns what you say into text, and you see the text before anything is saved.
type SpeechRec = {
  lang: string; interimResults: boolean; continuous: boolean; start(): void; stop(): void;
  onresult: ((e: { results: ArrayLike<{ 0: { transcript: string } }> }) => void) | null;
  onend: (() => void) | null; onerror: (() => void) | null;
};

export function dictationSupported(): boolean {
  const W = window as unknown as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown };
  return !!(W.SpeechRecognition ?? W.webkitSpeechRecognition);
}

/** Listens once and resolves with what was said ("" if nothing). Call the returned stop() to end early. */
export function dictate(onText: (text: string) => void, onEnd: () => void): (() => void) | null {
  const W = window as unknown as { SpeechRecognition?: new () => SpeechRec; webkitSpeechRecognition?: new () => SpeechRec };
  const Ctor = W.SpeechRecognition ?? W.webkitSpeechRecognition;
  if (!Ctor) return null;
  const rec = new Ctor();
  rec.lang = "en-IN";
  rec.interimResults = false;
  rec.continuous = false;
  rec.onresult = (e) => onText(Array.from(e.results).map((r) => r[0].transcript).join(" ").trim());
  rec.onend = onEnd;
  rec.onerror = onEnd;
  rec.start();
  return () => rec.stop();
}
