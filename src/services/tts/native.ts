import { Channel, invoke, isTauri } from "@tauri-apps/api/core";
import type { CatalogVoice, InstalledPackage, SynthesizedAudio, TtsDownloadProgress, TtsRuntimeStatus, VoiceImportInspection, VoiceImportRequest } from "./types";

export type TtsDiagnosticEvent = "engine_selected" | "playback_started" | "playback_paused" | "playback_resumed" | "playback_stopped" | "playback_error" | "synthesis_failed" | "download_cancelled";

export function supportsLocalNeuralTts(): boolean {
  if (!isTauri() || typeof navigator === "undefined") return false;
  return /\bWindows\b/i.test(navigator.userAgent);
}

export function logTtsDiagnostic(event: TtsDiagnosticEvent, engine: "system" | "piper" | "kokoro", code?: string): void {
  if (!supportsLocalNeuralTts()) return;
  const safeCode = code?.match(/^[A-Za-z0-9_:-]{1,64}$/)?.[0];
  void invoke("local_tts_log_event", { event, engine, code: safeCode }).catch(() => undefined);
}

export async function runtimeStatus(): Promise<TtsRuntimeStatus> {
  if (!supportsLocalNeuralTts()) return { available: false, version: "", platform: "web", architecture: "", supportsPiper: false, supportsKokoro: false, runtimeInstalled: false, runtimeBytes: 0, runtimeDownloadBytes: 0, memoryMb: undefined };
  return invoke<TtsRuntimeStatus>("local_tts_runtime_status");
}

export async function installedPackages(): Promise<InstalledPackage[]> {
  if (!supportsLocalNeuralTts()) return [];
  return invoke<InstalledPackage[]>("local_tts_installed");
}

export async function downloadPackage(packageId: string, onProgress: (progress: TtsDownloadProgress) => void): Promise<void> {
  const channel = new Channel<TtsDownloadProgress>();
  channel.onmessage = onProgress;
  await invoke("local_tts_download", { packageId, onProgress: channel });
}
export async function cancelPackageDownload(): Promise<void> {
  if (supportsLocalNeuralTts()) await invoke("local_tts_cancel_download");
}

export async function importedVoices(): Promise<CatalogVoice[]> {
  if (!supportsLocalNeuralTts()) return [];
  return invoke<CatalogVoice[]>("local_tts_imported_voices");
}

export async function importVoice(request: VoiceImportRequest): Promise<CatalogVoice> {
  return invoke<CatalogVoice>("local_tts_import", { request });
}
export async function inspectVoiceImport(sourcePath: string): Promise<VoiceImportInspection> {
  return invoke<VoiceImportInspection>("local_tts_inspect_import", { sourcePath });
}

export async function removePackage(packageId: string): Promise<void> { await invoke("local_tts_remove", { packageId }); }
export async function removeImportedVoice(voiceId: string): Promise<void> { await invoke("local_tts_remove_voice", { voiceId }); }
export async function synthesizeLocal(voiceId: string, text: string, rate: number): Promise<SynthesizedAudio> {
  return invoke<SynthesizedAudio>("local_tts_synthesize", { voiceId, text, rate });
}
export async function cancelLocalSynthesis(): Promise<void> { if (supportsLocalNeuralTts()) await invoke("local_tts_cancel_synthesis"); }
export function synthesizedAudioUrl(audio: SynthesizedAudio): string { return `data:${audio.mimeType};base64,${audio.dataBase64}`; }
