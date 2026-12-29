const STORAGE_KEY = "aincore_prototype_character_v1";
const SUPABASE_URL = "https://vrhcyewnowvrujxmvnmw.supabase.co";
const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_OY2Q0g-wF6I1Di2ybrobtw_ccxvUEap";
const supabaseClient = window.supabase && typeof window.supabase.createClient === "function"
  ? window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY)
  : null;
const telegramWebApp = window.Telegram && window.Telegram.WebApp;
if (telegramWebApp) {
  telegramWebApp.ready();
  telegramWebApp.expand();
}
let currentUser = null;
let saveTimer = null;
let authBusy = false;
let socialBusy = false;
let socialError = "";
let friendSearchResults = [];
let socialRealtime = null;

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
  game: document.getElementById("gameScreen"),
  battle: document.getElementById("battleScreen")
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
    const selfMember = character.party.members.find(member => member.id === currentUser.id);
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
  document.body.classList.toggle("in-battle", name === "battle");
}

// Android browsers resize the visible viewport when their address bar appears.
function syncBattleViewport() {
  const viewport = window.visualViewport;
  const height = viewport ? viewport.height : window.innerHeight;
  const top = viewport ? viewport.offsetTop : 0;
  document.documentElement.style.setProperty("--battle-viewport-height", Math.round(height) + "px");
  document.documentElement.style.setProperty("--battle-viewport-top", Math.round(top) + "px");
}
syncBattleViewport();
window.addEventListener("resize", syncBattleViewport, { passive: true });
window.addEventListener("orientationchange", syncBattleViewport, { passive: true });
if (window.visualViewport) {
  window.visualViewport.addEventListener("resize", syncBattleViewport, { passive: true });
  window.visualViewport.addEventListener("scroll", syncBattleViewport, { passive: true });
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
  try { await loadSocialData(); subscribeSocialRealtime(); } catch (socialLoadError) { socialError = socialLoadError.message || "Не удалось загрузить социальные данные."; console.error(socialLoadError); }
  saveCharacter();
  openGame("overview");
}

