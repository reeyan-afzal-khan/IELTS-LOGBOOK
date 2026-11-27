(() => {
  "use strict";

  const storageKey = "ielts-logbook.entries.v1";
  const skills = {
    listening: "Listening",
    reading: "Reading",
    writing: "Writing",
    speaking: "Speaking",
  };
  const dateFormat = new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeZone: "UTC",
  });
  const dialog = document.querySelector("#entry-dialog");
  const form = document.querySelector("#entry-form");
  const heading = document.querySelector("#entry-heading");
  const list = document.querySelector("#entries-list");
  const empty = document.querySelector("#entries-empty");
  const count = document.querySelector("#sessions-count");
  const status = document.querySelector("#logbook-status");
  const formStatus = document.querySelector("#entry-status");
  const cancel = document.querySelector("#entry-cancel");
  const fields = form.elements;
  let entries = [];
  let activeEntry = null;
  let opener = null;
  let saving = false;
  let statusTimeout;

  function showStatus(message, duration = 0) {
    clearTimeout(statusTimeout);
    status.textContent = message;
    if (duration) statusTimeout = setTimeout(() => { status.textContent = ""; }, duration);
  }

  function parseDate(value) {
    if (typeof value !== "string" || !/^\d{4,}-\d{2}-\d{2}$/.test(value)) return null;
    const [year, month, day] = value.split("-").map(Number);
    const date = new Date(0);
    date.setUTCFullYear(year, month - 1, day);
    return year > 0 && date.getUTCFullYear() === year
      && date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? date : null;
  }

  function isValidEntry(entry) {
    return entry && typeof entry.id === "string" && entry.id
      && parseDate(entry.date) && Object.hasOwn(skills, entry.skill)
      && (entry.band === null || typeof entry.band === "number"
        && Number.isInteger(entry.band * 2) && entry.band >= 0 && entry.band <= 9)
      && typeof entry.reflection === "string" && typeof entry.nextStep === "string";
  }

  function readEntries() {
    const raw = localStorage.getItem(storageKey);
    if (raw === null) return [];
    const stored = JSON.parse(raw);
    if (!Array.isArray(stored) || !stored.every(isValidEntry)
      || new Set(stored.map((entry) => entry.id)).size !== stored.length) {
      throw new Error("Invalid logbook data");
    }
    return stored;
  }

  function createEntryRow(entry) {
    const row = document.createElement("li");
    const top = document.createElement("div");
    const header = document.createElement("div");
    const title = document.createElement("h3");
    const meta = document.createElement("div");
    const date = document.createElement("time");
    const actions = document.createElement("div");
    const edit = document.createElement("button");
    const remove = document.createElement("button");

    row.className = "entry";
    top.className = "entry-top";
    title.className = "entry-title";
    title.textContent = skills[entry.skill];
    meta.className = "entry-meta";
    date.dateTime = entry.date;
    date.textContent = dateFormat.format(parseDate(entry.date));
    meta.append(date);
    if (entry.band !== null) {
      const band = document.createElement("span");
      band.textContent = `Band ${entry.band}`;
      meta.append(band);
    }
    header.append(title, meta);

    actions.className = "entry-actions";
    edit.type = "button";
    edit.className = "btn-secondary";
    edit.dataset.editEntry = entry.id;
    edit.textContent = "Edit";
    edit.setAttribute("aria-label", `Edit ${title.textContent} entry for ${date.textContent}`);
    remove.type = "button";
    remove.className = "btn-quiet";
    remove.dataset.deleteEntry = entry.id;
    remove.textContent = "Delete";
    remove.setAttribute("aria-label", `Delete ${title.textContent} entry for ${date.textContent}`);
    actions.append(edit, remove);
    top.append(header, actions);
    row.append(top);

    if (entry.reflection || entry.nextStep) {
      const notes = document.createElement("div");
      notes.className = "entry-notes";
      for (const [label, text] of [["Reflection", entry.reflection], ["Next step", entry.nextStep]]) {
        if (!text) continue;
        const paragraph = document.createElement("p");
        const name = document.createElement("strong");
        name.textContent = label;
        paragraph.append(name, " ", text);
        notes.append(paragraph);
      }
      row.append(notes);
    }
    return row;
  }

  function renderEntries() {
    const sorted = [...entries].sort((first, second) => parseDate(second.date) - parseDate(first.date));
    list.replaceChildren(...sorted.map(createEntryRow));
    empty.hidden = entries.length > 0;
    count.textContent = String(entries.length);
  }

  function refreshEntries() {
    try {
      entries = readEntries();
      renderEntries();
    } catch {
      showStatus("This browser couldn’t load your saved logbook entries.");
    }
  }

  async function commitEntries(update) {
    const write = () => {
      const updated = update(readEntries());
      localStorage.setItem(storageKey, JSON.stringify(updated));
      return updated;
    };
    // Coordinate writes between tabs where Web Locks is available.
    entries = navigator.locks ? await navigator.locks.request(storageKey, write) : write();
    renderEntries();
  }

  function openEntry(button, entry) {
    if (dialog.open || saving) return;
    opener = button;
    activeEntry = entry;
    const now = new Date();
    const localToday = new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);

    form.reset();
    formStatus.textContent = "";
    showStatus("");
    heading.textContent = entry ? "Edit session" : "Log a session";
    fields.date.value = entry?.date ?? localToday;
    const skill = entry?.skill ?? button.dataset.skill;
    if (Object.hasOwn(skills, skill)) fields.skill.value = skill;
    fields.band.value = entry?.band ?? "";
    fields.reflection.value = entry?.reflection ?? "";
    fields.nextStep.value = entry?.nextStep ?? "";
    dialog.showModal();
    fields.date.focus();
  }

  function focusLogButton() {
    const buttons = document.querySelectorAll("[data-log-entry]");
    const button = Array.from(buttons).find((item) => item.getClientRects().length > 0);
    button?.focus();
  }

  function findUnchangedEntry(latest, previous) {
    const index = latest.findIndex((entry) => entry.id === previous.id);
    return index >= 0 && JSON.stringify(latest[index]) === JSON.stringify(previous) ? index : -1;
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (saving || !form.reportValidity()) return;
    const draft = {
      id: activeEntry?.id ?? crypto.getRandomValues(new Uint32Array(4)).join("-"),
      date: fields.date.value,
      skill: fields.skill.value,
      band: fields.band.value === "" ? null : fields.band.valueAsNumber,
      reflection: fields.reflection.value.trim(),
      nextStep: fields.nextStep.value.trim(),
    };
    if (!isValidEntry(draft)) {
      formStatus.textContent = "Check the practice date, skill, and band score.";
      return;
    }

    saving = true;
    formStatus.textContent = "";
    let changedElsewhere = false;
    try {
      await commitEntries((latest) => {
        if (!activeEntry) return [draft, ...latest];
        const index = findUnchangedEntry(latest, activeEntry);
        if (index < 0) {
          changedElsewhere = true;
          throw new Error("Entry changed");
        }
        latest[index] = draft;
        return latest;
      });
      showStatus(activeEntry ? "Session updated." : "Session logged.", 4500);
      dialog.close();
    } catch {
      formStatus.textContent = changedElsewhere
        ? "This entry changed in another tab. Reopen it to see the latest version."
        : "This browser couldn’t save the entry. Your changes are still in the form.";
    } finally {
      saving = false;
    }
  });

  cancel.addEventListener("click", () => {
    if (!saving) dialog.close();
  });
  dialog.addEventListener("cancel", (event) => {
    if (saving) event.preventDefault();
  });
  dialog.addEventListener("close", () => {
    const editButton = activeEntry && Array.from(list.querySelectorAll("[data-edit-entry]"))
      .find((button) => button.dataset.editEntry === activeEntry.id);
    const target = opener?.isConnected ? opener : editButton;
    if (target) target.focus();
    else focusLogButton();
    activeEntry = null;
    opener = null;
  });

  document.addEventListener("click", async (event) => {
    const button = event.target instanceof Element
      ? event.target.closest("[data-log-entry], [data-edit-entry], [data-delete-entry]") : null;
    if (!button || saving) return;
    if (button.hasAttribute("data-log-entry")) {
      openEntry(button, null);
      return;
    }

    const id = button.dataset.editEntry ?? button.dataset.deleteEntry;
    const entry = entries.find((item) => item.id === id);
    if (!entry) return;
    if (button.hasAttribute("data-edit-entry")) {
      openEntry(button, entry);
      return;
    }

    if (!window.confirm(`Delete this ${skills[entry.skill]} practice entry?`)) return;
    saving = true;
    let changedElsewhere = false;
    try {
      await commitEntries((latest) => {
        if (findUnchangedEntry(latest, entry) < 0) {
          changedElsewhere = true;
          throw new Error("Entry changed");
        }
        return latest.filter((item) => item.id !== id);
      });
      showStatus("Session deleted.", 4500);
      focusLogButton();
    } catch {
      showStatus(changedElsewhere
        ? "This entry changed in another tab. Review the latest entries and try again."
        : "This browser couldn’t delete the entry.");
    } finally {
      saving = false;
    }
  });

  window.addEventListener("storage", (event) => {
    if (event.key === storageKey || event.key === null) refreshEntries();
  });
  refreshEntries();
})();
