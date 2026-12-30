/**
 * Teacher.gs —— 界面 1：联课处老师（主任、管理员也可以用）
 *
 * 流程：搜索赛事（没有才新增）→ 选 / 建这一届比赛 → 登记申请（一份申请表：个人 / 联课团体）
 *       → 在申请里登记奖项（一个奖一笔，团体可以一次贴多个学号）
 * 周会颁奖、PPT、Sites 跟着申请走（维护者定 2026-12-28）。
 * 保存 = 检查通过就自动变「待审批」，没有另外的送审按钮（维护者定 2026-12-28，做法一）。
 * 被退回的是「草稿」：改好再保存，自动回到待审批。
 * 已批准后：学生、项目、名次、奖状原文、奖励锁住；数量、照片，和申请的颁奖、周会、PPT、Sites、附件还可以改。
 */

/** 搜索赛事：中文名、英文名、别名都找；空白 = 最近用过的 */
function evtSearch(q) {
  requireEnter_();
  var ss = ssActive_(), d = loadData_(ss), key = normKey_(q), core = evtCore_(q);
  var last = {}, comps = {};
  d.comps.list.forEach(function (c) {
    (comps[c['赛事ID']] = comps[c['赛事ID']] || []).push(c);
    var l = last[c['赛事ID']];
    if (!l || c['年份'] > l['年份'] || (c['年份'] === l['年份'] && (+c['届数'] || 0) > (+l['届数'] || 0))) last[c['赛事ID']] = c;
  });
  var hits = d.events.list.filter(function (e) { return e['赛事ID'] && e['状态'] !== '作废'; }).map(function (e) {
    var score = 0;
    if (!key) score = last[e['赛事ID']] ? 1 : 0.5;
    else evtNames_(e).forEach(function (n) {
      var k = normKey_(n);
      if (k === key) score = Math.max(score, 3);
      else if (k.indexOf(key) >= 0) score = Math.max(score, 2);
      else if (core && similar_(n, q)) score = Math.max(score, 1);
    });
    return { e: e, score: score };
  }).filter(function (h) { return h.score > 0; });
  hits.sort(function (a, b) { return b.score - a.score || ((last[b.e['赛事ID']] || {})['建立时间'] || '').localeCompare((last[a.e['赛事ID']] || {})['建立时间'] || ''); });
  var ty = thisYear_(), locks = yearLocks_(ss);
  return { thisYear: ty, locks: locks, list: hits.slice(0, 20).map(function (h) {
    var e = h.e, l = last[e['赛事ID']];
    var mine = (comps[e['赛事ID']] || []).slice().sort(function (a, b) { return a['年份'] < b['年份'] ? 1 : -1; }).slice(0, 6);
    return { id: e['赛事ID'], zh: e['中文名'], en: e['英文名'], alias: e['别名'], type: e['类型'], token: evtToken_(e),
      comps: mine.map(function (c) { return { id: c['比赛ID'], name: c['全名'], year: c['年份'], session: c['届数'], date: dmy_(c['比赛日期']), level: c['级别'], locked: locks.list.indexOf(c['年份']) >= 0 }; }),
      // 建议「上一届 + 1」；年份一律建议今年，不从上一笔自动递增（开发方向第 9 节验收）
      suggest: { year: ty, session: l && l['届数'] ? String(+l['届数'] + 1) : '' } };
  }) };
}

/** 新增赛事：名字一样挡下；相似的要填说明（不自动合并） */
function evtCreate(p) {
  var who = requireEnter_();
  var ss = ssActive_(); p = p || {};
  var f;
  try { f = evtFields_(p); } catch (e) { return { ok: false, errors: [e.message] }; }
  return withLock_(function () {
    var t = tbl_(ss, 'events');
    var res = checkEvent_({ zh: f.zh, en: f.en, alias: f.alias, events: t.list, explain: p.explain });
    if (!res.ok) return { ok: false, errors: res.errors, missing: res.missing };
    var logs = [], e = evtWrite_(ss, t, f, res, p.explain, who, nowText_(), logs);
    auditMany_(ss, who.email, logs);
    cacheBump_();
    return { ok: true, id: e['赛事ID'], suggest: { year: thisYear_(), session: '' } };
  });
}

function evtFields_(p) {
  return { zh: cleanText_(trim_(p.zh), 100, '中文名'), en: cleanText_(trim_(p.en), 150, '英文名'), alias: cleanText_(trim_(p.alias), 200, '别名'), type: cleanText_(trim_(p.type), 30, '类型') };
}

/** 写新赛事（检查过的）：@return 新的一行 */
function evtWrite_(ss, t, f, res, explain, who, now, logs) {
  var row = { '赛事ID': nextIds_(ss, 'E', 1, 4)[0], '中文名': f.zh, '英文名': f.en, '别名': f.alias, '类型': f.type, '状态': '使用中', '建立人': who.email, '建立时间': now, '更新时间': now };
  appendText_(t, [row]);
  var note = res.warns.map(function (w) { return w.text + ' → 说明：' + trim_((explain || {})[w.key]); }).join('；');
  logs.push({ action: '新增赛事', id: row['赛事ID'], detail: f.zh + (note ? '（' + note + '）' : ''), after: f.zh });
  return row;
}

/**
 * 编辑赛事：中文名、英文名、别名、类型（维护者要求 2026-12-28）
 * 检查和新增一样：和别的赛事名字一样挡下，相似要填说明（不自动合并）。
 * 中文名改了：这个赛事每一届比赛的「全名」跟着改（全名 = 年份 + 届数 + 赛事名），修改记录写旧 → 新。
 * 年份锁：锁住年份的比赛全名不改（kept = 几届）；读不到年份锁 → 有比赛要跟着改时先不让保存。
 * @param p {id, token, zh, en, alias, type, explain}
 */
