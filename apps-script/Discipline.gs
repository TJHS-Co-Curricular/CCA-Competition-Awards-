/**
 * Discipline.gs —— 界面 3：训导处输入加分 + 统计（联课处批了多少、训导处输入了没有）
 *
 *   - 联课处一批准，记录就自动出现在训导处的「还没输入」，不用再按提交（维护者定 2026-12-30；「批次」分页没用到）
 *   - 训导处在学校系统输入后，在这里打勾 → 状态变「已加分」，记下谁、什么时候；联课处在「统计」「记录」看得到
 *   - 勾错了训导处自己可以取消，要写原因，留修改记录（维护者定 2026-12-30）
 *   - 资料有错可以「退回」（维护者定 2026-12-31）：回到联课处老师的「草稿」，改好 → 联课处再批准 → 再出现在这里。必填原因。
 *     只能退回还没输入的；已经打勾的要先取消打勾（学校系统里的也要先改回）
 *   - 核准奖励是「无」的（例：区域第4名）没有东西要输入，不送训导处
 *   - 年份锁：锁住的年份不能打勾、不能取消
 */

var DISC_MAX = 500;   // 一次最多打勾几笔

/** 核准的奖励 {a, b, c} */
function finOf_(r) { return { a: +r['核准大功'] || 0, b: +r['核准小功'] || 0, c: +r['核准优点'] || 0 }; }
/** 状态是「联课处批准了」的（之后训导处输入了也算） */
function isApproved_(r) { return [ST.approved, ST.submitted, ST.done].indexOf(r['状态']) >= 0; }
/** 训导处还没输入的 */
function discTodo_(r) { var f = finOf_(r); return (r['状态'] === ST.approved || r['状态'] === ST.submitted) && f.a + f.b + f.c > 0; }

/** 电邮 → 姓名（通讯录 → 应用中心名单 → 都没有就显示电邮）；同一次只查一次 */
function nameMemo_(ss) {
  var seen = {};
  return function (email) { if (!email) return ''; if (!seen[email]) seen[email] = whoIs_(ss, email).name || email; return seen[email]; };
}

/**
 * 训导处的画面：还没输入的（全部年份，不会漏掉旧的）+ 某一年已经输入的
 * @param p {year?} 已输入的看哪一年；省略 = 最近有输入的一年
 */
function discLoad(p) {
  requireDiscipline_();
  return discView_(ssActive_(), p && p.year);
}

function discView_(ss, year) {
  var d = loadData_(ss), comps = byId_(d.comps.list, '比赛ID'), aw = byId_(d.awards.list, '奖项ID'), locks = yearLocks_(ss), nameOf = nameMemo_(ss), years = {};
  var yearOf = function (r) { return (comps[r['比赛ID']] || {})['年份'] || ''; };
  var out = function (r) {
    var c = comps[r['比赛ID']] || {}, a = aw[r['奖项ID']] || {}, f = finOf_(r);
    return { id: r['记录ID'], aw: r['奖项ID'], up: r['更新时间'], sid: r['学号'], name: r['姓名'], cls: r['班级'], comp: c['全名'] || '', date: dmy_(c['比赛日期']), item: a['组别项目'] || '', rank: a['名次类别'] || '',
      a: f.a, b: f.b, c: f.c, level: c['级别'] || '', okBy: nameOf(r['审批人']), okAt: dmy_(String(r['审批时间']).slice(0, 10)), locked: locks.list.indexOf(c['年份']) >= 0, by: nameOf(r['加分人']), at: dmy_(r['加分时间']) };
  };
  // 同一位学生的几笔排在一起，方便一次输入
  var order = function (x, y) { return x.cls < y.cls ? -1 : x.cls > y.cls ? 1 : x.sid < y.sid ? -1 : x.sid > y.sid ? 1 : x.id < y.id ? -1 : 1; };
  var done = d.recs.list.filter(function (r) { return r['状态'] === ST.done; });
  done.forEach(function (r) { years[yearOf(r)] = true; });
  years = Object.keys(years).filter(Boolean).sort().reverse();
  year = years.indexOf(String(year || '')) >= 0 ? String(year) : years[0] || '';
  return { todo: d.recs.list.filter(discTodo_).map(out).sort(order),
    done: done.filter(function (r) { return yearOf(r) === year; }).sort(function (x, y) { return x['加分时间'] > y['加分时间'] ? -1 : x['加分时间'] < y['加分时间'] ? 1 : 0; }).map(out),
    years: years, year: year, lockError: locks.error };
}

/** 这几个年份现在能不能改：回传中文原因（没有 = []） */
function yearsWhy_(ss, years) {
  return years.filter(function (y, i) { return years.indexOf(y) === i; }).map(function (y) { return yearLockWhy_(ss, y); }).filter(Boolean);
}

