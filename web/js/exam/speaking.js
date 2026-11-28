// Speaking practice: timed parts with recordings you can listen back to.
import { h, icon, clock, TRACK_NAMES, toast } from "../util.js";
import { getSettings, saveAttempt, saveWarning, uploadRecording } from "../api.js";
import { pageStack } from "./pages.js";

const PART_INFO = {
  1: { title: "Part 1 · Introduction and interview", minutes: 5, note: "Answer the examiner's questions about familiar topics. Aim for two or three sentences each." },
  2: { title: "Part 2 · Long turn", minutes: 2, note: "You have one minute to prepare. Then talk for up to two minutes. You'll be stopped at two minutes." },
  3: { title: "Part 3 · Discussion", minutes: 5, note: "Discuss more abstract ideas linked to Part 2. Give reasons and examples." },
};

export class SpeakingSession {
  constructor({ root, test, onExit, onSubmitted, mock = null }) {
    this.root = root;
    this.test = test;
    this.data = test.speaking;
    this.onExit = onExit;
    this.onSubmitted = onSubmitted;
    this.mock = mock;
    this.settings = getSettings();
    this.recordings = [];
    this.notes = "";
    this.startedAt = null;
    this.elapsed = 0;
    this.stream = null;
    this.recorder = null;
    this.interval = null;
    this.baseName = `${test.book}-${test.id}-${Date.now().toString(36)}`;
  }

  mount() {
    this.root.hidden = false;
    this.root.dataset.size = this.settings.examTextSize ?? "standard";
    if (this.settings.examContrast && this.settings.examContrast !== "standard") this.root.dataset.contrast = this.settings.examContrast;
    else delete this.root.dataset.contrast;
    document.body.classList.add("exam-open");
    this.renderIntro();
  }

  destroy() {
    clearInterval(this.interval);
    this.stopRecording();
    this.stream?.getTracks().forEach(track => track.stop());
    document.body.classList.remove("exam-open");
    this.root.hidden = true;
    this.root.replaceChildren();
  }

  header(label) {
    const candidate = [this.settings.candidateName || "Candidate", this.settings.candidateNumber].filter(Boolean).join(" · ");
    this.clockLabel = h("span", { text: label });
    const exit = h("button", { class: "x-tool", type: "button" }, icon("x"), h("span", { text: "Exit" }));
    exit.addEventListener("click", () => {
      if (this.startedAt && !window.confirm("Leave Speaking practice? Recordings from this session will be lost.")) return;
      this.destroy();
      this.onExit?.();
    });
    return h("header", { class: "x-header" },
      h("span", { class: "x-logo" }, "IELTS"),
      h("span", { class: "x-candidate" }, icon("user"), h("span", { text: candidate })),
      h("span", { class: "x-timer", style: { cursor: "default" } }, icon("clock"), this.clockLabel),
      h("div", { class: "x-tools" }, exit));
  }

  layout(banner, ...content) {
    this.root.replaceChildren(this.header(this.startedAt ? clock(this.elapsed) : "Speaking test"),
      banner ?? h("div"), h("div", { class: "x-body" }, h("div", { class: "x-scroll" }, h("div", { class: "x-speaking" }, ...content))), h("div"));
  }

