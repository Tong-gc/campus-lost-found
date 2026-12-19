'use strict';

const express = require('express');
const { db, audit } = require('../db');
const { requireAuth } = require('../auth');
const { asyncHandler, AppError, str, toInt, nowISO, saveImages } = require('../util');
const { shapeItem, ITEM_SELECT } = require('../serialize');
const provider = require('../ai/provider');
const local = require('../ai/local');
const matcher = require('../ai/matcher');

const router = express.Router();

const LIST_FIELDS = `i.*, c.name AS category_name, c.icon AS category_icon,
  u.name AS publisher_name, u.role AS publisher_role,
  (SELECT COUNT(*) FROM claims cl WHERE cl.item_id = i.id AND cl.status IN ('pending','approved')) AS claim_count,
  (SELECT COUNT(*) FROM claims cl WHERE cl.item_id = i.id AND cl.status = 'approved') AS approved_claim
  FROM items i
  LEFT JOIN categories c ON c.id = i.category_id
  LEFT JOIN users u ON u.id = i.user_id`;

function attachMyClaimStatus(rows, userId) {
  if (!userId || !rows.length) return rows;
  const ids = rows.map((r) => r.id);
  const placeholders = ids.map(() => '?').join(',');
  const claims = db
    .prepare(`SELECT item_id, status FROM claims WHERE applicant_id = ? AND item_id IN (${placeholders})`)
    .all(userId, ...ids);
  const map = new Map(claims.map((c) => [c.item_id, c.status]));
  for (const row of rows) row.my_claim_status = map.get(row.id) || null;
  return rows;
}

/** GET /api/items 列表 + 筛选 + 关键词检索 */
router.get(
  '/',
  asyncHandler(async (req, res) => {
    const page = Math.max(1, toInt(req.query.page, 1));
    const pageSize = Math.min(50, Math.max(1, toInt(req.query.pageSize, 12)));
    const where = [];
    const params = [];

    if (['lost', 'found'].includes(req.query.type)) {
      where.push('i.type = ?');
      params.push(req.query.type);
    }
    const categoryId = toInt(req.query.categoryId, 0);
    if (categoryId) {
      where.push('i.category_id = ?');
      params.push(categoryId);
    }
    const location = str(req.query.location, 40);
    if (location) {
      where.push('i.location LIKE ?');
      params.push(`%${location}%`);
    }
    const keyword = str(req.query.keyword, 40);
    if (keyword) {
      where.push('(i.title LIKE ? OR i.description LIKE ? OR i.ai_tags LIKE ? OR i.location LIKE ?)');
      const kw = `%${keyword}%`;
      params.push(kw, kw, kw, kw);
    }
    if (req.query.status === 'pending' || req.query.status === 'resolved') {
      where.push('i.status = ?');
      params.push(req.query.status);
    } else if (req.query.status === 'all') {
      where.push("i.status != 'offline'");
    } else {
      where.push("i.status IN ('approved','resolved')");
    }

    const whereSQL = where.length ? ` WHERE ${where.join(' AND ')}` : '';
    const total = db
      .prepare(`SELECT COUNT(*) AS c FROM items i${whereSQL}`)
      .get(...params).c;

    let orderBy = 'i.created_at DESC';
    if (req.query.sort === 'hot') orderBy = 'i.views DESC, i.created_at DESC';
    if (req.query.sort === 'oldest') orderBy = 'i.created_at ASC';

    const rows = db
      .prepare(`${'SELECT ' + LIST_FIELDS}${whereSQL} ORDER BY ${orderBy} LIMIT ? OFFSET ?`)
      .all(...params, pageSize, (page - 1) * pageSize);

    attachMyClaimStatus(rows, req.user && req.user.id);

    res.json({
      list: rows.map((r) => shapeItem(r, req.user)),
      total,
      page,
      pageSize,
      hasMore: page * pageSize < total,
    });
  })
);

/** GET /api/items/mine 我发布的（含待审核 / 已下架） */
router.get(
  '/mine',
  requireAuth,
  asyncHandler(async (req, res) => {
    const status = str(req.query.status, 20);
    const params = [req.user.id];
    let extra = '';
    if (['pending', 'approved', 'rejected', 'resolved', 'offline'].includes(status)) {
      extra = ' AND i.status = ?';
      params.push(status);
    }
    const rows = db
      .prepare(`SELECT ${LIST_FIELDS} WHERE i.user_id = ?${extra} ORDER BY i.created_at DESC LIMIT 100`)
      .all(...params);
    attachMyClaimStatus(rows, req.user.id);
    res.json({ list: rows.map((r) => shapeItem(r, req.user)) });
  })
);