function evtUpdate(p) {
  var who = requireEnter_();
  var ss = ssActive_(); p = p || {};
  var f;
  try { f = { zh: cleanText_(trim_(p.zh), 100, '中文名'), en: cleanText_(trim_(p.en), 150, '英文名'), alias: cleanText_(trim_(p.alias), 200, '别名'), type: cleanText_(trim_(p.type), 30, '类型') }; }
  catch (e) { return { ok: false, errors: [e.message] }; }
  return withLock_(function () {
    var t = tbl_(ss, 'events'), e = byId_(t.list, '赛事ID')[p.id];
    if (!e || e['状态'] === '作废') return { ok: false, errors: ['找不到这个赛事，请重新搜索'] };
    if (evtToken_(e) !== p.token) return { ok: false, errors: ['这个赛事在你打开之后被别人改过了，请重新搜索再改'] };
    var map = { zh: '中文名', en: '英文名', alias: '别名', type: '类型' }, diff = [], vals = {};
    Object.keys(map).forEach(function (k) { if (trim_(e[map[k]]) !== f[k]) { vals[map[k]] = f[k]; diff.push(map[k] + '：' + (e[map[k]] || '空') + ' → ' + (f[k] || '空')); } });
    if (!diff.length) return { ok: true, saved: 0 };
    var others = t.list.filter(function (x) { return x['赛事ID'] !== e['赛事ID']; });
    var res = checkEvent_({ zh: f.zh, en: f.en, alias: f.alias, events: others, keep: evtNames_(e), explain: p.explain });
    if (!res.ok) return { ok: false, errors: res.errors, missing: res.missing };
    var now = nowText_(), logs = [], cs = null, ren = [], kept = 0;
    if (vals['中文名'] !== undefined) {
      cs = tbl_(ss, 'comps');
      ren = cs.list.filter(function (c) { return c['赛事ID'] === e['赛事ID'] && compName_(c['年份'], c['届数'], f.zh) !== c['全名']; });
      if (ren.length) {
        var lks = yearLocks_(ss);
        if (lks.error) return { ok: false, errors: [yearLockWhy_(ss, ren[0]['年份'])] };
        var n0 = ren.length;
        ren = ren.filter(function (c) { return lks.list.indexOf(c['年份']) < 0; });
        kept = n0 - ren.length;
      }
    }
    vals['更新时间'] = now;
    writeCells_(t, [{ row: e._row, vals: vals }]);
    var note = res.warns.map(function (w) { return w.text + ' → 说明：' + trim_(p.explain[w.key]); }).join('；');
    logs.push({ action: '编辑赛事', id: e['赛事ID'], detail: diff.join('；') + (note ? '（' + note + '）' : ''), before: e['中文名'], after: f.zh });
    if (ren.length) writeCells_(cs, ren.map(function (c) {
      var name = compName_(c['年份'], c['届数'], f.zh);
      logs.push({ action: '比赛全名跟着改', id: c['比赛ID'], before: c['全名'], after: name });
      return { row: c._row, vals: { '全名': name, '更新时间': now } };
    }));
    SpreadsheetApp.flush();
    cacheBump_();
    auditMany_(ss, who.email, logs);
    return { ok: true, saved: diff.length, renamed: ren.length, kept: kept };
  });
}

/**
 * 作废赛事（「删除」：不真的删，标「作废」+ 原因，之后搜索不到）
 * 只有这个赛事每一届比赛都没有有效的得奖学生才可以（登记错的赛事）；已经有得奖记录的不能作废。
 * 它的比赛（都没有得奖学生）在「记录」页也不再列出。
 * @param p {id, token, why}
 */
function evtVoid(p) {
  var who = requireEnter_();
  var ss = ssActive_(); p = p || {};
  var why = trim_(p.why);
  if (!why) return { ok: false, errors: ['请写作废的原因'] };
  why = cleanText_(why, 200, '原因');
  return withLock_(function () {
    var d = loadData_(ss), e = byId_(d.events.list, '赛事ID')[p.id];
    if (!e || e['状态'] === '作废') return { ok: false, errors: ['找不到这个赛事，请重新搜索'] };
    if (evtToken_(e) !== p.token) return { ok: false, errors: ['这个赛事在你打开之后被别人改过了，请重新搜索'] };
    var mine = d.comps.list.filter(function (c) { return c['赛事ID'] === e['赛事ID']; }), cids = mine.map(function (c) { return c['比赛ID']; });
    for (var i = 0; i < mine.length; i++) { var lk = yearLockWhy_(ss, mine[i]['年份']); if (lk) return { ok: false, errors: ['这个赛事有 ' + mine[i]['年份'] + ' 年的比赛，不能作废：' + lk] }; }
    var live = d.recs.list.filter(function (r) { return cids.indexOf(r['比赛ID']) >= 0 && r['状态'] !== ST.voided; });
    if (live.length) return { ok: false, errors: ['这个赛事已经有 ' + live.length + ' 笔得奖学生记录，不能作废。登记错的学生请先在比赛页作废；名字打错请用「编辑赛事」'] };
    var now = nowText_();
    writeCells_(d.events, [{ row: e._row, vals: { '状态': '作废', '作废原因': why, '更新时间': now } }]);
    SpreadsheetApp.flush();
    cacheBump_();
    audit_(ss, who.email, '作废赛事', e['中文名'] + '：' + why + (cids.length ? '（' + cids.length + ' 届比赛没有得奖学生，一起不再列出）' : ''), e['赛事ID'], e['状态'] || '使用中', '作废');
    return { ok: true };
  });
}

