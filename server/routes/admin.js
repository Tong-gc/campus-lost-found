'use strict';

const express = require('express');
const { db, notify, audit } = require('../db');
const { requireAuth, requireAdmin } = require('../auth');
const { asyncHandler, AppError, str, toInt, nowISO } = require('../util');
const { shapeItem, ITEM_SELECT } = require('../serialize');
const matcher = require('../ai/matcher');

const router = express.Router();
router.use(requireAuth, requireAdmin);

/** GET /api/admin/overview 概览指标 */
router.get(
  '/overview',
  asyncHandler(async (req, res) => {
    const one = async (sql, ...args) => (await db.prepare(sql).get(...args)).c;
    const month = new Date().toISOString().slice(0, 7);
    res.json({
      pendingItems: await one("SELECT COUNT(*) AS c FROM items WHERE status = 'pending'"),
      pendingClaims: await one("SELECT COUNT(*) AS c FROM claims WHERE status = 'pending'"),
      totalItems: await one("SELECT COUNT(*) AS c FROM items WHERE status != 'offline'"),
      totalUsers: await one('SELECT COUNT(*) AS c FROM users'),
      resolvedItems: await one("SELECT COUNT(*) AS c FROM items WHERE status = 'resolved'"),
      monthItems: await one('SELECT COUNT(*) AS c FROM items WHERE substr(created_at, 1, 7) = ?', month),
    });
  })
);

/** GET /api/admin/items 待审核 / 全部帖子 */
router.get(
  '/items',
  asyncHandler(async (req, res) => {
    const page = Math.max(1, toInt(req.query.page, 1));
    const pageSize = Math.min(50, Math.max(1, toInt(req.query.pageSize, 10)));
    const where = [];
    const params = [];

    const status = str(req.query.status, 20) || 'pending';
    if (status !== 'all') {
      where.push('i.status = ?');
      params.push(status);
    }
    if (['lost', 'found'].includes(req.query.type)) {
      where.push('i.type = ?');
      params.push(req.query.type);
    }
    const keyword = str(req.query.keyword, 40);
    if (keyword) {
      where.push('(i.title LIKE ? OR i.description LIKE ?)');
      params.push(`%${keyword}%`, `%${keyword}%`);
    }
    const whereSQL = where.length ? ` WHERE ${where.join(' AND ')}` : '';
    const totalRow = await db.prepare(`SELECT COUNT(*) AS c FROM items i${whereSQL}`).get(...params);
    const rows = await db.prepare(
      `${ITEM_SELECT}${whereSQL} ORDER BY i.created_at DESC LIMIT ? OFFSET ?`
    ).all(...params, pageSize, (page - 1) * pageSize);
    res.json({ list: rows.map((r) => shapeItem(r, req.user)), total: totalRow.c, page, pageSize });
  })
);

/** PATCH /api/admin/items/:id/review 审核帖子 */
router.patch(
  '/items/:id/review',
  asyncHandler(async (req, res) => {
    const id = toInt(req.params.id, 0);
    const item = await db.prepare('SELECT * FROM items WHERE id = ?').get(id);
    if (!item) throw new AppError('信息不存在', 404);

    const action = str(req.body.action, 10);
    if (!['approve', 'reject'].includes(action)) throw new AppError('审核动作不正确');
    const note = str(req.body.note, 200);
    if (action === 'reject' && !note) throw new AppError('驳回时请填写原因，便于发布者修改');

    const status = action === 'approve' ? 'approved' : 'rejected';
    await db.prepare(
      'UPDATE items SET status = ?, review_note = ?, reviewed_by = ?, reviewed_at = ?, updated_at = ? WHERE id = ?'
    ).run(status, note, req.user.id, nowISO(), nowISO(), id);

    await notify(item.user_id, {
      type: 'review',
      title: action === 'approve' ? '你的信息已通过审核' : '你的信息未通过审核',
      content:
        action === 'approve'
          ? `「${item.title}」已公开展示`
          : `「${item.title}」被驳回：${note}`,
      refType: 'item',
      refId: id,
    });
    if (action === 'approve') matcher.invalidate(id);
    await audit(req.user.id, action === 'approve' ? 'approve_item' : 'reject_item', 'item', id, note);

    res.json({ message: action === 'approve' ? '已通过审核' : '已驳回' });
  })
);