  renderIntro() {
    const level = h("progress", { max: "1", value: "0", style: { width: "220px" } });
    const status = h("span", { text: "Microphone not checked yet." });
    const check = h("button", { class: "x-btn x-btn-secondary", type: "button" }, icon("speaking"), "Check microphone");
    check.addEventListener("click", async () => {
      try {
        await this.ensureStream();
        status.textContent = "Microphone ready. Say something to see the level move.";
        this.meter(level);
      } catch {
        status.textContent = "No microphone access. You can still practise with the timers, without recordings.";
      }
    });
    const start = h("button", { class: "x-btn", type: "button" }, icon("play"), "Start Part 1");
    start.addEventListener("click", () => this.part(1));
    const back = h("button", { class: "x-btn x-btn-secondary", type: "button", text: "Back" });
    back.addEventListener("click", () => {
      this.destroy();
      this.onExit?.();
    });
    this.root.replaceChildren(this.header("Speaking test"), h("div", { class: "x-body", style: { gridRow: "2 / 4" } },
      h("div", { class: "x-intro" }, h("div", { class: "x-intro-card" },
        this.mock ? h("p", { class: "x-sub", text: `Full mock test · module ${this.mock.step} of ${this.mock.total}` }) : null,
        h("h1", { text: "Speaking" }),
        h("p", { class: "x-sub", text: `${this.test.bookTitle} · ${this.test.title} · ${TRACK_NAMES[this.test.track] ?? ""}` }),
        h("h2", { text: "Time" }), h("p", { text: "11 to 14 minutes in three parts." }),
        h("h2", { text: "How this practice works" }),
        h("ul", {}, Object.values(PART_INFO).map(info => h("li", {}, h("b", { text: info.title.split(" · ")[0] }), ` · ${info.note}`)),
          h("li", { text: "Each part is recorded so you can listen back and mark yourself against the four criteria." })),
        h("h2", { text: "Microphone" }),
        h("div", { class: "x-intro-actions", style: { marginTop: "4px" } }, check, level, status),
        h("div", { class: "x-intro-actions" }, start, back)))), h("div"));
  }

  async ensureStream() {
    if (this.stream) return this.stream;
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    return this.stream;
  }

  meter(progress) {
    if (!this.stream) return;
    const context = new AudioContext();
    const analyser = context.createAnalyser();
    context.createMediaStreamSource(this.stream).connect(analyser);
    const data = new Uint8Array(analyser.fftSize);
    const draw = () => {
      if (!progress.isConnected) {
        context.close();
        return;
      }
      analyser.getByteTimeDomainData(data);
      let peak = 0;
      for (const value of data) peak = Math.max(peak, Math.abs(value - 128) / 128);
      progress.value = Math.min(1, peak * 2.2);
      requestAnimationFrame(draw);
    };
    draw();
  }

  async startRecording(part) {
    try {
      await this.ensureStream();
    } catch {
      return false;
    }
    const type = ["audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/webm"].find(candidate => MediaRecorder.isTypeSupported(candidate));
    const chunks = [];
    this.recorder = new MediaRecorder(this.stream, type ? { mimeType: type } : undefined);
    this.recorder.addEventListener("dataavailable", event => event.data.size && chunks.push(event.data));
    const done = new Promise(resolve => this.recorder.addEventListener("stop", () => resolve(new Blob(chunks, { type: this.recorder.mimeType || "audio/webm" }))));
    this.recorder.start(1000);
    this.currentRecording = { part, done, started: performance.now() };
    return true;
  }

  async stopRecording() {
    if (!this.recorder || this.recorder.state === "inactive") return;
    const current = this.currentRecording;
    this.recorder.stop();
    const blob = await current.done;
    const seconds = Math.round((performance.now() - current.started) / 1000);
    const extension = blob.type.includes("ogg") ? "ogg" : "webm";
    const name = `${this.baseName}-part${current.part}.${extension}`;
    try {
      await uploadRecording(name, blob);
      this.recordings.push({ part: current.part, file: name, url: `/recordings/${name}`, seconds });
    } catch {
      toast(`The Part ${current.part} recording couldn't be saved.`, "bad");
    }
    this.recorder = null;
  }

  tick(update) {
    clearInterval(this.interval);
    let last = performance.now();
    this.interval = setInterval(() => {
      const now = performance.now();
      this.elapsed += (now - last) / 1000;
      last = now;
      if (this.clockLabel) this.clockLabel.textContent = clock(this.elapsed);
      update?.();
    }, 250);
  }

  /** The printed Speaking page. The questions are read from it: the books' text layers are OCR and too noisy to show. */
  questionPages(title, note) {
    return h("section", { class: "x-stage" }, h("h3", { text: title }), h("p", { class: "x-sub", text: note }),
      pageStack(this.data.pages, { label: "Speaking" }));
  }

