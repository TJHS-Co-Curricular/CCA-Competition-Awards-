/**
 * Files.gs —— 附件：奖状照片（奖项上）、申请表、团体名单、PPT / Canva（申请上）
 *
 * 存在系统账号云端硬盘的「附件文件夹」，不分享给任何人（附件含学生资料，不可设为「知道链接的人可看」）。
 * 只经过网页看：后端用系统账号读出来再给网页（fileGet），老师不用有文件夹的权限。
 * 一律用 Drive API 进阶服务（lang-apps-script.md 第 5 节），不用 DriveApp。
 * 换文件不删旧文件：改指新文件，旧的留在文件夹里，修改记录写旧 → 新。
 * 没交不挡下，只在联课处审批页写红字「未交」（维护者定 2026-12-28）。
 */

var FILE_SET = '附件文件夹', FILE_MB_SET = '附件大小上限（MB）';
var MIME_IMG = ['image/jpeg', 'image/png', 'image/webp'], MIME_PDF = ['application/pdf'];
var MIME_PPT = ['application/vnd.openxmlformats-officedocument.presentationml.presentation', 'application/vnd.ms-powerpoint'];
var MIME_XLS = ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.ms-excel'];
var MIME_EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx', 'application/vnd.ms-powerpoint': 'ppt',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx', 'application/vnd.ms-excel': 'xls' };

/** 哪里可以放哪种附件：target → 栏位 → {收哪些类型, 说明} */
var FILE_KINDS = {
  award: { '照片': { mimes: MIME_IMG.concat(MIME_PDF), text: 'JPG、PNG、WEBP 图片或 PDF' } },
  app: {
    '申请表': { mimes: MIME_IMG.concat(MIME_PDF), text: '扫描的图片或 PDF' },
    '名单': { mimes: MIME_IMG.concat(MIME_PDF, MIME_XLS), text: 'Excel、PDF 或图片' },
    'PPT文件': { mimes: MIME_PDF.concat(MIME_PPT, MIME_IMG), text: 'PPT、PDF 或图片' }
  }
};

function fileMaxMb_(ss) { var n = +readSettings_(ss)[FILE_MB_SET]; return n > 0 && n <= 30 ? n : 10; }

function folderIdIn_(s) {
  s = nfkc_(s);
  var m = /\/folders\/([A-Za-z0-9_-]{20,})/.exec(s);
  return m ? m[1] : (/^[A-Za-z0-9_-]{20,}$/.test(s) ? s : '');
}

/** 找附件挂在哪一行：{t, row, compId} 或 null */
function fileOwner_(ss, target, id) {
  if (target === 'award') {
    var t = tbl_(ss, 'awards'), a = byId_(t.list, '奖项ID')[id];
    return a && a['状态'] !== '作废' ? { t: t, row: a, id: a['奖项ID'], compId: a['比赛ID'] } : null;
  }
  if (target === 'app') {
    var t2 = tbl_(ss, 'apps'), x = byId_(t2.list, '申请ID')[id];
    return x && x['状态'] !== '作废' ? { t: t2, row: x, id: x['申请ID'], compId: x['比赛ID'] } : null;
  }
  return null;
}

/**
 * 上传一个附件（照片网页已经缩小过）。按了「上传」才送，不自动上传。
 * @param p {target: 'award' | 'app', id, kind: '照片' | '申请表' | '名单' | 'PPT文件', mime, b64（不含「data:…,」开头）}
 */
function fileUpload(p) {
  var who = requireEnter_();
  var ss = ssActive_(); p = p || {};
  var spec = (FILE_KINDS[p.target] || {})[p.kind];
  if (!spec) return { ok: false, errors: ['不认得的附件种类'] };
  var folder = folderIdIn_(readSettings_(ss)[FILE_SET]);
  if (!folder) return { ok: false, errors: ['还没有设定附件文件夹，请管理员到「系统设定 › 设置」按「建立附件文件夹」'] };
  var mime = String(p.mime || '');
  if (spec.mimes.indexOf(mime) < 0) return { ok: false, errors: [p.kind + '只收 ' + spec.text] };
  var bytes;
  try { bytes = Utilities.base64Decode(String(p.b64 || '')); } catch (e) { return { ok: false, errors: ['文件读不到，请重新选'] }; }
  if (!bytes.length) return { ok: false, errors: ['文件是空的'] };
  var max = fileMaxMb_(ss);
  if (bytes.length > max * 1048576) return { ok: false, errors: ['文件太大（最多 ' + max + ' MB）' + (MIME_PPT.indexOf(mime) >= 0 ? '，PPT 请先导出成 PDF' : '')] };
  var o0 = fileOwner_(ss, p.target, p.id);
  if (!o0) return { ok: false, errors: ['找不到这' + (p.target === 'app' ? '份申请' : '个奖项') + '，请重新载入'] };
  var year = (byId_(tbl_(ss, 'comps').list, '比赛ID')[o0.compId] || {})['年份'], lk = yearLockWhy_(ss, year);   // 先看年份锁才上传，不留没人用的文件
  if (lk) return { ok: false, errors: [lk] };
  var name = o0.id + '_' + p.kind + '_' + Utilities.formatDate(new Date(), APP_TZ, 'yyyyMMdd_HHmmss') + '.' + MIME_EXT[mime];
  var file = Drive.Files.create({ name: name, parents: [folder], mimeType: mime }, Utilities.newBlob(bytes, mime, name), { fields: 'id', supportsAllDrives: true });
  return withLock_(function () {
    var o = fileOwner_(ss, p.target, p.id);
    if (!o) return { ok: false, errors: ['找不到这' + (p.target === 'app' ? '份申请' : '个奖项') + '，请重新载入'] };
    var lk2 = yearLockWhy_(ss, year); if (lk2) return { ok: false, errors: [lk2] };
    var old = o.row[p.kind];
    writeCells_(o.t, [{ row: o.row._row, vals: (function () { var v = { '更新时间': nowText_() }; v[p.kind] = file.id; return v; })() }]);
    SpreadsheetApp.flush();
    cacheBump_();
    audit_(ss, who.email, (old ? '换' : '上传') + p.kind, o.id + ' ' + name, o.id, old, file.id);
    return { ok: true, view: compView_(ss, o.compId) };
  });
}

