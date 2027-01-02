/**
 * Director.gs —— 界面 2：联课处审批（以「比赛」为单位，不是逐个学生）
 *
 *   - 定比赛级别，全部得奖者自动套用：同一场比赛的级别必定相同（级别存在「比赛」上，不存在学生上）
 *   - 系统按对照表算好建议奖励；可整场批准，或退回（必填原因）
 *   - 可改个别奖励，必填例外原因；对照表没有的组合 = 待主任决定，要逐个填
 *   - 异常记录置顶并标示
 *   - 已批准的比赛后来补加奖项：沿用已定级别（不能再改），新奖项仍要批准
 * 批准那一刻把建议和核准奖励存成固定值：之后改对照表，已批准的不变。
 */

/** 已经定案、不能再改级别的状态 */
var ST_FIXED = [ST.approved, ST.submitted, ST.done, ST.noReward];

/** 待审批清单：每场比赛一行，有异常的置顶 */
function dirQueue() {
  requireApprove_();
  var ss = ssActive_(), d = loadData_(ss), table = rewardRows_(tbl_(ss, 'rewards').list), cap = capOf_(ss), locks = yearLocks_(ss);
  var aw = byId_(d.awards.list, '奖项ID'), by = {};
  d.recs.list.forEach(function (r) { if (r['比赛ID']) (by[r['比赛ID']] = by[r['比赛ID']] || []).push(r); });
  var list = d.comps.list.filter(function (c) { return (by[c['比赛ID']] || []).some(function (r) { return r['状态'] === ST.pending; }); }).map(function (c) {
    var rs = by[c['比赛ID']], an = anomalies_(c, rs, aw, table, cap, c['级别']), pend = rs.filter(function (r) { return r['状态'] === ST.pending; });
    var flagged = pend.filter(function (r) { return an[r['记录ID']].length; }).length;
    return { id: c['比赛ID'], name: c['全名'], year: c['年份'], date: dmy_(c['比赛日期']), level: c['级别'], pending: pend.length,
      students: pend.map(function (r) { return r['学号']; }).filter(function (s, i, all) { return all.indexOf(s) === i; }).length,
      flagged: flagged, locked: locks.list.indexOf(c['年份']) >= 0, since: dmy_(pend.reduce(function (m, r) { return !m || r['更新时间'] < m ? r['更新时间'] : m; }, '').slice(0, 10)), count: statusCount_(rs) };
  }).sort(function (a, b) { return (b.flagged ? 1 : 0) - (a.flagged ? 1 : 0) || (a.since < b.since ? -1 : 1); });
  return { list: list };
}

function capOf_(ss) { var n = nfkc_(readSettings_(ss)['同一场比赛奖励上限']); return /^\d+$/.test(n) && +n > 0 ? +n : 0; }

/**
 * 每笔记录的异常（置顶、标示用）：{记录ID: [字]}
 *   有警告（老师填过说明的）、名次是「其他」或对照表查不到（待主任决定）、超过同一场比赛奖励上限
 */
function anomalies_(c, rs, aw, table, cap, level) {
  var out = {}, live = rs.filter(function (r) { return r['状态'] !== ST.voided && r['状态'] !== ST.noReward; }), per = {};
  live.forEach(function (r) { per[r['学号']] = (per[r['学号']] || 0) + 1; });
  rs.forEach(function (r) {
    var a = aw[r['奖项ID']] || {}, list = [];
    if (r['警告']) list.push('警告：' + r['警告'] + (r['说明'] ? '（老师说明：' + r['说明'] + '）' : ''));
    if (sameName_(a['名次类别'], RANK_OTHER)) list.push('名次是「' + RANK_OTHER + '」');
    else if (level && !sameName_(level, LEVEL_NO) && rewardFor_(table, c['年份'], level, a['名次类别']).pending) list.push('对照表没有这个组合，待主任决定');
    if (cap && per[r['学号']] > cap && r['状态'] !== ST.voided) list.push('同一场比赛有 ' + per[r['学号']] + ' 个奖（上限 ' + cap + '，待主任决定）');
    if (r['退回原因'] && r['状态'] === ST.pending) list.push('之前被退回：' + r['退回原因']);
    out[r['记录ID']] = list;
  });
  return out;
}