  async part(number) {
    this.startedAt ??= new Date().toISOString();
    const info = PART_INFO[number];
    const banner = h("div", { class: "x-banner" }, h("div", {}, h("h2", { text: `Part ${number}` }), h("p", { text: info.note })));
    if (number === 2) {
      await this.partTwo(banner);
      return;
    }
    const recording = await this.startRecording(number);
    const partStart = this.elapsed;
    const countdown = h("div", { class: "x-countdown", text: clock(info.minutes * 60) });
    const next = h("button", { class: "x-btn", type: "button" }, number === 3 ? icon("check") : icon("right"), number === 3 ? "Finish test" : "Next part");
    next.addEventListener("click", async () => {
      next.disabled = true;
      await this.stopRecording();
      if (number === 3) this.finish();
      else this.part(number + 1);
    });
    this.layout(banner,
      h("div", { class: "x-stage x-stage-bar" },
        h("div", {}, h("h3", { text: info.title }),
          h("p", { class: "x-sub", text: "Suggested time. Keep going until you've answered the questions, then move on." })),
        h("div", { class: "x-stage-clock" }, countdown, recording ? h("span", { class: "x-rec", text: "Recording" }) : h("span", { class: "x-sub", text: "Not recording (no microphone)" })),
        next),
      this.questionPages(`Part ${number} questions`, `Part ${number} is on the page below, as printed in the book.`));
    this.tick(() => {
      const left = info.minutes * 60 - (this.elapsed - partStart);
      countdown.textContent = left >= 0 ? clock(left) : `+${clock(-left)}`;
    });
  }

  async partTwo(banner) {
    const info = PART_INFO[2];
    const notes = h("textarea", { class: "x-notes", placeholder: "Make notes here during your minute of preparation.", "aria-label": "Notes" });
    notes.addEventListener("input", () => { this.notes = notes.value; });
    const countdown = h("div", { class: "x-countdown", text: "1:00" });
    const phase = h("p", { class: "x-sub", text: "Preparation: one minute" });
    const action = h("button", { class: "x-btn", type: "button" }, icon("speaking"), "Start speaking now");
    let stage = "prepare";
    let stageStart = this.elapsed;
    const talk = async () => {
      if (stage !== "prepare") return;
      stage = "talk";
      stageStart = this.elapsed;
      phase.textContent = "Talk for up to two minutes";
      action.replaceChildren(icon("right"), "Next part");
      const recording = await this.startRecording(2);
      if (recording) phase.after(h("span", { class: "x-rec", text: "Recording" }));
    };
    action.addEventListener("click", async () => {
      if (stage === "prepare") talk();
      else {
        action.disabled = true;
        await this.stopRecording();
        this.part(3);
      }
    });
    this.layout(banner,
      h("div", { class: "x-stage x-stage-bar" },
        h("div", {}, h("h3", { text: info.title }), phase),
        h("div", { class: "x-stage-clock" }, countdown),
        action),
      h("div", { class: "x-cue-layout" },
        this.questionPages("Cue card", "The Part 2 card is on the page, as printed in the book."),
        h("div", { class: "x-cue-side" }, h("h3", { text: "Your notes" }), notes)));
    this.tick(async () => {
      const limit = stage === "prepare" ? 60 : 120;
      const left = limit - (this.elapsed - stageStart);
      countdown.textContent = clock(Math.max(0, left));
      if (left <= 0 && stage === "prepare") talk();
      else if (left <= 0 && stage === "talk") {
        stage = "stopped";
        phase.textContent = "Thank you. That's the end of Part 2.";
        await this.stopRecording();
      }
    });
  }

  async finish() {
    clearInterval(this.interval);
    const attempt = {
      kind: "test", skill: "speaking", book: this.test.book, test: this.test.id, bookTitle: this.test.bookTitle,
      testTitle: this.test.title, title: `${this.test.bookTitle} · ${this.test.title}`, track: this.test.track, mode: "practice",
      startedAt: this.startedAt, finishedAt: new Date().toISOString(), durationSec: Math.round(this.elapsed), timeLimitSec: 14 * 60,
      speaking: { recordings: this.recordings, notes: this.notes, scores: {} }, score: { band: null },
      reflection: "", nextStep: "",
    };
    if (this.mock) attempt.mock = { id: this.mock.id, step: this.mock.step };
    const result = await saveAttempt(attempt);
    const warning = saveWarning(result);
    if (warning) toast(warning, "bad", 7000);
    else toast("Speaking practice saved. Listen back and mark yourself.", "good");
    this.destroy();
    this.onSubmitted?.(result.attempt);
  }
}