/**
 * 打勾：训导处已经输入。整批写或整批不写；已经打过勾的挡下（不重复加分）。
 * @param p {items:[{id, up}], year?} up = 画面上那一笔的更新时间（别人刚改过就挡下）
 */
function discMark(p) {
  var who = requireDiscipline_();
  var ss = ssActive_(); p = p || {};
  var items = (Array.isArray(p.items) ? p.items : []).filter(function (x) { return x && x.id; }), seen = {};
  items = items.filter(function (x) { if (seen[x.id]) return false; seen[x.id] = true; return true; });
  if (!items.length) return { ok: false, errors: ['还没有勾选学生'] };
  if (items.length > DISC_MAX) return { ok: false, errors: ['一次最多 ' + DISC_MAX + ' 笔，请分开保存'] };
  return withLock_(function () {
    var d = loadData_(ss), recs = byId_(d.recs.list, '记录ID'), comps = byId_(d.comps.list, '比赛ID'), errors = [], years = [];
    items.forEach(function (it) {
      var r = recs[it.id];
      if (!r) { errors.push('找不到记录 ' + it.id + '，请重新载入'); return; }
      if (r['状态'] === ST.done) errors.push(r['学号'] + ' ' + it.id + '：已经打过勾了（' + dmy_(r['加分时间']) + '），请重新载入，不要重复输入');
      else if (!discTodo_(r) || r['更新时间'] !== it.up) errors.push(r['学号'] + ' ' + it.id + '：在你打开之后有改动，请重新载入');
      years.push((comps[r['比赛ID']] || {})['年份']);
    });
    if (!errors.length) errors = yearsWhy_(ss, years);
    if (errors.length) return { ok: false, errors: errors };
    var now = nowText_(), logs = [];
    writeCells_(d.recs, items.map(function (it) {
      var r = recs[it.id];
      logs.push({ action: '训导处已输入', id: it.id, detail: r['学号'] + ' ' + rewardText_(finOf_(r)), before: r['状态'], after: ST.done });
      return { row: r._row, vals: { '状态': ST.done, '加分人': who.email, '加分时间': now, '更新时间': now } };
    }));
    SpreadsheetApp.flush();
    cacheBump_();
    auditMany_(ss, who.email, logs);
    return { ok: true, saved: items.length, view: discView_(ss, p.year) };
  });
}

/** 取消打勾（勾错了）：回到「还没输入」。必填原因。@param p {id, up, why, year?} */
function discUnmark(p) {
  var who = requireDiscipline_();
  var ss = ssActive_(); p = p || {};
  if (!trim_(p.why)) return { ok: false, errors: ['取消打勾要写原因'] };
  var why = cleanText_(p.why, 200, '原因');
  return withLock_(function () {
    var d = loadData_(ss), r = byId_(d.recs.list, '记录ID')[p.id];
    if (!r) return { ok: false, errors: ['找不到记录，请重新载入'] };
    if (r['状态'] !== ST.done || r['更新时间'] !== p.up) return { ok: false, errors: [r['学号'] + '：在你打开之后有改动，请重新载入'] };
    var lk = yearsWhy_(ss, [(byId_(d.comps.list, '比赛ID')[r['比赛ID']] || {})['年份']]);
    if (lk.length) return { ok: false, errors: lk };
    writeCells_(d.recs, [{ row: r._row, vals: { '状态': ST.approved, '加分人': '', '加分时间': '', '更新时间': nowText_() } }]);
    SpreadsheetApp.flush();
    cacheBump_();
    audit_(ss, who.email, '取消训导处已输入', r['学号'] + '：' + why + '（原本 ' + r['加分人'] + ' ' + r['加分时间'] + ' 打勾）', r['记录ID'], ST.done, ST.approved);
    return { ok: true, view: discView_(ss, p.year) };
  });
}

/**
 * 退回还没输入的（一位，或同一个奖项的几位）→ 草稿，老师在「记录 › 只看被退回的」看到原因。整批写或整批不写。
 * 核准奖励、批准者清掉（旧值留在修改记录），联课处要重新批准。
 * @param p {items:[{id, up}], why, year?}
 */
