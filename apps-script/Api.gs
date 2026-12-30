/**
 * Api.gs —— 网页叫的后端函数（每个开头都检查身份）
 * 一般页面：apiInit；系统设定页（只有管理员）：setLoad / setSave（设置）、setPeople / setPeopleLookup / setPeopleSave（人员名单；姓名从通讯录自动取）。
 * 本系统的功能：Teacher.gs（登记）、Director.gs（审批）、Files.gs（附件）、Clubs.gs（联课团体名单）、Admin.gs（对照表、名次、级别、周会、学籍、赛事导入）。
 * 每个函数开头 require…_()，写入用 withLock_，改完 cacheBump_() + audit_()。
 */

function apiInit() {
  var who = requireUser_();
  var ss = ssActive_();
  stuAuto_(ss);   // 应用中心的学生资料改了 → 抄一份（出错不影响网页）
  var can = {}; Object.keys(CAN).forEach(function (k) { can[k] = CAN[k].indexOf(who.role) >= 0; });
  can.admin = !!who.isAdmin;
  return { version: APP_VERSION, name: APP_NAME, me: { email: who.email, name: who.name, role: who.role, isAdmin: who.isAdmin, label: who.label },
    can: can, thisYear: thisYear_(), peopleTab: peopleTitle_() };
}

/** 系统设定页：读设定（只有管理员） */
function setLoad() {
  var who = requireAdmin_();
  var ss = ssActive_(), notes = {};
  APP_SETTINGS.forEach(function (s) { notes[s[0]] = s[2]; });
  return { settings: readSettings_(ss), order: APP_SETTINGS.map(function (s) { return s[0]; }), notes: notes, folder: fileFolderCheck_(ss),
    ownerOnly: [CENTRAL_SET, FILE_SET], isOwner: who.email === ownerEmail_(ss) };
}

/**
 * 系统设定页：保存（只有管理员）。有一项不对整批不写。
 * @param p {settings:{项目:值}, old:{项目:打开网页时的值}}
 */
function setSave(p) {
  var who = requireAdmin_();
  var ss = ssActive_(), clean = {}, errors = [], start = readSettings_(ss);
  var st = setMerge_(start, (p && p.settings) || {}, p && p.old, errors);
  APP_SETTINGS.forEach(function (s) {
    var k = s[0];
    try { clean[k] = cleanText_(st[k], 300, k); } catch (e) { errors.push(e.message); }
  });
  if (clean['网址 / 管理页'] && !/^https:\/\/script\.google\.com\/.+\/exec$/.test(clean['网址 / 管理页'])) errors.push('网址 / 管理页要是 https://script.google.com/…/exec');
  if (clean['网页图示'] && !favUrl_(clean['网页图示'])) errors.push('网页图示要是 https:// 开头的图片网址');
  if (clean['同一场比赛奖励上限'] && !/^[1-9]\d?$/.test(clean['同一场比赛奖励上限'])) errors.push('同一场比赛奖励上限要填 1 ~ 99 的整数，或留空（= 不限）');
  if (clean[FILE_MB_SET] && !/^([1-9]|[12]\d|30)$/.test(clean[FILE_MB_SET])) errors.push('附件大小上限要填 1 ~ 30');
  if (clean[FILE_SET] && !folderIdIn_(clean[FILE_SET])) errors.push('附件文件夹要填云端硬盘文件夹的网址或 ID');
  else if (clean[FILE_SET]) clean[FILE_SET] = folderIdIn_(clean[FILE_SET]);
  // 附件文件夹：填错学生的附件会存到别处，只有系统账号能改（维护者定 2026-12-31）
  if (clean[FILE_SET] !== start[FILE_SET] && who.email !== ownerEmail_(ss)) errors.push(FILE_SET + '：只有系统账号（试算表拥有者）可以改');
  // 统一权限的来源：只有系统账号能改（不然管理员可以换成自己的名单）；保存前先试读一次
  if (clean[CENTRAL_SET] !== readSettings_(ss)[CENTRAL_SET]) {
    if (who.email !== ownerEmail_(ss)) errors.push(CENTRAL_SET + '：只有系统账号（试算表拥有者）可以改');
    else if (clean[CENTRAL_SET] && !APP_PERM_CODE) errors.push(CENTRAL_SET + '：程序还没设系统代码（Config.gs 的 APP_PERM_CODE）');
    else if (clean[CENTRAL_SET]) { try { centralFetch_(clean[CENTRAL_SET]); } catch (e) { errors.push(CENTRAL_SET + '读不到：' + e.message); } }
  }
  if (errors.length) return { ok: false, errors: errors };
  return withLock_(function () {
    var t = ensureHead_(ss, APP_SHEETS.settings), old = readSettings_(ss), changed = [];
    var race = setRace_(start, old, Object.keys(clean));
    if (race) return { ok: false, errors: [race] };
    Object.keys(clean).forEach(function (k) {
      if (clean[k] === old[k]) return;
      var hit = t.rows.filter(function (r) { return cellText_(r['项目']) === k; })[0];
      if (hit) t.sh.getRange(hit._row, t.col['值']).setValue(clean[k]);
      else t.sh.appendRow([k, clean[k], '']);
      changed.push(k + '：' + (old[k] || '空') + ' → ' + (clean[k] || '空'));
    });
    if (changed.length) { audit_(ss, who.email, '改设定', changed.join('；')); cacheBump_(); }
    return { ok: true, saved: changed.length, data: setLoad() };
  });
}

