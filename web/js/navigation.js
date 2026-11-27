(() => {
  const main = document.querySelector("#main");
  const views = main.querySelectorAll(":scope > section");
  const navigation = document.querySelectorAll("[data-nav]");
  const skillLinks = Array.from(main.querySelectorAll("[data-practice-skill]"));
  const skillTitle = document.querySelector("#skill-title");
  const logSkillSession = document.querySelector("#log-skill-session");

  function showView(moveFocus) {
    const hash = location.hash.slice(1);
    const skill = skillLinks.find(link => hash === `practice/${link.dataset.practiceSkill}`);
    const activePage = ["logbook", "settings"].includes(hash) ? hash : "practice";
    const activeView = document.getElementById(skill ? "practice-skill" : activePage);

    if (skill) {
      skillTitle.textContent = skill.querySelector("strong").textContent;
      logSkillSession.dataset.skill = skill.dataset.practiceSkill;
    }

    for (const view of views) view.hidden = view !== activeView;
    for (const link of navigation) {
      if (link.dataset.nav === activePage) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    }

    if (moveFocus) {
      main.scrollTop = 0;
      activeView.querySelector("h1").focus({ preventScroll: true });
    }
  }

  document.querySelector(".skip").addEventListener("click", event => {
    event.preventDefault();
    main.focus();
  });

  showView(false);
  window.addEventListener("hashchange", () => showView(true));
})();
