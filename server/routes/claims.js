'use strict';

const express = require('express');
const { db, notify } = require('../db');
const { requireAuth } = require('../auth');
const { asyncHandler, AppError, str, toInt, nowISO, saveImages } = require('../util');

const router = express.Router();

/** POST /api/items/:id/claims 提交认领申请 */
router.post(
  '/items/:id/claims',
  requireAuth,
  asyncHandler(async (req, res) => {
    const itemId = toInt(req.params.id, 0);
    const item = await db.prepare('SELECT * FROM items WHERE id = ?').get(itemId);
    if (!item) throw new AppError('信息不存在', 404);
    if (item.status !== 'approved') throw new AppError('该信息当前不可申请', 400);
    if (item.user_id === req.user.id) throw new AppError('不能对自己发布的信息提交申请');

    const dup = await db.prepare(
      "SELECT id FROM claims WHERE item_id = ? AND applicant_id = ? AND status = 'pending'"
    ).get(itemId, req.user.id);
    if (dup) throw new AppError('你已提交过申请，请等待对方处理');

    const message = str(req.body.message, 500);
    if (message.length < 5) throw new AppError('请说明物品特征或认领理由，至少 5 个字');
    const contact = str(req.body.contact, 100) || req.user.phone || '';
    const proofs = Array.isArray(req.body.proofs) ? saveImages(req.body.proofs.slice(0, 3)) : [];

    const info = await db.prepare(
      'INSERT INTO claims (item_id, applicant_id, message, contact, proofs, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(itemId, req.user.id, message, contact, JSON.stringify(proofs), 'pending', nowISO());

    await notify(item.user_id, {
      type: 'claim',
      title: item.type === 'found' ? '收到新的认领申请' : '收到新的线索',
      content: `${req.user.name} 对「${item.title}」提交了${item.type === 'found' ? '认领申请' : '线索'}，请及时处理`,
      refType: 'item',
      refId: itemId,
    });

    res.json({ id: info.lastInsertRowid, message: '申请已提交，等待发布者确认' });
  })
);

/** PATCH /api/claims/:id 处理申请（发布者 / 管理员） */
router.patch(
  '/claims/:id',
  requireAuth,
  asyncHandler(async (req, res) => {
    const id = toInt(req.params.id, 0);
    const claim = await db.prepare('SELECT * FROM claims WHERE id = ?').get(id);
    if (!claim) throw new AppError('申请不存在', 404);

    const item = await db.prepare('SELECT * FROM items WHERE id = ?').get(claim.item_id);
    if (!item) throw new AppError('关联信息不存在', 404);

    const isHandler = item.user_id === req.user.id || req.user.role === 'admin';
    if (!isHandler) throw new AppError('只有信息发布者或管理员可以处理申请', 403);
    if (claim.status !== 'pending') throw new AppError('该申请已处理过');

    const action = str(req.body.action, 10);
    if (!['approve', 'reject'].includes(action)) throw new AppError('操作类型不正确');
    const now = nowISO();

    if (action === 'approve') {
      const others = await db.transaction(async (tx) => {
        const updated = await tx.prepare(
          "UPDATE claims SET status = 'approved', handler_id = ?, handled_at = ? WHERE id = ? AND status = 'pending'"
        ).run(req.user.id, now, id);
        if (!updated.changes) throw new AppError('该申请已处理过');
        await tx.prepare("UPDATE items SET status = 'resolved', updated_at = ? WHERE id = ?").run(now, item.id);

        const pending = await tx.prepare(
          "SELECT * FROM claims WHERE item_id = ? AND id != ? AND status = 'pending'"
        ).all(item.id, id);
        for (const other of pending) {
          await tx.prepare(
            "UPDATE claims SET status = 'rejected', handler_id = ?, handled_at = ?, reject_reason = ? WHERE id = ?"
          ).run(req.user.id, now, '物品已被其他同学确认认领', other.id);
        }
        return pending;
      });

      for (const other of others) {
        await notify(other.applicant_id, {
          type: 'claim',
          title: '认领申请未通过',
          content: `「${item.title}」已被其他同学确认认领`,
          refType: 'item',
          refId: item.id,
        });
      }

      await notify(claim.applicant_id, {
        type: 'claim',
        title: '认领申请已通过',
        content: `你关于「${item.title}」的申请已被确认，请尽快与对方联系`,
        refType: 'item',
        refId: item.id,
      });
      return res.json({ message: '已确认认领，物品标记为已解决' });
    }

    const reason = str(req.body.reason, 200) || '信息不匹配';
    const updated = await db.prepare(
      "UPDATE claims SET status = 'rejected', handler_id = ?, handled_at = ?, reject_reason = ? WHERE id = ? AND status = 'pending'"
    ).run(req.user.id, now, reason, id);
    if (!updated.changes) throw new AppError('该申请已处理过');
    await notify(claim.applicant_id, {
      type: 'claim',
      title: '认领申请未通过',
      content: str(req.body.reason, 200) || `你关于「${item.title}」的申请未通过`,
      refType: 'item',
      refId: item.id,
    });
    res.json({ message: '已驳回该申请' });
  })
);

/** GET /api/claims/mine 我发出的 / 我收到的申请 */
router.get(
  '/claims/mine',
  requireAuth,
  asyncHandler(async (req, res) => {
    const sentRows = await db.prepare(
      `SELECT cl.*, i.title AS item_title, i.type AS item_type, i.status AS item_status, i.images AS item_images
       FROM claims cl JOIN items i ON i.id = cl.item_id
       WHERE cl.applicant_id = ? ORDER BY cl.created_at DESC LIMIT 100`
    ).all(req.user.id);
    const sent = sentRows.map((c) => ({
      id: c.id,
      itemId: c.item_id,
      itemTitle: c.item_title,
      itemType: c.item_type,
      itemStatus: c.item_status,
      itemImage: JSON.parse(c.item_images || '[]')[0] || '',
      message: c.message,
      contact: c.contact,
      status: c.status,
      rejectReason: c.reject_reason,
      createdAt: c.created_at,
    }));

    const receivedRows = await db.prepare(
      `SELECT cl.*, i.title AS item_title, i.type AS item_type, i.status AS item_status,
              u.name AS applicant_name, u.phone AS applicant_phone
       FROM claims cl
       JOIN items i ON i.id = cl.item_id
       LEFT JOIN users u ON u.id = cl.applicant_id
       WHERE i.user_id = ? ORDER BY cl.status = 'pending' DESC, cl.created_at DESC LIMIT 100`
    ).all(req.user.id);
    const received = receivedRows.map((c) => ({
      id: c.id,
      itemId: c.item_id,
      itemTitle: c.item_title,
      itemType: c.item_type,
      itemStatus: c.item_status,
      message: c.message,
      contact: c.contact,
      proofs: JSON.parse(c.proofs || '[]'),
      status: c.status,
      rejectReason: c.reject_reason,
      createdAt: c.created_at,
      applicant: { id: c.applicant_id, name: c.applicant_name, phone: c.applicant_phone },
    }));

    res.json({ sent, received });
  })
);

module.exports = router;