/* ---------- 系统设定 › 管理员名单 / 人员名单（「设定_人员」分页；lang-apps-script.md 第 8、9 节） ----------
 * 全部以邮箱为准：姓名按邮箱查学校通讯录自动取，查不到才用分页里存的 / 管理员手填。 */

/** 分页名称：只有管理员一种角色 = 管理员名单；有老师等其他角色 = 人员名单 */
function peopleTitle_() { return APP_ROLES.length > 1 ? '人员名单' : '管理员名单'; }

/** 名单：试算表拥有者固定是管理员（不在名单里也是）；角色不在 APP_ROLES 里的一律当「停用」 */
function setPeople() {
  var who = requireAdmin_();
  var ss = ssActive_(), h = APP_SHEETS.people.head, owner = ownerEmail_(ss);
  if (centralOn_(ss)) return { central: true, title: peopleTitle_(), owner: owner };   // 名单在「联课处应用中心」改
  var list = readSheet_(ss, APP_SHEETS.people).rows.map(function (r) {
    var email = cellText_(r[h[0]]).toLowerCase(), role = cellText_(r[h[2]]), kept = cellText_(r[h[1]]), dn = email ? directoryName_(email) : '';
    return { email: email, name: dn || kept, dir: !!dn, kept: kept, role: APP_ROLES.indexOf(role) >= 0 ? role : '停用', note: cellText_(r[h[3]]), at: cellText_(r['更新时间']) };
  }).filter(function (p) { return p.email; });
  return { title: peopleTitle_(), owner: owner, ownerName: owner ? directoryName_(owner) : '', me: who.email, roles: APP_ROLES.concat(['停用']), list: list };
}

/** 新增时打完邮箱：查通讯录的姓名给管理员核对（查不到回空，网页就让他手填） */
function setPeopleLookup(email) {
  requireAdmin_();
  email = String(email || '').trim().toLowerCase();
  if (!/^[^\s@'"<>]+@[^\s@'"<>]+\.[^\s@'"<>]+$/.test(email)) return { ok: false, name: '' };
  return { ok: true, email: email, name: directoryName_(email) };
}

/**
 * 保存名单：改角色（含停用）/ 备注，通讯录查不到的人可以改姓名；加新的人（只填邮箱，姓名自动取）。
 * 有一项不对整批不写；别人刚改过就挡下。不删除：不要的人改「停用」。不能把自己改成不是管理员。
 * 保存的那几行，姓名顺便更新成通讯录的姓名。
 * @param p {edits:[{email, name, role, note, old:{name, role, note}}], adds:[{email, name, role, note}]}
 */
