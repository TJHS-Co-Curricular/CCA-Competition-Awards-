/**
 * Students.gs —— 学籍资料：从「联课处应用中心」拉取，抄一份存在本系统的「学籍资料」分页（维护者定 2026-12-28）
 *
 * 来源：应用中心「设定」分页的「学生资料试算表」→ 那份试算表的「学生」分页（年份 | 学号 | 姓名 | 英文姓名 | 班级）。
 * 做法照联课处服务计算：应用中心的「学生资料更新时间」变了才重新抄；读不到就照用上一次抄的，登记不会停。
 * 只读，不写回应用中心。
 *
 * ★ 读学籍只经过 stuLookup_ 这一个函数：日后改由应用中心直接提供，只改这里。
 */

var STU_SRC_SET = '学生资料试算表', STU_SRC_STAMP = '学生资料更新时间';   // 应用中心「设定」分页的项目名字
var STU_TTL = 300;          // 秒：隔多久看一次应用中心有没有改
var STU_PROP = 'stu_sync';  // 指令码属性：_mark = 抄到哪一版，_at = 几时抄的，_err = 上次出错

function stuValues_(id, tab) { return Sheets.Spreadsheets.Values.get(id, "'" + tab + "'", { valueRenderOption: 'UNFORMATTED_VALUE' }).values || []; }

/** 一页的值 → [{标题: 文字}]；少了要用的栏就抛错 */
function stuObjs_(values, heads, tab) {
  var head = (values[0] || []).map(cellText_);
  heads.forEach(function (h) { if (head.indexOf(h) < 0) throw new Error('应用中心的「' + tab + '」没有「' + h + '」这一栏'); });
  return values.slice(1).map(function (r) { var o = {}; heads.forEach(function (h) { o[h] = cellText_(r[head.indexOf(h)]); }); return o; });
}

/** 应用中心现在是哪一版：{id, mark} */
function stuHead_(ss) {
  var cid = centralId_(readSettings_(ss)[CENTRAL_SET]);
  if (!cid) throw new Error('还没接上联课处应用中心（系统设定 › 设置 ›「统一权限试算表」）');
  var set = {};
  stuObjs_(stuValues_(cid, '设定'), ['项目', '值'], '设定').forEach(function (r) { set[r['项目']] = r['值']; });
  var id = centralId_(set[STU_SRC_SET]);
  if (!id) throw new Error('应用中心还没有建立学生资料');
  return { id: id, mark: id + '|' + (set[STU_SRC_STAMP] || '') };
}

/** 纯计算：应用中心的「学生」→ 本系统要存的行（学号统一 A27001，照年份、学号排；同一年同一学号只留第一行） */
function stuRows_(list, now) {
  var seen = {}, out = [];
  list.forEach(function (s) {
    var y = nfkc_(s['年份']), sid = sidNorm_(s['学号']);
    if (!/^\d{4}$/.test(y) || !sid || seen[y + '|' + sid]) return;
    seen[y + '|' + sid] = true;
    out.push({ '年份': y, '学号': sid, '姓名': nfkc_(s['姓名']), '英文姓名': nfkc_(s['英文姓名']), '班级': nfkc_(s['班级']) });
  });
  out.sort(function (a, b) { var x = a['年份'] + a['学号'], z = b['年份'] + b['学号']; return x < z ? -1 : x > z ? 1 : 0; });
  out.forEach(function (o) { o['更新时间'] = now; });
  return out;
}

