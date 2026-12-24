// Parts shared by the exam screens and the answer controls on the question papers.

/** The text sizes and colours that Options offers in a test, and Settings outside it. */
export const SIZES = [["standard", "Regular"], ["large", "Large"], ["xlarge", "Extra large"]];
export const CONTRASTS = [["standard", "Black on white"], ["dark", "White on black"], ["yellow", "Yellow on black"]];

/** Show an exam screen in the text size and colours of the settings. */
export function applyDisplay(root, settings) {
  root.dataset.size = settings.examTextSize ?? "standard";
  if (settings.examContrast && settings.examContrast !== "standard") root.dataset.contrast = settings.examContrast;
  else delete root.dataset.contrast;
}

/** What the top of the screen calls you: your candidate number, or else your name. */
export function candidateLabel(settings, fallback) {
  return settings.candidateNumber ? `Test taker ID ${settings.candidateNumber}` : settings.candidateName || fallback;
}

/** Adapt only complete paper directions. Instructions such as word limits,
 * option ranges and permission to reuse a letter must survive intact. */
export function screenInstructions(text) {
  if (!/answer sheet/i.test(text)) return text;
  const boxes = /\bin box(?:es|ed)?\s*(?:\d{1,3}(?:\s*(?:[-–—]|and|to|\s)\s*\d{1,2})?\s+)?(?:on|in|of) (?:your|the) answer sheet/gi;
  return text.replace(boxes, "@boxes@")
    .replace(/@boxes@\s*,?\s*write\b\s*:?/gi, "Choose one option for each statement.")
    .replace(/\s*\band write (?:it|them|your answers?)\s+@boxes@/gi, "")
    .replace(/\bwrite (?:your answers?|the (?:appropriate|correct) letters?)\s+@boxes@\.?/gi, "")
    .replace(/\bWrite the correct [fl]etter[.,]\s*([A-Z][-–—][A-Z])\.?\s+@boxes@/g, "Choose the correct letter, $1")
    .replace(/\bwrite (the (?:appropriate|correct) (?:letters?|numbers?)\b[^.!?@]{0,48}?),?\s+@boxes@/gi, "Choose $1")
    .replace(/,?\s+@boxes@/g, "")
    .replace(/@boxes@/g, "");
}

/** A set has one answer per number. Some older questions require all
 * selections for one mark, stored as a fixed-length array at one number. */
export function bindCheckboxes(boxes, members, limit, state, hooks, review) {
  const chosen = new Set(members.flatMap(n => {
    const value = review ? review[n]?.value : state.answers[n];
    return Array.isArray(value) ? value : String(value ?? "").split(/\s*\+\s*/);
  }).filter(Boolean));
  const refresh = () => {
    const picked = boxes.filter(box => box.checked).map(box => box.value).sort();
    for (const box of boxes) box.disabled = Boolean(review) || (!box.checked && picked.length >= limit);
    return picked;
  };
  const sync = () => {
    const picked = refresh();
    if (members.length === 1) {
      hooks.onAnswer(members[0], Array.from({ length: limit }, (_, i) => picked[i] ?? ""));
    } else {
      members.forEach((n, i) => hooks.onAnswer(n, picked[i] ?? ""));
    }
  };
  for (const box of boxes) {
    box.checked = chosen.has(box.value);
    if (!review) {
      box.addEventListener("change", sync);
      box.addEventListener("focus", () => hooks.onFocus(members[0]));
    }
  }
  refresh();
}

/** Is this question answered? Arrays need every part filled. */
export function answered(value) {
  if (Array.isArray(value)) return value.length > 0 && value.every(part => String(part ?? "").trim());
  return String(value ?? "").trim().length > 0;
}