/** 新增这一届比赛：全名 = 年份 + 届数 + 赛事名；年份不是今年要填说明 */
function compCreate(p) {
  var who = requireEnter_();
  var ss = ssActive_(); p = p || {};
  return withLock_(function () {
    var d = loadData_(ss), ev = byId_(d.events.list, '赛事ID')[p.eventId];
    var res = checkComp_({ event: ev, year: p.year, session: p.session, date: p.date, host: p.host, comps: d.comps.list, thisYear: thisYear_(), explain: p.explain });
    if (!res.ok) return { ok: false, errors: res.errors, missing: res.missing };
    var lk = yearLockWhy_(ss, res.v.year); if (lk) return { ok: false, errors: [lk] };
    var logs = [], c = compNewRow_(res, ev, p.explain, who, nowText_());
    compWrite_(ss, d, c, logs);
    auditMany_(ss, who.email, logs);
    cacheBump_();
    return { ok: true, id: c['比赛ID'] };
  });
}

/** 新的一届（检查过的，还没编号）：全名 = 年份 + 届数 + 赛事名 */
function compNewRow_(res, ev, explain, who, now) {
  var v = res.v, why = res.warns.length ? cleanText_(trim_((explain || {}).year), 200, '说明') : '';
  return { '比赛ID': '', '赛事ID': ev['赛事ID'], '年份': v.year, '届数': v.session, '比赛日期': v.date, '主办方': v.host, '全名': compName_(v.year, v.session, ev['中文名']), '级别': '',
    '年份说明': why, '建立人': who.email, '建立时间': now, '更新时间': now };
}

/** 写新的一届（发编号）：c 会补上比赛ID（赛事是同一次新增的，也要先补好赛事ID） */
function compWrite_(ss, d, c, logs) {
  c['比赛ID'] = nextIds_(ss, 'C' + c['年份'], 1, 4)[0];
  appendText_(d.comps, [c]);
  logs.push({ action: '新增比赛', id: c['比赛ID'], detail: c['全名'] + (c['年份说明'] ? '（年份不是今年：' + c['年份说明'] + '）' : ''), after: c['全名'] });
}

/** 比赛清单（「记录」页）：每场比赛的状态汇总 */
function compList(p) {
  var who = requireEnter_();
  var ss = ssActive_(), d = loadData_(ss); p = p || {};
  var recBy = {}, awBy = {};
  d.recs.list.forEach(function (r) { (recBy[r['比赛ID']] = recBy[r['比赛ID']] || []).push(r); });
  d.awards.list.forEach(function (a) { if (a['状态'] !== '作废') (awBy[a['比赛ID']] = awBy[a['比赛ID']] || []).push(a); });
  var years = {}, locks = yearLocks_(ss);
  var gone = {}; d.events.list.forEach(function (e) { if (e['状态'] === '作废') gone[e['赛事ID']] = true; });
  var list = d.comps.list.filter(function (c) { return c['比赛ID'] && !gone[c['赛事ID']]; }).map(function (c) {
    years[c['年份']] = true;
    var rs = recBy[c['比赛ID']] || [], aw = awBy[c['比赛ID']] || [];
    var mine = c['建立人'] === who.email || aw.some(function (a) { return a['建立人'] === who.email; }) || rs.some(function (r) { return r['建立人'] === who.email; });
    return { id: c['比赛ID'], name: c['全名'], year: c['年份'], date: dmy_(c['比赛日期']), level: c['级别'], awards: aw.length,
      students: rs.filter(function (r) { return r['状态'] !== ST.voided; }).length, count: statusCount_(rs), mine: mine, locked: locks.list.indexOf(c['年份']) >= 0, at: c['建立时间'] };
  });
  list = list.filter(function (c) {
    if (p.year && c.year !== String(p.year)) return false;
    if (p.mine && !c.mine) return false;
    if (p.back && !c.count[ST.draft]) return false;
    return true;
  }).sort(function (a, b) { return (b.count[ST.draft] ? 1 : 0) - (a.count[ST.draft] ? 1 : 0) || (a.at < b.at ? 1 : -1); });
  return { list: list, years: Object.keys(years).sort().reverse(), thisYear: thisYear_() };
}

/** 一场比赛的全部奖项和得奖学生（老师的比赛页） */
function compGet(id) {
  requireEnter_();
  return compView_(ssActive_(), id);
}

