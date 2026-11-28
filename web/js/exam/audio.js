// Plays a Listening test's part recordings back to back, as one continuous recording.
import { libraryUrl } from "../api.js";

export class ListeningAudio {
  constructor(parts, { onPart, onTime, onEnded, onError } = {}) {
    this.parts = parts.filter(part => part.audio?.src);
    this.durations = this.parts.map(part => part.audio.duration ?? 0);
    this.index = 0;
    this.element = new Audio();
    this.element.preload = "auto";
    this.next = new Audio();
    this.next.preload = "auto";
    this.handlers = { onPart, onTime, onEnded, onError };
    this.finished = false;
    this.element.addEventListener("timeupdate", () => this.handlers.onTime?.(this.position()));
    this.element.addEventListener("ended", () => this.advance());
    this.element.addEventListener("error", () => {
      if (this.element.src) this.handlers.onError?.(this.parts[this.index]);
    });
  }

  get available() {
    return this.parts.length > 0;
  }

  get total() {
    return this.durations.reduce((a, b) => a + b, 0);
  }

  /** Seconds into the whole recording. */
  position() {
    const before = this.durations.slice(0, this.index).reduce((a, b) => a + b, 0);
    return this.finished ? this.total : before + (this.element.currentTime || 0);
  }

  partStart(index) {
    return this.durations.slice(0, index).reduce((a, b) => a + b, 0);
  }

  load(index) {
    this.index = index;
    this.element.src = libraryUrl(this.parts[index].audio.src);
    const following = this.parts[index + 1];
    if (following) this.next.src = libraryUrl(following.audio.src);
    this.handlers.onPart?.(this.parts[index].number, index);
  }

  async play(index = this.index, time = 0) {
    this.finished = false;
    if (index !== this.index || !this.element.src) this.load(index);
    if (time) this.element.currentTime = time;
    await this.element.play();
  }

  /** Jump to a point in the whole recording (practice mode). */
  async seekTotal(seconds) {
    let index = 0;
    while (index < this.durations.length - 1 && seconds >= this.partStart(index + 1)) index += 1;
    const offset = seconds - this.partStart(index);
    const playing = !this.element.paused;
    if (index !== this.index) this.load(index);
    this.element.currentTime = Math.max(0, offset);
    if (playing) await this.element.play();
    this.handlers.onTime?.(this.position());
  }

  pause() {
    this.element.pause();
  }

  get paused() {
    return this.element.paused;
  }

  setVolume(value) {
    this.element.volume = Math.min(1, Math.max(0, value));
  }

  advance() {
    if (this.index + 1 < this.parts.length) {
      this.load(this.index + 1);
      // A short pause between recordings, as between parts of the real test.
      setTimeout(() => this.element.play().catch(error => this.handlers.onError?.(this.parts[this.index], error)), 600);
    } else {
      this.finished = true;
      this.handlers.onEnded?.();
    }
  }

  destroy() {
    this.element.pause();
    this.element.removeAttribute("src");
    this.next.removeAttribute("src");
    this.element.load();
  }
}

/** A short two-tone beep so the candidate can check their headphones. */
export function soundCheck(volume = 0.6) {
  const context = new AudioContext();
  const gain = context.createGain();
  gain.gain.value = 0.15 * volume;
  gain.connect(context.destination);
  [[523.25, 0], [659.25, 0.35]].forEach(([frequency, start]) => {
    const tone = context.createOscillator();
    tone.frequency.value = frequency;
    tone.connect(gain);
    tone.start(context.currentTime + start);
    tone.stop(context.currentTime + start + 0.3);
  });
  setTimeout(() => context.close(), 1200);
}
