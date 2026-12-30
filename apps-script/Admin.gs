/**
 * Admin.gs —— 系统设定（只有管理员；维护者定 2026-12-28）：
 *   奖励对照表、名次类别、级别、周会安排（同一个表格编辑器）；学籍资料（从应用中心更新）；导入整理后的赛事名称。
 *
 * 规矩：整批写或整批不写；每一行送打开时的识别码，别人刚改过就挡下；不删除（不要的改「停用」，
 * 对照表不想给的组合标「待主任决定」）；每次修改都写修改记录（改前 → 改后）。
 * 改对照表只影响以后的审批：已批准的奖励是存好的固定值，不会变。
 */

var TAB_STATUS = ['使用中', '停用'];

/** 每一种表格：key = 认这一行的栏（建立后不能改），edit = 可以改的栏 */
var TABS = {
  rewards: { sheet: 'rewards', key: ['生效年份', '级别', '名次类别'], edit: ['大功', '小功', '优点', '待主任决定', '来源'] },
  ranks: { sheet: 'ranks', key: ['名称'], edit: ['排序', '状态', '说明'] },
  levels: { sheet: 'levels', key: ['名称'], edit: ['排序', '状态', '说明'] },
  meetings: { sheet: 'meetings', key: ['周会ID'], edit: ['名称', '日期', '开始提交', '截止提交', '状态'], auto: true }
};

function tabKey_(spec, r) { return spec.key.map(function (k) { return r[k]; }).join('|'); }
function tabTok_(spec, r) { return hash_(spec.key.concat(spec.edit).map(function (k) { return r[k]; }).join('|')); }

function tabLoad(kind) {
  requireAdmin_();
  var ss = ssActive_(), spec = TABS[kind];
  if (!spec) throw new Error('没有这种表格');
  var rows = tbl_(ss, spec.sheet).list.filter(function (r) { return spec.key.every(function (k) { return r[k]; }); }).map(function (r) {
    var o = { key: tabKey_(spec, r), token: tabTok_(spec, r), vals: {} };
    spec.key.concat(spec.edit).forEach(function (k) { o.vals[k] = r[k]; });
    return o;
  });
  var opts = {};
  if (kind === 'rewards') {
    opts['级别'] = tbl_(ss, 'levels').list.map(function (r) { return r['名称']; }).filter(function (n) { return n && n !== LEVEL_NO; });
    opts['名次类别'] = tbl_(ss, 'ranks').list.map(function (r) { return r['名称']; }).filter(Boolean);
    rows.sort(function (a, b) { return a.vals['生效年份'] < b.vals['生效年份'] ? 1 : a.vals['生效年份'] > b.vals['生效年份'] ? -1 : 0; });
  }
  return { kind: kind, key: spec.key, edit: spec.edit, auto: !!spec.auto, rows: rows, opts: opts };
}

/** 检查一行，回传整理好的值或抛错 */
function tabClean_(kind, v, ss) {
  var o = {}, t = function (k, max, need) { var s = cleanText_(trim_(v[k]), max, k); if (need && !s) throw new Error(k + '不能空白'); return s; };
  var date = function (k, need) { var s = nfkc_(v[k]); if (!s) { if (need) throw new Error(k + '不能空白'); return ''; } var d = dateIn_(s); if (!d) throw new Error(k + '「' + s + '」不对，请打 日.月.年，例：05.01.2027'); return d; };
  var status = function () { var s = nfkc_(v['状态']) || TAB_STATUS[0]; if (TAB_STATUS.indexOf(s) < 0) throw new Error('状态要是 ' + TAB_STATUS.join(' / ')); return s; };
  if (kind === 'rewards') {
    o['生效年份'] = nfkc_(v['生效年份']);
    if (!/^\d{4}$/.test(o['生效年份'])) throw new Error('生效年份要是 4 位数字');
    var lvs = tbl_(ss, 'levels').list.map(function (r) { return r['名称']; }), rks = tbl_(ss, 'ranks').list.map(function (r) { return r['名称']; });
    o['级别'] = pickName_(lvs, v['级别']); o['名次类别'] = pickName_(rks, v['名次类别']);
    if (lvs.indexOf(o['级别']) < 0 || sameName_(o['级别'], LEVEL_NO)) throw new Error('级别「' + o['级别'] + '」不在「级别」表里');
    if (rks.indexOf(o['名次类别']) < 0) throw new Error('名次类别「' + o['名次类别'] + '」不在「名次类别」表里');
    ['大功', '小功', '优点'].forEach(function (k) { var n = countIn_(v[k]); if (n < 0 || n > 20) throw new Error(k + '要填 0 ~ 20'); o[k] = String(n); });
    o['待主任决定'] = yesIn_(v['待主任决定']);
    o['来源'] = t('来源', 100, true);
  } else if (kind === 'ranks' || kind === 'levels') {
    o['名称'] = t('名称', 30, true);
    var n = nfkc_(v['排序']); if (n && !/^\d{1,3}$/.test(n)) throw new Error('排序要是数字'); o['排序'] = n;
    o['状态'] = status(); o['说明'] = t('说明', 100);
  } else if (kind === 'meetings') {
    o['名称'] = t('名称', 60, true); o['日期'] = date('日期', true); o['开始提交'] = date('开始提交'); o['截止提交'] = date('截止提交');
    if (o['开始提交'] && o['截止提交'] && o['开始提交'] > o['截止提交']) throw new Error('开始提交不能晚过截止提交');
    o['状态'] = status();
  }
  return o;
}

