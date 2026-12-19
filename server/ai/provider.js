'use strict';

/**
 * AI 能力封装（OpenAI 兼容协议，可对接通义千问 / 豆包 / DeepSeek / OpenAI 等）
 * 未配置 AI_API_KEY 时全部自动降级为本地算法，保证功能始终可用。
 */

const config = require('../env');
const { getCategoryMap } = require('../db');
const local = require('./local');

function enabled() {
  return config.ai.enabled;
}

async function chat(messages, options = {}) {
  const { model, temperature = 0.2 } = options;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.ai.timeout);
  try {
    const res = await fetch(`${config.ai.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.ai.apiKey}`,
      },
      body: JSON.stringify({
        model: model || config.ai.textModel,
        messages,
        temperature,
      }),
      signal: controller.signal,
    });
    const raw = await res.text();
    if (!res.ok) throw new Error(`AI 接口返回 ${res.status}：${raw.slice(0, 160)}`);
    const data = JSON.parse(raw);
    return data?.choices?.[0]?.message?.content || '';
  } finally {
    clearTimeout(timer);
  }
}

function parseJSONLoose(text) {
  let s = String(text || '').trim();
  s = s.replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  const start = s.search(/[{[]/);
  if (start === -1) throw new Error('AI 未返回可解析的 JSON');
  const openChar = s[start];
  const end = s.lastIndexOf(openChar === '{' ? '}' : ']');
  if (end <= start) throw new Error('AI 返回的 JSON 不完整');
  return JSON.parse(s.slice(start, end + 1));
}

async function resolveCategory(name, text) {
  const map = await getCategoryMap();
  const clean = String(name || '').trim();
  if (clean && map.byName.has(clean)) return map.byName.get(clean);
  if (clean) {
    for (const row of map.rows) {
      if (clean.includes(row.name) || row.name.includes(clean)) return row;
    }
  }
  const guess = local.classify(text);
  return map.byName.get(guess.name) || map.rows[map.rows.length - 1];
}

async function localResult(title, description) {
  const text = `${title} ${description}`.trim();
  const guess = local.classify(text);
  const cat = await resolveCategory(guess.name, text);
  return {
    provider: 'local',
    categoryId: cat.id,
    categoryName: cat.name,
    categoryIcon: cat.icon,
    tags: local.extractTags(text),
    summary: text.slice(0, 40),
    confidence: guess.score > 0 ? Math.min(0.75, 0.4 + guess.score * 0.05) : 0.25,
    note: '未配置大模型密钥，当前使用本地关键词算法',
  };
}

async function categoryPrompt() {
  const map = await getCategoryMap();
  return map.rows.map((r) => r.name).join('、');
}

/** 图片识别 + 文本分析统一入口 */
async function analyzeContent({ title = '', description = '', image = '' } = {}) {
  if (!enabled()) return localResult(title, description);

  const categories = await categoryPrompt();
  const instruction = `你是校园失物招领平台的智能识别助手。请结合物品图片和文字描述，输出严格的 JSON（不要输出任何多余文字）：
{"category":"类别","name":"物品规范名称","tags":["标签"],"summary":"一句话描述，30字以内","confidence":0.85}
要求：
1. category 必须严格取自以下列表之一：${categories}；
2. tags 输出 3-6 个，优先包含颜色、品牌、材质、显著特征等可用于比对的词；
3. confidence 为 0-1 之间的小数，表示识别把握程度。`;

  const userText = `物品类型：${title ? '未知（见描述）' : '未知'}\n标题：${title || '（无）'}\n描述：${description || '（无）'}${image ? '\n（请以图片内容为主进行识别）' : ''}`;

  const messages = [{ role: 'system', content: '你是严谨的视觉与文本分析助手，只输出 JSON。' }];
  if (image) {
    messages.push({
      role: 'user',
      content: [
        { type: 'text', text: `${instruction}\n\n${userText}` },
        { type: 'image_url', image_url: { url: image } },
      ],
    });
  } else {
    messages.push({ role: 'user', content: `${instruction}\n\n${userText}` });
  }

  try {
    const raw = await chat(messages, {
      model: image ? config.ai.visionModel : config.ai.textModel,
    });
    const data = parseJSONLoose(raw);
    const cat = await resolveCategory(data.category, `${data.name || ''} ${title} ${description}`);
    const tags = Array.isArray(data.tags) ? data.tags.map((t) => String(t).trim()).filter(Boolean).slice(0, 6) : [];
    return {
      provider: 'ai',
      categoryId: cat.id,
      categoryName: cat.name,
      categoryIcon: cat.icon,
      tags: tags.length ? tags : local.extractTags(`${data.name || ''} ${title} ${description}`),
      summary: String(data.summary || data.name || '').slice(0, 60),
      name: String(data.name || '').slice(0, 40),
      confidence: Number(data.confidence) > 0 ? Math.min(1, Number(data.confidence)) : 0.7,
      note: `由 ${image ? config.ai.visionModel : config.ai.textModel} 识别`,
    };
  } catch (err) {
    const fallback = await localResult(title, description);
    return {
      ...fallback,
      note: `AI 调用失败，已切换本地算法（${err.message}）`,
    };
  }
}

/** 用大模型对候选匹配做精排，返回 { 序号: {score, reason} } */
async function rerankMatch(source, candidates) {
  if (!enabled() || !candidates.length) return null;
  const list = candidates.map((c, i) => ({
    id: i + 1,
    标题: c.title,
    描述: String(c.description || '').slice(0, 120),
    类别: c.categoryName,
    地点: c.location,
    时间: c.eventTime,
  }));
  const prompt = `失物招领场景：请判断下面每一条候选物品与「待匹配物品」是否可能是同一件物品。
待匹配物品：
${JSON.stringify({ 标题: source.title, 描述: String(source.description || '').slice(0, 200), 类别: source.categoryName, 地点: source.location, 时间: source.eventTime }, null, 2)}

候选列表：
${JSON.stringify(list, null, 2)}

只输出 JSON：{"results":[{"id":1,"score":0,"reason":"20字以内理由"}]}
score 取 0-100，表示同一物品的可能性；对明显无关的候选给低分。`;

  const raw = await chat(
    [
      { role: 'system', content: '你是失物招领匹配专家，擅长从描述细节判断是否为同一物品，只输出 JSON。' },
      { role: 'user', content: prompt },
    ],
    { model: config.ai.textModel, temperature: 0.1 }
  );
  const data = parseJSONLoose(raw);
  const results = Array.isArray(data.results) ? data.results : [];
  const map = {};
  for (const r of results) {
    const id = Number(r.id);
    if (Number.isFinite(id)) {
      map[id] = { score: Number(r.score) || 0, reason: String(r.reason || '').slice(0, 40) };
    }
  }
  return Object.keys(map).length ? map : null;
}

module.exports = {
  enabled,
  analyzeContent,
  rerankMatch,
  localResult,
  models: () => ({ text: config.ai.textModel, vision: config.ai.visionModel }),
};
