'use strict';

/**
 * 本地降级算法：不依赖任何外部服务
 * 1) 文本：中文 bigram + 英文/数字 token → TF-IDF 余弦相似度
 * 2) 分类：领域关键词词典打分
 * 3) 标签：类别关键词 + 颜色/规格等属性词
 * 4) 综合打分：文本 + 类别 + 地点 + 时间 + 共同特征
 */

const { CATEGORIES } = require('../db');

const COLOR_WORDS = ['黑色', '白色', '红色', '蓝色', '绿色', '黄色', '灰色', '粉色', '紫色', '银色', '金色', '透明', '迷彩', '深色', '浅色', '橙色', '棕色'];
const ATTR_WORDS = ['大号', '小号', '加厚', '新款', '旧', '破损', '有挂件', '有贴纸', '带挂绳', '带锁'];

function tokens(text) {
  const s = String(text || '').toLowerCase();
  const out = new Set();
  const latin = s.match(/[a-z0-9]+/g) || [];
  for (const w of latin) if (w.length > 1) out.add(w);
  const cn = (s.match(/[\u4e00-\u9fa5]+/g) || []).join('');
  for (let i = 0; i < cn.length - 1; i++) out.add(cn.slice(i, i + 2));
  if (cn.length === 1) out.add(cn);
  return out;
}

function buildIdf(docs) {
  const df = new Map();
  for (const set of docs) for (const t of set) df.set(t, (df.get(t) || 0) + 1);
  const N = Math.max(1, docs.length);
  const idf = new Map();
  for (const [term, count] of df) idf.set(term, Math.log((N + 1) / (count + 0.5)) + 1);
  return idf;
}

function toVector(set, idf) {
  const vec = new Map();
  for (const term of set) vec.set(term, idf.get(term) || 1.2);
  return vec;
}

function cosine(a, b) {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (const v of a.values()) na += v * v;
  for (const v of b.values()) nb += v * v;
  if (!na || !nb) return 0;
  const [small, big] = a.size < b.size ? [a, b] : [b, a];
  for (const [k, v] of small) {
    const w = big.get(k);
    if (w) dot += v * w;
  }
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

/** 关键词词典分类 */
function classify(text) {
  const s = String(text || '').toLowerCase();
  let best = { name: '其他', score: 0 };
  for (const cat of CATEGORIES) {
    if (cat.name === '其他') continue;
    let score = 0;
    for (const kw of String(cat.keywords || '').split(',')) {
      const word = kw.trim().toLowerCase();
      if (!word) continue;
      if (s.includes(word)) score += word.length >= 2 ? word.length : 1;
    }
    if (score > best.score) best = { name: cat.name, score };
  }
  return best;
}

/** 从文本中抽取标签 */
function extractTags(text, limit = 8) {
  const s = String(text || '');
  const lower = s.toLowerCase();
  const tags = [];
  const push = (t) => {
    if (t && !tags.includes(t) && tags.length < limit) tags.push(t);
  };
  for (const cat of CATEGORIES) {
    for (const kw of String(cat.keywords || '').split(',')) {
      const word = kw.trim();
      if (word && word !== '其他' && lower.includes(word.toLowerCase())) push(word);
    }
  }
  for (const c of COLOR_WORDS) if (s.includes(c)) push(c);
  for (const a of ATTR_WORDS) if (s.includes(a)) push(a);
  if (!tags.length) {
    const cn = (s.match(/[\u4e00-\u9fa5]{2,4}/g) || []).slice(0, 3);
    cn.forEach(push);
  }
  return tags;
}

function sharedValues(a, b, dict) {
  const sa = String(a || '');
  const sb = String(b || '');
  return dict.filter((w) => sa.includes(w) && sb.includes(w));
}

function locationSim(a, b) {
  const x = String(a || '').replace(/\s/g, '');
  const y = String(b || '').replace(/\s/g, '');
  if (!x || !y) return 0.2;
  if (x === y) return 1;
  if (x.includes(y) || y.includes(x)) return 0.7;
  if (x.slice(0, 2) === y.slice(0, 2)) return 0.4;
  if (x.includes('图书馆') && y.includes('图书馆')) return 0.6;
  return 0;
}

function parseDate(value) {
  if (!value) return null;
  const t = Date.parse(String(value).replace(' ', 'T'));
  return Number.isNaN(t) ? null : t;
}

function daysBetween(a, b) {
  const ta = parseDate(a);
  const tb = parseDate(b);
  if (ta === null || tb === null) return null;
  return Math.abs(ta - tb) / 86400000;
}

function timeScore(days) {
  if (days === null) return 0.3;
  if (days <= 1) return 1;
  if (days <= 3) return 0.8;
  if (days <= 7) return 0.55;
  if (days <= 15) return 0.3;
  if (days <= 30) return 0.15;
  return 0;
}

/** 综合打分，textSim 由 matcher 基于 TF-IDF 计算好后传入 */
function scorePair(a, b, textSim) {
  const reasons = [];
  let score = 0.45 * textSim;
  if (textSim >= 0.35) reasons.push('描述文本高度相似');
  else if (textSim >= 0.18) reasons.push('描述文本部分相似');

  let categoryScore = 0;
  if (a.categoryName && b.categoryName && a.categoryName === b.categoryName) {
    categoryScore = 1;
    reasons.push(`同属「${a.categoryName}」类别`);
  } else if (a.categoryName && b.categoryName) {
    categoryScore = 0.15;
  }
  score += 0.2 * categoryScore;

  const loc = locationSim(a.location, b.location);
  if (loc >= 0.99) reasons.push(`地点一致：${a.location}`);
  else if (loc >= 0.6) reasons.push(`地点相近：${a.location} / ${b.location}`);
  else if (loc >= 0.4) reasons.push(`同一区域：${a.location} / ${b.location}`);
  score += 0.17 * loc;

  const days = daysBetween(a.eventTime || a.createdAt, b.eventTime || b.createdAt);
  if (days !== null && days <= 3) {
    reasons.push(days <= 1 ? '时间相差不到 1 天' : `时间相差约 ${Math.round(days)} 天`);
  }
  score += 0.13 * timeScore(days);

  const colors = sharedValues(
    `${a.title} ${a.description}`,
    `${b.title} ${b.description}`,
    COLOR_WORDS
  );
  if (colors.length) {
    score += Math.min(0.06, 0.03 * colors.length);
    reasons.push(`共同特征：${colors.join('、')}`);
  }

  return { score: Math.max(0, Math.min(1, score)), reasons };
}

module.exports = {
  tokens,
  buildIdf,
  toVector,
  cosine,
  classify,
  extractTags,
  scorePair,
  locationSim,
  COLOR_WORDS,
};