/** GET /api/items/:id 详情 */
router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const id = toInt(req.params.id, 0);
    const row = db.prepare(`${ITEM_SELECT} WHERE i.id = ?`).get(id);
    if (!row) throw new AppError('信息不存在或已删除', 404);

    const isOwner = req.user && req.user.id === row.user_id;
    const isAdmin = req.user && req.user.role === 'admin';
    if (!isOwner && !isAdmin && !['approved', 'resolved'].includes(row.status)) {
      throw new AppError('该信息暂不可查看', 403);
    }

    db.prepare('UPDATE items SET views = views + 1 WHERE id = ?').run(id);

    attachMyClaimStatus([row], req.user && req.user.id);
    const item = shapeItem(row, req.user);

    if (!item.contact && req.user && item.myClaimStatus === 'approved') {
      item.contact = row.contact || '';
    }

    const claims = db
      .prepare(
        `SELECT cl.*, u.name AS applicant_name FROM claims cl LEFT JOIN users u ON u.id = cl.applicant_id
         WHERE cl.item_id = ? ORDER BY cl.created_at DESC`
      )
      .all(id)
      .filter((c) => isOwner || isAdmin || (req.user && c.applicant_id === req.user.id))
      .map((c) => ({
        id: c.id,
        itemId: c.item_id,
        message: c.message,
        contact: c.contact,
        proofs: JSON.parse(c.proofs || '[]'),
        status: c.status,
        rejectReason: c.reject_reason,
        createdAt: c.created_at,
        applicant: { id: c.applicant_id, name: c.applicant_name },
      }));

    res.json({ item, claims });
  })
);

