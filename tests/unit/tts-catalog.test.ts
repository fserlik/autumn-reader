import { expect, test } from "vitest";
import { knownVoices, packageForVoice, ttsEngines, ttsPackages } from "../../src/services/tts";
import { formatModelBytes } from "../../src/services/tts/catalog";

test("legacy package registry remains valid for already-installed models", () => {
  expect(ttsPackages).toHaveLength(5);
  for (const model of ttsPackages) {
    expect(model.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(model.size).toBeGreaterThan(10_000_000);
    expect(model).not.toHaveProperty("url");
  }
  expect(knownVoices.some(voice => voice.locale.startsWith("es"))).toBe(true);
  expect(knownVoices.every(voice => packageForVoice(voice).engine === voice.engine)).toBe(true);
});

test("all three engines implement the common capability contract", () => {
  expect(Object.keys(ttsEngines)).toEqual(["system", "piper", "kokoro"]);
  expect(ttsEngines.system.capabilities).toMatchObject({ rate: true, pitch: true, downloadableVoices: false });
  expect(ttsEngines.piper.capabilities).toMatchObject({ rate: true, pitch: false, downloadableVoices: false });
  expect(ttsEngines.kokoro.capabilities).toMatchObject({ rate: true, pitch: false, downloadableVoices: false });
});

test("TTS package sizes use decimal megabytes in each supported locale", () => {
  expect(formatModelBytes(19_300_000, "en")).toBe("19.3 MB");
  expect(formatModelBytes(19_300_000, "es")).toBe("19,3 MB");
  expect(formatModelBytes(19_300_000, "it")).toBe("19,3 MB");
  expect(formatModelBytes(19_300_000, "fr")).toBe("19,3 Mo");
  expect(formatModelBytes(20_237_516, "en")).toBe("20 MB");
  expect(formatModelBytes(20_971_520, "en")).toBe("21 MB");
});