/**
 * 保存一种表格
 * @param p {kind, edits:[{key, token, vals}], adds:[vals]}
 */
function tabSave(p) {
  var who = requireAdmin_();
  var ss = ssActive_(); p = p || {};
  var spec = TABS[p.kind];
  if (!spec) throw new Error('没有这种表格');
  return withLock_(function () {
    var t = tbl_(ss, spec.sheet), cur = {}, errors = [], edits = [], adds = [], logs = [], now = nowText_();
    t.list.forEach(function (r) { var k = tabKey_(spec, r); if (k && !cur[k]) cur[k] = r; });
    (p.edits || []).forEach(function (e) {
      var r = cur[e && e.key];
      if (!r) { errors.push('找不到「' + (e && e.key) + '」，请重新载入'); return; }
      if (tabTok_(spec, r) !== e.token) { errors.push('「' + e.key + '」在你打开之后被别人改过了，请重新载入'); return; }
      var v = {}; spec.key.forEach(function (k) { v[k] = r[k]; }); spec.edit.forEach(function (k) { v[k] = e.vals ? e.vals[k] : ''; });
      try { v = tabClean_(p.kind, v, ss); } catch (err) { errors.push('「' + e.key + '」：' + err.message); return; }
      var diff = spec.edit.filter(function (k) { return v[k] !== r[k]; });
      if (!diff.length) return;
      var vals = {}; diff.forEach(function (k) { vals[k] = v[k]; });
      edits.push({ row: r._row, vals: vals });
      logs.push({ action: '改' + APP_SHEETS[spec.sheet].name, id: e.key, detail: diff.map(function (k) { return k + '：' + (r[k] || '空') + ' → ' + (v[k] || '空'); }).join('；'),
        before: diff.map(function (k) { return r[k]; }).join(' / '), after: diff.map(function (k) { return v[k]; }).join(' / ') });
    });
    var seen = {};
    (p.adds || []).forEach(function (a, i) {
      var v;
      try { v = tabClean_(p.kind, Object.assign({}, a, spec.auto ? { '周会ID': 'x' } : {}), ss); } catch (err) { errors.push('新增第 ' + (i + 1) + ' 行：' + err.message); return; }
      if (!spec.auto) {
        var k = tabKey_(spec, v), nk = normKey_(k);
        if (Object.keys(cur).some(function (c) { return normKey_(c) === nk; }) || seen[nk]) { errors.push('新增第 ' + (i + 1) + ' 行：「' + k + '」已经有了（要改请改上面那一行）'); return; }
        seen[nk] = true;
      }
      adds.push(v);
    });
    if (errors.length) return { ok: false, errors: errors };
    if (spec.auto && adds.length) { var ids = nextIds_(ss, 'M', adds.length, 3); adds.forEach(function (v, i) { v['周会ID'] = ids[i]; }); }
    writeCells_(t, edits);
    appendText_(t, adds);
    adds.forEach(function (v) { logs.push({ action: '新增' + APP_SHEETS[spec.sheet].name, id: tabKey_(spec, v), detail: spec.edit.map(function (k) { return k + '：' + (v[k] || '空'); }).join('；'), after: tabKey_(spec, v) }); });
    SpreadsheetApp.flush();
    cacheBump_();
    auditMany_(ss, who.email, logs);
    return { ok: true, saved: logs.length, data: tabLoad(p.kind) };
  });
}

/* ---------- 学籍资料 ---------- */

