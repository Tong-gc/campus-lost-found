# 寻回 · 校园失物招领智能平台

面向校园场景的失物招领平台：学生发布寻物启事 / 失物招领，系统用 **AI 图像识别 + 大模型文本分析** 自动识别物品类别与特征标签，并对「失物」与「招领」做语义相似度匹配，主动推荐可能匹配的物品；管理员审核违规内容，并可通过数据看板查看本月丢失高频物品与丢失地点分布。

## 功能一览

| 模块 | 说明 |
| --- | --- |
| 信息发布 / 编辑 / 下架 | 支持寻物启事与失物招领两类；图片最多 5 张；发布后进入待审核；支持编辑、标记已解决、下架、删除 |
| 分类筛选与关键词检索 | 按类型、物品分类、地点、关键词（标题/描述/AI 标签/地点）检索，支持按最新/最早/最多浏览排序与分页 |
| 认领申请流程 | 看到招领可提交认领申请（失物帖则为「提供线索」），发布者确认/驳回，确认后自动标记已解决并通知双方 |
| 管理员审核 | 待审核队列、通过/驳回（必须填写驳回原因）、用户限制、审核日志 |
| AI 智能识别 | 上传照片识别物品类别；从描述中提取特征标签；一键应用到表单 |
| AI 相似度匹配 | 失物与招领之间做相似度打分，给出匹配度百分比与匹配理由（类别/地点/时间/共同特征） |
| 数据可视化看板 | 本月丢失高频物品、丢失地点分布、近 14 天发布趋势、类型构成、找回成功率 |
| 消息通知 | 审核结果、收到申请、申请通过/驳回、其他申请人自动通知 |

## 技术栈

- 后端：Node.js 18+、Express 4、better-sqlite3（本地 SQLite，无需安装数据库服务）
- 鉴权：scrypt 密码哈希 + HMAC-SHA256 自签 Token（Bearer）
- 前端：原生 HTML / CSS / JavaScript 单页应用（hash 路由，无构建步骤），图表用原生 SVG 绘制
- AI：OpenAI 兼容协议（通义千问 / 豆包 / DeepSeek / OpenAI 均可），未配置密钥时自动降级为本地算法

## 快速开始

> 需要 Node.js 18 或更高版本（`node -v` 检查）。

```bash
npm install      # 安装依赖
npm run seed     # 写入演示数据（22 条信息、5 条认领申请）
npm start        # 启动服务
```

打开 http://localhost:3000

| 账号 | 密码 | 角色 |
| --- | --- | --- |
| admin | 123456 | 管理员（张老师） |
| lihao / wangxy / chenmo / zhaolin | 123456 | 学生 |

重置演示数据：`npm run reset`（清空并重新写入）

### 接入真实大模型（可选）

复制 `.env.example` 为 `.env`，填写任一 OpenAI 兼容服务的密钥（以通义千问为例）：

```ini
AI_API_KEY=sk-xxxxxxxx
AI_BASE_URL=https://dashscope.aliyuncs.com/compatible-mode/v1
AI_TEXT_MODEL=qwen-plus
AI_VISION_MODEL=qwen-vl-plus
```

重启后顶栏状态会从「AI 本地算法」变为「AI 大模型已启用」。
**不填也能完整演示**：图像/文本识别降级为关键词词典算法，匹配降级为 TF-IDF 余弦 + 规则加权。

## 目录结构

```
campus-lost-found/
├── server/
│   ├── index.js            # Express 启动、路由挂载、统一错误处理
│   ├── db.js               # SQLite 建表、分类种子、通知/审计工具
│   ├── auth.js             # 密码哈希、Token 签发校验、鉴权中间件
│   ├── serialize.js        # 统一输出结构（按访问者控制联系方式可见性）
│   ├── seed.js             # 演示数据
│   ├── ai/
│   │   ├── provider.js     # 大模型调用 + 自动降级
│   │   ├── local.js        # 中文分词(bigram)、TF-IDF、分类、标签、加权打分
│   │   └── matcher.js      # 候选召回 + 打分排序 + 大模型精排 + 缓存
│   └── routes/             # auth / items / claims / admin / ai / misc
├── public/
│   ├── index.html
│   └── assets/{style.css, app.js}
└── data/                   # 运行时生成：app.db、uploads/
```

## 接口一览

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/api/auth/register`、`/api/auth/login` | 注册 / 登录，返回 token |
| GET | `/api/auth/me` | 当前用户与未读通知数 |
| GET | `/api/meta` | 分类、地点、平台统计、AI 状态 |
| GET | `/api/items` | 列表：`type` `categoryId` `location` `keyword` `sort` `page` `pageSize` |
| GET | `/api/items/mine` | 我发布的（含待审核/已下架） |
| GET/POST | `/api/items`、`/api/items/:id` | 详情 / 发布 |
| PUT | `/api/items/:id` | 编辑（修改后重新进入待审核） |
| POST | `/api/items/:id/offline`、`/resolve` | 下架 / 标记已解决 |
| DELETE | `/api/items/:id` | 删除（发布者或管理员） |
| GET | `/api/items/:id/matches` | AI 匹配推荐（`refresh=1` 强制重算） |
| POST | `/api/items/:id/claims` | 提交认领申请 / 线索 |
| GET | `/api/claims/mine` | 我发出的、我收到的申请 |
| PATCH | `/api/claims/:id` | 确认或驳回申请 |
| GET | `/api/admin/overview`、`/stats`、`/items`、`/users`、`/logs` | 管理后台数据 |
| PATCH | `/api/admin/items/:id/review`、`/api/admin/users/:id` | 审核帖子 / 限制用户 |
| POST | `/api/ai/analyze` | 图片识别 + 文本打标签 |
| GET | `/api/ai/status` | AI 能力状态 |

## 匹配算法说明

1. **召回**：取与当前帖子类型相反、状态为已发布/已解决的候选（最多 300 条）。
2. **本地打分**（`ai/local.js`）：
   - 文本相似度 45%：中文 bigram + 英文/数字 token，TF-IDF 加权余弦
   - 类别一致 20%、地点相近 17%（一致 / 包含 / 同区域）、时间接近 13%（1 天内满分，逐级衰减）
   - 共同特征（颜色等）额外加分
3. **大模型精排**（可选）：把前 10 个候选交给大模型判断「是否同一件物品」，打分后与本地分按 6:4 融合，并生成匹配理由。
4. **缓存**：结果缓存 3 分钟，帖子变更时自动失效。

## 常见问题

- **端口被占用**：在 `.env` 里修改 `PORT`。
- **想换数据库位置**：修改 `.env` 的 `DB_FILE`。
- **发布后列表看不到**：普通学生发布的信息默认为「待审核」，用 admin 账号在「审核后台」通过后才会公开展示（这是审核模块的演示需要）。
- **上传的图片存在哪里**：`data/uploads/`，通过 `/uploads/<文件名>` 访问。
