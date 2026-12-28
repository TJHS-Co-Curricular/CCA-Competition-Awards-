/**
 * Store.gs —— 读资料（全部变成文字）、发编号、几个大家共用的小工具
 *
 * 一次读整页（批量读写，不逐格操作；开发方向第 7 节）。每年约 1,000 笔得奖学生，读整页很快。
 */

/** 读一页并补齐标题：{sh, col, rows（原样）, list:[{_row, 标题: 文字}]} */
function tbl_(ss, key) {
  var t = ensureHead_(ss, APP_SHEETS[key]);
  t.list = t.rows.map(function (r) {
    var o = { _row: r._row };
    APP_SHEETS[key].head.forEach(function (h) { o[h] = cellText_(r[h]); });
    return o;
  });
  return t;
}

/** 赛事、比赛、申请、奖项、得奖学生一次读好 */
function loadData_(ss) {
  return { events: tbl_(ss, 'events'), comps: tbl_(ss, 'comps'), apps: tbl_(ss, 'apps'), awards: tbl_(ss, 'awards'), recs: tbl_(ss, 'recs') };
}

function byId_(list, key) { var o = {}; list.forEach(function (x) { if (x[key] && !o[x[key]]) o[x[key]] = x; }); return o; }

/**
 * 发编号（编号不重用：记「最后编号」，删掉 / 作废的也不再发）
 * @param kind 例：'E'、'C2027'、'J2027'、'R2027'、'M'
 * @return [编号…]
 */
function nextIds_(ss, kind, n, width) {
  var t = tbl_(ss, 'ids'), hit = t.list.filter(function (r) { return r['种类'] === kind; })[0], last = hit ? +hit['最后编号'] || 0 : 0;
  var out = [];
  for (var i = 1; i <= n; i++) out.push(idText_(kind, last + i, width));
  if (hit) writeCells_(t, [{ row: hit._row, vals: { '最后编号': last + n } }]);
  else appendText_(t, [{ '种类': kind, '最后编号': last + n }]);
  return out;
}

/** 'C2027' + 3 → 'C2027-0003'；'E' + 3 → 'E0003' */
function idText_(kind, n, width) {
  var s = String(n); while (s.length < width) s = '0' + s;
  return /\d$/.test(kind) ? kind + '-' + s : kind + s;
}

/** 比赛全名：年份 + 届数 + 赛事名（不手打年份；开发方向第 4 节） */
function compName_(year, session, evtName) { return year + '年' + (session ? '第' + session + '届' : '') + evtName; }

function thisYear_() { return Utilities.formatDate(new Date(), APP_TZ, 'yyyy'); }

/** 可以选的名次类别 / 级别（按排序，只要「使用中」） */
function activeNames_(ss, key) {
  return tbl_(ss, key).list.filter(function (r) { return r['名称'] && r['状态'] !== '停用'; })
    .sort(function (a, b) { return (+a['排序'] || 0) - (+b['排序'] || 0); }).map(function (r) { return r['名称']; });
}

function meetings_(ss) {
  return tbl_(ss, 'meetings').list.filter(function (m) { return m['周会ID'] && m['状态'] !== '停用'; })
    .sort(function (a, b) { return a['日期'] < b['日期'] ? -1 : 1; })
    .map(function (m) { return { id: m['周会ID'], name: m['名称'], date: m['日期'], dateText: dmy_(m['日期']) }; });
}

/** 一笔得奖学生给网页的样子 */
function recOut_(r) {
  var n = function (k) { return r[k] === '' ? null : +r[k] || 0; };
  var sug = r['建议大功'] === '' && r['建议小功'] === '' && r['建议优点'] === '' ? null : { a: n('建议大功') || 0, b: n('建议小功') || 0, c: n('建议优点') || 0 };
  var fin = r['核准大功'] === '' && r['核准小功'] === '' && r['核准优点'] === '' ? null : { a: n('核准大功') || 0, b: n('核准小功') || 0, c: n('核准优点') || 0 };
  return { id: r['记录ID'], award: r['奖项ID'], sid: r['学号'], name: r['姓名'], cls: r['班级'], status: r['状态'],
    sug: sug, sugText: sug ? rewardText_(sug) : '', fin: fin, finText: fin ? rewardText_(fin) : '',
    why: r['例外原因'], warn: r['警告'], note: r['说明'], back: r['退回原因'], voidWhy: r['作废原因'] || '',
    by: r['建立人'], at: r['建立时间'], atText: dmy_(r['建立时间']), ok: r['审批人'], okAt: dmy_(r['审批时间']), up: r['更新时间'] };
}

/** 同一个奖项现在的样子 → 识别码（别人改过就不同） */
function awardToken_(a, recs) {
  return hash_([a['更新时间'], a['状态']].concat(recs.map(function (r) { return r['记录ID'] + r['状态'] + r['更新时间']; })).join('|'));
}

/** 一个赛事现在的样子 → 识别码（编辑时别人刚改过就挡下） */
function evtToken_(e) { return hash_(['赛事ID', '中文名', '英文名', '别名', '类型', '状态', '更新时间'].map(function (k) { return e[k]; }).join('|')); }

/** 一份申请现在的样子 → 识别码 */
function appToken_(x) { return hash_(['申请ID', '更新时间', '状态', '接收日期', '是否颁奖', '周会ID', 'PPT', 'Sites', 'PPT链接', '申请表', '名单', 'PPT文件'].map(function (k) { return x[k]; }).join('|')); }

/** 同一场比赛（级别 + 全部得奖学生）现在的样子 → 识别码 */
function compToken_(c, recs) {
  return hash_([c['级别'], c['更新时间']].concat(recs.map(function (r) { return r['记录ID'] + r['状态'] + r['更新时间']; })).join('|'));
}

/** 状态汇总：{草稿: 2, 待审批: 5, …} */
function statusCount_(recs) {
  var o = {};
  recs.forEach(function (r) { o[r['状态']] = (o[r['状态']] || 0) + 1; });
  return o;
}
