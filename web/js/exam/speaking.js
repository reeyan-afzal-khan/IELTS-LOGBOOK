// Speaking: a recorded examiner or a device voice runs Parts 1, 2 and 3 with optional captions. Each part is
// recorded so you can listen back and mark yourself. The examiner's words are written for this
// app; the questions and the Part 2 card come from the library.
import { h, icon, clock, toast } from "../util.js";
import { getSettings, saveSettings, saveAttempt, saveWarning, uploadRecording, libraryUrl } from "../api.js";

export const EXAMINER_CHECK = "Hello. This is how the examiner will sound in this test. Can you hear me clearly?";

const PARTS = {
  1: "Introduction and interview. About 4 to 5 minutes.",
  2: "Long turn. One minute to prepare, then talk for up to two minutes.",
  3: "Discussion. About 4 to 5 minutes.",
};
const SIZES = [["standard", "Regular"], ["large", "Large"], ["xlarge", "Extra large"]];
const CONTRASTS = [["standard", "Black on white"], ["dark", "White on black"], ["yellow", "Yellow on black"]];

// Part 1 always opens with questions about the candidate. One of these sets is used per test.
const OPENERS = [
  { lead: "Let's talk about what you do.", questions: ["Do you work, or are you a student?", "What do you enjoy most about your work or your studies? [Why?]", "Is there anything you would like to change about it? [Why/Why not?]"] },
  { lead: "Let's talk about where you live.", questions: ["Do you live in a house or a flat?", "What do you like most about the place where you live? [Why?]", "Would you like to live somewhere else in the future? [Why/Why not?]"] },
  { lead: "Let's talk about your home town.", questions: ["Where is your home town?", "What do you like most about it? [Why?]", "Has your home town changed much since you were a child? [How?]"] },
];

