'use strict';

const express = require('express');
const { db } = require('../db');
const { hashPassword, verifyPassword, signToken, requireAuth } = require('../auth');
const { asyncHandler, AppError, str, nowISO, publicUser } = require('../util');

const router = express.Router();

router.post(
  '/register',
  asyncHandler(async (req, res) => {
    const username = str(req.body.username, 24).toLowerCase();
    const password = String(req.body.password || '');
    const name = str(req.body.name, 20);
    const studentNo = str(req.body.studentNo, 20);
    const phone = str(req.body.phone, 20);

    if (!/^[a-z0-9_]{3,24}$/.test(username)) {
      throw new AppError('账号需为 3-24 位字母、数字或下划线');
    }
    if (password.length < 6) throw new AppError('密码至少 6 位');
    if (!name) throw new AppError('请填写昵称');

    const exists = await db.prepare('SELECT id FROM users WHERE username = ?').get(username);
    if (exists) throw new AppError('该账号已被注册');

    const info = await db.prepare(
      `INSERT INTO users (username, password, name, student_no, phone, role, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (username) DO NOTHING`
    ).run(username, hashPassword(password), name, studentNo, phone, 'student', 'active', nowISO());
    if (!info.lastInsertRowid) throw new AppError('该账号已被注册');

    const user = await db.prepare('SELECT * FROM users WHERE id = ?').get(info.lastInsertRowid);
    res.json({ token: signToken(user), user: publicUser(user) });
  })
);

router.post(
  '/login',
  asyncHandler(async (req, res) => {
    const username = str(req.body.username, 24).toLowerCase();
    const password = String(req.body.password || '');
    const user = await db.prepare('SELECT * FROM users WHERE username = ?').get(username);
    if (!user || !verifyPassword(password, user.password)) {
      throw new AppError('账号或密码不正确', 401);
    }
    if (user.status !== 'active') throw new AppError('账号已被限制使用，请联系管理员', 403);
    res.json({ token: signToken(user), user: publicUser(user) });
  })
);

router.get(
  '/me',
  requireAuth,
  asyncHandler(async (req, res) => {
    const result = await db.prepare(
      'SELECT COUNT(*) AS c FROM notifications WHERE user_id = ? AND is_read = 0'
    ).get(req.user.id);
    res.json({ user: publicUser(req.user), unread: result.c });
  })
);

router.patch(
  '/me',
  requireAuth,
  asyncHandler(async (req, res) => {
    const name = str(req.body.name, 20) || req.user.name;
    const phone = str(req.body.phone, 20);
    const studentNo = str(req.body.studentNo, 20);
    await db.prepare('UPDATE users SET name = ?, phone = ?, student_no = ? WHERE id = ?').run(
      name,
      phone,
      studentNo,
      req.user.id
    );
    const user = await db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    res.json({ user: publicUser(user) });
  })
);

module.exports = router;