function discReturn(p) {
  var who = requireDiscipline_();
  var ss = ssActive_(); p = p || {};
  var items = (Array.isArray(p.items) ? p.items : []).filter(function (x) { return x && x.id; }), seen = {};
  items = items.filter(function (x) { if (seen[x.id]) return false; seen[x.id] = true; return true; });
  if (!items.length || items.length > DISC_MAX) return { ok: false, errors: ['请选要退回的学生（一次最多 ' + DISC_MAX + ' 笔）'] };
  if (!trim_(p.why)) return { ok: false, errors: ['退回要写原因'] };
  var why = cleanText_('训导处退回：' + trim_(p.why), 200, '原因');
  return withLock_(function () {
    var d = loadData_(ss), recs = byId_(d.recs.list, '记录ID'), comps = byId_(d.comps.list, '比赛ID'), errors = [], years = [];
    items.forEach(function (it) {
      var r = recs[it.id];
      if (!r) { errors.push('找不到记录 ' + it.id + '，请重新载入'); return; }
      if (r['状态'] === ST.done) errors.push(r['学号'] + ' ' + it.id + '：已经打过勾了，要先取消打勾才能退回');
      else if (!discTodo_(r) || r['更新时间'] !== it.up) errors.push(r['学号'] + ' ' + it.id + '：在你打开之后有改动，请重新载入');
      years.push((comps[r['比赛ID']] || {})['年份']);
    });
    if (!errors.length) errors = yearsWhy_(ss, years);
    if (errors.length) return { ok: false, errors: errors };
    var now = nowText_(), logs = [];
    writeCells_(d.recs, items.map(function (it) {
      var r = recs[it.id];
      logs.push({ action: '训导处退回', id: it.id, detail: r['学号'] + '：' + why + (r['例外原因'] ? '（原本的例外原因：' + r['例外原因'] + '）' : ''),
        before: r['状态'] + ' ' + rewardText_(finOf_(r)) + '（' + r['审批人'] + ' ' + r['审批时间'] + '）', after: ST.draft });
      return { row: r._row, vals: { '状态': ST.draft, '退回原因': why, '核准大功': '', '核准小功': '', '核准优点': '', '例外原因': '', '审批人': '', '审批时间': '', '更新时间': now } };
    }));
    SpreadsheetApp.flush();
    cacheBump_();
    auditMany_(ss, who.email, logs);
    return { ok: true, returned: items.length, view: discView_(ss, p.year) };
  });
}

/* ---------- 统计：联课处批了多少、训导处输入了多少（联课处看） ---------- */

/** @param p {year?} 比赛年份；省略 = 今年 */
function dashLoad(p) {
  requireEnter_();
  var ss = ssActive_(), d = loadData_(ss), comps = byId_(d.comps.list, '比赛ID'), aw = byId_(d.awards.list, '奖项ID'), nameOf = nameMemo_(ss);
  var years = {}; years[thisYear_()] = true;
  d.recs.list.forEach(function (r) { var c = comps[r['比赛ID']]; if (c && isApproved_(r)) years[c['年份']] = true; });
  years = Object.keys(years).sort().reverse();
  var year = p && years.indexOf(String(p.year || '')) >= 0 ? String(p.year) : thisYear_();
  var box = function () { return { n: 0, a: 0, b: 0, c: 0 }; }, add = function (o, f) { o.n++; o.a += f.a; o.b += f.b; o.c += f.c; };
  var sum = { all: box(), done: box(), todo: box(), zero: 0, students: 0, pending: 0, noReward: 0, back: 0 }, sids = {}, by = {};
  d.recs.list.forEach(function (r) {
    var c = comps[r['比赛ID']];
    if (!c || c['年份'] !== year) return;
    if (r['状态'] === ST.pending) sum.pending++;
    if (r['状态'] === ST.noReward) sum.noReward++;
    if (r['状态'] === ST.draft) sum.back++;   // 被联课处或训导处退回，老师还没改好
    if (!isApproved_(r)) return;
    var f = finOf_(r), done = r['状态'] === ST.done, todo = discTodo_(r), a = aw[r['奖项ID']] || {};
    var o = by[c['比赛ID']] = by[c['比赛ID']] || { id: c['比赛ID'], name: c['全名'], day: c['比赛日期'], date: dmy_(c['比赛日期']), level: c['级别'], all: box(), done: 0, todo: 0, recs: [] };
    add(sum.all, f); add(o.all, f); sids[r['学号']] = true;
    if (done) { add(sum.done, f); o.done++; } else if (todo) { add(sum.todo, f); o.todo++; } else sum.zero++;
    o.recs.push({ sid: r['学号'], name: r['姓名'], cls: r['班级'], item: a['组别项目'] || '', rank: a['名次类别'] || '', text: rewardText_(f), okBy: nameOf(r['审批人']), okAt: dmy_(String(r['审批时间']).slice(0, 10)),
      state: done ? 'done' : todo ? 'todo' : 'zero', by: nameOf(r['加分人']), at: dmy_(r['加分时间']) });
  });
  sum.students = Object.keys(sids).length;
  var list = Object.keys(by).map(function (k) { return by[k]; });
  list.forEach(function (o) { o.recs.sort(function (x, y) { return x.cls < y.cls ? -1 : x.cls > y.cls ? 1 : x.sid < y.sid ? -1 : 1; }); });
  list.sort(function (x, y) { return (y.todo ? 1 : 0) - (x.todo ? 1 : 0) || (x.day > y.day ? -1 : x.day < y.day ? 1 : x.id < y.id ? -1 : 1); });
  return { year: year, years: years, sum: sum, list: list };
}
