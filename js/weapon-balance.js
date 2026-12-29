(() => {
  "use strict";

  const MAX_LEVEL = 50;
  const RAPier_CLASS = "Рапира";

  const RAPIER_CLASS_BONUSES = Object.freeze({
    health: 0,
    strength: 0,
    agility: 2,
    accuracy: 2,
    defense: 0,
    critical: 1,
    piercing: 0
  });

  const RAPIER_BY_RARITY = Object.freeze({
    E:   { damage: 12, accuracy: 2, critical: 1, piercing: 0, requiredStat: 1 },
    D:   { damage: 16, accuracy: 3, critical: 1, piercing: 1, requiredStat: 5 },
    C:   { damage: 21, accuracy: 4, critical: 2, piercing: 1, requiredStat: 10 },
    B:   { damage: 27, accuracy: 5, critical: 3, piercing: 2, requiredStat: 20 },
    A:   { damage: 34, accuracy: 7, critical: 4, piercing: 3, requiredStat: 30 },
    S:   { damage: 42, accuracy: 9, critical: 5, piercing: 4, requiredStat: 40 },
    SSS: { damage: 52, accuracy: 12, critical: 7, piercing: 6, requiredStat: 50 }
  });

  const RAPIER_SKILLS = Object.freeze([
    Object.freeze({ id: "rapier_thrust", name: "Укол", type: "single", damageMultiplier: 1.8, cooldownTurns: 0, description: "Точный усиленный выпад по одной выбранной цели.", targetLimit: 1 }),
    Object.freeze({ id: "rapier_flurry", name: "Шквал рапиры", type: "area", damageMultiplier: 0.65, cooldownTurns: 3, description: "Серия быстрых выпадов по всем живым противникам.", targetLimit: 5 })
  ]);

  // Базовый урон обычной атаки: эффективный урон оружия + Сила × 2.
  // Проверка попадания, защита цели и критический удар применяются отдельно.
  function calculateBaseAttackDamage(character, weapon) {
    const weaponStats = getRapierStats(character, weapon);
    if (!weaponStats) return null;

    const rawStrength = Number(character.stats && character.stats.strength) || 1;
    const effectiveStrength = Math.max(1, rawStrength + RAPIER_CLASS_BONUSES.strength);
    const strengthBonus = effectiveStrength * 2;
    const weaponDamage = weaponStats.effective.damage;

    return {
      weaponClass: RAPier_CLASS,
      weaponDamage,
      effectiveStrength,
      strengthBonus,
      damage: Math.max(1, Math.floor(weaponDamage + strengthBonus))
    };
  }

  // Шанс попадания: базовые 85% + точность атакующего × 0,25%
  // + точность оружия × 0,25% - ловкость цели × 0,2%.
  // Итог ограничен диапазоном 5–99%, чтобы попадание и промах
  // оставались возможны при любых характеристиках.
  function calculateRapierHitChance(attacker, weapon, defender) {
    if (!attacker || !defender || !weapon || weapon.weaponClass !== RAPier_CLASS) return null;

    const attackerStats = attacker.stats || {};
    const defenderStats = defender.stats || {};
    const weaponStats = getRapierStats(attacker, weapon);
    if (!weaponStats) return null;

    const attackerClassAgility = attacker.weaponClass === RAPier_CLASS ? RAPIER_CLASS_BONUSES.agility : 0;
    const attackerClassAccuracy = attacker.weaponClass === RAPier_CLASS ? RAPIER_CLASS_BONUSES.accuracy : 0;
    const defenderClassAgility = defender.weaponClass === RAPier_CLASS ? RAPIER_CLASS_BONUSES.agility : 0;

    const accuracy = Math.max(1, Number(attackerStats.accuracy) || 1) + attackerClassAccuracy;
    const weaponAccuracy = weaponStats.effective.accuracy;
    const agility = Math.max(1, Number(defenderStats.agility) || 1) + defenderClassAgility;

    const baseChance = 85;
    const accuracyContribution = (accuracy + weaponAccuracy) * 0.25;
    const evasionContribution = agility * 0.2;
    const chance = clamp(baseChance + accuracyContribution - evasionContribution, 5, 99);

    return {
      hitChance: Number(chance.toFixed(2)),
      baseChance,
      accuracy,
      weaponAccuracy,
      agility,
      accuracyContribution: Number(accuracyContribution.toFixed(2)),
      evasionContribution: Number(evasionContribution.toFixed(2))
    };
  }

  // randomValue нужен для воспроизводимых проверок; в игре можно не передавать.
  function resolveRapierHit(attacker, weapon, defender, randomValue = Math.random()) {
    const calculation = calculateRapierHitChance(attacker, weapon, defender);
    if (!calculation) return null;
    const roll = clamp(Number(randomValue) || 0, 0, 0.999999);
    const rollPercent = roll * 100;
    return {
      ...calculation,
      roll: Number(rollPercent.toFixed(2)),
      hit: rollPercent < calculation.hitChance
    };
  }

  // Шанс критического удара: 5% + характеристика Критический × 0,3%
  // + критический бонус оружия × 0,5%. Ограничение — 50%.
  function calculateRapierCriticalChance(character, weapon) {
    if (!character || !weapon || weapon.weaponClass !== RAPier_CLASS) return null;

    const stats = character.stats || {};
    const weaponStats = getRapierStats(character, weapon);
    if (!weaponStats) return null;

    const classCritical = character.weaponClass === RAPier_CLASS ? RAPIER_CLASS_BONUSES.critical : 0;
    const critical = Math.max(1, Number(stats.critical) || 1) + classCritical;
    const weaponCritical = weaponStats.effective.critical;
    const characterContribution = critical * 0.3;
    const weaponContribution = weaponCritical * 0.5;
    const chance = clamp(5 + characterContribution + weaponContribution, 0, 50);

    return {
      criticalChance: Number(chance.toFixed(2)),
      baseChance: 5,
      critical,
      weaponCritical,
      characterContribution: Number(characterContribution.toFixed(2)),
      weaponContribution: Number(weaponContribution.toFixed(2)),
      criticalMultiplier: 1.5
    };
  }

  // randomValue можно передать для тестирования; без него используется случайный бросок.
  function resolveRapierCritical(character, weapon, baseDamage, randomValue = Math.random()) {
    const calculation = calculateRapierCriticalChance(character, weapon);
    if (!calculation) return null;
    const roll = clamp(Number(randomValue) || 0, 0, 0.999999) * 100;
    const criticalHit = roll < calculation.criticalChance;
    return {
      ...calculation,
      roll: Number(roll.toFixed(2)),
      criticalHit,
      baseDamage: Math.max(1, Math.floor(Number(baseDamage) || 1)),
      finalDamage: Math.max(1, Math.floor((Number(baseDamage) || 1) * (criticalHit ? calculation.criticalMultiplier : 1)))
    };
  }

  // Защита снижает урон на 0,35% за единицу Защиты (максимум 60%).
  // Пробивание игнорирует до 50% этого снижения: 0,5% за единицу характеристики.
  function calculateRapierDefense(attacker, weapon, defender, incomingDamage) {
    if (!attacker || !defender || !weapon || weapon.weaponClass !== RAPier_CLASS) return null;

    const weaponStats = getRapierStats(attacker, weapon);
    if (!weaponStats) return null;

    const attackerStats = attacker.stats || {};
    const defenderStats = defender.stats || {};
    const attackerClassPiercing = attacker.weaponClass === RAPier_CLASS ? RAPIER_CLASS_BONUSES.piercing : 0;
    const defense = Math.max(0, Number(defenderStats.defense) || 0);
    const piercing = Math.max(0, Number(attackerStats.piercing) || 0) + attackerClassPiercing + weaponStats.effective.piercing;
    const defenseReduction = clamp(defense * 0.35, 0, 60);
    const armorIgnored = clamp(piercing * 0.5, 0, 50);
    const effectiveReduction = defenseReduction * (1 - armorIgnored / 100);
    const damage = Math.max(1, Number(incomingDamage) || 1);
    const finalDamage = Math.max(1, Math.floor(damage * (1 - effectiveReduction / 100)));

    return {
      incomingDamage: Math.floor(damage),
      defenderDefense: defense,
      attackerPiercing: Number(piercing.toFixed(2)),
      defenseReduction: Number(defenseReduction.toFixed(2)),
      armorIgnored: Number(armorIgnored.toFixed(2)),
      effectiveReduction: Number(effectiveReduction.toFixed(2)),
      finalDamage
    };
  }

  // Урон навыка считается от той же базы, что и обычная атака.
  function calculateRapierSkillDamage(character, weapon, skillId) {
    const skill = RAPIER_SKILLS.find(entry => entry.id === skillId);
    if (!skill) return null;
    const baseAttack = calculateBaseAttackDamage(character, weapon);
    if (!baseAttack) return null;

    return {
      skillId: skill.id,
      multiplier: skill.damageMultiplier,
      damagePerTarget: Math.max(1, Math.floor(baseAttack.damage * skill.damageMultiplier)),
      targetLimit: skill.targetLimit,
      cooldownTurns: skill.cooldownTurns
    };
  }

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  // Уровень 1: 40%; уровень 50: 100%. Между ними — линейный рост.
  function getLevelEfficiency(level) {
    const safeLevel = clamp(Number(level) || 1, 1, MAX_LEVEL);
    return 0.4 + 0.6 * ((safeLevel - 1) / (MAX_LEVEL - 1));
  }

  // Проверяем обе профильные характеристики. Недостаток каждой единицы
  // ниже требования уменьшает эффективность на 2%, но не ниже 50%.
  function getAttributeEfficiency(character, requiredStat) {
    const stats = character && character.stats ? character.stats : {};
    const agility = (Number(stats.agility) || 1) + RAPIER_CLASS_BONUSES.agility;
    const accuracy = (Number(stats.accuracy) || 1) + RAPIER_CLASS_BONUSES.accuracy;
    const weakestStat = Math.min(agility, accuracy);
    const deficit = Math.max(0, requiredStat - weakestStat);
    return clamp(1 - deficit * 0.02, 0.5, 1);
  }

  function getRapierStats(character, weapon) {
    if (!character || !weapon || weapon.weaponClass !== RAPier_CLASS) return null;

    const base = RAPIER_BY_RARITY[weapon.rarity] || RAPIER_BY_RARITY.E;
    const levelEfficiency = getLevelEfficiency(character.level);
    const attributeEfficiency = getAttributeEfficiency(character, base.requiredStat);
    const totalEfficiency = levelEfficiency * attributeEfficiency;

    return {
      rarity: RAPIER_BY_RARITY[weapon.rarity] ? weapon.rarity : "E",
      base: {
        damage: base.damage,
        accuracy: base.accuracy,
        critical: base.critical,
        piercing: base.piercing
      },
      levelEfficiency,
      attributeEfficiency,
      totalEfficiency,
      effective: {
        damage: Math.max(1, Math.floor(base.damage * totalEfficiency)),
        accuracy: Number((base.accuracy * totalEfficiency).toFixed(2)),
        critical: Number((base.critical * totalEfficiency).toFixed(2)),
        piercing: Number((base.piercing * totalEfficiency).toFixed(2))
      }
    };
  }

  window.AINCORE_WEAPON_BALANCE = Object.freeze({
    maxLevel: MAX_LEVEL,
    rapierClassBonuses: RAPIER_CLASS_BONUSES,
    rapierByRarity: RAPIER_BY_RARITY,
    getLevelEfficiency,
    getAttributeEfficiency,
    getRapierStats,
    calculateBaseAttackDamage,
    calculateRapierHitChance,
    resolveRapierHit,
    calculateRapierCriticalChance,
    resolveRapierCritical,
    calculateRapierDefense,
    rapierSkills: RAPIER_SKILLS,
    calculateRapierSkillDamage
  });
})();