function compView_(ss, id) {
  var d = loadData_(ss), c = byId_(d.comps.list, '比赛ID')[id];
  if (!c) throw new Error('找不到比赛 ' + id + '，请重新载入');
  var ev = byId_(d.events.list, '赛事ID')[c['赛事ID']] || {};
  var recs = d.recs.list.filter(function (r) { return r['比赛ID'] === id; });
  var items = {}, byApp = {};
  d.awards.list.filter(function (a) { return a['比赛ID'] === id; }).forEach(function (a) {
    if (a['状态'] !== '作废' && a['组别项目']) items[normKey_(a['组别项目'])] = a['组别项目'];
    var rs = recs.filter(function (r) { return r['奖项ID'] === a['奖项ID']; });
    (byApp[a['申请ID']] = byApp[a['申请ID']] || []).push(awardOut_(a, rs));
  });
  var sortAw = function (x, y) { return (x.voided ? 1 : 0) - (y.voided ? 1 : 0) || (x.back ? 0 : 1) - (y.back ? 0 : 1) || (x.id < y.id ? -1 : 1); };
  var apps = d.apps.list.filter(function (x) { return x['比赛ID'] === id; }).map(function (x) {
    var aw = (byApp[x['申请ID']] || []).sort(sortAw), o = appOut_(x, aw);
    return o;
  }).sort(function (x, y) { return (x.voided ? 1 : 0) - (y.voided ? 1 : 0) || (x.back ? 0 : 1) - (y.back ? 0 : 1) || (x.id < y.id ? -1 : 1); });
  return { comp: { id: id, name: c['全名'], year: c['年份'], session: c['届数'], date: dmy_(c['比赛日期']), host: c['主办方'], level: c['级别'], yearWhy: c['年份说明'],
      event: { id: ev['赛事ID'], zh: ev['中文名'], en: ev['英文名'] } },
    lock: yearLockWhy_(ss, c['年份']),   // 有字 = 只能看（保存时后端再检查一次）
    count: statusCount_(recs), apps: apps, kinds: APP_KINDS, clubs: clubs_(ss), today: Utilities.formatDate(new Date(), APP_TZ, 'yyyy-MM-dd'),
    items: Object.keys(items).map(function (k) { return items[k]; }).sort(),   // 组别项目：只建议同一场比赛已经输入过的
    ranks: activeNames_(ss, 'ranks'), meetings: meetings_(ss), maxMb: fileMaxMb_(ss) };
}

/** 一份申请给网页的样子（含它的奖项） */
function appOut_(x, awards) {
  var live = awards.filter(function (a) { return !a.voided; });
  return { id: x['申请ID'], kind: x['申请类型'], one: x['申请类型'] === APP_KIND_ONE, sid: x['学号'], name: x['姓名'], cls: x['班级'],
    club: x['学会代码'], clubName: x['学会名称'], recv: x['接收日期'], recvText: dmy_(x['接收日期']), recvBy: x['接收者'],
    give: x['是否颁奖'] === '是', meeting: x['周会ID'], ppt: x['PPT'] === '是', sites: x['Sites'] === '是', pptLink: x['PPT链接'],
    files: { '申请表': !!x['申请表'], '名单': !!x['名单'], 'PPT文件': !!x['PPT文件'] }, missing: appMissing_(x),
    voided: x['状态'] === '作废', voidWhy: x['作废原因'], by: x['建立人'],
    locked: live.some(function (a) { return a.locked; }), back: live.some(function (a) { return a.back; }),
    token: appToken_(x), awards: awards };
}

/** 没交的附件（只提示，不挡；维护者定 2026-12-28）：申请表都要；联课团体还要名单、PPT（文件或链接都可以） */
function appMissing_(x) {
  var out = [];
  if (!x['申请表']) out.push('申请表');
  if (x['申请类型'] === APP_KIND_CLUB) {
    if (!x['名单']) out.push('团体名单');
    if (!x['PPT文件'] && !x['PPT链接']) out.push('PPT / Canva');
  }
  return out;
}

function awardOut_(a, rs) {
  var live = rs.filter(function (r) { return r['状态'] !== ST.voided; });
  var locked = live.some(function (r) { return ST_OPEN.indexOf(r['状态']) < 0; });
  return { id: a['奖项ID'], app: a['申请ID'], kind: a['个人团体'], item: a['组别项目'], rank: a['名次类别'], text: a['奖状原文'],
    cert: a['奖状数'], cup: a['奖杯数'], medal: a['奖牌数'], shared: a['是否共享'] === '是', photo: !!a['照片'],
    voided: a['状态'] === '作废', voidWhy: a['作废原因'], locked: locked, back: live.some(function (r) { return r['状态'] === ST.draft; }),
    by: a['建立人'], count: statusCount_(rs), token: awardToken_(a, rs), recs: rs.map(recOut_) };
}

var APP_FREE = ['接收日期', '是否颁奖', '周会ID', 'PPT', 'Sites', 'PPT链接'];   // 申请：一直可以改（类型、学号、学会建立后不能改）

/** 网页送来的申请栏位 → 整理好的文字 {f, errors, meetingOk} */
function appFields_(ss, raw) {
  raw = raw || {};
  var f = {}, errors = [];
  f['申请类型'] = pickName_(APP_KINDS, raw['申请类型']);
  f['学号'] = sidNorm_(raw['学号']);
  f['学会代码'] = trim_(raw['学会代码']).toUpperCase();
  f['接收日期'] = dateIn_(raw['接收日期']) || trim_(raw['接收日期']);
  ['是否颁奖', 'PPT', 'Sites'].forEach(function (k) { f[k] = yesIn_(raw[k]); });
  f['周会ID'] = f['是否颁奖'] ? trim_(raw['周会ID']) : '';
  f['PPT链接'] = trim_(raw['PPT链接']);
  if (f['PPT链接'].length > 500) errors.push('PPT / Canva 链接太长');
  return { f: f, errors: errors, meetingOk: !f['周会ID'] || meetings_(ss).some(function (m) { return m.id === f['周会ID']; }) };
}

/** 新申请的一行（还没编号、还没写）：姓名班级 / 学会名称存快照，接收者 = 登入的人 */
function appNewRow_(f, look, clubs, who, now) {
  var one = f['申请类型'] === APP_KIND_ONE, l = one ? look.look[f['学号']] : null, club = one ? null : clubs.filter(function (k) { return k.code === f['学会代码']; })[0];
  var row = { '申请ID': '', '比赛ID': '', '申请类型': f['申请类型'], '学号': one ? f['学号'] : '', '姓名': one ? l.name : '', '班级': one ? l.cls : '',
    '学会代码': one ? '' : club.code, '学会名称': one ? '' : club.name, '接收者': who.email,
    '申请表': '', '名单': '', 'PPT文件': '', '状态': '有效', '作废原因': '', '建立人': who.email, '建立时间': now, '更新时间': now };
  APP_FREE.forEach(function (k) { row[k] = f[k]; });
  return row;
}

