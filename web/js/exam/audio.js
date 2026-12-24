// Plays a Listening test's recording and tracks the current part.
import { libraryUrl } from "../api.js";

export class ListeningAudio {
  constructor(parts, { onPart, onTime, onEnded, onError } = {}) {
    this.parts = parts.filter(part => part.audio?.src);
    this.durations = this.parts.map(part => part.audio.duration ?? 0);
    this.merged = this.parts.length > 0 && this.parts.every(({ audio }) =>
      audio.src === this.parts[0].audio.src && Number.isFinite(audio.start));
    this.index = 0;
    this.element = new Audio();
    this.element.preload = "auto";
    this.next = new Audio();
    this.next.preload = "auto";
    this.handlers = { onPart, onTime, onEnded, onError };
    this.finished = false;
    this.element.addEventListener("timeupdate", () => {
      const position = this.position();
      if (this.merged && this.element.src) {
        const index = this.partAt(position);
        if (index !== this.index) this.load(index);
      }
      this.handlers.onTime?.(position);
    });
    this.element.addEventListener("ended", () => this.advance());
    this.element.addEventListener("error", () => {
      if (this.element.src) this.handlers.onError?.(this.parts[this.index]);
    });
  }

  get available() {
    return this.parts.length > 0;
  }

  get total() {
    if (this.merged) {
      const last = this.parts.length - 1;
      return this.partStart(last) + this.durations[last];
    }
    return this.durations.reduce((a, b) => a + b, 0);
  }

  /** Seconds into the whole recording. */
  position() {
    if (this.finished) return this.total;
    const time = this.element.currentTime || 0;
    return this.merged ? time : this.partStart(this.index) + time;
  }

  partStart(index) {
    if (this.merged && this.parts[index]) return this.parts[index].audio.start;
    return this.durations.slice(0, index).reduce((a, b) => a + b, 0);
  }

  partAt(seconds) {
    let index = 0;
    while (index < this.durations.length - 1 && seconds >= this.partStart(index + 1)) index += 1;
    return index;
  }

  load(index) {
    this.index = index;
    if (!this.merged || !this.element.src) this.element.src = libraryUrl(this.parts[index].audio.src);
    if (!this.merged && this.parts[index + 1]) this.next.src = libraryUrl(this.parts[index + 1].audio.src);
    this.handlers.onPart?.(this.parts[index].number, index);
  }

  /** Load the recording at a position across all four parts, so that it starts as soon as it is played. */
  prepare(seconds) {
    const position = Math.min(this.total, Math.max(0, seconds));
    const index = this.partAt(position);
    if (this.element.error) this.element.removeAttribute("src");
    if (index !== this.index || !this.element.src) this.load(index);
    const offset = this.merged ? position : position - this.partStart(index);
    if (this.element.currentTime !== offset) this.element.currentTime = offset;
  }

  /** Start or resume at the saved position. */
  async play(seconds = this.position()) {
    clearTimeout(this.nextTimer);
    this.finished = false;
    this.prepare(seconds);
    await this.element.play();
  }

  pause() {
    clearTimeout(this.nextTimer);
    this.element.pause();
  }

  get paused() {
    return this.element.paused;
  }

  setVolume(value) {
    this.element.volume = Math.min(1, Math.max(0, value));
  }

  advance() {
    if (!this.merged && this.index + 1 < this.parts.length) {
      this.load(this.index + 1);
      // A short pause between recordings, as between parts of the real test.
      this.nextTimer = setTimeout(() => this.element.play().catch(error => this.handlers.onError?.(this.parts[this.index], error)), 600);
    } else {
      this.finished = true;
      this.handlers.onEnded?.();
    }
  }

  destroy() {
    this.pause();
    this.handlers = {};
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
