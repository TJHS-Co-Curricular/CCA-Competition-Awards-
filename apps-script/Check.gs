/**
 * Check.gs —— 纯计算：系统检查（开发方向第 6 节）。不碰试算表，测试直接测。
 *
 * 挡下（不能保存）：学号不存在；同一学生 + 同一比赛 + 同一项目 + 同一名次已存在；必填空白；日期无效。
 * 警告（填写说明后可以继续）：比赛年份不是当年；同一学生同一比赛同一项目但名次不同；赛事名称和现有的相似；
 *   奖项文字疑似包含两个奖；学生不在比赛那一年的学籍名单里（可能已毕业或退学，维护者定 2026-12-28）。
 * 警告用 key 对应说明：网页把每个 key 的说明送回来，key 一样就算已经说明。
 */

var KINDS = ['个人', '团体'];

/**
 * 奖项 + 学生的检查
 * @param {Object} x {
 *   compId, year,                    比赛ID、比赛年份
 *   f: {个人团体, 组别项目, 名次类别, 奖状原文, 奖状数, 奖杯数, 奖牌数},
 *   ranks: [可以选的名次类别],
 *   adds: [这次新加的学号（可能有重复）],
 *   keep: [{sid}] 这个奖项原本就有、还有效的学生（修改时）,
 *   look: {学号: {found, inYear, name, cls}}, yearMissing: true = 比赛那一年整份学籍都还没有,
 *   others: [{sid, item, rank}] 同一场比赛其它奖项里还有效的学生,
 *   recheck: true = 新奖项，或改了项目 / 名次 / 奖状原文 → 原本的学生也重新比对；false = 只比对新加的学生,
 *   explain: {key: 说明}
 * }
 * @return {errors:[字], warns:[{key, text, sid}], missing:[{key, text}]（还没填说明的警告）, counts}
 */
function checkAward_(x) {
  var f = x.f || {}, errors = [], warns = [], ranks = x.ranks || [], look = x.look || {};
  var kind = trim_(f['个人团体']), item = trim_(f['组别项目']), rank = trim_(f['名次类别']), text = trim_(f['奖状原文']);
  if (KINDS.indexOf(kind) < 0) errors.push('请选「个人」或「团体」');
  if (!item) errors.push('组别项目不能空白');
  if (!rank) errors.push('名次类别不能空白');
  else if (!ranks.some(function (x) { return sameName_(x, rank); })) errors.push('名次类别「' + rank + '」不在下拉选项里');
  if (!text) errors.push('奖状原文不能空白（照奖状上的字打）');
  var counts = {};
  ['奖状数', '奖杯数', '奖牌数'].forEach(function (k) { var n = countIn_(f[k]); if (n < 0) errors.push(k + '要填 0 或正整数'); counts[k] = n; });

  var adds = x.adds || [], keep = x.keep || [], have = {}, seen = {};
  keep.forEach(function (k) { have[k.sid] = true; });
  if (adds.length > MAX_IDS) errors.push('一次最多 ' + MAX_IDS + ' 个学号（这次 ' + adds.length + ' 个）');
  if (!adds.length && !keep.length) errors.push('至少要有一位学生');
  adds.forEach(function (sid) {
    if (seen[sid]) { if (seen[sid] === 1) errors.push(sid + ' 贴了两次'); seen[sid]++; return; }
    seen[sid] = 1;
    if (have[sid]) errors.push(sid + ' 已经在这个奖项里');
    var l = look[sid];
    if (!l || !l.found) errors.push('学号 ' + sid + ' 不存在');
  });

  // 和同一场比赛的其它奖项比对（这个奖项全部学生都比，修改项目或名次时也会抓到）
  var fresh = Object.keys(seen).filter(function (s) { return !have[s]; });
  var all = keep.map(function (k) { return k.sid; }).concat(fresh), cmp = x.recheck ? all : fresh;
  var dup = {}, sameItem = {};
  (x.others || []).forEach(function (o) {
    dup[dupKey_(o.sid, x.compId, o.item, o.rank)] = true;
    var k = itemKey_(o.sid, x.compId, o.item);
    (sameItem[k] = sameItem[k] || []).push(trim_(o.rank));
  });
  if (item && rank) cmp.forEach(function (sid) {
    if (dup[dupKey_(sid, x.compId, item, rank)]) { errors.push(sid + ' 在这场比赛已经有「' + item + ' · ' + rank + '」，不能重复'); return; }
    var diff = (sameItem[itemKey_(sid, x.compId, item)] || []).filter(function (r) { return normKey_(r) !== normKey_(rank); });
    if (diff.length) warns.push({ key: 'rank|' + sid, sid: sid, text: sid + ' 在同一场比赛、同一项目「' + item + '」已经有「' + diff.join('、') + '」，这次是「' + rank + '」' });
  });

  if (x.recheck && text && looksTwoAwards_(text)) warns.push({ key: 'two', text: '奖状原文「' + text + '」好像包含两个奖（一个奖要登记成一笔）' });
  if (kind === '个人' && all.length > 1 && (x.recheck || fresh.length)) warns.push({ key: 'solo', text: '选了「个人」，但有 ' + all.length + ' 位学生' });
  if (x.yearMissing && fresh.length) warns.push({ key: 'noyear', text: x.year + ' 年的学籍名单还没有，姓名和班级先用最近一年的' });
  else fresh.forEach(function (sid) {
    var l = look[sid];
    if (l && l.found && !l.inYear) warns.push({ key: 'left|' + sid, sid: sid, text: sid + ' 不在 ' + x.year + ' 年的学籍名单里（可能已毕业或退学）' });
  });
  return finishChecks_(errors, warns, x.explain, counts);
}