/**
 * 一场比赛的审批画面
 * @param p {compId, level?} level = 联课处在下拉选的级别（还没保存）；省略 = 比赛已经存的级别
 */
function dirComp(p) {
  requireApprove_();
  p = p || {};
  return dirView_(ssActive_(), p.compId, p.level);
}

function dirView_(ss, id, want) {
  var d = loadData_(ss), c = byId_(d.comps.list, '比赛ID')[id];
  if (!c) throw new Error('找不到比赛 ' + id + '，请重新载入');
  var rs = d.recs.list.filter(function (r) { return r['比赛ID'] === id; });
  var fixed = !!c['级别'] && rs.some(function (r) { return ST_FIXED.indexOf(r['状态']) >= 0; });
  var level = fixed ? c['级别'] : (trim_(want) ? pickName_(activeNames_(ss, 'levels'), want) : c['级别']);
  var table = rewardRows_(tbl_(ss, 'rewards').list), aw = byId_(d.awards.list, '奖项ID'), an = anomalies_(c, rs, aw, table, capOf_(ss), level);
  var groups = {};
  rs.filter(function (r) { return r['状态'] !== ST.voided; }).forEach(function (r) {
    var a = aw[r['奖项ID']] || {}, o = recOut_(r);
    if (r['状态'] === ST.pending) { var s = rewardFor_(table, c['年份'], level, a['名次类别']); o.sug = s.pending ? null : s; o.sugText = rewardText_(s); o.sugPending = !!s.pending; o.no = !!s.no; }
    o.flags = an[r['记录ID']] || [];
    (groups[r['奖项ID']] = groups[r['奖项ID']] || { a: a, recs: [] }).recs.push(o);
  });
  var awards = Object.keys(groups).map(function (k) {
    var g = groups[k], a = g.a;
    g.recs.sort(function (x, y) { return (x.status === ST.pending ? 0 : 1) - (y.status === ST.pending ? 0 : 1) || (y.flags.length ? 1 : 0) - (x.flags.length ? 1 : 0) || (x.sid < y.sid ? -1 : 1); });
    return { id: k, app: a['申请ID'], kind: a['个人团体'], item: a['组别项目'], rank: a['名次类别'], text: a['奖状原文'], cert: a['奖状数'], cup: a['奖杯数'], medal: a['奖牌数'],
      shared: a['是否共享'] === '是', photo: !!a['照片'], recs: g.recs,
      pending: g.recs.filter(function (r) { return r.status === ST.pending; }).length, flagged: g.recs.filter(function (r) { return r.status === ST.pending && r.flags.length; }).length };
  }).sort(function (x, y) { return (y.flagged ? 1 : 0) - (x.flagged ? 1 : 0) || (y.pending ? 1 : 0) - (x.pending ? 1 : 0) || (x.id < y.id ? -1 : 1); });
  // 每份申请的附件放在奖项旁边；没交的写红字「未交」（只提示，不算异常、不挡；维护者定 2026-12-28）
  var meet = byId_(meetings_(ss), 'id');
  var apps = d.apps.list.filter(function (x) { return x['比赛ID'] === id && x['状态'] !== '作废'; }).map(function (x) {
    var mine = awards.filter(function (w) { return w.app === x['申请ID']; }), m = meet[x['周会ID']];
    return { id: x['申请ID'], kind: x['申请类型'], one: x['申请类型'] === APP_KIND_ONE, sid: x['学号'], name: x['姓名'], cls: x['班级'],
      club: x['学会代码'], clubName: x['学会名称'], recvText: dmy_(x['接收日期']), recvBy: x['接收者'],
      give: x['是否颁奖'] === '是', meeting: m ? m.name + '（' + m.dateText + '）' : '', ppt: x['PPT'] === '是', sites: x['Sites'] === '是', pptLink: x['PPT链接'],
      files: { '申请表': !!x['申请表'], '名单': !!x['名单'], 'PPT文件': !!x['PPT文件'] }, missing: appMissing_(x), awards: mine,
      pending: mine.reduce(function (n, w) { return n + w.pending; }, 0), flagged: mine.reduce(function (n, w) { return n + w.flagged; }, 0) };
  }).filter(function (x) { return x.awards.length; })
    .sort(function (x, y) { return (y.flagged ? 1 : 0) - (x.flagged ? 1 : 0) || (y.pending ? 1 : 0) - (x.pending ? 1 : 0) || (x.id < y.id ? -1 : 1); });
  return { lock: yearLockWhy_(ss, c['年份']), comp: { id: id, name: c['全名'], year: c['年份'], date: dmy_(c['比赛日期']), host: c['主办方'], level: c['级别'], levelBy: c['级别审批人'], levelAt: dmy_(c['级别时间']), yearWhy: c['年份说明'] },
    level: level, fixed: fixed, levels: activeNames_(ss, 'levels'), apps: apps, awards: awards, count: statusCount_(rs), token: compToken_(c, rs) };
}

