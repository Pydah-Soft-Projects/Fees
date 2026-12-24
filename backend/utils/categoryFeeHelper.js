/**
 * Resolve the base fee amount for a FeeStructure, accounting for category-wise (caste) pricing.
 * Handles both Mongoose Map instances and plain JS objects (from .lean()).
 */
const resolveStructureBaseAmount = (structure, studentCaste) => {
  if (!structure) return 0;
  if (!structure.isCategoryWise) {
    return Number(structure.amount) || 0;
  }

  const rawMap = structure.categoryAmounts;
  if (!rawMap) return 0;

  const targetCaste = String(studentCaste || '').trim();
  if (!targetCaste) return 0;

  if (typeof rawMap.get === 'function') {
    if (rawMap.has(targetCaste)) return Number(rawMap.get(targetCaste)) || 0;
    const lowerTarget = targetCaste.toLowerCase();
    for (const [k, v] of rawMap.entries()) {
      if (String(k || '').trim().toLowerCase() === lowerTarget) {
        return Number(v) || 0;
      }
    }
  } else if (typeof rawMap === 'object') {
    if (Object.prototype.hasOwnProperty.call(rawMap, targetCaste)) {
      return Number(rawMap[targetCaste]) || 0;
    }
    const lowerTarget = targetCaste.toLowerCase();
    for (const [k, v] of Object.entries(rawMap)) {
      if (String(k || '').trim().toLowerCase() === lowerTarget) {
        return Number(v) || 0;
      }
    }
  }

  return 0;
};

/**
 * Normalize an incoming categoryAmounts object into a clean { [caste]: Number } map.
 */
const normalizeCategoryAmounts = (raw) => {
  if (!raw || typeof raw !== 'object') return {};
  const result = {};
  for (const [k, v] of Object.entries(raw)) {
    const key = String(k || '').trim();
    if (!key) continue;
    const num = Number(v);
    if (!isNaN(num) && num >= 0) {
      result[key] = num;
    }
  }
  return result;
};

module.exports = {
  resolveStructureBaseAmount,
  normalizeCategoryAmounts
};
