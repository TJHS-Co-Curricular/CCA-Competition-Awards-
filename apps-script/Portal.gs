/**
 * Portal.gs —— 网页入口
 *
 *   （没有 page）   登记比赛（联课处、联课处老师、管理员）
 *   ?page=list      记录：每场比赛的状态，处理被退回的
 *   ?page=dash      统计：联课处批了多少、训导处输入了多少（联课处、联课处老师、管理员）
 *   ?page=disc      训导处输入：打勾「已输入」（训导处、管理员）。训导处打开没有 page 的网址也是这一页
 *   ?page=approve   联课处审批（联课处、管理员；doGet 先挡）
 *   ?page=admin     系统设定（独立页面，只有管理员打得开；全局规范「前后端分离」）
 *
 * 部署：执行身份「我」（系统账号），访问「学校网域」。部署要手动更新（管理部署 › 编辑 › 新版本），
 * 不要用 clasp deploy。
 */

var PAGES = { '': '登记比赛', list: '记录', dash: '统计', disc: '训导处输入', approve: '审批', admin: '系统设定' };

function doGet(e) {
  var page = String(e && e.parameter && e.parameter.page || '');
  if (!PAGES.hasOwnProperty(page)) page = '';
  var adm = page === 'admin', why = '', who = null;
  try {
    if (!page && requireLogin_().role === ROLE_DISCIPLINE) page = 'disc';   // 训导处只有这一页
    who = adm ? requireAdmin_() : page === 'approve' ? requireApprove_() : page === 'disc' ? requireDiscipline_() : requireEnter_();
  } catch (err) { why = String(err && err.message || err); }
  if (why) return portalDeny_(why, PAGES[page]);
  var t = HtmlService.createTemplateFromFile('AppPage');
  var base = portalBase_();
  t.mode = adm ? 'admin' : 'app';
  t.page = page;
  t.canEnter = CAN.enter.indexOf(who.role) >= 0;
  t.canDisc = CAN.discipline.indexOf(who.role) >= 0;
  t.canApprove = CAN.approve.indexOf(who.role) >= 0;
  t.isAdmin = !!who.isAdmin;
  t.seal = APP_SEAL;
  t.appUrl = base;
  t.adminUrl = base + '?page=admin';
  t.ver = APP_VERSION;
  t.year = Utilities.formatDate(new Date(), APP_TZ, 'yyyy');   // 页脚 © 年份：打开网页时的年份（学校时区），每年自动更新
  t.name = APP_NAME;
  t.me = currentLabel_();   // 页脚「登入者：姓名(电邮)」，每个页面都显示（lang-apps-script.md 第 8 节）
  var out = t.evaluate()
    .setTitle((page ? PAGES[page] + ' · ' : '') + APP_NAME)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
  var fav = portalFavicon_();
  if (fav) { try { out.setFaviconUrl(fav); } catch (e2) {} }   // 网址不对也不影响网页
  return out;
}

/**
 * 模板里用：<?!= include_('Theme') ?>
 * Js*.html 只有 JavaScript：文件外面包一层 <script>（不包的话 Google 会把 '<tr' + … 当成坏掉的 HTML，
 * 报「Malformed HTML content」），这里拿掉那一层，放进 AppPage 已经开好的 <script> 里。
 */
function include_(file) {
  var s = HtmlService.createHtmlOutputFromFile(file).getContent();
  var m = /^\s*<script>([\s\S]*)<\/script>\s*$/.exec(s);
  return m ? m[1] : s;
}

/** 一般页面的网址：设定「网址 / 管理页」，没填就用这次打开的部署 */
function portalBase_() {
  var u = '';
  try { u = readSettings_(ssActive_())['网址 / 管理页'] || ''; } catch (e) {}
  if (!/^https:\/\/script\.google\.com\/.+\/exec$/.test(u)) { try { u = ScriptApp.getService().getUrl(); } catch (e) { u = ''; } }
  return u;
}

/** 没有权限打开这一页：只给一句说明 + 页脚登入者（不送任何资料） */
function portalDeny_(why, title) {
  title = title || '系统设定';
  var esc = function (x) { return String(x).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var out = HtmlService.createHtmlOutput('<!DOCTYPE html><html><head><base target="_top"><meta charset="utf-8">' + include_('Theme') + include_('Account') + '</head><body>' +
    '<header class="appbar"><span class="brand"><span class="seal" aria-hidden="true">' + esc(APP_SEAL.slice(0, 1)) + '<br>' + esc(APP_SEAL.slice(1, 2)) + '</span>' + esc(APP_NAME) + ' · ' + esc(title) + '</span></header>' +
    '<main><div class="msg err">' + (title === '系统设定' ? '系统设定只有管理员可以打开。' + esc(why.replace(ADMIN_ONLY, '')) : esc(why)) + '</div><div data-account-help></div><p><a href="' + esc(portalBase_()) + '" target="_top">‹ 回到' + esc(APP_NAME) + '</a></p></main>' +
    '<footer class="sitefoot noprint">登入者：<span id="who">' + esc(currentLabel_()) + '</span><br>© ' + esc(Utilities.formatDate(new Date(), APP_TZ, 'yyyy')) + ' 循人中学 · ' + esc(APP_NAME) + ' · v' + esc(APP_VERSION) + '</footer></body></html>')
    .setTitle(title + ' · ' + APP_NAME).addMetaTag('viewport', 'width=device-width, initial-scale=1');
  var fav = portalFavicon_();
  if (fav) { try { out.setFaviconUrl(fav); } catch (e) {} }
  return out;
}

/* 网页图示：Apps Script 网页不能放 favicon.ico，只能给公开图片网址（图标文件放仓库 assets/） */
function favUrl_(u) {
  u = String(u || '').trim();
  var m = /^https:\/\/drive\.google\.com\/(?:file\/d\/|open\?id=|uc\?(?:[^#\s]*&)?id=)([A-Za-z0-9_-]{20,})/.exec(u);
  if (m) return 'https://drive.google.com/uc?export=download&id=' + m[1] + '&format=png';
  return /^https:\/\/[^\s"'<>]+$/.test(u) ? u : '';
}

function portalFavicon_() {
  try { return cached_('fav', 600, function () { return { url: favUrl_(readSettings_(ssActive_())['网页图示']) }; }).url || ''; }
  catch (e) { return ''; }
}
