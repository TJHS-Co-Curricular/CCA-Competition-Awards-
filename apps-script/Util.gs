/**
 * Util.gs —— 读写分页、文字检查、修改记录、快取
 *
 * 所有分页都是：第 1 行标题、第 2 行起资料。程序按「标题」找栏，所以有人在后面加栏也不会读错。
 * 日期、时间一律存成文字（2027-07-15、2027-07-15 14:05:00），不会被试算表改格式或差一天。
 * 写入的固定步骤（lang-apps-script.md）：withLock_ → 写 → flush → cacheBump_() → audit_()。
 */

function ssActive_() { return SpreadsheetApp.getActive(); }

/** 格子 → 文字（有人直接在试算表打成真的日期也认得） */
function cellText_(v) {
  if (v === null || v === undefined) return '';
  if (Object.prototype.toString.call(v) === '[object Date]') return Utilities.formatDate(v, APP_TZ, 'yyyy-MM-dd');
  return String(v).trim();
}

function norm_(s) { return String(s === null || s === undefined ? '' : s).replace(/\s+/g, '').toLowerCase(); }

function nowText_() { return Utilities.formatDate(new Date(), APP_TZ, 'yyyy-MM-dd HH:mm:ss'); }

function dateOk_(s) {
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
  if (!m) return false;
  var d = new Date(Date.UTC(+m[1], m[2] - 1, +m[3]));
  return d.getUTCMonth() === m[2] - 1 && d.getUTCDate() === +m[3];
}

/** 老师打的文字：去头尾空格、限制长度；= + - @ 开头的前面加 '，不会变成公式 */
function cleanText_(v, max, what) {
  if (v === null || v === undefined) v = '';
  if (typeof v !== 'string' && typeof v !== 'number') throw new Error(what + '格式不对');
  var s = String(v).replace(/[\r\n\t]+/g, ' ').trim();
  if (s.length > (max || APP_TEXT_MAX)) throw new Error(what + '太长（最多 ' + (max || APP_TEXT_MAX) + ' 字）');
  if (/^[=+\-@]/.test(s)) s = "'" + s;
  return s;
}

/** 读一张分页：{sh, head, col:{标题:第几栏(1起)}, rows:[{_row, 标题:值}]} */
function readSheet_(ss, def) {
  var sh = ss.getSheetByName(def.name);
  var res = { sh: sh, head: def.head.slice(), col: {}, rows: [] };
  if (!sh) return res;
  var lastR = sh.getLastRow(), lastC = Math.max(sh.getLastColumn(), def.head.length);
  if (lastR < 1) return res;
  var all = sh.getRange(1, 1, lastR, lastC).getValues();
  var head = all[0].map(function (x) { return String(x).trim(); });
  def.head.forEach(function (h) { var i = head.indexOf(h); if (i >= 0) res.col[h] = i + 1; });
  for (var r = 1; r < all.length; r++) {
    var o = { _row: r + 1 }, any = false;
    def.head.forEach(function (h) { var c = res.col[h]; o[h] = c ? all[r][c - 1] : ''; if (cellText_(o[h]) !== '') any = true; });
    if (any) res.rows.push(o);
  }
  return res;
}

/** 缺标题的栏补在后面（旧分页升级），回传 col */
function ensureHead_(ss, def) {
  var t = readSheet_(ss, def);
  if (!t.sh) throw new Error('找不到「' + def.name + '」分页，请管理员先按「初始化」。');
  var missing = def.head.filter(function (h) { return !t.col[h]; });
  if (missing.length) {
    var at = Math.max(t.sh.getLastColumn(), 0);
    t.sh.getRange(1, at + 1, 1, missing.length).setValues([missing]);
    missing.forEach(function (h, i) { t.col[h] = at + 1 + i; });
  }
  return t;
}

/** 写一行（按标题），row 省略 = 加在最后 */
function writeRow_(t, obj, row) {
  if (!row) row = Math.max(t.sh.getLastRow(), 1) + 1;
  Object.keys(obj).forEach(function (h) {
    var c = t.col[h];
    if (!c) throw new Error('「' + t.sh.getName() + '」少了「' + h + '」栏');
    t.sh.getRange(row, c).setValue(obj[h]);
  });
  return row;
}

/** 修改记录：谁、什么时间、做了什么；recId / before / after 可省略（开发方向第 4 节：记录ID、改前、改后） */
function audit_(ss, email, action, detail, recId, before, after) {
  auditMany_(ss, email, [{ action: action, detail: detail, id: recId, before: before, after: after }]);
}

/** 一次写好几笔修改记录（一次 setValues） */
function auditMany_(ss, email, items) {
  if (!items.length) return;
  var t = readSheet_(ss, APP_SHEETS.log);
  if (!t.sh) return;
  var now = nowText_(), cut = function (x) { return String(x === undefined || x === null ? '' : x).slice(0, 1000); };
  appendText_(t, items.map(function (it) {
    return { '时间': now, '邮箱': email || '', '动作': it.action, '内容': cut(it.detail), '记录ID': cut(it.id), '改前': cut(it.before), '改后': cut(it.after) };
  }).map(function (o) { Object.keys(o).forEach(function (k) { if (!t.col[k]) delete o[k]; }); return o; }));
}

