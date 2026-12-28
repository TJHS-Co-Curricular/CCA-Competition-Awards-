/**
 * Setup.gs —— 试算表选单、初始化（建分页、补标题和设定、锁分页）
 * 第一次由系统账号按「校外比赛得奖 › 初始化 / 修复分页」；以后加了新分页 / 新栏位也按一次，只补不改。
 * 分页是空的才放默认资料：级别、名次类别、奖励对照表（开发方向第 5 节的现行对照表）。
 */

function onOpen() {
  SpreadsheetApp.getUi().createMenu(APP_NAME)
    .addItem('初始化 / 修复分页', 'appMenuInit')
    .addToUi();
}

function appMenuInit() {
  requireAdmin_();
  var made = initialize_(ssActive_());
  try { stuSync_(ssActive_()); } catch (e) {}   // 接上了应用中心就顺便抄一次学籍
  SpreadsheetApp.getUi().alert('完成。' + (made.length ? '新建分页：' + made.join('、') : '分页都在，已补齐缺的标题和设定。') + '\n所有分页已锁住，请用网页修改。');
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
  seed_(ss, 'ranks', SEED_RANKS.map(function (x) { return { '名称': x[0], '排序': x[1], '状态': '使用中', '说明': x[0] === RANK_OTHER ? '金奖、Emas、优异奖、Best Entry、特别奖等还没定对应名次的，先选这个，由主任决定' : '' }; }));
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
