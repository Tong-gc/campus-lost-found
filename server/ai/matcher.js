'use strict';

const { db } = require('../db');
const local = require('./local');
const provider = require('./provider');
const { shapeItem, ITEM_SELECT } = require('../serialize');

const CACHE_TTL = 3 * 60 * 1000;
const cache = new Map();

function invalidate(itemId) {
  cache.delete(Number(itemId));
}

/**
 * 为一个帖子找出可能匹配的「反向类型」帖子
 * 寻物启事(lost) ⇄ 失物招领(found)
 */
async function findMatches(itemId, { limit = 6, force = false } = {}) {
  const row = db.prepare(`${ITEM_SELECT} WHERE i.id = ?`).get(itemId);
  if (!row) return { provider: 'local', matches: [] };

  const key = Number(itemId);
  const cached = cache.get(key);
  if (!force && cached && Date.now() - cached.at < CACHE_TTL) return cached.data;

  const candidates = db
    .prepare(
      `${ITEM_SELECT} WHERE i.type != ? AND i.status IN ('approved','resolved') AND i.id != ? ORDER BY i.created_at DESC LIMIT 300`
    )
    .all(row.type, key);

  const source = {
    title: row.title,
    description: row.description || '',
    categoryName: row.category_name || '',
    location: row.location || '',
    eventTime: row.event_time || row.created_at,
  };

  const srcTokens = local.tokens(`${source.title} ${source.description}`);
  const candTokens = candidates.map((c) => local.tokens(`${c.title} ${c.description}`));
  const idf = local.buildIdf([srcTokens, ...candTokens]);
  const srcVec = local.toVector(srcTokens, idf);

  const scored = candidates
    .map((c, i) => {
      const textSim = local.cosine(srcVec, local.toVector(candTokens[i], idf));
      const { score, reasons } = local.scorePair(
        source,
        {
          title: c.title,
          description: c.description || '',
          categoryName: c.category_name || '',
          location: c.location || '',
          eventTime: c.event_time || c.created_at,
        },
        textSim
      );
      return { row: c, score, reasons, finalScore: score };
    })
    .filter((x) => x.score >= 0.12)
    .sort((a, b) => b.score - a.score)
    .slice(0, 10);

  let usedProvider = 'local';
  if (scored.length && provider.enabled()) {
    try {
      const reranked = await provider.rerankMatch(
        source,
        scored.map((x) => ({
          title: x.row.title,
          description: x.row.description || '',
          categoryName: x.row.category_name || '',
          location: x.row.location || '',
          eventTime: x.row.event_time || '',
        }))
      );
      if (reranked) {
        scored.forEach((x, i) => {
          const r = reranked[i + 1];
          if (r && Number.isFinite(r.score)) {
            x.finalScore = 0.6 * (r.score / 100) + 0.4 * x.score;
            if (r.reason) x.reasons = [r.reason, ...x.reasons].slice(0, 4);
          }
        });
        usedProvider = 'ai';
      }
    } catch (err) {
      usedProvider = 'local';
    }
  }

  scored.sort((a, b) => b.finalScore - a.finalScore);

  const data = {
    provider: usedProvider,
    matches: scored.slice(0, limit).map((x) => ({
      item: shapeItem(x.row, null),
      score: Math.round(Math.min(1, x.finalScore) * 100),
      reasons: x.reasons.slice(0, 4),
    })),
  };

  cache.set(key, { at: Date.now(), data });
  return data;
}

module.exports = { findMatches, invalidate };