/** 看附件：后端读出来给网页（data: 网址）。任何有角色的人都可以看 */
function fileGet(p) {
  requireUser_();
  var ss = ssActive_(); p = p || {};
  if (!(FILE_KINDS[p.target] || {})[p.kind]) return { ok: false, errors: ['不认得的附件种类'] };
  var o = fileOwner_(ss, p.target, p.id), fid = o && o.row[p.kind];
  if (!fid) return { ok: false, errors: ['还没有上传' + p.kind] };
  var meta = Drive.Files.get(fid, { fields: 'id,name,mimeType,trashed', supportsAllDrives: true });
  if (!meta || meta.trashed) return { ok: false, errors: [p.kind + '文件不见了（可能被移到垃圾桶），请重新上传'] };
  var res = UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(fid) + '?alt=media&supportsAllDrives=true',
    { headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) return { ok: false, errors: [p.kind + '读不到（' + res.getResponseCode() + '）'] };
  return { ok: true, mime: meta.mimeType, name: meta.name, url: 'data:' + meta.mimeType + ';base64,' + Utilities.base64Encode(res.getContent()) };
}

/** 系统设定：建立附件文件夹（只有系统账号；在系统账号的云端硬盘，不分享），把 ID 填进设定 */
function fileFolderCreate() {
  var who = requireAdmin_();
  var ss = ssActive_();
  if (who.email !== ownerEmail_(ss)) return { ok: false, errors: ['只有系统账号（试算表拥有者）可以建立附件文件夹'] };
  if (folderIdIn_(readSettings_(ss)[FILE_SET])) return { ok: false, errors: ['已经有附件文件夹了。要换的话先把设定清空再按'] };
  var f = Drive.Files.create({ name: APP_NAME + ' · 附件（不要分享）', mimeType: 'application/vnd.google-apps.folder' }, null, { fields: 'id', supportsAllDrives: true });
  return withLock_(function () {
    var t = ensureHead_(ss, APP_SHEETS.settings), hit = t.rows.filter(function (r) { return cellText_(r['项目']) === FILE_SET; })[0];
    if (hit) writeCells_(t, [{ row: hit._row, vals: { '值': f.id } }]);
    else appendText_(t, [{ '项目': FILE_SET, '值': f.id, '说明': '' }]);
    cacheBump_();
    audit_(ss, who.email, '建立附件文件夹', f.id, '', '', f.id);
    return { ok: true, id: f.id };
  });
}

/** 检查附件文件夹有没有被分享出去（给系统设定页看）：有「知道链接的人」或「整个网域」就警告 */
function fileFolderCheck_(ss) {
  var id = folderIdIn_(readSettings_(ss)[FILE_SET]);
  if (!id) return { ok: false, text: '还没有附件文件夹' };
  try {
    var ps = Drive.Permissions.list(id, { fields: 'permissions(type,role,emailAddress)', supportsAllDrives: true }).permissions || [];
    var open = ps.filter(function (x) { return x.type === 'anyone' || x.type === 'domain'; });
    if (open.length) return { ok: false, text: '附件文件夹被分享给了「' + open.map(function (x) { return x.type === 'anyone' ? '知道链接的人' : '整个网域'; }).join('、') + '」，请到云端硬盘取消' };
    var people = ps.filter(function (x) { return x.type === 'user' || x.type === 'group'; }).length;
    return { ok: true, text: '没有公开分享' + (people > 1 ? '（还有 ' + (people - 1) + ' 人有权限，建议只留系统账号）' : '') };
  } catch (e) { return { ok: false, text: '读不到文件夹：' + e.message }; }
}