/**
 * 整场批准：这场比赛全部「待审批」的学生一起批准（要先退回的，先按退回）。
 * @param p {compId, level, token, levelWhy?（不批准的原因）, items:[{id, fin:{a,b,c}?（改了才送）, why?, no?（不给奖励）}]}
 */
function dirApprove(p) {
  var who = requireApprove_();
  var ss = ssActive_(); p = p || {};
  return withLock_(function () {
    var d = loadData_(ss), c = byId_(d.comps.list, '比赛ID')[p.compId];
    if (!c) return { ok: false, errors: ['找不到比赛，请重新载入'] };
    var lk = yearLockWhy_(ss, c['年份']); if (lk) return { ok: false, errors: [lk] };
    var rs = d.recs.list.filter(function (r) { return r['比赛ID'] === c['比赛ID']; });
    if (compToken_(c, rs) !== p.token) return { ok: false, errors: ['这场比赛在你打开之后有改动（老师刚改过或另一位刚审批），请按「重新载入」再审批'] };
    var level = pickName_(activeNames_(ss, 'levels').concat(c['级别'] ? [c['级别']] : []), p.level), fixed = !!c['级别'] && rs.some(function (r) { return ST_FIXED.indexOf(r['状态']) >= 0; });
    var errors = [];
    if (!level) errors.push('请先定比赛级别');
    else if (!activeNames_(ss, 'levels').concat(c['级别'] ? [c['级别']] : []).some(function (x) { return x === level; })) errors.push('级别「' + level + '」不在选项里');
    if (fixed && level !== c['级别']) errors.push('这场比赛已经有学生按「' + c['级别'] + '」批准了，级别不能再改（同一场比赛的级别必定相同）');
    var pend = rs.filter(function (r) { return r['状态'] === ST.pending; });
    if (!pend.length) errors.push('这场比赛没有待审批的学生');
    var items = {}; (p.items || []).forEach(function (it) { if (it && it.id) items[it.id] = it; });
    if (pend.some(function (r) { return !items[r['记录ID']]; })) errors.push('有新的待审批学生，请按「重新载入」');
    var levelWhy = '';
    if (sameName_(level, LEVEL_NO)) {
      levelWhy = trim_(p.levelWhy);
      if (!levelWhy) errors.push('选了「' + LEVEL_NO + '」，请写原因');
    }
    if (errors.length) return { ok: false, errors: errors };
    var table = rewardRows_(tbl_(ss, 'rewards').list), aw = byId_(d.awards.list, '奖项ID'), now = nowText_(), edits = [], logs = [], nOk = 0, nNo = 0;
    pend.forEach(function (r) {
      var a = aw[r['奖项ID']] || {}, it = items[r['记录ID']], sug = rewardFor_(table, c['年份'], level, a['名次类别']), why = trim_(it.why), fin, status = ST.approved;
      var at = r['学号'] + '（' + a['组别项目'] + ' · ' + a['名次类别'] + '）';
      if (sameName_(level, LEVEL_NO)) { fin = { a: 0, b: 0, c: 0 }; status = ST.noReward; why = levelWhy; }
      else if (it.no) { if (!why) { errors.push(at + '：不给奖励要写原因'); return; } fin = { a: 0, b: 0, c: 0 }; status = ST.noReward; }
      else {
        fin = it.fin ? rewardIn_(it.fin) : (sug.pending ? null : sug);
        if (it.fin && !fin) { errors.push(at + '：奖励要填 0 ~ 20 的整数'); return; }
        if (!fin) { errors.push(at + '：' + (sug.why || '待主任决定') + '，请填奖励'); return; }
        if ((sug.pending || !rewardSame_(fin, sug)) && !why) { errors.push(at + '：奖励和建议（' + rewardText_(sug) + '）不同，必填例外原因'); return; }
      }
      try { why = cleanText_(why, 200, '原因'); } catch (e) { errors.push(at + '：' + e.message); return; }
      var v = { '核准大功': fin.a, '核准小功': fin.b, '核准优点': fin.c, '例外原因': why, '状态': status, '审批人': who.email, '审批时间': now, '更新时间': now,
        '建议大功': sug.pending ? '' : sug.a, '建议小功': sug.pending ? '' : sug.b, '建议优点': sug.pending ? '' : sug.c };
      edits.push({ row: r._row, vals: v });
      if (status === ST.approved) nOk++; else nNo++;
      logs.push({ action: status === ST.approved ? '批准' : '不给奖励', id: r['记录ID'], detail: at + ' 级别 ' + level + '，建议 ' + rewardText_(sug) + (why ? '；原因：' + why : ''),
        before: r['状态'], after: status + ' ' + rewardText_(fin) });
    });
    if (errors.length) return { ok: false, errors: errors };
    var cv = { '更新时间': now };
    if (c['级别'] !== level) { cv['级别'] = level; cv['级别审批人'] = who.email; cv['级别时间'] = now; logs.unshift({ action: '定级别', id: c['比赛ID'], detail: c['全名'], before: c['级别'], after: level }); }
    writeCells_(d.comps, [{ row: c._row, vals: cv }]);
    writeCells_(d.recs, edits);
    SpreadsheetApp.flush();
    cacheBump_();
    auditMany_(ss, who.email, logs);
    return { ok: true, approved: nOk, noReward: nNo, view: dirView_(ss, c['比赛ID']) };
  });
}

