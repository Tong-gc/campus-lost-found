'use strict';

const express = require('express');
const { db } = require('../db');
const { requireAuth } = require('../auth');
const { asyncHandler, toInt } = require('../util');
const provider = require('../ai/provider');

const router = express.Router();

const LOCATIONS = [
  '图书馆',
  '第一教学楼',
  '第二教学楼',
  '第一食堂',
  '第二食堂',
  '学生公寓',
  '体育馆',
  '操场',
  '实验楼',
  '校车站',
  '其他',
];

/** GET /api/meta 前端初始化数据 */
router.get('/meta', (req, res) => {
  const categories = db.prepare('SELECT id, name, icon FROM categories ORDER BY sort').all();
  const total = db.prepare("SELECT COUNT(*) AS c FROM items WHERE status != 'offline'").get().c;
  const resolved = db.prepare("SELECT COUNT(*) AS c FROM items WHERE status = 'resolved'").get().c;
  const today = new Date().toISOString().slice(0, 10);
  const todayCount = db
    .prepare("SELECT COUNT(*) AS c FROM items WHERE substr(created_at, 1, 10) = ? AND status != 'offline'")
    .get(today).c;

  res.json({
    categories,
    locations: LOCATIONS,
    stats: { total, resolved, today: todayCount },
    ai: { enabled: provider.enabled(), label: provider.enabled() ? '大模型识别' : '本地算法' },
  });
});

/** GET /api/notifications 我的通知 */
router.get(
  '/notifications',
  requireAuth,
  asyncHandler(async (req, res) => {
    const list = db
      .prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 50')
      .all(req.user.id)
      .map((n) => ({
        id: n.id,
        type: n.type,
        title: n.title,
        content: n.content,
        refType: n.ref_type,
        refId: n.ref_id,
        isRead: Boolean(n.is_read),
        createdAt: n.created_at,
      }));
    res.json({ list });
  })
);

/** POST /api/notifications/read 标记已读 */
router.post(
  '/notifications/read',
  requireAuth,
  asyncHandler(async (req, res) => {
    const id = toInt(req.body.id, 0);
    if (id) {
      db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?').run(id, req.user.id);
    } else {
      db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ?').run(req.user.id);
    }
    res.json({ message: 'ok' });
  })
);

module.exports = router;
