const STORAGE_KEY = "aincore_prototype_character_v1";
const SUPABASE_URL = "https://vrhcyewnowvrujxmvnmw.supabaseClient.co";
const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_OY2Q0g-wF6I1Di2ybrobtw_ccxvUEap";
const supabaseClient = window.supabase && typeof window.supabase.createClient === "function"
  ? window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY)
  : null;
let currentUser = null;
let saveTimer = null;
let authBusy = false;

const STAT_DEFINITIONS = [
  { id: "health", name: "Здоровье", description: "Увеличивает запас здоровья." },
  { id: "strength", name: "Сила", description: "Увеличивает наносимый урон." },
  { id: "agility", name: "Ловкость", description: "Повышает шанс уклонения." },
  { id: "accuracy", name: "Точность", description: "Повышает шанс попадания." },
  { id: "defense", name: "Защита", description: "Снижает получаемый урон." },
  { id: "critical", name: "Крит", description: "Повышает шанс критического удара." },
  { id: "piercing", name: "Пронзание", description: "Повышает шанс игнорировать броню противника." }
];

const WEAPON_CLASSES = [
  "Двуручный меч",
  "Рапира",
  "Катана",
  "Молот",
  "Одноручный меч",
  "Копьё"
];

const RARITIES = ["E", "D", "C", "B", "A", "S", "SSS"];
const MAX_LEVEL = 50;

// Временная кривая для тестирования: текущий уровень × 100 опыта до следующего.
function experienceToNextLevel(level) {
  return level * 100;
}

const screens = {
  auth: document.getElementById("authScreen"),
  home: document.getElementById("homeScreen"),
  create: document.getElementById("createScreen"),
  game: document.getElementById("gameScreen")
};

let character = null;
let currentView = "overview";
let currentChatChannel = "general";
let currentInventoryFilter = "all";

function createFreshCharacter(name) {
  const stats = {};
  STAT_DEFINITIONS.forEach(stat => { stats[stat.id] = 1; });

  return {
    name,
    level: 1,
    experience: 0,
    statPoints: 0,
    stats,
    weaponClass: null,
    equippedWeapon: null,
    inventory: [],
    party: null,
    friends: [],
    friendRequests: [],
    chatMessages: [],
    createdAt: new Date().toISOString()
  };
}

function normalizeCharacter(saved) {
  if (!saved || typeof saved.name !== "string") return null;

  const fresh = createFreshCharacter(saved.name);
  const normalized = { ...fresh, ...saved };
  normalized.level = Number.isInteger(saved.level) && saved.level > 0 ? Math.min(saved.level, MAX_LEVEL) : 1;
  normalized.experience = Number.isFinite(saved.experience) && saved.experience > 0 ? saved.experience : 0;
  if (normalized.level >= MAX_LEVEL) normalized.experience = 0;
  else normalized.experience = Math.min(normalized.experience, experienceToNextLevel(normalized.level) - 1);
  normalized.statPoints = Number.isInteger(saved.statPoints) && saved.statPoints >= 0 ? saved.statPoints : 0;
  normalized.stats = { ...fresh.stats, ...(saved.stats || {}) };
  normalized.inventory = Array.isArray(saved.inventory) ? saved.inventory.map(normalizeItem).filter(Boolean) : [];
  normalized.party = saved.party && Array.isArray(saved.party.members) ? {
    id: typeof saved.party.id === "string" ? saved.party.id : createItemId(),
    leaderId: typeof saved.party.leaderId === "string" ? saved.party.leaderId : null,
    members: saved.party.members.filter(member => member && typeof member.id === "string" && typeof member.name === "string").map(member => ({
      id: member.id, name: member.name.slice(0, 20),
      level: Number.isInteger(member.level) && member.level > 0 ? Math.min(member.level, MAX_LEVEL) : 1
    }))
  } : null;
  if (normalized.party && !normalized.party.members.some(member => member.id === normalized.party.leaderId)) normalized.party = null;
  normalized.friends = Array.isArray(saved.friends) ? saved.friends.filter(friend => friend && typeof friend.id === "string" && typeof friend.name === "string").map(friend => ({ id: friend.id, name: friend.name.slice(0, 20), level: Number.isInteger(friend.level) && friend.level > 0 ? Math.min(friend.level, MAX_LEVEL) : 1 })) : [];
  normalized.friendRequests = Array.isArray(saved.friendRequests) ? saved.friendRequests.filter(request => request && typeof request.id === "string" && typeof request.name === "string" && ["incoming", "outgoing"].includes(request.status)).map(request => ({ id: request.id, name: request.name.slice(0, 20), level: Number.isInteger(request.level) && request.level > 0 ? Math.min(request.level, MAX_LEVEL) : 1, status: request.status })) : [];
  normalized.chatMessages = Array.isArray(saved.chatMessages) ? saved.chatMessages.filter(message => message && typeof message.id === "string" && ["general", "party"].includes(message.channel) && typeof message.sender === "string" && typeof message.text === "string" && typeof message.createdAt === "string").slice(-100).map(message => ({ id: message.id, channel: message.channel, sender: message.sender.slice(0, 20), text: message.text.slice(0, 500), createdAt: message.createdAt, isOwn: Boolean(message.isOwn), isSystem: Boolean(message.isSystem) })) : [];
  normalized.equippedWeapon = saved.equippedWeapon && typeof saved.equippedWeapon === "object" ? saved.equippedWeapon : null;
  normalized.weaponClass = WEAPON_CLASSES.includes(saved.weaponClass) ? saved.weaponClass : null;
  return normalized;
}