/**
 * 退回：选的学生（省略 = 全部待审批）回到「草稿」，老师改好保存后自动回到待审批。必填原因。
 * @param p {compId, token, ids?, why}
 */
function dirReturn(p) {
  var who = requireApprove_();
  var ss = ssActive_(); p = p || {};
  var why = trim_(p.why);
  if (!why) return { ok: false, errors: ['退回要写原因'] };
  why = cleanText_(why, 200, '原因');
  return withLock_(function () {
    var d = loadData_(ss), c = byId_(d.comps.list, '比赛ID')[p.compId];
    if (!c) return { ok: false, errors: ['找不到比赛，请重新载入'] };
    var lk = yearLockWhy_(ss, c['年份']); if (lk) return { ok: false, errors: [lk] };
    var rs = d.recs.list.filter(function (r) { return r['比赛ID'] === c['比赛ID']; });
    if (compToken_(c, rs) !== p.token) return { ok: false, errors: ['这场比赛在你打开之后有改动，请按「重新载入」'] };
    var pick = rs.filter(function (r) { return r['状态'] === ST.pending && (!p.ids || !p.ids.length || p.ids.indexOf(r['记录ID']) >= 0); });
    if (!pick.length) return { ok: false, errors: ['没有可以退回的待审批学生'] };
    var now = nowText_(), logs = [];
    writeCells_(d.recs, pick.map(function (r) {
      logs.push({ action: '联课处退回', id: r['记录ID'], detail: r['学号'] + '：' + why, before: r['状态'], after: ST.draft });
      return { row: r._row, vals: { '状态': ST.draft, '退回原因': why, '更新时间': now } };
    }));
    writeCells_(d.comps, [{ row: c._row, vals: { '更新时间': now } }]);
    SpreadsheetApp.flush();
    cacheBump_();
    auditMany_(ss, who.email, logs);
    return { ok: true, returned: pick.length, view: dirView_(ss, c['比赛ID']) };
  });
}