/** POST /api/items 发布 */
router.post(
  '/',
  requireAuth,
  asyncHandler(async (req, res) => {
    const type = str(req.body.type, 8);
    if (!['lost', 'found'].includes(type)) throw new AppError('请选择「寻物启事」或「失物招领」');

    const title = str(req.body.title, 60);
    if (title.length < 2) throw new AppError('标题至少 2 个字');

    const description = str(req.body.description, 1000);
    if (description.length < 5) throw new AppError('请补充物品描述，至少 5 个字');

    const categoryId = toInt(req.body.categoryId, 0);
    const category = categoryId ? db.prepare('SELECT * FROM categories WHERE id = ?').get(categoryId) : null;
    if (!category) throw new AppError('请选择物品分类');

    const location = str(req.body.location, 60);
    if (!location) throw new AppError('请填写丢失 / 拾取地点');

    const eventTime = str(req.body.eventTime, 19) || nowISO().slice(0, 10);
    const contact = str(req.body.contact, 100);
    const rawImages = Array.isArray(req.body.images) ? req.body.images.filter(Boolean).slice(0, 5) : [];
    const images = saveImages(rawImages);

    let tags = Array.isArray(req.body.tags)
      ? req.body.tags.map((t) => str(t, 20)).filter(Boolean).slice(0, 8)
      : [];
    let aiCategory = str(req.body.aiCategory, 20);

    if (!tags.length && provider.enabled() && rawImages.length) {
      const ai = await provider.analyzeContent({
        title,
        description,
        image: rawImages[0].startsWith('data:') ? rawImages[0] : '',
      });
      if (ai.tags.length) tags = ai.tags;
      if (!aiCategory) aiCategory = ai.categoryName;
    }
    if (!tags.length) {
      tags = local.extractTags(`${title} ${description}`);
      if (!aiCategory) aiCategory = local.classify(`${title} ${description}`).name;
    }

    const status = req.user.role === 'admin' ? 'approved' : 'pending';
    const now = nowISO();
    const info = db
      .prepare(
        `INSERT INTO items (user_id, type, title, description, category_id, location, event_time, contact, images, ai_tags, ai_category, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        req.user.id,
        type,
        title,
        description,
        category.id,
        location,
        eventTime,
        contact,
        JSON.stringify(images),
        JSON.stringify(tags),
        aiCategory,
        status,
        now,
        now
      );

    const row = db.prepare(`${ITEM_SELECT} WHERE i.id = ?`).get(info.lastInsertRowid);
    res.json({
      item: shapeItem(row, req.user),
      message: status === 'approved' ? '发布成功' : '发布成功，等待管理员审核后公开展示',
    });
  })
);

/** PUT /api/items/:id 编辑（发布者） */
router.put(
  '/:id',
  requireAuth,
  asyncHandler(async (req, res) => {
    const id = toInt(req.params.id, 0);
    const item = db.prepare('SELECT * FROM items WHERE id = ?').get(id);
    if (!item) throw new AppError('信息不存在', 404);
    if (item.user_id !== req.user.id && req.user.role !== 'admin') {
      throw new AppError('只能编辑自己发布的信息', 403);
    }

    const title = str(req.body.title, 60) || item.title;
    const description = str(req.body.description, 1000) || item.description;
    const location = str(req.body.location, 60) || item.location;
    const eventTime = str(req.body.eventTime, 19) || item.event_time;
    const contact = req.body.contact === undefined ? item.contact : str(req.body.contact, 100);
    const categoryId = toInt(req.body.categoryId, item.category_id);
    const category = db.prepare('SELECT * FROM categories WHERE id = ?').get(categoryId);
    if (!category) throw new AppError('物品分类不正确');

    let images = JSON.parse(item.images || '[]');
    if (req.body.images !== undefined) {
      const next = Array.isArray(req.body.images) ? req.body.images.filter(Boolean).slice(0, 5) : [];
      const kept = next.filter((src) => typeof src === 'string' && src.startsWith('/uploads/'));
      const created = saveImages(next.filter((src) => typeof src === 'string' && src.startsWith('data:')));
      images = [...kept, ...created];
    }

    const tags =
      req.body.tags !== undefined
        ? (Array.isArray(req.body.tags) ? req.body.tags.map((t) => str(t, 20)).filter(Boolean) : [])
        : JSON.parse(item.ai_tags || '[]');

    const status = req.user.role === 'admin' ? item.status : 'pending';
    db.prepare(
      `UPDATE items SET title = ?, description = ?, category_id = ?, location = ?, event_time = ?, contact = ?,
        images = ?, ai_tags = ?, status = ?, review_note = '', updated_at = ? WHERE id = ?`
    ).run(
      title,
      description,
      category.id,
      location,
      eventTime,
      contact,
      JSON.stringify(images),
      JSON.stringify(tags),
      status,
      nowISO(),
      id
    );

    matcher.invalidate(id);
    const row = db.prepare(`${ITEM_SELECT} WHERE i.id = ?`).get(id);
    res.json({
      item: shapeItem(row, req.user),
      message: req.user.role === 'admin' ? '已保存' : '已保存，修改后需重新审核',
    });
  })
);

/** POST /api/items/:id/offline 下架 */
router.post(
  '/:id/offline',
  requireAuth,
  asyncHandler(async (req, res) => {
    const id = toInt(req.params.id, 0);
    const item = db.prepare('SELECT * FROM items WHERE id = ?').get(id);
    if (!item) throw new AppError('信息不存在', 404);
    if (item.user_id !== req.user.id && req.user.role !== 'admin') {
      throw new AppError('只能下架自己发布的信息', 403);
    }
    db.prepare("UPDATE items SET status = 'offline', updated_at = ? WHERE id = ?").run(nowISO(), id);
    matcher.invalidate(id);
    const row = db.prepare(`${ITEM_SELECT} WHERE i.id = ?`).get(id);
    res.json({ item: shapeItem(row, req.user), message: '已下架' });
  })
);

/** POST /api/items/:id/resolve 标记已找回 / 已归还 */
router.post(
  '/:id/resolve',
  requireAuth,
  asyncHandler(async (req, res) => {
    const id = toInt(req.params.id, 0);
    const item = db.prepare('SELECT * FROM items WHERE id = ?').get(id);
    if (!item) throw new AppError('信息不存在', 404);
    if (item.user_id !== req.user.id && req.user.role !== 'admin') {
      throw new AppError('只能操作自己发布的信息', 403);
    }
    db.prepare("UPDATE items SET status = 'resolved', updated_at = ? WHERE id = ?").run(nowISO(), id);
    matcher.invalidate(id);
    const row = db.prepare(`${ITEM_SELECT} WHERE i.id = ?`).get(id);
    res.json({ item: shapeItem(row, req.user), message: '已标记为已解决' });
  })
);

/** DELETE /api/items/:id 删除（发布者或管理员） */
router.delete(
  '/:id',
  requireAuth,
  asyncHandler(async (req, res) => {
    const id = toInt(req.params.id, 0);
    const item = db.prepare('SELECT * FROM items WHERE id = ?').get(id);
    if (!item) throw new AppError('信息不存在', 404);
    if (item.user_id !== req.user.id && req.user.role !== 'admin') {
      throw new AppError('无权删除他人的信息', 403);
    }
    db.prepare('DELETE FROM claims WHERE item_id = ?').run(id);
    db.prepare('DELETE FROM items WHERE id = ?').run(id);
    if (req.user.role === 'admin') audit(req.user.id, 'delete_item', 'item', id, item.title);
    matcher.invalidate(id);
    res.json({ message: '已删除' });
  })
);

/** GET /api/items/:id/matches AI 智能匹配推荐 */
router.get(
  '/:id/matches',
  asyncHandler(async (req, res) => {
    const id = toInt(req.params.id, 0);
    const result = await matcher.findMatches(id, {
      limit: Math.min(10, Math.max(1, toInt(req.query.limit, 6))),
      force: req.query.refresh === '1',
    });
    res.json(result);
  })
);

module.exports = router;