/** 抄一份到本系统（要先拿到锁）。内容一样就不写。回传 {changed, rows, years} */
function stuSync_(ss) {
  var h = stuHead_(ss);
  var src = stuObjs_(stuValues_(h.id, '学生'), ['年份', '学号', '姓名', '英文姓名', '班级'], '学生');
  if (!src.length) throw new Error('应用中心的学生名单是空的');
  var t = tbl_(ss, 'roster'), want = stuRows_(src, nowText_());
  var key = function (o) { return [o['年份'], o['学号'], o['姓名'], o['英文姓名'], o['班级']].join('|'); };
  var changed = t.list.map(key).join('\n') !== want.map(key).join('\n');
  if (changed) {
    var width = Math.max(t.sh.getLastColumn(), APP_SHEETS.roster.head.length), n = Math.max(t.sh.getLastRow() - 1, want.length), grid = [];
    if (n + 1 > t.sh.getMaxRows()) t.sh.insertRowsAfter(t.sh.getMaxRows(), n + 1 - t.sh.getMaxRows() + 100);
    for (var i = 0; i < n; i++) {
      var row = []; for (var c = 0; c < width; c++) row.push('');
      if (want[i]) APP_SHEETS.roster.head.forEach(function (x) { row[t.col[x] - 1] = want[i][x]; });
      grid.push(row);
    }
    if (n) t.sh.getRange(2, 1, n, width).setNumberFormat('@').setValues(grid);   // 一次写完，多出来的旧行清空
    SpreadsheetApp.flush();
    cacheBump_();
  }
  var pr = PropertiesService.getScriptProperties();
  pr.setProperty(STU_PROP + '_mark', h.mark);
  pr.setProperty(STU_PROP + '_at', nowText_());
  pr.setProperty(STU_PROP + '_err', '');
  var years = {}; want.forEach(function (o) { years[o['年份']] = (years[o['年份']] || 0) + 1; });
  return { changed: changed, rows: want.length, years: years };
}

/** 打开网页时叫：应用中心改了名单 → 抄一份。平常只看一次快取；出错不影响网页，照用上一次的 */
function stuAuto_(ss) {
  try {
    if (!centralId_(readSettings_(ss)[CENTRAL_SET])) return;
    var c = CacheService.getScriptCache(), key = cacheKey_('stuAuto');
    if (c.get(key)) return;
    c.put(key, '1', STU_TTL);
    var pr = PropertiesService.getScriptProperties();
    if (stuHead_(ss).mark === pr.getProperty(STU_PROP + '_mark')) return;
    var lock = LockService.getDocumentLock();
    if (!lock.tryLock(1000)) { c.put(key, '1', 30); return; }
    try { stuSync_(ss); } finally { lock.releaseLock(); }
  } catch (e) {
    try { PropertiesService.getScriptProperties().setProperty(STU_PROP + '_err', String(e && e.message || e).slice(0, 300)); } catch (e2) {}
    console.error('读不到应用中心的学生名单，照用上一次的：' + (e && e.message));
  }
}

/** 系统设定 › 学籍资料：现在有几年、各几人、上次几时更新 */
function stuState_(ss) {
  var pr = PropertiesService.getScriptProperties(), years = {};
  tbl_(ss, 'roster').list.forEach(function (r) { if (r['年份']) years[r['年份']] = (years[r['年份']] || 0) + 1; });
  return { on: !!centralId_(readSettings_(ss)[CENTRAL_SET]), at: pr.getProperty(STU_PROP + '_at') || '', err: pr.getProperty(STU_PROP + '_err') || '',
    years: Object.keys(years).sort().reverse().map(function (y) { return { year: y, n: years[y] }; }) };
}

/**
 * ★ 唯一读学籍的地方。
 * @param sids 学号清单（已经 sidNorm_）
 * @param year 比赛年份：姓名、班级用那一年的；那一年没有这个学生 → 用最近一年的，并标 inYear = false
 * @return {look: {学号: {found, inYear, year, name, en, cls}}, yearMissing: 那一年整份名单都没有}
 */
function stuLookup_(ss, sids, year) {
  var want = {}, look = {}, yearHas = false;
  sids.forEach(function (s) { want[s] = true; look[s] = { found: false, inYear: false }; });
  tbl_(ss, 'roster').list.forEach(function (r) {
    if (r['年份'] === String(year)) yearHas = true;
    var sid = r['学号'];
    if (!want[sid]) return;
    var l = look[sid], here = r['年份'] === String(year);
    if (l.inYear) return;
    if (here || !l.found || r['年份'] > l.year) {
      look[sid] = { found: true, inYear: here, year: r['年份'], name: r['姓名'], en: r['英文姓名'], cls: r['班级'] };
    }
  });
  return { look: look, yearMissing: !yearHas };
}
