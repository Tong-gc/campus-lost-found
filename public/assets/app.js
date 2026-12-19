/* 寻回 · 校园失物招领智能平台 —— 前端单页应用（原生 JS，无构建步骤） */
(function () {
  'use strict';

  var API_BASE_URL = String((window.APP_CONFIG || {}).API_BASE_URL || '').replace(/\/+$/, '');
  var app = document.getElementById('app');
  var state = {
    token: localStorage.getItem('qf_token') || '',
    user: null,
    meta: null,
    unread: 0,
    query: { type: '', categoryId: 0, location: '', keyword: '', sort: 'latest', page: 1, pageSize: 12 },
    items: [],
    total: 0,
    loading: false,
    publishImages: [],
    publishTags: [],
    mineTab: 'posts',
    adminTab: 'review'
  };

  /* ---------------- 工具 ---------------- */
  function esc(value) {
    return String(value === null || value === undefined ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function qs(sel, root) { return (root || document).querySelector(sel); }
  function qsa(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  function imageUrl(src) {
    if (typeof src === 'string' && src.indexOf('/uploads/') === 0) return API_BASE_URL + src;
    return src || '';
  }

  function relTime(value) {
    if (!value) return '';
    var t = Date.parse(String(value).replace(' ', 'T'));
    if (isNaN(t)) return value;
    var diff = Date.now() - t;
    var min = Math.floor(diff / 60000);
    if (min < 1) return '刚刚';
    if (min < 60) return min + ' 分钟前';
    var hour = Math.floor(min / 60);
    if (hour < 24) return hour + ' 小时前';
    var day = Math.floor(hour / 24);
    if (day < 30) return day + ' 天前';
    return String(value).slice(0, 10);
  }

  function toast(message, type) {
    var root = document.getElementById('toast-root');
    var el = document.createElement('div');
    el.className = 'toast ' + (type || '');
    el.textContent = message;
    root.appendChild(el);
    setTimeout(function () {
      el.style.transition = 'opacity .25s, transform .25s';
      el.style.opacity = '0';
      el.style.transform = 'translateX(16px)';
      setTimeout(function () { el.remove(); }, 260);
    }, 2600);
  }

  function api(path, options) {
    options = options || {};
    var headers = { 'Content-Type': 'application/json' };
    if (options.auth !== false && state.token) headers.Authorization = 'Bearer ' + state.token;
    return fetch(API_BASE_URL + path, {
      method: options.method || 'GET',
      headers: headers,
      body: options.body ? JSON.stringify(options.body) : undefined
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (!res.ok) {
          var err = new Error(data.message || '请求失败（' + res.status + '）');
          err.status = res.status;
          throw err;
        }
        return data;
      });
    });
  }

  /* ---------------- 登录状态 ---------------- */
  function loadMe() {
    if (!state.token) return Promise.resolve();
    return api('/api/auth/me').then(function (d) {
      state.user = d.user;
      state.unread = d.unread || 0;
    }).catch(function () {
      state.token = '';
      state.user = null;
      localStorage.removeItem('qf_token');
    });
  }

  function setNav(name) {
    qsa('#nav a').forEach(function (a) {
      a.classList.toggle('active', a.getAttribute('data-nav') === name);
    });
  }

  function renderUserArea() {
    var area = document.getElementById('user-area');
    var adminNav = document.getElementById('nav-admin');
    if (state.user) {
      adminNav.hidden = state.user.role !== 'admin';
      var initial = (state.user.name || 'X').slice(0, 1);
      area.innerHTML =
        '<div class="user-menu">' +
        '<button class="user-btn" id="user-btn"><span class="avatar">' + esc(initial) + '</span>' +
        esc(state.user.name) + (state.user.role === 'admin' ? ' · 管理员' : '') + '</button>' +
        '<div class="user-drop" id="user-drop">' +
        '<div class="drop-head"><strong>' + esc(state.user.name) + '</strong><span>' + esc(state.user.username) + '</span></div>' +
        '<a href="#/mine">我的发布 / 申请</a>' +
        '<a href="#/publish">发布新信息</a>' +
        (state.user.role === 'admin' ? '<a href="#/admin">审核后台</a>' : '') +
        '<button id="logout-btn">退出登录</button>' +
        '</div></div>';
      qs('#user-btn').addEventListener('click', function (e) {
        e.stopPropagation();
        qs('#user-drop').classList.toggle('open');
      });
      qs('#logout-btn').addEventListener('click', function () {
        state.token = '';
        state.user = null;
        localStorage.removeItem('qf_token');
        renderUserArea();
        toast('已退出登录');
        router();
      });
    } else {
      adminNav.hidden = true;
      area.innerHTML = '<button class="btn btn-primary btn-sm" id="login-btn">登录 / 注册</button>';
      qs('#login-btn').addEventListener('click', function () { openAuth('login'); });
    }
  }

  document.addEventListener('click', function () {
    var drop = qs('#user-drop');
    if (drop) drop.classList.remove('open');
  });

  /* ---------------- 弹窗 ---------------- */
  function closeModal() {
    document.getElementById('modal-root').innerHTML = '';
  }

  function openModal(html, wide) {
    var root = document.getElementById('modal-root');
    root.innerHTML =
      '<div class="modal-mask" id="modal-mask"><div class="modal' + (wide ? ' wide' : '') + '">' + html + '</div></div>';
    qs('#modal-mask').addEventListener('click', function (e) {
      if (e.target.id === 'modal-mask') closeModal();
    });
    qsa('[data-close]', root).forEach(function (b) { b.addEventListener('click', closeModal); });
    return root;
  }

  function openAuth(mode) {
    var isReg = mode === 'register';
    openModal(
      '<div class="modal-head"><h3 id="auth-title">' + (isReg ? '注册账号' : '登录') + '</h3>' +
      '<button class="modal-close" data-close>×</button></div>' +
      '<div class="modal-body">' +
      '<div class="auth-tabs"><button data-mode="login" class="' + (isReg ? '' : 'active') + '">登录</button>' +
      '<button data-mode="register" class="' + (isReg ? 'active' : '') + '">注册</button></div>' +
      '<div class="field"><label>账号</label><input class="input" id="auth-username" placeholder="学号或自定义账号" autocomplete="username"></div>' +
      '<div class="field" id="auth-name-field" ' + (isReg ? '' : 'hidden') + '><label>昵称</label><input class="input" id="auth-name" placeholder="例如：王小雨"></div>' +
      '<div class="field"><label>密码</label><input class="input" id="auth-password" type="password" placeholder="至少 6 位" autocomplete="current-password"></div>' +
      '<button class="btn btn-primary btn-block" id="auth-submit">' + (isReg ? '注册并登录' : '登录') + '</button>' +
      '<div class="auth-hint">演示账号：admin / 123456（管理员）<br>lihao / 123456（学生）</div>' +
      '</div>'
    );
    qsa('.auth-tabs button').forEach(function (b) {
      b.addEventListener('click', function () { openAuth(b.getAttribute('data-mode')); });
    });
    var submit = qs('#auth-submit');
    function doSubmit() {
      var username = qs('#auth-username').value.trim();
      var password = qs('#auth-password').value;
      var nameEl = qs('#auth-name');
      var name = nameEl ? nameEl.value.trim() : '';
      if (!username || !password) return toast('请填写账号和密码', 'error');
      submit.disabled = true;
      var path = isReg ? '/api/auth/register' : '/api/auth/login';
      var body = isReg ? { username: username, password: password, name: name || username } : { username: username, password: password };
      api(path, { method: 'POST', body: body, auth: false })
        .then(function (d) {
          state.token = d.token;
          state.user = d.user;
          localStorage.setItem('qf_token', d.token);
          closeModal();
          renderUserArea();
          toast(isReg ? '注册成功，欢迎加入寻回' : '登录成功', 'ok');
          router();
        })
        .catch(function (e) {
          toast(e.message, 'error');
        })
        .then(function () { submit.disabled = false; });
    }
    submit.addEventListener('click', doSubmit);
    qs('#auth-password').addEventListener('keydown', function (e) { if (e.key === 'Enter') doSubmit(); });
  }

  /* ---------------- 卡片 ---------------- */
  function statusPill(status) {
    var map = {
      pending: ['st-pending', '待审核'],
      approved: ['st-approved', '已发布'],
      rejected: ['st-rejected', '未通过'],
      resolved: ['st-resolved', '已解决'],
      offline: ['st-offline', '已下架']
    };
    var v = map[status];
    return v ? '<span class="status-pill ' + v[0] + '">' + v[1] + '</span>' : '';
  }

  function cardHTML(item) {
    var cover = item.images && item.images[0]
      ? '<img src="' + esc(imageUrl(item.images[0])) + '" alt="' + esc(item.title) + '" loading="lazy">'
      : '<span>' + esc((item.category && item.category.icon) || '📦') + '</span>';
    var typeBadge = item.type === 'lost'
      ? '<span class="badge badge-lost">寻物启事</span>'
      : '<span class="badge badge-found">失物招领</span>';
    return '' +
      '<article class="card" data-id="' + item.id + '">' +
      '<div class="card-media">' + cover + typeBadge +
      (item.status === 'resolved' ? '<span class="match-badge">已找到</span>' : '') +
      '</div>' +
      '<div class="card-body">' +
      '<h3 class="card-title">' + esc(item.title) + '</h3>' +
      '<p class="card-desc">' + esc(item.description) + '</p>' +
      '<div class="card-meta">' +
      '<span>📍 ' + esc(item.location) + '</span>' +
      '<span>🏷 ' + esc((item.category && item.category.name) || '未分类') + '</span>' +
      '</div>' +
      '<div class="card-foot"><span>' + esc(item.publisher.name) + ' · ' + relTime(item.createdAt) + '</span>' +
      '<span>' + (item.claimCount ? item.claimCount + ' 人申请' : item.views + ' 次浏览') + '</span></div>' +
      '</div></article>';
  }

  function bindCards() {
    qsa('.card').forEach(function (el) {
      el.addEventListener('click', function () {
        location.hash = '#/item/' + el.getAttribute('data-id');
      });
    });
  }

  /* ---------------- 首页 / 失物墙 ---------------- */
  function renderList() {
    setNav('list');
    var meta = state.meta || { categories: [], locations: [], stats: { total: 0, resolved: 0, today: 0 } };
    var q = state.query;
    var chips = '<button class="chip' + (q.categoryId === 0 ? ' active' : '') + '" data-cat="0">全部分类</button>' +
      (meta.categories || []).map(function (c) {
        return '<button class="chip' + (q.categoryId === c.id ? ' active' : '') + '" data-cat="' + c.id + '">' +
          esc(c.icon) + ' ' + esc(c.name) + '</button>';
      }).join('');

    app.innerHTML =
      '<section class="hero"><div class="hero-content">' +
      '<h1>丢了东西别着急，让 <em>AI</em> 帮你找回来</h1>' +
      '<p class="hero-sub">发布失物与招领信息，系统自动识别物品类别、提取特征标签，并在失物与招领之间做语义相似度匹配，第一时间推荐可能匹配的物品。</p>' +
      '<div class="hero-search"><input id="hero-keyword" placeholder="搜索物品名称、特征关键词，例如：蓝色保温杯、AirPods、校园卡" value="' + esc(q.keyword) + '">' +
      '<button class="btn btn-primary" id="hero-search-btn">搜索</button></div>' +
      '<div class="hero-stats">' +
      '<div class="stat"><b>' + (meta.stats.total || 0) + '</b><span>在库信息</span></div>' +
      '<div class="stat"><b>' + (meta.stats.resolved || 0) + '</b><span>已成功找回</span></div>' +
      '<div class="stat"><b>' + (meta.stats.today || 0) + '</b><span>今日新增</span></div>' +
      '<div class="stat"><b>' + (meta.ai && meta.ai.label ? meta.ai.label : '本地算法') + '</b><span>识别引擎</span></div>' +
      '</div></div></section>' +

      '<div class="filters">' +
      '<div class="seg" id="type-seg">' +
      '<button data-type="" class="' + (q.type === '' ? 'active' : '') + '">全部</button>' +
      '<button data-type="lost" class="' + (q.type === 'lost' ? 'active' : '') + '">寻物启事</button>' +
      '<button data-type="found" class="' + (q.type === 'found' ? 'active' : '') + '">失物招领</button>' +
      '</div>' +
      '<select class="select" id="loc-select"><option value="">全部地点</option>' +
      (meta.locations || []).map(function (l) {
        return '<option value="' + esc(l) + '"' + (q.location === l ? ' selected' : '') + '>' + esc(l) + '</option>';
      }).join('') + '</select>' +
      '<select class="select" id="sort-select">' +
      '<option value="latest"' + (q.sort === 'latest' ? ' selected' : '') + '>最新发布</option>' +
      '<option value="hot"' + (q.sort === 'hot' ? ' selected' : '') + '>最多浏览</option>' +
      '<option value="oldest"' + (q.sort === 'oldest' ? ' selected' : '') + '>最早发布</option>' +
      '</select>' +
      '<div class="chips" id="cat-chips" style="flex:1; justify-content:flex-end">' + chips + '</div>' +
      '</div>' +

      '<div id="list-wrap"><div class="grid">' +
      new Array(6).join('<div class="skeleton" style="height:290px"></div>') +
      '</div></div>';

    qs('#hero-search-btn').addEventListener('click', function () {
      state.query.keyword = qs('#hero-keyword').value.trim();
      state.query.page = 1;
      loadList(true);
    });
    qs('#hero-keyword').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') qs('#hero-search-btn').click();
    });
    qsa('#type-seg button').forEach(function (b) {
      b.addEventListener('click', function () {
        qsa('#type-seg button').forEach(function (x) { x.classList.remove('active'); });
        b.classList.add('active');
        state.query.type = b.getAttribute('data-type');
        state.query.page = 1;
        loadList(true);
      });
    });
    qs('#loc-select').addEventListener('change', function () {
      state.query.location = this.value;
      state.query.page = 1;
      loadList(true);
    });
    qs('#sort-select').addEventListener('change', function () {
      state.query.sort = this.value;
      state.query.page = 1;
      loadList(true);
    });
    qsa('#cat-chips .chip').forEach(function (c) {
      c.addEventListener('click', function () {
        qsa('#cat-chips .chip').forEach(function (x) { x.classList.remove('active'); });
        c.classList.add('active');
        state.query.categoryId = Number(c.getAttribute('data-cat'));
        state.query.page = 1;
        loadList(true);
      });
    });

    loadList(true);
  }

  function loadList(reset) {
    if (state.loading) return;
    state.loading = true;
    if (reset) state.query.page = 1;
    var q = state.query;
    var params = new URLSearchParams();
    if (q.type) params.set('type', q.type);
    if (q.categoryId) params.set('categoryId', String(q.categoryId));
    if (q.location) params.set('location', q.location);
    if (q.keyword) params.set('keyword', q.keyword);
    params.set('sort', q.sort);
    params.set('page', String(q.page));
    params.set('pageSize', String(q.pageSize));

    api('/api/items?' + params.toString(), { auth: Boolean(state.token) })
      .then(function (d) {
        state.items = reset ? d.list : state.items.concat(d.list);
        state.total = d.total;
        var wrap = qs('#list-wrap');
        if (!wrap) return;
        if (!state.items.length) {
          wrap.innerHTML = '<div class="empty"><div class="empty-icon">🔍</div><h3>没有找到相关信息</h3>' +
            '<p>换个关键词或分类试试，也可以先发布一条信息</p>' +
            '<div style="margin-top:14px"><a class="btn btn-primary" href="#/publish">发布信息</a></div></div>';
          return;
        }
        wrap.innerHTML = '<div class="grid">' + state.items.map(cardHTML).join('') + '</div>' +
          (state.items.length < state.total
            ? '<div class="center-tip"><button class="btn btn-outline" id="load-more">加载更多（还有 ' + (state.total - state.items.length) + ' 条）</button></div>'
            : '<div class="center-tip">已经到底啦 · 共 ' + state.total + ' 条信息</div>');
        bindCards();
        var more = qs('#load-more');
        if (more) {
          more.addEventListener('click', function () {
            state.query.page += 1;
            loadList(false);
          });
        }
      })
      .catch(function (e) { toast(e.message, 'error'); })
      .then(function () { state.loading = false; });
  }

  /* ---------------- 发布 ---------------- */
  function renderPublish() {
    setNav('publish');
    if (!state.user) {
      app.innerHTML = '<div class="panel" style="max-width:520px;margin:40px auto;text-align:center;padding:40px">' +
        '<div style="font-size:40px;margin-bottom:12px">🔐</div>' +
        '<h2 style="font-size:18px;margin-bottom:8px">登录后即可发布信息</h2>' +
        '<p style="color:var(--ink-3);font-size:13px;margin-bottom:20px">发布寻物启事或失物招领，AI 会自动识别物品并推荐可能匹配的信息</p>' +
        '<button class="btn btn-primary" id="go-login">立即登录</button></div>';
      qs('#go-login').addEventListener('click', function () { openAuth('login'); });
      return;
    }

    state.publishImages = [];
    state.publishTags = [];
    var meta = state.meta || { categories: [], locations: [] };
    var today = new Date().toISOString().slice(0, 10);

    app.innerHTML =
      '<div class="page-head"><div><h2>发布信息</h2><p>填写物品信息，AI 可自动识别类别与特征标签，帮助更快匹配</p></div></div>' +
      '<div class="publish-layout">' +
      '<div class="panel">' +
      '<div class="field"><label>信息类型<span class="req">*</span></label>' +
      '<div class="seg" id="pub-type" style="width:100%">' +
      '<button data-type="lost" class="active" style="flex:1">我丢了东西 · 寻物启事</button>' +
      '<button data-type="found" style="flex:1">我捡到东西 · 失物招领</button></div></div>' +
      '<div class="field"><label>物品名称<span class="req">*</span></label>' +
      '<input class="input" id="pub-title" placeholder="例如：黑色 AirPods Pro 耳机"></div>' +
      '<div class="field"><label>详细描述<span class="req">*</span></label>' +
      '<textarea class="textarea" id="pub-desc" placeholder="描述物品颜色、品牌、外观特征、内部物品、丢失/拾取的具体经过等，描述越详细越容易被匹配"></textarea>' +
      '<div class="hint">AI 会从描述中提取特征标签用于相似度匹配</div></div>' +
      '<div class="row-2">' +
      '<div class="field"><label>物品分类<span class="req">*</span></label><select class="select" id="pub-category">' +
      '<option value="">请选择分类</option>' +
      meta.categories.map(function (c) { return '<option value="' + c.id + '">' + esc(c.icon + ' ' + c.name) + '</option>'; }).join('') +
      '</select></div>' +
      '<div class="field"><label>日期<span class="req">*</span></label><input class="input" type="date" id="pub-time" value="' + today + '"></div>' +
      '</div>' +
      '<div class="field"><label>地点<span class="req">*</span></label>' +
      '<input class="input" id="pub-location" list="loc-options" placeholder="例如：图书馆三楼自习区">' +
      '<datalist id="loc-options">' + (meta.locations || []).map(function (l) { return '<option value="' + esc(l) + '">'; }).join('') + '</datalist></div>' +
      '<div class="field"><label>联系方式</label>' +
      '<input class="input" id="pub-contact" placeholder="手机号 / 微信，仅对确认认领的同学可见"></div>' +
      '<div class="field"><label>物品照片</label>' +
      '<div class="upload-grid" id="upload-grid"><div class="upload-box" id="upload-box"><span><span class="plus">+</span><br>上传照片</span></div></div>' +
      '<div class="hint">最多 5 张。上传后 AI 会自动识别物品类别与特征，自动填充右侧信息</div>' +
      '<input type="file" id="file-input" accept="image/*" multiple hidden></div>' +
      '<div class="field" id="tag-field" hidden><label>特征标签</label><div class="tag-list" id="pub-tags"></div></div>' +
      '<div style="display:flex;gap:10px;margin-top:22px">' +
      '<button class="btn btn-primary" id="pub-submit" style="flex:1">提交发布</button>' +
      '<button class="btn btn-ghost" id="pub-ai">AI 分析描述</button></div>' +
      '</div>' +

      '<div class="ai-panel">' +
      '<div class="ai-head"><span class="dot"></span><h4>AI 智能识别</h4>' +
      '<span class="ai-mode">' + (state.meta && state.meta.ai ? esc(state.meta.ai.label) : '本地算法') + '</span></div>' +
      '<div id="ai-box"><div class="ai-empty">上传物品照片或填写描述后，点击「AI 分析描述」，系统会自动识别物品类别、生成特征标签，并可一键应用到表单。<br><br>识别结果只作建议，你可以随时手动修改。</div></div>' +
      '</div></div>';

    var type = 'lost';
    qsa('#pub-type button').forEach(function (b) {
      b.addEventListener('click', function () {
        qsa('#pub-type button').forEach(function (x) { x.classList.remove('active'); });
        b.classList.add('active');
        type = b.getAttribute('data-type');
      });
    });

    qs('#upload-box').addEventListener('click', function () { qs('#file-input').click(); });
    qs('#file-input').addEventListener('change', function () {
      var files = Array.prototype.slice.call(this.files || []);
      this.value = '';
      files.forEach(function (file) {
        if (state.publishImages.length >= 5) return toast('最多上传 5 张照片', 'error');
        compressImage(file).then(function (dataUrl) {
          state.publishImages.push(dataUrl);
          renderUploads();
          if (state.publishImages.length === 1) runAI(true);
        }).catch(function () { toast('图片读取失败', 'error'); });
      });
    });

    qs('#pub-ai').addEventListener('click', function () { runAI(false); });
    qs('#pub-submit').addEventListener('click', function () {
      var body = {
        type: type,
        title: qs('#pub-title').value.trim(),
        description: qs('#pub-desc').value.trim(),
        categoryId: Number(qs('#pub-category').value || 0),
        location: qs('#pub-location').value.trim(),
        eventTime: qs('#pub-time').value,
        contact: qs('#pub-contact').value.trim(),
        images: state.publishImages.slice(),
        tags: state.publishTags.slice()
      };
      if (body.title.length < 2) return toast('请填写物品名称', 'error');
      if (body.description.length < 5) return toast('请补充物品描述', 'error');
      if (!body.categoryId) return toast('请选择物品分类', 'error');
      if (!body.location) return toast('请填写地点', 'error');
      var btn = this;
      btn.disabled = true;
      btn.textContent = '提交中…';
      api('/api/items', { method: 'POST', body: body })
        .then(function (d) {
          toast(d.message, 'ok');
          location.hash = '#/item/' + d.item.id;
        })
        .catch(function (e) {
          toast(e.message, 'error');
          btn.disabled = false;
          btn.textContent = '提交发布';
        });
    });

    function renderUploads() {
      var grid = qs('#upload-grid');
      grid.innerHTML = state.publishImages.map(function (src, i) {
        return '<div class="thumb"><img src="' + esc(imageUrl(src)) + '"><button class="rm" data-i="' + i + '">×</button></div>';
      }).join('') + (state.publishImages.length < 5 ? '<div class="upload-box" id="upload-box"><span><span class="plus">+</span><br>上传照片</span></div>' : '');
      var box = qs('#upload-box');
      if (box) box.addEventListener('click', function () { qs('#file-input').click(); });
      qsa('#upload-grid .rm').forEach(function (b) {
        b.addEventListener('click', function () {
          state.publishImages.splice(Number(b.getAttribute('data-i')), 1);
          renderUploads();
        });
      });
    }

    function runAI(fromImage) {
      var box = qs('#ai-box');
      var title = qs('#pub-title').value.trim();
      var desc = qs('#pub-desc').value.trim();
      if (!fromImage && !title && !desc) return toast('请先填写描述或上传照片', 'error');
      box.innerHTML = '<div class="ai-loading"><span class="spinner"></span> 正在识别中，请稍候…</div>';
      api('/api/ai/analyze', {
        method: 'POST',
        body: { image: state.publishImages[0] || '', title: title, description: desc }
      }).then(function (r) {
        var tags = (r.tags || []).map(function (t) {
          return '<button class="chip" data-tag="' + esc(t) + '">' + esc(t) + '</button>';
        }).join('');
        box.innerHTML =
          '<div class="ai-result">' +
          '<div class="ai-line"><span class="k">识别类别</span><span class="v">' + esc((r.categoryIcon || '') + ' ' + r.categoryName) + '</span></div>' +
          '<div class="ai-line"><span class="k">置信度</span><span class="v">' + Math.round((r.confidence || 0) * 100) + '%</span></div>' +
          (r.summary ? '<div class="ai-line"><span class="k">物品摘要</span><span class="v" style="font-weight:500">' + esc(r.summary) + '</span></div>' : '') +
          '<div><div style="font-size:12px;color:var(--ink-3);margin-bottom:6px">特征标签（点击可移除）</div>' +
          '<div class="tag-list" id="ai-tags">' + (tags || '<span class="tag">暂无标签</span>') + '</div></div>' +
          '<div class="ai-note">' + esc(r.note || '') + '</div>' +
          '<button class="btn btn-primary btn-sm btn-block" id="ai-apply">一键应用到表单</button>' +
          '</div>';

        qsa('#ai-tags [data-tag]').forEach(function (chip) {
          chip.addEventListener('click', function () {
            chip.style.opacity = '0.4';
            chip.style.textDecoration = 'line-through';
            chip.setAttribute('data-off', '1');
          });
        });
        qs('#ai-apply').addEventListener('click', function () {
          var sel = qs('#pub-category');
          if (r.categoryId) sel.value = String(r.categoryId);
          var keep = qsa('#ai-tags [data-tag]').filter(function (c) { return !c.getAttribute('data-off'); })
            .map(function (c) { return c.getAttribute('data-tag'); });
          state.publishTags = keep;
          renderTags();
          toast('已应用 AI 识别结果', 'ok');
        });
      }).catch(function (e) {
        box.innerHTML = '<div class="ai-note" style="color:#c0392b">识别失败：' + esc(e.message) + '</div>';
      });
    }

    function renderTags() {
      var field = qs('#tag-field');
      if (!state.publishTags.length) { field.hidden = true; return; }
      field.hidden = false;
      qs('#pub-tags').innerHTML = state.publishTags.map(function (t, i) {
        return '<span class="tag ai">' + esc(t) + ' <button class="rm" data-i="' + i + '" style="border:0;background:none;cursor:pointer;color:inherit;padding:0 0 0 3px">×</button></span>';
      }).join('');
      qsa('#pub-tags .rm').forEach(function (b) {
        b.addEventListener('click', function () {
          state.publishTags.splice(Number(b.getAttribute('data-i')), 1);
          renderTags();
        });
      });
    }
  }

  function compressImage(file) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () {
        var img = new Image();
        img.onload = function () {
          var max = 1000;
          var scale = Math.min(1, max / Math.max(img.width, img.height));
          var canvas = document.createElement('canvas');
          canvas.width = Math.round(img.width * scale);
          canvas.height = Math.round(img.height * scale);
          canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
          resolve(canvas.toDataURL('image/jpeg', 0.82));
        };
        img.onerror = reject;
        img.src = reader.result;
      };
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  }

  /* ---------------- 详情 ---------------- */
  function scoreRing(score) {
    var color = score >= 60 ? '#12b886' : score >= 35 ? '#4f6ef7' : '#8792ad';
    return '<div class="score-ring' + (score >= 60 ? ' high' : '') + '" style="background:conic-gradient(' + color + ' ' +
      (score * 3.6) + 'deg,#eef1f8 0)"><span style="width:44px;height:44px;border-radius:50%;background:#fff;display:grid;place-items:center">' +
      score + '%</span></div>';
  }

  function renderDetail(id) {
    setNav('');
    app.innerHTML = '<div class="panel"><div class="skeleton" style="height:340px"></div></div>';
    api('/api/items/' + id, { auth: Boolean(state.token) })
      .then(function (d) { paintDetail(d.item, d.claims); })
      .catch(function (e) {
        app.innerHTML = '<div class="empty"><div class="empty-icon">🚫</div><h3>' + esc(e.message) + '</h3>' +
          '<p><a class="btn btn-outline btn-sm" href="#/">返回失物墙</a></p></div>';
      });
  }

  function paintDetail(item, claims) {
    var images = item.images && item.images.length ? item.images : [];
    var cover = images.length
      ? '<img id="gallery-img" src="' + esc(imageUrl(images[0])) + '" alt="">'
      : '<span>' + esc((item.category && item.category.icon) || '📦') + '</span>';
    var thumbs = images.length > 1 ? '<div class="gallery-thumbs">' + images.map(function (src, i) {
      return '<img src="' + esc(imageUrl(src)) + '" data-src="' + esc(imageUrl(src)) + '" class="' + (i === 0 ? 'active' : '') + '">';
    }).join('') + '</div>' : '';

    var typeBadge = item.type === 'lost'
      ? '<span class="badge badge-lost">寻物启事</span>'
      : '<span class="badge badge-found">失物招领</span>';

    var notices = '';
    if (item.status === 'pending') {
      notices += '<div class="notice notice-warn">该信息正在等待管理员审核，审核通过后将公开展示。当前仅你本人可见。</div>';
    }
    if (item.status === 'rejected') {
      notices += '<div class="notice notice-danger">审核未通过：' + esc(item.reviewNote || '内容不符合规范') + '，修改后可重新提交。</div>';
    }
    if (item.status === 'resolved') {
      notices += '<div class="notice notice-ok">这件物品已经有同学确认认领 / 找回，信息已标记为已解决。</div>';
    }

    var actions = '';
    if (item.isOwner) {
      actions += '<a class="btn btn-outline" href="#/mine">管理我的发布</a>';
      if (item.status !== 'resolved') {
        actions += '<button class="btn btn-ghost" id="btn-resolve">标记已解决</button>';
      }
      if (item.status !== 'offline') {
        actions += '<button class="btn btn-danger" id="btn-offline">下架信息</button>';
      }
    } else if (item.status === 'approved' || item.status === 'resolved') {
      if (!state.user) {
        actions += '<button class="btn btn-primary" id="btn-claim">登录后提交申请</button>';
      } else if (item.myClaimStatus === 'pending') {
        actions += '<button class="btn btn-ghost" disabled>申请审核中</button>';
      } else if (item.myClaimStatus === 'approved') {
        actions += '<span class="status-pill st-approved">你的认领已通过</span>';
      } else if (item.status === 'approved') {
        actions += '<button class="btn btn-primary" id="btn-claim">' + (item.type === 'found' ? '这是我的 · 申请认领' : '我有线索 · 提供信息') + '</button>';
      }
    }

    var claimsHTML = '';
    if (claims && claims.length) {
      claimsHTML = '<div class="section-title"><h3>认领 / 线索申请</h3><span class="sub">共 ' + claims.length + ' 条</span></div>' +
        '<div style="display:grid;gap:10px">' + claims.map(function (c) {
          var statusMap = { pending: ['st-pending', '待处理'], approved: ['st-approved', '已通过'], rejected: ['st-rejected', '已驳回'] };
          var st = statusMap[c.status] || ['st-offline', c.status];
          var canHandle = item.isOwner && c.status === 'pending';
          return '<div class="claim-card">' +
            '<div class="claim-head"><span class="who"><span class="avatar" style="width:24px;height:24px;font-size:12px">' +
            esc((c.applicant.name || '?').slice(0, 1)) + '</span>' + esc(c.applicant.name) +
            ' · ' + relTime(c.createdAt) + '</span><span class="status-pill ' + st[0] + '">' + st[1] + '</span></div>' +
            '<div class="claim-msg">' + esc(c.message) + '</div>' +
            (c.rejectReason ? '<div style="font-size:12px;color:var(--ink-3)">驳回原因：' + esc(c.rejectReason) + '</div>' : '') +
            (canHandle ? '<div class="claim-actions">' +
              '<button class="btn btn-primary btn-sm" data-claim-approve="' + c.id + '">确认认领</button>' +
              '<button class="btn btn-danger btn-sm" data-claim-reject="' + c.id + '">驳回</button></div>' : '') +
            '</div>';
        }).join('') + '</div>';
    }

    app.innerHTML =
      '<div class="page-head"><div><a href="#/" style="color:var(--ink-3);font-size:13px">← 返回失物墙</a></div></div>' +
      '<div class="detail-top">' +
      '<div class="gallery"><div class="gallery-main">' + cover + '</div>' + thumbs + '</div>' +
      '<div class="detail-info">' + notices +
      typeBadge + ' ' + statusPill(item.status) +
      '<h1>' + esc(item.title) + '</h1>' +
      '<p class="detail-desc">' + esc(item.description) + '</p>' +
      (item.tags && item.tags.length ? '<div class="tag-list" style="margin-top:14px">' +
        item.tags.map(function (t) { return '<span class="tag ai">' + esc(t) + '</span>'; }).join('') + '</div>' : '') +
      '<div class="kv-list">' +
      '<div class="kv"><span class="k">物品分类</span><span class="v">' + esc((item.category && item.category.icon || '') + ' ' + (item.category && item.category.name || '未分类')) + '</span></div>' +
      '<div class="kv"><span class="k">' + (item.type === 'lost' ? '丢失地点' : '拾取地点') + '</span><span class="v">' + esc(item.location) + '</span></div>' +
      '<div class="kv"><span class="k">' + (item.type === 'lost' ? '丢失日期' : '拾取日期') + '</span><span class="v">' + esc(String(item.eventTime).slice(0, 10)) + '</span></div>' +
      (item.contact ? '<div class="kv"><span class="k">联系方式</span><span class="v">' + esc(item.contact) + '</span></div>' : '') +
      '<div class="kv"><span class="k">发布者</span><span class="v">' + esc(item.publisher.name) + (item.publisher.role === 'admin' ? '（管理员）' : '') + '</span></div>' +
      '<div class="kv"><span class="k">发布时间</span><span class="v">' + esc(String(item.createdAt).slice(0, 16)) + ' · ' + item.views + ' 次浏览</span></div>' +
      '</div>' +
      '<div class="detail-actions">' + actions + '</div>' +
      '</div></div>' +

      '<div class="section-title"><h3>AI 智能匹配推荐</h3>' +
      '<span class="sub" id="match-sub">正在分析相似物品…</span></div>' +
      '<div id="match-list"><div class="skeleton" style="height:96px"></div></div>' +
      claimsHTML;

    qsa('.gallery-thumbs img').forEach(function (img) {
      img.addEventListener('click', function () {
        qs('#gallery-img').src = img.getAttribute('data-src');
        qsa('.gallery-thumbs img').forEach(function (x) { x.classList.remove('active'); });
        img.classList.add('active');
      });
    });

    var claimBtn = qs('#btn-claim');
    if (claimBtn) {
      claimBtn.addEventListener('click', function () {
        if (!state.user) return openAuth('login');
        openClaim(item);
      });
    }
    var resolveBtn = qs('#btn-resolve');
    if (resolveBtn) {
      resolveBtn.addEventListener('click', function () {
        if (!confirm('确认这件物品已经找回 / 归还？')) return;
        api('/api/items/' + item.id + '/resolve', { method: 'POST' })
          .then(function (d) { toast(d.message, 'ok'); renderDetail(item.id); })
          .catch(function (e) { toast(e.message, 'error'); });
      });
    }
    var offlineBtn = qs('#btn-offline');
    if (offlineBtn) {
      offlineBtn.addEventListener('click', function () {
        if (!confirm('确认下架这条信息？下架后不会在失物墙展示。')) return;
        api('/api/items/' + item.id + '/offline', { method: 'POST' })
          .then(function (d) { toast(d.message, 'ok'); renderDetail(item.id); })
          .catch(function (e) { toast(e.message, 'error'); });
      });
    }

    qsa('[data-claim-approve]').forEach(function (b) {
      b.addEventListener('click', function () {
        if (!confirm('确认该申请人与物品匹配？确认后信息将被标记为已解决。')) return;
        api('/api/claims/' + b.getAttribute('data-claim-approve'), {
          method: 'PATCH', body: { action: 'approve' }
        }).then(function (d) { toast(d.message, 'ok'); renderDetail(item.id); })
          .catch(function (e) { toast(e.message, 'error'); });
      });
    });
    qsa('[data-claim-reject]').forEach(function (b) {
      b.addEventListener('click', function () {
        var reason = prompt('请输入驳回原因（会通知申请人）', '描述与物品特征不符');
        if (reason === null) return;
        api('/api/claims/' + b.getAttribute('data-claim-reject'), {
          method: 'PATCH', body: { action: 'reject', reason: reason }
        }).then(function (d) { toast(d.message, 'ok'); renderDetail(item.id); })
          .catch(function (e) { toast(e.message, 'error'); });
      });
    });

    loadMatches(item.id);
  }

  function loadMatches(id) {
    api('/api/items/' + id + '/matches?limit=4')
      .then(function (d) {
        var sub = qs('#match-sub');
        var wrap = qs('#match-list');
        if (!wrap) return;
        if (sub) {
          sub.textContent = (d.provider === 'ai' ? '大模型语义匹配' : '本地相似度算法') +
            ' · 共 ' + d.matches.length + ' 条候选';
        }
        if (!d.matches.length) {
          wrap.innerHTML = '<div class="panel" style="color:var(--ink-3);font-size:13px">暂时没有找到相似的' +
            (d.matches === 0 ? '' : '信息，可以稍后再来看看') + '。发布更详细的描述有助于提高匹配准确率。</div>';
          return;
        }
        wrap.innerHTML = '<div style="display:grid;gap:10px">' + d.matches.map(function (m) {
          var it = m.item;
          var thumb = it.images && it.images[0]
            ? '<img src="' + esc(imageUrl(it.images[0])) + '">'
            : esc((it.category && it.category.icon) || '📦');
          return '<div class="match-card" data-goto="' + it.id + '">' +
            '<div class="match-thumb">' + thumb + '</div>' +
            '<div class="match-main"><h4>' + esc(it.title) + '</h4>' +
            '<div style="font-size:12px;color:var(--ink-3)">' + esc(it.location) + ' · ' + relTime(it.createdAt) + '</div>' +
            '<div class="match-reasons">' + m.reasons.map(function (r) {
              return '<span class="r">' + esc(r) + '</span>';
            }).join('') + '</div></div>' + scoreRing(m.score) + '</div>';
        }).join('') + '</div>';
        qsa('.match-card').forEach(function (el) {
          el.addEventListener('click', function () { location.hash = '#/item/' + el.getAttribute('data-goto'); });
        });
      })
      .catch(function () {
        var wrap = qs('#match-list');
        if (wrap) wrap.innerHTML = '<div class="panel" style="color:var(--ink-3);font-size:13px">匹配服务暂时不可用</div>';
      });
  }

  function openClaim(item) {
    openModal(
      '<div class="modal-head"><h3>' + (item.type === 'found' ? '提交认领申请' : '提供线索') + '</h3>' +
      '<button class="modal-close" data-close>×</button></div>' +
      '<div class="modal-body">' +
      '<div style="font-size:13px;color:var(--ink-3);margin-bottom:14px;line-height:1.7">' +
      '「' + esc(item.title) + '」<br>' +
      (item.type === 'found' ? '请描述物品的独有特征（如划痕、贴纸、内部物品），便于发布者确认。' : '请说明你掌握的线索，发布者会与你联系。') +
      '</div>' +
      '<div class="field"><label>说明<span class="req">*</span></label>' +
      '<textarea class="textarea" id="claim-msg" placeholder="例如：耳机盒右下角有一道划痕，套着蓝色硅胶保护套，可以带上购买记录核对"></textarea></div>' +
      '<div class="field"><label>联系方式</label>' +
      '<input class="input" id="claim-contact" placeholder="手机号 / 微信号"></div>' +
      '</div>' +
      '<div class="modal-foot"><button class="btn btn-ghost" data-close>取消</button>' +
      '<button class="btn btn-primary" id="claim-submit">提交申请</button></div>'
    );
    qs('#claim-submit').addEventListener('click', function () {
      var btn = this;
      var message = qs('#claim-msg').value.trim();
      if (message.length < 5) return toast('请把说明写详细一些（至少 5 个字）', 'error');
      btn.disabled = true;
      api('/api/items/' + item.id + '/claims', {
        method: 'POST',
        body: { message: message, contact: qs('#claim-contact').value.trim() }
      }).then(function (d) {
        closeModal();
        toast(d.message, 'ok');
        renderDetail(item.id);
      }).catch(function (e) {
        toast(e.message, 'error');
        btn.disabled = false;
      });
    });
  }

  /* ---------------- 我的 ---------------- */
  function renderMine() {
    setNav('mine');
    if (!state.user) {
      app.innerHTML = '<div class="panel" style="max-width:480px;margin:40px auto;text-align:center;padding:40px">' +
        '<div style="font-size:38px;margin-bottom:10px">👤</div><h2 style="font-size:18px">登录查看我的信息</h2>' +
        '<p style="color:var(--ink-3);font-size:13px;margin:10px 0 20px">管理你发布的信息、处理认领申请、查看通知</p>' +
        '<button class="btn btn-primary" id="go-login2">立即登录</button></div>';
      qs('#go-login2').addEventListener('click', function () { openAuth('login'); });
      return;
    }

    app.innerHTML =
      '<div class="mine-layout">' +
      '<div class="profile-card">' +
      '<div class="profile-avatar">' + esc(state.user.name.slice(0, 1)) + '</div>' +
      '<h3>' + esc(state.user.name) + '</h3>' +
      '<div class="role">' + (state.user.role === 'admin' ? '管理员' : '普通学生') + ' · ' + esc(state.user.username) + '</div>' +
      '<div class="profile-stats">' +
      '<div><b id="stat-posts">0</b><span>发布</span></div>' +
      '<div><b id="stat-sent">0</b><span>我申请</span></div>' +
      '<div><b id="stat-received">0</b><span>待处理</span></div>' +
      '</div></div>' +
      '<div class="panel" style="padding:20px 22px">' +
      '<div class="tabs-line" id="mine-tabs">' +
      '<button data-tab="posts" class="active">我的发布</button>' +
      '<button data-tab="received">收到的申请 <span class="count" id="cnt-received">0</span></button>' +
      '<button data-tab="sent">我发出的申请</button>' +
      '<button data-tab="notices">消息通知 <span class="count" id="cnt-notices">0</span></button>' +
      '</div><div id="mine-body"><div class="skeleton" style="height:180px"></div></div></div></div>';

    qsa('#mine-tabs button').forEach(function (b) {
      b.addEventListener('click', function () {
        qsa('#mine-tabs button').forEach(function (x) { x.classList.remove('active'); });
        b.classList.add('active');
        state.mineTab = b.getAttribute('data-tab');
        paintMineTab();
      });
    });
    paintMineTab();

    function paintMineTab() {
      var body = qs('#mine-body');
      if (state.mineTab === 'posts') return paintPosts(body);
      if (state.mineTab === 'received') return paintReceived(body);
      if (state.mineTab === 'sent') return paintSent(body);
      return paintNotices(body);
    }

    function paintPosts(body) {
      api('/api/items/mine').then(function (d) {
        qs('#stat-posts').textContent = d.list.length;
        if (!d.list.length) {
          body.innerHTML = '<div class="empty"><div class="empty-icon">📝</div><h3>还没有发布过信息</h3>' +
            '<p><a class="btn btn-primary btn-sm" href="#/publish">发布第一条</a></p></div>';
          return;
        }
        body.innerHTML = d.list.map(function (it) {
          var thumb = it.images && it.images[0] ? '<img src="' + esc(imageUrl(it.images[0])) + '">' : esc((it.category && it.category.icon) || '📦');
          return '<div class="list-row" data-goto="' + it.id + '">' +
            '<div class="lr-thumb">' + thumb + '</div>' +
            '<div class="lr-main"><h4>' + esc(it.title) + '</h4>' +
            '<p>' + (it.type === 'lost' ? '寻物启事' : '失物招领') + ' · ' + esc(it.location) + ' · ' + relTime(it.createdAt) +
            (it.claimCount ? ' · ' + it.claimCount + ' 条申请' : '') + '</p></div>' +
            '<div class="lr-right">' + statusPill(it.status) + '</div></div>';
        }).join('');
        bindGoto(body);
      }).catch(function (e) {
        body.innerHTML = '<div class="center-tip">' + esc(e.message) + '</div>';
      });
    }

    function paintReceived(body) {
      api('/api/claims/mine').then(function (d) {
        var pending = d.received.filter(function (c) { return c.status === 'pending'; }).length;
        qs('#stat-received').textContent = pending;
        qs('#cnt-received').textContent = pending;
        if (!d.received.length) {
          body.innerHTML = '<div class="empty"><div class="empty-icon">📨</div><h3>还没有收到申请</h3><p>当有人认领你发布的招领信息时会出现在这里</p></div>';
          return;
        }
        body.innerHTML = d.received.map(function (c) {
          var statusMap = { pending: ['st-pending', '待处理'], approved: ['st-approved', '已通过'], rejected: ['st-rejected', '已驳回'] };
          var st = statusMap[c.status] || ['st-offline', c.status];
          return '<div class="claim-card" style="margin-bottom:10px">' +
            '<div class="claim-head"><span class="who">' + esc(c.applicant.name || '同学') + ' 申请认领「' + esc(c.itemTitle) + '」</span>' +
            '<span class="status-pill ' + st[0] + '">' + st[1] + '</span></div>' +
            '<div class="claim-msg">' + esc(c.message) + '</div>' +
            '<div style="font-size:12px;color:var(--ink-3)">联系方式：' + esc(c.contact || '未填写') + ' · ' + relTime(c.createdAt) + '</div>' +
            (c.status === 'pending' ? '<div class="claim-actions">' +
              '<button class="btn btn-primary btn-sm" data-approve="' + c.id + '" data-item="' + c.itemId + '">确认认领</button>' +
              '<button class="btn btn-danger btn-sm" data-reject="' + c.id + '" data-item="' + c.itemId + '">驳回</button>' +
              '<a class="btn btn-ghost btn-sm" href="#/item/' + c.itemId + '">查看信息</a></div>' : '') +
            '</div>';
        }).join('');
        qsa('[data-approve]').forEach(function (b) {
          b.addEventListener('click', function () {
            if (!confirm('确认该同学认领成功？')) return;
            api('/api/claims/' + b.getAttribute('data-approve'), { method: 'PATCH', body: { action: 'approve' } })
              .then(function (r) { toast(r.message, 'ok'); paintMineTab(); })
              .catch(function (e) { toast(e.message, 'error'); });
          });
        });
        qsa('[data-reject]').forEach(function (b) {
          b.addEventListener('click', function () {
            var reason = prompt('请输入驳回原因', '信息与物品特征不符');
            if (reason === null) return;
            api('/api/claims/' + b.getAttribute('data-reject'), { method: 'PATCH', body: { action: 'reject', reason: reason } })
              .then(function (r) { toast(r.message, 'ok'); paintMineTab(); })
              .catch(function (e) { toast(e.message, 'error'); });
          });
        });
      }).catch(function (e) { body.innerHTML = '<div class="center-tip">' + esc(e.message) + '</div>'; });
    }

    function paintSent(body) {
      api('/api/claims/mine').then(function (d) {
        qs('#stat-sent').textContent = d.sent.length;
        if (!d.sent.length) {
          body.innerHTML = '<div class="empty"><div class="empty-icon">🔎</div><h3>还没有提交过申请</h3><p>在失物墙看到可能是自己的物品，就可以提交认领</p></div>';
          return;
        }
        body.innerHTML = d.sent.map(function (c) {
          var statusMap = { pending: ['st-pending', '审核中'], approved: ['st-approved', '已通过'], rejected: ['st-rejected', '已驳回'] };
          var st = statusMap[c.status] || ['st-offline', c.status];
          return '<div class="list-row" data-goto="' + c.itemId + '">' +
            '<div class="lr-main"><h4>' + esc(c.itemTitle) + '</h4>' +
            '<p>' + esc(c.message.slice(0, 40)) + (c.message.length > 40 ? '…' : '') + ' · ' + relTime(c.createdAt) + '</p>' +
            (c.rejectReason ? '<p style="color:#d94a3d">驳回原因：' + esc(c.rejectReason) + '</p>' : '') + '</div>' +
            '<div class="lr-right"><span class="status-pill ' + st[0] + '">' + st[1] + '</span></div></div>';
        }).join('');
        bindGoto(body);
      }).catch(function (e) { body.innerHTML = '<div class="center-tip">' + esc(e.message) + '</div>'; });
    }

    function paintNotices(body) {
      api('/api/notifications').then(function (d) {
        var unread = d.list.filter(function (n) { return !n.isRead; }).length;
        qs('#cnt-notices').textContent = unread;
        if (!d.list.length) {
          body.innerHTML = '<div class="empty"><div class="empty-icon">🔔</div><h3>暂无通知</h3></div>';
          return;
        }
        body.innerHTML = '<div style="display:flex;justify-content:flex-end;margin-bottom:8px">' +
          '<button class="btn btn-ghost btn-sm" id="read-all">全部标为已读</button></div>' +
          d.list.map(function (n) {
            return '<div class="notice-item">' +
              '<span class="notice-dot' + (n.isRead ? ' read' : '') + '"></span>' +
              '<div class="ni-main"><h4>' + esc(n.title) + '</h4><p>' + esc(n.content) + '</p></div>' +
              '<span class="ni-time">' + relTime(n.createdAt) + '</span></div>';
          }).join('');
        qs('#read-all').addEventListener('click', function () {
          api('/api/notifications/read', { method: 'POST', body: {} })
            .then(function () { toast('已全部标记为已读', 'ok'); paintNotices(body); })
            .catch(function (e) { toast(e.message, 'error'); });
        });
      }).catch(function (e) { body.innerHTML = '<div class="center-tip">' + esc(e.message) + '</div>'; });
    }

    function bindGoto(root) {
      qsa('[data-goto]', root).forEach(function (el) {
        el.addEventListener('click', function () { location.hash = '#/item/' + el.getAttribute('data-goto'); });
      });
    }
  }

  /* ---------------- 管理后台 ---------------- */
  function renderAdmin() {
    setNav('admin');
    if (!state.user) {
      openAuth('login');
      app.innerHTML = '<div class="empty"><div class="empty-icon">🔐</div><h3>请先登录管理员账号</h3></div>';
      return;
    }
    if (state.user.role !== 'admin') {
      app.innerHTML = '<div class="empty"><div class="empty-icon">🚫</div><h3>需要管理员权限</h3><p>当前账号不是管理员</p></div>';
      return;
    }

    app.innerHTML =
      '<div class="page-head"><div><h2>审核与数据看板</h2><p>审核同学们提交的信息、处理违规内容，查看本月物品分布</p></div>' +
      '<button class="btn btn-outline btn-sm" id="refresh-admin">刷新数据</button></div>' +
      '<div class="kpi-grid" id="kpi-grid"></div>' +
      '<div class="tabs-line" id="admin-tabs">' +
      '<button data-tab="review" class="active">待审核队列</button>' +
      '<button data-tab="stats">数据看板</button>' +
      '<button data-tab="users">用户管理</button>' +
      '<button data-tab="logs">审核日志</button></div>' +
      '<div id="admin-body"><div class="skeleton" style="height:220px"></div></div>';

    qsa('#admin-tabs button').forEach(function (b) {
      b.addEventListener('click', function () {
        qsa('#admin-tabs button').forEach(function (x) { x.classList.remove('active'); });
        b.classList.add('active');
        state.adminTab = b.getAttribute('data-tab');
        paintAdminBody();
      });
    });
    qs('#refresh-admin').addEventListener('click', function () { loadKpi(); paintAdminBody(); });
    loadKpi();
    paintAdminBody();

    function loadKpi() {
      api('/api/admin/overview').then(function (d) {
        qs('#kpi-grid').innerHTML =
          '<div class="kpi warn"><div class="kpi-label">待审核信息</div><div class="kpi-value">' + d.pendingItems + '</div></div>' +
          '<div class="kpi warn"><div class="kpi-label">待处理认领</div><div class="kpi-value">' + d.pendingClaims + '</div></div>' +
          '<div class="kpi brand"><div class="kpi-label">在库信息</div><div class="kpi-value">' + d.totalItems + '</div></div>' +
          '<div class="kpi ok"><div class="kpi-label">已成功找回</div><div class="kpi-value">' + d.resolvedItems + '</div></div>' +
          '<div class="kpi"><div class="kpi-label">注册用户</div><div class="kpi-value">' + d.totalUsers + '</div></div>' +
          '<div class="kpi"><div class="kpi-label">本月新增</div><div class="kpi-value">' + d.monthItems + '<small>条</small></div></div>';
      }).catch(function (e) { toast(e.message, 'error'); });
    }

    function paintAdminBody() {
      var body = qs('#admin-body');
      if (state.adminTab === 'review') return paintReview(body);
      if (state.adminTab === 'stats') return paintStats(body);
      if (state.adminTab === 'users') return paintUsers(body);
      return paintLogs(body);
    }

    function paintReview(body) {
      api('/api/admin/items?status=pending&pageSize=20').then(function (d) {
        if (!d.list.length) {
          body.innerHTML = '<div class="empty"><div class="empty-icon">✅</div><h3>没有待审核的信息</h3><p>所有提交都已处理完毕</p></div>';
          return;
        }
        body.innerHTML = '<div class="review-grid">' + d.list.map(function (it) {
          return '<div class="review-card">' +
            '<div class="review-head"><div><h4>' + esc(it.title) + '</h4>' +
            '<div class="review-meta"><span>' + (it.type === 'lost' ? '寻物启事' : '失物招领') + '</span>' +
            '<span>发布者：' + esc(it.publisher.name) + '</span><span>' + relTime(it.createdAt) + '</span></div></div>' +
            '<a class="btn btn-outline btn-sm" href="#/item/' + it.id + '">查看详情</a></div>' +
            '<div class="review-desc">' + esc(it.description) + '</div>' +
            '<div class="review-meta" style="margin-bottom:10px"><span>📍 ' + esc(it.location) + '</span>' +
            '<span>🏷 ' + esc((it.category && it.category.name) || '') + '</span>' +
            '<span>AI 标签：' + esc((it.tags || []).join('、') || '无') + '</span></div>' +
            '<div class="review-actions">' +
            '<input class="input" data-note="' + it.id + '" placeholder="驳回原因（通过可留空）">' +
            '<button class="btn btn-primary btn-sm" data-approve-item="' + it.id + '">通过</button>' +
            '<button class="btn btn-danger btn-sm" data-reject-item="' + it.id + '">驳回</button>' +
            '</div></div>';
        }).join('') + '</div>';

        qsa('[data-approve-item]').forEach(function (b) {
          b.addEventListener('click', function () {
            var id = b.getAttribute('data-approve-item');
            var note = qsa('[data-note="' + id + '"]')[0];
            api('/api/admin/items/' + id + '/review', { method: 'PATCH', body: { action: 'approve', note: note ? note.value.trim() : '' } })
              .then(function (r) { toast(r.message, 'ok'); loadKpi(); paintReview(body); })
              .catch(function (e) { toast(e.message, 'error'); });
          });
        });
        qsa('[data-reject-item]').forEach(function (b) {
          b.addEventListener('click', function () {
            var id = b.getAttribute('data-reject-item');
            var note = qsa('[data-note="' + id + '"]')[0];
            var reason = (note && note.value.trim()) || prompt('请输入驳回原因', '内容不符合发布规范');
            if (!reason) return toast('驳回需要填写原因', 'error');
            api('/api/admin/items/' + id + '/review', { method: 'PATCH', body: { action: 'reject', note: reason } })
              .then(function (r) { toast(r.message, 'ok'); loadKpi(); paintReview(body); })
              .catch(function (e) { toast(e.message, 'error'); });
          });
        });
      }).catch(function (e) { body.innerHTML = '<div class="center-tip">' + esc(e.message) + '</div>'; });
    }

    function paintStats(body) {
      api('/api/admin/stats').then(function (d) {
        var maxCat = Math.max.apply(null, [1].concat(d.topCategories.map(function (c) { return c.count; })));
        var bars = d.topCategories.length
          ? d.topCategories.map(function (c) {
            return '<div class="bar-row"><span class="bar-label">' + esc(c.icon + ' ' + c.name) + '</span>' +
              '<span class="bar-track"><span class="bar-fill" style="width:' + Math.round((c.count / maxCat) * 100) + '%"></span></span>' +
              '<span class="bar-val">' + c.count + '</span></div>';
          }).join('')
          : '<div class="center-tip">本月暂无丢失记录</div>';

        var locTotal = d.byLocation.reduce(function (s, x) { return s + x.count; }, 0);
        var colors = ['#4f6ef7', '#6f5cf6', '#12b886', '#f7a207', '#f76707', '#7b8cf8', '#2c9cd6', '#a78bfa'];
        var donut = d.byLocation.length ? donutSVG(d.byLocation, locTotal, colors) : '<div class="center-tip">本月暂无地点数据</div>';

        body.innerHTML =
          '<div class="chart-grid">' +
          '<div class="chart-card"><h4>本月丢失高频物品</h4><div class="chart-sub">按物品分类统计（' + esc(d.month) + '）</div>' + bars + '</div>' +
          '<div class="chart-card"><h4>丢失地点分布</h4><div class="chart-sub">本月寻物启事按地点统计</div>' + donut + '</div>' +
          '</div>' +
          '<div class="chart-card" style="margin-bottom:18px"><h4>近 14 天信息发布趋势</h4>' +
          '<div class="chart-sub">蓝色为寻物启事，绿色为失物招领</div>' + trendSVG(d.trend) + '</div>' +
          '<div class="chart-grid">' +
          '<div class="chart-card"><h4>信息类型构成</h4><div class="chart-sub">全部在库信息</div>' +
          donutSVG(d.byType.map(function (t) { return { name: t.type === 'lost' ? '寻物启事' : '失物招领', count: t.count }; }),
            d.byType.reduce(function (s, t) { return s + t.count; }, 0), ['#f76707', '#12b886']) + '</div>' +
          '<div class="chart-card"><h4>找回成功率</h4><div class="chart-sub">已解决 / 已公开信息</div>' +
          '<div style="display:flex;align-items:center;gap:18px;padding:8px 0">' +
          '<div style="font-size:42px;font-weight:700;color:var(--accent)">' + d.successRate + '<span style="font-size:18px">%</span></div>' +
          '<div style="color:var(--ink-3);font-size:12.5px;line-height:1.8">累计找回 <b style="color:var(--ink)">' + d.totalResolved + '</b> 件<br>' +
          '待审核 ' + (d.statusMap.pending || 0) + ' 条 · 已驳回 ' + (d.statusMap.rejected || 0) + ' 条</div></div></div>' +
          '</div>';
      }).catch(function (e) { body.innerHTML = '<div class="center-tip">' + esc(e.message) + '</div>'; });
    }

    function donutSVG(data, total, colors) {
      total = total || 1;
      var r = 54;
      var c = 2 * Math.PI * r;
      var offset = 0;
      var segs = data.map(function (item, i) {
        var len = (item.count / total) * c;
        var seg = '<circle r="' + r + '" cx="70" cy="70" fill="none" stroke="' + colors[i % colors.length] +
          '" stroke-width="22" stroke-dasharray="' + len + ' ' + (c - len) + '" stroke-dashoffset="' + (-offset) +
          '" transform="rotate(-90 70 70)"></circle>';
        offset += len;
        return seg;
      }).join('');
      var legend = data.map(function (item, i) {
        return '<div class="lg"><span class="sw" style="background:' + colors[i % colors.length] + '"></span>' +
          esc(item.name) + ' <b style="color:var(--ink)">' + item.count + '</b></div>';
      }).join('');
      return '<div class="donut-wrap"><svg width="140" height="140" viewBox="0 0 140 140">' +
        '<circle r="' + r + '" cx="70" cy="70" fill="none" stroke="#f1f4fb" stroke-width="22"></circle>' + segs +
        '<text x="70" y="66" text-anchor="middle" font-size="18" font-weight="700" fill="#16213e">' + total + '</text>' +
        '<text x="70" y="84" text-anchor="middle" font-size="10" fill="#8792ad">总计</text></svg>' +
        '<div class="donut-legend">' + legend + '</div></div>';
    }

    function trendSVG(trend) {
      var w = 620;
      var h = 180;
      var pad = 26;
      var max = Math.max(2, Math.max.apply(null, trend.map(function (t) { return Math.max(t.lost, t.found); })));
      var n = trend.length - 1 || 1;
      function px(i) { return pad + (i * (w - pad * 2)) / n; }
      function py(v) { return h - pad - (v / max) * (h - pad * 2); }
      function line(key) {
        return trend.map(function (t, i) { return (i ? 'L' : 'M') + px(i).toFixed(1) + ' ' + py(t[key]).toFixed(1); }).join(' ');
      }
      var grid = [0, 0.5, 1].map(function (r) {
        var y = py(max * r);
        return '<line x1="' + pad + '" y1="' + y + '" x2="' + (w - pad) + '" y2="' + y + '" stroke="#eef1f8" stroke-width="1"></line>' +
          '<text x="4" y="' + (y + 4) + '" font-size="10" fill="#b6bfd2">' + Math.round(max * r) + '</text>';
      }).join('');
      var labels = trend.map(function (t, i) {
        if (i % 2 !== 0 && i !== trend.length - 1) return '';
        return '<text x="' + px(i) + '" y="' + (h - 6) + '" font-size="10" fill="#b6bfd2" text-anchor="middle">' + t.day.slice(5) + '</text>';
      }).join('');
      return '<svg class="trend-svg" viewBox="0 0 ' + w + ' ' + h + '" preserveAspectRatio="none">' +
        '<defs><linearGradient id="gl" x1="0" y1="0" x2="0" y2="1">' +
        '<stop offset="0%" stop-color="#4f6ef7" stop-opacity="0.25"></stop>' +
        '<stop offset="100%" stop-color="#4f6ef7" stop-opacity="0"></stop></linearGradient></defs>' +
        grid +
        '<path d="' + line('lost') + ' L' + px(n) + ' ' + (h - pad) + ' L' + px(0) + ' ' + (h - pad) + ' Z" fill="url(#gl)"></path>' +
        '<path d="' + line('lost') + '" fill="none" stroke="#4f6ef7" stroke-width="2.5" stroke-linejoin="round"></path>' +
        '<path d="' + line('found') + '" fill="none" stroke="#12b886" stroke-width="2.5" stroke-linejoin="round"></path>' +
        labels + '</svg>';
    }

    function paintUsers(body) {
      api('/api/admin/users').then(function (d) {
        body.innerHTML = '<div class="panel" style="padding:8px 16px">' + d.list.map(function (u) {
          return '<div class="list-row" style="cursor:default">' +
            '<span class="avatar" style="width:36px;height:36px">' + esc(u.name.slice(0, 1)) + '</span>' +
            '<div class="lr-main"><h4>' + esc(u.name) + (u.role === 'admin' ? ' <span class="status-pill st-resolved">管理员</span>' : '') + '</h4>' +
            '<p>' + esc(u.username) + ' · 发布 ' + u.itemCount + ' 条 · 注册于 ' + esc(String(u.createdAt).slice(0, 10)) + '</p></div>' +
            '<div class="lr-right">' + (u.role === 'admin' ? '' :
              (u.status === 'active'
                ? '<button class="btn btn-danger btn-sm" data-ban="' + u.id + '">限制使用</button>'
                : '<button class="btn btn-outline btn-sm" data-unban="' + u.id + '">恢复正常</button>')) + '</div></div>';
        }).join('') + '</div>';
        qsa('[data-ban]').forEach(function (b) {
          b.addEventListener('click', function () {
            if (!confirm('限制后该用户将无法登录和发布信息，确认？')) return;
            api('/api/admin/users/' + b.getAttribute('data-ban'), { method: 'PATCH', body: { status: 'banned' } })
              .then(function (r) { toast(r.message, 'ok'); paintUsers(body); })
              .catch(function (e) { toast(e.message, 'error'); });
          });
        });
        qsa('[data-unban]').forEach(function (b) {
          b.addEventListener('click', function () {
            api('/api/admin/users/' + b.getAttribute('data-unban'), { method: 'PATCH', body: { status: 'active' } })
              .then(function (r) { toast(r.message, 'ok'); paintUsers(body); })
              .catch(function (e) { toast(e.message, 'error'); });
          });
        });
      }).catch(function (e) { body.innerHTML = '<div class="center-tip">' + esc(e.message) + '</div>'; });
    }

    function paintLogs(body) {
      api('/api/admin/logs').then(function (d) {
        if (!d.list.length) {
          body.innerHTML = '<div class="empty"><div class="empty-icon">📋</div><h3>暂无审核记录</h3></div>';
          return;
        }
        var actionMap = {
          approve_item: '通过审核', reject_item: '驳回信息', delete_item: '删除信息',
          ban_user: '限制用户', unban_user: '恢复用户'
        };
        body.innerHTML = '<div class="panel" style="padding:8px 16px">' + d.list.map(function (l) {
          return '<div class="notice-item"><span class="notice-dot read"></span>' +
            '<div class="ni-main"><h4>' + esc(l.admin_name || '管理员') + ' · ' + esc(actionMap[l.action] || l.action) + '</h4>' +
            '<p>' + esc(l.detail || ('#' + l.target_id)) + '</p></div>' +
            '<span class="ni-time">' + relTime(l.created_at) + '</span></div>';
        }).join('') + '</div>';
      }).catch(function (e) { body.innerHTML = '<div class="center-tip">' + esc(e.message) + '</div>'; });
    }
  }

  /* ---------------- 路由 ---------------- */
  var routes = [
    { re: /^#?\/?$/, fn: renderList },
    { re: /^#\/publish$/, fn: renderPublish },
    { re: /^#\/item\/(\d+)$/, fn: function (m) { renderDetail(m[1]); } },
    { re: /^#\/mine$/, fn: renderMine },
    { re: /^#\/admin$/, fn: renderAdmin }
  ];

  function router() {
    var hash = location.hash || '#/';
    for (var i = 0; i < routes.length; i++) {
      var m = hash.match(routes[i].re);
      if (m) {
        routes[i].fn(m);
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }
    }
    location.hash = '#/';
  }

  window.addEventListener('hashchange', router);

  /* ---------------- 启动 ---------------- */
  function boot() {
    api('/api/meta', { auth: false })
      .then(function (d) {
        state.meta = d;
        var chip = document.getElementById('ai-chip');
        chip.textContent = d.ai.enabled ? 'AI 大模型已启用' : 'AI 本地算法';
        chip.classList.toggle('on', Boolean(d.ai.enabled));
      })
      .catch(function () {
        document.getElementById('ai-chip').textContent = '服务未连接';
      })
      .then(function () {
        return loadMe();
      })
      .then(function () {
        renderUserArea();
        router();
      });
  }

  boot();
})();
