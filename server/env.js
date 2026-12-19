'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const ENV_FILE = path.join(ROOT, '.env');

function loadEnvFile() {
  if (!fs.existsSync(ENV_FILE)) return;
  const text = fs.readFileSync(ENV_FILE, 'utf8');
  for (const line of text.split(/\r?\n/)) {
    const s = line.trim();
    if (!s || s.startsWith('#')) continue;
    const i = s.indexOf('=');
    if (i === -1) continue;
    const key = s.slice(0, i).trim();
    let value = s.slice(i + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

loadEnvFile();

const config = {
  root: ROOT,
  port: Number(process.env.PORT || 3000),
  dbFile: path.resolve(ROOT, process.env.DB_FILE || 'data/app.db'),
  uploadDir: path.resolve(ROOT, process.env.UPLOAD_DIR || 'data/uploads'),
  frontendUrl: (process.env.FRONTEND_URL || '').trim().replace(/\/+$/, ''),
  jwtSecret: process.env.JWT_SECRET || 'campus-lost-found-dev-secret',
  tokenTtl: 7 * 24 * 3600,
  ai: {
    apiKey: (process.env.AI_API_KEY || '').trim(),
    baseUrl: (process.env.AI_BASE_URL || 'https://dashscope.aliyuncs.com/compatible-mode/v1').replace(/\/+$/, ''),
    textModel: process.env.AI_TEXT_MODEL || 'qwen-plus',
    visionModel: process.env.AI_VISION_MODEL || 'qwen-vl-plus',
    timeout: Number(process.env.AI_TIMEOUT || 30000),
  },
};

config.ai.enabled = Boolean(config.ai.apiKey);

module.exports = config;
