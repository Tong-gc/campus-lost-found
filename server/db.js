'use strict';

const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const config = require('./env');
const { nowISO } = require('./util');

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

fs.mkdirSync(path.dirname(config.dbFile), { recursive: true });

const db = new Database(config.dbFile);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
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
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  icon TEXT DEFAULT '',
  keywords TEXT DEFAULT '',
  sort INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT DEFAULT '',
  category_id INTEGER,
  location TEXT DEFAULT '',
  event_time TEXT DEFAULT '',
  contact TEXT DEFAULT '',
  images TEXT DEFAULT '[]',
  ai_tags TEXT DEFAULT '[]',
  ai_category TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',
  review_note TEXT DEFAULT '',
  reviewed_by INTEGER,
  reviewed_at TEXT,
  views INTEGER DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE INDEX IF NOT EXISTS idx_items_status ON items(status);
CREATE INDEX IF NOT EXISTS idx_items_type ON items(type);
CREATE INDEX IF NOT EXISTS idx_items_user ON items(user_id);
CREATE INDEX IF NOT EXISTS idx_items_created ON items(created_at);

CREATE TABLE IF NOT EXISTS claims (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id INTEGER NOT NULL,
  applicant_id INTEGER NOT NULL,
  message TEXT NOT NULL,
  contact TEXT DEFAULT '',
  proofs TEXT DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'pending',
  handler_id INTEGER,
  handled_at TEXT,
  reject_reason TEXT DEFAULT '',
  created_at TEXT NOT NULL,
  FOREIGN KEY (item_id) REFERENCES items(id),
  FOREIGN KEY (applicant_id) REFERENCES users(id)
);

CREATE INDEX IF NOT EXISTS idx_claims_item ON claims(item_id);
CREATE INDEX IF NOT EXISTS idx_claims_applicant ON claims(applicant_id);

CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  type TEXT NOT NULL DEFAULT 'system',
  title TEXT NOT NULL,
  content TEXT DEFAULT '',
  ref_type TEXT DEFAULT '',
  ref_id INTEGER,
  is_read INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id);

CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  admin_id INTEGER,
  action TEXT NOT NULL,
  target_type TEXT DEFAULT '',
  target_id INTEGER,
  detail TEXT DEFAULT '',
  created_at TEXT NOT NULL
);
`);

function seedCategories() {
  const count = db.prepare('SELECT COUNT(*) AS c FROM categories').get().c;
  if (count > 0) return;
  const insert = db.prepare(
    'INSERT INTO categories (name, icon, keywords, sort) VALUES (?, ?, ?, ?)'
  );
  const tx = db.transaction(() => {
    CATEGORIES.forEach((c, i) => insert.run(c.name, c.icon, c.keywords, i + 1));
  });
  tx();
}
seedCategories();

function getCategoryMap() {
  const rows = db.prepare('SELECT * FROM categories ORDER BY sort').all();
  const byId = new Map();
  const byName = new Map();
  for (const row of rows) {
    byId.set(row.id, row);
    byName.set(row.name, row);
  }
  return { rows, byId, byName };
}

function notify(userId, { type = 'system', title, content = '', refType = '', refId = null }) {
  db.prepare(
    'INSERT INTO notifications (user_id, type, title, content, ref_type, ref_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(userId, type, title, content, refType, refId, nowISO());
}

function audit(adminId, action, targetType, targetId, detail = '') {
  db.prepare(
    'INSERT INTO audit_logs (admin_id, action, target_type, target_id, detail, created_at) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(adminId, action, targetType, targetId, detail, nowISO());
}

module.exports = { db, CATEGORIES, getCategoryMap, notify, audit };
