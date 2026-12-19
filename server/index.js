'use strict';

const express = require('express');
const path = require('path');
const config = require('./env');
const { init } = require('./db');
const { attachUser } = require('./auth');

const authRoutes = require('./routes/auth');
const itemRoutes = require('./routes/items');
const claimRoutes = require('./routes/claims');
const adminRoutes = require('./routes/admin');
const aiRoutes = require('./routes/ai');
const miscRoutes = require('./routes/misc');

const app = express();

// Vercel 单次请求体上限约 4.5MB，服务端同步限制上传大小。
app.use(express.json({ limit: '4mb' }));

// Pages 与 Vercel 分域部署时，仅允许配置的前端 origin 跨域调用接口。
app.use((req, res, next) => {
  const origin = req.get('Origin');
  if (origin && config.frontendUrl && origin === config.frontendUrl) {
    res.set({
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
      'Access-Control-Max-Age': '86400',
    });
    res.append('Vary', 'Origin');
  }
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

app.use(attachUser);

app.use('/api/auth', authRoutes);
app.use('/api/items', itemRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/ai', aiRoutes);
app.use('/api', claimRoutes);
app.use('/api', miscRoutes);
app.use(express.static(path.join(config.root, 'public')));

app.use((req, res) => {
  if (req.path.startsWith('/api')) return res.status(404).json({ message: '接口不存在' });
  res.status(404).send('页面不存在');
});

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  const tooLarge = err.type === 'entity.too.large';
  const status = tooLarge ? 413 : err.status || 500;
  if (status >= 500) console.error('[server error]', err);
  res.status(status).json({
    message: tooLarge ? '上传内容过大，请减少图片数量或压缩图片' : err.message || '服务器内部错误',
  });
});

async function start() {
  await init();
  const os = require('os');
  app.listen(config.port, '0.0.0.0', () => {
    const nets = os.networkInterfaces();
    const lanIPs = [];
    for (const name of Object.keys(nets)) {
      for (const net of nets[name] || []) {
        if (net.family === 'IPv4' && !net.internal) lanIPs.push(net.address);
      }
    }
    console.log('');
    console.log('  🎒 校园失物招领智能平台 · 寻回');
    console.log(`  ➜  本机访问:  http://localhost:${config.port}`);
    for (const ip of lanIPs) {
      console.log(`  ➜  局域网访问: http://${ip}:${config.port}  (同一 WiFi 下的设备)`);
    }
    console.log('  ➜  数据库:    Neon PostgreSQL');
    console.log(`  ➜  AI 能力:   ${config.ai.enabled ? '大模型已启用（' + config.ai.textModel + '）' : '本地算法（未配置 AI_API_KEY）'}`);
    console.log('');
  });
}

if (require.main === module) {
  start().catch((err) => {
    console.error('服务启动失败：', err.message);
    process.exitCode = 1;
  });
}

module.exports = app;