/** 写新申请（发编号）：row 会补上申请ID、比赛ID */
function appWrite_(ss, d, row, c, logs) {
  row['申请ID'] = nextIds_(ss, 'P' + c['年份'], 1, 4)[0];
  row['比赛ID'] = c['比赛ID'];
  appendText_(d.apps, [row]);
  logs.push({ action: '新增申请', id: row['申请ID'], detail: c['全名'] + ' · ' + row['申请类型'] + ' ' + (row['学号'] || row['学会代码'] + ' ' + row['学会名称']), after: row['申请类型'] });
}

/**
 * 新增 / 修改一份申请（一张申请表）
 * @param p {compId, appId?, token?, f:{申请类型, 学号（个人）, 学会代码（联课团体）, 接收日期, 是否颁奖, 周会ID, PPT, Sites, PPT链接}}
 *   接收者 = 登入的人（新增时自动填）
 */
function appSave(p) {
  var who = requireEnter_();
  var ss = ssActive_(); p = p || {};
  var af = appFields_(ss, p.f), f = af.f, meetingOk = af.meetingOk;
  if (af.errors.length) return { ok: false, errors: af.errors };
  return withLock_(function () {
    var d = loadData_(ss), c = byId_(d.comps.list, '比赛ID')[p.compId];
    if (!c) return { ok: false, errors: ['找不到比赛，请重新载入'] };
    var lk = yearLockWhy_(ss, c['年份']); if (lk) return { ok: false, errors: [lk] };
    var x = null;
    if (p.appId) {
      x = byId_(d.apps.list, '申请ID')[p.appId];
      if (!x || x['比赛ID'] !== c['比赛ID']) return { ok: false, errors: ['找不到这份申请，请重新载入'] };
      if (x['状态'] === '作废') return { ok: false, errors: ['这份申请已经作废'] };
      if (appToken_(x) !== p.token) return { ok: false, errors: ['这份申请在你打开之后被别人改过了，请按「重新载入」再改'] };
    }
    var look = !x && f['申请类型'] === APP_KIND_ONE && f['学号'] ? stuLookup_(ss, [f['学号']], c['年份']) : { look: {} };
    var clubs = !x && f['申请类型'] === APP_KIND_CLUB ? clubs_(ss) : [];
    var res = checkApp_({ f: f, isNew: !x, look: look.look, clubs: clubs, meetingOk: meetingOk });
    if (!res.ok) return { ok: false, errors: res.errors };
    var now = nowText_(), logs = [];
    if (!x) {
      x = appNewRow_(f, look, clubs, who, now);
      appWrite_(ss, d, x, c, logs);
    } else {
      var vals = { '更新时间': now }, diff = [];
      APP_FREE.forEach(function (k) { if (trim_(x[k]) !== f[k]) { vals[k] = f[k]; diff.push(k + '：' + (x[k] || '空') + ' → ' + (f[k] || '空')); } });
      if (!diff.length) return { ok: true, appId: x['申请ID'], saved: 0, view: compView_(ss, c['比赛ID']) };
      writeCells_(d.apps, [{ row: x._row, vals: vals }]);
      logs.push({ action: '改申请', id: x['申请ID'], detail: diff.join('；'), before: diff.length, after: '' });
    }
    SpreadsheetApp.flush();
    cacheBump_();
    auditMany_(ss, who.email, logs);
    return { ok: true, appId: x['申请ID'], saved: 1, view: compView_(ss, c['比赛ID']) };
  });
}

/** 作废整份申请（登记错了）：只有里面的学生都还没批准才可以；不删除，写原因 */
function appVoid(p) {
  var who = requireEnter_();
  var ss = ssActive_(); p = p || {};
  var why = trim_(p.why);
  if (!why) return { ok: false, errors: ['请写作废的原因'] };
  why = cleanText_(why, 200, '原因');
  return withLock_(function () {
    var d = loadData_(ss), x = byId_(d.apps.list, '申请ID')[p.appId];
    if (!x || x['状态'] === '作废') return { ok: false, errors: ['找不到这份申请，请重新载入'] };
    var lk = yearLockWhy_(ss, (byId_(d.comps.list, '比赛ID')[x['比赛ID']] || {})['年份']); if (lk) return { ok: false, errors: [lk] };
    if (appToken_(x) !== p.token) return { ok: false, errors: ['这份申请在你打开之后被别人改过了，请按「重新载入」'] };
    var aws = d.awards.list.filter(function (a) { return a['申请ID'] === x['申请ID'] && a['状态'] !== '作废'; });
    var ids = aws.map(function (a) { return a['奖项ID']; });
    var rs = d.recs.list.filter(function (r) { return ids.indexOf(r['奖项ID']) >= 0 && r['状态'] !== ST.voided; });
    var bad = rs.filter(function (r) { return ST_OPEN.indexOf(r['状态']) < 0; });
    if (bad.length) return { ok: false, errors: ['这份申请有 ' + bad.length + ' 位学生已经' + bad[0]['状态'] + '，不能整份作废'] };
    var now = nowText_(), logs = [];
    writeCells_(d.recs, rs.map(function (r) {
      logs.push({ action: '作废得奖学生', id: r['记录ID'], detail: r['学号'] + '：' + why, before: r['状态'], after: ST.voided });
      return { row: r._row, vals: { '状态': ST.voided, '作废原因': why, '更新时间': now } };
    }));
    writeCells_(d.awards, aws.map(function (a) {
      logs.push({ action: '作废奖项', id: a['奖项ID'], detail: why, before: '有效', after: '作废' });
      return { row: a._row, vals: { '状态': '作废', '作废原因': why, '更新时间': now } };
    }));
    writeCells_(d.apps, [{ row: x._row, vals: { '状态': '作废', '作废原因': why, '更新时间': now } }]);
    logs.push({ action: '作废申请', id: x['申请ID'], detail: why, before: '有效', after: '作废' });
    SpreadsheetApp.flush();
    cacheBump_();
    auditMany_(ss, who.email, logs);
    return { ok: true, view: compView_(ss, x['比赛ID']) };
  });
}

