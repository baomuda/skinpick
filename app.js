/* 肤择 SkinPick — 前端规则引擎（无后端、无依赖，多页面） */
(() => {
  'use strict';

  const PAGE = document.body.dataset.page || 'index';
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const state = {
    products: [], rules: [], profileRules: [], order: [], evidence: {}, stats: null, meta: null,
    quiz: { skin: '', needs: [], budget: 300, flags: [] },
    plan: [],
    planMode: 'value', // value = 够用就好（省钱优先）；max = 预算内选更好的
    cabinet: [],
    idx: [],
    search: { q: '', cat: '', skin: '', max: '', sort: 'match' },
  };

  /* ---------- 数据 ---------- */
  async function loadJSON(url, fallback) {
    try { const r = await fetch(url, { cache: 'no-cache' }); if (!r.ok) throw new Error(r.status); return await r.json(); }
    catch (e) { console.warn('加载失败', url, e.message); return fallback; }
  }

  async function boot() {
    const [products, rules, evidence, stats, meta, history, daily] = await Promise.all([
      loadJSON('data/products.json', []),
      loadJSON('data/rules.json', { rules: [], profile_rules: [], order: [] }),
      loadJSON('data/evidence.json', []),
      loadJSON('data/stats.json', null),
      loadJSON('data/meta.json', null),
      loadJSON('data/history.json', null),
      loadJSON('data/daily.json', null),
    ]);
    state.products = Array.isArray(products) ? products : (products.products || []);
    state.rules = rules.rules || [];
    state.profileRules = rules.profile_rules || [];
    state.order = rules.order || [];
    state.evidence = {};
    (Array.isArray(evidence) ? evidence : []).forEach((e) => { if (e && e.key) state.evidence[e.key] = e; });
    state.stats = stats;
    state.meta = meta;
    state.history = history;
    state.daily = daily;

    buildIndex();
    restore();

    if (PAGE === 'index') initHome();
    else if (PAGE === 'search') initSearch();
    else if (PAGE === 'plan') initPlan();
    else if (PAGE === 'cabinet') initCabinet();
    else if (PAGE === 'data') { renderStats(); renderCloud(); }

    document.documentElement.dataset.ready = '1';
  }

  /* ---------- 画像匹配 ---------- */
  const SKIN_ALIAS = {
    '油': ['油', '混油'],
    '混油': ['混油', '油', '中性'],
    '中性': ['中性', '混油', '混干'],
    '混干': ['混干', '干', '中性'],
    '干': ['干', '混干'],
    '敏感': ['敏感', '干', '混干'],
    '痘': ['痘', '油', '混油'],
  };

  const NEED_RULES = {
    '控油': { tags: ['控油', '清爽', '哑光', '收敛', '吸油'], flags: [], label: '控油' },
    '祛痘': { tags: ['祛痘', '闭口', '痘', '黑头', '毛孔'], flags: ['bha', 'niacinamide_high'], label: '痘痘肌' },
    '保湿': { tags: ['保湿', '补水', '滋润', '锁水'], flags: ['ceramide', 'hyaluronic', 'glycerin'], label: '保湿' },
    '修护': { tags: ['修护', '屏障', '舒缓', '褪红'], flags: ['ceramide', 'centella', 'panthenol'], label: '屏障修护' },
    '美白': { tags: ['美白', '提亮', '痘印', '淡斑', '去黄'], flags: ['vitc_high', 'niacinamide_high', 'arbutin', 'tranexamic'], label: '提亮美白' },
    '抗老': { tags: ['抗老', '淡纹', '紧致', '胜肽', '玻色因'], flags: ['retinol', 'peptide', 'pro_xylane'], label: '抗老' },
    '遮瑕': { cats: ['粉底', '遮瑕'], tags: ['遮瑕', '痘印遮盖'], flags: [], label: '底妆遮盖' },
    '持妆': { cats: ['定妆'], tags: ['持妆', '定妆', '不脱妆', '控油'], flags: [], label: '持妆' },
  };

  const RISK_FLAGS = {
    '敏感': { flags: ['alcohol', 'fragrance', 'soap_base', 'high_ph', 'acidic', 'retinol'], why: '含酒精/香精/强清洁或促角质成分' },
    '痘': { flags: ['oil_cleanser', 'physical'], why: '油类或厚重粉体，容易闷痘' },
  };

  function skinFit(p, skin) {
    const ok = SKIN_ALIAS[skin] || [skin];
    const arr = p.skin || [];
    if (arr.includes(skin)) return 30;
    if (arr.some((s) => ok.includes(s))) return 16;
    return -45;
  }

  function matchNeed(p, n) {
    const r = NEED_RULES[n]; if (!r) return null;
    const tags = p.tags || [], flags = p.flags || [];
    if ((r.tags || []).some((t) => tags.some((x) => x.includes(t) || t.includes(x)))) return 'tag';
    if ((r.flags || []).some((f) => flags.includes(f))) return 'flag';
    if ((r.cats || []).includes(p.cat)) return 'cat';
    return null;
  }

  function scoreProduct(p, prof, strict) {
    let score = skinFit(p, prof.skin);
    const why = [];
    const warn = [];
    if (score <= 0 && strict) return null;

    if (prof.skin === p.skin || (p.skin || []).includes(prof.skin)) why.push(`适合${prof.skin === '混油' ? '混油' : prof.skin}皮`);
    else if (score > 0) why.push(`适用范围覆盖${prof.skin}皮`);

    const tags = p.tags || [];
    const flags = p.flags || [];
    let needHits = 0;
    prof.needs.forEach((n) => {
      const how = matchNeed(p, n); if (!how) return;
      needHits++;
      if (how === 'tag') why.push(`直接对应「${n}」`);
      else if (how === 'flag') why.push(`含${n}常用有效成分`);
      else why.push(`属于${n}需要的品类`);
    });
    score += Math.min(needHits, 3) * 16;

    // 预算
    const price = Number(p.price) || 0;
    if (price > prof.budget) { if (strict) return null; score -= 60; warn.push(`单价 ${price} 元，超出你的 ${prof.budget} 元上限`); }
    else if (price <= prof.budget * 0.55) { score += 8; why.push(`价格 ${price} 元，预算内还能省一半`); }

    // 人群风险
    const risk = RISK_FLAGS[prof.skin];
    if (risk) {
      const hit = risk.flags.filter((f) => flags.includes(f));
      if (hit.length) { score -= hit.length * 22; warn.push(`${risk.why}（命中的标记：${hit.join('、')}）`); }
    }
    if (flags.includes('fragrance_free') || flags.includes('amino_acid_surfactant') || flags.includes('ceramide')) {
      score += 6;
      if (prof.skin === '敏感') why.push('温和配方，敏感期也能用');
    }

    // 特殊情况
    if (prof.flags.includes('pregnant') && (flags.includes('retinol') || flags.includes('acidic') || flags.includes('bha'))) {
      if (strict) return null;
      score -= 40; warn.push('孕期/哺乳期建议避开 A醇、水杨酸、酸类');
    }

    if (p.avoid) warn.push(`注意：${p.avoid}`);
    return { p, score, why: dedupe(why).slice(0, 3), warn: dedupe(warn) };
  }

  const dedupe = (a) => Array.from(new Set(a));

  const TIME_OF = {
    '防晒': ['am'], '粉底': ['am'], '遮瑕': ['am'], '定妆': ['am'], '腮红': ['am'], '唇': ['am'],
    '卸妆': ['pm'], '面膜': ['pm'], '洁面': ['am', 'pm'], '水': ['am', 'pm'], '精华': ['am', 'pm'], '眼霜': ['am', 'pm'], '面霜': ['am', 'pm'],
  };

  function buildPlan(prof, mode) {
    const planMode = mode || state.planMode || 'value';
    const byCat = {};
    state.products.forEach((p) => { (byCat[p.cat] = byCat[p.cat] || []).push(p); });

    const needMakeup = prof.needs.some((n) => n === '遮瑕' || n === '持妆');
    const cats = ['卸妆', '洁面', '水', '精华', '眼霜', '面膜', '面霜', '防晒'];
    if (needMakeup) cats.push('粉底', '遮瑕');
    if (prof.needs.includes('持妆')) cats.push('定妆');

    const plan = [];
    cats.forEach((cat) => {
      const cands = (byCat[cat] || [])
        .map((p) => scoreProduct(p, prof, true))
        .filter(Boolean)
        .sort((a, b) => (b.score - a.score) || (Number(a.p.price) - Number(b.p.price)));
      if (!cands.length) return;
      // 默认「够用就好」：取分最高的一件，同分取便宜的那支
      const best = cands[0];
      if (best.score < 20) return;
      let pick = best;
      if (planMode === 'max') {
        // 「预算内选更好的」：在分数不输 best 6 分、且仍然合格（≥20）的候选里，取最贵的一件
        const near = cands.filter((x) => x.score >= best.score - 6 && x.score >= 20);
        pick = near.reduce((a, b) => (Number(b.p.price) > Number(a.p.price) ? b : a), near[0]);
      }
      plan.push({ ...pick, cat, time: TIME_OF[cat] || ['am', 'pm'] });
    });
    return plan;
  }

  /* ---------- 冲突 ---------- */
  function checkConflicts(products, prof) {
    const out = [];
    const un = (x) => x.p || x; // 兼容「方案条目 {p}」与「原始产品」两种入参
    for (let i = 0; i < products.length; i++) {
      for (let j = i + 1; j < products.length; j++) {
        const A = un(products[i]), B = un(products[j]);
        const fa = A.flags || [], fb = B.flags || [];
        state.rules.forEach((r) => {
          const hit = (fa.includes(r.a) && fb.includes(r.b)) || (fa.includes(r.b) && fb.includes(r.a));
          if (hit) out.push({ level: r.level, title: r.title, why: r.why, fix: r.fix, key: r.id,
            a: A.id, b: B.id, aName: A.name, bName: B.name, aBrand: A.brand, bBrand: B.brand });
        });
      }
    }
    // 人群规则
    const pf = (prof && prof.flags) || [];
    products.map(un).forEach((P) => {
      const flags = P.flags || [];
      state.profileRules.forEach((r) => {
        const when = r.when === 'pregnant' ? pf.includes('pregnant')
          : r.when === 'post_medical' ? pf.includes('post_medical')
          : pf.includes(r.when);
        if (when && flags.includes(r.flag)) {
          out.push({ level: r.level, title: r.title, why: r.why, fix: r.fix, key: r.id, solo: true,
            aName: P.name, aBrand: P.brand });
        }
      });
    });
    const order = { high: 0, mid: 1, low: 2 };
    return out.sort((x, y) => order[x.level] - order[y.level]);
  }

  /* ---------- 通用渲染 ---------- */
  function renderStats() {
    const s = state.stats || {};
    const m = state.meta || {};
    const hero = $('#heroSample');
    if (hero) hero.textContent = s.valid ? s.valid.toLocaleString('zh-CN') : '—';
    const el = $('#dataStats'); if (!el) return;
    const cells = [
      { b: s.raw ? s.raw.toLocaleString('zh-CN') : '—', t: '原始评论' },
      { b: s.valid ? s.valid.toLocaleString('zh-CN') : '—', t: '清洗后有效评论' },
      { b: s.valid && s.raw ? (s.valid / s.raw * 100).toFixed(1) + '%' : '—', t: '有效留存率' },
      { b: s.notes ? s.notes : '—', t: '覆盖笔记' },
    ];
    if (m.products) {
      cells.push(
        { b: m.products, t: '产品' },
        { b: m.brands, t: '品牌' },
        { b: m.flags, t: '成分标记' },
        { b: m.cats, t: '品类' },
      );
    }
    el.innerHTML = cells.map((c) => `<div class="stat"><b>${c.b}</b><span>${c.t}</span></div>`).join('');

    const upd = $('#dataUpdated');
    if (upd) {
      if (!m.generatedAt) { upd.textContent = ''; }
      else {
        const days = Math.floor((Date.now() - new Date(m.generatedAt).getTime()) / 86400000);
        const stale = days > 45 ? `（已经 ${days} 天没刷新了，建议重跑一次）` : '';
        const who = m.pipeline ? `，由 <code>${esc(m.pipeline)}</code> 自动跑` : '';
        upd.innerHTML = `数据刷新于 <b>${esc(m.generatedAtText)}</b>${stale}。页面上的每个数字都来自 <code>data/*.json</code>${who}，没有写死在 HTML 里。`;
      }
    }
  }

  /* ---------- 数据页：后台运行记录 + 今日样本 ---------- */
  function renderCloud() {
    const h = state.history || {};
    const runs = Array.isArray(h.runs) ? h.runs.slice().reverse().slice(0, 8) : [];
    const log = $('#runLog');
    if (log) {
      if (!runs.length) {
        log.innerHTML = '<p class="empty">还没有运行记录。云端任务第一次跑完就会出现在这里。</p>';
      } else {
        const last = runs[0];
        const total = (h.runs || []).length;
        log.innerHTML = `<p class="runlog-head">最近一次：<b>${esc(last.atText)}</b> · 用时 ${last.seconds}s · 评论 ${last.comments ? last.comments.valid : '—'} 条 · 产品 ${last.products || '—'} 支 · ${last.ok ? '✓ 体检通过' : '✗ 有异常'}<span class="runlog-count">已累计 ${total} 次</span></p>
        <div class="runlog-table">${runs.map((r) => `<div class="runlog-row">
          <b>${esc(r.atText)}</b>
          <span>${r.comments ? r.comments.raw.toLocaleString('zh-CN') + ' → ' + r.comments.valid : '—'} 条${r.added ? ` <em class="plusn">+${r.added}</em>` : ''}</span>
          <span>${r.products || '—'} 支</span>
          <span>${r.seconds}s</span>
          <span class="${r.ok ? 'ok' : 'bad'}">${r.ok ? '✓' : '✗'}</span>
        </div>`).join('')}</div>`;
      }
    }

    const d = state.daily;
    const dq = $('#dailyQuotes');
    const dd = $('#dailyDate');
    const dh = $('#dailyHot');
    if (dd) dd.textContent = d && d.date ? `这批原话来自 ${d.date} 的那次云端运行；下次跑完换一批。` : '';
    if (dq) {
      if (!d || !(d.quotes || []).length) dq.innerHTML = '<li class="empty">还没有本周样本。</li>';
      else dq.innerHTML = d.quotes.map((q) => `<li><blockquote>${esc(q.text)}<span class="src">— ${esc(q.keyword || '小红书')} · 赞 ${q.like || 0}</span></blockquote>${(q.cats || []).length ? `<span class="qtag">${(q.cats || []).map(esc).join(' · ')}</span>` : ''}</li>`).join('');
    }
    if (dh) {
      if (!d || !(d.hotTerms || []).length) dh.innerHTML = '';
      else dh.innerHTML = `<span class="hotlabel">今日高频词</span>` + d.hotTerms.map((t) => `<span class="chip">${esc(t.term)} <b>${t.n}</b></span>`).join('');
    }
  }

  let toastEl, toastTimer;
  function toast(html) {
    if (!toastEl) { toastEl = document.createElement('div'); toastEl.className = 'toast'; document.body.appendChild(toastEl); }
    toastEl.innerHTML = html;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2800);
  }

  const LEVEL_TXT = { high: '不建议同时用', mid: '需要错开', low: '注意即可' };

  function renderConflicts(box, list) {
    if (!box) return;
    if (!list.length) {
      box.innerHTML = `<div class="conflict ok"><p class="cf-title">✓ 没发现成分冲突</p>
        <p class="cf-body">当前这几件可以同时用。仍建议新产品先在耳后或下颌线试 2-3 天。</p></div>`;
      return;
    }
    box.innerHTML = list.map((c) => {
      const ev = state.evidence[c.key] || state.evidence[c.key + '_conflict'];
      const quotes = ev && ev.quotes ? ev.quotes.slice(0, 2) : [];
      return `<div class="conflict ${c.level}">
        <p class="cf-title">${c.solo ? esc(c.aBrand + ' ' + c.aName) : esc(c.aBrand + ' ' + c.aName) + ' × ' + esc(c.bBrand + ' ' + c.bName)}
          <span class="badge">${LEVEL_TXT[c.level] || ''}</span></p>
        <p class="cf-body"><b>${esc(c.title)}</b>。${esc(c.why)}</p>
        <p class="cf-fix">怎么办：${esc(c.fix)}</p>
        ${quotes.length ? `<details class="evidence"><summary>看 ${quotes.length} 条用户原话</summary>
          ${quotes.map((q) => `<blockquote>${esc(q.text)}<span class="src">— ${esc(q.note || '小红书')} · 赞 ${q.likes || 0}</span></blockquote>`).join('')}
        </details>` : ''}
      </div>`;
    }).join('');
  }

  /* ---------- 首页 ---------- */
  function initHome() {
    renderStats();
  }

  /* ---------- 方案页 ---------- */
  function profileLine(prof) {
    const parts = [];
    parts.push(`肤质 <b>${esc(prof.skin)}</b>`);
    if (prof.needs.length) parts.push(`诉求 <b>${prof.needs.map(esc).join(' / ')}</b>`);
    parts.push(`预算 <b>${prof.budget} 元/件</b>`);
    const f = [];
    if (prof.flags.includes('pregnant')) f.push('孕期');
    if (prof.flags.includes('post_medical')) f.push('术后两周内');
    if (f.length) parts.push(`特殊 <b>${f.join('、')}</b>`);
    return parts.join(' · ') + '<br><span style="color:#948b84;font-size:12.5px">下面是按「先过滤、再排序、最后查冲突」三步生成的方案，点每件产品可看推荐理由。</span>';
  }

  function renderPlan(prof, opts = {}) {
    const plan = buildPlan(prof);
    state.plan = plan;
    const result = $('#result');
    if (!result) return;
    result.classList.remove('hidden');
    $('#profileLine').innerHTML = profileLine(prof);

    // 候选池：让「方案里的东西是哪来的」说得出口
    const pool = state.products.filter((p) => skinFit(p, prof.skin) > 0 && Number(p.price) <= prof.budget);
    const total = plan.reduce((s, x) => s + (Number(x.p.price) || 0), 0);
    const poolLine = $('#poolLine');
    if (poolLine) {
      poolLine.innerHTML = `<span class="pool-ic">❀</span>全库 <b>${state.products.length}</b> 支里，先按「适合${esc(prof.skin)}皮 + 单件 ≤ ${prof.budget} 元」筛出 <b>${pool.length}</b> 支候选，再在每个使用环节里各取一件；这套一共 <b>${total} 元</b>（预算是单件上限，不是总价）。`
        + (state.planMode === 'max'
          ? '当前是「预算内选更好的」：同样对症的候选里，优先用贵一点的那支。'
          : '当前是「够用就好」：每件都取了对症里最便宜的那支。想在这一档里换贵一点的，切到「预算内 · 选更好的」。');
    }

    const chosen = plan.map((x) => x.p);
    const conflicts = checkConflicts(chosen, prof);
    renderConflicts($('#conflictBox'), conflicts);

    // 诉求缺口：某个诉求在这套方案里没有任何产品覆盖
    const gaps = (prof.needs || []).filter((n) => !chosen.some((p) => matchNeed(p, n)));
    $('#planNotes').innerHTML = gaps.length ? `<p class="hint" style="color:#b4761b">这套方案没有覆盖到你选的「${gaps.map(esc).join('、')}」：可能是预算不够（这类单品普遍偏贵），也可能是当前预算内没有适合你肤质的选项。可以调高预算，或先把这一项放一放，别为了凑齐买错东西。</p>` : '';

    const planSorted = [...plan].sort((a, b) => orderIdx(a.cat) - orderIdx(b.cat));

    const stepHTML = (x, i) => {
      const fit = Math.max(52, Math.min(97, Math.round(52 + x.score * 0.55)));
      const t = x.time || ['am', 'pm'];
      const badge = (k, txt) => `<span class="tbadge ${t.includes(k) ? 'on' : ''}">${txt}</span>`;
      return `<div class="step" data-i="${i}">
      <div class="step-head">
        <div>
          <div class="step-cat"><span class="step-no">${i + 1}</span>${esc(x.cat)} ${badge('am', '早')}${badge('pm', '晚')}</div>
          <div class="step-name">${esc(x.p.brand)} ${esc(x.p.name)}</div>
          <div class="step-meta">${x.p.price} 元 / ${esc(x.p.size || '')} · 契合度 ${fit}</div>
        </div>
        <button class="plus" type="button">为什么</button>
      </div>
      <div class="why"><ul>${x.why.map((w) => `<li>${esc(w)}</li>`).join('')}${x.warn.map((w) => `<li style="color:#b4761b">${esc(w)}</li>`).join('')}</ul></div>
    </div>`;
    };

    $('#routineList').innerHTML = planSorted.length ? planSorted.map(stepHTML).join('') : '<p class="empty">这个预算和肤质下没有匹配的产品，试着调高预算或换一个肤质选项。</p>';

    $$('.step .plus').forEach((b) => b.addEventListener('click', () => {
      const step = b.closest('.step'); step.classList.toggle('open');
      b.textContent = step.classList.contains('open') ? '收起' : '为什么';
    }));
    $$('.step').forEach((el) => {
      const item = planSorted[Number(el.dataset.i)];
      if (!item) return;
      el.title = '双击加入化妆台';
      el.addEventListener('dblclick', () => { if (addToCabinet(item.p.id)) toast('已加入化妆台 · <a href="cabinet.html">去看看</a>'); });
    });

    if (opts.scroll !== false) result.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  const orderIdx = (cat) => { const i = state.order.indexOf(cat); return i < 0 ? 99 : i; };

  function initPlan() {
    const on = (group) => state.quiz[group] || [];
    // 回填
    // 注意：data-group 在容器 .chips 上，chip 本身只有 data-val
    if (state.quiz.skin) {
      const b = $(`.chips[data-group="skin"] .chip[data-val="${state.quiz.skin}"]`); if (b) b.classList.add('on');
    }
    on('needs').forEach((v) => { const b = $(`.chips[data-group="needs"] .chip[data-val="${v}"]`); if (b) b.classList.add('on'); });
    on('flags').forEach((v) => { const b = $(`.chips[data-group="flags"] .chip[data-val="${v}"]`); if (b) b.classList.add('on'); });
    if (state.quiz.budget) { $('#budget').value = state.quiz.budget; $('#budgetOut').textContent = state.quiz.budget + ' 元'; }
    // 「预算怎么用」：默认省钱，存档里有就按存档来
    if (state.planMode !== 'max') state.planMode = 'value';
    const modeBtn = $(`.chips[data-group="mode"] .chip[data-val="${state.planMode}"]`);
    if (modeBtn) { $$('.chips[data-group="mode"] .chip').forEach((b) => b.classList.toggle('on', b === modeBtn)); }

    $$('.chips').forEach((group) => {
      const g = group.dataset.group;
      group.addEventListener('click', (e) => {
        const btn = e.target.closest('.chip'); if (!btn) return;
        const v = btn.dataset.val;
        if (g === 'mode') {
          $$('.chip', group).forEach((b) => b.classList.toggle('on', b === btn));
          state.planMode = v === 'max' ? 'max' : 'value';
          save();
          if (!$('#result').classList.contains('hidden') && state.quiz.skin) renderPlan(state.quiz, { scroll: false });
          return;
        }
        if (g === 'skin') {
          $$('.chip', group).forEach((b) => b.classList.toggle('on', b === btn));
          state.quiz.skin = v;
        } else if (g === 'needs') {
          const isOn = !btn.classList.contains('on');
          if (isOn && state.quiz.needs.length >= 3) { flashTip('最多选 3 个，先挑最困扰你的'); return; }
          btn.classList.toggle('on', isOn);
          state.quiz.needs = $$('.chip.on', group).map((b) => b.dataset.val);
        } else {
          btn.classList.toggle('on');
          state.quiz.flags = $$('.chip.on', group).map((b) => b.dataset.val);
        }
        updateTip(); save();
      });
    });

    $('#budget').addEventListener('input', (e) => {
      state.quiz.budget = Number(e.target.value);
      $('#budgetOut').textContent = state.quiz.budget + ' 元';
      save();
      // 已经在看方案：拖着滑杆就能看到变化，不用再点一次
      if (state.quiz.skin && !$('#result').classList.contains('hidden')) renderPlan(state.quiz, { scroll: false });
    });

    $('#buildBtn').addEventListener('click', () => {
      if (!state.quiz.skin) { flashTip('先选一个肤质'); return; }
      if (!state.quiz.needs.length) state.quiz.needs = ['保湿'];
      renderPlan(state.quiz);
      save();
    });

    $('#resetBtn').addEventListener('click', () => {
      state.quiz = { skin: '', needs: [], budget: 300, flags: [] };
      state.planMode = 'value';
      $$('.chip').forEach((b) => b.classList.remove('on'));
      const vm = $('.chips[data-group="mode"] .chip[data-val="value"]'); if (vm) vm.classList.add('on');
      $('#budget').value = 300; $('#budgetOut').textContent = '300 元';
      $('#result').classList.add('hidden');
      updateTip(); save();
    });

    updateTip();
    // 之前选过肤质：直接把上次的方案摆出来，不用再点一次
    if (state.quiz.skin) {
      if (!state.quiz.needs.length) state.quiz.needs = ['保湿'];
      renderPlan(state.quiz, { scroll: false });
    }
  }

  let tipTimer;
  function flashTip(msg) {
    const t = $('#quizTip'); if (!t) return;
    t.textContent = msg; t.style.color = '#b3392f';
    clearTimeout(tipTimer);
    tipTimer = setTimeout(() => { t.style.color = ''; updateTip(); }, 2200);
  }

  function updateTip() {
    const b = $('#buildBtn'); if (!b) return;
    b.disabled = !state.quiz.skin;
    if (!state.quiz.skin) $('#quizTip').textContent = '请先选择肤质';
    else $('#quizTip').textContent = state.quiz.needs.length ? '' : '不选诉求时默认按基础保湿配';
  }

  /* ---------- 化妆台 ---------- */
  function addToCabinet(id) {
    if (!id || state.cabinet.includes(id)) return false;
    state.cabinet.push(id);
    save();
    if (PAGE === 'cabinet') renderCabinet();
    return true;
  }

  function cabItems() {
    return state.cabinet.map((id) => state.products.find((p) => p.id === id)).filter(Boolean);
  }

  function renderCabinet() {
    const list = $('#cabList'); if (!list) return;
    const items = cabItems();
    list.innerHTML = items.length ? items.map((p) => `
      <div class="cab-item">
        <span><b>${esc(p.brand)} ${esc(p.name)}</b> <small>${esc(p.cat)} · ${p.price}元</small></span>
        <button class="rm" data-id="${esc(p.id)}" type="button">移出</button>
      </div>`).join('') : '<p class="empty">还没有产品。可以先把方案里的产品加进来试试。</p>';

    $$('#cabList .rm').forEach((b) => b.addEventListener('click', () => {
      state.cabinet = state.cabinet.filter((x) => x !== b.dataset.id); renderCabinet(); save();
    }));

    renderConflicts($('#cabConflict'), checkConflicts(items, state.quiz));
  }

  function initCabinet() {
    const sel = $('#addSelect');
    if (sel) {
      const cats = {};
      state.products.forEach((p) => { (cats[p.cat] = cats[p.cat] || []).push(p); });
      sel.innerHTML = '<option value="">选择一件正在用的产品…</option>' +
        Object.keys(cats).map((c) => `<optgroup label="${esc(c)}">${cats[c].map((p) =>
          `<option value="${esc(p.id)}">${esc(p.brand)} ${esc(p.name)} · ${esc(p.cat)} · ${p.price}元</option>`).join('')}</optgroup>`).join('');
    }
    const btn = $('#addBtn');
    if (btn) btn.addEventListener('click', () => {
      const v = $('#addSelect').value; if (!v) return;
      addToCabinet(v);
      $('#addSelect').value = '';
      toast('已加入 · 下面就是最新冲突检查');
    });
    const clr = $('#clearCab');
    if (clr) clr.addEventListener('click', () => { state.cabinet = []; renderCabinet(); save(); });
    renderCabinet();
  }

  /* ---------- 检索 ---------- */
  const FLAG_ZH = {
    acidic: '酸类', bha: '水杨酸', aha: '果酸', retinol: 'A醇/视黄醇', niacinamide_high: '高浓度烟酰胺',
    vitc_high: '高浓度VC', ceramide: '神经酰胺', ha: '玻尿酸', panthenol: '泛醇', centella: '积雪草',
    peptide: '胜肽', pro_xylane: '玻色因', arbutin: '熊果苷', tranexamic: '氨甲环酸', alcohol: '酒精',
    fragrance: '香精', fragrance_free: '无香精', soap_base: '皂基', amino_acid_surfactant: '氨基酸表活',
    oil_cleanser: '油类洁面', physical: '物理防晒', powder: '粉体', high_ph: '高 pH', low_ph: '弱酸性',
    mild_exfoliant: '温和去角质', weak_acid: '弱酸', ferment: '发酵成分', mineral_water: '温泉水',
    micellar: '胶束水', repair: '修护', brightening_mild: '温和提亮', spf50: 'SPF50', spf48: 'SPF48',
    waterproof: '防水', foundation_matte: '哑光粉底', concealer: '遮瑕膏', blush: '腮红', lip: '唇妆',
  };

  // 同义词：搜「A醇」也能搜到标着 retinol 的产品
  const SYN = {
    'a醇': ['retinol', '视黄醇', '抗老'], '视黄醇': ['retinol', 'a醇'], '早c晚a': ['vitc_high', 'retinol'],
    '水杨酸': ['bha', '酸类', '祛痘'], '刷酸': ['acidic', 'bha', '果酸'],
    '果酸': ['acidic', 'aha'], '烟酰胺': ['niacinamide_high'], 'vc': ['vitc_high', '维生素c'],
    '维c': ['vitc_high', 'vc'], '神经酰胺': ['ceramide', '屏障'], '玻尿酸': ['ha', '透明质酸', '补水'],
    '透明质酸': ['ha', '玻尿酸'], '积雪草': ['centella', '舒缓'], '胜肽': ['peptide'],
    '敏感': ['敏感', '修护', '无香精'], '敏感肌': ['敏感', '修护', '无香精'],
    '痘': ['痘', '祛痘', '闭口'], '痘肌': ['痘', '祛痘', '闭口'],
    '干': ['干', '保湿', '补水'], '干皮': ['干', '保湿', '补水'],
    '油': ['油', '控油', '清爽'], '油皮': ['油', '控油', '清爽'], '混油': ['混油', '油', '控油'], '黑头': ['毛孔', '疏通'], '防晒': ['防晒', 'spf'],
    '平价': ['平价', '学生'], '孕妇': ['pregnant'], '医美': ['术后', '修护'],
    // 品牌的老名字 / 外文缩写：搜「玉兰油」也该出 OLAY
    '玉兰油': ['olay'], 'sk2': ['sk-ii'], 'skii': ['sk-ii'], 'cpb': ['肌肤之钥'], 'fancl': ['芳珂'],
    'lamer': ['海蓝之谜'], 'hr': ['赫莲娜'], 'anessa': ['安耐晒'], '安热沙': ['安耐晒'],
    '契尔氏': ['科颜氏'], 'the ordinary': ['ordinary'], 'ordinary': ['the ordinary'],
    '男生': ['男士'], '男的': ['男士'], '男朋友': ['男士'], '男士': ['男士'],
  };

  const FIELD_W = [['name', 6], ['brand', 5], ['alias', 5], ['tags', 4], ['flagsZh', 4], ['cat', 3], ['key', 3], ['skin', 2], ['avoid', 1]];

  function fieldText(rec, f) {
    const p = rec.p;
    if (f === 'flagsZh') return rec.flagsZh.join(' ');
    if (f === 'alias') return p.alias || '';
    if (f === 'tags') return (p.tags || []).join(' ');
    if (f === 'avoid') return (p.avoid || []).join(' ');
    if (f === 'skin') return (p.skin || []).join(' ');
    return p[f] || '';
  }

  function buildIndex() {
    state.idx = state.products.map((p) => ({
      p,
      // 中文名和原始标记都进索引：搜「早C晚A」走 retinol、搜「A醇」走中文名
      flagsZh: (p.flags || []).map((f) => FLAG_ZH[f] || f.replace(/_/g, ' ')).concat(p.flags || []),
    }));
  }

  function tokensOf(q) {
    const raw = String(q || '').toLowerCase().trim();
    if (!raw) return [];
    // 每个词一组（原词 + 同义词），多词之间按「且」处理
    return raw.split(/\s+/).filter(Boolean).map((t) => ({ t, alts: SYN[t] || [] }));
  }

  function scoreRec(rec, groups) {
    let score = 0, matched = 0;
    const hits = [];
    const related = [];
    groups.forEach((g) => {
      let best = 0, bestTerm = '', viaAlt = false;
      [g.t, ...g.alts].forEach((c, i) => {
        const w = i === 0 ? 1 : 0.72;
        FIELD_W.forEach(([f, fw]) => {
          const cand = fw * w;
          if (cand <= best) return;
          if (String(fieldText(rec, f)).toLowerCase().includes(c)) { best = cand; bestTerm = c; viaAlt = i > 0; }
        });
      });
      if (best) {
        matched++; score += best;
        if (viaAlt) related.push(bestTerm);
        else if (best >= 3) hits.push(bestTerm);
      }
    });
    return { score, hits, matched, related };
  }

  function hl(text, hits) {
    let out = esc(text);
    (hits || []).slice(0, 6).forEach((h) => {
      if (!h) return;
      const safe = h.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      out = out.replace(new RegExp(safe, 'gi'), (m) => `<mark>${m}</mark>`);
    });
    return out;
  }

  function filteredRows() {
    const s = state.search;
    const tokens = tokensOf(s.q);
    const rows = [];
    state.idx.forEach((rec) => {
      const p = rec.p;
      if (s.cat && p.cat !== s.cat) return;
      if (s.skin) {
        const ok = SKIN_ALIAS[s.skin] || [s.skin];
        if (!(p.skin || []).some((x) => ok.includes(x))) return;
      }
      if (s.max && Number(p.price) > Number(s.max)) return;
      const { score, hits, matched, related } = scoreRec(rec, tokens);
      if (tokens.length && matched < tokens.length) return;
      rows.push({ p, rec, score, hits, related });
    });
    const by = s.sort;
    rows.sort((a, b) => {
      if (by === 'priceAsc') return a.p.price - b.p.price;
      if (by === 'priceDesc') return b.p.price - a.p.price;
      if (tokens.length) return b.score - a.score || orderIdx(a.p.cat) - orderIdx(b.p.cat);
      return orderIdx(a.p.cat) - orderIdx(b.p.cat) || a.p.price - b.p.price;
    });
    return rows;
  }

  function detailHTML(p) {
    const flagsZh = (p.flags || []).map((f) => FLAG_ZH[f] || f);
    const cab = cabItems();
    let cfLine = '还没有加入化妆台的产品，加进来就能立刻比对。';
    if (cab.length && !cab.some((x) => x.id === p.id)) {
      const list = checkConflicts([...cab, p], state.quiz).filter((c) => c.a === p.id || c.b === p.id);
      cfLine = list.length
        ? list.map((c) => {
            const other = c.a === p.id ? c.bBrand + ' ' + c.bName : c.aBrand + ' ' + c.aName;
            return `<b style="color:#b4485a">与「${esc(other)}」${esc(c.title)}</b>：${esc(c.fix)}`;
          }).join('<br>')
        : '和化妆台里的几件没有已知冲突。';
    } else if (cab.some((x) => x.id === p.id)) {
      cfLine = '已经在你的化妆台里了。';
    }
    return `<dl>
      <dt>适合肤质</dt><dd>${(p.skin || []).map(esc).join(' · ') || '—'}</dd>
      <dt>成分标记</dt><dd>${flagsZh.length ? flagsZh.map((f) => `<span class="flag">${esc(f)}</span>`).join('') : '—'}</dd>
      <dt>要注意</dt><dd>${(p.avoid || []).map(esc).join('；') || '没有特别的注意事项'}</dd>
      <dt>与化妆台</dt><dd>${cfLine}</dd>
    </dl>`;
  }

  function cardHTML(row) {
    const p = row.p;
    const inCab = state.cabinet.includes(p.id);
    return `<article class="pcard" data-id="${esc(p.id)}">
      <div class="pc-top">
        <div>
          <div class="pc-brand" data-brand="${esc(p.brand)}" title="看这个品牌的全部产品">${hl(p.brand, row.hits)}${p.alias ? `<span class="pc-alias">又名 ${esc(p.alias)}</span>` : ''}</div>
          <h3 class="pc-name">${hl(p.name, row.hits)}</h3>
        </div>
        <div class="pc-price">¥${p.price}<small>/${esc(p.size || '')}</small></div>
      </div>
      <div class="pc-meta">
        <span class="pill cat" data-cat="${esc(p.cat)}">${esc(p.cat)}</span>
        ${(p.skin || []).slice(0, 4).map((s) => `<span class="pill skin">${esc(s)}</span>`).join('')}
        ${(p.tags || []).filter((t) => t !== p.cat).slice(0, 2).map((t) => `<span class="pill">${hl(t, row.hits)}</span>`).join('')}
      </div>
      <p class="pc-key">${hl(p.key || (p.tags || []).join('、'), row.hits)}</p>
      ${(row.related || []).length ? `<p class="pc-why">关联：${row.related.slice(0, 2).map(esc).join(' / ')}</p>` : ''}
      <div class="pc-acts">
        <button class="mini add${inCab ? ' on' : ''}" type="button" ${inCab ? 'disabled' : ''}>${inCab ? '已在化妆台' : '加入化妆台'}</button>
        <button class="mini more" type="button">成分与避雷</button>
      </div>
      <div class="pc-detail"></div>
    </article>`;
  }

  /* 只命中其中一部分词时兜底：别让一句话只差一个字就变成"什么都没有" */
  function softFilteredRows() {
    const s = state.search;
    const tokens = tokensOf(s.q);
    if (!tokens.length) return [];
    const rows = [];
    state.idx.forEach((rec) => {
      const p = rec.p;
      if (s.cat && p.cat !== s.cat) return;
      if (s.skin) {
        const ok = SKIN_ALIAS[s.skin] || [s.skin];
        if (!(p.skin || []).some((x) => ok.includes(x))) return;
      }
      if (s.max && Number(p.price) > Number(s.max)) return;
      const r = scoreRec(rec, tokens);
      if (r.matched < 1) return;
      rows.push({ p, rec, score: r.score, hits: r.hits, related: r.related, matched: r.matched });
    });
    rows.sort((a, b) => b.matched - a.matched || b.score - a.score);
    return rows.slice(0, 24);
  }

  /* 一整串糊在一起搜（「兰蔻粉水」「安耐晒金瓶」）：按二字片段算重合度 */
  function fuzzySingleRows(q) {
    const s = state.search;
    const ql = String(q || '').toLowerCase().replace(/\s+/g, '');
    if (ql.length < 2) return [];
    const grams = [...new Set(bigrams(ql))];
    if (grams.length < 2) return [];
    const rows = [];
    state.idx.forEach((rec) => {
      const p = rec.p;
      if (s.cat && p.cat !== s.cat) return;
      if (s.skin) {
        const ok = SKIN_ALIAS[s.skin] || [s.skin];
        if (!(p.skin || []).some((x) => ok.includes(x))) return;
      }
      if (s.max && Number(p.price) > Number(s.max)) return;
      let score = 0;
      const hits = [];
      let allHit = 0;
      grams.forEach((g) => {
        let bestW = 0, bestF = '';
        FIELD_W.forEach(([f, fw]) => {
          if (fw <= bestW) return;
          if (String(fieldText(rec, f)).toLowerCase().includes(g)) { bestW = fw; bestF = f; }
        });
        if (bestW) {
          allHit++;
          score += bestW;
          if (bestW >= 4) hits.push(g);
        }
      });
      const ratio = allHit / grams.length;
      if (ratio < 0.5 || (grams.length >= 4 && allHit < 2)) return;
      rows.push({ p, rec, score: score * ratio, hits, related: [] });
    });
    rows.sort((a, b) => b.score - a.score);
    return rows.slice(0, 12);
  }

  const BIGRAM_CACHE = {};
  function bigrams(s) {
    if (BIGRAM_CACHE[s]) return BIGRAM_CACHE[s];
    const g = [];
    for (let i = 0; i < s.length - 1; i++) g.push(s.slice(i, i + 2));
    if (s.length === 1) g.push(s);
    BIGRAM_CACHE[s] = g;
    return g;
  }

  function dice(a, b) {
    const A = bigrams(a).slice(), B0 = bigrams(b);
    if (!A.length || !B0.length) return 0;
    const B = B0.slice();
    let hit = 0;
    A.forEach((x) => {
      const i = B.indexOf(x);
      if (i >= 0) { hit++; B.splice(i, 1); }
    });
    return (2 * hit) / (A.length + B0.length);
  }

  /* 打错一个字的品牌名照样能给出"你是不是想找" */
  function suggestTerms(q) {
    const tokens = tokensOf(q);
    const words = tokens.length ? tokens.map((x) => x.t) : [String(q || '').trim()].filter(Boolean);
    const cand = new Set();
    state.products.forEach((p) => { cand.add(p.brand); if (p.alias) cand.add(p.alias); });
    state.products.forEach((p) => { (p.tags || []).forEach((t) => cand.add(t)); (p.flags || []).forEach((f) => cand.add(FLAG_ZH[f] || f)); p.skin && p.skin.forEach((s) => cand.add(s)); cand.add(p.cat); });
    const out = [];
    cand.forEach((c) => {
      if (!c || c.length < 2) return;
      let best = 0;
      words.forEach((w) => {
        if (c === w) return;
        const d = dice(w, c);
        const share = [...new Set(w)].filter((ch) => c.includes(ch)).length / Math.max(new Set(w).size, 1);
        const bump = c[0] === w[0] ? 0.08 : 0;
        best = Math.max(best, d * 0.75 + share * 0.25 + bump);
      });
      if (best >= 0.42) out.push({ c, s: best });
    });
    out.sort((a, b) => b.s - a.s);
    const seen = new Set();
    return out.filter((x) => (seen.has(x.c) ? false : (seen.add(x.c), true))).slice(0, 5).map((x) => x.c);
  }

  function renderSearch() {
    const s = state.search;
    const box = $('#searchResults'); if (!box) return;
    let rows = filteredRows();
    let soft = false;
    let fuzzy = false;
    if (!rows.length && tokensOf(s.q).length > 1) {
      const alt = softFilteredRows();
      if (alt.length) { rows = alt; soft = true; }
    }
    if (!rows.length && tokensOf(s.q).length === 1) {
      const alt = fuzzySingleRows(s.q);
      if (alt.length) { rows = alt; fuzzy = true; }
    }
    const parts = [];
    if (soft) parts.push(`没有一支同时满足「<b>${esc(s.q)}</b>」，下面是只命中其中一部分的 <b>${rows.length}</b> 支`);
    else if (fuzzy) parts.push(`没有完全对上「<b>${esc(s.q)}</b>」，按字面最接近的 <b>${rows.length}</b> 支`);
    else if (s.q) parts.push(`关于「<b>${esc(s.q)}</b>」找到 <b>${rows.length}</b> 支`);
    else parts.push(`共 <b>${rows.length}</b> 支产品`);
    if (s.cat) parts.push(`品类 ${esc(s.cat)}`);
    if (s.skin) parts.push(`适合 ${esc(s.skin)}`);
    if (s.max) parts.push(`${s.max} 元以内`);
    $('#searchMeta').innerHTML = parts.join(' · ');
    box.innerHTML = rows.map(cardHTML).join('');
    const empty = $('#searchEmpty');
    if (!empty) return;
    const none = rows.length === 0;
    empty.hidden = !none;
    if (!none) return;
    const sug = s.q ? suggestTerms(s.q) : [];
    const onlyFilter = !s.q && (s.cat || s.skin || s.max);
    empty.innerHTML = `<b>${onlyFilter ? '当前这几个筛选条件叠在一起，没有剩下的产品' : `没有找到「${esc(s.q)}」对应的产品`}。</b>`
      + (sug.length ? `<div class="sugrow">你是不是想找：${sug.map((x) => `<button class="sugchip" type="button" data-q="${esc(x)}">${esc(x)}</button>`).join('')}</div>` : '')
      + `<div class="sugrow">也可以试试：${['水杨酸', '敏感肌 防晒', '平价 精华', '神经酰胺', '控油 洁面'].map((x) => `<button class="sugchip" type="button" data-q="${esc(x)}">${esc(x)}</button>`).join('')}</div>`
      + `<div class="sugrow"><button class="btn ghost tiny" type="button" data-reset="1">重置筛选</button></div>`;
  }

  /* 把筛选状态写进地址栏：刷新、分享、后退都还在 */
  function writeURL() {
    const s = state.search;
    const p = new URLSearchParams();
    if (s.q) p.set('q', s.q);
    if (s.cat) p.set('cat', s.cat);
    if (s.skin) p.set('skin', s.skin);
    if (s.max) p.set('max', s.max);
    if (s.sort && s.sort !== 'match') p.set('sort', s.sort);
    const qs = p.toString();
    history.replaceState(null, '', qs ? 'search.html?' + qs : 'search.html');
  }

  function readURL() {
    const p = new URLSearchParams(location.search);
    state.search.q = p.get('q') || '';
    state.search.cat = p.get('cat') || '';
    state.search.skin = p.get('skin') || '';
    state.search.max = p.get('max') || '';
    state.search.sort = p.get('sort') || 'match';
  }

  function setQuery(v) {
    state.search.q = v;
    const inp = $('#q');
    if (inp && inp.value !== v) inp.value = v;
    const clr = $('#qClear'); if (clr) clr.classList.toggle('show', !!v);
    renderSearch(); writeURL();
  }

  function syncSearchCabinet() {
    if (!state.idx || !state.idx.length) return;
    $$('#searchResults .pcard').forEach((card) => {
      const inCab = state.cabinet.includes(card.dataset.id);
      const btn = card.querySelector('.mini.add');
      if (btn) {
        btn.disabled = inCab;
        btn.classList.toggle('on', inCab);
        btn.textContent = inCab ? '已在化妆台' : '加入化妆台';
      }
    });
  }

  function initSearch() {
    if (!$('#searchResults')) return;
    readURL();

    const cats = Array.from(new Set(state.products.map((p) => p.cat))).sort((a, b) => orderIdx(a) - orderIdx(b));
    $('#fCat').innerHTML = '<option value="">全部品类</option>' + cats.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('');
    const skins = Array.from(new Set(state.products.flatMap((p) => p.skin || [])));
    $('#fSkin').innerHTML = '<option value="">不限肤质</option>' + skins.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('');

    const nBrand = new Set(state.products.map((p) => p.brand)).size;
    const nFlag = new Set(state.products.flatMap((p) => p.flags || [])).size;
    const scoped = $('#seScoped');
    if (scoped) {
      scoped.innerHTML = `<b>${state.products.length}</b> 支产品 · <b>${nBrand}</b> 个品牌 · <b>${nFlag}</b> 个成分标记，全站可搜。搜的是<b>成分和适用面</b>，不是销量榜。`;
    }

    $('#q').value = state.search.q;
    $('#qClear').classList.toggle('show', !!state.search.q);
    $('#fCat').value = state.search.cat;
    $('#fSkin').value = state.search.skin;
    $('#fMax').value = state.search.max;
    $('#fSort').value = state.search.sort;
    if (state.search.skin) $('#fMySkin').classList.add('on');

    const hot = ['水杨酸', 'A醇', '敏感肌 防晒', '平价 精华', '神经酰胺', '烟酰胺', '控油 洁面', '遮瑕'];
    $('#hotChips').innerHTML = hot.map((h) => `<button class="hotchip" type="button">${esc(h)}</button>`).join('');

    let t;
    const debounce = () => { clearTimeout(t); t = setTimeout(() => { state.search.q = $('#q').value; $('#qClear').classList.toggle('show', !!state.search.q); renderSearch(); writeURL(); }, 130); };
    $('#q').addEventListener('input', debounce);
    $('#q').addEventListener('keydown', (e) => { if (e.key === 'Enter') { clearTimeout(t); state.search.q = e.target.value; renderSearch(); writeURL(); } });
    $('#qClear').addEventListener('click', () => { setQuery(''); $('#q').focus(); });
    $('#hotChips').addEventListener('click', (e) => {
      const b = e.target.closest('.hotchip'); if (!b) return;
      setQuery(b.textContent.trim());
    });

    $('#searchEmpty').addEventListener('click', (e) => {
      const sug = e.target.closest('.sugchip');
      if (sug) {
        // 建议词是「从空白重来」，先把可能互相卡死的筛选一起清掉
        state.search.cat = ''; state.search.skin = ''; state.search.max = '';
        $('#fCat').value = ''; $('#fSkin').value = ''; $('#fMax').value = '';
        $('#fMySkin').classList.remove('on');
        setQuery(sug.dataset.q);
        return;
      }
      if (e.target.closest('[data-reset]')) {
        state.search = { q: '', cat: '', skin: '', max: '', sort: 'match' };
        $('#q').value = ''; $('#qClear').classList.remove('show');
        $('#fCat').value = ''; $('#fSkin').value = ''; $('#fMax').value = ''; $('#fSort').value = 'match';
        $('#fMySkin').classList.remove('on');
        renderSearch(); writeURL();
      }
    });

    $('#fCat').addEventListener('change', (e) => { state.search.cat = e.target.value; renderSearch(); writeURL(); });
    $('#fSkin').addEventListener('change', (e) => { state.search.skin = e.target.value; renderSearch(); writeURL(); });
    $('#fMax').addEventListener('change', (e) => { state.search.max = e.target.value; renderSearch(); writeURL(); });
    $('#fSort').addEventListener('change', (e) => { state.search.sort = e.target.value; renderSearch(); writeURL(); });
    $('#fMySkin').addEventListener('click', () => {
      const b = $('#fMySkin');
      if (state.search.skin) {
        state.search.skin = '';
        $('#fSkin').value = '';
        b.classList.remove('on');
        renderSearch(); writeURL();
        return;
      }
      if (!state.quiz.skin) {
        b.textContent = '先去「配一套」选个肤质';
        setTimeout(() => { b.textContent = '只看适合我的肤质'; }, 2200);
        return;
      }
      state.search.skin = state.quiz.skin;
      $('#fSkin').value = state.quiz.skin;
      b.classList.add('on');
      renderSearch(); writeURL();
    });
    $('#fReset').addEventListener('click', () => {
      state.search = { q: '', cat: '', skin: '', max: '', sort: 'match' };
      $('#q').value = ''; $('#qClear').classList.remove('show');
      $('#fCat').value = ''; $('#fSkin').value = ''; $('#fMax').value = ''; $('#fSort').value = 'match';
      $('#fMySkin').classList.remove('on');
      renderSearch(); writeURL();
    });

    $('#searchResults').addEventListener('click', (e) => {
      const catPill = e.target.closest('.pill.cat');
      if (catPill) {
        state.search.cat = catPill.dataset.cat;
        $('#fCat').value = state.search.cat;
        renderSearch(); writeURL();
        return;
      }
      const brand = e.target.closest('.pc-brand');
      if (brand) {
        $('#q').value = brand.dataset.brand;
        state.search.q = brand.dataset.brand;
        $('#qClear').classList.add('show');
        renderSearch(); writeURL();
        return;
      }
      const card = e.target.closest('.pcard'); if (!card) return;
      const p = state.products.find((x) => x.id === card.dataset.id); if (!p) return;
      const add = e.target.closest('.mini.add');
      if (add && !add.disabled) {
        addToCabinet(p.id);
        add.textContent = '已在化妆台'; add.classList.add('on'); add.disabled = true;
        toast('已加入化妆台 · <a href="cabinet.html">去看看冲突</a>');
        return;
      }
      if (e.target.closest('.mini.more')) {
        const d = card.querySelector('.pc-detail');
        if (!d.innerHTML) d.innerHTML = detailHTML(p);
        d.classList.toggle('open');
        e.target.closest('.mini.more').textContent = d.classList.contains('open') ? '收起' : '成分与避雷';
      }
    });
    $('#searchResults').addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const t = e.target.closest('.pill.cat, .pc-brand');
      if (!t) return;
      e.preventDefault();
      t.click();
    });

    renderSearch();
  }

  /* ---------- 存档 ---------- */
  const KEY = 'skinpick.v1';
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify({ quiz: state.quiz, cabinet: state.cabinet, planMode: state.planMode })); } catch (e) {}
  }
  function restore() {
    try {
      const raw = localStorage.getItem(KEY); if (!raw) return;
      const d = JSON.parse(raw);
      if (d.quiz) state.quiz = Object.assign(state.quiz, d.quiz);
      if (d.planMode === 'max') state.planMode = 'max';
      if (Array.isArray(d.cabinet)) state.cabinet = d.cabinet.filter((id) => state.products.some((p) => p.id === id));
    } catch (e) { console.warn(e); }
  }

  document.addEventListener('DOMContentLoaded', boot);
})();