/** 比赛（某一年的一届）的检查 */
function checkComp_(x) {
  var errors = [], warns = [];
  var year = nfkc_(x.year), session = nfkc_(x.session), date = dateIn_(x.date), host = trim_(x.host);
  if (!x.event) errors.push('请先选赛事');
  if (!host) errors.push('主办方不能空白（照申请表填）');
  else if (host.length > 150) errors.push('主办方太长（最多 150 字）');
  if (!/^\d{4}$/.test(year) || +year < 2000 || +year > 2100) errors.push('年份要是 4 位数字');
  if (session && !/^\d{1,3}$/.test(session)) errors.push('届数要是数字，或留空');
  if (!nfkc_(x.date)) errors.push('比赛日期不能空白');
  else if (!date) errors.push('比赛日期「' + x.date + '」不对，请打 日.月.年，例：05.01.2027');
  (x.comps || []).forEach(function (c) {
    if (c['赛事ID'] === (x.event && x.event['赛事ID']) && c['年份'] === year && c['届数'] === session)
      errors.push('这个赛事 ' + year + ' 年' + (session ? '第 ' + session + ' 届' : '') + '已经有了（' + c['比赛ID'] + '），请直接打开它');
  });
  if (/^\d{4}$/.test(year) && year !== String(x.thisYear)) warns.push({ key: 'year', text: '比赛年份 ' + year + ' 不是今年（' + x.thisYear + '）' });
  return finishChecks_(errors, warns, x.explain, { year: year, session: session, date: date, host: host });
}

/** 新增赛事的检查：名字一样挡下；相似的列出来要填说明（不自动合并） */
function checkEvent_(x) {
  var errors = [], warns = [], zh = trim_(x.zh), en = trim_(x.en), same = [], like = [];
  if (!zh) errors.push('中文名不能空白');
  // x.keep = 编辑时原本就有的名字：已经检查过、说明过，不再比一次（只比新打的名字）
  var keep = (x.keep || []).map(normKey_);
  var mine = [zh, en].concat(String(x.alias || '').split(/[、,，;；]/).map(trim_)).filter(function (n) { return n && keep.indexOf(normKey_(n)) < 0; });
  (x.events || []).forEach(function (e) {
    if (e['状态'] === '作废') return;
    var theirs = evtNames_(e), hit = false, near = false;
    mine.forEach(function (a) { theirs.forEach(function (b) { if (normKey_(a) === normKey_(b)) hit = true; else if (similar_(a, b)) near = true; }); });
    if (hit) same.push(e); else if (near) like.push(e);
  });
  same.forEach(function (e) { errors.push('已经有这个赛事：' + e['赛事ID'] + ' ' + e['中文名'] + '，请直接选它'); });
  if (like.length) warns.push({ key: 'similar', text: '和现有的赛事相似：' + like.slice(0, 8).map(function (e) { return e['赛事ID'] + ' ' + e['中文名']; }).join('、') });
  return finishChecks_(errors, warns, x.explain, {});
}

/**
 * 申请（一份申请表）的检查
 * @param x {f:{申请类型, 学号, 学会代码, 接收日期, PPT链接}, isNew, look: {学号: {found}}, clubs: [{code,name}], meetingOk}
 *   类型、学号、学会只在新增时检查（建立后不能改）
 */
function checkApp_(x) {
  var f = x.f || {}, errors = [], kind = trim_(f['申请类型']);
  if (x.isNew) {
    if (APP_KINDS.indexOf(kind) < 0) errors.push('请选「' + APP_KINDS.join('」或「') + '」');
    else if (kind === APP_KIND_ONE) {
      var sid = trim_(f['学号']);
      if (!sid) errors.push('个人申请要填学号');
      else if (!(x.look && x.look[sid] && x.look[sid].found)) errors.push('学号 ' + sid + ' 不存在');
    } else {
      var code = trim_(f['学会代码']).toUpperCase();
      if (!code) errors.push('请选联课团体');
      else if (!(x.clubs || []).some(function (c) { return c.code === code; })) errors.push('联课团体「' + code + '」不在应用中心的学会名单里');
    }
  }
  if (!nfkc_(f['接收日期'])) errors.push('接收日期不能空白');
  else if (!dateIn_(f['接收日期'])) errors.push('接收日期「' + f['接收日期'] + '」不对，请打 日.月.年，例：05.01.2027');
  var link = trim_(f['PPT链接']);
  if (link && !/^https:\/\/\S+$/.test(link)) errors.push('PPT / Canva 链接要是 https:// 开头的网址');
  if (x.meetingOk === false) errors.push('选的周会不存在');
  return { errors: errors, ok: !errors.length };
}

function finishChecks_(errors, warns, explain, extra) {
  explain = explain || {};
  var missing = warns.filter(function (w) { return !nfkc_(explain[w.key]); });
  return { errors: errors, warns: warns, missing: missing, ok: !errors.length && !missing.length, v: extra };
}
