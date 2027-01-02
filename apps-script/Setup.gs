/**
 * Setup.gs —— 试算表选单、初始化（建分页、补标题和设定、锁分页）
 * 另有「检查 / 更新授权」：每样服务实际用一次，弹出结果。
 * 第一次由系统账号按「校外比赛得奖 › 初始化 / 修复分页」；以后加了新分页 / 新栏位也按一次，只补不改。
 * 分页是空的才放默认资料：级别、名次类别、奖励对照表（开发方向第 5 节的现行对照表）。
 */

function onOpen() {
  SpreadsheetApp.getUi().createMenu(APP_NAME)
    .addItem('初始化 / 修复分页', 'appMenuInit')
    .addItem('检查 / 更新授权', 'appMenuAuth')
    .addToUi();
}

function appMenuInit() {
  requireAdmin_();
  var made = initialize_(ssActive_());
  try { stuSync_(ssActive_()); } catch (e) {}   // 接上了应用中心就顺便抄一次学籍
  SpreadsheetApp.getUi().alert('完成。' + (made.length ? '新建分页：' + made.join('、') : '分页都在，已补齐缺的标题和设定。') + '\n所有分页已锁住，请用网页修改。');
}

/**
 * 检查 / 更新授权（维护者定 2026-12-30，写法照应用中心）：程序加了新权限后，系统账号按一次这个就好，
 * 不用到 Google 账号管理解除再授权。按选单时 Google 会先自己跳出「需要授权」（所有权限一次问完），
 * 允许之后这里再把每样实际用一次，告诉你哪一样能用、哪一样不行。
 */
function appMenuAuth() {
  requireAdmin_();
  SpreadsheetApp.getUi().alert(authReport_());
}

/** 每样用一次，回一段说明（纯文字）。✔ 能用、✘ 要处理、・ 提醒 */
function authReport_() {
  var ss = ssActive_(), set = {}, lines = [], need = false, bad = false;
  var why = function (e) { return String(e && e.message || e).slice(0, 200); };
  var no = function (s) { bad = true; lines.push('✘ ' + s); };
  try {
    var info = ScriptApp.getAuthorizationInfo(ScriptApp.AuthMode.FULL);
    if (info.getAuthorizationStatus() === ScriptApp.AuthorizationStatus.REQUIRED) { need = true; lines.push('✘ 还要授权：请打开这个网址按「允许」：' + info.getAuthorizationUrl()); }
  } catch (e) { no('查不到授权状态：' + why(e)); }
  try { set = readSettings_(ss); lines.push('✔ 本系统试算表：读得到'); } catch (e) { no('本系统试算表：' + why(e)); }

  var url = set[CENTRAL_SET];
  if (!url) lines.push('・ 联课处应用中心：还没接上（系统设定「' + CENTRAL_SET + '」没填）');
  else {   // 都直接读，不看快取，也不看上一次抄的
    try { centralFetch_(url); lines.push('✔ 联课处应用中心：权限读得到，有本系统那一栏，共用格式版本认得'); } catch (e) { no('联课处应用中心的权限：' + why(e)); }
    try {
      var lk = yearLockFetch_(centralId_(url));
      lines.push('✔ 年份锁：读得到（' + (lk.length ? '锁住：' + lk.join('、') : '没有锁住的年份') + '）');
    } catch (e) { no('联课处应用中心的年份锁：' + why(e)); }
    try { lines.push('✔ 学会名单：读得到（' + clubsFetch_(centralId_(url)).length + ' 个学会）'); } catch (e) { no('联课处应用中心的学会名单：' + why(e)); }
    try { stuValues_(stuHead_(ss).id, '学生'); lines.push('✔ 学生名单：读得到'); } catch (e) { no('学生资料试算表：' + why(e)); }
  }
  var fid = folderIdIn_(set[FILE_SET]);
  if (!fid) lines.push('・ 附件文件夹：还没建立（系统设定 › 设置 ›「建立附件文件夹」）');
  else {
    var f = fileFolderCheck_(ss);
    if (f.ok) lines.push('✔ 附件文件夹（云端硬盘）：读得到，' + f.text); else no('附件文件夹：' + f.text);
    try {   // 老师看附件走的是另一条路（UrlFetchApp），也试一次
      var code = UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(fid) + '?fields=id&supportsAllDrives=true',
        { headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true }).getResponseCode();
      if (code === 200) lines.push('✔ 在网页看附件：可以'); else no('在网页看附件：云端硬盘回 ' + code);
    } catch (e) { no('在网页看附件：' + why(e)); }
  }
  try {   // 直接查，不看快取；快取作废，页脚和名单下次马上用新的
    var me = currentEmail_(), nm = directoryLookup_(me);
    cacheBump_();
    lines.push(nm ? '✔ 学校通讯录：查得到（' + me + ' = ' + nm + '）' : '・ 学校通讯录：可以查，但里面没有 ' + me + ' 的姓名，页脚改用名单里的姓名');
  } catch (e) { lines.push('・ 学校通讯录：查不到（' + why(e) + '）。学校没开「通讯录共享」也会这样，姓名改用名单里的，不影响其它功能'); }
  return (need ? '授权还没完成。' : bad ? '授权好了，但有 ✘ 的要处理。' : '授权都好了。') + '（' + APP_NAME + ' v' + APP_VERSION + '）\n\n' + lines.join('\n') +
    '\n\n网页要用新的程序，还要到 Apps Script › 部署 › 管理部署 › 编辑 › 新版本。';
}

function initialize_(ss) {
  var made = [];
  Object.keys(APP_SHEETS).forEach(function (k) {
    var def = APP_SHEETS[k], sh = ss.getSheetByName(def.name);
    if (!sh) {
      sh = ss.insertSheet(def.name);
      sh.getRange(1, 1, Math.min(sh.getMaxRows(), 1000), Math.max(def.head.length, 1)).setNumberFormat('@');   // 全部存文字（学号、届数、日期）
      sh.getRange(1, 1, 1, def.head.length).setValues([def.head]).setFontWeight('bold');
      sh.setFrozenRows(1);
      made.push(def.name);
    } else ensureHead_(ss, def);
  });
  // 设定：缺的才补（不改老师已经填的值）
  var st = readSheet_(ss, APP_SHEETS.settings), have = {};
  st.rows.forEach(function (r) { have[cellText_(r['项目'])] = true; });
  APP_SETTINGS.forEach(function (s) { if (!have[s[0]]) st.sh.appendRow(s); });
  seed_(ss, 'levels', SEED_LEVELS.map(function (x) { return { '名称': x[0], '排序': x[1], '状态': '使用中', '说明': x[0] === LEVEL_NO ? '整场不给奖励（要写原因）' : '' }; }));
  seed_(ss, 'ranks', SEED_RANKS.map(function (x) { return { '名称': x[0], '排序': x[1], '状态': '使用中', '说明': x[0] === RANK_OTHER ? '金奖、Emas、优异奖、Best Entry、特别奖等还没定对应名次的，先选这个，由联课处决定' : '' }; }));
  seed_(ss, 'rewards', SEED_REWARDS.map(function (x) { return { '生效年份': SEED_REWARD_YEAR, '级别': x[0], '名次类别': x[1], '大功': x[2], '小功': x[3], '优点': x[4], '待主任决定': '', '来源': SEED_REWARD_SRC }; }));
  protectAll_(ss);
  cacheBump_();
  return made;
}

/** 分页里还没有资料才放默认的（只补不改） */
function seed_(ss, key, rows) {
  var t = tbl_(ss, key);
  if (t.list.length) return;
  appendText_(t, rows);
}
