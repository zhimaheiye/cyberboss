export const MAX_OPTIONS = 12;
export const MAX_CRITERIA = 20;
export const newOption = () => ({ id: crypto.randomUUID(), label: '' });
export const newCriterion = () => ({ id: crypto.randomUUID(), label: '', weight: 1 });
export const optionLabel = (option, index) => option.label.trim() || '选项 ' + String.fromCharCode(65 + index);
export const criterionLabel = (criterion, index) => criterion.label.trim() || '角度 ' + String.fromCharCode(65 + index);

export function newMatrix() {
  return {
    id: crypto.randomUUID(), revision: 0, title: '',
    options: [newOption(), newOption()],
    criteria: [newCriterion(), newCriterion()],
    scores: {},
  };
}

function inRange(value, min, max) {
  return Number.isInteger(value) && value >= min && value <= max;
}
export const validWeight = value => inRange(value, 1, 100);

export function evaluateMatrix(matrix) {
  const { criteria, scores } = matrix;
  const missingWeights = criteria.filter(item => !validWeight(item.weight)).length;
  const totalWeight = missingWeights ? null : criteria.reduce((sum, item) => sum + item.weight, 0);
  const options = matrix.options.map((option, index) => {
    let sum = 0, missingScores = 0;
    for (const item of criteria) {
      const score = scores[item.id]?.[option.id];
      if (inRange(score, 0, 10)) sum += score * item.weight;
      else missingScores++;
    }
    return {
      id: option.id, label: optionLabel(option, index), missingScores,
      total: totalWeight && !missingScores ? sum / totalWeight : null,
      rank: null, tied: false,
    };
  });
  const missingScores = options.reduce((sum, option) => sum + option.missingScores, 0);
  const complete = missingWeights === 0 && missingScores === 0;
  if (complete) {
    for (const option of options) {
      option.rank = 1 + options.filter(other => other.total > option.total).length;
      option.tied = options.some(other => other.id !== option.id && other.total === option.total);
    }
  }
  return { complete, missingWeights, missingScores, totalWeight, options };
}