function normalizeItem(item) {
  if (!item || typeof item !== "object" || typeof item.name !== "string") return null;
  const allowedTypes = ["weapon", "armor", "accessory", "consumable", "material"];
  const type = allowedTypes.includes(item.type) ? item.type : "material";
  return {
    id: typeof item.id === "string" ? item.id : createItemId(),
    type,
    name: item.name,
    rarity: RARITIES.includes(item.rarity) ? item.rarity : "E",
    weaponClass: type === "weapon" && WEAPON_CLASSES.includes(item.weaponClass) ? item.weaponClass : null
  };
}

function createItemId() {
  return `item-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function getEquippedWeapon() {
  if (!character.equippedWeapon) return null;
  return character.equippedWeapon;
}

function loadCharacter() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? normalizeCharacter(JSON.parse(raw)) : null;
  } catch (error) {
    console.warn("Could not load local character save.", error);
    return null;
  }
}

function saveCharacter() {
  if (!character) return;
  if (character.party) {
    const selfMember = character.party.members.find(member => member.id === "self");
    if (selfMember) { selfMember.name = character.name; selfMember.level = character.level; }
  }
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(character)); }
  catch (error) { console.warn("Local cache is unavailable.", error); }
  if (!currentUser) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    const snapshot = JSON.parse(JSON.stringify(character));
    const { error: cloudError } = await supabaseClient.from("characters").upsert({
      user_id: currentUser.id, character_name: snapshot.name, character_data: snapshot
    }, { onConflict: "user_id" });
    if (cloudError) console.error("Cloud save failed:", cloudError.message);
  }, 500);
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

async function createCharacter() {
  const input = document.getElementById("characterName");
  const name = input.value.trim();
  const error = document.getElementById("createError");

  if (name.length < 2) {
    error.textContent = "Имя должно содержать минимум 2 символа.";
    input.focus();
    return;
  }

  if (!currentUser) return;
  character = createFreshCharacter(name);
  const { error: createError } = await supabaseClient.from("characters").insert({ user_id: currentUser.id, character_name: name, character_data: character });
  if (createError) {
    character = null;
    error.textContent = createError.code === "23505" ? "У этого аккаунта уже есть персонаж." : "Не удалось создать персонажа. Попробуй ещё раз.";
    console.error(createError);
    return;
  }
  saveCharacter();
  openGame("overview");
}

function openGame(view) {
  if (!character) return startCreation();
  document.getElementById("sidebarName").textContent = character.name;
  document.getElementById("sidebarLevel").textContent = `Уровень ${character.level} / ${MAX_LEVEL}`;
  showScreen("game");
  renderView(view || "overview");
}

function renderView(view) {
  currentView = view;
  const content = document.getElementById("viewContent");
  const safeName = escapeHtml(character.name);
  const statRows = STAT_DEFINITIONS.map(stat => `
    <div class="stat-row">
      <div class="stat-copy">
        <strong>${stat.name}</strong>
        <small>${stat.description}</small>
      </div>
      <div class="stat-value">${character.stats[stat.id] || 1}</div>
      <button class="small-btn" data-add-stat="${stat.id}" ${character.statPoints < 1 ? "disabled" : ""} aria-label="Повысить характеристику ${stat.name}">+</button>
    </div>
  `).join("");

  const weaponClassCards = WEAPON_CLASSES.map(name => {
    const selected = character.weaponClass === name;
    return `
      <div class="weapon-class-card ${selected ? "selected" : ""}">
        <div><strong>${name}</strong><small>${selected ? "Текущая специализация" : "Класс оружия"}</small></div>
        <button class="small-btn class-select-btn" data-weapon-class="${escapeHtml(name)}" ${selected || character.weaponClass ? "disabled" : ""}>${selected ? "Выбрано" : "Выбрать"}</button>
      </div>
    `;
  }).join("");

  const xpRequired = character.level < MAX_LEVEL ? experienceToNextLevel(character.level) : 0;
  const xpPercent = xpRequired ? Math.min(100, (character.experience / xpRequired) * 100) : 100;
  const xpPanel = `
    <div class="xp-panel">
      <div class="xp-heading"><strong>Опыт персонажа</strong><span>${character.level >= MAX_LEVEL ? "Максимальный уровень" : `${character.experience} / ${xpRequired} XP`}</span></div>
      <div class="xp-track" role="progressbar" aria-label="Прогресс опыта" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(xpPercent)}"><div class="xp-fill" style="width:${xpPercent}%"></div></div>
      <small>${character.level >= MAX_LEVEL ? "Достигнут временный предел уровня." : `До следующего уровня: ${xpRequired - character.experience} XP`}</small>
    </div>`;

  const equippedWeapon = getEquippedWeapon();
  const inventoryTypeNames = { weapon: "Оружие", armor: "Броня", accessory: "Аксессуар", consumable: "Расходник", material: "Материал" };
  const filteredInventory = currentInventoryFilter === "all" ? character.inventory : character.inventory.filter(item => item.type === currentInventoryFilter);
  const inventoryItems = filteredInventory.map(item => {
    const isEquipped = equippedWeapon && equippedWeapon.id === item.id;
    const itemDetails = item.type === "weapon"
      ? `Оружие · ${escapeHtml(item.weaponClass || "Класс не указан")} · редкость ${escapeHtml(item.rarity)}`
      : `${inventoryTypeNames[item.type] || "Предмет"} · редкость ${escapeHtml(item.rarity)}`;
    const action = item.type === "weapon"
      ? (isEquipped
          ? '<span class="item-status">Экипировано</span>'
          : `<button class="small-btn" data-equip-item="${escapeHtml(item.id)}" ${character.weaponClass !== item.weaponClass ? "disabled" : ""}>Экипировать</button>`)
      : '<span class="item-status">Не экипируется</span>';
    const classWarning = item.type === "weapon" && character.weaponClass !== item.weaponClass
      ? '<small class="item-warning">Не соответствует выбранной специализации</small>' : "";
    return `
      <div class="inventory-item ${isEquipped ? "equipped" : ""}">
        <div class="inventory-item-copy"><strong>${escapeHtml(item.name)}</strong><small>${itemDetails}</small>${classWarning}</div>
        <div class="inventory-item-actions">${action}<button class="small-btn danger-btn" data-delete-item="${escapeHtml(item.id)}">Удалить</button></div>
      </div>`;
  }).join("");

  const party = character.party;
  const partyMembers = party ? party.members.map(member => {
    const isLeader = member.id === party.leaderId;
    const isSelf = member.id === "self";
    return `
      <div class="party-member">
        <div class="party-member-copy"><strong>${escapeHtml(member.name)}</strong><small>Уровень ${member.level}${isLeader ? " · Лидер" : ""}${isSelf ? " · Вы" : ""}</small></div>
        <div class="party-member-actions">
          ${!isLeader && party.leaderId === "self" ? `<button class="small-btn" data-party-leader="${escapeHtml(member.id)}">Передать лидерство</button>` : ""}
          ${!isSelf && party.leaderId === "self" ? `<button class="small-btn danger-btn" data-party-remove="${escapeHtml(member.id)}">Исключить</button>` : ""}
        </div>
      </div>`;
  }).join("") : "";
  const friendCards = character.friends.map(friend => `
    <div class="friend-card">
      <div class="party-member-copy"><strong>${escapeHtml(friend.name)}</strong><small>Уровень ${friend.level}</small></div>
      <div class="party-member-actions">
        <button class="small-btn" data-friend-invite="${escapeHtml(friend.id)}" ${!character.party || character.party.leaderId !== "self" || character.party.members.some(member => member.id === friend.id) ? "disabled" : ""}>Пригласить в отряд</button>
        <button class="small-btn danger-btn" data-friend-remove="${escapeHtml(friend.id)}">Удалить</button>
      </div>
    </div>`).join("");
  const chatMessages = character.chatMessages.filter(message => message.channel === currentChatChannel).map(message => {
    const time = new Date(message.createdAt);
    const timeLabel = Number.isNaN(time.getTime()) ? "" : time.toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
    return `
      <div class="chat-message ${message.isOwn ? "own" : ""} ${message.isSystem ? "system" : ""}">
        <div class="chat-message-meta"><strong>${escapeHtml(message.sender)}</strong><time>${escapeHtml(timeLabel)}</time></div>
        <p>${escapeHtml(message.text)}</p>
      </div>`;
  }).join("");
  const requestCards = character.friendRequests.map(request => `
    <div class="friend-card">
      <div class="party-member-copy"><strong>${escapeHtml(request.name)}</strong><small>Уровень ${request.level} · ${request.status === "incoming" ? "Входящий запрос" : "Исходящий запрос"}</small></div>
      <div class="party-member-actions">
        ${request.status === "incoming" ? `<button class="small-btn" data-friend-accept="${escapeHtml(request.id)}">Принять</button><button class="small-btn danger-btn" data-friend-decline="${escapeHtml(request.id)}">Отклонить</button>` : `<button class="small-btn danger-btn" data-friend-cancel="${escapeHtml(request.id)}">Отменить</button>`}
      </div>
    </div>`).join("");
  const views = {
    overview: `
      <h3 class="content-title">Добро пожаловать, ${safeName}</h3>
      <p class="content-subtitle">Твоё путешествие по парящему замку начинается.</p>
      <div class="world-banner"><div><strong>AINCORE</strong><span>Мир над облаками</span></div></div>
      ${xpPanel}
      <div class="info-grid">
        <div class="info-card"><small>Уровень персонажа</small><strong>${character.level}</strong></div>
        <div class="info-card"><small>Очки характеристик</small><strong>${character.statPoints}</strong></div>
        <div class="info-card"><small>Класс оружия</small><strong>${character.weaponClass || "Не выбран"}</strong></div>
        <div class="info-card"><small>Экипированное оружие</small><strong>${equippedWeapon ? escapeHtml(equippedWeapon.name) : "Нет"}</strong></div>
      </div>
      <p class="notice" style="margin-top:16px">Это ранняя браузерная сборка. Персонаж и его базовые данные сохраняются в браузере на этом устройстве. Сетевое сохранение и многопользовательский режим пока не подключены.</p>
    `,
    character: `
      <h3 class="content-title">Персонаж</h3>
      <p class="content-subtitle">Уровень ${character.level} / ${MAX_LEVEL} · Свободные очки характеристик: <strong>${character.statPoints}</strong></p>
      ${xpPanel}
      <div class="stat-list">${statRows}</div>
      <p class="notice" style="margin-top:16px">При каждом повышении уровня все семь характеристик автоматически увеличиваются на 1 уровень. Дополнительно игрок получает 3 очка для свободного распределения. Формулы влияния характеристик на бой будут добавлены отдельно.</p>
      <div class="xp-test"><strong>Временная проверка опыта</strong><span>Эти кнопки нужны только для тестирования прокачки. Позже опыт будет начисляться за игровые действия.</span><div class="xp-test-actions"><button class="small-btn" data-add-xp="10" ${character.level >= MAX_LEVEL ? "disabled" : ""}>+10 XP</button><button class="small-btn" data-add-xp="50" ${character.level >= MAX_LEVEL ? "disabled" : ""}>+50 XP</button><button class="small-btn" data-add-xp="100" ${character.level >= MAX_LEVEL ? "disabled" : ""}>+100 XP</button></div></div>
    `,
    weapon: `
      <h3 class="content-title">Специализация оружия</h3>
      <p class="content-subtitle">Выбери один класс оружия. У каждого класса будет собственный стиль боя и набор Sword Skills.</p>
      <div class="weapon-class-list">${weaponClassCards}</div>
      <p class="notice" style="margin-top:16px">${character.weaponClass ? "Специализация выбрана. Система смены класса будет добавлена после определения её правил и времени ожидания." : "Пока можно выбрать начальную специализацию. Повторная смена класса ещё не подключена."}</p>
      <div class="rarity-panel"><small>Шкала редкости оружия</small><div class="rarity-list">${RARITIES.map((rarity, index) => `<span class="rarity-tier rarity-${rarity.toLowerCase()}">${rarity}</span>`).join("")}</div></div>
    `,
    party: `
      <h3 class="content-title">Отряд</h3>
      <p class="content-subtitle">Создание отряда и управление его составом.</p>
      ${party ? `
        <div class="party-summary"><strong>Отряд создан</strong><span>${party.members.length} участник(ов)</span></div>
        <div class="party-member-list">${partyMembers}</div>
        ${party.leaderId === "self" ? `
          <div class="party-test">
            <strong>Добавить участника для тестирования</strong>
            <span>Это локальная имитация состава отряда. Другие реальные игроки пока не подключены.</span>
            <div class="party-add-row"><input id="partyMemberName" class="text-field" maxlength="20" placeholder="Имя тестового игрока"><button class="small-btn" data-party-add>Добавить</button></div>
          </div>
          <button class="small-btn danger-btn party-leave" data-party-disband>Распустить отряд</button>
        ` : `<button class="small-btn party-leave" data-party-leave>Покинуть отряд</button>`}
      ` : `
        <div class="empty-state"><strong>Ты пока не состоишь в отряде</strong><p>Создай отряд, чтобы подготовиться к совместным рейдам.</p></div>
        <button class="btn party-create" data-party-create>Создать отряд</button>
      `}
      <p class="notice party-notice">Пока это локальный прототип: состав отряда сохраняется только в этом браузере. Приглашения, принятие заявок и синхронизация между игроками появятся после подключения игрового сервера. Размер отряда пока не ограничен, поскольку правило ещё не определено.</p>
    `,
    friends: `
      <h3 class="content-title">Друзья</h3>
      <p class="content-subtitle">Список друзей и запросы на добавление.</p>
      <div class="friend-add-panel">
        <strong>Отправить запрос</strong>
        <span>Введи имя тестового игрока. В текущей сборке запрос будет локальной демонстрацией, а не отправкой реальному аккаунту.</span>
        <div class="party-add-row"><input id="friendNameInput" class="text-field" maxlength="20" placeholder="Имя игрока"><button class="small-btn" data-friend-send>Отправить</button></div>
        <button class="small-btn" data-friend-test-incoming>Создать тестовый входящий запрос</button>
      </div>
      <div class="inventory-heading"><strong>Входящие и исходящие запросы</strong><span>${character.friendRequests.length}</span></div>
      ${requestCards || '<div class="empty-state"><strong>Запросов нет</strong><p>Здесь будут отображаться запросы в друзья.</p></div>'}
      <div class="inventory-heading"><strong>Мои друзья</strong><span>${character.friends.length}</span></div>
      ${friendCards || '<div class="empty-state"><strong>Список друзей пуст</strong><p>Добавленные друзья будут отображаться здесь.</p></div>'}
      <p class="notice party-notice">Друзья и запросы сейчас хранятся только в локальном сохранении браузера. Поиск реальных игроков, доставка запросов и синхронизация появятся после подключения сервера.</p>
    `,
    chat: `
      <h3 class="content-title">Чат</h3>
      <p class="content-subtitle">Общение с другими игроками.</p>
      <div class="chat-channels">
        <button class="small-btn ${currentChatChannel === "general" ? "channel-active" : ""}" data-chat-channel="general">Общий чат</button>
        <button class="small-btn ${currentChatChannel === "party" ? "channel-active" : ""}" data-chat-channel="party" ${character.party ? "" : "disabled"}>Чат отряда</button>
      </div>
      ${currentChatChannel === "party" && !character.party ? '<div class="empty-state"><strong>Ты не состоишь в отряде</strong><p>Чтобы пользоваться чатом отряда, сначала создай или вступи в отряд.</p></div>' : `
        <div class="chat-log" aria-live="polite">
          ${chatMessages || '<div class="empty-state"><strong>Сообщений пока нет</strong><p>Начни общение первым.</p></div>'}
        </div>
        <form class="chat-compose" id="chatForm">
          <label class="field-label" for="chatInput">Сообщение</label>
          <textarea id="chatInput" class="text-field chat-input" maxlength="500" rows="3" placeholder="Напиши сообщение..." required></textarea>
          <div class="chat-compose-actions"><small>Максимум 500 символов</small><button class="small-btn" type="submit">Отправить</button></div>
        </form>
        <div class="chat-test">
          <strong>Проверка чата</strong>
          <span>Добавляет демонстрационное входящее сообщение. Оно не отправляется другому игроку.</span>
          <button class="small-btn" data-chat-test-incoming>Добавить тестовое сообщение</button>
        </div>
      `}
      <p class="notice party-notice">Это локальный прототип: сообщения хранятся только в браузере на этом устройстве. Реальная доставка, онлайн-игроки, личные сообщения и модерация потребуют серверной части.</p>
    `,
    skills: `
      <h3 class="content-title">Навыки</h3>
      <p class="content-subtitle">Навыки персонажа и Sword Skills выбранного класса.</p>
      <div class="empty-state">
        <strong>${character.weaponClass ? character.weaponClass : "Класс оружия не выбран"}</strong>
        <p>${character.weaponClass ? "Набор Sword Skills этого класса будет отображаться здесь. Навыки будут открываться по мере развития мастерства." : "Сначала выбери специализацию оружия. После этого здесь появятся связанные с ней навыки."}</p>
      </div>
    `,
    inventory: `
      <h3 class="content-title">Инвентарь</h3>
      <p class="content-subtitle">Предметы персонажа и экипировка.</p>
      <div class="equipment-slot">
        <div><small>Экипированное оружие</small><strong>${equippedWeapon ? escapeHtml(equippedWeapon.name) : "Пусто"}</strong></div>
        <span class="slot-mark">1 / 1</span>
      </div>
      <div class="inventory-heading"><strong>Предметы</strong><span>${filteredInventory.length} из ${character.inventory.length} шт.</span></div>
      <div class="inventory-filters">${[["all","Все"],["weapon","Оружие"],["armor","Броня"],["accessory","Аксессуары"],["consumable","Расходники"],["material","Материалы"]].map(([type,label]) => `<button class="small-btn ${currentInventoryFilter === type ? "channel-active" : ""}" data-inventory-filter="${type}">${label}</button>`).join("")}</div>
      ${filteredInventory.length ? inventoryItems : '<div class="empty-state"><strong>Предметов в этой категории нет</strong><p>Попробуй выбрать другую категорию или получи тестовый предмет.</p></div>'}
      <div class="loot-test">
        <strong>Тестовое получение предметов</strong>
        <span>Временные кнопки для проверки инвентаря. Эти предметы не являются частью финального игрового лута.</span>
        <div class="xp-test-actions">
          <button class="small-btn" data-loot-weapon ${character.weaponClass ? "" : "disabled"}>Получить оружие</button>
          <button class="small-btn" data-loot-misc>Получить материал</button>
          <button class="small-btn" data-loot-consumable>Получить расходник</button>
          <button class="small-btn" data-loot-armor>Получить броню</button>
          <button class="small-btn" data-loot-accessory>Получить аксессуар</button>
        </div>
        ${character.weaponClass ? "" : '<small class="item-warning">Сначала выбери специализацию, чтобы получить тестовое оружие.</small>'}
      </div>
    `
  };

  content.innerHTML = views[view] || views.overview;
  document.querySelectorAll(".nav-btn[data-view]").forEach(button => {
    button.classList.toggle("active", button.dataset.view === view);
  });
}

function gainExperience(amount) {
  if (!Number.isFinite(amount) || amount <= 0 || character.level >= MAX_LEVEL) return;
  let remaining = amount;
  while (remaining > 0 && character.level < MAX_LEVEL) {
    const needed = experienceToNextLevel(character.level) - character.experience;
    if (remaining < needed) {
      character.experience += remaining;
      remaining = 0;
    } else {
      remaining -= needed;
      character.experience = 0;
      character.level += 1;
      STAT_DEFINITIONS.forEach(stat => { character.stats[stat.id] = (character.stats[stat.id] || 1) + 1; });
      character.statPoints += 3;
    }
  }
  if (character.level >= MAX_LEVEL) character.experience = 0;
  saveCharacter();
  openGame(currentView);
}

function allocateStat(statId) {
  if (!STAT_DEFINITIONS.some(stat => stat.id === statId) || character.statPoints < 1) return;
  character.stats[statId] = (character.stats[statId] || 1) + 1;
  character.statPoints -= 1;
  saveCharacter();
  renderView("character");
}

function addTestWeapon() {
  if (!character.weaponClass) return;
  const names = {
    "Двуручный меч": "Учебный двуручный меч",
    "Рапира": "Учебная рапира",
    "Катана": "Учебная катана",
    "Молот": "Учебный молот",
    "Одноручный меч": "Учебный одноручный меч",
    "Копьё": "Учебное копьё"
  };
  character.inventory.push({
    id: createItemId(),
    type: "weapon",
    name: names[character.weaponClass],
    rarity: "E",
    weaponClass: character.weaponClass
  });
  saveCharacter();
  renderView("inventory");
}

function addTestMiscItem(type = "material") {
  const itemNames = { material: "Тестовый материал", consumable: "Тестовое зелье", armor: "Тестовая броня", accessory: "Тестовый аксессуар" };
  character.inventory.push({
    id: createItemId(),
    type,
    name: itemNames[type] || "Тестовый предмет",
    rarity: "E",
    weaponClass: null
  });
  saveCharacter();
  renderView("inventory");
}

function deleteInventoryItem(itemId) {
  const item = character.inventory.find(entry => entry.id === itemId);
  if (!item) return;
  character.inventory = character.inventory.filter(entry => entry.id !== itemId);
  if (character.equippedWeapon && character.equippedWeapon.id === itemId) character.equippedWeapon = null;
  saveCharacter();
  renderView("inventory");
}

function equipInventoryItem(itemId) {
  const item = character.inventory.find(entry => entry.id === itemId);
  if (!item || item.type !== "weapon" || item.weaponClass !== character.weaponClass) return;
  character.equippedWeapon = { ...item };
  saveCharacter();
  renderView("inventory");
}

function chooseWeaponClass(className) {
  if (!WEAPON_CLASSES.includes(className) || character.weaponClass) return;
  character.weaponClass = className;
  saveCharacter();
  renderView("weapon");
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
document.getElementById("logoutButton").addEventListener("click", async () => { await supabaseClient.auth.signOut(); currentUser = null; character = null; showScreen("auth"); });
document.getElementById("characterName").addEventListener("keydown", event => {
  if (event.key === "Enter") createCharacter();
});
document.querySelectorAll(".nav-btn[data-view]").forEach(button => {
  button.addEventListener("click", () => renderView(button.dataset.view));
});
document.getElementById("viewContent").addEventListener("submit", event => {
  if (event.target.id === "chatForm") {
    event.preventDefault();
    sendChatMessage();
  }
});
document.getElementById("viewContent").addEventListener("click", event => {
  const inventoryFilter = event.target.closest("[data-inventory-filter]");
  if (inventoryFilter) { currentInventoryFilter = inventoryFilter.dataset.inventoryFilter; return renderView("inventory"); }
  const deleteItem = event.target.closest("[data-delete-item]");
  if (deleteItem) return deleteInventoryItem(deleteItem.dataset.deleteItem);
  const chatChannel = event.target.closest("[data-chat-channel]");
  if (chatChannel) {
    currentChatChannel = chatChannel.dataset.chatChannel;
    return renderView("chat");
  }
  const chatTest = event.target.closest("[data-chat-test-incoming]");
  if (chatTest) return addTestChatMessage();
  const friendSend = event.target.closest("[data-friend-send]");
  if (friendSend) return sendFriendRequest();
  const friendIncoming = event.target.closest("[data-friend-test-incoming]");
  if (friendIncoming) return addTestIncomingFriendRequest();
  const friendAccept = event.target.closest("[data-friend-accept]");
  if (friendAccept) return acceptFriendRequest(friendAccept.dataset.friendAccept);
  const friendDecline = event.target.closest("[data-friend-decline]");
  if (friendDecline) return removeFriendRequest(friendDecline.dataset.friendDecline);
  const friendCancel = event.target.closest("[data-friend-cancel]");
  if (friendCancel) return removeFriendRequest(friendCancel.dataset.friendCancel);
  const friendRemove = event.target.closest("[data-friend-remove]");
  if (friendRemove) return removeFriend(friendRemove.dataset.friendRemove);
  const friendInvite = event.target.closest("[data-friend-invite]");
  if (friendInvite) return inviteFriendToParty(friendInvite.dataset.friendInvite);
  const partyCreate = event.target.closest("[data-party-create]");
  if (partyCreate) return createParty();
  const partyAdd = event.target.closest("[data-party-add]");
  if (partyAdd) return addPartyTestMember();
  const partyRemove = event.target.closest("[data-party-remove]");
  if (partyRemove) return removePartyMember(partyRemove.dataset.partyRemove);
  const partyLeader = event.target.closest("[data-party-leader]");
  if (partyLeader) return transferPartyLeadership(partyLeader.dataset.partyLeader);
  const partyLeave = event.target.closest("[data-party-leave]");
  if (partyLeave) return leaveParty();
  const partyDisband = event.target.closest("[data-party-disband]");
  if (partyDisband) return disbandParty();
  const lootWeaponButton = event.target.closest("[data-loot-weapon]");
  if (lootWeaponButton) return addTestWeapon();
  const lootMiscButton = event.target.closest("[data-loot-misc]");
  if (lootMiscButton) return addTestMiscItem("material");
  const lootConsumable = event.target.closest("[data-loot-consumable]");
  if (lootConsumable) return addTestMiscItem("consumable");
  const lootArmor = event.target.closest("[data-loot-armor]");
  if (lootArmor) return addTestMiscItem("armor");
  const lootAccessory = event.target.closest("[data-loot-accessory]");
  if (lootAccessory) return addTestMiscItem("accessory");
  const equipButton = event.target.closest("[data-equip-item]");
  if (equipButton) return equipInventoryItem(equipButton.dataset.equipItem);
  const xpButton = event.target.closest("[data-add-xp]");
  if (xpButton) return gainExperience(Number(xpButton.dataset.addXp));
  const statButton = event.target.closest("[data-add-stat]");
  if (statButton) return allocateStat(statButton.dataset.addStat);
  const classButton = event.target.closest("[data-weapon-class]");
  if (classButton) chooseWeaponClass(classButton.dataset.weaponClass);
});

function sendChatMessage() {
  const input = document.getElementById("chatInput");
  const text = input ? input.value.trim() : "";
  if (!text || text.length > 500) return;
  if (currentChatChannel === "party" && !character.party) return;
  character.chatMessages.push({ id: createItemId(), channel: currentChatChannel, sender: character.name, text, createdAt: new Date().toISOString(), isOwn: true, isSystem: false });
  character.chatMessages = character.chatMessages.slice(-100);
  saveCharacter();
  renderView("chat");
}

function addTestChatMessage() {
  if (currentChatChannel === "party" && !character.party) return;
  const sender = currentChatChannel === "party" ? "Участник отряда" : "Путник";
  const samples = ["Кто-нибудь собирается исследовать следующий этаж?", "Есть желающие отправиться в подземелье?", "Всем удачного приключения!"];
  character.chatMessages.push({ id: createItemId(), channel: currentChatChannel, sender, text: samples[Math.floor(Math.random() * samples.length)], createdAt: new Date().toISOString(), isOwn: false, isSystem: false });
  character.chatMessages = character.chatMessages.slice(-100);
  saveCharacter();
  renderView("chat");
}

function sendFriendRequest() {
  const input = document.getElementById("friendNameInput");
  const name = input ? input.value.trim() : "";
  if (name.length < 2 || name.toLowerCase() === character.name.toLowerCase()) return;
  if (character.friends.some(friend => friend.name.toLowerCase() === name.toLowerCase())) return;
  if (character.friendRequests.some(request => request.name.toLowerCase() === name.toLowerCase())) return;
  character.friendRequests.push({ id: createItemId(), name, level: 1, status: "outgoing" });
  saveCharacter();
  renderView("friends");
}

function addTestIncomingFriendRequest() {
  const name = "Тестовый игрок";
  if (character.friends.some(friend => friend.name === name) || character.friendRequests.some(request => request.name === name)) return;
  character.friendRequests.push({ id: createItemId(), name, level: 1, status: "incoming" });
  saveCharacter();
  renderView("friends");
}

function acceptFriendRequest(requestId) {
  const request = character.friendRequests.find(entry => entry.id === requestId && entry.status === "incoming");
  if (!request) return;
  character.friends.push({ id: request.id, name: request.name, level: request.level });
  character.friendRequests = character.friendRequests.filter(entry => entry.id !== requestId);
  saveCharacter();
  renderView("friends");
}

function removeFriendRequest(requestId) {
  character.friendRequests = character.friendRequests.filter(entry => entry.id !== requestId);
  saveCharacter();
  renderView("friends");
}

function removeFriend(friendId) {
  character.friends = character.friends.filter(friend => friend.id !== friendId);
  if (character.party && character.party.members.some(member => member.id === friendId)) {
    character.party.members = character.party.members.filter(member => member.id !== friendId);
    if (!character.party.members.length) character.party = null;
  }
  saveCharacter();
  renderView("friends");
}

function inviteFriendToParty(friendId) {
  if (!character.party || character.party.leaderId !== "self") return;
  const friend = character.friends.find(entry => entry.id === friendId);
  if (!friend || character.party.members.some(member => member.id === friendId)) return;
  character.party.members.push({ id: friend.id, name: friend.name, level: friend.level });
  saveCharacter();
  renderView("friends");
}

function createParty() {
  if (character.party) return;
  character.party = { id: createItemId(), leaderId: "self", members: [{ id: "self", name: character.name, level: character.level }] };
  saveCharacter();
  renderView("party");
}

function addPartyTestMember() {
  if (!character.party || character.party.leaderId !== "self") return;
  const input = document.getElementById("partyMemberName");
  const name = input ? input.value.trim() : "";
  if (name.length < 2) return;
  if (character.party.members.some(member => member.name.toLowerCase() === name.toLowerCase())) return;
  character.party.members.push({ id: createItemId(), name, level: 1 });
  saveCharacter();
  renderView("party");
}

function removePartyMember(memberId) {
  if (!character.party || character.party.leaderId !== "self" || memberId === "self") return;
  character.party.members = character.party.members.filter(member => member.id !== memberId);
  saveCharacter();
  renderView("party");
}

function transferPartyLeadership(memberId) {
  if (!character.party || character.party.leaderId !== "self" || !character.party.members.some(member => member.id === memberId)) return;
  character.party.leaderId = memberId;
  saveCharacter();
  renderView("party");
}

function leaveParty() {
  if (!character.party || character.party.leaderId === "self") return;
  character.party.members = character.party.members.filter(member => member.id !== "self");
  character.party = null;
  saveCharacter();
  renderView("party");
}

function disbandParty() {
  if (!character.party || character.party.leaderId !== "self") return;
  character.party = null;
  saveCharacter();
  renderView("party");
}

async function loadCloudCharacter() {
  const { data, error } = await supabaseClient.from("characters").select("character_name, character_data").eq("user_id", currentUser.id).maybeSingle();
  if (error) { document.getElementById("authError").textContent = "Не удалось загрузить персонажа. Обнови страницу."; console.error(error); return; }
  if (data && data.character_data) {
    character = normalizeCharacter(data.character_data);
    if (character) { saveCharacter(); openGame("overview"); return; }
  }
  character = null;
  startCreation();
}
async function handleAuth(mode) {
  if (authBusy) return;
  if (!supabaseClient) { document.getElementById("authError").textContent = "Не загрузилась библиотека авторизации. Проверь подключение к интернету и обнови страницу."; return; }
  const email = document.getElementById("authEmail").value.trim();
  const password = document.getElementById("authPassword").value;
  const message = document.getElementById("authError");
  message.textContent = "";
  if (!email || password.length < 6) { message.textContent = "Укажи почту и пароль не короче 6 символов."; return; }
  authBusy = true;
  const buttons = document.querySelectorAll("#authForm button, #registerButton");
  buttons.forEach(button => { button.disabled = true; });
  try {
    const result = mode === "register" ? await supabaseClient.auth.signUp({ email, password }) : await supabaseClient.auth.signInWithPassword({ email, password });
    if (result.error) throw result.error;
    if (mode === "register" && !result.data.session) { message.textContent = "Аккаунт создан. Проверь почту и подтверди адрес, затем войди."; return; }
    currentUser = result.data.user;
    if (currentUser) await loadCloudCharacter();
  } catch (error) { message.textContent = error.message || "Ошибка авторизации."; }
  finally { authBusy = false; buttons.forEach(button => { button.disabled = false; }); }
}
document.getElementById("authForm").addEventListener("submit", event => { event.preventDefault(); handleAuth("login"); });
document.getElementById("registerButton").addEventListener("click", () => handleAuth("register"));
async function initializeAuth() {
  showScreen("auth");
  if (!supabaseClient) {
    document.getElementById("authError").textContent = "Не удалось подключить Supabase. Обнови страницу; если ошибка повторится, сообщи об этом разработчику.";
    return;
  }
  const { data, error } = await supabaseClient.auth.getSession();
  if (error) { document.getElementById("authError").textContent = error.message; return; }
  if (data.session) { currentUser = data.session.user; await loadCloudCharacter(); }
  supabaseClient.auth.onAuthStateChange((event, session) => {
    if (event === "SIGNED_OUT") { currentUser = null; character = null; showScreen("auth"); }
  });
}
window.__aincoreAppReady = true;
if (typeof window.__aincoreSetDiagnostic === "function") {
  window.__aincoreSetDiagnostic("Игровой скрипт запущен. Можно проверять регистрацию и вход.");
}
initializeAuth();
