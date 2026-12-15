// The exam runner: a full-screen test laid out like the computer-delivered IELTS test player. At
// the top, the header: the test taker, the time left, notifications, Options and Notes. Under it a
// box names the part, then come the questions, and the footer moves between parts and questions.
// Before the test come the screens of the day: confirm your details, a sound check (Listening) and
// the instructions. Select text and right-click it to highlight it or make a note, as in the test.
import { h, icon, clock, words, SKILL_NAMES, readJson, writeJson, toast, download } from "../util.js";
import { getSettings, saveSettings, saveAttempt, saveWarning } from "../api.js";
import { questionsOf, markAnswers, bandFor, isKeyed } from "../marking.js";
import { groupControls, answered } from "./controls.js";
import { pageStack } from "./pages.js";
import { renderPaper, annotate, contextMenu } from "./paper.js";
import { ListeningAudio, soundCheck } from "./audio.js";

const STATE_PREFIX = "ielts.exam.v2";
// The test clock warns when 10 and 5 minutes are left (Reading and Writing).
const WARNINGS = [10 * 60, 5 * 60];
const SIZES = [["standard", "Regular"], ["large", "Large"], ["xlarge", "Extra large"]];
const CONTRASTS = [["standard", "Black on white"], ["dark", "White on black"], ["yellow", "Yellow on black"]];

// A mock must neither consume a standalone practice draft nor inherit its untimed mode.
function draftKey(book, test, skill, mock) {
  return `${STATE_PREFIX}.${book}.${test}.${skill}${mock ? ".mock" : ""}`;
}

export function savedExamState(book, test, skill, mock = false) {
  const saved = readJson(draftKey(book, test, skill, mock), null);
  return ["running", "checking"].includes(saved?.phase) ? saved : null;
}

export function clearExamState(book, test, skill, mock = false) {
  try {
    localStorage.removeItem(draftKey(book, test, skill, mock));
  } catch {
    // Nothing to clear.
  }
}

export class Exam {
  constructor({ root, test, skill, mode = "exam", mock = null, onExit, onSubmitted }) {
    this.root = root;
    this.test = test;
    this.skill = skill;
    this.mock = mock;
    this.onExit = onExit;
    this.onSubmitted = onSubmitted;
    this.settings = getSettings();
    this.key = draftKey(test.book, test.id, skill, mock);
    this.saved = savedExamState(test.book, test.id, skill, mock);
    // Listening always runs as on test day: the recording plays once, with no pause or rewind.
    this.state = this.freshState(mock || skill === "listening" ? "exam" : mode);
    this.sections = this.buildSections();
    this.questions = skill === "listening" || skill === "reading" ? questionsOf(test, skill) : [];
    this.view = "test";
    this.notesOpen = false;
    this.drawing = false;
    this.preciseTimer = false;
    this.notices = [];
    this.warned = new Set();
    this.papers = new Map();
    this.timer = null;
    this.audio = null;
  }

  freshState(mode) {
    return { version: 2, mode, phase: "intro", startedAt: null, elapsed: 0, section: 0, current: null,
      answers: {}, flags: [], highlights: {}, notes: [], essays: {}, audioPosition: 0, checkStarted: null,
      scroll: {}, lastQuestion: {}, mockId: this.mock?.id };
  }

  get data() {
    return this.test[this.skill];
  }

  buildSections() {
    const data = this.data;
    if (this.skill === "listening") return data.parts.map(part => ({ ...part, label: `Part ${part.number}` }));
    if (this.skill === "reading") return data.passages.map(passage => ({ ...passage, label: `Part ${passage.number}` }));
    if (this.skill === "writing") return data.tasks.map(task => ({ ...task, label: `Task ${task.number}`, first: null, last: null }));
    return [];
  }

  sectionQuestions(section) {
    return section.groups?.flatMap(group => group.questions.map(q => q.n)) ?? [];
  }

  get allQuestions() {
    return this.sections.flatMap(section => this.sectionQuestions(section));
  }

  get checkSeconds() {
    if (this.mock) return 120;
    return Math.round((Number(this.settings.listeningCheckMinutes) || 2) * 60);
  }

  get timeLimit() {
    if (this.skill === "listening") {
      const total = this.audio?.available ? this.audio.total : 0;
      return total ? Math.ceil(total) + this.checkSeconds : this.data.timeLimit;
    }
    return this.data.timeLimit;
  }

  get volume() {
    return Number(this.settings.volume ?? 0.8);
  }

  get running() {
    return this.state.phase === "running" || this.state.phase === "checking";
  }

  // --- Mounting ------------------------------------------------------------------------------

