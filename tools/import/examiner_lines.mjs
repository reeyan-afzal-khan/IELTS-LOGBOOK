// Use the actual examiner script, including prompts that may be repeated without the lead-in.
import { readFileSync } from "node:fs";
globalThis.location = { protocol: "file:" };
const { SpeakingSession, EXAMINER_CHECK } = await import("../../web/js/exam/speaking.js");
const source = JSON.parse(readFileSync(new URL("../../data/sources/speaking.json", import.meta.url), "utf8"));
const scripts = {};
for (const [key, entry] of Object.entries(source)) {
  if (!key.startsWith("originals/")) continue;
  const id = key.split("/")[1];
  const session = Object.create(SpeakingSession.prototype);
  session.test = { book: "originals", id };
  session.data = { parts: [{ number: 1, topics: entry.part1 }, { number: 2, card: entry.part2 },
    { number: 3, topics: entry.part3 }] };
  const lines = session.script().flatMap(s => [s.say, s.caption]).filter(Boolean);
  scripts[id] = [...new Set([EXAMINER_CHECK, ...lines])];
}
process.stdout.write(JSON.stringify(scripts));