/** A question as the examiner says it: "[Why?]" follow-ups are asked straight after. */
function spoken(question) {
  return question
    .replace(/\[\s*Why\s*\/\s*Why not\s*\?\s*\]/gi, "Why, or why not?")
    .replace(/\[([^\]]+)\]/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

const lowerFirst = text => text.charAt(0).toLowerCase() + text.slice(1);

function subjectOf(task) {
  const match = /^describe\s+(.+?)\.?$/i.exec(String(task ?? "").trim());
  return match ? match[1] : "this topic";
}

function readingTime(text) {
  return Math.max(1500, (text.split(/\s+/).length / 2.6) * 1000);
}

function greeting() {
  const hour = new Date().getHours();
  return hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
}

export class SpeakingSession {
  constructor({ root, test, onExit, onSubmitted, mock = null }) {
    this.root = root;
    this.test = test;
    this.data = test.speaking;
    this.onExit = onExit;
    this.onSubmitted = onSubmitted;
    this.mock = mock;
    this.settings = getSettings();
    // As in the real test the examiner's words aren't shown, unless you switch captions on.
    this.captions = this.settings.speakingCaptions === true;
    this.recordings = [];
    this.notes = "";
    this.startedAt = null;
    this.elapsed = 0;
    this.stream = null;
    this.recorder = null;
    this.recordingPart = null;
    this.interval = null;
    this.index = -1;
    this.token = 0;
    this.voice = null;
    this.baseName = `${test.book}-${test.id}-${Date.now().toString(36)}`;
    this.steps = this.script();
  }

  /** The examiner's script for this test, step by step. */
  script() {
    const parts = this.data.parts ?? [];
    const part1 = parts.find(part => part.number === 1);
    const part2 = parts.find(part => part.number === 2);
    const part3 = parts.find(part => part.number === 3);
    const steps = [];
    const seed = [...`${this.test.book}${this.test.id}`].reduce((sum, char) => sum + char.charCodeAt(0), 0);
    const opener = OPENERS[seed % OPENERS.length];

    steps.push({ part: 1, say: `${this.test.book === "originals" ? "Hello" : greeting()}. I'm your examiner today. Can you tell me your full name, please?`, answer: true, brief: true });
    steps.push({ part: 1, say: "Thank you. And what shall I call you?", answer: true, brief: true });
    steps.push({ part: 1, say: "And can you tell me where you're from?", answer: true, brief: true });
    steps.push({ part: 1, say: "Thank you. Now, in this first part of the test, I'd like to ask you some questions about yourself." });
    const topics = [{ lead: opener.lead, topic: "About you", questions: opener.questions },
      ...(part1?.topics ?? []).map(topic => ({ lead: `Now let's talk about ${lowerFirst(topic.topic)}.`, topic: topic.topic, questions: topic.questions }))];
    for (const topic of topics) {
      topic.questions.forEach((question, index) => {
        steps.push({ part: 1, topic: topic.topic, say: `${index === 0 ? `${topic.lead} ` : ""}${spoken(question)}`, caption: spoken(question), answer: true });
      });
    }

    if (part2?.card) {
      const card = part2.card;
      steps.push({ part: 2, say: "Thank you. Now I'm going to give you a topic, and I'd like you to talk about it for one to two minutes. Before you talk, you'll have one minute to think about what you're going to say. You can make some notes if you wish. Do you understand?", answer: true, brief: true });
      steps.push({ part: 2, card: true, prepare: part2.prepare ?? 60,
        say: `Here's some paper and a pencil for making notes, and here's your topic. I'd like you to ${lowerFirst(card.task)}` });
      steps.push({ part: 2, card: true, talk: part2.speak ?? 120,
        say: "All right? Remember, you have one to two minutes for this, so don't worry if I stop you. I'll tell you when the time is up. Can you start speaking now, please?" });
      steps.push({ part: 2, card: true, say: "Thank you." });
    }

    const subject = subjectOf(part2?.card?.task);
    (part3?.topics ?? []).forEach((topic, topicIndex) => {
      topic.questions.forEach((question, index) => {
        let lead = "";
        if (index === 0 && topicIndex === 0) {
          lead = `We've been talking about ${subject}, and I'd like to discuss with you one or two more general questions related to this. Let's consider first of all ${lowerFirst(topic.topic)}. `;
        } else if (index === 0) {
          lead = `Now let's consider ${lowerFirst(topic.topic)}. `;
        }
        steps.push({ part: 3, topic: topic.topic, say: `${lead}${spoken(question)}`, caption: spoken(question), answer: true });
      });
    });
    steps.push({ part: steps.at(-1)?.part ?? 3, say: "Thank you. That is the end of the Speaking test.", end: true });
    return steps;
  }

  // --- Mounting --------------------------------------------------------------------------------

  mount() {
    this.root.replaceChildren();
    this.root.hidden = false;
    this.applyDisplaySettings();
    document.body.classList.add("exam-open");
    this.keyHandler = event => {
      if (event.key === "Escape") this.root.querySelector(".x-options")?.remove();
    };
    document.addEventListener("keydown", this.keyHandler);
    if (window.speechSynthesis) {
      this.voice = this.pickVoice();
      this.voicesHandler = () => {
        this.voice = this.pickVoice();
        this.updateVoiceOptions();
      };
      window.speechSynthesis.addEventListener?.("voiceschanged", this.voicesHandler);
    }
    this.renderDetails();
  }

  applyDisplaySettings() {
    this.root.dataset.size = this.settings.examTextSize ?? "standard";
    if (this.settings.examContrast && this.settings.examContrast !== "standard") this.root.dataset.contrast = this.settings.examContrast;
    else delete this.root.dataset.contrast;
  }

  destroy() {
    this.token += 1;
    this.stopClip?.();
    this.player?.removeAttribute("src");
    this.player?.load();
    clearInterval(this.interval);
    cancelAnimationFrame(this.meterFrame);
    window.speechSynthesis?.cancel();
    window.speechSynthesis?.removeEventListener?.("voiceschanged", this.voicesHandler);
    if (this.recorder?.state === "recording") this.recorder.stop();
    this.stream?.getTracks().forEach(track => track.stop());
    this.audioContext?.close().catch(() => {});
    document.removeEventListener("keydown", this.keyHandler);
    document.body.classList.remove("exam-open");
    this.root.hidden = true;
    this.root.replaceChildren();
  }

  /** Prefer higher quality English voices, then British English within the same tier. */
  englishVoices() {
    const voices = window.speechSynthesis?.getVoices() ?? [];
    const score = voice => (/^en[-_]GB/i.test(voice.lang) ? 3 : /^en[-_](AU|NZ|IE)/i.test(voice.lang) ? 2 : 0)
      + (/natural|neural|enhanced|premium/i.test(voice.name) ? 8 : /online/i.test(voice.name) ? 4 : 0);
    return voices.filter(voice => /^en([-_]|$)/i.test(voice.lang)).sort((a, b) => score(b) - score(a));
  }

  pickVoice() {
    const voices = this.englishVoices();
    return voices.find(voice => this.chosenVoice && voice.voiceURI === this.chosenVoice) ?? voices[0] ?? null;
  }

  updateVoiceOptions() {
    if (!this.voiceSelect) return;
    const voices = this.englishVoices();
    this.voiceSelect.hidden = !voices.length && !this.data.examiner;
    this.voiceSelect.replaceChildren(...(this.data.examiner ? [h("option", {
      value: "", text: "Logbook examiner (AI recording)", selected: !this.chosenVoice,
    })] : []), ...voices.map(voice => h("option", {
      value: voice.voiceURI, text: voice.name + (voice.localService === false ? " (online)" : ""),
      selected: (!this.data.examiner || !!this.chosenVoice) && this.voice?.voiceURI === voice.voiceURI,
    })));
  }

  get canSpeak() {
    return Boolean((this.data.examiner && !this.clipFailed && !this.chosenVoice) ||
      (window.speechSynthesis && window.SpeechSynthesisUtterance));
  }

  /** The paper's recording of the examiner, which starts loading with the first call. */
  examinerAudio() {
    if (!this.player || this.player.error) this.player = new Audio(libraryUrl(this.data.examiner.src));
    return this.player;
  }

  // Each paper has one recording. Only play a clip for an exact script match.
  playClip([start, end]) {
    const audio = this.examinerAudio();
    return new Promise((resolve, reject) => {
      const finish = error => {
        if (this.stopClip !== stop) return;
        this.stopClip = null;
        clearInterval(timer);
        audio.pause();
        audio.onerror = audio.onended = null;
        if (error) reject(error);
        else resolve();
      };
      const stop = () => finish();
      this.stopClip = stop;
      let previous = start, last = performance.now();
      const timer = setInterval(() => {
        if (!audio.seeking && audio.currentTime >= end) return stop();
        if (audio.currentTime !== previous) {
          previous = audio.currentTime;
          last = performance.now();
        } else if (performance.now() - last > 8000) finish(new Error("Audio stalled"));
      }, 40);
      audio.onended = stop;
      audio.onerror = () => finish(new Error("Missing recording"));
      audio.currentTime = start;
      audio.play().catch(finish);
    });
  }

  /** Say a line; resolves when it has been said (or after reading time without a voice). */
  async speak(text) {
    this.stopClip?.();
    const clip = this.data.examiner?.clips[text];
    if (clip && !this.chosenVoice && !this.clipFailed) {
      try {
        return await this.playClip(clip);
      } catch {
        this.clipFailed = true;
        this.showCaption();
        toast("Examiner recording unavailable. Using device speech or captions.", "bad");
      }
    }
    return new Promise(resolve => {
      const synth = window.speechSynthesis;
      if (!synth || !window.SpeechSynthesisUtterance) {
        setTimeout(resolve, readingTime(text));
        return;
      }
      if (synth.speaking || synth.pending) synth.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      if (this.voice) utterance.voice = this.voice;
      utterance.lang = this.voice?.lang ?? "en-GB";
      utterance.rate = 0.95;
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(guard);
        resolve();
      };
      // Some voices never report the end of a line, so stop waiting after a while.
      const guard = setTimeout(finish, readingTime(text) * 2.5 + 4000);
      utterance.addEventListener("end", finish);
      utterance.addEventListener("error", finish);
      synth.speak(utterance);
    });
  }

  // --- Before the test ---------------------------------------------------------------------------

  header({ intro = false } = {}) {
    const settings = this.settings;
    const bar = h("header", { class: "x-header" }, h("span", { class: "x-logo", "aria-label": "IELTS" }, "IELTS"),
      h("div", { class: "x-id" }, h("b", { text: settings.candidateNumber ? `Test taker ID ${settings.candidateNumber}` : settings.candidateName || "Test taker ID" })));
    if (intro) return bar;
    this.clockLabel = h("span", { text: clock(this.elapsed) });
    const captions = h("button", { class: "x-tool", type: "button", "aria-label": "Captions", title: "Show the examiner's words", "aria-pressed": String(this.captions) }, icon("captions"));
    captions.addEventListener("click", () => {
      this.captions = !this.captions;
      captions.setAttribute("aria-pressed", String(this.captions));
      saveSettings({ speakingCaptions: this.captions });
      this.showCaption();
    });
    const menu = h("button", { class: "x-tool", type: "button", "aria-label": "Options", title: "Options" }, icon("menu"));
    menu.addEventListener("click", () => this.showOptions());
    bar.append(h("span", { class: "x-timer", style: { cursor: "default" }, title: "Time since the test started" }, icon("clock"), this.clockLabel),
      h("div", { class: "x-tools" }, captions, menu));
    return bar;
  }

  screen(...content) {
    this.root.replaceChildren(this.header({ intro: true }),
      h("div", { class: "x-pre", style: { gridRow: "2 / 5" } }, h("div", { class: "x-pre-card" }, ...content)));
    this.root.querySelector(".x-pre-actions .x-btn")?.focus({ preventScroll: true });
  }

  renderDetails() {
    const settings = this.settings;
    const rows = [
      ["Name", settings.candidateName || "Not set"],
      ["Test taker ID", settings.candidateNumber || "Not set"],
      ["Test", `${this.test.bookTitle} · ${this.test.title}`],
      ["Module", "Speaking"],
    ];
    const ok = h("button", { class: "x-btn", type: "button", text: "My details are correct" });
    ok.addEventListener("click", () => this.renderChecks());
    const back = h("button", { class: "x-btn x-btn-secondary", type: "button", text: "Back" });
    back.addEventListener("click", () => this.leave());
    this.screen(
      this.mock ? h("p", { class: "x-pre-step", text: `Full mock test · module ${this.mock.step} of ${this.mock.total}` }) : null,
      h("h1", { text: "Confirm your details" }),
      h("dl", { class: "x-details" }, rows.map(([label, value]) => h("div", {}, h("dt", { text: label }), h("dd", { text: value })))),
      h("p", { class: "x-pre-note", text: "If your details are wrong, change them in Settings." }),
      h("div", { class: "x-pre-actions" }, ok, back));
  }

  renderChecks() {
    if (this.data.examiner && !this.chosenVoice) this.examinerAudio();
    const meter = h("div", { class: "x-meter", "aria-hidden": "true" }, h("span"));
    const status = h("span", { class: "x-pre-note", text: "Not checked yet." });
    const mic = h("button", { class: "x-btn x-btn-secondary", type: "button" }, icon("speaking"), "Check microphone");
    mic.addEventListener("click", async () => {
      try {
        await this.ensureStream();
        status.textContent = "Microphone ready. Say something and watch the bar move.";
        this.watchLevel(meter);
      } catch {
        status.textContent = "No microphone. You can still practise, but nothing will be recorded.";
      }
    });
    const voice = h("button", { class: "x-btn x-btn-secondary", type: "button" }, icon("volume"), "Hear the examiner");
    this.voiceSelect = h("select", { class: "x-voice", "aria-label": "Examiner voice", onchange: event => {
      this.stopClip?.();
      this.clipFailed = false;
      this.chosenVoice = event.target.value;
      this.voice = this.pickVoice();
    } });
    this.updateVoiceOptions();
    voice.addEventListener("click", () => this.speak(EXAMINER_CHECK));
    const next = h("button", { class: "x-btn", type: "button", text: "Continue" });
    next.addEventListener("click", () => {
      this.stopClip?.();
      window.speechSynthesis?.cancel();
      this.renderInstructions();
    });
    this.screen(
      h("div", { class: "x-pre-icon" }, icon("speaking")),
      h("h1", { text: "Check your microphone and sound" }),
      h("p", { text: "The examiner's questions are read aloud, and your answers are recorded. Use headphones if you can, so the recording only picks up your voice." }),
      h("div", { class: "x-pre-sound" }, mic, meter, status),
      h("div", { class: "x-pre-sound" }, this.voiceSelect, this.canSpeak ? voice :
        h("span", { class: "x-pre-note", text: "This browser has no speech voice, so the examiner's words are shown on screen instead." })),
      h("div", { class: "x-pre-actions" }, next));
  }

  renderInstructions() {
    const start = h("button", { class: "x-btn", type: "button", text: "Start test" });
    start.addEventListener("click", () => this.start());
    const back = h("button", { class: "x-btn x-btn-secondary", type: "button", text: "Back" });
    back.addEventListener("click", () => this.renderChecks());
    const questions = this.steps.filter(step => step.answer && !step.brief).length;
    this.screen(
      h("h1", { text: "IELTS Speaking" }),
      h("p", { class: "x-pre-time" }, h("b", { text: "Time: " }), "11 to 14 minutes"),
      h("h2", { text: "Information for candidates" }),
      h("ul", {},
        h("li", { text: "The Speaking test is a conversation with an examiner, in three parts." }),
        h("li", {}, h("b", { text: "Part 1: " }), "the examiner asks about you and about familiar topics."),
        h("li", {}, h("b", { text: "Part 2: " }), "you get a topic card and one minute to prepare. Then you talk for one to two minutes."),
        h("li", {}, h("b", { text: "Part 3: " }), "the examiner asks more general questions linked to the Part 2 topic.")),
      h("h2", { text: "How this practice works" }),
      h("ul", {},
        h("li", { text: `The examiner reads ${questions} questions aloud. Click Next, or press Enter, when you have finished each answer.` }),
        h("li", { text: "You can ask for a question again with Repeat, as you can ask the examiner in the test." }),
        h("li", { text: "Each part is recorded, so you can listen back and mark yourself afterwards." }),
        h("li", { text: "As in the real test, the examiner's words aren't shown. The captions button at the top shows them if you need to." })),
      this.data.note ? h("p", { class: "x-pre-note x-pre-box" }, icon("info"), h("span", { text: this.data.note })) : null,
      h("div", { class: "x-pre-actions" }, start, back));
  }

  // --- Microphone and recording ------------------------------------------------------------------

  async ensureStream() {
    if (this.stream) return this.stream;
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    return this.stream;
  }

  /** Move a level bar with the microphone. */
  watchLevel(meter) {
    if (!this.stream) return;
    if (!this.analyser) {
      this.audioContext = new AudioContext();
      this.analyser = this.audioContext.createAnalyser();
      this.audioContext.createMediaStreamSource(this.stream).connect(this.analyser);
    }
    this.meter = meter;
    const data = new Uint8Array(this.analyser.fftSize);
    cancelAnimationFrame(this.meterFrame);
    const draw = () => {
      if (!this.meter?.isConnected) return;
      this.analyser.getByteTimeDomainData(data);
      let peak = 0;
      for (const value of data) peak = Math.max(peak, Math.abs(value - 128) / 128);
      this.meter.firstChild.style.width = `${Math.min(100, peak * 220)}%`;
      this.meterFrame = requestAnimationFrame(draw);
    };
    draw();
  }

  async startRecording(part) {
    if (this.recordingUnavailable || !window.MediaRecorder) return false;
    try {
      await this.ensureStream();
      const type = ["audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/webm"].find(candidate => MediaRecorder.isTypeSupported(candidate));
      const chunks = [];
      const recorder = new MediaRecorder(this.stream, type ? { mimeType: type } : undefined);
      recorder.addEventListener("dataavailable", event => event.data.size && chunks.push(event.data));
      const done = new Promise(resolve => recorder.addEventListener("stop", () => resolve(new Blob(chunks, { type: recorder.mimeType || "audio/webm" }))));
      recorder.start(1000);
      this.recorder = recorder;
      this.recordingPart = part;
      this.current = { part, done, started: performance.now() };
      return true;
    } catch {
      // One denial or unsupported codec should not interrupt every question.
      this.recordingUnavailable = true;
      return false;
    }
  }

  async stopRecording() {
    const recorder = this.recorder;
    if (!recorder || recorder.state === "inactive") return;
    const current = this.current;
    this.recorder = null;
    this.recordingPart = null;
    recorder.stop();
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
  }

  // --- The test ------------------------------------------------------------------------------------

  start() {
    this.startedAt = new Date().toISOString();
    this.banner = h("div", { class: "x-banner" });
    this.body = h("div", { class: "x-body" });
    this.footer = h("footer", { class: "x-footer" });
    this.root.replaceChildren(this.header(), this.banner, h("div", { class: "x-main" }, this.body), this.footer);
    let last = performance.now();
    this.interval = setInterval(() => {
      const now = performance.now();
      this.elapsed += (now - last) / 1000;
      last = now;
      if (this.clockLabel) this.clockLabel.textContent = clock(this.elapsed);
      this.onTick?.();
    }, 250);
    this.run(0);
  }

  async run(index) {
    const token = ++this.token;
    const step = this.steps[index];
    if (!step) return;
    const previous = this.steps[this.index];
    this.index = index;
    this.onTick = null;
    if (step.part !== this.recordingPart) {
      await this.stopRecording();
      if (token !== this.token) return;
      this.recordingOn = await this.startRecording(step.part);
      if (token !== this.token) return;
    }
    if (!previous || previous.part !== step.part || previous.card !== step.card) this.renderPart(step);
    this.renderFooter();
    this.setTurn("listen");
    this.showCaption();
    this.examiner.classList.add("is-speaking");
    await this.speak(step.say);
    if (token !== this.token) return;
    this.examiner.classList.remove("is-speaking");
    if (step.end) {
      await this.finish();
      return;
    }
    if (step.prepare) this.countdown(step.prepare, "prepare", token);
    else if (step.talk) this.countdown(step.talk, "talk", token);
    else if (step.answer) this.answerTurn(token);
    else setTimeout(() => token === this.token && this.run(index + 1), 450);
  }

  /** The part box and the screen for a part (Part 2 shows the topic card and notes). */
  renderPart(step) {
    this.banner.replaceChildren(h("div", { class: "x-partbox" }, h("h2", { text: `Part ${step.part}` }), h("p", { text: PARTS[step.part] })));
    this.caption = h("p", { class: "x-caption", "aria-live": "polite" });
    const repeat = h("button", { class: "x-player-btn", type: "button", title: "Ask the examiner to say it again" }, icon("replay"), h("span", { text: "Repeat" }));
    repeat.addEventListener("click", () => this.repeat());
    this.repeatButton = repeat;
    this.examiner = h("section", { class: "x-examiner", "aria-label": "Examiner" },
      h("div", { class: "x-avatar" }, icon("user")),
      h("div", { class: "x-say" }, h("div", { class: "x-say-who", text: "Examiner" }), this.caption, h("div", { class: "x-say-tools" }, repeat)));
    this.turn = h("section", { class: "x-turn", "aria-label": "Your turn" });
    const content = [this.examiner];
    if (step.card) {
      const card = this.data.parts.find(part => part.number === 2).card;
      const notes = h("textarea", { class: "x-notes", placeholder: "Make notes here during your minute of preparation.", "aria-label": "Your notes" });
      notes.value = this.notes;
      notes.addEventListener("input", () => { this.notes = notes.value; });
      this.notesBox = notes;
      content.push(h("div", { class: "x-cue-grid" },
        h("div", { class: "x-card", "aria-label": "Topic card" },
          h("p", { class: "x-card-task", text: card.task }),
          card.points?.length ? h("p", { text: "You should say:" }) : null,
          card.points?.length ? h("ul", {}, card.points.map(point => h("li", { text: point }))) : null,
          card.explain ? h("p", { text: card.explain }) : null),
        h("label", { class: "x-notes-label" }, "Your notes", notes)));
    }
    content.push(this.turn);
    this.body.replaceChildren(h("div", { class: "x-scroll" }, h("div", { class: "x-speak" }, content)));
  }

  showCaption() {
    const step = this.steps[this.index];
    if (!this.caption || !step) return;
    const on = this.captions || !this.canSpeak;
    this.caption.className = on ? "x-caption" : "x-caption is-off";
    this.caption.textContent = on ? step.say : "Captions are off. Listen to the examiner.";
  }

  /** The candidate's side: what to do now, the recording light and level, and the next button. */
  setTurn(kind, { seconds = null, label = "", focus = true } = {}) {
    if (!this.turn) return;
    const texts = {
      listen: ["Listen to the examiner", ""],
      answer: ["Your answer", "Answer the question, then click Next."],
      prepare: ["Prepare your talk", "Think about what you will say and make notes if you like."],
      talk: ["Talk about the topic", "Keep going until the examiner stops you, or click I've finished."],
    }[kind];
    this.clockBox = seconds === null ? null : h("div", { class: "x-countdown", text: clock(seconds) });
    const meter = h("div", { class: "x-meter", "aria-hidden": "true" }, h("span"));
    const parts = [h("div", { class: "x-turn-text" }, h("b", { text: texts[0] }), texts[1] ? h("span", { text: texts[1] }) : null)];
    if (this.clockBox) parts.push(this.clockBox);
    parts.push(this.recordingOn ? h("span", { class: "x-rec", text: "Recording" }) : h("span", { class: "x-pre-note", text: "Not recording" }), meter);
    if (label) {
      const next = h("button", { class: "x-btn", type: "button" }, h("span", { text: label }), icon("arrow-right"));
      next.addEventListener("click", () => {
        next.disabled = true;
        this.run(this.index + 1);
      });
      parts.push(next);
      if (focus) setTimeout(() => next.isConnected && next.focus({ preventScroll: true }), 30);
    }
    this.turn.replaceChildren(...parts);
    this.repeatButton?.toggleAttribute("disabled", kind === "listen");
    if (this.stream) this.watchLevel(meter);
  }

  answerTurn(token) {
    const started = this.elapsed;
    const isLast = this.steps[this.index + 1]?.end;
    this.setTurn("answer", { seconds: 0, label: isLast ? "Finish" : "Next" });
    this.onTick = () => {
      if (token === this.token && this.clockBox) this.clockBox.textContent = clock(this.elapsed - started);
    };
  }

  countdown(seconds, kind, token) {
    const started = this.elapsed;
    this.setTurn(kind, { seconds, label: kind === "prepare" ? "Start speaking" : "I've finished", focus: kind !== "prepare" });
    if (kind === "prepare") this.notesBox?.focus({ preventScroll: true });
    this.onTick = () => {
      if (token !== this.token) return;
      const left = seconds - (this.elapsed - started);
      if (this.clockBox) this.clockBox.textContent = clock(Math.max(0, left));
      if (left <= 0) {
        this.onTick = null;
        this.run(this.index + 1);
      }
    };
  }

  async repeat() {
    const step = this.steps[this.index];
    if (!step || this.examiner.classList.contains("is-speaking")) return;
    const token = this.token;
    this.examiner.classList.add("is-speaking");
    this.repeatButton.disabled = true;
    await this.speak(step.caption ?? step.say);
    if (token !== this.token) return;
    this.examiner.classList.remove("is-speaking");
    this.repeatButton.disabled = false;
  }

  renderFooter() {
    const step = this.steps[this.index];
    const steps = h("nav", { class: "x-speak-steps", "aria-label": "Parts" }, [1, 2, 3].map(number => h("span", {
      class: `x-speak-step${number === step.part ? " is-active" : number < step.part ? " is-done" : ""}`,
    }, h("b", { text: `Part ${number}` }))));
    const inPart = this.steps.filter(item => item.part === step.part && item.answer && !item.brief);
    const position = inPart.indexOf(step);
    const count = position >= 0 && step.part !== 2 ? h("span", { class: "x-speak-q", text: `Question ${position + 1} of ${inPart.length}` }) : null;
    this.footer.replaceChildren(...[steps, count].filter(Boolean));
  }

  // --- Options and leaving -----------------------------------------------------------------------------

  showOptions() {
    this.root.querySelector(".x-options")?.remove();
    const body = h("div", { class: "x-options-body" });
    const close = h("button", { class: "x-options-close", type: "button", "aria-label": "Close options" }, icon("x"));
    const overlay = h("div", { class: "x-options", role: "dialog", "aria-modal": "true", "aria-label": "Options" }, close, body);
    close.addEventListener("click", () => overlay.remove());
    const row = (label, run, value = "") => {
      const button = h("button", { class: "x-option-row", type: "button" }, h("span", { text: label }), value ? h("span", { class: "x-option-value", text: value }) : null, icon("right"));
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
          row("Contrast", () => render("contrast"), nameOf(CONTRASTS, this.settings.examContrast ?? "standard")),
          row("Text size", () => render("size"), nameOf(SIZES, this.settings.examTextSize ?? "standard")),
          row("Leave the test", () => {
            overlay.remove();
            this.leave();
          }));
      } else if (view === "contrast" || view === "size") {
        const key = view === "contrast" ? "examContrast" : "examTextSize";
        const list = view === "contrast" ? CONTRASTS : SIZES;
        body.replaceChildren(back(), h("h2", { text: view === "contrast" ? "Contrast" : "Text size" }), ...choices(list, this.settings[key] ?? "standard", value => {
          this.settings = { ...this.settings, [key]: value };
          saveSettings({ [key]: value });
          this.applyDisplaySettings();
          render(view);
        }));
      }
      body.querySelector("button")?.focus({ preventScroll: true });
    };
    render("main");
    this.root.append(overlay);
  }

  async leave() {
    if (this.startedAt && !window.confirm("Leave the Speaking test? This session's recordings will be lost.")) return;
    this.destroy();
    this.onExit?.();
  }

  async finish() {
    clearInterval(this.interval);
    this.onTick = null;
    this.setTurn("listen");
    await this.stopRecording();
    const asked = this.steps.filter(step => step.answer && !step.brief).map(step => ({ part: step.part, text: step.caption ?? step.say }));
    const attempt = {
      kind: "test", skill: "speaking", book: this.test.book, test: this.test.id, bookTitle: this.test.bookTitle,
      testTitle: this.test.title, title: `${this.test.bookTitle} · ${this.test.title}`, track: this.test.track, mode: "exam",
      startedAt: this.startedAt, finishedAt: new Date().toISOString(), durationSec: Math.round(this.elapsed), timeLimitSec: 14 * 60,
      speaking: { recordings: this.recordings, notes: this.notes, scores: {}, asked }, score: { band: null },
      reflection: "", nextStep: "",
    };
    if (this.mock) attempt.mock = { id: this.mock.id, step: this.mock.step };
    const result = await saveAttempt(attempt);
    const warning = saveWarning(result);
    if (warning) toast(warning, "bad", 7000);
    const next = h("button", { class: "x-btn", type: "button", text: this.mock ? "Continue" : "Listen back and mark yourself" });
    next.addEventListener("click", () => {
      this.destroy();
      this.onSubmitted?.(result.attempt);
    });
    this.screen(
      h("div", { class: "x-pre-icon" }, icon("check")),
      h("h1", { text: "That is the end of the Speaking test" }),
      h("p", { text: `It took ${clock(this.elapsed)}. ${this.recordings.length ? `${this.recordings.length} part${this.recordings.length === 1 ? " was" : "s were"} recorded.` : "Nothing was recorded."}` }),
      h("p", { class: "x-pre-note", text: this.mock ? "Continue to see your mock test results." : "Listen to your answers and mark yourself with the four Speaking criteria." }),
      h("div", { class: "x-pre-actions" }, next));
  }
}
