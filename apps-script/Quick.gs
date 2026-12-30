/**
 * Quick.gs —— 一页登记（维护者要求 2026-12-28）：申请资料、赛事、这一届比赛、奖项（可以几个）、学号
 * 都在同一页填，按一次「保存并送审批」全部存好。
 *
 * 整批写或整批不写：先全部检查（赛事、比赛、申请、每个奖项），有一项不对就一项都不写。
 * 检查和分开登记的完全一样（checkEvent_ / checkComp_ / checkApp_ / checkAward_），写入也用同一套函数。
 * 警告的说明用前缀分开：'evt:' 赛事、'comp:' 比赛、'aw0:' 第 1 个奖项…
 */

/**
 * @param p {
 *   app: {申请类型, 学号, 学会代码, 接收日期, 是否颁奖, 周会ID, PPT, Sites, PPT链接},
 *   event: {id} 选现有的赛事，或 {zh, en, alias, type} 新赛事,
 *   comp: {id} 选现有的一届，或 {year, session, date, host} 新的一届,
 *   awards: [{f: {个人团体, 组别项目, 名次类别, 奖状原文, 奖状数, 奖杯数, 奖牌数, 是否共享}, ids: 学号（团体）}],
 *   explain: {前缀 + 警告key: 说明}
 * }
 * @return {ok, errors?, missing?, compId, appId, added, view}
 */
function quickSave(p) {
  var who = requireEnter_();
  var ss = ssActive_(); p = p || {};
  var ex = p.explain || {}, sub = function (pre) { var o = {}; Object.keys(ex).forEach(function (k) { if (k.indexOf(pre) === 0) o[k.slice(pre.length)] = ex[k]; }); return o; };
  var tag = function (pre, list) { return (list || []).map(function (w) { return { key: pre + w.key, text: w.text }; }); };
  var errors = [], missing = [];
  var af = appFields_(ss, p.app);
  errors = errors.concat(af.errors);
  var ev0 = p.event || {}, cp0 = p.comp || {}, aws = p.awards || [];
  var evF = null;
  if (!ev0.id) { try { evF = evtFields_(ev0); } catch (e) { errors.push('赛事：' + e.message); } }
  var awF = aws.map(function (x, i) { var r = awardFields_(ss, x && x.f); r.errors.forEach(function (m) { errors.push('奖项 ' + (i + 1) + '：' + m); }); return r.f; });
  if (!aws.length) errors.push('至少要登记一个奖项');
  if (errors.length) return { ok: false, errors: errors };

  return withLock_(function () {
    var d = loadData_(ss), now = nowText_();
    // 1. 赛事
    var e, evRes = null;
    if (ev0.id) {
      e = byId_(d.events.list, '赛事ID')[ev0.id];
      if (!e || e['状态'] === '作废') return { ok: false, errors: ['找不到选的赛事，请重新搜索'] };
    } else {
      evRes = checkEvent_({ zh: evF.zh, en: evF.en, alias: evF.alias, events: d.events.list, explain: sub('evt:') });
      evRes.errors.forEach(function (m) { errors.push('赛事：' + m); });
      missing = missing.concat(tag('evt:', evRes.missing));
      e = { '赛事ID': '', '中文名': evF.zh };
    }
    // 2. 这一届比赛
    var c, cpRes = null;
    if (cp0.id) {
      c = byId_(d.comps.list, '比赛ID')[cp0.id];
      if (!c || c['赛事ID'] !== e['赛事ID']) return { ok: false, errors: ['找不到选的那一届比赛，请重新选'] };
    } else {
      cpRes = checkComp_({ event: e['赛事ID'] ? e : { '赛事ID': '(新)' }, year: cp0.year, session: cp0.session, date: cp0.date, host: cp0.host,
        comps: d.comps.list, thisYear: thisYear_(), explain: sub('comp:') });
      cpRes.errors.forEach(function (m) { errors.push('比赛：' + m); });
      missing = missing.concat(tag('comp:', cpRes.missing));
      c = cpRes.errors.length ? null : compNewRow_(cpRes, e, sub('comp:'), who, now);
    }
    if (!c) return { ok: false, errors: errors, missing: missing };
    var lk = yearLockWhy_(ss, c['年份']); if (lk) return { ok: false, errors: [lk] };
    // 3. 申请
    var f = af.f, one = f['申请类型'] === APP_KIND_ONE;
    var look = one && f['学号'] ? stuLookup_(ss, [f['学号']], c['年份']) : { look: {} };
    var clubs = f['申请类型'] === APP_KIND_CLUB ? clubs_(ss) : [];
    var apRes = checkApp_({ f: f, isNew: true, look: look.look, clubs: clubs, meetingOk: af.meetingOk });
    apRes.errors.forEach(function (m) { errors.push('申请：' + m); });
    if (apRes.errors.length) return { ok: false, errors: errors, missing: missing };
    var app = appNewRow_(f, look, clubs, who, now);
    // 4. 奖项：同一次的奖项互相也比对（重复、同项目不同名次）
    var plans = [], extra = [];
    awF.forEach(function (af1, i) {
      var pl = awardPlan_(ss, d, { c: c, app: app, a: null, mine: [], f: af1, adds: splitIds_(aws[i].ids), explain: ex, extra: extra, keyPrefix: 'aw' + i + ':' });
      if (!pl.ok) { pl.errors.forEach(function (m) { errors.push('奖项 ' + (i + 1) + '：' + m); }); missing = missing.concat(pl.missing); return; }
      plans.push(pl);
      pl.adds.forEach(function (sid) { extra.push({ sid: sid, item: af1['组别项目'], rank: af1['名次类别'] }); });
    });
    if (errors.length || missing.length) return { ok: false, errors: errors, missing: missing };

    // 全部检查过了才写
    var logs = [];
    if (!e['赛事ID']) {
      var row = evtWrite_(ss, d.events, evF, evRes, sub('evt:'), who, now, logs);
      e['赛事ID'] = row['赛事ID']; c['赛事ID'] = row['赛事ID'];
    }
    if (!c['比赛ID']) compWrite_(ss, d, c, logs);
    appWrite_(ss, d, app, c, logs);
    var added = 0;
    plans.forEach(function (pl) { pl.c = c; pl.app = app; added += awardWrite_(ss, d, pl, who, now, logs).added; });
    SpreadsheetApp.flush();
    cacheBump_();
    auditMany_(ss, who.email, logs);
    return { ok: true, compId: c['比赛ID'], appId: app['申请ID'], added: added, view: compView_(ss, c['比赛ID']) };
  });
}
