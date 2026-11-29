// The exam runner: a full-screen test in the style of computer-delivered IELTS.
import { h, icon, clock, words, SKILL_NAMES, TRACK_NAMES, readJson, writeJson, toast } from "../util.js";
import { getSettings, saveSettings, saveAttempt, saveWarning } from "../api.js";
import { questionsOf, markAnswers, bandFor, isKeyed } from "../marking.js";
import { groupControls, answered } from "./controls.js";
import { pageStack, paper } from "./pages.js";
import { renderPaper, textHighlighter } from "./paper.js";
import { ListeningAudio, soundCheck } from "./audio.js";

const STATE_PREFIX = "ielts.exam.v2";

export function savedExamState(book, test, skill) {
  return readJson(`${STATE_PREFIX}.${book}.${test}.${skill}`, null);
}

export function clearExamState(book, test, skill) {
  try {
    localStorage.removeItem(`${STATE_PREFIX}.${book}.${test}.${skill}`);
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
    this.key = `${STATE_PREFIX}.${test.book}.${test.id}.${skill}`;
    this.saved = readJson(this.key, null);
    this.state = this.freshState(mode);
    this.sections = this.buildSections();
    this.questions = skill === "listening" || skill === "reading" ? questionsOf(test, skill) : [];
    this.highlighting = false;
    this.preciseTimer = false;
    this.timer = null;
    this.audio = null;
    this.saveSoon = debounce(() => writeJson(this.key, this.state), 250);
  }

  freshState(mode) {
    return { version: 2, mode, phase: "intro", startedAt: null, elapsed: 0, section: 0, current: null,
      answers: {}, flags: [], highlights: {}, essays: {}, audioPosition: 0, checkStarted: null };
  }

  get data() {
    return this.test[this.skill];
  }

  buildSections() {
    const data = this.data;
    if (this.skill === "listening") return data.parts.map(part => ({ ...part, label: `Part ${part.number}` }));
    if (this.skill === "reading") return data.passages.map(passage => ({ ...passage, label: `Part ${passage.number}` }));
    if (this.skill === "writing") return data.tasks.map(task => ({ ...task, label: `Part ${task.number}`, first: null, last: null }));
    return [];
  }

  sectionQuestions(section) {
    return section.groups?.flatMap(group => group.questions.map(q => q.n)) ?? [];
  }

  get checkSeconds() {
    return Math.round((Number(this.settings.listeningCheckMinutes) || 2) * 60);
  }

  get timeLimit() {
    if (this.skill === "listening") {
      const total = this.audio?.available ? this.audio.total : 0;
      return total ? Math.ceil(total) + this.checkSeconds : this.data.timeLimit;
    }
    return this.data.timeLimit;
  }

  // --- Mounting ------------------------------------------------------------------------------

  mount() {
    this.root.replaceChildren();
    this.root.hidden = false;
    document.body.classList.add("exam-open");
    this.applyDisplaySettings();
    this.keyHandler = event => this.onKey(event);
    document.addEventListener("keydown", this.keyHandler);
    this.unloadHandler = event => {
      if (this.state.phase === "running" || this.state.phase === "checking") {
        writeJson(this.key, this.state);
        event.preventDefault();
      }
    };
    window.addEventListener("beforeunload", this.unloadHandler);
    if (this.skill === "listening") this.setupAudio();
    this.renderIntro();
  }

  applyDisplaySettings() {
    this.root.dataset.size = this.settings.examTextSize ?? "standard";
    if (this.settings.examContrast && this.settings.examContrast !== "standard") this.root.dataset.contrast = this.settings.examContrast;
    else delete this.root.dataset.contrast;
  }

  destroy() {
    clearInterval(this.timer);
    if (this.state.phase === "running" || this.state.phase === "checking") writeJson(this.key, this.state);
    this.audio?.destroy();
    document.removeEventListener("keydown", this.keyHandler);
    window.removeEventListener("beforeunload", this.unloadHandler);
    document.body.classList.remove("exam-open");
    this.root.hidden = true;
    this.root.replaceChildren();
  }

  setupAudio() {
    this.audio = new ListeningAudio(this.data.parts, {
      onPart: number => {
        if (this.state.mode === "exam" && this.state.phase === "running") {
          const index = this.sections.findIndex(section => section.number === number);
          if (index >= 0 && index !== this.state.section) this.showSection(index, { announce: true });
        }
        this.updatePlayer();
      },
      onTime: position => {
        this.state.audioPosition = position;
        this.updatePlayer();
      },
      onEnded: () => this.audioFinished(),
      onError: part => toast(`The recording for Part ${part?.number ?? ""} couldn't play.`, "bad"),
    });
    this.audio.setVolume(Number(this.settings.volume ?? 0.8));
  }

  // --- Intro -----------------------------------------------------------------------------------

  renderIntro() {
    const test = this.test;
    const data = this.data;
    const name = SKILL_NAMES[this.skill];
    const resume = this.saved && ["running", "checking"].includes(this.saved.phase);
    const minutes = Math.round(this.timeLimit / 60);
    const facts = {
      listening: [
        `There are ${data.questionCount} questions in four parts. Each question carries one mark.`,
        this.audio?.available ? `The recording lasts about ${Math.round(this.audio.total / 60)} minutes and plays once, without pauses, in the exam mode.` : "This test has no recording in your library yet.",
        `When the recording ends you have ${Math.round(this.checkSeconds / 60)} minutes to check your answers, as in the computer-delivered test.`,
        "Answer as you listen. You can move between parts and change answers at any time.",
      ],
      reading: [
        `There are ${data.questionCount} questions in three parts. Each question carries one mark.`,
        `You have ${minutes} minutes. There is no extra time to transfer answers.`,
        "Drag the divider to resize the passage and questions. Use Highlight to mark the passage.",
      ],
      writing: [
        "There are two tasks. Spend about 20 minutes on Task 1 and 40 minutes on Task 2.",
        "Task 1: write at least 150 words. Task 2: write at least 250 words. Task 2 counts twice as much.",
        `You have ${minutes} minutes in total. The word count is shown under your answer.`,
      ],
    }[this.skill];

    const modeChoice = this.saved && resume ? null : h("div", { class: "x-modes", role: "radiogroup", "aria-label": "Mode" },
      ...[
        ["exam", "Exam conditions", this.skill === "listening" ? "Timed, recording plays once without pausing, submit at the end." : "Timed with automatic submission when time runs out."],
        ["practice", "Practice mode", this.skill === "listening" ? "Pause, rewind and replay parts. The timer counts up." : "The timer counts up and nothing is submitted automatically."],
      ].map(([value, title, note]) => {
        const radio = h("input", { type: "radio", name: "mode", value });
        radio.checked = this.state.mode === value;
        radio.addEventListener("change", () => { this.state.mode = value; });
        return h("label", {}, radio, h("span", {}, h("b", { text: title }), h("small", { text: note })));
      }));

    const start = h("button", { class: "x-btn", type: "button" }, icon("play"), resume ? "Resume test" : "Start test");
    start.addEventListener("click", () => {
      if (resume) this.state = { ...this.freshState(this.saved.mode), ...this.saved };
      this.start();
    });
    const actions = h("div", { class: "x-intro-actions" }, start);
    if (resume) {
      const restart = h("button", { class: "x-btn x-btn-secondary", type: "button", text: "Start again" });
      restart.addEventListener("click", () => {
        this.saved = null;
        clearExamState(test.book, test.id, this.skill);
        this.renderIntro();
      });
      actions.append(restart);
    }
    if (this.skill === "listening") {
      const check = h("button", { class: "x-btn x-btn-secondary", type: "button" }, icon("volume"), "Play sound check");
      check.addEventListener("click", () => soundCheck(Number(this.settings.volume ?? 0.8)));
      actions.append(check);
    }
    const leave = h("button", { class: "x-btn x-btn-secondary", type: "button", text: "Back" });
    leave.addEventListener("click", () => this.exit(false));
    actions.append(leave);

    this.root.replaceChildren(
      this.header({ intro: true }),
      h("div", { class: "x-body", style: { gridRow: "2 / 4" } },
        h("div", { class: "x-intro" },
          h("div", { class: "x-intro-card" },
            this.mock ? h("p", { class: "x-sub", text: `Full mock test · module ${this.mock.step} of ${this.mock.total}` }) : null,
            h("h1", { text: `${name}` }),
            h("p", { class: "x-sub", text: `${test.bookTitle} · ${test.title} · ${TRACK_NAMES[test.track] ?? ""}` }),
            h("h2", { text: "Time" }),
            h("p", { text: this.skill === "listening" && this.audio?.available
              ? `About ${Math.round(this.audio.total / 60)} minutes of recording, then ${Math.round(this.checkSeconds / 60)} minutes to check.`
              : `${minutes} minutes` }),
            h("h2", { text: "Instructions to candidates" }),
            h("ul", {}, h("li", { text: "Answer all the questions." }), h("li", { text: "You can change your answers at any time during the test." })),
            h("h2", { text: "Information for candidates" }),
            h("ul", {}, facts.map(fact => h("li", { text: fact }))),
            data.note ? h("div", { class: "x-audio-note" }, icon("info"), h("span", { text: data.note })) : null,
            this.skill === "listening" && !this.audio?.available ? h("div", { class: "x-audio-note" }, icon("alert"),
              h("span", { text: "No recording yet. Add the audio files to data/sources/audio/IELTS NN, then run tools/organize_audio.py and tools/build_library.py. You can still practise with a 30-minute timer." })) : null,
            resume ? h("p", { class: "x-sub", text: "Your answers from last time are saved. Resume to carry on where you stopped." }) : null,
            modeChoice ? h("h2", { text: "Mode" }) : null,
            modeChoice,
            actions))),
      h("div"));
    start.focus();
  }

  // --- Running -------------------------------------------------------------------------------------

  async start() {
    const resuming = this.state.phase === "running" || this.state.phase === "checking";
    this.state.phase = this.state.phase === "checking" ? "checking" : "running";
    this.state.startedAt ??= new Date().toISOString();
    this.state.current ??= this.sections[0]?.first ?? null;
    this.renderShell();
    this.showSection(this.state.section ?? 0);
    if (this.skill === "listening" && this.audio?.available && this.state.phase === "running") {
      try {
        if (resuming && this.state.audioPosition) await this.audio.seekTotal(this.state.audioPosition);
        if (this.state.mode === "exam") await this.audio.play(this.audio.index, this.audio.element.currentTime);
      } catch (error) {
        toast("The browser blocked the recording. Press play in practice mode, or click anywhere and try again.", "bad", 7000);
      }
    }
    this.lastTick = performance.now();
    this.timer = setInterval(() => this.tick(), 500);
    this.tick();
    this.saveSoon();
  }

  tick() {
    const now = performance.now();
    const delta = (now - (this.lastTick ?? now)) / 1000;
    this.lastTick = now;
    if (this.state.phase !== "running" && this.state.phase !== "checking") return;
    this.state.elapsed += delta;
    const remaining = this.remaining();
    this.updateTimer(remaining);
    if (this.state.mode === "exam" && remaining !== null && remaining <= 0) this.finish(true);
    if (Math.round(this.state.elapsed) % 5 === 0) this.saveSoon();
  }

  remaining() {
    if (this.state.mode !== "exam") return null;
    if (this.skill === "listening" && this.audio?.available) {
      if (this.state.phase === "checking") {
        const since = (Date.now() - (this.state.checkStarted ?? Date.now())) / 1000;
        return this.checkSeconds - since;
      }
      return Math.max(0, this.audio.total - this.audio.position()) + this.checkSeconds;
    }
    return this.timeLimit - this.state.elapsed;
  }

  audioFinished() {
    if (this.state.mode !== "exam") {
      this.updatePlayer();
      return;
    }
    this.state.phase = "checking";
    this.state.checkStarted = Date.now();
    this.saveSoon();
    const banner = h("div", { class: "x-check-banner", role: "status" }, icon("clock"),
      `The recording has finished. You have ${Math.round(this.checkSeconds / 60)} minutes to check your answers.`);
    this.root.querySelector(".x-check-banner")?.remove();
    this.root.querySelector(".x-banner")?.after(banner);
  }

  updateTimer(remaining) {
    const button = this.root.querySelector(".x-timer");
    if (!button) return;
    const label = button.querySelector("span");
    if (remaining === null) {
      label.textContent = `Time used ${clock(this.state.elapsed)}`;
      button.classList.remove("is-low");
      return;
    }
    const seconds = Math.max(0, remaining);
    const low = seconds <= 5 * 60;
    button.classList.toggle("is-low", low);
    if (this.preciseTimer || seconds < 60) label.textContent = `${clock(seconds)} left`;
    else {
      const left = Math.ceil(seconds / 60);
      label.textContent = `${left} minute${left === 1 ? "" : "s"} left`;
    }
  }

  // --- Layout ------------------------------------------------------------------------------------

  header({ intro = false } = {}) {
    const settings = this.settings;
    const candidate = [settings.candidateName || "Candidate", settings.candidateNumber].filter(Boolean).join(" · ");
    const bar = h("header", { class: "x-header" },
      h("span", { class: "x-logo", "aria-label": "IELTS" }, "IELTS"),
      h("span", { class: "x-candidate" }, icon("user"), h("span", { text: candidate })));
    if (intro) {
      bar.append(h("span", { class: "x-timer", style: { cursor: "default" } }, h("span", { text: `${SKILL_NAMES[this.skill]} test` })));
      return bar;
    }
    const timer = h("button", { class: "x-timer", type: "button", title: "Show minutes or seconds" }, icon("clock"), h("span", { text: "" }));
    timer.addEventListener("click", () => {
      this.preciseTimer = !this.preciseTimer;
      this.updateTimer(this.remaining());
    });
    const tools = h("div", { class: "x-tools" });
    if (this.skill === "listening") {
      const volume = h("input", { type: "range", min: "0", max: "1", step: "0.05", "aria-label": "Volume" });
      volume.value = String(settings.volume ?? 0.8);
      volume.addEventListener("input", () => {
        this.audio?.setVolume(Number(volume.value));
        this.settings = { ...this.settings, volume: Number(volume.value) };
      });
      volume.addEventListener("change", () => saveSettings({ volume: Number(volume.value) }));
      tools.append(h("label", { class: "x-volume" }, icon("volume"), volume));
    }
    if (this.skill !== "writing") {
      const highlight = h("button", { class: "x-tool x-highlight-tool", type: "button", "aria-pressed": String(this.highlighting), title: "Select text (or drag over a page) to highlight it (H)" }, icon("highlight"), h("span", { text: "Highlight" }));
      highlight.addEventListener("click", () => this.toggleHighlight(highlight));
      tools.append(highlight);
    }
    const help = h("button", { class: "x-tool", type: "button" }, icon("help"), h("span", { text: "Help" }));
    help.addEventListener("click", () => this.showHelp());
    const hide = h("button", { class: "x-tool", type: "button" }, icon("hide"), h("span", { text: "Hide" }));
    hide.addEventListener("click", () => this.hideScreen());
    const gear = h("button", { class: "x-tool", type: "button", "aria-label": "Settings" }, icon("settings"));
    gear.addEventListener("click", () => this.showSettings());
    const exit = h("button", { class: "x-tool", type: "button", title: "Leave the test (answers are kept)" }, icon("x"), h("span", { text: "Exit" }));
    exit.addEventListener("click", () => this.exit(true));
    tools.append(help, hide, gear, exit);
    bar.append(timer, tools);
    return bar;
  }

  renderShell() {
    this.body = h("div", { class: "x-body" });
    this.banner = h("div", { class: "x-banner" });
    this.footer = h("footer", { class: "x-footer" });
    this.root.replaceChildren(this.header(), this.banner, this.body, this.footer);
    this.root.classList.toggle("x-highlighting", this.highlighting);
    if (this.state.phase === "checking") this.audioFinished();
  }

  showSection(index, { announce = false } = {}) {
    if (!this.sections[index]) return;
    this.state.section = index;
    const section = this.sections[index];
    if (!this.sectionQuestions(section).includes(this.state.current)) this.state.current = section.first ?? null;
    this.renderBanner(section);
    this.renderBody(section);
    this.renderFooter();
    if (announce) toast(`${section.label} has started.`, "info", 2500);
    this.saveSoon();
  }

  renderBanner(section) {
    const name = section.label;
    let text = "";
    if (this.skill === "listening") text = `Listen and answer questions ${section.first}–${section.last}.`;
    if (this.skill === "reading") text = `Read the text and answer questions ${section.first}–${section.last}.`;
    if (this.skill === "writing") text = `You should spend about ${section.minutes} minutes on this task. Write at least ${section.minWords} words.`;
    const status = h("div", { class: "x-status" });
    if (this.state.mode === "practice") status.append(h("span", { class: "badge", text: "Practice mode" }));
    this.banner.replaceChildren(h("div", {}, h("h2", { text: name }), h("p", { text })), status);
  }

  renderBody(section) {
    if (this.skill === "listening") this.renderListening(section);
    else if (this.skill === "reading") this.renderReading(section);
    else if (this.skill === "writing") this.renderWriting(section);
  }

  hooks() {
    return {
      onAnswer: (n, value) => this.setAnswer(n, value),
      onFocus: n => this.setCurrent(n, { scroll: false }),
    };
  }

  pagesWithGroups(pages, groups) {
    const container = h("div", { class: "x-pages" });
    const placed = new Set();
    const stackOptions = {
      highlights: this.state.highlights,
      isHighlighting: () => this.highlighting,
      onChange: () => this.saveSoon(),
      label: "Question page",
    };
    for (const page of pages) {
      container.append(...pageStack([page], stackOptions).children);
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

  /** A question paper or passage as text, with its answer places live and text highlighting. */
  textPaper(html, section, key) {
    const node = renderPaper(html, section, this.state, this.hooks());
    this.state.highlights[key] ??= [];
    textHighlighter(node, this.state.highlights[key], { isActive: () => this.highlighting, onChange: () => this.saveSoon() });
    return node;
  }

  // The question paper and the answer boxes side by side, so you never scroll between them while
  // the recording plays. In practice mode the player stays above both. A paper from the website is
  // text with the answer boxes in it, as in the computer-delivered test.
  renderListening(section) {
    const notices = [];
    if (!this.audio?.available) {
      notices.push(h("div", { class: "x-audio-note" }, icon("alert"),
        h("span", { text: "No recording for this test yet, so this is a reading-only practice. Add the audio and run tools/organize_audio.py to sit it properly." })));
    } else if (!section.audio) {
      notices.push(h("div", { class: "x-audio-note" }, icon("alert"), h("span", { text: `Part ${section.number} has no recording in your library.` })));
    }
    if (section.html) {
      const sheet = h("div", { class: "x-scroll x-sheet", tabindex: "0", "aria-label": "Question paper" },
        h("div", { class: "x-pane-tools" }, h("p", { class: "x-pane-title", text: `Questions ${section.first}–${section.last}` })),
        ...notices,
        this.textPaper(section.html, section, `listening-${section.number}`));
      const player = this.state.mode === "practice" && this.audio?.available ? this.player() : null;
      this.body.replaceChildren(h("div", { class: "x-listening x-listening-text" }, player, sheet));
      this.paperPane = sheet;
      this.questionPane = sheet;
      this.scrollToCurrent(false);
      return;
    }
    const paper = h("div", { class: "x-scroll", tabindex: "0", "aria-label": "Question paper" },
      h("div", { class: "x-pane-tools" }, h("p", { class: "x-pane-title", text: `Questions ${section.first}–${section.last}` })),
      ...notices,
      pageStack(section.pages, { highlights: this.state.highlights, isHighlighting: () => this.highlighting, onChange: () => this.saveSoon(), label: "Question page" }));
    const answers = h("div", { class: "x-scroll", "aria-label": "Answers" },
      h("div", { class: "x-pane-tools" }, h("p", { class: "x-pane-title", text: "Your answers" })),
      h("div", { class: "x-groups" }, section.groups.map(group => groupControls(group, this.state, this.hooks()))));
    const split = h("div", { class: "x-split" });
    split.style.setProperty("--left", `${this.state.splitAt ?? 58}%`);
    const divider = h("div", { class: "x-divider", role: "separator", tabindex: "0", "aria-label": "Resize the question paper and answers", "aria-orientation": "vertical" });
    this.makeResizable(divider, split);
    split.append(paper, divider, answers);
    const player = this.state.mode === "practice" && this.audio?.available ? this.player() : null;
    this.body.replaceChildren(h("div", { class: "x-listening" }, player, split));
    this.paperPane = paper;
    this.questionPane = answers;
    this.scrollToCurrent(false);
  }

  /** Bring the question page that holds question n into view in the Listening paper pane. */
  showPaperFor(n) {
    const group = this.sections[this.state.section]?.groups?.find(item => n >= item.first && n <= item.last);
    const page = group?.page && this.paperPane?.querySelector(`#page-${group.page}`);
    if (page) scrollWithin(this.paperPane, page);
  }

  renderReading(section) {
    const split = h("div", { class: "x-split" });
    split.style.setProperty("--left", `${this.state.splitAt ?? 50}%`);
    const asText = typeof section.textHtml === "string";
    const left = h("div", { class: "x-scroll", tabindex: "0", "aria-label": "Reading passage" },
      h("div", { class: "x-pane-tools" }, h("p", { class: "x-pane-title", text: `Reading Passage ${section.number}${section.title && !/^Reading Passage/i.test(section.title) ? `: ${section.title}` : ""}` })),
      asText ? this.textPaper(section.textHtml, section, `reading-${section.number}-text`)
        : pageStack(section.textPages, { highlights: this.state.highlights, isHighlighting: () => this.highlighting, onChange: () => this.saveSoon(), label: "Passage" }));
    const right = h("div", { class: "x-scroll", "aria-label": "Questions" },
      h("div", { class: "x-pane-tools" }, h("p", { class: "x-pane-title", text: `Questions ${section.first}–${section.last}` })),
      asText ? this.textPaper(section.questionsHtml, section, `reading-${section.number}-questions`)
        : this.pagesWithGroups(section.questionPages, section.groups));
    const divider = h("div", { class: "x-divider", role: "separator", tabindex: "0", "aria-label": "Resize the passage and questions", "aria-orientation": "vertical" });
    this.makeResizable(divider, split);
    split.append(left, divider, right);
    this.body.replaceChildren(split);
    this.questionPane = right;
    this.scrollToCurrent(false);
  }

  makeResizable(divider, split) {
    const set = value => {
      const clamped = Math.min(80, Math.max(20, value));
      this.state.splitAt = clamped;
      split.style.setProperty("--left", `${clamped}%`);
    };
    divider.addEventListener("pointerdown", event => {
      divider.setPointerCapture(event.pointerId);
      const move = moveEvent => {
        const box = split.getBoundingClientRect();
        const vertical = getComputedStyle(split).gridTemplateRows.split(" ").length > 2 && window.innerWidth <= 900;
        set(vertical ? ((moveEvent.clientY - box.top) / box.height) * 100 : ((moveEvent.clientX - box.left) / box.width) * 100);
      };
      const up = () => {
        divider.removeEventListener("pointermove", move);
        divider.removeEventListener("pointerup", up);
        this.saveSoon();
      };
      divider.addEventListener("pointermove", move);
      divider.addEventListener("pointerup", up);
    });
    divider.addEventListener("keydown", event => {
      if (event.key === "ArrowLeft") set((this.state.splitAt ?? 50) - 5);
      if (event.key === "ArrowRight") set((this.state.splitAt ?? 50) + 5);
    });
  }

  renderWriting(section) {
    const split = h("div", { class: "x-split" });
    split.style.setProperty("--left", `${this.state.splitAt ?? 50}%`);
    const prompt = h("details", { class: "x-prompt-text" }, h("summary", { text: "Show the task as text" }), h("div", { text: section.prompt ?? "" }));
    // A task from the website is text with its chart; one from the book is its page.
    const left = section.html
      ? h("div", { class: "x-scroll" }, renderPaper(section.html, { groups: [] }, this.state, this.hooks()))
      : h("div", { class: "x-scroll" }, pageStack(section.pages, { label: `Writing Task ${section.number}` }), section.prompt ? prompt : null);
    const textarea = h("textarea", { spellcheck: "false", autocorrect: "off", autocapitalize: "sentences", "aria-label": `Your answer to Writing Task ${section.number}` });
    textarea.value = this.state.essays[section.number] ?? "";
    const count = h("span");
    const target = h("span");
    const update = () => {
      const total = words(textarea.value);
      count.replaceChildren("Word count: ", h("b", { text: String(total) }));
      target.textContent = total < section.minWords ? `${section.minWords - total} more words needed` : "Minimum length reached";
      target.className = total < section.minWords ? "under" : "";
    };
    textarea.addEventListener("input", () => {
      this.state.essays[section.number] = textarea.value;
      update();
      this.renderFooter();
      this.saveSoon();
    });
    update();
    const right = h("div", { class: "x-scroll" }, h("div", { class: "x-editor" }, textarea, h("div", { class: "x-wordcount" }, count, target)));
    const divider = h("div", { class: "x-divider", role: "separator", tabindex: "0", "aria-label": "Resize the task and answer", "aria-orientation": "vertical" });
    this.makeResizable(divider, split);
    split.append(left, divider, right);
    this.body.replaceChildren(split);
    setTimeout(() => textarea.focus({ preventScroll: true }), 50);
  }

  player() {
    const bar = h("div", { class: "x-player" });
    const toggle = h("button", { class: "x-btn x-btn-secondary", type: "button" }, icon("play"), h("span", { text: "Play" }));
    const range = h("input", { type: "range", min: "0", max: String(Math.ceil(this.audio.total)), step: "1", "aria-label": "Position in the recording" });
    const time = h("span", { class: "x-time" });
    const partStart = h("button", { class: "x-btn x-btn-secondary", type: "button", title: "Back to the start of this part" }, icon("replay"), h("span", { text: "Restart part" }));
    const back = h("button", { class: "x-btn x-btn-secondary", type: "button", title: "Back 10 seconds" }, "−10 s");
    toggle.addEventListener("click", async () => {
      if (this.audio.paused) await this.audio.play(this.audio.index, this.audio.element.currentTime).catch(() => toast("The recording couldn't play.", "bad"));
      else this.audio.pause();
      this.updatePlayer();
    });
    range.addEventListener("input", () => this.audio.seekTotal(Number(range.value)));
    back.addEventListener("click", () => this.audio.seekTotal(Math.max(0, this.audio.position() - 10)));
    partStart.addEventListener("click", () => {
      const index = this.audio.parts.findIndex(part => part.number === this.sections[this.state.section].number);
      this.audio.seekTotal(this.audio.partStart(Math.max(0, index)) + 0.01);
    });
    bar.append(toggle, back, partStart, range, time);
    this.playerParts = { toggle, range, time };
    this.updatePlayer();
    return bar;
  }

  updatePlayer() {
    if (!this.playerParts || !this.audio) return;
    const { toggle, range, time } = this.playerParts;
    if (!toggle.isConnected) return;
    toggle.replaceChildren(icon(this.audio.paused ? "play" : "pause"), h("span", { text: this.audio.paused ? "Play" : "Pause" }));
    range.value = String(Math.floor(this.audio.position()));
    time.textContent = `${clock(this.audio.position())} / ${clock(this.audio.total)}`;
  }

  renderFooter() {
    const footer = this.footer;
    if (!footer) return;
    const review = h("label", { class: "x-review", title: "Flag the current question to review later" });
    if (this.skill !== "writing") {
      const box = h("input", { type: "checkbox" });
      box.checked = this.state.flags.includes(this.state.current);
      box.disabled = this.state.current === null;
      box.addEventListener("change", () => this.toggleFlag(this.state.current));
      review.append(box, "Review");
    }
    const parts = h("nav", { class: "x-parts", "aria-label": "Test parts and questions" });
    this.sections.forEach((section, index) => {
      const active = index === this.state.section;
      const numbers = this.sectionQuestions(section);
      const done = numbers.filter(n => answered(this.state.answers[n])).length;
      const button = h("button", { class: active ? "x-part is-active" : "x-part", type: "button", "aria-current": active ? "step" : undefined },
        h("b", { text: section.label }));
      if (this.skill === "writing") {
        button.append(h("span", { class: "count", text: `${words(this.state.essays[section.number] ?? "")} words` }));
      } else if (!active) {
        button.append(h("span", { class: "count", text: `${done} of ${numbers.length}` }));
      }
      button.addEventListener("click", () => {
        if (!active) this.showSection(index);
      });
      parts.append(button);
      if (active && numbers.length) {
        const nav = h("div", { class: "x-qnav" });
        for (const n of numbers) {
          const classes = ["x-qbtn"];
          if (answered(this.state.answers[n])) classes.push("is-answered");
          if (n === this.state.current) classes.push("is-current");
          if (this.state.flags.includes(n)) classes.push("is-flagged");
          const q = h("button", { class: classes.join(" "), type: "button", text: n,
            "aria-label": `Question ${n}${answered(this.state.answers[n]) ? ", answered" : ""}${this.state.flags.includes(n) ? ", flagged for review" : ""}` });
          q.addEventListener("click", () => this.setCurrent(n, { scroll: true, focus: true }));
          nav.append(q);
        }
        parts.append(nav);
      }
    });
    const previous = h("button", { class: "x-arrow", type: "button", "aria-label": this.skill === "writing" ? "Previous part" : "Previous question" }, icon("left"));
    const next = h("button", { class: "x-arrow", type: "button", "aria-label": this.skill === "writing" ? "Next part" : "Next question" }, icon("right"));
    previous.addEventListener("click", () => this.step(-1));
    next.addEventListener("click", () => this.step(1));
    const submit = h("button", { class: "x-submit", type: "button", title: "Finish and submit" }, icon("check"), h("span", { text: "Submit" }));
    submit.addEventListener("click", () => this.finish(false));
    footer.replaceChildren(this.skill === "writing" ? h("span") : review, parts, h("div", { class: "x-arrows" }, previous, next), submit);
  }

  // --- Answers and navigation ------------------------------------------------------------------------

  setAnswer(n, value) {
    this.state.answers[n] = value;
    this.state.current = n;
    this.saveSoon();
    this.renderFooter();
  }

  setCurrent(n, { scroll = true, focus = false } = {}) {
    if (n === null || n === undefined) return;
    const index = this.sections.findIndex(section => this.sectionQuestions(section).includes(n));
    this.state.current = n;
    if (index >= 0 && index !== this.state.section) {
      this.showSection(index);
    } else {
      this.renderFooter();
    }
    this.root.querySelectorAll(".x-q.is-current").forEach(node => node.classList.remove("is-current"));
    const row = this.root.querySelector(`#q-${CSS.escape(String(n))}`);
    const holder = row?.classList.contains("x-q") ? row : row?.closest(".x-q");
    holder?.classList.add("is-current");
    if (scroll && this.skill === "listening" && holder) {
      // Both panes move together, so each is scrolled directly: a smooth scrollIntoView is
      // cancelled as soon as another scroll starts.
      this.showPaperFor(n);
      scrollWithin(this.questionPane, holder, { centre: true });
    } else if (scroll) {
      holder?.scrollIntoView({ block: "center", behavior: "smooth" });
    }
    if (focus) holder?.querySelector("input, select")?.focus({ preventScroll: true });
    this.saveSoon();
  }

  scrollToCurrent(smooth = true) {
    if (this.state.current === null) return;
    requestAnimationFrame(() => {
      const row = this.root.querySelector(`#q-${CSS.escape(String(this.state.current))}`);
      const holder = row?.classList.contains("x-q") ? row : row?.closest(".x-q");
      holder?.classList.add("is-current");
      if (smooth && holder) holder.scrollIntoView({ block: "center" });
    });
  }

  step(direction) {
    if (this.skill === "writing") {
      const target = this.state.section + direction;
      if (this.sections[target]) this.showSection(target);
      return;
    }
    const all = this.sections.flatMap(section => this.sectionQuestions(section));
    const index = all.indexOf(this.state.current);
    const target = all[Math.min(all.length - 1, Math.max(0, (index < 0 ? 0 : index) + direction))];
    this.setCurrent(target, { scroll: true, focus: true });
  }

  toggleFlag(n) {
    if (n === null || n === undefined) return;
    this.state.flags = this.state.flags.includes(n) ? this.state.flags.filter(item => item !== n) : [...this.state.flags, n];
    this.saveSoon();
    this.renderFooter();
  }

  toggleHighlight(button) {
    this.highlighting = !this.highlighting;
    this.root.classList.toggle("x-highlighting", this.highlighting);
    (button ?? this.root.querySelector(".x-highlight-tool"))?.setAttribute("aria-pressed", String(this.highlighting));
  }

  onKey(event) {
    if (this.state.phase !== "running" && this.state.phase !== "checking") return;
    const typing = event.target.closest?.("input[type='text'], textarea, select");
    if (event.altKey && event.key === "ArrowRight") { event.preventDefault(); this.step(1); }
    else if (event.altKey && event.key === "ArrowLeft") { event.preventDefault(); this.step(-1); }
    else if (!typing && (event.key === "h" || event.key === "H") && this.skill !== "writing") this.toggleHighlight();
  }

  // --- Dialogs ---------------------------------------------------------------------------------------

  dialog(title, ...content) {
    const close = h("button", { class: "x-btn", type: "submit", text: "Close", value: "close" });
    const dialog = h("dialog", { class: "x-dialog" }, h("form", { method: "dialog", class: "x-dialog-body" }, h("h2", { text: title }), ...content, h("div", { class: "x-intro-actions" }, close)));
    dialog.addEventListener("close", () => dialog.remove());
    this.root.append(dialog);
    dialog.showModal();
    return dialog;
  }

  showHelp() {
    const tips = {
      listening: ["The recording plays once in exam mode and moves to the next part by itself.", "Type answers into the boxes in the question paper, or click a letter, as you listen."],
      reading: ["Drag the divider between the passage and the questions to change their widths.", "Highlight: switch it on, then select words in the passage. Click a highlight to remove it."],
      writing: ["Switch tasks with Part 1 and Part 2 at the bottom of the screen.", "Copy, cut and paste work in the answer box. Spelling is not checked, as in the real test."],
    }[this.skill];
    this.dialog("Help",
      h("ul", {}, [
        ...tips,
        "Click a question number at the bottom to go to it. Answered questions are underlined.",
        "Tick Review to flag the current question. Flagged numbers are circled.",
        "Alt + → and Alt + ← move to the next and previous question.",
        "Submit (✓) ends the test and marks it. Exit keeps your answers so you can resume.",
      ].map(text => h("li", { text }))));
  }

  showSettings() {
    const sizes = [["standard", "Standard"], ["large", "Large"], ["xlarge", "Extra large"]];
    const contrasts = [["standard", "Black on white"], ["dark", "White on black"], ["yellow", "Yellow on black"]];
    const group = (legend, name, options, current, apply) => h("fieldset", {}, h("legend", { text: legend }),
      options.map(([value, label]) => {
        const radio = h("input", { type: "radio", name, value });
        radio.checked = current === value;
        radio.addEventListener("change", () => apply(value));
        return h("label", {}, radio, label);
      }));
    this.dialog("Settings", h("div", { class: "x-settings-grid" },
      group("Text size", "size", sizes, this.settings.examTextSize ?? "standard", value => {
        this.settings = { ...this.settings, examTextSize: value };
        saveSettings({ examTextSize: value });
        this.applyDisplaySettings();
      }),
      group("Colours", "contrast", contrasts, this.settings.examContrast ?? "standard", value => {
        this.settings = { ...this.settings, examContrast: value };
        saveSettings({ examContrast: value });
        this.applyDisplaySettings();
      })));
  }

  hideScreen() {
    const cover = h("div", { class: "x-hidden" }, h("div", {}, h("h2", { text: "Screen hidden" }),
      h("p", { text: "The timer is still running. Click Show to return to the test." })));
    const show = h("button", { class: "x-btn", type: "button", text: "Show" });
    show.addEventListener("click", () => cover.remove());
    cover.firstChild.append(show);
    this.body.append(cover);
    show.focus();
  }

  // --- Finishing --------------------------------------------------------------------------------------

  async exit(confirmFirst) {
    if (confirmFirst && this.state.phase !== "intro") {
      writeJson(this.key, this.state);
      this.audio?.pause();
      const ok = await this.confirm("Leave the test?", "Your answers are saved on this computer. Open the test again to resume where you stopped.", "Leave");
      if (!ok) {
        if (this.state.mode === "exam" && this.skill === "listening" && this.state.phase === "running") this.audio?.play().catch(() => {});
        return;
      }
    }
    this.destroy();
    this.onExit?.();
  }

  confirm(title, text, confirmLabel = "Submit") {
    return new Promise(resolve => {
      const cancel = h("button", { class: "x-btn x-btn-secondary", type: "submit", value: "cancel", text: "Cancel" });
      const ok = h("button", { class: "x-btn", type: "submit", value: "ok", text: confirmLabel });
      const dialog = h("dialog", { class: "x-dialog" }, h("form", { method: "dialog", class: "x-dialog-body" },
        h("h2", { text: title }), typeof text === "string" ? h("p", { text }) : text, h("div", { class: "x-intro-actions" }, cancel, ok)));
      dialog.addEventListener("close", () => {
        resolve(dialog.returnValue === "ok");
        dialog.remove();
      });
      this.root.append(dialog);
      dialog.showModal();
      ok.focus();
    });
  }

  async finish(timeUp) {
    if (this.finishing) return;
    if (!timeUp) {
      const unanswered = this.skill === "writing"
        ? this.sections.filter(section => !words(this.state.essays[section.number] ?? "")).length
        : this.questions.filter(q => !answered(this.state.answers[q.n])).length;
      const flagged = this.state.flags.length;
      const parts = [];
      if (unanswered) parts.push(this.skill === "writing" ? `${unanswered} task${unanswered === 1 ? " is" : "s are"} empty.` : `${unanswered} question${unanswered === 1 ? " is" : "s are"} unanswered.`);
      if (flagged) parts.push(`${flagged} question${flagged === 1 ? " is" : "s are"} flagged for review.`);
      parts.push(this.state.mode === "exam" ? "You can't change your answers after you submit." : "Your answers will be marked now.");
      const ok = await this.confirm("Submit your answers?", parts.join(" "));
      if (!ok) return;
    }
    this.finishing = true;
    clearInterval(this.timer);
    this.audio?.pause();
    this.state.phase = "done";
    const attempt = this.buildAttempt(timeUp);
    const result = await saveAttempt(attempt);
    clearExamState(this.test.book, this.test.id, this.skill);
    const warning = saveWarning(result);
    if (warning) toast(warning, "bad", 7000);
    else toast(timeUp ? "Time is up. Your answers have been submitted." : "Test submitted and saved to your logbook.", "good");
    this.destroy();
    this.onSubmitted?.(result.attempt);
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
    return attempt;
  }
}

function debounce(fn, wait) {
  let timer;
  return () => {
    clearTimeout(timer);
    timer = setTimeout(fn, wait);
  };
}

/** Smoothly scroll `pane` so `element` sits at its top (or centre), without moving anything else. */
function scrollWithin(pane, element, { centre = false } = {}) {
  if (!pane || !element) return;
  const box = element.getBoundingClientRect();
  const view = pane.getBoundingClientRect();
  const offset = centre ? (view.height - box.height) / 2 : 12;
  pane.scrollTo({ top: pane.scrollTop + box.top - view.top - offset, behavior: "smooth" });
}
