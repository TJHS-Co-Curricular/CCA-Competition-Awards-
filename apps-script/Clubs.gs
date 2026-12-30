/**
 * Clubs.gs —— 联课团体名单：从「联课处应用中心」的「学会」分页读（只读，不写回去）
 *
 * 应用中心「学会」：代码 | 学会名称 | 组别 | 状态 | 英文名称（同一代码只认第一行）。
 * 快取 5 分钟；读不到就照用上一次读到的名单（和权限相反：权限读不到要挡下，学会名单读不到不挡）。
 * 申请上存「学会代码 + 学会名称」的快照，学会改名不影响旧申请。
 */

var CLUB_TTL = 300, CLUB_PROP = 'clubs_last';

/** 纯计算：「学会」整页的值 → [{code, name}]（只要使用中） */
function clubsParse_(values) {
  var head = (values[0] || []).map(cellText_), at = {}, seen = {}, out = [];
  ['代码', '学会名称', '状态'].forEach(function (h) { at[h] = head.indexOf(h); if (at[h] < 0) throw new Error('应用中心的「学会」没有「' + h + '」这一栏'); });
  values.slice(1).forEach(function (r) {
    var code = cellText_(r[at['代码']]).toUpperCase();
    if (!code || seen[code]) return;
    seen[code] = true;
    if (cellText_(r[at['状态']]) === '停用') return;
    out.push({ code: code, name: cellText_(r[at['学会名称']]) });
  });
  return out.sort(function (a, b) { return a.code < b.code ? -1 : 1; });
}

/** 直接读（出错会抛错）：先看共用格式版本，不认得 → 照用上一次的名单 */
function clubsFetch_(id) {
  portalSettings_(id);
  return clubsParse_(stuValues_(id, '学会'));
}

/** 学会名单：[{code, name}]；没接上应用中心 = [] */
function clubs_(ss) {
  var id = centralId_(readSettings_(ss)[CENTRAL_SET]);
  if (!id) return [];
  try {
    return cached_('clubs|' + id, CLUB_TTL, function () {
      var list = clubsFetch_(id);
      try { PropertiesService.getScriptProperties().setProperty(CLUB_PROP, JSON.stringify(list)); } catch (e) {}
      return list;
    });
  } catch (e) {
    console.error('读不到应用中心的学会名单，照用上一次的：' + (e && e.message));
    try { return JSON.parse(PropertiesService.getScriptProperties().getProperty(CLUB_PROP) || '[]'); } catch (e2) { return []; }
  }
}
