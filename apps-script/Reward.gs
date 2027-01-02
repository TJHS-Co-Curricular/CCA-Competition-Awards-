/**
 * Reward.gs —— 纯计算：级别 × 名次 → 奖励（不碰试算表，测试直接测）
 *
 * 对照表放在「奖励对照表」分页，不写死在代码里（开发方向第 5 节）。
 * 规则：
 *   - 按比赛年份找「生效年份 ≤ 比赛年份」里最新的一版（维护者定 2026-12-28）
 *   - 级别「不批准」→ 不给奖励
 *   - 对照表没有的组合、或标了「待主任决定」的 → 不猜，回传 pending，由联课处逐个决定
 *   - 名次类别不从奖状文字自动判定：由输入的人选
 */

/** 对照表的行（分页读出来的 {标题: 值}）→ 整理好的清单 */
function rewardRows_(rows) {
  return rows.map(function (r) {
    var n = function (k) { var v = countIn_(r[k]); return v < 0 ? 0 : v; };
    return { year: nfkc_(r['生效年份']), level: trim_(r['级别']), rank: trim_(r['名次类别']),
      a: n('大功'), b: n('小功'), c: n('优点'), pending: yesIn_(r['待主任决定']) === '是' };
  }).filter(function (r) { return /^\d{4}$/.test(r.year) && r.level && r.rank; });
}

/**
 * @return {a, b, c}（大功、小功、优点的个数）；或 {pending:true}（待主任决定）；或 {a:0,b:0,c:0,no:true}（不批准）
 */
function rewardFor_(table, year, level, rank) {
  if (!level) return { pending: true, why: '还没定级别' };
  if (sameName_(level, LEVEL_NO)) return { a: 0, b: 0, c: 0, no: true };
  var best = null;
  table.forEach(function (r) {
    if (!sameName_(r.level, level) || !sameName_(r.rank, rank) || r.year > String(year)) return;
    if (!best || r.year > best.year) best = r;
  });
  if (!best) return { pending: true, why: '对照表没有「' + level + ' × ' + rank + '」' };
  if (best.pending) return { pending: true, why: '对照表标了待主任决定' };
  return { a: best.a, b: best.b, c: best.c, from: best.year };
}

/** 奖励 → 给人看的字：「大功1个、小功2个」/「无」 */
function rewardText_(r) {
  if (!r) return '';
  if (r.pending) return '待主任决定';
  var out = [];
  if (r.a) out.push('大功' + r.a + '个');
  if (r.b) out.push('小功' + r.b + '个');
  if (r.c) out.push('优点' + r.c + '个');
  return out.length ? out.join('、') : '无';
}

function rewardSame_(x, y) { return !!x && !!y && !x.pending && !y.pending && x.a === y.a && x.b === y.b && x.c === y.c; }

/** 网页送来的奖励 {a,b,c} → 检查过的；不对回 null。（更正记录的扣回在第二阶段，这里只收 0 ~ 20） */
function rewardIn_(v) {
  if (!v || typeof v !== 'object') return null;
  var o = {}, bad = false;
  ['a', 'b', 'c'].forEach(function (k) { var n = countIn_(v[k]); if (n < 0 || n > 20) bad = true; o[k] = n; });
  return bad ? null : o;
}
