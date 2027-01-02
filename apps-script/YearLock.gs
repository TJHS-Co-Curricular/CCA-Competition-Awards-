/**
 * YearLock.gs —— 年份锁：只读「联课处应用中心」的「年份」分页（维护者定 2026-12-30：每个系统都要做）
 *
 * 应用中心「年份」：年份 | 状态 | 操作人 | 时间 | 原因（同一年只认第一行）。状态 = 锁住 → 那一年的得奖资料只能看。
 *   - 算哪一年：看比赛的「年份」，不是看比赛日期、接收日期。
 *   - 锁住后谁都不能改（包括管理员、系统账号）：新的一届、申请、奖项、得奖学生、附件、作废，和联课处的批准 / 退回。
 *   - 赛事（名称、别名）、对照表、名次类别、级别、周会不分年份，不锁。改赛事中文名时，锁住年份的比赛全名也跟着改（维护者定 2026-12-30）；
 *     赛事有锁住年份的比赛就不能作废（作废后那些比赛会从「记录」消失）。
 *   - 没接上应用中心 = 不锁。应用中心还没有「年份」分页 = 从来没锁过（第一次锁才会建）。
 *   - 接上了但读不到、格式版本不认得 → 先不让保存（不知道有没有锁）；看资料照常（各系统一样，维护者定 2026-12-30）。
 */

var YEAR_LOCK_TAB = '年份', YEAR_LOCK_ON = '锁住';
var YEAR_LOCK_TTL = 60;   // 秒：在应用中心锁住 / 解锁，最多 1 分钟后生效

/** 纯计算：「年份」整页的值 → 锁住的年份 ['2026', …]。同一年只认第一行 */
function yearLockParse_(values) {
  var seen = {}, out = [];
  stuObjs_(values, ['年份', '状态'], YEAR_LOCK_TAB).forEach(function (r) {
    if (!/^20\d\d$/.test(r['年份']) || seen[r['年份']]) return;
    seen[r['年份']] = true;
    if (r['状态'] === YEAR_LOCK_ON) out.push(r['年份']);
  });
  return out.sort();
}

/** 直接读（出错会抛错） */
function yearLockFetch_(id) {
  if (!id) throw new Error('「' + CENTRAL_SET + '」的网址不对');
  portalSettings_(id);   // 先看共用格式版本
  var v;
  try { v = stuValues_(id, YEAR_LOCK_TAB); }
  catch (e) { if (/parse range/i.test(String(e && e.message))) return []; throw e; }   // 还没有这个分页
  return yearLockParse_(v);
}

/** 现在锁住的年份。@return {list:[年份], error}；读不到不快取、不抛错。error 有值 = 不知道有没有锁 */
function yearLocks_(ss) {
  var url = centralOn_(ss) ? readSettings_(ss)[CENTRAL_SET] : '';
  if (!url) return { list: [], error: '' };
  // 快取不跟着本系统的代数走：本系统每次保存都换代数，会变成一直去读应用中心
  var id = centralId_(url), key = 'years|' + id, c = null, list;
  try { c = CacheService.getScriptCache(); var hit = c.get(key); if (hit) return { list: JSON.parse(hit), error: '' }; } catch (e) {}
  try { list = yearLockFetch_(id); }
  catch (e) {
    console.error('读不到应用中心的年份锁：' + (e && e.message));
    return { list: [], error: String(e && e.message || e) };
  }
  try { c.put(key, JSON.stringify(list), YEAR_LOCK_TTL); } catch (e) {}
  return { list: list, error: '' };
}

/** 这一年的资料现在能不能改：'' = 可以；不可以 = 中文原因（写入之前叫） */
function yearLockWhy_(ss, year) {
  var y = String(year || ''), k = yearLocks_(ss);
  if (k.error) return '现在读不到联课处应用中心，不知道 ' + y + ' 年有没有锁住，先不能保存。请稍后再试。（' + k.error + '）';
  if (k.list.indexOf(y) >= 0) return y + ' 年已经锁住，只能看不能改。真的要改，请系统账号到「联课处应用中心 › 系统设定 › 年份」解锁。';
  return '';
}
