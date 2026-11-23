import { afterEach, expect, test, vi } from "vitest";
import { loadBookTtsPreferences, loadTtsPreferences, saveTtsPreferences } from "../../src/services/tts/preferences";

function withStoredPreferences(values: Record<string, string>, run: () => void): void {
  const storage = {
    getItem: (key: string) => values[key] ?? null,
    setItem: (key: string, value: string) => { values[key] = value; },
    removeItem: (key: string) => { delete values[key]; },
    clear: () => { for (const key of Object.keys(values)) delete values[key]; },
    key: (index: number) => Object.keys(values)[index] ?? null,
    get length() { return Object.keys(values).length; },
  };
  vi.stubGlobal("localStorage", storage);
  run();
}

afterEach(() => vi.unstubAllGlobals());

test("legacy cloud voice preferences fall back to Native while preserving per-book speed and pitch", () => {
  withStoredPreferences({
    "autumn-tts-preferences-v2": JSON.stringify({ engine: "cloud", voices: {} }),
    "autumn-tts-book:owner:book": JSON.stringify({ rate: 1.4, pitch: 1.2, voiceId: "cloud:Lucia:es-ES" }),
  }, () => {
    expect(loadTtsPreferences().engine).toBe("system");
    expect(loadBookTtsPreferences("owner", "book")).toEqual({ rate: 1.4, pitch: 1.2, voiceId: "" });
  });
});

test("new users start on Native TTS without Piper or Kokoro preferences", () => {
  withStoredPreferences({}, () => {
    expect(loadTtsPreferences()).toEqual({ engine: "system", voices: { system: "", piper: "", kokoro: "" }, rate: 1, volume: 1 });
  });
});

test("Android migrates a previously active Sherpa engine to Native without losing voice choices", () => {
  vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (Linux; Android 15)" });
  withStoredPreferences({
    "autumn-tts-preferences-v2": JSON.stringify({ engine: "kokoro", voices: { system: "native-es", piper: "piper-es", kokoro: "kokoro-es" } }),
  }, () => {
    expect(loadTtsPreferences()).toEqual({ engine: "system", voices: { system: "native-es", piper: "piper-es", kokoro: "kokoro-es" }, rate: 1, volume: 1 });
  });
});

test("TTS speed and volume persist globally and provide defaults to books without saved overrides", () => {
  withStoredPreferences({}, () => {
    const saved = saveTtsPreferences({ ...loadTtsPreferences(), rate: 1.4, volume: 0.35 });
    expect(saved.rate).toBe(1.4);
    expect(saved.volume).toBe(0.35);
    expect(loadBookTtsPreferences("owner", "new-book")).toEqual({ rate: 1.4, pitch: 1, voiceId: "" });
  });
});

test("invalid global speed and volume fall back safely without changing saved book preferences", () => {
  withStoredPreferences({
    "autumn-tts-preferences-v2": JSON.stringify({ engine: "system", voices: {}, rate: 4, volume: -2 }),
    "autumn-tts-book:owner:book": JSON.stringify({ rate: 1.7, pitch: 1.1, voiceId: "local" }),
  }, () => {
    expect(loadTtsPreferences().rate).toBe(1);
    expect(loadTtsPreferences().volume).toBe(1);
    expect(loadBookTtsPreferences("owner", "book")).toEqual({ rate: 1.7, pitch: 1.1, voiceId: "local" });
  });
});