function openGame(view) {
  if (!character) return startCreation();
  document.getElementById("gameContentPanel").appendChild(document.getElementById("viewContent"));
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
        <button class="small-btn class-select-btn" data-weapon-class="${escapeHtml(name)}" ${selected || character.weaponClass ? "disabled" : ""}>${selected ? "Выбрано" : character.weaponClass ? "Недоступно" : "Выбрать класс"}</button>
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

  const party=character.party;
  const partyMembers=party?party.members.map(m=>{const leader=m.id===party.leaderId,self=m.id===currentUser.id;return `
    <div class="party-member"><div class="party-member-copy"><strong>${escapeHtml(m.name)}</strong><small>Уровень ${m.level}${leader?" · Лидер":""}${self?" · Вы":""}</small></div><div class="party-member-actions">
    ${!leader&&party.leaderId===currentUser.id?`<button class="small-btn" data-party-leader="${escapeHtml(m.id)}">Передать лидерство</button>`:""}
    ${!self&&party.leaderId===currentUser.id?`<button class="small-btn danger-btn" data-party-remove="${escapeHtml(m.id)}">Исключить</button>`:""}</div></div>`;}).join(""):"";
  const friendCards=character.friends.map(f=>`<div class="friend-card"><div class="party-member-copy"><strong>${escapeHtml(f.name)}</strong><small>Уровень ${f.level}</small></div><div class="party-member-actions">
    <button class="small-btn" data-friend-invite="${escapeHtml(f.id)}" ${!party||party.leaderId!==currentUser.id||party.members.some(m=>m.id===f.id)?"disabled":""}>Пригласить в отряд</button>
    <button class="small-btn danger-btn" data-friend-remove="${escapeHtml(f.id)}">Удалить</button></div></div>`).join("");
  const chatMessages=character.chatMessages.filter(m=>m.channel===currentChatChannel).map(m=>{const d=new Date(m.createdAt),t=Number.isNaN(d.getTime())?"":d.toLocaleString("ru-RU",{day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit"});return `<div class="chat-message ${m.isOwn?"own":""}"><div class="chat-message-meta"><strong>${escapeHtml(m.sender)}</strong><time>${escapeHtml(t)}</time></div><p>${escapeHtml(m.text)}</p></div>`;}).join("");
  const requestCards=character.friendRequests.map(r=>`<div class="friend-card"><div class="party-member-copy"><strong>${escapeHtml(r.name)}</strong><small>Уровень ${r.level} · ${r.status==="incoming"?"Входящий запрос":"Исходящий запрос"}</small></div><div class="party-member-actions">
    ${r.status==="incoming"?`<button class="small-btn" data-friend-accept="${escapeHtml(r.id)}">Принять</button><button class="small-btn danger-btn" data-friend-decline="${escapeHtml(r.id)}">Отклонить</button>`:`<button class="small-btn danger-btn" data-friend-cancel="${escapeHtml(r.id)}">Отменить</button>`}</div></div>`).join("");
  const inviteCards=(character.partyInvites||[]).map(i=>`<div class="friend-card"><div class="party-member-copy"><strong>${escapeHtml(i.name)}</strong><small>Приглашение в отряд · уровень ${i.level}</small></div><div class="party-member-actions"><button class="small-btn" data-party-invite-accept="${escapeHtml(i.id)}">Принять</button><button class="small-btn danger-btn" data-party-invite-decline="${escapeHtml(i.id)}">Отклонить</button></div></div>`).join("");
  const outgoingInvites=(character.partyOutgoingInvites||[]).map(i=>`<div class="friend-card"><strong>${escapeHtml(i.name)}</strong><small>Ожидает ответа</small></div>`).join("");
  const searchCards=friendSearchResults.map(p=>`<div class="friend-card"><div class="party-member-copy"><strong>${escapeHtml(p.character_name)}</strong><small>Уровень ${p.level}</small></div><button class="small-btn" data-friend-result="${escapeHtml(p.user_id)}">Добавить</button></div>`).join("");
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
      ${!character.weaponClass ? `
        <div class="dungeon-entry-card class-choice-prompt">
          <div><strong>Выбери класс оружия</strong><p>Это твоя основная боевая специализация. После выбора сменить её обычным способом будет нельзя.</p></div>
          <button class="btn" data-open-weapon>Выбрать класс</button>
        </div>
      ` : ""}
      <div class="dungeon-entry-card">
        <div><strong>Готов отправиться в подземелье?</strong><p>Бой откроется на отдельном полноэкранном экране.</p></div>
        <button class="btn" data-enter-dungeon>Войти в подземелье</button>
      </div>
    `,
    character: `
      <h3 class="content-title">Персонаж</h3>
      <p class="content-subtitle">Уровень ${character.level} / ${MAX_LEVEL} · Свободные очки характеристик: <strong>${character.statPoints}</strong></p>
      ${xpPanel}
      <div class="stat-list">${statRows}</div>
    `,
    weapon: `
      <h3 class="content-title">Специализация оружия</h3>
      <p class="content-subtitle">Выбери один класс оружия. Это постоянная специализация персонажа, определяющая его боевой стиль и навыки.</p>
      ${character.weaponClass ? `<div class="notice">Твоя специализация: <strong>${escapeHtml(character.weaponClass)}</strong>. Обычная смена класса не предусмотрена.</div>` : `<div class="notice">Класс ещё не выбран. Нажми «Выбрать класс» рядом с понравившимся оружием.</div>`}
      <div class="weapon-class-list">${weaponClassCards}</div>
      <div class="rarity-panel"><small>Шкала редкости оружия</small><div class="rarity-list">${RARITIES.map((rarity, index) => `<span class="rarity-tier rarity-${rarity.toLowerCase()}">${rarity}</span>`).join("")}</div></div>
    `,
    dungeon: `
      <div class="battle-screen">
        <div class="battle-heading">
          <div><div class="eyebrow">Dungeon encounter</div><h3 class="content-title">Подземелье</h3></div>
          <button class="small-btn battle-exit" data-exit-dungeon>Покинуть подземелье</button>
        </div>
        <div class="battle-arena">
          <section class="battle-side battle-enemies">
            <div class="battle-side-heading"><span>Противники</span><small>До 5 монстров</small></div>
            <div class="battle-units enemy-units">
              ${["Пещерный гоблин","Лесной волк","Скелет-воин"].map((name,i)=>`
                <article class="battle-unit enemy-unit">
                  <div class="battle-avatar enemy-avatar">${["G","W","S"][i]}</div>
                  <strong>${name}</strong>
                </article>`).join("")}
            </div>
          </section>
          <div class="battle-divider"><span>VS</span></div>
          <section class="battle-side battle-allies">
            <div class="battle-side-heading"><span>Отряд</span><small>До 5 игроков</small></div>
            <div class="battle-units ally-units">
              ${(character.party?.members?.length ? character.party.members : [{id:currentUser.id,name:character.name,level:character.level}]).slice(0,5).map((member,i)=>`
                <article class="battle-unit ally-unit ${member.id===currentUser.id?"is-self":""}">
                  <div class="battle-avatar ally-avatar">${escapeHtml(member.name.slice(0,1).toUpperCase())}</div>
                  <strong>${escapeHtml(member.name)}</strong>
                  <small>Уровень ${member.level}${member.id===currentUser.id?" · Вы":""}</small>
                </article>`).join("")}
            </div>
          </section>
        </div>
        <section class="battle-actions">
          <div class="battle-actions-heading"><strong>Твои действия</strong><small>Один ход — одно действие</small></div>
          <div class="battle-action-groups">
            <div class="battle-utility-buttons">
              <button class="battle-action battle-utility" disabled><span class="action-symbol">◈</span><span>Защита</span></button>
              <button class="battle-action battle-utility" disabled><span class="action-symbol">✚</span><span>Зелье</span></button>
              <button class="battle-action battle-utility" disabled><span class="action-symbol">◆</span><span>Камни</span></button>
            </div>
            <div class="battle-primary-buttons">
              <button class="battle-action battle-primary" disabled><span class="action-symbol">⚔</span><span>Атака</span></button>
              <button class="battle-action battle-primary" disabled><span class="action-symbol">✦</span><span>Скилл 1</span></button>
              <button class="battle-action battle-primary" disabled><span class="action-symbol">✧</span><span>Скилл 2</span></button>
            </div>
          </div>
        </section>
      </div>
    `,
    party: `
      <h3 class="content-title">Отряд</h3><p class="content-subtitle">Совместные приключения и управление составом.</p>
      ${party?`<div class="party-summary"><strong>Отряд создан</strong><span>${party.members.length} участник(ов)</span></div><div class="party-member-list">${partyMembers}</div>
        ${party.leaderId===currentUser.id?`<p class="notice">Приглашать в отряд можно через список друзей.</p><button class="small-btn danger-btn party-leave" data-party-disband>Распустить отряд</button>`:`<button class="small-btn party-leave" data-party-leave>Покинуть отряд</button>`}`:
        `<div class="empty-state"><strong>Ты пока не состоишь в отряде</strong><p>Создай отряд или прими приглашение.</p></div><button class="btn party-create" data-party-create>Создать отряд</button>`}
      <div class="inventory-heading"><strong>Входящие приглашения</strong><span>${(character.partyInvites||[]).length}</span></div>${inviteCards||'<div class="empty-state"><p>Новых приглашений нет.</p></div>'}
      <div class="inventory-heading"><strong>Отправленные приглашения</strong></div>${outgoingInvites||'<div class="empty-state"><p>Нет ожидающих приглашений.</p></div>'}
      ${socialError?`<p class="notice">${escapeHtml(socialError)}</p>`:""}
    `,
    friends: `
      <h3 class="content-title">Друзья</h3><p class="content-subtitle">Поиск игроков по имени персонажа.</p>
      <div class="friend-add-panel"><strong>Найти игрока</strong><div class="party-add-row"><input id="friendNameInput" class="text-field" maxlength="20" placeholder="Имя персонажа"><button class="small-btn" data-friend-send>Найти</button></div></div>
      ${searchCards}${socialError?`<p class="notice">${escapeHtml(socialError)}</p>`:""}
      <div class="inventory-heading"><strong>Запросы в друзья</strong><span>${character.friendRequests.length}</span></div>${requestCards||'<div class="empty-state"><strong>Запросов нет</strong></div>'}
      <div class="inventory-heading"><strong>Мои друзья</strong><span>${character.friends.length}</span></div>${friendCards||'<div class="empty-state"><strong>Список друзей пуст</strong></div>'}
    `,
    chat: `
      <h3 class="content-title">Чат</h3><p class="content-subtitle">Общий чат и общение внутри отряда.</p>
      <div class="chat-channels"><button class="small-btn ${currentChatChannel==="general"?"channel-active":""}" data-chat-channel="general">Общий чат</button><button class="small-btn ${currentChatChannel==="party"?"channel-active":""}" data-chat-channel="party" ${party?"":"disabled"}>Чат отряда</button></div>
      ${currentChatChannel==="party"&&!party?'<div class="empty-state"><strong>Ты не состоишь в отряде</strong></div>':`
        <div class="chat-log" aria-live="polite">${chatMessages||'<div class="empty-state"><strong>Сообщений пока нет</strong><p>Начни общение первым.</p></div>'}</div>
        <form class="chat-compose" id="chatForm"><label class="field-label" for="chatInput">Сообщение</label><textarea id="chatInput" class="text-field chat-input" maxlength="500" rows="3" placeholder="Напиши сообщение..." required></textarea><div class="chat-compose-actions"><small>Максимум 500 символов</small><button class="small-btn" type="submit">Отправить</button></div></form>`}
      ${socialError?`<p class="notice">${escapeHtml(socialError)}</p>`:""}
    `,
    skills: `
      <h3 class="content-title">Навыки</h3>
      <p class="content-subtitle">Sword Skills выбранного класса оружия.</p>
      ${character.weaponClass === "Рапира" ? (window.AINCORE_WEAPON_BALANCE.rapierSkills || []).map(skill => `
        <article class="info-card rapier-skill-card">
          <div class="skill-card-heading"><strong>${escapeHtml(skill.name)}</strong><span>${skill.type === "area" ? "Массовый навык" : "Одна цель"}</span></div>
          <p>${escapeHtml(skill.description)}</p>
          <div class="skill-card-stats">
            <span>Урон: ×${skill.damageMultiplier.toFixed(2)}</span>
            <span>Целей: ${skill.targetLimit}</span>
            <span>${skill.cooldownTurns ? "Перезарядка: " + skill.cooldownTurns + " хода" : "Без перезарядки"}</span>
          </div>
          <small>${skill.cooldownTurns ? "После применения навык снова станет доступен после трёх следующих ходов персонажа." : "Можно использовать в каждый свой ход."}</small>
        </article>
      `).join("") : `
        <div class="empty-state">
          <strong>${character.weaponClass ? escapeHtml(character.weaponClass) : "Класс оружия не выбран"}</strong>
          <p>${character.weaponClass ? "Навыки этого класса будут добавлены отдельно." : "Сначала выбери специализацию оружия."}</p>
        </div>
      `}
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
document.getElementById("logoutButton").addEventListener("click", async () => { if (socialRealtime) { await supabaseClient.removeChannel(socialRealtime); socialRealtime = null; } await supabaseClient.auth.signOut(); currentUser = null; character = null; showScreen("auth"); });
document.getElementById("characterName").addEventListener("keydown", event => {
  if (event.key === "Enter") createCharacter();
});
document.querySelectorAll(".nav-btn[data-view]").forEach(button => {
  button.addEventListener("click", async () => { const view=button.dataset.view; if(["friends","party","chat"].includes(view)){try{await loadSocialData();socialError="";}catch(e){socialError=e.message||"Не удалось загрузить данные.";}} renderView(view); });
});
document.getElementById("viewContent").addEventListener("submit", event => {
  if (event.target.id === "chatForm") {
    event.preventDefault();
    sendChatMessage();
  }
});
document.getElementById("viewContent").addEventListener("click", event => {
  if (event.target.closest("[data-open-weapon]")) {
    renderView("weapon");
    return;
  }
  if (event.target.closest("[data-enter-dungeon]")) {
    document.getElementById("battleContent").appendChild(document.getElementById("viewContent"));
    showScreen("battle");
    renderView("dungeon");
    return;
  }
  if (event.target.closest("[data-exit-dungeon]")) {
    document.getElementById("gameContentPanel").appendChild(document.getElementById("viewContent"));
    showScreen("game");
    openGame("overview");
    return;
  }
  const inventoryFilter = event.target.closest("[data-inventory-filter]");
  if (inventoryFilter) { currentInventoryFilter = inventoryFilter.dataset.inventoryFilter; return renderView("inventory"); }
  const deleteItem = event.target.closest("[data-delete-item]");
  if (deleteItem) return deleteInventoryItem(deleteItem.dataset.deleteItem);
  const chatChannel = event.target.closest("[data-chat-channel]");
  if (chatChannel) {
    currentChatChannel = chatChannel.dataset.chatChannel;
    loadChatMessages().then(() => renderView("chat")).catch(e => { socialError=e.message; renderView("chat"); });
    return;
  }
  const friendSend = event.target.closest("[data-friend-send]");
  if (friendSend) return searchPlayers();
  const friendResult = event.target.closest("[data-friend-result]");
  if (friendResult) return sendFriendRequest(friendResult.dataset.friendResult);
  const friendAccept = event.target.closest("[data-friend-accept]");
  if (friendAccept) return acceptFriendRequest(friendAccept.dataset.friendAccept);
  const friendDecline = event.target.closest("[data-friend-decline]");
  if (friendDecline) return declineFriendRequest(friendDecline.dataset.friendDecline);
  const friendCancel = event.target.closest("[data-friend-cancel]");
  if (friendCancel) return cancelFriendRequest(friendCancel.dataset.friendCancel);
  const friendRemove = event.target.closest("[data-friend-remove]");
  if (friendRemove) return removeFriend(friendRemove.dataset.friendRemove);
  const friendInvite = event.target.closest("[data-friend-invite]");
  if (friendInvite) return inviteFriendToParty(friendInvite.dataset.friendInvite);
  const partyCreate = event.target.closest("[data-party-create]");
  if (partyCreate) return createParty();
  const partyInviteAccept = event.target.closest("[data-party-invite-accept]");
  if (partyInviteAccept) return answerPartyInvite(partyInviteAccept.dataset.partyInviteAccept, true);
  const partyInviteDecline = event.target.closest("[data-party-invite-decline]");
  if (partyInviteDecline) return answerPartyInvite(partyInviteDecline.dataset.partyInviteDecline, false);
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

async function getPlayerCards(ids) {
  const unique=[...new Set(ids.filter(Boolean))];
  if(!unique.length)return new Map();
  const {data,error}=await supabaseClient.rpc("get_player_cards",{p_user_ids:unique});
  if(error)throw error;
  return new Map((data||[]).map(x=>[x.user_id,x]));
}
async function loadSocialData() {
  if(!currentUser||!character)return;
  const {data:rels,error:re}=await supabaseClient.from("friend_requests").select("id,sender_id,receiver_id,status").order("created_at",{ascending:false});
  if(re)throw re;
  const {data:mem,error:me}=await supabaseClient.from("party_members").select("party_id").eq("user_id",currentUser.id).maybeSingle();
  if(me)throw me;
  let party=null, roster=[];
  if(mem){
    const {data:p,error:pe}=await supabaseClient.from("parties").select("id,leader_id").eq("id",mem.party_id).maybeSingle();
    if(pe)throw pe; party=p;
    if(p){const {data:m,error:e}=await supabaseClient.from("party_members").select("user_id").eq("party_id",p.id).order("joined_at");if(e)throw e;roster=m||[];}
  }
  const {data:inv,error:ie}=await supabaseClient.from("party_invites").select("id,party_id,sender_id,receiver_id").eq("status","pending");
  if(ie)throw ie;
  const rel=(rels||[]).filter(x=>["pending","accepted"].includes(x.status));
  const invitations=inv||[];
  const ids=[...rel.map(x=>x.sender_id===currentUser.id?x.receiver_id:x.sender_id),...roster.map(x=>x.user_id),...invitations.flatMap(x=>[x.sender_id,x.receiver_id])];
  const cards=await getPlayerCards(ids);
  character.friends=rel.filter(x=>x.status==="accepted").map(x=>{const id=x.sender_id===currentUser.id?x.receiver_id:x.sender_id;const p=cards.get(id);return p?{id,name:p.character_name,level:p.level}:null;}).filter(Boolean);
  character.friendRequests=rel.filter(x=>x.status==="pending").map(x=>{const incoming=x.receiver_id===currentUser.id,id=incoming?x.sender_id:x.receiver_id,p=cards.get(id);return p?{id:x.id,playerId:id,name:p.character_name,level:p.level,status:incoming?"incoming":"outgoing"}:null;}).filter(Boolean);
  character.party=party?{id:party.id,leaderId:party.leader_id,members:roster.map(x=>{const p=cards.get(x.user_id);return p?{id:x.user_id,name:p.character_name,level:p.level}:null;}).filter(Boolean)}:null;
  character.partyInvites=invitations.filter(x=>x.receiver_id===currentUser.id).map(x=>{const p=cards.get(x.sender_id);return p?{id:x.id,partyId:x.party_id,name:p.character_name,level:p.level}:null;}).filter(Boolean);
  character.partyOutgoingInvites=invitations.filter(x=>x.sender_id===currentUser.id).map(x=>{const p=cards.get(x.receiver_id);return p?{id:x.id,name:p.character_name,level:p.level}:null;}).filter(Boolean);
  await loadChatMessages();
}
async function loadChatMessages(){
  if(!currentUser||!character)return;
  let q=supabaseClient.from("chat_messages").select("id,channel,party_id,sender_id,body,created_at").eq("channel",currentChatChannel).order("created_at",{ascending:false}).limit(100);
  if(currentChatChannel==="party"){if(!character.party){character.chatMessages=[];return;}q=q.eq("party_id",character.party.id);}else q=q.is("party_id",null);
  const {data,error}=await q;if(error)throw error;
  const rows=(data||[]).reverse(),cards=await getPlayerCards(rows.map(x=>x.sender_id));
  character.chatMessages=rows.map(x=>({id:x.id,channel:x.channel,sender:x.sender_id===currentUser.id?character.name:(cards.get(x.sender_id)?.character_name||"Игрок"),text:x.body,createdAt:x.created_at,isOwn:x.sender_id===currentUser.id,isSystem:false}));
}
function subscribeSocialRealtime(){
  if(!currentUser)return;if(socialRealtime)supabaseClient.removeChannel(socialRealtime);
  socialRealtime=supabaseClient.channel("aincore-social-"+currentUser.id)
    .on("postgres_changes",{event:"*",schema:"public",table:"chat_messages"},async()=>{try{await loadChatMessages();if(currentView==="chat")renderView("chat");}catch(e){console.error(e);}})
    .on("postgres_changes",{event:"*",schema:"public",table:"friend_requests"},async()=>{try{await loadSocialData();if(["friends","party"].includes(currentView))renderView(currentView);}catch(e){console.error(e);}})
    .on("postgres_changes",{event:"*",schema:"public",table:"party_members"},async()=>{try{await loadSocialData();if(["friends","party","chat"].includes(currentView))renderView(currentView);}catch(e){console.error(e);}})
    .on("postgres_changes",{event:"*",schema:"public",table:"party_invites"},async()=>{try{await loadSocialData();if(["friends","party"].includes(currentView))renderView(currentView);}catch(e){console.error(e);}})
    .subscribe();
}
async function socialAction(name,args,view){
  if(socialBusy)return;socialBusy=true;socialError="";
  try{const {error}=await supabaseClient.rpc(name,args||{});if(error)throw error;await loadSocialData();}
  catch(e){socialError=e.message||"Ошибка операции.";}
  finally{socialBusy=false;renderView(view);}
}
async function searchPlayers(){
  const input=document.getElementById("friendNameInput"),name=input?input.value.trim():"";
  if(name.length<2){socialError="Введи минимум 2 символа.";return renderView("friends");}
  const {data,error}=await supabaseClient.rpc("search_players",{p_name:name});
  if(error){socialError=error.message;friendSearchResults=[];}else{friendSearchResults=data||[];socialError=friendSearchResults.length?"":"Игроки не найдены.";}
  renderView("friends");
}
async function sendFriendRequest(id){friendSearchResults=[];await socialAction("send_friend_request",{p_target:id},"friends");}
async function acceptFriendRequest(id){await socialAction("respond_friend_request",{p_request_id:id,p_accept:true},"friends");}
async function declineFriendRequest(id){await socialAction("respond_friend_request",{p_request_id:id,p_accept:false},"friends");}
async function cancelFriendRequest(id){await socialAction("cancel_friend_request",{p_request_id:id},"friends");}
async function removeFriend(id){await socialAction("remove_friend",{p_friend_id:id},"friends");}
async function inviteFriendToParty(id){if(character.party&&character.party.leaderId===currentUser.id)await socialAction("invite_to_party",{p_party_id:character.party.id,p_target:id},"friends");}
async function answerPartyInvite(id,accept){await socialAction("respond_party_invite",{p_invite_id:id,p_accept:accept},"party");}
async function createParty(){await socialAction("create_party",{},"party");}
async function removePartyMember(id){await socialAction("remove_party_member",{p_member_id:id},"party");}
async function transferPartyLeadership(id){await socialAction("transfer_party_leadership",{p_member_id:id},"party");}
async function leaveParty(){await socialAction("leave_party",{},"party");}
async function disbandParty(){await socialAction("disband_party",{},"party");}
async function sendChatMessage(){
  const input=document.getElementById("chatInput"),body=input?input.value.trim():"";
  if(!body||body.length>500||(currentChatChannel==="party"&&!character.party))return;
  const {error}=await supabaseClient.from("chat_messages").insert({channel:currentChatChannel,party_id:currentChatChannel==="party"?character.party.id:null,sender_id:currentUser.id,body});
  if(error){socialError=error.message;renderView("chat");return;}
  socialError="";await loadChatMessages();renderView("chat");
}
async function loadCloudCharacter() {
  const { data, error } = await supabaseClient.from("characters").select("character_name, character_data").eq("user_id", currentUser.id).maybeSingle();
  if (error) { document.getElementById("authError").textContent = "Не удалось загрузить персонажа. Обнови страницу."; console.error(error); return; }
  if (data && data.character_data) {
    character = normalizeCharacter(data.character_data);
    if (character) { character.friends=[]; character.friendRequests=[]; character.chatMessages=[]; character.party=null; try { await loadSocialData(); subscribeSocialRealtime(); } catch(e) { socialError=e.message||"Не удалось загрузить социальные данные."; console.error(e); } saveCharacter(); openGame("overview"); return; }
  }
  character = null;
  startCreation();
}
async function authenticateWithTelegram() {
  const message = document.getElementById(currentUser ? "telegramLinkStatus" : "authError");
  if (message) message.textContent = "";
  if (!supabaseClient) {
    if (message) message.textContent = "Не удалось подключить авторизацию. Обнови страницу.";
    return;
  }
  const telegram = window.Telegram && window.Telegram.WebApp;
  const initData = telegram && telegram.initData;
  if (!initData) {
    if (message) message.textContent = "Открой Aincore через Telegram, чтобы использовать этот способ входа.";
    return;
  }
  if (telegram.ready) telegram.ready();
  if (telegram.expand) telegram.expand();

  const button = document.getElementById(currentUser ? "linkTelegramButton" : "telegramLoginButton");
  if (button) button.disabled = true;
  try {
    const { data, error } = await supabaseClient.functions.invoke("telegram-auth", {
      body: { initData }
    });
    if (error) {
      let detail = error.message || "Не удалось выполнить вход через Telegram.";
      try {
        const context = error.context;
        if (context && typeof context.json === "function") {
          const body = await context.json();
          if (body && body.error) detail = body.error;
        }
      } catch (_) {}
      throw new Error(detail);
    }
    if (data && data.linked) {
      if (message) message.textContent = "Telegram успешно привязан к этому аккаунту.";
      return;
    }
    if (!data || !data.token_hash) throw new Error("Сервер не вернул данные для входа.");
    const { data: authData, error: authError } = await supabaseClient.auth.verifyOtp({
      token_hash: data.token_hash,
      type: data.type || "magiclink"
    });
    if (authError) throw authError;
    currentUser = authData.user;
    if (!currentUser) throw new Error("Supabase не вернул аккаунт пользователя.");
    await loadCloudCharacter();
  } catch (error) {
    if (message) message.textContent = error.message || "Ошибка входа через Telegram.";
  } finally {
    if (button) button.disabled = false;
  }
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
document.getElementById("telegramLoginButton").addEventListener("click", authenticateWithTelegram);
document.getElementById("linkTelegramButton").addEventListener("click", authenticateWithTelegram);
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
syncBattleViewport();
window.__aincoreAppReady = true;
if (typeof window.__aincoreSetDiagnostic === "function") {
  window.__aincoreSetDiagnostic("Игровой скрипт запущен. Можно проверять регистрацию и вход.");
}
initializeAuth();