/** 照申请表登记（先填学生或学会，再找比赛）：申请表格要的选项 */
function enterInit() {
  requireEnter_();
  var ss = ssActive_();
  return { kinds: APP_KINDS, clubs: clubs_(ss), meetings: meetings_(ss), ranks: activeNames_(ss, 'ranks'), today: Utilities.formatDate(new Date(), APP_TZ, 'yyyy-MM-dd'), thisYear: thisYear_(), locks: yearLocks_(ss) };
}

/** 贴上学号后先给老师看姓名和班级（还没保存） */
function stuPreview(p) {
  requireEnter_();
  var ss = ssActive_(); p = p || {};
  // 还没选比赛（照申请表登记，先填学生）：先用今年的名单，选了比赛保存时再按比赛年份检查
  var c = p.compId ? byId_(tbl_(ss, 'comps').list, '比赛ID')[p.compId] : { '年份': thisYear_() };
  if (!c) throw new Error('找不到比赛，请重新载入');
  var ids = splitIds_(p.text), seen = {};
  if (ids.length > MAX_IDS) return { ok: false, errors: ['一次最多 ' + MAX_IDS + ' 个学号（这次 ' + ids.length + ' 个）'] };
  var l = stuLookup_(ss, ids, c['年份']);
  return { ok: true, year: c['年份'], yearMissing: l.yearMissing, list: ids.map(function (sid) {
    var x = l.look[sid] || {}, twice = !!seen[sid]; seen[sid] = true;
    return { sid: sid, found: !!x.found, inYear: !!x.inYear, year: x.year || '', name: x.name || '', cls: x.cls || '', twice: twice };
  }) };
}

var AWARD_KEYS = ['个人团体', '组别项目', '名次类别', '奖状原文'];          // 已批准后锁住
var AWARD_FREE = ['奖状数', '奖杯数', '奖牌数', '是否共享'];   // 一直可以改

/**
 * 保存一个奖项（新增或修改）+ 新加的学生。检查通过 → 学生自动变「待审批」。
 * @param p {compId, appId, awardId?, token?, f:{个人团体, 组别项目, 名次类别, 奖状原文, 奖状数, 奖杯数, 奖牌数, 是否共享},
 *           ids: 新加的学号（一次可贴多个；个人申请不用填，自动是申请的学生）, explain: {警告key: 说明}}
 * @return {ok, errors?, missing?（要填说明的警告）, awardId, added, view}
 */
function awardSave(p) {
  var who = requireEnter_();
  var ss = ssActive_(); p = p || {};
  var ff = awardFields_(ss, p.f);
  if (ff.errors.length) return { ok: false, errors: ff.errors };
  return withLock_(function () {
    var d = loadData_(ss), c = byId_(d.comps.list, '比赛ID')[p.compId];
    if (!c) return { ok: false, errors: ['找不到比赛，请重新载入'] };
    var lk = yearLockWhy_(ss, c['年份']); if (lk) return { ok: false, errors: [lk] };
    var app = byId_(d.apps.list, '申请ID')[p.appId];
    if (!app || app['比赛ID'] !== c['比赛ID']) return { ok: false, errors: ['请先选这个奖项属于哪一份申请（找不到申请，请重新载入）'] };
    if (app['状态'] === '作废') return { ok: false, errors: ['这份申请已经作废'] };
    var a = null, mine = [];
    if (p.awardId) {
      a = byId_(d.awards.list, '奖项ID')[p.awardId];
      if (!a || a['比赛ID'] !== c['比赛ID'] || a['申请ID'] !== app['申请ID']) return { ok: false, errors: ['找不到这个奖项，请重新载入'] };
      if (a['状态'] === '作废') return { ok: false, errors: ['这个奖项已经作废'] };
      mine = d.recs.list.filter(function (r) { return r['奖项ID'] === a['奖项ID']; });
      if (awardToken_(a, mine) !== p.token) return { ok: false, errors: ['这个奖项在你打开之后被别人改过了（或主任刚审批），请按「重新载入」再改'] };
    }
    var plan = awardPlan_(ss, d, { c: c, app: app, a: a, mine: mine, f: ff.f, adds: splitIds_(p.ids), explain: p.explain });
    if (!plan.ok) return { ok: false, errors: plan.errors, missing: plan.missing };
    var logs = [], out = awardWrite_(ss, d, plan, who, nowText_(), logs);
    SpreadsheetApp.flush();
    cacheBump_();
    auditMany_(ss, who.email, logs);
    return { ok: true, awardId: out.awardId, added: out.added, back: out.back, view: compView_(ss, c['比赛ID']) };
  });
}

