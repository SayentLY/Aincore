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
    getRapierStats
  });
})();
