'use strict';

const crypto = require('crypto');
const config = require('./env');
const { db } = require('./db');
const { AppError } = require('./util');

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, 32).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

function verifyPassword(password, stored) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hash] = parts;
  const test = crypto.scryptSync(String(password), salt, 32).toString('hex');
  const a = Buffer.from(test, 'hex');
  const b = Buffer.from(hash, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function b64url(input) {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function fromB64url(input) {
  const s = String(input).replace(/-/g, '+').replace(/_/g, '/');
  return Buffer.from(s, 'base64').toString('utf8');
}

function signToken(user) {
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = b64url(
    JSON.stringify({
      uid: user.id,
      role: user.role,
      exp: Math.floor(Date.now() / 1000) + config.tokenTtl,
    })
  );
  const sig = b64url(
    crypto.createHmac('sha256', config.jwtSecret).update(`${header}.${payload}`).digest()
  );
  return `${header}.${payload}.${sig}`;
}

function verifyToken(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, payload, sig] = parts;
  const expect = b64url(
    crypto.createHmac('sha256', config.jwtSecret).update(`${header}.${payload}`).digest()
  );
  const a = Buffer.from(expect);
  const b = Buffer.from(sig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const data = JSON.parse(fromB64url(payload));
    if (!data.exp || data.exp * 1000 < Date.now()) return null;
    return data;
  } catch (err) {
    return null;
  }
}

async function loadUser(uid) {
  return db.prepare('SELECT * FROM users WHERE id = ?').get(uid);
}

/** 解析 Authorization: Bearer <token>，把用户挂到 req.user */
async function attachUser(req, res, next) {
  try {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : '';
    const data = verifyToken(token);
    if (data) {
      const user = await loadUser(data.uid);
      if (user && user.status === 'active') req.user = user;
    }
    next();
  } catch (err) {
    next(err);
  }
}

function requireAuth(req, res, next) {
  if (!req.user) return next(new AppError('请先登录', 401));
  next();
}

function requireAdmin(req, res, next) {
  if (!req.user) return next(new AppError('请先登录', 401));
  if (req.user.role !== 'admin') return next(new AppError('需要管理员权限', 403));
  next();
}

module.exports = {
  hashPassword,
  verifyPassword,
  signToken,
  verifyToken,
  attachUser,
  requireAuth,
  requireAdmin,
};