/** 网页送来的奖项栏位 → 整理好的文字 {f, errors} */
function awardFields_(ss, raw) {
  raw = raw || {};
  var f = {}, errors = [];
  try {
    f['个人团体'] = trim_(raw['个人团体']);
    f['组别项目'] = cleanText_(trim_(raw['组别项目']), 100, '组别项目');
    f['名次类别'] = pickName_(activeNames_(ss, 'ranks'), raw['名次类别']);
    f['奖状原文'] = cleanText_(trim_(raw['奖状原文']), 200, '奖状原文');
  } catch (e) { errors.push(e.message); }
  ['奖状数', '奖杯数', '奖牌数'].forEach(function (k) { var n = countIn_(raw[k]); f[k] = n < 0 ? raw[k] : String(n); });
  f['是否共享'] = yesIn_(raw['是否共享']);
  return { f: f, errors: errors };
}

/**
 * 检查一个奖项（还不写）。x = {c 比赛, app 申请, a 原本的奖项（新增 = null）, mine 原本的学生, f, adds, explain,
 *   extra: [{sid, item, rank}] 同一次一起保存、排在前面的奖项（一页登记用）, keyPrefix: 警告 key 的前缀}
 * c、app 可以是还没写进试算表的（一页登记：新的一届、新的申请）。
 * @return {ok, errors, missing} 或 {ok: true, …写入要用的东西}
 */
function awardPlan_(ss, d, x) {
  var c = x.c, app = x.app, a = x.a, f = x.f, adds = x.adds || [], mine = x.mine || [];
  // 个人申请：奖项一定是「个人」，学生就是申请的那一位（新奖项自动加上，不用贴学号）
  if (app['申请类型'] === APP_KIND_ONE) { f['个人团体'] = '个人'; adds = a ? [] : [app['学号']]; }
  var live = mine.filter(function (r) { return r['状态'] !== ST.voided; });
  var locked = live.some(function (r) { return ST_OPEN.indexOf(r['状态']) < 0; });
  var keyChanged = !a || AWARD_KEYS.some(function (k) { return trim_(a[k]) !== f[k]; });
  if (a && locked && keyChanged) return { ok: false, errors: ['这个奖项已经有学生批准了：个人 / 团体、组别项目、名次类别、奖状原文不能再改（数量、照片可以改）。要补加新的奖，请另外登记一个奖项'], missing: [] };
  var awById = byId_(d.awards.list, '奖项ID'), others = (x.extra || []).slice();
  d.recs.list.forEach(function (r) {
    if (!c['比赛ID'] || r['比赛ID'] !== c['比赛ID'] || r['状态'] === ST.voided || (a && r['奖项ID'] === a['奖项ID'])) return;
    var o = awById[r['奖项ID']]; if (o && o['状态'] !== '作废') others.push({ sid: r['学号'], item: o['组别项目'], rank: o['名次类别'] });
  });
  var look = stuLookup_(ss, adds, c['年份']);
  var pre = x.keyPrefix || '', explain = {};
  Object.keys(x.explain || {}).forEach(function (k) { if (k.indexOf(pre) === 0) explain[k.slice(pre.length)] = x.explain[k]; });
  var res = checkAward_({ compId: c['比赛ID'] || 'new', year: c['年份'], f: f, ranks: activeNames_(ss, 'ranks').concat(a && !keyChanged ? [a['名次类别']] : []),
    adds: adds, keep: live.map(function (r) { return { sid: r['学号'] }; }), look: look.look, yearMissing: look.yearMissing,
    others: others, recheck: keyChanged, explain: explain });
  if (!res.ok) return { ok: false, errors: res.errors, missing: res.missing.map(function (w) { return { key: pre + w.key, text: w.text }; }) };
  return { ok: true, c: c, app: app, a: a, f: f, adds: adds, live: live, keyChanged: keyChanged, look: look, res: res, explain: explain };
}