/** GET /api/admin/users 用户管理 */
router.get(
  '/users',
  asyncHandler(async (req, res) => {
    const keyword = str(req.query.keyword, 40);
    const rows = await db.prepare(
      `SELECT u.*, (SELECT COUNT(*) FROM items i WHERE i.user_id = u.id) AS item_count
       FROM users u WHERE u.name LIKE ? OR u.username LIKE ? ORDER BY u.created_at DESC LIMIT 100`
    ).all(`%${keyword}%`, `%${keyword}%`);
    res.json({
      list: rows.map((u) => ({
        id: u.id,
        username: u.username,
        name: u.name,
        role: u.role,
        status: u.status,
        studentNo: u.student_no,
        phone: u.phone,
        itemCount: u.item_count,
        createdAt: u.created_at,
      })),
    });
  })
);

/** PATCH /api/admin/users/:id 封禁 / 解封 */
router.patch(
  '/users/:id',
  asyncHandler(async (req, res) => {
    const id = toInt(req.params.id, 0);
    const user = await db.prepare('SELECT * FROM users WHERE id = ?').get(id);
    if (!user) throw new AppError('用户不存在', 404);
    if (user.role === 'admin') throw new AppError('不能操作管理员账号');
    const status = str(req.body.status, 10);
    if (!['active', 'banned'].includes(status)) throw new AppError('状态不正确');
    await db.prepare('UPDATE users SET status = ? WHERE id = ?').run(status, id);
    await audit(req.user.id, status === 'banned' ? 'ban_user' : 'unban_user', 'user', id, user.name);
    res.json({ message: status === 'banned' ? '已限制该用户发言' : '已恢复正常' });
  })
);

/** GET /api/admin/logs 审核日志 */
router.get(
  '/logs',
  asyncHandler(async (req, res) => {
    const rows = await db.prepare(
      `SELECT l.*, u.name AS admin_name FROM audit_logs l LEFT JOIN users u ON u.id = l.admin_id
       ORDER BY l.created_at DESC LIMIT 60`
    ).all();
    res.json({ list: rows });
  })
);

/** GET /api/admin/stats 数据看板 */
router.get(
  '/stats',
  asyncHandler(async (req, res) => {
    const month = new Date().toISOString().slice(0, 7);
    const topCategories = await db.prepare(
      `SELECT c.name, c.icon, COUNT(*) AS count FROM items i JOIN categories c ON c.id = i.category_id
       WHERE i.type = 'lost' AND substr(i.created_at, 1, 7) = ?
       GROUP BY c.id ORDER BY count DESC LIMIT 7`
    ).all(month);

    const byLocation = await db.prepare(
      `SELECT i.location AS name, COUNT(*) AS count FROM items i
       WHERE i.type = 'lost' AND substr(i.created_at, 1, 7) = ?
       GROUP BY i.location ORDER BY count DESC LIMIT 8`
    ).all(month);

    const byType = await db.prepare(
      "SELECT type, COUNT(*) AS count FROM items WHERE status != 'offline' GROUP BY type"
    ).all();

    const statusRows = await db.prepare('SELECT status, COUNT(*) AS count FROM items GROUP BY status').all();

    const days = [];
    for (let i = 13; i >= 0; i--) {
      days.push(new Date(Date.now() - i * 86400000).toISOString().slice(0, 10));
    }
    const trendRows = await db.prepare(
      `SELECT substr(created_at, 1, 10) AS day, type, COUNT(*) AS count FROM items
       WHERE substr(created_at, 1, 10) >= ? AND status != 'offline' GROUP BY day, type`
    ).all(days[0]);
    const trend = days.map((day) => {
      const lost = trendRows.find((r) => r.day === day && r.type === 'lost');
      const found = trendRows.find((r) => r.day === day && r.type === 'found');
      return { day, lost: lost ? lost.count : 0, found: found ? found.count : 0 };
    });

    const statusMap = {};
    for (const row of statusRows) statusMap[row.status] = row.count;
    const published = (statusMap.approved || 0) + (statusMap.resolved || 0);
    const resolved = statusMap.resolved || 0;

    res.json({
      month,
      topCategories,
      byLocation,
      byType,
      statusMap,
      trend,
      successRate: published ? Math.round((resolved / published) * 100) : 0,
      totalResolved: resolved,
    });
  })
);

module.exports = router;
