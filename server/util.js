'use strict';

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

/** Serverless 不写入临时磁盘，压缩后的图片以 dataURL 随业务数据保存到 Neon。 */
function saveImage(dataUrl) {
  if (typeof dataUrl !== 'string') throw new AppError('图片格式不正确');
  if (dataUrl.startsWith('/uploads/')) return dataUrl;
  const match = /^data:([\w/+.-]+);base64,([\s\S]+)$/.exec(dataUrl);
  if (!match) throw new AppError('图片格式不正确，请重新选择图片');
  if (!MIME_EXT[match[1].toLowerCase()]) {
    throw new AppError('仅支持 jpg / png / webp / gif 格式的图片');
  }
  const buffer = Buffer.from(match[2], 'base64');
  if (!buffer.length) throw new AppError('图片内容为空');
  if (buffer.length > 1024 * 1024) throw new AppError('单张图片不能超过 1MB，请更换或压缩图片');
  return dataUrl;
}

function saveImages(list, limit = 5) {
  const arr = Array.isArray(list) ? list.filter(Boolean).slice(0, limit) : [];
  const images = arr.map(saveImage);
  const total = images.reduce((sum, image) => sum + image.length, 0);
  if (total > 3 * 1024 * 1024) throw new AppError('图片总大小不能超过 3MB，请减少图片数量');
  return images;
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
