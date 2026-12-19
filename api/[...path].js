'use strict';

// Vercel 捕获全部 /api/* 请求，并交给现有 Express 路由处理。
module.exports = require('../server');