function stuInfo() {
  requireAdmin_();
  return stuState_(ssActive_());
}

/** 马上从应用中心重新抄一次 */
function stuSyncNow() {
  var who = requireAdmin_();
  var ss = ssActive_();
  return withLock_(function () {
    var r;
    try { r = stuSync_(ss); } catch (e) {
      PropertiesService.getScriptProperties().setProperty(STU_PROP + '_err', String(e.message).slice(0, 300));
      return { ok: false, errors: ['读不到应用中心的学生资料：' + e.message], data: stuState_(ss) };
    }
    audit_(ss, who.email, '更新学籍资料', '从应用中心抄 ' + r.rows + ' 人次' + (r.changed ? '' : '（没有变）'));
    return { ok: true, changed: r.changed, rows: r.rows, data: stuState_(ss) };
  });
}

/* ---------- 导入整理后的赛事名称（开发方向第 8 节：相似名称列出来给维护者确认，不自动合并） ---------- */

/** 纯计算：贴上的文字（每行：中文名 [Tab] 英文名 [Tab] 别名 [Tab] 类型）→ 每行的结果 */
function evtImportPlan_(text, events) {
  var lines = String(text || '').split(/\r?\n/).map(function (l) { return l.split('\t').map(trim_); }).filter(function (c) { return c.join(''); });
  var rows = lines.map(function (c, i) { return { n: i + 1, zh: c[0] || '', en: c[1] || '', alias: c[2] || '', type: c[3] || '', errors: [], like: [] }; });
  rows.forEach(function (r, i) {
    if (!r.zh) { r.errors.push('中文名空白'); return; }
    if (r.zh.length > 100 || r.en.length > 150 || r.alias.length > 200 || r.type.length > 30) r.errors.push('太长');
    var res = checkEvent_({ zh: r.zh, en: r.en, alias: r.alias, events: events, explain: {} });
    r.errors = r.errors.concat(res.errors);
    if (res.warns.length) r.like.push(res.warns[0].text.replace(/^和现有的赛事相似：/, '现有：'));
    rows.slice(0, i).forEach(function (o) {
      if (!o.zh) return;
      if (normKey_(o.zh) === normKey_(r.zh)) r.errors.push('和第 ' + o.n + ' 行一样');
      else if (similar_(o.zh, r.zh) || (o.en && r.en && similar_(o.en, r.en))) r.like.push('和第 ' + o.n + ' 行「' + o.zh + '」相似');
    });
  });
  return rows;
}

function evtImportPlan(text) {
  requireAdmin_();
  var rows = evtImportPlan_(text, tbl_(ssActive_(), 'events').list);
  if (rows.length > 2000) return { ok: false, errors: ['一次最多 2000 行'] };
  return { ok: true, rows: rows };
}

/**
 * 导入：没有错误的行才写；相似的行要维护者打勾确认（confirm 里有它的行号）
 * @param p {text, confirm:[行号]}
 */
function evtImport(p) {
  var who = requireAdmin_();
  var ss = ssActive_(); p = p || {};
  return withLock_(function () {
    var t = tbl_(ss, 'events'), rows = evtImportPlan_(p.text, t.list), ok = {}, errors = [];
    (p.confirm || []).forEach(function (n) { ok[n] = true; });
    if (rows.length > 2000) return { ok: false, errors: ['一次最多 2000 行'] };
    var go = rows.filter(function (r) { return !r.errors.length && (!r.like.length || ok[r.n]); });
    if (!go.length) errors.push('没有可以导入的行（有错误的行不导入；相似的要打勾确认）');
    if (errors.length) return { ok: false, errors: errors };
    var ids = nextIds_(ss, 'E', go.length, 4), now = nowText_();
    appendText_(t, go.map(function (r, i) {
      return { '赛事ID': ids[i], '中文名': cleanText_(r.zh, 100, '中文名'), '英文名': cleanText_(r.en, 150, '英文名'), '别名': cleanText_(r.alias, 200, '别名'),
        '类型': cleanText_(r.type, 30, '类型'), '状态': '使用中', '建立人': who.email, '建立时间': now };
    }));
    SpreadsheetApp.flush();
    cacheBump_();
    auditMany_(ss, who.email, go.map(function (r, i) { return { action: '导入赛事', id: ids[i], detail: r.zh + (r.like.length ? '（确认过相似：' + r.like.join('；') + '）' : ''), after: r.zh }; }));
    return { ok: true, saved: go.length, skipped: rows.length - go.length };
  });
}
