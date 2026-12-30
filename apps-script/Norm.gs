/**
 * Norm.gs —— 纯计算：文字整理、学号、日期、相似度（不碰试算表，测试直接测）
 */

/** 全角转半角（NFKC）、去头尾空格 */
function nfkc_(s) {
  s = String(s === null || s === undefined ? '' : s);
  try { s = s.normalize('NFKC'); } catch (e) {}
  return s.trim();
}

/** 保存用：只去头尾空格，不改老师打的字（全角括号照留）。比对一律用 normKey_ */
function trim_(s) { return String(s === null || s === undefined ? '' : s).replace(/[\r\n\t]+/g, ' ').trim(); }

/** 从选项里找同一个（忽略全角半角、大小写、空格），找到回选项本身的写法；找不到回原字 */
function pickName_(list, v) {
  var k = normKey_(v), hit = (list || []).filter(function (x) { return normKey_(x) === k; })[0];
  return hit !== undefined ? hit : trim_(v);
}
function sameName_(a, b) { return normKey_(a) === normKey_(b); }

/** 比对用：统一全角半角、大小写，去掉所有空格（开发方向第 6 节）。「集体项目 - 殿军」=「集体项目 -殿军」 */
function normKey_(s) { return nfkc_(s).toLowerCase().replace(/[\s\u3000\u200b]+/g, ''); }

/** 重复判定的键：同一学生、同一比赛、同一项目、同一名次 */
function dupKey_(sid, compId, item, rank) { return [sid, compId, normKey_(item), normKey_(rank)].join('|'); }
/** 同一学生、同一比赛、同一项目（名次不同 → 警告） */
function itemKey_(sid, compId, item) { return [sid, compId, normKey_(item)].join('|'); }

/** 学号：27001、a27001、学校邮箱 a27001@… → 一律存 A27001（和应用中心 sidNorm_ 一样）；网页只显示 5 个数字（AppPage.html 的 human） */
function sidNorm_(s) {
  s = nfkc_(s).replace(/\s+/g, '').replace(/@.*$/, '').toUpperCase();
  return /^\d{5}$/.test(s) ? 'A' + s : s;
}

/** 一次贴上的学号：空格、换行、逗号、顿号、分号都可以分开；保留顺序和重复（重复要挡下） */
function splitIds_(text) {
  return nfkc_(text).split(/[\s,，、;；|]+/).map(sidNorm_).filter(Boolean);
}

/* ---------- 日期：存 yyyy-MM-dd 文字，显示 dd.MM.yyyy（维护者定 2026-12-28） ---------- */

/** 网页送来的日期（yyyy-MM-dd 或 dd.MM.yyyy / dd/MM/yyyy）→ yyyy-MM-dd；不对回 '' */
function dateIn_(s) {
  s = nfkc_(s);
  var m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s), y, mo, d;
  if (m) { y = +m[1]; mo = +m[2]; d = +m[3]; }
  else if ((m = /^(\d{1,2})[.\/](\d{1,2})[.\/](\d{4})$/.exec(s))) { y = +m[3]; mo = +m[2]; d = +m[1]; }
  else return '';
  var dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d || y < 2000 || y > 2100) return '';
  return y + '-' + ('0' + mo).slice(-2) + '-' + ('0' + d).slice(-2);
}

/** yyyy-MM-dd（或 yyyy-MM-dd HH:mm:ss）→ dd.MM.yyyy（有时间就加 HH:mm，不显示秒） */
function dmy_(s) {
  var m = /^(\d{4})-(\d{2})-(\d{2})(.*)$/.exec(String(s || ''));
  return m ? m[3] + '.' + m[2] + '.' + m[1] + m[4].replace(/^( \d{2}:\d{2}):\d{2}$/, '$1') : String(s || '');
}

/** 非负整数（空白 = 0）；不对回 -1 */
function countIn_(v) {
  var s = nfkc_(v);
  if (s === '') return 0;
  return /^\d{1,4}$/.test(s) ? +s : -1;
}

/** 是 / 否：网页送 true/false，试算表存「是」/ 空白 */
function yesIn_(v) { return v === true || /^(是|yes|true|1|on|y)$/i.test(nfkc_(v)) ? '是' : ''; }

/* ---------- 赛事名称相似度：只用来「提醒」，从不自动合并 ---------- */

/** 去掉年份、届数、标点、空格，只留名字本身 */
function evtCore_(s) {
  return normKey_(s)
    .replace(/(19|20)\d{2}年?/g, '')
    .replace(/第[0-9一二三四五六七八九十百零〇]+届/g, '')
    .replace(/[\-_·.,，。、:：;；'"“”‘’()（）\[\]【】《》<>!！?？&+\/\\]/g, '');
}

/** 两个字一组的重合比例（0 ~ 1） */
function dice_(a, b) {
  if (a === b) return a ? 1 : 0;
  if (a.length < 2 || b.length < 2) return 0;
  var g = {}, n = 0, hit = 0, i;
  for (i = 0; i < a.length - 1; i++) { var k = a.substr(i, 2); g[k] = (g[k] || 0) + 1; n++; }
  for (i = 0; i < b.length - 1; i++) { var k2 = b.substr(i, 2); if (g[k2]) { g[k2]--; hit++; } }
  return 2 * hit / (n + b.length - 1);
}

/** 像不像同一个赛事：去掉年份届数后一样、一个包含另一个，或两字组重合 ≥ 0.6 */
function similar_(a, b) {
  var x = evtCore_(a), y = evtCore_(b);
  if (!x || !y) return false;
  if (x === y) return true;
  if (x.length >= 4 && y.length >= 4 && (x.indexOf(y) >= 0 || y.indexOf(x) >= 0)) return true;
  return dice_(x, y) >= 0.6;
}

/** 一个赛事的所有名字（中文名、英文名、别名） */
function evtNames_(e) {
  return [e['中文名'], e['英文名']].concat(String(e['别名'] || '').split(/[、,，;；]/)).map(trim_).filter(Boolean);
}

/** 奖状文字疑似包含两个奖：出现两个以上名次 / 奖的字眼 */
var TWO_AWARD_WORDS = /(金奖|银奖|铜奖|金牌|银牌|铜牌|冠军|亚军|季军|殿军|优胜奖|优异奖|特别奖|荣誉奖|第[一二三四五六七八九十0-9]+名|emas|perak|gangsa|johan|naib\s*johan|gold|silver|bronze|champion|best\s*\w+)/gi;
function looksTwoAwards_(text) {
  var m = nfkc_(text).match(TWO_AWARD_WORDS);
  return !!(m && m.length >= 2);
}

/** 短的识别码：同一份内容 → 同一个码（用来发现「别人刚改过」） */
function hash_(s) {
  s = String(s); var h = 5381;
  for (var i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  return h.toString(36) + '.' + s.length.toString(36);
}