function withLock_(fn) {
  var lock = LockService.getDocumentLock();
  if (!lock.tryLock(30000)) throw new Error('有其他人正在保存，请等几秒再试。');
  try { return fn(); } finally { try { SpreadsheetApp.flush(); } catch (e) {} lock.releaseLock(); }
}

/* ---------- 快取：资料一改就换「代数」，旧快取自然作废 ---------- */

function cacheKey_(k) { return 'v' + APP_VERSION + '|' + k; }

function cacheGen_() {
  try { return PropertiesService.getScriptProperties().getProperty('app_gen') || '0'; } catch (e) { return '!'; }
}

function cacheBump_() {
  try { PropertiesService.getScriptProperties().setProperty('app_gen', String(Date.now()) + Math.floor(Math.random() * 1000)); } catch (e) {}
}

function cached_(key, ttl, fn) {
  var gen = cacheGen_();
  if (gen === '!') return fn();
  key = cacheKey_(gen + '|' + key);
  var cache = null;
  try { cache = CacheService.getScriptCache(); } catch (e) {}
  if (cache) { try { var hit = cache.get(key); if (hit) return JSON.parse(hit); } catch (e) {} }
  var v = fn();
  if (cache) { try { var s = JSON.stringify(v); if (s.length < 90000) cache.put(key, s, ttl); } catch (e) {} }
  return v;
}

/** 「设定」分页 → {项目: 值} */
function readSettings_(ss) {
  var t = readSheet_(ss, APP_SHEETS.settings), o = {};
  APP_SETTINGS.forEach(function (s) { o[s[0]] = s[1]; });
  t.rows.forEach(function (r) { var k = cellText_(r['项目']); if (k) o[k] = cellText_(r['值']); });
  return o;
}

/**
 * 保存设定前，对照打开网页时的值（old，网页送来）和现在的值（维护者定 2026-12-31）：
 * 没动过的项目用现在的值（不会把别人刚改的盖回旧值）；自己改了、别人也改过同一项 → 写进 errors 挡下。旧网页没送 old = 照送来的。
 */
function setMerge_(now, st, old, errors) {
  if (!old) return st;
  var out = {}, t = function (v) { return v === undefined || v === null ? '' : String(v); };
  Object.keys(st).forEach(function (k) {
    out[k] = st[k];
    if (old[k] === undefined) return;
    if (t(st[k]) === t(old[k])) out[k] = t(now[k]);
    else if (t(now[k]) !== t(old[k]) && t(now[k]) !== t(st[k])) errors.push('「' + k + '」在你打开之后被别人改过了，请按「重新载入」再改');
  });
  return out;
}

/** 上锁之后再看一次：检查的时候有没有别人刚好存了设定。有 = 回传要显示的话，没有 = '' */
function setRace_(before, now, keys) {
  return keys.some(function (k) { return String(before[k] || '') !== String(now[k] || ''); }) ? '刚好有别人也在保存设定，请按「重新载入」看最新的再改' : '';
}

/** 一次加好几行（按标题放栏）：比一行一行 appendRow 快很多。全部存成文字（学号、届数不会变成数字） */
function appendRows_(t, objs) { appendText_(t, objs); }

function appendText_(t, objs) {
  if (!objs.length) return;
  var width = Math.max(t.sh.getLastColumn(), 1), start = Math.max(t.sh.getLastRow(), 1) + 1, need = start + objs.length - 1;
  if (need > t.sh.getMaxRows()) t.sh.insertRowsAfter(t.sh.getMaxRows(), need - t.sh.getMaxRows() + 100);
  var rows = objs.map(function (o) {
    var row = []; for (var i = 0; i < width; i++) row.push('');
    Object.keys(o).forEach(function (h) {
      var c = t.col[h];
      if (!c) throw new Error('「' + t.sh.getName() + '」少了「' + h + '」栏');
      row[c - 1] = o[h] === null || o[h] === undefined ? '' : String(o[h]);
    });
    return row;
  });
  t.sh.getRange(start, 1, rows.length, width).setNumberFormat('@').setValues(rows);
}

/** 一次改好几行的几栏：edits = [{row, vals:{标题:值}}]；每栏读一次、写一次 */
function writeCells_(t, edits) {
  if (!edits.length) return;
  var last = t.sh.getLastRow(), byCol = {};
  edits.forEach(function (e) {
    Object.keys(e.vals).forEach(function (h) {
      if (!t.col[h]) throw new Error('「' + t.sh.getName() + '」少了「' + h + '」栏');
      (byCol[h] = byCol[h] || []).push(e);
    });
  });
  Object.keys(byCol).forEach(function (h) {
    var rng = t.sh.getRange(1, t.col[h], last, 1), v = rng.getValues();
    byCol[h].forEach(function (e) { v[e.row - 1][0] = e.vals[h] === null || e.vals[h] === undefined ? '' : String(e.vals[h]); });
    rng.setNumberFormat('@').setValues(v);
  });
}
