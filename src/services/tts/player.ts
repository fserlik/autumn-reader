import { synthesizedAudioUrl } from "./native";
import type { SynthesizedAudio } from "./types";

export interface LocalPlaybackEvents {
  ended(): void;
  error(): void;
  progress?(ratio: number): void;
}

/** Owns exactly one decoded neural-TTS clip and releases it eagerly on stop. */
export class LocalTtsPlayer {
  private audio?: HTMLAudioElement;
  private volume = 1;

  get loaded(): boolean { return Boolean(this.audio); }

  setVolume(value: number): void {
    this.volume = Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 1;
    if (this.audio) this.audio.volume = this.volume;
  }

  async load(audioData: SynthesizedAudio, events: LocalPlaybackEvents, autoplay = true): Promise<void> {
    await this.loadSource(synthesizedAudioUrl(audioData), events, autoplay);
  }

  async loadUrl(url: string, events: LocalPlaybackEvents, autoplay = true): Promise<void> {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:") throw new Error("TTS_AUDIO_URL_INVALID");
    await this.loadSource(parsed.href, events, autoplay);
  }

  private async loadSource(source: string, events: LocalPlaybackEvents, autoplay: boolean): Promise<void> {
    this.stop();
    const audio = new Audio(source);
    this.audio = audio;
    audio.volume = this.volume;
    audio.preload = "auto";
    audio.onended = () => {
      if (this.audio !== audio) return;
      this.audio = undefined;
      events.ended();
    };
    audio.onerror = () => {
      if (this.audio !== audio) return;
      this.audio = undefined;
      events.error();
    };
    audio.ontimeupdate = () => {
      if (this.audio === audio && Number.isFinite(audio.duration) && audio.duration > 0) events.progress?.(audio.currentTime / audio.duration);
    };
    if (autoplay) await audio.play();
  }

  pause(): void { this.audio?.pause(); }
  async resume(): Promise<void> { await this.audio?.play(); }

  stop(): void {
    const audio = this.audio;
    this.audio = undefined;
    if (!audio) return;
    audio.onended = null;
    audio.onerror = null;
    audio.ontimeupdate = null;
    audio.pause();
    audio.removeAttribute("src");
    audio.load();
  }
}
