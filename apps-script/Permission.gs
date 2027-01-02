/**
 * Permission.gs —— 谁可以做什么（前后端分离：网页只送请求，这里决定能不能做）
 *
 *   管理员：试算表拥有者（系统账号，固定是管理员，不用登记）+ 角色 = 管理员。全部都能做，含系统设定。
 *   联课处： 登记 + 审批，给部门账号（维护者定 2026-12-28；原本叫「主任」，2027-01-02 改名）。
 *   联课处老师：登记比赛、奖项、照片，看状态，处理退回。
 *   训导处： 只看联课处批准的记录，打勾「已输入」（Discipline.gs）。
 *   其他人： 没有角色 = 什么都不能用（本系统没有公开功能）。
 * 角色从「联课处应用中心」的「权限」分页读（系统代码 awards）；还没接上才看「设定_人员」。
 *
 * 接上统一权限（Central.gs）时，角色改从「联课处应用中心」读，「设定_人员」不再用来判断。
 *
 * 身份只在后端判定（lang-apps-script.md 第 2 节「登入者身份」）。网页把按钮藏起来只是方便，每个后端函数照样自己检查。
 * 检查分三层：requireLogin_()（学校账号登入就可以，给使用者有学生的项目）→ requireUser_()（名单里有角色）
 *           → requireAdmin_()（管理员；建在 requireLogin_ 上，不经过 requireUser_）。
 *
 * 规矩：google.script.run 叫得到所有名字不以 _ 结尾的函数，所以每个这样的函数头 3 行内
 * 一定要 requireAdmin_()、requireUser_() 或 requireLogin_()。例外（公开函数）写在测试的 PUBLIC_OK 名单。
 */

function currentEmail_() {
  try { return String(Session.getActiveUser().getEmail() || '').trim().toLowerCase(); } catch (e) { return ''; }
}

function ownerEmail_(ss) {
  try { var o = ss.getOwner(); return o ? String(o.getEmail()).toLowerCase() : ''; } catch (e) { return ''; }
}

/** 直接查学校通讯录（出错会抛错，「检查 / 更新授权」也用）；没有这个人 = '' */
function directoryLookup_(email) {
  var res = People.People.searchDirectoryPeople({ query: email, readMask: 'names,emailAddresses', sources: ['DIRECTORY_SOURCE_TYPE_DOMAIN_PROFILE'] });
  var hit = ((res && res.people) || []).filter(function (p) {
    return (p.emailAddresses || []).some(function (a) { return String(a.value || '').toLowerCase() === email; });
  })[0];
  var n = hit && hit.names && hit.names[0];
  return n ? String(n.displayName || '').trim() : '';
}

/**
 * 姓名：从 Google「通讯录共享」（学校网域目录）查，People API 进阶服务，权限 directory.readonly。
 * 不用 Admin SDK：它要 Workspace 管理员账号，系统账号不是 → 会被拒（lang-apps-script.md 第 8 节）。
 * 查不到（没开通讯录共享、还没授权、校外账号、出错）回传 ''，不报错。按电邮快取 6 小时。只用来显示，不用来判断权限。
 */
function directoryName_(email) {
  if (!email) return '';
  try {
    return cached_('dir|' + email, 21600, function () { return { name: directoryLookup_(email) }; }).name || '';
  } catch (e) { return ''; }
}

/** 每个页面右上角显示的字：姓名(电邮)；没有姓名就只显示电邮（lang-apps-script.md 第 8 节） */
function userLabel_(who) {
  if (!who || !who.email) return '（没有登入）';
  return who.name ? who.name + '(' + who.email + ')' : who.email;
}

/** @return {email, name, role:'管理员'|'老师'|'', label} 姓名：通讯录 → 「设定_人员」 → 空 */
function whoIs_(ss, email) {
  var o = { email: email, name: '', role: '', label: '' };
  if (!email) { o.label = userLabel_(o); return o; }
  var h = APP_SHEETS.people.head, sheetName = '';
  if (centralOn_(ss)) {
    var c = centralWho_(ss, email);
    if (c.error) o.error = c.error;   // 读不到应用中心：没有角色，挡下时写出原因
    sheetName = c.name; o.role = APP_ROLES.indexOf(c.role) >= 0 ? c.role : '';
  } else readSheet_(ss, APP_SHEETS.people).rows.forEach(function (r) {
    if (cellText_(r[h[0]]).toLowerCase() !== email) return;
    var role = cellText_(r[h[2]]);
    sheetName = cellText_(r[h[1]]); o.role = APP_ROLES.indexOf(role) >= 0 ? role : '';
  });
  if (email === ownerEmail_(ss)) o.role = '管理员';
  o.name = directoryName_(email) || sheetName;
  o.label = userLabel_(o);
  return o;
}

/** 网页顶栏用：目前登入的人（没登记的人也显示，方便他把电邮报给管理员） */
function currentLabel_() {
  try { return whoIs_(ssActive_(), currentEmail_()).label; } catch (e) { return userLabel_({ email: currentEmail_() }); }
}

/** 学校账号登入就可以（使用者有学生、不在名单里的项目用这个；之后再按项目自己的规则检查） */
function requireLogin_() {
  var email = currentEmail_();
  if (!email) throw new Error('请先用学校 Google 账号登入，再从网址打开。');
  var who = whoIs_(ssActive_(), email);
  who.isAdmin = who.role === '管理员';
  return who;
}

/** 挡下时加上原因：读不到应用中心（不是没有权限） */
function whyNo_(who) { return who.error ? '（现在读不到应用中心的权限：' + who.error + '）' : ''; }
var ADMIN_ONLY = '这个页面 / 动作只有管理员能用。';

/** 名单里有角色的人（管理员 / 老师）。挡下的讯息不叫人「去名单登记」：学生看到会误会 */
function requireUser_() {
  var who = requireLogin_();
  if (!who.role) throw new Error('这个页面 / 动作只有登记的老师能用。' + whyNo_(who));
  return who;
}

/** 按 CAN（Config.gs）检查：enter = 登记，approve = 审批，discipline = 训导处 */
function requireCan_(what) {
  var who = requireLogin_();
  if (CAN[what].indexOf(who.role) < 0) throw new Error(({ enter: '登记得奖记录只有联课处、联课处老师能用。', approve: '审批只有联课处能用。', discipline: '这个页面只有训导处能用。' }[what] || '没有权限。') + whyNo_(who));
  return who;
}
function requireEnter_() { return requireCan_('enter'); }
function requireApprove_() { return requireCan_('approve'); }
function requireDiscipline_() { return requireCan_('discipline'); }

function requireAdmin_() {
  var who = requireLogin_();
  if (!who.isAdmin) throw new Error(ADMIN_ONLY + whyNo_(who));
  return who;
}

/** 分页全部锁住：只有拥有者（系统账号）能直接改；老师一律经过网页 */
function protectAll_(ss) {
  ss.getSheets().forEach(function (sh) {
    sh.getProtections(SpreadsheetApp.ProtectionType.SHEET).forEach(function (p) { p.remove(); });
    var p = sh.protect().setDescription(APP_NAME + '：请用网页修改');
    try {
      var me = Session.getEffectiveUser().getEmail();
      p.removeEditors(p.getEditors().filter(function (u) { return String(u.getEmail()).toLowerCase() !== String(me).toLowerCase(); }));
      if (p.canDomainEdit()) p.setDomainEdit(false);
    } catch (e) {}
  });
}