function setPeopleSave(p) {
  var who = requireAdmin_();
  var ss = ssActive_();
  p = p || {};
  if (centralOn_(ss)) throw new Error('本系统已接上统一权限，请到「联课处应用中心 › 系统设定 › 权限」改。');
  var edits = Array.isArray(p.edits) ? p.edits : [], adds = Array.isArray(p.adds) ? p.adds : [];
  return withLock_(function () {
    var cur = {}, errors = [], todo = [], news = [], seen = {}, owner = ownerEmail_(ss), roles = APP_ROLES.concat(['停用']);
    setPeople().list.forEach(function (x) { cur[x.email] = x; });
    var t = ensureHead_(ss, APP_SHEETS.people), h = APP_SHEETS.people.head, rowOf = {};
    t.rows.forEach(function (r) { var e = cellText_(r[h[0]]).toLowerCase(); if (e && !rowOf[e]) rowOf[e] = r._row; });
    var clean = function (v, max, what) { try { return cleanText_(v, max, what); } catch (e) { errors.push(e.message); return null; } };
    var bare = function (s) { return String(s).replace(/^'/, ''); };
    edits.forEach(function (e) {
      var email = String(e && e.email || '').toLowerCase(), c = cur[email], o = (e && e.old) || {};
      if (!c) { errors.push('找不到 ' + email + '，请重新载入'); return; }
      if (c.name !== String(o.name || '') || c.role !== String(o.role || '') || c.note !== String(o.note || '')) { errors.push(email + ' 在你打开之后被别人改过了，请重新载入'); return; }
      var name = c.dir ? c.name : clean(e.name, 50, email + ' 的姓名'), note = clean(e.note, 100, email + ' 的备注');
      if (name === null || note === null) return;
      if (roles.indexOf(e.role) < 0) { errors.push(email + '：角色要是 ' + roles.join(' / ')); return; }
      if (email === who.email && e.role !== '管理员') { errors.push('不能把你自己（' + email + '）改成不是管理员，请让另一位管理员来改'); return; }
      if (bare(name) === c.kept && e.role === c.role && bare(note) === c.note) return;
      todo.push({ c: c, name: name, role: e.role, note: note });
    });
    adds.forEach(function (a, i) {
      var email = String(a && a.email || '').trim().toLowerCase(), w = '新增第 ' + (i + 1) + ' 位';
      if (!email && !String(a && a.name || '').trim()) return;
      if (!/^[^\s@'"<>]+@[^\s@'"<>]+\.[^\s@'"<>]+$/.test(email)) { errors.push(w + '：邮箱「' + email + '」格式不对'); return; }
      if (cur[email] || seen[email]) { errors.push(w + '：' + email + ' 已经在名单里' + (cur[email] && cur[email].role === '停用' ? '（停用中，请在上面改回）' : '')); return; }
      if (email === owner) { errors.push(w + '：' + email + ' 是试算表拥有者，本来就是管理员，不用加'); return; }
      var role = a.role || APP_ROLES[0];
      if (APP_ROLES.indexOf(role) < 0) { errors.push(w + '：角色要是 ' + APP_ROLES.join(' / ')); return; }
      seen[email] = true;
      var dn = directoryName_(email), name = dn || clean(a.name, 50, w + '的姓名'), note = clean(a.note, 100, w + '的备注');
      if (name === null || note === null) return;
      if (!name) { errors.push(w + '：通讯录查不到 ' + email + '，请手填姓名'); return; }
      var row = { '邮箱': email, '姓名': name, '备注': note }; row[h[2]] = role;
      news.push(row);
    });
    if (errors.length) return { ok: false, errors: errors };
    var now = nowText_(), log = [];
    writeCells_(t, todo.map(function (x) {
      log.push(x.c.email + '：' + [x.c.kept !== bare(x.name) ? '姓名 ' + (x.c.kept || '空') + ' → ' + bare(x.name) : '',
        x.c.role !== x.role ? x.c.role + ' → ' + x.role : '', x.c.note !== bare(x.note) ? '备注 ' + (x.c.note || '空') + ' → ' + (bare(x.note) || '空') : ''].filter(Boolean).join('，'));
      var vals = { '姓名': x.name, '备注': x.note, '更新时间': now }; vals[h[2]] = x.role;
      return { row: rowOf[x.c.email], vals: vals };
    }));
    news.forEach(function (x) { x['更新时间'] = now; log.push('新增 ' + x['邮箱'] + '（' + bare(x['姓名']) + '）：' + x[h[2]]); });
    appendRows_(t, news);
    SpreadsheetApp.flush();
    cacheBump_();
    if (log.length) audit_(ss, who.email, '改' + peopleTitle_(), log.join('；'));
    return { ok: true, saved: log.length, data: setPeople() };
  });
}
