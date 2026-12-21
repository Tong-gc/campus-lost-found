'use strict';

/**
 * 演示数据初始化
 *   node server/seed.js          # 库里没有数据时才写入
 *   node server/seed.js --reset  # 清空业务数据后重新写入
 */

const { db, notify, init } = require('./db');
const { hashPassword } = require('./auth');
const { nowISO } = require('./util');

const reset = process.argv.includes('--reset');

function daysAgo(days, hour = 10, minute = 20) {
  const d = new Date(Date.now() - days * 86400000);
  d.setHours(hour, minute, 0, 0);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:00`;
}

function dateOnly(days) {
  return daysAgo(days).slice(0, 10);
}

async function main() {
if (!process.env.DATABASE_URL) {
  console.log('未配置 DATABASE_URL，跳过演示数据初始化');
  return;
}
await init();

if (reset) {
  await db.exec('TRUNCATE claims, notifications, audit_logs, items, users RESTART IDENTITY CASCADE');
  console.log('已清空业务数据');
}

const userCount = (await db.prepare('SELECT COUNT(*) AS c FROM users').get()).c;
if (userCount > 0 && !reset) {
  console.log('数据库已有数据，跳过初始化。如需重置请执行：npm run reset');
  return;
}

const categories = new Map(
  (await db.prepare('SELECT id, name FROM categories').all()).map((c) => [c.name, c.id])
);

const password = hashPassword('123456');
const adminPassword = hashPassword(process.env.ADMIN_PASSWORD || '123456');
const insertUser = db.prepare(
  'INSERT INTO users (username, password, name, student_no, phone, role, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
);
const userIds = {};
const users = [
  ['admin', '张老师', 'T2015001', '13800000000', 'admin', 300],
  ['wangxy', '王小雨', '2022310101', '13811110001', 'student', 28],
  ['lihao', '李浩', '2022310102', '13811110002', 'student', 25],
  ['chenmo', '陈默', '2022310103', '13811110003', 'student', 21],
  ['zhaolin', '赵琳', '2022310104', '13811110004', 'student', 18],
];
for (const [username, name, no, phone, role, ago] of users) {
  const passwordHash = role === 'admin' ? adminPassword : password;
  const info = await insertUser.run(username, passwordHash, name, no, phone, role, 'active', daysAgo(ago));
  userIds[username] = info.lastInsertRowid;
}

const INSERT_ITEM_SQL = `INSERT INTO items (user_id, type, title, description, category_id, location, event_time, contact, images, ai_tags, ai_category, status, review_note, reviewed_by, reviewed_at, views, created_at, updated_at)
   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;

/**
 * [类型, 标题, 描述, 分类, 地点, 发生的天数前, 发布者, 状态, 发布时间(天前), 浏览量, 标签, 驳回原因]
 */
const items = [
  [
    'lost',
    '丢失黑色 AirPods Pro 耳机',
    '在图书馆三楼自习区丢失一副黑色 AirPods Pro 无线耳机，透明充电盒上有一道细划痕，耳机套着蓝色硅胶保护套，盒身贴了小猫贴纸。找回必谢！',
    '电子产品',
    '图书馆三楼自习区',
    3,
    'wangxy',
    'approved',
    3,
    126,
    ['耳机', '黑色', '苹果', '蓝色保护套', '图书馆'],
  ],
  [
    'found',
    '图书馆三楼捡到无线耳机一副',
    '图书馆三楼靠窗位置捡到一副白色无线蓝牙耳机，装在半透明充电盒里，盒子外面套着蓝色硅胶保护套，盒身有一张小猫贴纸。请失主描述耳机品牌和划痕位置认领。',
    '电子产品',
    '图书馆',
    3,
    'lihao',
    'approved',
    3,
    98,
    ['耳机', '白色', '蓝牙耳机', '蓝色保护套', '图书馆'],
  ],
  [
    'lost',
    '二食堂丢失蓝色保温杯',
    '中午在第二食堂二楼吃饭，走的时候把一个深蓝色 500ml 保温杯落在桌上，杯身印着校徽，杯盖是黑色的，杯底有个小凹痕。',
    '水杯餐具',
    '第二食堂二楼',
    5,
    'chenmo',
    'approved',
    5,
    64,
    ['保温杯', '蓝色', '500ml', '校徽', '食堂'],
  ],
  [
    'found',
    '第二食堂捡到深蓝色保温杯',
    '收拾餐桌时捡到一个深蓝色保温杯，容量大概 500 毫升，黑色杯盖，杯身有校徽图案，杯底有轻微磕碰。已交到食堂二楼服务台。',
    '水杯餐具',
    '第二食堂',
    4,
    'zhaolin',
    'approved',
    4,
    72,
    ['保温杯', '蓝色', '黑色杯盖', '食堂', '服务台'],
  ],
  [
    'lost',
    '校园一卡通丢失',
    '在体育馆打完球发现校园卡不见了，卡面姓名王小雨，学号 2022 开头，卡套是绿色卡通的，里面还有一张公交卡。',
    '证件卡片',
    '体育馆篮球场',
    2,
    'wangxy',
    'approved',
    2,
    156,
    ['校园卡', '一卡通', '绿色卡套', '体育馆'],
  ],
  [
    'found',
    '体育馆捡到校园一卡通',
    '篮球场边座椅上捡到一张校园卡，卡套是绿色卡通款，卡面姓名王同学，已放在体育馆前台，请携学生证认领。',
    '证件卡片',
    '体育馆',
    2,
    'lihao',
    'approved',
    2,
    141,
    ['校园卡', '绿色卡套', '体育馆', '前台'],
  ],
  [
    'lost',
    '黑色长柄雨伞落在 A 栋教室',
    '周四下午在 A 栋 201 上完课忘拿伞了，一把黑色长柄雨伞，伞柄是木质的，伞骨有一根稍微有点弯，伞面上有学校 logo。',
    '雨具',
    '第一教学楼 A201',
    7,
    'zhaolin',
    'approved',
    7,
    45,
    ['雨伞', '黑色', '长柄', '木质伞柄', '教室'],
  ],
  [
    'found',
    'A 栋 201 捡到黑色雨伞',
    '下课后在 A201 教室后排捡到一把黑色长柄雨伞，木质伞柄，伞面印有校徽，有一根伞骨轻微变形。已交给教学楼值班室。',
    '雨具',
    '第一教学楼',
    6,
    'chenmo',
    'approved',
    6,
    52,
    ['雨伞', '黑色', '木质伞柄', '校徽', '教学楼'],
  ],
  [
    'lost',
    '灰色连帽卫衣丢在篮球场',
    '晚上在篮球场打球把灰色连帽卫衣放在看台上，走的时候忘了。卫衣是 L 码，左胸有很小的白色 logo，帽子抽绳一头断了。',
    '衣物饰品',
    '操场篮球场看台',
    1,
    'lihao',
    'approved',
    1,
    88,
    ['卫衣', '灰色', '连帽', 'L码', '篮球场'],
  ],
  [
    'found',
    '篮球场看台拾到灰色卫衣',
    '清理看台时发现一件灰色连帽卫衣，L 码，左胸位置有白色小 logo，帽绳有一侧断裂，暂无认领，先放在体育部器材室。',
    '衣物饰品',
    '操场',
    1,
    'wangxy',
    'approved',
    1,
    76,
    ['卫衣', '灰色', '连帽', 'L码', '看台'],
  ],
  [
    'lost',
    '黑色双肩包遗落在图书馆',
    '在图书馆一楼自习区复习，走的时候把黑色双肩包落下了，包上有白色反光条，里面有笔记本电脑和一本蓝色的《数据结构》教材。',
    '包袋箱包',
    '图书馆一楼自习区',
    9,
    'chenmo',
    'approved',
    9,
    203,
    ['双肩包', '黑色', '电脑', '教材', '图书馆'],
  ],
  [
    'found',
    '图书馆还书处捡到黑色书包',
    '还书处旁边座位上捡到一个黑色双肩包，侧面有白色反光条，包内有一台笔记本电脑和一本蓝色封面的教材，已交图书馆一楼服务台保管。',
    '包袋箱包',
    '图书馆',
    8,
    'zhaolin',
    'approved',
    8,
    187,
    ['双肩包', '黑色', '反光条', '电脑', '图书馆'],
  ],
  [
    'lost',
    '6 号楼宿舍钥匙丢失',
    '一串宿舍钥匙丢了，一共三把，挂着黄色小熊挂件，钥匙扣上还有一个小门禁卡，可能掉在 6 号楼楼下或者去食堂的路上。',
    '钥匙门禁',
    '学生公寓 6 号楼',
    4,
    'zhaolin',
    'approved',
    4,
    67,
    ['钥匙', '宿舍钥匙', '小熊挂件', '门禁卡', '宿舍'],
  ],
  [
    'found',
    '6 号楼门口捡到一串钥匙',
    '在 6 号楼门禁旁捡到一串钥匙，三把钥匙，挂着黄色小熊挂件和一张门禁卡，已交给宿管阿姨，请失主去值班室领取。',
    '钥匙门禁',
    '学生公寓',
    4,
    'chenmo',
    'approved',
    4,
    71,
    ['钥匙', '小熊挂件', '门禁卡', '宿舍', '宿管'],
  ],
  [
    'lost',
    '《高等数学》教材丢失',
    '周三在 B203 上高数，把教材落在教室抽屉里了，是蓝色封面的同济第七版，书里夹着几张写满公式的草稿纸，扉页写了名字。',
    '书籍文具',
    '第二教学楼 B203',
    6,
    'lihao',
    'approved',
    6,
    39,
    ['教材', '高等数学', '蓝色封面', '草稿纸', '教室'],
  ],
  [
    'found',
    'B203 教室捡到高数课本',
    '打扫 B203 时在抽屉里发现一本蓝色封面《高等数学》，同济第七版，内页夹着公式草稿，扉页有姓名，已放到二教教务办公室。',
    '书籍文具',
    '第二教学楼',
    6,
    'wangxy',
    'approved',
    6,
    43,
    ['教材', '高等数学', '蓝色封面', '教务办公室'],
  ],
  [
    'lost',
    '实验楼丢失一副黑框眼镜',
    '在实验楼三楼做完实验发现眼镜不见了，黑色细框，度数比较高，镜腿内侧贴了一小块透明胶带，眼镜盒是深蓝色的。',
    '衣物饰品',
    '实验楼三楼',
    11,
    'chenmo',
    'approved',
    11,
    58,
    ['眼镜', '黑框', '深蓝眼镜盒', '实验楼'],
  ],
  [
    'found',
    '实验楼捡到黑框眼镜一副',
    '实验楼三楼实验台捡到一副黑框眼镜，镜腿处有透明胶带修补痕迹，装在深蓝色眼镜盒内，请失主到实验楼管理室认领。',
    '衣物饰品',
    '实验楼',
    10,
    'zhaolin',
    'approved',
    10,
    49,
    ['眼镜', '黑框', '深蓝眼镜盒', '管理室'],
  ],
  [
    'lost',
    '丢失一只白色蓝牙耳机',
    '骑车路上掉了一只白色无线耳机，右耳那只，耳机柄上有一点磨损，应该是从校车站到宿舍那段路掉的。',
    '电子产品',
    '从校车站到学生公寓路上',
    0,
    'wangxy',
    'pending',
    0,
    0,
    ['耳机', '白色', '右耳', '校车站'],
  ],
  [
    'found',
    '第一食堂捡到一个红色钱包',
    '一食堂二楼餐桌上捡到一个红色小钱包，里面有少量现金和一张会员卡，没有证件，已交到食堂一楼失物认领处，请失主前往核对。',
    '包袋箱包',
    '第一食堂',
    1,
    'lihao',
    'pending',
    1,
    0,
    ['钱包', '红色', '现金', '食堂'],
  ],
  [
    'found',
    '操场捡到一只运动手表',
    '操场跑道边捡到一只黑色运动手表，表带是硅胶的，屏幕有轻微划痕，暂时由体育部保管，请失主提供手表型号认领。',
    '电子产品',
    '操场',
    2,
    'chenmo',
    'pending',
    2,
    0,
    ['手表', '黑色', '运动手表', '操场'],
  ],
  [
    'lost',
    '雨伞在食堂门口不见了',
    '吃完饭出来发现伞没了，可能是被人拿错了，一把透明伞，伞面有蓝色小云朵图案。',
    '雨具',
    '第一食堂门口',
    13,
    'lihao',
    'rejected',
    13,
    12,
    ['雨伞', '透明', '蓝色图案'],
    '描述信息过少，缺少可辨识特征，请补充伞柄、品牌等细节后重新提交',
  ],
];

const itemIds = {};
await db.transaction(async (tx) => {
  const insertItem = tx.prepare(INSERT_ITEM_SQL);
  for (const [index, row] of items.entries()) {
    const [type, title, description, categoryName, location, eventDays, owner, status, createdDays, views, tags, note] = row;
    const created = daysAgo(createdDays, 8 + (index % 10), (index * 7) % 60);
    const reviewed = status === 'pending' ? null : created;
    const info = await insertItem.run(
      userIds[owner],
      type,
      title,
      description,
      categories.get(categoryName),
      location,
      dateOnly(eventDays),
      '请通过平台私信联系',
      '[]',
      JSON.stringify(tags),
      categoryName,
      status,
      note || '',
      status === 'pending' ? null : userIds.admin,
      reviewed,
      views,
      created,
      created
    );
    itemIds[index] = info.lastInsertRowid;
    itemIds[title] = info.lastInsertRowid;
  }
});

async function insertClaim(itemIndex, applicant, message, status, createdDays, extra = {}) {
  const info = await db
    .prepare(
      `INSERT INTO claims (item_id, applicant_id, message, contact, proofs, status, handler_id, handled_at, reject_reason, created_at)
       VALUES (?, ?, ?, ?, '[]', ?, ?, ?, ?, ?)`
    )
    .run(
      itemIds[itemIndex],
      userIds[applicant],
      message,
      extra.contact || '手机号见个人资料',
      status,
      extra.handler || null,
      status === 'pending' ? null : daysAgo(createdDays - 1),
      extra.reason || '',
      daysAgo(createdDays, 15, 30)
    );
  return info.lastInsertRowid;
}

await insertClaim(3, 'chenmo', '杯子是不是底部有个小凹痕？我的保温杯是深蓝色 500ml，黑色杯盖，上面印着校徽，可以带上购买记录来核对。', 'pending', 3);
await insertClaim(5, 'wangxy', '这张卡是我的，姓王，卡套是绿色卡通款，里面还有一张公交卡，我可以提供学号核验。', 'pending', 2);
await insertClaim(1, 'wangxy', '耳机是我的黑色 AirPods Pro，充电盒有一道划痕，套了蓝色硅胶套，还贴了小猫贴纸，想当面确认一下。', 'pending', 2);
await insertClaim(13, 'zhaolin', '钥匙是我的，黄色小熊挂件是上学期买的，钥匙扣上还有 6 号楼门禁卡，谢谢！', 'approved', 3, {
  handler: userIds.chenmo,
  contact: '13811110004',
});
await insertClaim(7, 'wangxy', '我丢的是一把黑色长柄伞，木柄，有一根伞骨弯了，想确认一下是不是这把。', 'rejected', 5, {
  handler: userIds.chenmo,
  reason: '伞柄颜色与描述不符，暂未确认，请补充照片后再申请',
});

await db.prepare("UPDATE items SET status = 'resolved' WHERE id = ?").run(itemIds[13]);

// 通知
await db.prepare(
  `INSERT INTO notifications (user_id, type, title, content, ref_type, ref_id, is_read, created_at)
   VALUES (?, 'system', '欢迎使用寻回平台', '发布信息后管理员会尽快审核；上传物品照片可获得 AI 自动识别与智能匹配推荐。', '', NULL, 0, ?)`
).run(userIds.wangxy, daysAgo(20));

await notify(userIds.zhaolin, {
  type: 'claim',
  title: '收到新的认领申请',
  content: '陈默 对「第二食堂捡到深蓝色保温杯」提交了认领申请，请及时处理',
  refType: 'item',
  refId: itemIds[3],
});
await notify(userIds.lihao, {
  type: 'claim',
  title: '收到新的认领申请',
  content: '王小雨 对「图书馆三楼捡到无线耳机一副」提交了认领申请，请及时处理',
  refType: 'item',
  refId: itemIds[1],
});
await db.prepare('UPDATE notifications SET created_at = ? WHERE id > 0 AND created_at IS NULL').run(nowISO());

console.log('演示数据初始化完成');
console.log(process.env.ADMIN_PASSWORD
  ? '  管理员：admin / 密码来自 ADMIN_PASSWORD 环境变量（张老师）'
  : '  管理员：admin / 123456（张老师）');
console.log('  学生：wangxy、lihao、chenmo、zhaolin / 123456');
console.log(`  信息 ${items.length} 条，认领申请 5 条`);
}

if (require.main === module) {
  main()
    .catch((err) => {
      console.error('数据初始化失败：', err);
      process.exitCode = 1;
    })
    .finally(() => db.close());
}

module.exports = main;