  saveSoon() {
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.saveDraft(), 250);
  }

  saveDraft() {
    clearTimeout(this.saveTimer);
    if (!this.running || this.destroyed) return false;
    this.rememberPosition();
    this.state.savedAt = new Date().toISOString();
    const saved = writeJson(this.key, this.state);
    if (!saved && !this.saveFailed) toast("This browser couldn't save your progress. Keep this tab open until you submit.", "bad", 8000);
    this.saveFailed = !saved;
    return saved;
  }

  mount() {
    this.root.replaceChildren();
    this.root.hidden = false;
    document.body.classList.add("exam-open");
    this.applyDisplaySettings();
    this.keyHandler = event => this.onKey(event);
    document.addEventListener("keydown", this.keyHandler);
    this.unloadHandler = event => {
      if (this.running || this.unsavedAttempt) {
        this.saveDraft();
        event.preventDefault();
      }
    };
    this.visibilityHandler = () => {
      if (document.visibilityState === "hidden") this.saveDraft();
    };
    document.addEventListener("visibilitychange", this.visibilityHandler);
    window.addEventListener("beforeunload", this.unloadHandler);
    if (this.skill === "listening") this.setupAudio();
    this.renderDetails();
  }

  applyDisplaySettings() {
    this.root.dataset.size = this.settings.examTextSize ?? "standard";
    if (this.settings.examContrast && this.settings.examContrast !== "standard") this.root.dataset.contrast = this.settings.examContrast;
    else delete this.root.dataset.contrast;
  }

  destroy() {
    clearInterval(this.timer);
    this.saveDraft();
    this.destroyed = true;
    this.closeOverlays();
    this.audio?.destroy();
    document.removeEventListener("keydown", this.keyHandler);
    document.removeEventListener("visibilitychange", this.visibilityHandler);
    window.removeEventListener("beforeunload", this.unloadHandler);
    document.body.classList.remove("exam-open");
    this.root.hidden = true;
    this.root.classList.remove("x-drawing");
    this.root.replaceChildren();
  }

  setupAudio() {
    this.audio = new ListeningAudio(this.data.parts, {
      onPart: number => {
        if (this.state.phase === "running" && this.view === "test" && !this.awaitingPlay) {
          const index = this.sections.findIndex(section => section.number === number);
          if (index >= 0 && index !== this.state.section) this.showSection(index);
        }
      },
      onTime: position => {
        this.state.audioPosition = position;
      },
      onEnded: () => this.audioFinished(),
      onError: () => {
        if (this.state.phase === "running" && !this.awaitingPlay) this.playOverlay(true, true);
      },
    });
    this.audio.setVolume(this.volume);
    for (const name of ["play", "pause", "ended"]) this.audio.element.addEventListener(name, () => this.updateAudioStatus());
  }

  setVolume(value) {
    this.settings = { ...this.settings, volume: value };
    this.audio?.setVolume(value);
  }

  volumeSlider() {
    const input = h("input", { type: "range", min: "0", max: "1", step: "0.05", "aria-label": "Volume" });
    input.value = String(this.volume);
    input.addEventListener("input", () => this.setVolume(Number(input.value)));
    input.addEventListener("change", () => saveSettings({ volume: Number(input.value) }));
    return h("label", { class: "x-volume" }, icon("volume"), input);
  }

  // --- Before the test: details, sound check, instructions -------------------------------------------

  /** A plain page under the header, like the screens before the test starts. */
  screen(...content) {
    this.root.replaceChildren(this.header({ intro: true }),
      h("div", { class: "x-pre", style: { gridRow: "2 / 5" } }, h("div", { class: "x-pre-card" }, ...content)));
    this.root.querySelector(".x-pre-actions .x-btn")?.focus({ preventScroll: true });
  }

  renderDetails() {
    const settings = this.settings;
    const resume = this.saved;
    const rows = [
      ["Name", settings.candidateName || "Guest"],
      ["Test taker ID", settings.candidateNumber || "Not set"],
      ["Test", `${this.test.bookTitle} · ${this.test.title}`],
      ["Module", `Academic ${SKILL_NAMES[this.skill]}`],
    ];
    if (resume) rows.push(["Saved progress", `${this.sections[resume.section]?.label ?? ""} · ${clock(resume.elapsed)} used`]);
    const ok = h("button", { class: "x-btn", type: "button", text: resume ? "Resume test" : "My details are correct" });
    ok.addEventListener("click", () => {
      if (resume) {
        this.state = { ...this.freshState(this.saved.mode), ...this.saved };
        // Earlier versions offered Listening in practice mode; it now runs only as on test day.
        if (this.skill === "listening" || this.mock) this.state.mode = "exam";
        if (this.mock && this.state.mockId) this.mock.id = this.state.mockId;
        this.start();
      } else if (this.skill === "listening" && this.audio?.available) this.renderSoundCheck();
      else this.renderInstructions();
    });
    const again = resume ? h("button", { class: "x-btn x-btn-secondary", type: "button", text: "Start again" }) : null;
    again?.addEventListener("click", async () => {
      if (!await this.confirm("Start again?", "This will discard your saved answers and notes for this module.", "Start again")) return;
      this.saved = null;
      clearExamState(this.test.book, this.test.id, this.skill, this.mock);
      this.renderDetails();
    });
    const back = h("button", { class: "x-btn x-btn-secondary", type: "button", text: "Back" });
    back.addEventListener("click", () => this.exit(false));
    this.screen(
      this.mock ? h("p", { class: "x-pre-step", text: `Full mock test · module ${this.mock.step} of ${this.mock.total}` }) : null,
      h("h1", { text: "Confirm your details" }),
      h("dl", { class: "x-details" }, rows.map(([label, value]) => h("div", {}, h("dt", { text: label }), h("dd", { text: value })))),
      h("p", { class: "x-pre-note", text: resume
        ? this.mock && resume.mockId !== this.mock.id
          ? "You have an unfinished mock. Resume returns to that mock. Start again to take this module in the current mock."
          : "Your answers are saved. Resume where you left off or start again."
        : "If your details are wrong, change them in Settings." }),
      h("div", { class: "x-pre-actions" }, ok, again, back));
  }

  renderSoundCheck() {
    const play = h("button", { class: "x-btn x-btn-secondary", type: "button" }, icon("play"), "Play sound");
    play.addEventListener("click", () => soundCheck(this.volume));
    const next = h("button", { class: "x-btn", type: "button", text: "Continue" });
    next.addEventListener("click", () => this.renderInstructions());
    this.screen(
      h("div", { class: "x-pre-icon" }, icon("listening")),
      h("h1", { text: "Test sound" }),
      h("p", { text: "Put on your headphones and click Play sound. Change the volume until you can hear the sound clearly." }),
      h("div", { class: "x-pre-sound" }, play, this.volumeSlider()),
      h("p", { class: "x-pre-note", text: "You can also adjust the volume at the top of the screen during the test." }),
      h("div", { class: "x-pre-actions" }, next));
  }

  renderInstructions() {
    const data = this.data;
    const listening = this.skill === "listening";
    const minutes = Math.round(this.timeLimit / 60);
    const time = listening ? `Approximately ${minutes} minutes` : minutes % 60 === 0 ? `${minutes / 60} hour${minutes === 60 ? "" : "s"}` : `${minutes} minutes`;
    const instructions = [this.skill === "writing" ? "Complete both tasks." : "Answer all the questions.", "You can change your answers at any time during the test."];
    const information = {
      listening: [
        `There are ${data.questionCount} questions in this test.`,
        "Each question carries one mark.",
        "There are four parts to the test.",
        "You will hear each part once.",
        "For each part of the test there will be time for you to look through the questions and time for you to check your answers.",
        `When the recording has finished you have ${Math.round(this.checkSeconds / 60)} minutes to check your answers.`,
      ],
      reading: [
        `There are ${data.questionCount} questions in this test.`,
        "Each question carries one mark.",
        "There are three parts to the test.",
        "The test clock will show you when there are 10 minutes and 5 minutes remaining.",
      ],
      writing: [
        "Write at least 150 words for Task 1 and 250 words for Task 2.",
        "Task 2 contributes twice as much as Task 1 to the Writing score.",
        "The test clock will show you when there are 10 minutes and 5 minutes remaining.",
      ],
    }[this.skill];
    // Listening has no practice mode: the recording plays once, as on test day.
    const modes = this.mock || listening ? null : h("fieldset", { class: "x-pre-modes" }, h("legend", { text: "Test mode" }),
      [
        ["exam", "Test conditions", "Your answers are submitted automatically when time is up."],
        ["practice", "Practice", "The clock counts up. Submit when you are ready."],
      ].map(([value, title, note]) => {
        const radio = h("input", { type: "radio", name: "x-mode", value });
        radio.checked = this.state.mode === value;
        radio.addEventListener("change", () => { this.state.mode = value; });
        return h("label", {}, radio, h("span", {}, h("b", { text: title }), h("small", { text: note })));
      }));
    const start = h("button", { class: "x-btn", type: "button", text: "Start test" });
    start.addEventListener("click", () => this.start());
    const back = h("button", { class: "x-btn x-btn-secondary", type: "button", text: "Back" });
    back.addEventListener("click", () => this.renderDetails());
    this.screen(
      h("h1", { text: `IELTS Academic ${SKILL_NAMES[this.skill]}` }),
      h("p", { class: "x-pre-time" }, h("b", { text: "Time: " }), time),
      h("h2", { text: "Instructions to candidates" }),
      h("ul", {}, instructions.map(text => h("li", { text }))),
      h("h2", { text: "Information for candidates" }),
      h("ul", {}, information.map(text => h("li", { text }))),
      data.note ? h("p", { class: "x-pre-note x-pre-box" }, icon("info"), h("span", { text: data.note })) : null,
      listening && !this.audio?.available ? h("p", { class: "x-pre-note x-pre-box" }, icon("alert"),
        h("span", { text: "This test has no recording in your library, so you can only read the questions, with a 30-minute clock." })) : null,
      modes,
      h("div", { class: "x-pre-actions" }, start, back));
  }

  // --- Running -------------------------------------------------------------------------------------

  start() {
    const resuming = this.running;
    this.state.phase = this.state.phase === "checking" ? "checking" : "running";
    this.state.startedAt ??= new Date().toISOString();
    this.state.current ??= this.sections[0]?.first ?? null;
    this.state.notes ??= [];
    // Older saves kept the start of the checking time as a date; it is now time into the test.
    if (this.state.checkStarted > 1e8) this.state.checkStarted = this.state.elapsed;
    this.renderShell();
    this.showSection(this.state.section ?? 0);
    const listening = this.skill === "listening" && this.audio?.available;
    if (listening && this.state.phase === "running") this.playOverlay(resuming);
    this.lastTick = performance.now();
    this.timer = setInterval(() => this.tick(), 500);
    this.tick();
    this.saveSoon();
  }

  /** Listening under test conditions: the recording starts when the test taker clicks Play. */
  playOverlay(resuming, interrupted = false) {
    this.awaitingPlay = true;
    const error = h("p", { class: "x-play-error", role: "alert", hidden: !interrupted,
      text: "Playback stopped. Check your recording and press Play to continue." });
    const play = h("button", { class: "x-btn x-btn-play", type: "button" }, icon("play"), "Play");
    const leave = h("button", { class: "x-btn x-btn-secondary", type: "button", text: "Leave test" });
    leave.addEventListener("click", () => this.exit(true));
    const overlay = h("dialog", { class: "x-overlay", "aria-label": "Start the recording" },
      h("div", { class: "x-overlay-box" },
        h("div", { class: "x-pre-icon" }, icon("listening")),
        h("p", { text: resuming
          ? "The recording will continue where you left off."
          : "You will hear each part of the recording once." }),
        h("p", { text: "You cannot pause or rewind the recording." }), error,
        h("div", { class: "x-pre-actions" }, play, leave)));
    overlay.addEventListener("cancel", event => event.preventDefault());
    play.addEventListener("click", async () => {
      play.disabled = true;
      try {
        await this.audio.play(this.state.audioPosition);
        this.awaitingPlay = false;
        this.lastTick = performance.now();
        overlay.close();
        overlay.remove();
      } catch {
        play.disabled = false;
        error.textContent = "The recording couldn't start. Check the audio file in your library, then try again.";
        error.hidden = false;
      }
    });
    this.root.append(overlay);
    overlay.showModal();
  }

  tick() {
    const now = performance.now();
    const delta = (now - (this.lastTick ?? now)) / 1000;
    this.lastTick = now;
    if (!this.running) return;
    if (!this.awaitingPlay) this.state.elapsed += delta;
    const remaining = this.remaining();
    this.updateTimer(remaining);
    if (remaining !== null) this.warn(remaining);
    if (this.state.mode === "exam" && remaining !== null && remaining <= 0) this.finish(true);
    // Keep saving during continuous typing, even when the input debounce never fires.
    if (this.state.elapsed - (this.lastSavedAt ?? 0) >= 5) {
      this.saveDraft();
      this.lastSavedAt = this.state.elapsed;
    }
  }

  remaining() {
    if (this.state.mode !== "exam") return null;
    if (this.skill === "listening" && this.audio?.available) {
      if (this.state.phase === "checking") return this.checkSeconds - (this.state.elapsed - (this.state.checkStarted ?? this.state.elapsed));
      const position = this.awaitingPlay ? this.state.audioPosition : this.audio.position();
      return Math.max(0, this.audio.total - position) + this.checkSeconds;
    }
    return this.timeLimit - this.state.elapsed;
  }

  warn(remaining) {
    if (this.skill === "listening") return;
    for (const mark of WARNINGS) {
      if (remaining <= mark && remaining > mark - 30 && !this.warned.has(mark)) {
        this.warned.add(mark);
        this.notify(`${mark / 60} minutes remaining`);
      }
    }
  }

  audioFinished() {
    this.updateAudioStatus();
    if (this.state.phase !== "running") return;
    this.state.phase = "checking";
    this.state.checkStarted = this.state.elapsed;
    this.saveSoon();
    this.notify(`The recording has finished. You have ${Math.round(this.checkSeconds / 60)} minutes to check your answers.`);
    if (this.view === "test") this.renderBanner(this.sections[this.state.section]);
  }

  updateTimer(remaining) {
    const button = this.root.querySelector(".x-timer");
    if (!button) return;
    const label = button.querySelector("span");
    if (remaining === null) {
      label.textContent = `${clock(this.state.elapsed)} used`;
      button.classList.remove("is-low");
      return;
    }
    const seconds = Math.max(0, remaining);
    button.classList.toggle("is-low", seconds <= 5 * 60);
    if (this.preciseTimer || this.timerHovered) label.textContent = `${clock(Math.ceil(seconds))} left`;
    else if (seconds < 60) label.textContent = `${Math.ceil(seconds)} second${Math.ceil(seconds) === 1 ? "" : "s"} left`;
    else {
      const left = Math.ceil(seconds / 60);
      label.textContent = `${left} minute${left === 1 ? "" : "s"} left`;
    }
  }

  updateAudioStatus() {
    if (this.audioStatus) this.audioStatus.hidden = !this.audio || this.audio.paused;
  }

  // --- Layout ------------------------------------------------------------------------------------

  header({ intro = false } = {}) {
    const settings = this.settings;
    const id = h("div", { class: "x-id" },
      h("b", { text: settings.candidateNumber ? `Test taker ID ${settings.candidateNumber}` : settings.candidateName || `Academic ${SKILL_NAMES[this.skill]}` }));
    if (this.skill === "listening" && !intro) {
      this.audioStatus = h("span", { class: "x-audio-status", hidden: true }, icon("volume"), "Audio is playing");
      id.append(this.audioStatus);
    }
    const bar = h("header", { class: "x-header" }, h("span", { class: "x-logo", "aria-label": "IELTS" }, "IELTS"), id);
    if (intro) return bar;

    const practice = this.state.mode === "practice";
    const timer = h(practice ? "span" : "button", { class: "x-timer" }, icon("clock"), h("span"));
    if (!practice) {
      timer.type = "button";
      timer.title = "Click to switch between minutes and the exact time";
      timer.addEventListener("click", () => {
        this.preciseTimer = !this.preciseTimer;
        this.updateTimer(this.remaining());
      });
      for (const name of ["pointerenter", "pointerleave"]) timer.addEventListener(name, event => {
        this.timerHovered = name === "pointerenter" && event.pointerType === "mouse";
        this.updateTimer(this.remaining());
      });
    }
    const tools = h("div", { class: "x-tools" });
    if (practice) {
      tools.append(h("span", { class: "x-practice-tag", text: "Practice" }));
      timer.title = "Time used in practice";
    }
    if (this.skill === "listening") {
      const volume = h("button", { class: "x-tool", type: "button", "aria-label": "Volume", title: "Volume" }, icon("volume"));
      volume.addEventListener("click", () => this.popover(volume, h("div", { class: "x-pop-volume" }, this.volumeSlider())));
      tools.append(volume);
    }
    this.bell = h("button", { class: "x-tool x-bell", type: "button", "aria-label": "Notifications", title: "Notifications" }, icon("bell"));
    this.bell.addEventListener("click", () => this.showNotices());
    const menu = h("button", { class: "x-tool", type: "button", "aria-label": "Options", title: "Options" }, icon("menu"));
    menu.addEventListener("click", () => this.showOptions());
    const notes = h("button", { class: "x-tool x-notes-tool", type: "button", "aria-label": "Notes", title: "Notes", "aria-pressed": String(this.notesOpen) }, icon("note"));
    notes.addEventListener("click", () => this.toggleNotes());
    tools.append(this.bell, menu, notes);
    bar.append(timer, tools);
    return bar;
  }

  renderShell() {
    this.banner = h("div", { class: "x-banner" });
    this.body = h("div", { class: "x-body" });
    this.arrows = h("div", { class: "x-float-nav" });
    this.notesPanel = h("aside", { class: "x-notes-panel", "aria-label": "Notes" });
    this.notesPanel.hidden = !this.notesOpen;
    this.footer = h("footer", { class: "x-footer" });
    this.root.replaceChildren(this.header(), this.banner, h("div", { class: "x-main" }, this.body, this.notesPanel), this.footer);
    this.renderNotes();
  }

  setBody(node) {
    this.body.replaceChildren(node, this.arrows);
  }

  // Each passage and set of questions scrolls independently. Keep both positions when
  // switching parts, returning from the submission screen or reopening a saved draft.
  rememberPosition() {
    if (this.view !== "test" || !this.body?.firstElementChild) return;
    this.state.scroll[this.state.section] = [...this.body.querySelectorAll(".x-scroll, .x-editor textarea")]
      .map(node => node.scrollTop);
  }

  showSection(index) {
    if (!this.sections[index]) return;
    this.rememberPosition();
    this.view = "test";
    this.state.section = index;
    const section = this.sections[index];
    if (!this.sectionQuestions(section).includes(this.state.current)) {
      this.state.current = this.state.lastQuestion[index] ?? section.first ?? null;
    }
    this.state.lastQuestion[index] = this.state.current;
    this.papers.clear();
    this.renderBanner(section);
    this.renderBody(section);
    const position = this.state.scroll[index];
    if (position) {
      this.body.querySelectorAll(".x-scroll, .x-editor textarea").forEach((node, i) => {
        node.scrollTo({ top: position[i] ?? 0, behavior: "instant" });
      });
    }
    this.renderFooter();
    this.saveSoon();
  }

  renderBanner(section) {
    const text = {
      listening: `Listen and answer questions ${section.first}–${section.last}.`,
      reading: `Read the text and answer questions ${section.first}–${section.last}.`,
      writing: `You should spend about ${section.minutes} minutes on this task. Write at least ${section.minWords} words.`,
    }[this.skill];
    const box = h("div", { class: "x-partbox" }, h("h2", { text: section.label }), h("p", { text }));
    const extra = [];
    if (this.skill === "listening" && this.state.phase === "checking") extra.push(h("p", { class: "x-check-tag", role: "status" }, icon("clock"), "Check your answers"));
    this.banner.replaceChildren(box, ...extra);
  }

  renderBody(section) {
    if (this.skill === "listening") this.renderListening(section);
    else if (this.skill === "reading") this.renderReading(section);
    else if (this.skill === "writing") this.renderWriting(section);
  }

  hooks() {
    return {
      onAnswer: (n, value) => this.setAnswer(n, value),
      onFocus: n => {
        // A shared checkbox set reports its first question when focused. Navigating to
        // its second or third number must leave that particular number selected.
        if (!this.focusing && n !== this.state.current) this.setCurrent(n, { scroll: false });
      },
    };
  }

  /** Book pages: right-click one to highlight an area of it. */
  pages(pages, label) {
    const stack = pageStack(pages, {
      highlights: this.state.highlights,
      isHighlighting: () => this.drawing,
      onChange: () => {
        this.drawing = false;
        this.root.classList.remove("x-drawing");
        this.saveSoon();
      },
      label,
    });
    stack.addEventListener("contextmenu", event => {
      const page = event.target.closest?.(".paper");
      if (!page) return;
      event.preventDefault();
      const marks = this.state.highlights[page.dataset.page] ?? [];
      const items = [{ label: "Highlight an area", icon: "highlight", run: () => {
        this.drawing = true;
        this.root.classList.add("x-drawing");
        toast("Drag over the page to highlight part of it.", "info", 3000);
      } }];
      if (marks.length) items.push({ label: "Clear all", icon: "trash", run: () => {
        marks.length = 0;
        page.querySelectorAll(".hl").forEach(node => node.remove());
        this.saveSoon();
      } });
      contextMenu(event.clientX, event.clientY, items);
    });
    return stack;
  }

  pagesWithGroups(pages, groups) {
    const container = h("div", { class: "x-pages" });
    const placed = new Set();
    for (const page of pages) {
      container.append(...this.pages([page], "Question page").children);
      const here = groups.filter(group => group.page === page.n && !placed.has(group));
      if (here.length) {
        const block = h("div", { class: "x-groups" });
        for (const group of here) {
          block.append(groupControls(group, this.state, this.hooks()));
          placed.add(group);
        }
        container.append(block);
      }
    }
    const rest = groups.filter(group => !placed.has(group));
    if (rest.length) container.append(h("div", { class: "x-groups" }, rest.map(group => groupControls(group, this.state, this.hooks()))));
    return container;
  }

  /** A question paper or passage drawn from text, with its answer places, highlights and notes. */
  textPaper(html, section, key) {
    const node = renderPaper(html, section, this.state, this.hooks());
    this.state.highlights[key] ??= [];
    this.papers.set(key, annotate(node, {
      highlights: this.state.highlights[key],
      notes: () => this.state.notes.filter(note => note.key === key),
      addNote: (range, quote) => this.addNote(key, range, quote),
      openNote: id => this.openNote(id),
      onChange: () => this.saveSoon(),
    }));
    return node;
  }

  renderListening(section) {
    const notices = [];
    if (!this.audio?.available) {
      notices.push(h("div", { class: "x-audio-note" }, icon("alert"),
        h("span", { text: "This test has no recording in your library, so you can only read the questions." })));
    } else if (!section.audio) {
      notices.push(h("div", { class: "x-audio-note" }, icon("alert"), h("span", { text: `Part ${section.number} has no recording in your library.` })));
    }
    if (section.html) {
      const sheet = h("div", { class: "x-scroll x-sheet", tabindex: "0", "aria-label": "Questions" },
        ...notices, this.textPaper(section.html, section, `listening-${section.number}`));
      this.setBody(sheet);
      this.paperPane = sheet;
      this.questionPane = sheet;
      this.scrollToCurrent();
      return;
    }
    // A question paper from the book: its pages beside the answer boxes.
    const paper = h("div", { class: "x-scroll", tabindex: "0", "aria-label": "Question paper" }, ...notices, this.pages(section.pages, "Question page"));
    const answers = h("div", { class: "x-scroll", "aria-label": "Answers" },
      h("div", { class: "x-groups" }, section.groups.map(group => groupControls(group, this.state, this.hooks()))));
    this.setBody(this.split(paper, answers, 58, "Resize the question paper and answers"));
    this.paperPane = paper;
    this.questionPane = answers;
    this.scrollToCurrent();
  }

  /** Bring the book page that holds question n into view (Listening from the book). */
  showPaperFor(n) {
    const group = this.sections[this.state.section]?.groups?.find(item => n >= item.first && n <= item.last);
    const page = group?.page && this.paperPane?.querySelector(`#page-${group.page}`);
    if (page && this.paperPane !== this.questionPane) scrollWithin(this.paperPane, page);
  }

  renderReading(section) {
    const asText = typeof section.textHtml === "string";
    const left = h("div", { class: "x-scroll x-passage", tabindex: "0", "aria-label": "Reading passage" },
      asText ? this.textPaper(section.textHtml, section, `reading-${section.number}-text`) : this.pages(section.textPages, "Passage"));
    const right = h("div", { class: "x-scroll", "aria-label": "Questions" },
      asText ? this.textPaper(section.questionsHtml, section, `reading-${section.number}-questions`)
        : this.pagesWithGroups(section.questionPages, section.groups));
    this.setBody(this.split(left, right, 50, "Resize the passage and questions"));
    this.paperPane = left;
    this.questionPane = right;
    this.scrollToCurrent();
  }

  split(left, right, start, label) {
    const split = h("div", { class: "x-split" });
    split.style.setProperty("--left", `${this.state.splitAt ?? start}%`);
    const divider = h("div", { class: "x-divider", role: "separator", tabindex: "0", "aria-label": label,
      "aria-orientation": window.innerWidth <= 900 ? "horizontal" : "vertical",
      "aria-valuemin": 20, "aria-valuemax": 80, "aria-valuenow": this.state.splitAt ?? start });
    this.makeResizable(divider, split);
    split.append(left, divider, right);
    return split;
  }

  makeResizable(divider, split) {
    const set = value => {
      const clamped = Math.min(80, Math.max(20, value));
      this.state.splitAt = clamped;
      split.style.setProperty("--left", `${clamped}%`);
      divider.setAttribute("aria-valuenow", String(Math.round(clamped)));
    };
    divider.addEventListener("pointerdown", event => {
      divider.setPointerCapture(event.pointerId);
      const move = moveEvent => {
        const box = split.getBoundingClientRect();
        const vertical = window.innerWidth <= 900;
        set(vertical ? ((moveEvent.clientY - box.top) / box.height) * 100 : ((moveEvent.clientX - box.left) / box.width) * 100);
      };
      const up = () => {
        divider.removeEventListener("pointermove", move);
        divider.removeEventListener("lostpointercapture", up);
        this.saveSoon();
      };
      divider.addEventListener("pointermove", move);
      divider.addEventListener("lostpointercapture", up);
    });
    divider.addEventListener("keydown", event => {
      const by = { ArrowLeft: -5, ArrowUp: -5, ArrowRight: 5, ArrowDown: 5 }[event.key];
      if (!by || event.altKey) return;
      event.preventDefault();
      set(Number(divider.getAttribute("aria-valuenow")) + by);
      this.saveSoon();
    });
  }

  renderWriting(section) {
    // A task typed in or from the website is text; one from the book is its page.
    const left = section.html
      ? h("div", { class: "x-scroll x-task" },
        this.textPaper(section.html, section, `writing-${section.number}`),
        section.chartMissing ? h("div", { class: "x-audio-note" }, icon("info"),
          h("span", { text: "The chart for this task isn't in your library yet, so only the question is shown. Describe it from the book if you have it." })) : null)
      : h("div", { class: "x-scroll x-task" }, this.pages(section.pages, `Writing Task ${section.number}`));
    const textarea = h("textarea", { spellcheck: "false", autocomplete: "off", autocorrect: "off", autocapitalize: "off", "aria-label": `Your answer to Task ${section.number}` });
    textarea.value = this.state.essays[section.number] ?? "";
    const count = h("span", { class: "x-words" });
    const hint = h("span", { class: "x-words-hint" });
    const update = () => {
      const total = words(textarea.value);
      count.textContent = `Word count: ${total}`;
      if (this.state.mode === "practice") {
        hint.textContent = total < section.minWords ? `${section.minWords - total} more to reach ${section.minWords}` : "";
      }
    };
    textarea.addEventListener("input", () => {
      this.state.essays[section.number] = textarea.value;
      update();
      this.saveSoon();
    });
    update();
    const right = h("div", { class: "x-scroll x-answer" }, h("div", { class: "x-editor" }, textarea, h("div", { class: "x-wordcount" }, count, hint)));
    this.setBody(this.split(left, right, 50, "Resize the task and your answer"));
    if (window.matchMedia("(pointer: fine)").matches) textarea.focus({ preventScroll: true });
  }

  renderFooter() {
    const footer = this.footer;
    if (!footer) return;
    let review = null;
    if (this.skill !== "writing" && this.view === "test") {
      review = h("label", { class: "x-review", title: "Mark the current question to come back to it" });
      const box = h("input", { type: "checkbox" });
      box.disabled = this.state.current === null;
      box.addEventListener("change", () => this.toggleFlag(this.state.current));
      review.append(box, "Review");
    }
    const parts = h("nav", { class: "x-parts", "aria-label": this.skill === "writing" ? "Writing tasks" : "Parts and questions" });
    this.sections.forEach((section, index) => {
      const active = index === this.state.section && this.view === "test";
      const numbers = this.sectionQuestions(section);
      const label = h("button", { class: "x-part-label", type: "button", "aria-current": active ? "step" : undefined }, h("b", { text: section.label }));
      if (!active) {
        const done = numbers.filter(n => answered(this.state.answers[n])).length;
        label.append(h("span", { class: "x-count", text: this.skill === "writing"
          ? `${words(this.state.essays[section.number] ?? "")} words` : `${done} of ${numbers.length}` }));
      }
      label.addEventListener("click", () => {
        if (!active) {
          this.showSection(index);
          if (this.skill !== "writing") this.footer.querySelector("[aria-current=step]")?.focus({ preventScroll: true });
        }
      });
      const part = h("div", { class: active ? "x-part is-active" : "x-part" }, label);
      if (active && numbers.length) {
        const nav = h("div", { class: "x-qnav" });
        for (const n of numbers) {
          nav.append(this.questionButton(n));
        }
        part.append(nav);
      }
      parts.append(part);
    });
    const checking = this.view === "submit";
    const title = checking ? "Return to test" : "Check and submit your answers";
    const submit = h("button", { class: "x-submit", type: "button", "aria-label": title, title }, icon(checking ? "arrow-left" : "check"));
    submit.addEventListener("click", () => checking ? this.showSection(this.state.section) : this.showSubmission());
    footer.replaceChildren(...[review, parts, submit].filter(Boolean));
    this.renderArrows();
    this.updateNavigation();
  }

  questionButton(n) {
    const button = h("button", { class: "x-qbtn", type: "button", text: n, dataset: { q: n } });
    button.addEventListener("click", () => this.setCurrent(n, { scroll: true, focus: true }));
    this.updateQuestionButton(button);
    return button;
  }

  updateQuestionButton(button) {
    const n = Number(button.dataset.q);
    const done = answered(this.state.answers[n]);
    const flagged = this.state.flags.includes(n);
    const current = this.view === "test" && n === this.state.current;
    button.classList.toggle("is-answered", done);
    button.classList.toggle("is-flagged", flagged);
    button.classList.toggle("is-current", current);
    if (current) button.setAttribute("aria-current", "true");
    else button.removeAttribute("aria-current");
    button.setAttribute("aria-label", `Question ${n}, ${done ? "answered" : "unanswered"}${flagged ? ", marked for review" : ""}`);
  }

  // Preserve keyboard focus and the scroll position of the question strip.
  updateNavigation() {
    const review = this.footer.querySelector(".x-review input");
    if (!review) return;
    review.checked = this.state.flags.includes(this.state.current);
    const buttons = this.footer.querySelectorAll(".x-qbtn");
    buttons.forEach(button => this.updateQuestionButton(button));
    const active = this.footer.querySelector(".x-qbtn.is-current");
    active?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }

  /** The previous and next buttons that float at the bottom right of the questions. */
  renderArrows() {
    if (!this.arrows) return;
    if (this.view !== "test") {
      this.arrows.replaceChildren();
      return;
    }
    const writing = this.skill === "writing";
    const all = this.allQuestions;
    const index = writing ? this.state.section : Math.max(0, all.indexOf(this.state.current));
    const last = writing ? this.sections.length - 1 : all.length - 1;
    const previous = h("button", { class: "x-nav-prev", type: "button", "aria-label": writing ? "Previous task" : "Previous question" }, icon("arrow-left"));
    previous.disabled = index <= 0;
    const next = h("button", { class: "x-nav-next", type: "button", "aria-label": index >= last ? "Check and submit" : writing ? "Next task" : "Next question" }, icon("arrow-right"));
    previous.addEventListener("click", () => this.step(-1));
    next.addEventListener("click", () => (index >= last ? this.showSubmission() : this.step(1)));
    this.arrows.replaceChildren(previous, next);
  }

  /** The submission page: what is answered, with a way back to each question, and Submit. */
  showSubmission() {
    if (!this.running) return;
    this.rememberPosition();
    this.view = "submit";
    this.closeOverlays();
    this.toggleNotes(false);
    this.banner.replaceChildren(h("div", { class: "x-partbox" }, h("h2", { text: "Submission" }),
      h("p", { text: this.skill === "writing" ? "Select a task to check your answer." : "Select a question number to check your answer." })));
    const rows = this.sections.map((section, index) => {
      if (this.skill === "writing") {
        const total = words(this.state.essays[section.number] ?? "");
        const go = h("button", { class: "x-sub-part", type: "button" }, h("b", { text: section.label }),
          h("span", { text: `${total} word${total === 1 ? "" : "s"}${total < section.minWords ? ` (at least ${section.minWords} needed)` : ""}` }));
        go.addEventListener("click", () => this.showSection(index));
        return h("div", { class: "x-sub-row" }, go);
      }
      const numbers = this.sectionQuestions(section);
      const done = numbers.filter(n => answered(this.state.answers[n])).length;
      const chips = numbers.map(n => this.questionButton(n));
      return h("div", { class: "x-sub-row" }, h("p", {}, h("b", { text: section.label }), h("span", { text: `${done} of ${numbers.length} answered` })),
        h("div", { class: "x-qnav" }, chips));
    });
    const send = h("button", { class: "x-btn x-btn-send", type: "button" }, h("span", { text: "Submit" }), icon("send"));
    send.addEventListener("click", () => this.finish(false));
    const back = h("button", { class: "x-btn x-btn-secondary", type: "button", text: "Return to test" });
    back.addEventListener("click", () => this.showSection(this.state.section));
    const legend = this.skill !== "writing" ? h("div", { class: "x-legend" },
      h("span", { class: "is-answered", text: "Answered" }),
      h("span", { text: "Unanswered" }),
      h("span", { class: "is-flagged", text: "Marked for review" })) : null;
    this.setBody(h("div", { class: "x-scroll" }, h("div", { class: "x-submit-page" },
      legend,
      h("div", { class: "x-sub-list" }, rows),
      h("p", { text: this.state.mode === "exam" ? "When you are ready, submit your answers. You can't change them afterwards." : "When you are ready, submit your answers to mark them." }),
      h("div", { class: "x-pre-actions" }, send, back))));
    this.renderFooter();
    send.focus({ preventScroll: true });
  }

  // --- Answers and navigation ------------------------------------------------------------------------

  setAnswer(n, value) {
    const wasAnswered = answered(this.state.answers[n]);
    this.state.answers[n] = value;
    this.saveSoon();
    if (wasAnswered !== answered(value)) this.updateNavigation();
  }

  setCurrent(n, { scroll = true, focus = false } = {}) {
    if (n === null || n === undefined) return;
    const index = this.sections.findIndex(section => this.sectionQuestions(section).includes(n));
    if (index < 0) return;
    this.state.current = n;
    this.state.lastQuestion[index] = n;
    if (index !== this.state.section || this.view !== "test") this.showSection(index);
    else {
      this.updateNavigation();
      this.renderArrows();
    }
    this.root.querySelectorAll(".x-q.is-current").forEach(node => node.classList.remove("is-current"));
    const row = this.root.querySelector(`#q-${CSS.escape(String(n))}`);
    const holder = row?.classList.contains("x-q") ? row : row?.closest(".x-q");
    holder?.classList.add("is-current");
    if (scroll && holder) {
      // The panes move on their own, so each is scrolled directly: a smooth scrollIntoView is
      // cancelled as soon as another scroll starts.
      this.showPaperFor(n);
      scrollWithin(this.questionPane, holder, { centre: true });
    }
    if (focus && holder) {
      const control = holder.querySelector("input:checked:enabled") ?? holder.querySelector("input:enabled, select:enabled, button:enabled");
      this.focusing = true;
      control?.focus({ preventScroll: true });
      this.focusing = false;
    }
    this.saveSoon();
  }

  scrollToCurrent() {
    if (this.state.current === null) return;
    requestAnimationFrame(() => {
      if (this.destroyed || this.view !== "test") return;
      const row = this.root.querySelector(`#q-${CSS.escape(String(this.state.current))}`);
      const holder = row?.classList.contains("x-q") ? row : row?.closest(".x-q");
      holder?.classList.add("is-current");
    });
  }

  step(direction) {
    if (this.skill === "writing") {
      const target = this.state.section + direction;
      if (this.sections[target]) this.showSection(target);
      return;
    }
    const all = this.allQuestions;
    const index = all.indexOf(this.state.current);
    const target = all[Math.min(all.length - 1, Math.max(0, (index < 0 ? 0 : index) + direction))];
    this.setCurrent(target, { scroll: true, focus: true });
  }

  toggleFlag(n) {
    if (n === null || n === undefined) return;
    this.state.flags = this.state.flags.includes(n) ? this.state.flags.filter(item => item !== n) : [...this.state.flags, n];
    this.saveSoon();
    this.updateNavigation();
  }

  onKey(event) {
    if (event.key === "Escape" && this.closeOverlays()) {
      event.preventDefault();
      return;
    }
    if (!this.running || this.root.querySelector("dialog[open]")) return;
    if (event.altKey && event.key === "ArrowRight") {
      event.preventDefault();
      this.step(1);
    } else if (event.altKey && event.key === "ArrowLeft") {
      event.preventDefault();
      this.step(-1);
    }
  }

  // --- Notes ------------------------------------------------------------------------------------------

  toggleNotes(open = !this.notesOpen) {
    this.notesOpen = open;
    if (this.notesPanel) this.notesPanel.hidden = !open;
    this.root.querySelector(".x-notes-tool")?.setAttribute("aria-pressed", String(open));
  }

  renderNotes(focusId) {
    const panel = this.notesPanel;
    if (!panel) return;
    const close = h("button", { class: "x-tool", type: "button", "aria-label": "Close notes" }, icon("x"));
    close.addEventListener("click", () => this.toggleNotes(false));
    const head = h("div", { class: "x-notes-head" }, h("h2", { text: "Notes" }), close);
    const notes = this.state.notes ?? [];
    panel.replaceChildren(head, notes.length
      ? h("div", { class: "x-notes-list" }, notes.map(note => this.noteCard(note)))
      : h("p", { class: "x-notes-empty", text: "Your private notes will show here. Select some text, right-click it and choose Note or Highlight." }));
    if (focusId) {
      const card = panel.querySelector(`[data-note-id="${CSS.escape(focusId)}"]`);
      card?.scrollIntoView({ block: "nearest" });
      card?.querySelector("textarea")?.focus({ preventScroll: true });
    }
  }

  noteCard(note) {
    const quote = h("button", { class: "x-note-quote", type: "button", title: "Show these words in the test",
      text: `“${note.quote.length > 140 ? `${note.quote.slice(0, 140)}…` : note.quote}”` });
    quote.addEventListener("click", () => this.showNote(note));
    const area = h("textarea", { rows: "3", "aria-label": "Your note", placeholder: "Type your note here" });
    area.value = note.text ?? "";
    area.addEventListener("input", () => {
      note.text = area.value;
      this.saveSoon();
    });
    const remove = h("button", { class: "x-tool", type: "button", "aria-label": "Delete this note", title: "Delete this note" }, icon("trash"));
    remove.addEventListener("click", () => {
      this.state.notes = this.state.notes.filter(item => item !== note);
      this.papers.get(note.key)?.repaint();
      this.renderNotes();
      this.saveSoon();
    });
    return h("div", { class: "x-note", dataset: { noteId: note.id } },
      h("div", { class: "x-note-top" }, h("span", { text: this.sections[note.section]?.label ?? "" }), remove), quote, area);
  }

  addNote(key, range, quote) {
    const note = { id: `n${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, key, section: this.state.section, range, quote: quote.slice(0, 400), text: "" };
    this.state.notes.push(note);
    this.toggleNotes(true);
    this.renderNotes(note.id);
    this.saveSoon();
  }

  openNote(id) {
    this.toggleNotes(true);
    this.renderNotes(id);
  }

  showNote(note) {
    if (note.section !== this.state.section || this.view !== "test") this.showSection(note.section);
    const mark = this.body.querySelector(`mark[data-note="${CSS.escape(note.id)}"]`);
    if (!mark) return;
    mark.scrollIntoView({ block: "center", behavior: "smooth" });
    mark.classList.add("is-flash");
    setTimeout(() => mark.classList.remove("is-flash"), 1400);
  }

  // --- Notifications, options and other overlays -------------------------------------------------------

  notify(text) {
    this.notices.unshift({ text, at: new Date() });
    this.bell?.classList.add("has-new");
    this.root.querySelector(".x-notice")?.remove();
    const notice = h("div", { class: "x-notice", role: "alert" }, icon("bell"), h("span", { text }));
    this.root.append(notice);
    setTimeout(() => notice.remove(), 8000);
  }

  showNotices() {
    this.bell?.classList.remove("has-new");
    const time = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
    this.popover(this.bell, h("div", { class: "x-pop-list" }, h("h3", { text: "Notifications" }),
      this.notices.length
        ? h("ul", {}, this.notices.map(notice => h("li", {}, h("span", { text: notice.text }), h("small", { text: time.format(notice.at) }))))
        : h("p", { text: "No notifications yet." })));
  }

  /** A small box under a header button; another click or a click elsewhere closes it. */
  popover(anchor, content) {
    const name = anchor.getAttribute("aria-label") ?? "";
    const open = this.root.querySelector(".x-pop");
    this.hidePopover?.();
    if (open && open.dataset.for === name) return;
    const box = h("div", { class: "x-pop", dataset: { for: name } }, content);
    this.root.append(box);
    const place = anchor.getBoundingClientRect();
    box.style.top = `${place.bottom + 6}px`;
    box.style.right = `${Math.max(8, Math.min(window.innerWidth - box.offsetWidth - 8, window.innerWidth - place.right))}px`;
    const outside = event => {
      if (!box.contains(event.target) && !anchor.contains(event.target)) this.hidePopover();
    };
    this.hidePopover = () => {
      box.remove();
      document.removeEventListener("pointerdown", outside, true);
      this.hidePopover = null;
    };
    document.addEventListener("pointerdown", outside, true);
    box.querySelector("input")?.focus();
  }

  /** Close the options page and any small box; true if anything was open. */
  closeOverlays() {
    const options = this.root.querySelector(".x-options");
    const open = Boolean(options || this.hidePopover);
    options?.close();
    this.hidePopover?.();
    return open;
  }

  /** The Options page, as in the test: go to submission, contrast and text size (plus help and leaving). */
  showOptions() {
    this.closeOverlays();
    const body = h("div", { class: "x-options-body" });
    const close = h("button", { class: "x-options-close", type: "button", "aria-label": "Close options" }, icon("x"));
    const overlay = h("dialog", { class: "x-options", "aria-label": "Options" }, close, body);
    overlay.addEventListener("close", () => overlay.remove());
    close.addEventListener("click", () => overlay.close());
    const row = (label, run, { value = "", danger = false } = {}) => {
      const button = h("button", { class: danger ? "x-option-row is-submit" : "x-option-row", type: "button" },
        h("span", { text: label }), value ? h("span", { class: "x-option-value", text: value }) : null, icon("right"));
      button.addEventListener("click", run);
      return button;
    };
    const back = () => {
      const button = h("button", { class: "x-options-back", type: "button" }, icon("left"), "Options");
      button.addEventListener("click", () => render("main"));
      return button;
    };
    const choices = (list, current, apply) => list.map(([value, label]) => {
      const button = h("button", { class: "x-option-row x-option-choice", type: "button", "aria-pressed": String(current === value) },
        h("span", { text: label }), current === value ? icon("check") : null);
      button.addEventListener("click", () => apply(value));
      return button;
    });
    const nameOf = (list, value) => list.find(([key]) => key === value)?.[1] ?? list[0][1];
    const render = view => {
      if (view === "main") {
        body.replaceChildren(h("h2", { text: "Options" }),
          row("Go to submission page", () => {
            overlay.close();
            this.showSubmission();
          }, { danger: true }),
          row("Contrast", () => render("contrast"), { value: nameOf(CONTRASTS, this.settings.examContrast ?? "standard") }),
          row("Text size", () => render("size"), { value: nameOf(SIZES, this.settings.examTextSize ?? "standard") }),
          row("Help", () => render("help")),
          row("Leave the test", () => {
            overlay.close();
            this.exit(true);
          }));
      } else if (view === "contrast") {
        body.replaceChildren(back(), h("h2", { text: "Contrast" }), ...choices(CONTRASTS, this.settings.examContrast ?? "standard", value => {
          this.settings = { ...this.settings, examContrast: value };
          saveSettings({ examContrast: value });
          this.applyDisplaySettings();
          render("contrast");
        }));
      } else if (view === "size") {
        body.replaceChildren(back(), h("h2", { text: "Text size" }), ...choices(SIZES, this.settings.examTextSize ?? "standard", value => {
          this.settings = { ...this.settings, examTextSize: value };
          saveSettings({ examTextSize: value });
          this.applyDisplaySettings();
          render("size");
        }));
      } else if (view === "help") {
        body.replaceChildren(back(), h("h2", { text: "Help" }), h("ul", { class: "x-help" }, this.helpTips().map(text => h("li", { text }))));
      }
      body.querySelector("button")?.focus({ preventScroll: true });
    };
    this.root.append(overlay);
    overlay.showModal();
    render("main");
  }

  helpTips() {
    return [
      ...{
        listening: [
          "Under test conditions the recording plays once and moves on to the next part by itself.",
          "Type your answers in the boxes, or choose a letter, while you listen.",
        ],
        reading: ["Drag the bar between the passage and the questions to make either side wider."],
        writing: ["Move between Task 1 and Task 2 at the bottom of the screen.", "Spelling is not checked. Copy, cut and paste work in your answer."],
      }[this.skill],
      "To highlight words or make a note, select them, right-click and choose Highlight or Note. Right-click a highlight to clear it.",
      "Your notes are listed under the Notes button at the top right.",
      ...(this.skill === "writing" ? [] : [
        "Select a question number at the bottom of the screen to go to it. A coloured line above a number shows you have answered it.",
        "Tick Review to circle the current question so you can find it again.",
      ]),
      `Alt + → and Alt + ← go to the next and previous ${this.skill === "writing" ? "task" : "question"}.`,
      "The ✓ button at the bottom right opens the submission page. Leaving the test keeps your answers so you can carry on later.",
    ];
  }

  // --- Finishing --------------------------------------------------------------------------------------

  async exit(confirmFirst) {
    if (confirmFirst && this.running) {
      const saved = this.saveDraft();
      const ok = await this.confirm("Leave the test?", saved
        ? "Your progress is saved in this browser. Reopen the test to resume where you left off."
        : "This browser couldn't save your latest answers. Leaving may lose your work.", "Leave");
      if (!ok || !this.running || this.destroyed) return;
    }
    this.destroy();
    this.onExit?.();
  }

  confirm(title, text, confirmLabel = "Submit") {
    return new Promise(resolve => {
      const cancel = h("button", { class: "x-btn x-btn-secondary", type: "submit", value: "cancel", text: "Cancel" });
      const ok = h("button", { class: "x-btn", type: "submit", value: "ok", text: confirmLabel });
      const dialog = h("dialog", { class: "x-dialog", "aria-label": title }, h("form", { method: "dialog", class: "x-dialog-body" },
        h("h2", { text: title }), typeof text === "string" ? h("p", { text }) : text, h("div", { class: "x-pre-actions" }, cancel, ok)));
      dialog.addEventListener("close", () => {
        resolve(dialog.returnValue === "ok");
        dialog.remove();
      });
      this.root.append(dialog);
      dialog.showModal();
      cancel.focus();
    });
  }

  async finish(timeUp) {
    if (this.finishing || this.destroyed) return;
    if (!timeUp) {
      const unanswered = this.skill === "writing"
        ? this.sections.filter(section => !words(this.state.essays[section.number] ?? "")).length
        : this.questions.filter(q => !answered(this.state.answers[q.n])).length;
      const flagged = this.state.flags.length;
      const parts = [];
      if (unanswered) parts.push(this.skill === "writing" ? `${unanswered} task${unanswered === 1 ? " is" : "s are"} empty.` : `${unanswered} question${unanswered === 1 ? " is" : "s are"} not answered.`);
      if (flagged) parts.push(`${flagged} question${flagged === 1 ? " is" : "s are"} marked for review.`);
      parts.push(this.state.mode === "exam" ? "You can't change your answers after you submit."
        : this.skill === "writing" ? "You can assess your writing after you submit." : "Your answers will be marked now.");
      const ok = await this.confirm("Submit your answers?", parts.join(" "));
      if (!ok || this.finishing || this.destroyed) return;
    }
    this.finishing = true;
    clearInterval(this.timer);
    this.audio?.pause();
    this.saveDraft();
    this.state.phase = "done";
    this.closeOverlays();
    this.root.querySelectorAll("dialog[open]").forEach(dialog => dialog.close());
    this.unsavedAttempt = this.buildAttempt(timeUp);
    await this.saveSubmission();
  }

  async saveSubmission() {
    const attempt = this.unsavedAttempt;
    this.screen(h("h1", { role: "status", text: "Saving your answers…" }));
    const result = await saveAttempt(attempt).catch(() => ({ failed: true }));
    if (this.destroyed) return;
    if (result.failed) {
      const retry = h("button", { class: "x-btn", type: "button", text: "Retry save" });
      retry.addEventListener("click", () => this.saveSubmission());
      const backup = h("button", { class: "x-btn x-btn-secondary", type: "button" }, icon("download"), "Download answers");
      backup.addEventListener("click", () => download(`ielts-${attempt.book}-${attempt.test}-${this.skill}.json`, JSON.stringify(attempt, null, 2)));
      this.screen(h("h1", { role: "alert", text: "Your answers couldn't be saved" }),
        h("p", { text: "Keep this tab open. Download your answers for safekeeping, then retry when storage is available." }),
        h("div", { class: "x-pre-actions" }, retry, backup));
      return;
    }
    this.unsavedAttempt = null;
    clearExamState(this.test.book, this.test.id, this.skill, this.mock);
    const warning = saveWarning(result);
    if (warning) toast(warning, "bad", 7000);
    this.renderEnd(attempt.timeUp, result.attempt);
  }

  /** The last screen: the answers are in. */
  renderEnd(timeUp, attempt) {
    const name = SKILL_NAMES[this.skill];
    const next = h("button", { class: "x-btn", type: "button", text: this.mock ? "Continue" : "See your results" });
    next.addEventListener("click", () => {
      this.destroy();
      this.onSubmitted?.(attempt);
    });
    this.screen(
      h("div", { class: "x-pre-icon" }, icon(timeUp ? "clock" : "check")),
      h("h1", { text: timeUp ? "Time is up" : "Your answers have been submitted" }),
      h("p", { text: timeUp ? `The ${name} test has ended and your answers have been submitted.` : `You have finished the ${name} test.` }),
      h("p", { class: "x-pre-note", text: this.mock ? "Continue to the next part of your mock test." : "Your attempt is saved in your logbook." }),
      h("div", { class: "x-pre-actions" }, next));
  }

  buildAttempt(timeUp) {
    const test = this.test;
    const finishedAt = new Date().toISOString();
    const attempt = {
      kind: "test", skill: this.skill, book: test.book, test: test.id, bookTitle: test.bookTitle, testTitle: test.title,
      title: `${test.bookTitle} · ${test.title}`, track: test.track, mode: this.state.mode,
      startedAt: this.state.startedAt, finishedAt, durationSec: Math.round(this.state.elapsed),
      timeLimitSec: Math.round(this.timeLimit), timeUp: Boolean(timeUp),
      reflection: "", nextStep: "",
    };
    if (this.mock) attempt.mock = { id: this.mock.id, step: this.mock.step };
    if (this.skill === "listening" || this.skill === "reading") {
      const marks = markAnswers(this.questions, this.state.answers);
      const keyed = this.questions.filter(isKeyed);
      const raw = keyed.filter(q => marks[q.n]?.correct).length;
      attempt.questions = this.questions.map(q => ({
        n: q.n, section: q.section, type: q.type, value: marks[q.n]?.value ?? "", key: q.key ?? "",
        correct: Boolean(marks[q.n]?.correct), keyed: isKeyed(q), flagged: this.state.flags.includes(q.n), tags: [],
      }));
      const max = this.data.questionCount;
      attempt.score = keyed.length
        ? { raw, max: keyed.length, total: max, band: bandFor(this.skill, test.track, raw, keyed.length) }
        : { raw: null, max: 0, total: max, band: null };
      if (keyed.length < max) attempt.score.partialKey = true;
      attempt.highlights = Object.values(this.state.highlights).reduce((sum, list) => sum + list.length, 0);
    }
    if (this.skill === "writing") {
      attempt.writing = {
        tasks: this.sections.map(section => ({
          number: section.number, text: this.state.essays[section.number] ?? "",
          words: words(this.state.essays[section.number] ?? ""), minWords: section.minWords, scores: {}, band: null,
        })),
        band: null,
      };
      attempt.score = { band: null };
    }
    if (this.state.notes?.length) attempt.notes = this.state.notes.map(note => ({ part: note.section + 1, quote: note.quote, text: note.text }));
    return attempt;
  }
}

/** Smoothly scroll `pane` so `element` sits at its top (or centre), without moving anything else. */
function scrollWithin(pane, element, { centre = false } = {}) {
  if (!pane || !element) return;
  const box = element.getBoundingClientRect();
  const view = pane.getBoundingClientRect();
  const offset = centre ? (view.height - box.height) / 2 : 12;
  pane.scrollTo({ top: pane.scrollTop + box.top - view.top - Math.max(12, offset),
    behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
}