/** 写一个检查过的奖项 + 学生（在锁里叫）。logs 会加上修改记录。@return {awardId, added, back} */
function awardWrite_(ss, d, plan, who, now, logs) {
  var c = plan.c, app = plan.app, a = plan.a, f = plan.f, res = plan.res, explain = plan.explain, look = plan.look;
  var noteFor = function (sid) {
    var ws = res.warns.filter(function (w) { return !w.sid || w.sid === sid; });
    return { warn: ws.map(function (w) { return w.text; }).join('；'), note: ws.map(function (w) { return cleanText_(trim_(explain[w.key]), 200, '说明'); }).join('；') };
  };
  var sug = c['级别'] ? rewardFor_(rewardRows_(tbl_(ss, 'rewards').list), c['年份'], c['级别'], f['名次类别']) : null;
  var sugVals = sug && !sug.pending ? { '建议大功': sug.a, '建议小功': sug.b, '建议优点': sug.c } : { '建议大功': '', '建议小功': '', '建议优点': '' };
  if (!a) {
    var aid = nextIds_(ss, 'J' + c['年份'], 1, 5)[0], row = { '奖项ID': aid, '比赛ID': c['比赛ID'], '申请ID': app['申请ID'], '照片': '', '状态': '有效', '作废原因': '', '建立人': who.email, '建立时间': now, '更新时间': now };
    AWARD_KEYS.concat(AWARD_FREE).forEach(function (k) { row[k] = f[k]; });
    appendText_(d.awards, [row]);
    a = row;
    logs.push({ action: '新增奖项', id: aid, detail: c['全名'] + ' · ' + f['组别项目'] + ' · ' + f['名次类别'], after: f['奖状原文'] });
  } else {
    var vals = { '更新时间': now }, diff = [];
    AWARD_KEYS.concat(AWARD_FREE).forEach(function (k) { if (trim_(a[k]) !== f[k]) { vals[k] = f[k]; diff.push(k + '：' + (a[k] || '空') + ' → ' + (f[k] || '空')); } });
    writeCells_(d.awards, [{ row: a._row, vals: vals }]);
    if (diff.length) logs.push({ action: '改奖项', id: a['奖项ID'], detail: diff.join('；'), before: AWARD_KEYS.map(function (k) { return a[k]; }).join(' · '), after: AWARD_KEYS.map(function (k) { return f[k]; }).join(' · ') });
  }
  // 原本的学生：改了项目 / 名次，或被退回（草稿）→ 自动回到待审批
  var edits = [];
  plan.live.forEach(function (r) {
    if (ST_OPEN.indexOf(r['状态']) < 0) return;
    if (!plan.keyChanged && r['状态'] !== ST.draft) return;
    var v = { '状态': ST.pending, '更新时间': now };
    if (plan.keyChanged) {
      var n = noteFor(r['学号']);
      if (n.warn) { v['警告'] = [r['警告'], n.warn].filter(Boolean).join('；'); v['说明'] = [r['说明'], n.note].filter(Boolean).join('；'); }
      Object.keys(sugVals).forEach(function (k) { v[k] = sugVals[k]; });
    }
    edits.push({ row: r._row, vals: v });
    if (r['状态'] !== ST.pending) logs.push({ action: '改好送回审批', id: r['记录ID'], before: r['状态'], after: ST.pending });
  });
  writeCells_(d.recs, edits);
  // 新加的学生：姓名、班级存固定值（快照），之后升班也不变
  var fresh = []; plan.adds.forEach(function (s) { if (fresh.indexOf(s) < 0) fresh.push(s); });
  var ids = fresh.length ? nextIds_(ss, 'R' + c['年份'], fresh.length, 5) : [];
  appendText_(d.recs, fresh.map(function (sid, i) {
    var l = look.look[sid], n = noteFor(sid), row = { '记录ID': ids[i], '奖项ID': a['奖项ID'], '比赛ID': c['比赛ID'], '学号': sid, '姓名': l.name, '班级': l.cls,
      '警告': n.warn, '说明': n.note, '状态': ST.pending, '建立人': who.email, '建立时间': now, '更新时间': now };
    Object.keys(sugVals).forEach(function (k) { row[k] = sugVals[k]; });
    logs.push({ action: '新增得奖学生', id: ids[i], detail: a['奖项ID'] + ' ' + sid + (n.warn ? '（警告：' + n.warn + ' → 说明：' + n.note + '）' : ''), after: ST.pending });
    return row;
  }));
  return { awardId: a['奖项ID'], added: fresh.length, back: edits.length };
}

/** 作废还没批准的得奖学生（不删除，写原因）。整个奖项都没有人了 → 奖项也作废 */
function recVoid(p) {
  var who = requireEnter_();
  var ss = ssActive_(); p = p || {};
  var why = trim_(p.why);
  if (!why) return { ok: false, errors: ['请写作废的原因'] };
  why = cleanText_(why, 200, '原因');
  return withLock_(function () {
    var d = loadData_(ss), a = byId_(d.awards.list, '奖项ID')[p.awardId];
    if (!a) return { ok: false, errors: ['找不到这个奖项，请重新载入'] };
    var lk = yearLockWhy_(ss, (byId_(d.comps.list, '比赛ID')[a['比赛ID']] || {})['年份']); if (lk) return { ok: false, errors: [lk] };
    var mine = d.recs.list.filter(function (r) { return r['奖项ID'] === a['奖项ID']; });
    if (awardToken_(a, mine) !== p.token) return { ok: false, errors: ['这个奖项在你打开之后被别人改过了，请按「重新载入」'] };
    var pick = p.all ? mine.filter(function (r) { return r['状态'] !== ST.voided; }) : mine.filter(function (r) { return (p.ids || []).indexOf(r['记录ID']) >= 0; });
    if (!pick.length) return { ok: false, errors: ['没有选学生'] };
    var bad = pick.filter(function (r) { return ST_OPEN.indexOf(r['状态']) < 0; });
    if (bad.length) return { ok: false, errors: [bad.map(function (r) { return r['学号']; }).join('、') + ' 已经' + bad[0]['状态'] + '，不能作废' + (bad[0]['状态'] === ST.done ? '（有错要新增更正记录）' : '')] };
    var now = nowText_(), logs = [];
    writeCells_(d.recs, pick.map(function (r) {
      logs.push({ action: '作废得奖学生', id: r['记录ID'], detail: r['学号'] + '：' + why, before: r['状态'], after: ST.voided });
      return { row: r._row, vals: { '状态': ST.voided, '作废原因': why, '更新时间': now } };
    }));
    var left = mine.filter(function (r) { return r['状态'] !== ST.voided && pick.indexOf(r) < 0; });
    if (!left.length) {
      writeCells_(d.awards, [{ row: a._row, vals: { '状态': '作废', '作废原因': why, '更新时间': now } }]);
      logs.push({ action: '作废奖项', id: a['奖项ID'], detail: why, before: '有效', after: '作废' });
    } else writeCells_(d.awards, [{ row: a._row, vals: { '更新时间': now } }]);
    SpreadsheetApp.flush();
    cacheBump_();
    auditMany_(ss, who.email, logs);
    return { ok: true, voided: pick.length, view: compView_(ss, a['比赛ID']) };
  });
}
