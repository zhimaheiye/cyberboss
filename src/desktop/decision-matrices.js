const fs = require('fs');
const path = require('path');
const { isDeepStrictEqual } = require('util');
const { writeJson } = require('./store');

class DecisionMatrixConflict extends Error {}

function id(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(value)) throw new Error('评分表或行列标识无效');
  return value;
}

function label(value) {
  if (typeof value !== 'string' || value.length > 120) throw new Error('评分表标题和名称最多 120 字');
  return value;
}

function integer(value, min, max, name) {
  if (!Number.isInteger(value) || value < min || value > max) throw new Error(`${name}请输入 ${min}～${max} 的整数`);
  return value;
}

function dimensions(items, criteria) {
  const [min, max, name] = criteria ? [1, 20, '角度'] : [2, 12, '选项'];
  if (!Array.isArray(items) || items.length < min || items.length > max) throw new Error(`请保留 ${min}～${max} 个${name}`);
  const seen = new Set();
  return items.map(item => {
    const entry = { id: id(item?.id), label: label(item.label) };
    if (seen.has(entry.id)) throw new Error(name + '标识重复');
    seen.add(entry.id);
    if (criteria) entry.weight = item.weight == null ? null : integer(item.weight, 1, 100, '权重');
    return entry;
  });
}

function entries(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('评分格式无效');
  return Object.entries(value);
}

function normalize(matrix) {
  const matrixId = id(matrix?.id);
  const options = dimensions(matrix.options, false);
  const criteria = dimensions(matrix.criteria, true);
  const optionIds = new Set(options.map(item => item.id));
  const criterionIds = new Set(criteria.map(item => item.id));
  const rows = [];
  for (const [criterion, row] of entries(matrix.scores)) {
    if (!criterionIds.has(criterion)) throw new Error('评分包含已移除的角度');
    const cells = entries(row).map(([option, score]) => {
      if (!optionIds.has(option)) throw new Error('评分包含已移除的选项');
      return [option, integer(score, 0, 10, '评分')];
    });
    if (cells.length) rows.push([criterion, Object.fromEntries(cells)]);
  }
  return { id: matrixId, title: label(matrix.title), options, criteria, scores: Object.fromEntries(rows) };
}

class DecisionMatrices {
  constructor(dir) {
    this.file = path.join(dir, 'decision-guide', 'matrices.json');
  }

  view() {
    if (!fs.existsSync(this.file)) return { items: [] };
    const saved = JSON.parse(fs.readFileSync(this.file, 'utf8'));
    if (saved.version !== 1 || !Array.isArray(saved.items)) throw new Error('决策评分表文件格式无效');
    return { items: saved.items };
  }

  save({ matrix, revision }) {
    const next = normalize(matrix);
    if (!Number.isSafeInteger(revision) || revision < 0) throw new Error('评分表版本无效');
    const { items } = this.view();
    const previous = items.find(item => item.id === next.id);
    const currentRevision = previous?.revision ?? 0;
    if (previous && (revision === currentRevision || revision + 1 === currentRevision)) {
      const { revision: savedRevision, updatedAt, ...saved } = previous;
      if (isDeepStrictEqual(saved, next)) return previous;
    }
    if (currentRevision !== revision) throw new DecisionMatrixConflict('这张评分表已在另一个页面修改，请重新读取后再保存');
    const saved = { ...next, revision: currentRevision + 1, updatedAt: new Date().toISOString() };
    writeJson(this.file, { version: 1, items: [saved, ...items.filter(item => item.id !== next.id)] });
    return saved;
  }
}

module.exports = { DecisionMatrices, DecisionMatrixConflict };
