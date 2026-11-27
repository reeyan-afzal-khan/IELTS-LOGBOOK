(() => {
  "use strict";

  const skins = [
    {
      id: "gruvbox", name: "Gruvbox", dark: true, ground: "#1D2021", accent: "#FABD2F",
      preview: ["#928374", "#83A598", "#8EC07C", "#FABD2F", "#FE8019"],
    },
    {
      id: "discord", name: "Discord", dark: true, ground: "#1E1F22", accent: "#5865F2",
      preview: ["#949BA4", "#23A559", "#5865F2", "#EB459F", "#F0B232"],
    },
    {
      id: "gruvbox-light", name: "Gruvbox Light", dark: false, ground: "#FBF1C7", accent: "#AF3A03",
      preview: ["#928374", "#427B58", "#B57614", "#AF3A03", "#9D0006"],
    },
    {
      id: "discord-light", name: "Discord Light", dark: false, ground: "#F2F3F5", accent: "#5865F2",
      preview: ["#80848E", "#248046", "#5865F2", "#D33F8E", "#C29A17"],
    },
  ];
  const textures = [
    { id: "", name: "None" },
    { id: "fine-grain", name: "Fine grain" },
    { id: "fibrous-paper", name: "Fibrous paper" },
  ];
  const defaults = {
    skin: "gruvbox",
    darkSkin: "gruvbox",
    lightSkin: "gruvbox-light",
    followSystem: false,
    texture: "",
    strength: 30,
  };
  const storageKey = "ielts-logbook.appearance.v1";
  const textureFolder = new URL("./bg/", document.currentScript.src);
  const systemDark = window.matchMedia("(prefers-color-scheme: dark)");
  const root = document.documentElement;
  const themeColor = document.querySelector('meta[name="theme-color"]');
  const skinById = new Map(skins.map(skin => [skin.id, skin]));
  const settings = readSettings();

  function readSettings() {
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey));
      if (!saved) return { ...defaults };

      return {
        skin: skinById.has(saved.skin) ? saved.skin : defaults.skin,
        darkSkin: skinById.get(saved.darkSkin)?.dark === true ? saved.darkSkin : defaults.darkSkin,
        lightSkin: skinById.get(saved.lightSkin)?.dark === false ? saved.lightSkin : defaults.lightSkin,
        followSystem: saved.followSystem === true,
        texture: textures.some(texture => texture.id === saved.texture) ? saved.texture : defaults.texture,
        strength: Number.isFinite(saved.strength) ? Math.min(80, Math.max(5, Math.round(saved.strength))) : defaults.strength,
      };
    } catch {
      return { ...defaults };
    }
  }

  function currentSkin() {
    if (!settings.followSystem) return skinById.get(settings.skin);
    return skinById.get(systemDark.matches ? settings.darkSkin : settings.lightSkin);
  }

  function textureImage(id, dark) {
    const file = new URL(`${id}${dark ? "-light" : ""}.png`, textureFolder);
    return `url("${file.href}")`;
  }

  function paintTexture() {
    if (!settings.texture) {
      delete root.dataset.tex;
      for (const property of ["--tex", "--tex-w", "--tex-h", "--tex-op"]) {
        root.style.removeProperty(property);
      }
      return;
    }

    const density = Math.min(3, Math.max(1, window.devicePixelRatio || 1));
    root.dataset.tex = settings.texture;
    root.style.setProperty("--tex", textureImage(settings.texture, currentSkin().dark));
    root.style.setProperty("--tex-w", `${(1408 / density).toFixed(1)}px`);
    root.style.setProperty("--tex-h", `${(939 / density).toFixed(1)}px`);
    root.style.setProperty("--tex-op", (settings.strength / 100).toFixed(2));
  }

  function paintAppearance() {
    const skin = currentSkin();
    root.dataset.skin = skin.id;
    root.dataset.mode = skin.dark ? "dark" : "light";
    themeColor?.setAttribute("content", skin.ground);
    paintTexture();
  }

  function skinButton(skin) {
    const bars = skin.preview.map((color, index) =>
      `<i style="background:${color};height:${5 + index * 4}px"></i>`
    ).join("");
    return `
      <button type="button" class="skin" data-skin="${skin.id}" aria-pressed="false">
        <span class="prev" style="background:${skin.ground}" aria-hidden="true">
          ${bars}<span class="dot" style="background:${skin.accent}"></span>
        </span>
        <span class="nm">${skin.name}</span>
      </button>`;
  }

  function textureButton(texture) {
    return `
      <button type="button" class="tex" data-texture="${texture.id}" aria-pressed="false">
        <span class="swatch" aria-hidden="true">${texture.id ? "<i></i>" : ""}</span>
        <span class="nm">${texture.name}</span>
      </button>`;
  }

  // Set the document appearance before the body paints.
  paintAppearance();
  window.addEventListener("resize", paintTexture);

  document.addEventListener("DOMContentLoaded", () => {
    const darkSkins = document.getElementById("theme-dark");
    const lightSkins = document.getElementById("theme-light");
    const followSystem = document.getElementById("follow-system");
    const textureOptions = document.getElementById("texture-options");
    const strength = document.getElementById("texture-strength");
    const strengthValue = document.getElementById("texture-strength-value");
    const status = document.getElementById("theme-status");

    darkSkins.innerHTML = skins.filter(skin => skin.dark).map(skinButton).join("");
    lightSkins.innerHTML = skins.filter(skin => !skin.dark).map(skinButton).join("");
    textureOptions.innerHTML = textures.map(textureButton).join("");
    const skinButtons = [...darkSkins.children, ...lightSkins.children];
    const textureButtons = [...textureOptions.children];

    function syncControls() {
      const active = currentSkin();
      followSystem.checked = settings.followSystem;
      strength.value = settings.strength;
      strength.disabled = !settings.texture;
      strengthValue.value = `${settings.strength}%`;

      for (const button of skinButtons) {
        button.setAttribute("aria-pressed", String(button.dataset.skin === active.id));
      }
      for (const button of textureButtons) {
        const id = button.dataset.texture;
        button.setAttribute("aria-pressed", String(id === settings.texture));
        if (id) button.querySelector("i").style.backgroundImage = textureImage(id, active.dark);
      }
    }

    function save(message = "") {
      try {
        localStorage.setItem(storageKey, JSON.stringify(settings));
        status.textContent = message;
      } catch {
        status.textContent = "Appearance changes are available for this visit. Browser storage is unavailable.";
      }
    }

    for (const button of skinButtons) {
      button.addEventListener("click", () => {
        const skin = skinById.get(button.dataset.skin);
        if (skin.dark) settings.darkSkin = skin.id;
        else settings.lightSkin = skin.id;
        if (!settings.followSystem) settings.skin = skin.id;

        paintAppearance();
        syncControls();
        save(skin.id === currentSkin().id ? "" : `${skin.name} saved as your ${skin.dark ? "dark" : "light"} theme.`);
      });
    }

    followSystem.addEventListener("change", () => {
      settings.skin = currentSkin().id;
      settings.followSystem = followSystem.checked;
      paintAppearance();
      syncControls();
      save();
    });
    systemDark.addEventListener("change", () => {
      if (!settings.followSystem) return;
      paintAppearance();
      syncControls();
    });

    for (const button of textureButtons) {
      button.addEventListener("click", () => {
        settings.texture = button.dataset.texture;
        paintTexture();
        syncControls();
        save();
      });
    }
    strength.addEventListener("input", () => {
      settings.strength = strength.valueAsNumber;
      strengthValue.value = `${settings.strength}%`;
      paintTexture();
    });
    strength.addEventListener("change", () => save());

    syncControls();
  }, { once: true });
})();
