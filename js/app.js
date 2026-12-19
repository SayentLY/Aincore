const STORAGE_KEY = "aincore_prototype_character_v1";
    const screens = {
      home: document.getElementById("homeScreen"),
      create: document.getElementById("createScreen"),
      game: document.getElementById("gameScreen")
    };

    let character = loadCharacter();

    function loadCharacter() {
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed.name === "string") return parsed;
      } catch (error) {
        console.warn("Could not load local character save.", error);
      }
      return null;
    }

    function showScreen(name) {
      Object.entries(screens).forEach(([key, element]) => {
        element.classList.toggle("hidden", key !== name);
      });
    }

    function startCreation() {
      document.getElementById("characterName").value = "";
      document.getElementById("createError").textContent = "";
      showScreen("create");
      document.getElementById("characterName").focus();
    }

    function createCharacter() {
      const input = document.getElementById("characterName");
      const name = input.value.trim();
      const error = document.getElementById("createError");

      if (name.length < 2) {
        error.textContent = "Имя должно содержать минимум 2 символа.";
        input.focus();
        return;
      }

      character = { name, level: 1, createdAt: new Date().toISOString() };
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(character));
      } catch (storageError) {
        console.warn("Local save is unavailable.", storageError);
      }
      openGame("overview");
    }

    function openGame(view) {
      if (!character) return startCreation();
      document.getElementById("sidebarName").textContent = character.name;
      showScreen("game");
      renderView(view || "overview");
    }

    function renderView(view) {
      const content = document.getElementById("viewContent");
      const views = {
        overview: `
          <h3 class="content-title">Добро пожаловать, ${escapeHtml(character.name)}</h3>
          <p class="content-subtitle">Твоё путешествие по парящему замку начинается.</p>
          <div class="world-banner"><div><strong>AINCORE</strong><span>Мир над облаками</span></div></div>
          <div class="info-grid">
            <div class="info-card"><small>Уровень персонажа</small><strong>1</strong></div>
            <div class="info-card"><small>Максимальный уровень</small><strong>50</strong></div>
          </div>
          <p class="notice" style="margin-top:16px">Это тестовая версия интерфейса. Сражения, перемещение, задания, предметы и сетевые функции ещё не реализованы.</p>
        `,
        character: `
          <h3 class="content-title">Персонаж</h3>
          <p class="content-subtitle">Основная информация о твоём герое.</p>
          <div class="info-grid">
            <div class="info-card"><small>Имя</small><strong>${escapeHtml(character.name)}</strong></div>
            <div class="info-card"><small>Уровень</small><strong>1</strong></div>
            <div class="info-card"><small>Очки характеристик</small><strong>Будут настроены</strong></div>
            <div class="info-card"><small>Опыт</small><strong>Система ещё не подключена</strong></div>
          </div>
          <p class="notice" style="margin-top:16px">Характеристики будут фиксированными по набору. Игрок сможет самостоятельно распределять очки развития — конкретные названия и формулы добавим по утверждённой спецификации.</p>
        `,
        weapon: `
          <h3 class="content-title">Класс оружия</h3>
          <p class="content-subtitle">Специализация персонажа.</p>
          <div class="notice">Персонаж пока не выбрал класс оружия. Список классов и правила смены специализации будут добавлены после утверждения точного перечня.</div>
        `,
        skills: `
          <h3 class="content-title">Навыки</h3>
          <p class="content-subtitle">Система навыков и Sword Skills.</p>
          <div class="notice">Навыки будут открываться через развитие соответствующего класса оружия. Здесь появятся уровни мастерства и доступные умения.</div>
        `
      };

      content.innerHTML = views[view] || views.overview;
      document.querySelectorAll(".nav-btn[data-view]").forEach(button => {
        button.classList.toggle("active", button.dataset.view === view);
      });
    }

    function escapeHtml(value) {
      return String(value).replace(/[&<>"']/g, char => ({
        "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
      }[char]));
    }

    document.getElementById("newGameButton").addEventListener("click", startCreation);
    document.getElementById("continueButton").addEventListener("click", () => openGame("overview"));
    document.getElementById("createCharacterButton").addEventListener("click", createCharacter);
    document.getElementById("backHomeButton").addEventListener("click", () => showScreen("home"));
    document.getElementById("mainMenuButton").addEventListener("click", () => showScreen("home"));
    document.getElementById("characterName").addEventListener("keydown", event => {
      if (event.key === "Enter") createCharacter();
    });
    document.querySelectorAll(".nav-btn[data-view]").forEach(button => {
      button.addEventListener("click", () => renderView(button.dataset.view));
    });

    if (character) {
      document.getElementById("continueButton").disabled = false;
    }
