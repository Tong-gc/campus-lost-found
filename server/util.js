'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const config = require('./env');

class AppError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

function asyncHandler(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

function nowISO() {
  return new Date().toISOString().slice(0, 19).replace('T', ' ');
}

function str(value, max = 500) {
  return String(value === undefined || value === null ? '' : value).trim().slice(0, max);
}

function parseJSON(value, fallback) {
  try {
    return JSON.parse(value);
  } catch (err) {
    return fallback;
  }
}

function toInt(value, fallback) {
  const n = Number.parseInt(value, 10);
  return Number.isNaN(n) ? fallback : n;
}

const MIME_EXT = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

/** 把前端传来的 base64 dataURL 落盘，返回可访问的相对地址 */
function saveImage(dataUrl) {
  if (typeof dataUrl !== 'string') throw new AppError('图片格式不正确');
  if (dataUrl.startsWith('/uploads/')) return dataUrl;
  const match = /^data:([\w/+.-]+);base64,([\s\S]+)$/.exec(dataUrl);
  if (!match) throw new AppError('图片格式不正确，请重新选择图片');
  const ext = MIME_EXT[match[1].toLowerCase()];
  if (!ext) throw new AppError('仅支持 jpg / png / webp / gif 格式的图片');
  const buffer = Buffer.from(match[2], 'base64');
  if (!buffer.length) throw new AppError('图片内容为空');
  if (buffer.length > 8 * 1024 * 1024) throw new AppError('图片过大，请压缩后再上传（单张 < 8MB）');
  fs.mkdirSync(config.uploadDir, { recursive: true });
  const name = crypto.randomBytes(8).toString('hex') + '.' + ext;
  fs.writeFileSync(path.join(config.uploadDir, name), buffer);
  return '/uploads/' + name;
}

function saveImages(list, limit = 5) {
  const arr = Array.isArray(list) ? list.filter(Boolean).slice(0, limit) : [];
  return arr.map(saveImage);
}

/** 不传密码等敏感字段的用户信息 */
function publicUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    username: row.username,
    role: row.role,
    studentNo: row.student_no || '',
    phone: row.phone || '',
    avatar: row.avatar || '',
  };
}

module.exports = {
  AppError,
  asyncHandler,
  nowISO,
  str,
  parseJSON,
  toInt,
  saveImage,
  saveImages,
  publicUser,
};
