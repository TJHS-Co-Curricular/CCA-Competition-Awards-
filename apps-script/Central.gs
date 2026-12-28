/**
 * Central.gs —— 统一权限：角色从「联课处应用中心」（CCA-Portal）的「权限」分页读（lang-apps-script-permission.md）
 *
 * 只读，不写回去。两样都有才算接上：Config.gs 的 APP_PERM_CODE（系统代码）+ 设定「统一权限试算表」（网址）。
 * 接上之后「设定_人员」不再用来判断权限（留着不删，拿掉网址就退回去用它）。
 * 读不到（网址错、没权限、少了栏）→ 所有人都没有角色，只剩试算表拥有者（系统账号）进得去。绝不退回旧名单、绝不放行。
 */

var CENTRAL_SET = '统一权限试算表';
var CENTRAL_TTL = 60;   // 秒：在应用中心改了权限，最多 1 分钟后生效

function centralId_(url) {
  var m = /^https:\/\/docs\.google\.com\/spreadsheets\/(?:u\/\d+\/)?d\/([A-Za-z0-9_-]{20,})/.exec(String(url || '').trim());
  return m ? m[1] : '';
}

/** 有没有接上统一权限（网址写坏也算接上：会读不到 → 挡下，不会偷偷退回旧名单） */
function centralOn_(ss) { return !!(APP_PERM_CODE && readSettings_(ss)[CENTRAL_SET]); }

/** 纯计算：「权限」整页的值 → {邮箱: {role, name}}。同一个邮箱只认第一行；状态不是「使用中」= 没有角色 */
function centralParse_(values, code) {
  var head = (values[0] || []).map(function (x) { return cellText_(x); }), at = {}, out = {};
  ['邮箱', '姓名', '状态', code].forEach(function (h) {
    at[h] = head.indexOf(h);
    if (at[h] < 0) throw new Error('统一权限的「权限」分页没有「' + h + '」这一栏');
  });
  values.slice(1).forEach(function (r) {
    var email = cellText_(r[at['邮箱']]).toLowerCase();
    if (!email || out.hasOwnProperty(email)) return;
    out[email] = { role: cellText_(r[at['状态']]) === '使用中' ? cellText_(r[at[code]]) : '', name: cellText_(r[at['姓名']]) };
  });
  return out;
}

/** 直接读（出错会抛错）：保存设定时用来检查网址 */
function centralFetch_(url) {
  var id = centralId_(url);
  if (!id) throw new Error('网址要像 https://docs.google.com/spreadsheets/d/…');
  return centralParse_(Sheets.Spreadsheets.Values.get(id, "'权限'", { valueRenderOption: 'UNFORMATTED_VALUE' }).values || [], APP_PERM_CODE);
}

/** 一个人的角色和姓名。读到才快取 1 分钟；读不到不快取，也不给角色 */
function centralWho_(ss, email) {
  var url = readSettings_(ss)[CENTRAL_SET];
  try {
    var all = cached_('central|' + APP_PERM_CODE + '|' + centralId_(url), CENTRAL_TTL, function () { return centralFetch_(url); });
    return Object.prototype.hasOwnProperty.call(all, email) ? all[email] : { role: '', name: '' };
  } catch (e) {
    console.error('读不到统一权限：' + (e && e.message));
    return { role: '', name: '' };
  }
}
