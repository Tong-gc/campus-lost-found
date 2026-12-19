'use strict';

const express = require('express');
const provider = require('../ai/provider');
const { requireAuth } = require('../auth');
const { asyncHandler, str, AppError } = require('../util');

const router = express.Router();

/** GET /api/ai/status 当前 AI 能力状态（前端展示「大模型 / 本地算法」标识） */
router.get('/status', (req, res) => {
  const enabled = provider.enabled();
  res.json({
    enabled,
    provider: enabled ? 'ai' : 'local',
    label: enabled ? '大模型识别' : '本地算法',
    models: provider.models(),
  });
});

/** POST /api/ai/analyze 图片识别 + 文本打标签 */
router.post(
  '/analyze',
  requireAuth,
  asyncHandler(async (req, res) => {
    let image = typeof req.body.image === 'string' ? req.body.image : '';
    if (image && !image.startsWith('data:image/')) image = '';
    if (image.length > 1400 * 1024) throw new AppError('图片过大，请压缩后再试（单张 < 1MB）');

    const result = await provider.analyzeContent({
      title: str(req.body.title, 60),
      description: str(req.body.description, 1000),
      image,
    });
    res.json(result);
  })
);

module.exports = router;
