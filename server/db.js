'use strict';

const { Pool, types } = require('pg');
const config = require('./env');
const { nowISO } = require('./util');

// PostgreSQL 的 COUNT 和 BIGSERIAL 默认返回字符串，统一转成前端需要的数字。
types.setTypeParser(20, (value) => Number(value));

const CATEGORIES = [
  { name: '证件卡片', icon: '🪪', keywords: '身份证,学生卡,校园卡,一卡通,饭卡,银行卡,证件,护照,借书证,社保卡,校园码' },
  { name: '电子产品', icon: '📱', keywords: '手机,耳机,airpods,充电宝,电脑,笔记本,ipad,平板,u盘,鼠标,键盘,充电器,数据线,相机,手表,手环,音箱,电子' },
  { name: '钥匙门禁', icon: '🔑', keywords: '钥匙,钥匙串,车钥匙,宿舍钥匙,门禁,门卡,遥控器' },
  { name: '书籍文具', icon: '📚', keywords: '书,课本,教材,笔记,资料,试卷,笔,文具,文件夹,词典,习题,草稿纸' },
  { name: '衣物饰品', icon: '👕', keywords: '外套,卫衣,衣服,围巾,帽子,手套,眼镜,项链,戒指,耳环,发卡,丝巾,鞋,袜子' },
  { name: '包袋箱包', icon: '🎒', keywords: '书包,背包,手提包,钱包,卡包,帆布包,行李箱,袋子,挎包,双肩包' },
  { name: '水杯餐具', icon: '🥤', keywords: '水杯,保温杯,杯子,饭盒,餐具,勺子,碗,吸管杯,咖啡杯' },
  { name: '运动器材', icon: '🏀', keywords: '篮球,足球,羽毛球,球拍,护腕,跳绳,滑板,自行车,水壶,瑜伽垫,哑铃,网球' },
  { name: '雨具', icon: '☂️', keywords: '雨伞,伞,雨衣,雨鞋' },
  { name: '其他', icon: '📦', keywords: '其他' },
];

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id BIGSERIAL PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  password TEXT NOT NULL,
  name TEXT NOT NULL,
  student_no TEXT DEFAULT '',
  phone TEXT DEFAULT '',
  avatar TEXT DEFAULT '',
  role TEXT NOT NULL DEFAULT 'student',
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS categories (
  id BIGSERIAL PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  icon TEXT DEFAULT '',
  keywords TEXT DEFAULT '',
  sort INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS items (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id),
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT DEFAULT '',
  category_id BIGINT,
  location TEXT DEFAULT '',
  event_time TEXT DEFAULT '',
  contact TEXT DEFAULT '',
  images TEXT DEFAULT '[]',
  ai_tags TEXT DEFAULT '[]',
  ai_category TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',
  review_note TEXT DEFAULT '',
  reviewed_by BIGINT,
  reviewed_at TEXT,
  views INTEGER DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_items_status ON items(status);
CREATE INDEX IF NOT EXISTS idx_items_type ON items(type);
CREATE INDEX IF NOT EXISTS idx_items_user ON items(user_id);
CREATE INDEX IF NOT EXISTS idx_items_created ON items(created_at);

CREATE TABLE IF NOT EXISTS claims (
  id BIGSERIAL PRIMARY KEY,
  item_id BIGINT NOT NULL REFERENCES items(id),
  applicant_id BIGINT NOT NULL REFERENCES users(id),
  message TEXT NOT NULL,
  contact TEXT DEFAULT '',
  proofs TEXT DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'pending',
  handler_id BIGINT,
  handled_at TEXT,
  reject_reason TEXT DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_claims_item ON claims(item_id);
CREATE INDEX IF NOT EXISTS idx_claims_applicant ON claims(applicant_id);

CREATE TABLE IF NOT EXISTS notifications (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL,
  type TEXT NOT NULL DEFAULT 'system',
  title TEXT NOT NULL,
  content TEXT DEFAULT '',
  ref_type TEXT DEFAULT '',
  ref_id BIGINT,
  is_read INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id);

CREATE TABLE IF NOT EXISTS audit_logs (
  id BIGSERIAL PRIMARY KEY,
  admin_id BIGINT,
  action TEXT NOT NULL,
  target_type TEXT DEFAULT '',
  target_id BIGINT,
  detail TEXT DEFAULT '',
  created_at TEXT NOT NULL
);
`;

let pool;
let initPromise;

function getPool() {
  if (!config.databaseUrl) {
    throw new Error('未配置 DATABASE_URL，请先在 Neon 创建数据库并配置连接地址');
  }
  if (!pool) {
    pool = new Pool({
      connectionString: config.databaseUrl,
      ssl: /localhost|127\.0\.0\.1/.test(config.databaseUrl)
        ? false
        : { rejectUnauthorized: false },
      max: 1,
      idleTimeoutMillis: 10000,
      connectionTimeoutMillis: 15000,
    });
  }
  return pool;
}

// 路由沿用“?”占位符，这里统一转换为 PostgreSQL 的 $1、$2 格式。
function toPostgres(sql) {
  let index = 0;
  return sql.replace(/\?/g, () => `$${++index}`);
}

async function initialize() {
  const client = await getPool().connect();
  let locked = false;
  try {
    // 多个 Serverless 实例同时冷启动时，串行执行建表和分类初始化。
    await client.query('SELECT pg_advisory_lock($1)', [84622107]);
    locked = true;
    await client.query(SCHEMA);
    const values = [];
    const params = [];
    CATEGORIES.forEach((category, index) => {
      const offset = index * 4;
      values.push(`($${offset + 1}, $${offset + 2}, $${offset + 3}, $${offset + 4})`);
      params.push(category.name, category.icon, category.keywords, index + 1);
    });
    await client.query(
      `INSERT INTO categories (name, icon, keywords, sort) VALUES ${values.join(',')}
       ON CONFLICT (name) DO NOTHING`,
      params
    );
  } finally {
    if (locked) await client.query('SELECT pg_advisory_unlock($1)', [84622107]);
    client.release();
  }
}

function init() {
  if (!initPromise) {
    initPromise = initialize().catch((err) => {
      initPromise = null;
      throw err;
    });
  }
  return initPromise;
}

async function get(sql, params = [], client = null, skipInit = false) {
  if (!skipInit) await init();
  const result = await (client || getPool()).query(toPostgres(sql), params);
  return result.rows[0];
}

async function all(sql, params = [], client = null, skipInit = false) {
  if (!skipInit) await init();
  const result = await (client || getPool()).query(toPostgres(sql), params);
  return result.rows;
}

async function run(sql, params = [], client = null, skipInit = false) {
  if (!skipInit) await init();
  let text = toPostgres(sql);
  if (/^\s*INSERT\s/i.test(text) && !/\bRETURNING\b/i.test(text)) {
    text = `${text.trim().replace(/;+$/, '')} RETURNING id`;
  }
  const result = await (client || getPool()).query(text, params);
  return {
    changes: result.rowCount,
    lastInsertRowid: result.rows[0] ? result.rows[0].id : undefined,
  };
}

function prepare(sql, client = null, skipInit = false) {
  return {
    get: (...params) => get(sql, params, client, skipInit),
    all: (...params) => all(sql, params, client, skipInit),
    run: (...params) => run(sql, params, client, skipInit),
  };
}

async function exec(sql) {
  await init();
  return getPool().query(sql);
}

async function transaction(callback) {
  await init();
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const tx = {
      prepare: (sql) => prepare(sql, client, true),
      exec: (sql) => client.query(sql),
    };
    const result = await callback(tx);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

const db = {
  prepare: (sql) => prepare(sql),
  exec,
  transaction,
  async close() {
    if (pool) await pool.end();
    pool = null;
  },
};

async function getCategoryMap() {
  const rows = await db.prepare('SELECT * FROM categories ORDER BY sort').all();
  const byId = new Map();
  const byName = new Map();
  for (const row of rows) {
    byId.set(row.id, row);
    byName.set(row.name, row);
  }
  return { rows, byId, byName };
}

async function notify(userId, { type = 'system', title, content = '', refType = '', refId = null }) {
  await db.prepare(
    'INSERT INTO notifications (user_id, type, title, content, ref_type, ref_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(userId, type, title, content, refType, refId, nowISO());
}

async function audit(adminId, action, targetType, targetId, detail = '') {
  await db.prepare(
    'INSERT INTO audit_logs (admin_id, action, target_type, target_id, detail, created_at) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(adminId, action, targetType, targetId, detail, nowISO());
}

module.exports = { db, CATEGORIES, getCategoryMap, notify, audit, init };
