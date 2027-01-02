/**
 * run_tests.js —— 不用 Google 也能跑的测试：假的 SpreadsheetApp / Session / HtmlService…
 *   node tests/run_tests.js
 * 只用合成资料（test.tjhs 邮箱）。全部通过才可以 push（全局规范 60-testing.md）。
 * 这份是模板：下面的「规矩检查」每个项目都留着；项目自己的功能测试加在最后。
 */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const SRC = path.join(__dirname, '..', 'apps-script');
let pass = 0, fail = 0; const fails = [];
function ok(name, cond, info) { if (cond) { pass++; } else { fail++; fails.push(name + (info !== undefined ? '  → ' + JSON.stringify(info).slice(0, 300) : '')); } }
function throws(name, fn, re) { let m = ''; try { fn(); } catch (e) { m = e.message; } ok(name, m && (!re || re.test(m)), m || '（没有出错）'); }

/* ---------- 假的试算表（分页受保护：只有拥有者能直接改） ---------- */
const OWNER = 'system@test.tjhs';
class Range {
  constructor(sh, r, c, nr, nc) { Object.assign(this, { sh, r, c, nr: nr || 1, nc: nc || 1 }); }
  getValues() { const o = []; for (let i = 0; i < this.nr; i++) { const row = []; for (let j = 0; j < this.nc; j++) row.push(((this.sh.data[this.r - 1 + i] || [])[this.c - 1 + j]) ?? ''); o.push(row); } return o; }
  setValues(v) { this.sh.guard(); v.forEach((row, i) => row.forEach((x, j) => this.sh.put(this.r + i, this.c + j, x))); return this; }
  setValue(x) { this.sh.guard(); this.sh.put(this.r, this.c, x); return this; }
  setFontWeight() { return this; }
  setNumberFormat() { return this; }
}
class Sheet {
  constructor(name) { this.name = name; this.data = []; this.prot = false; }
  getName() { return this.name; }
  guard() { if (this.prot && ctx.__effective !== OWNER) throw new Error('分页受保护'); }
  put(r, c, x) { while (this.data.length < r) this.data.push([]); const row = this.data[r - 1]; while (row.length < c) row.push(''); row[c - 1] = x; }
  getRange(r, c, nr, nc) { return new Range(this, r, c, nr, nc); }
  getLastRow() { return this.data.length; }
  getLastColumn() { return Math.max(0, ...this.data.map(r => r.length)); }
  getMaxRows() { return Math.max(1000, this.data.length); }
  insertRowsAfter() {}
  appendRow(row) { this.guard(); this.data.push(row.slice()); }
  setFrozenRows() {}
  getProtections() { return []; }
  protect() { this.prot = true; const p = { setDescription: () => p, getEditors: () => [], removeEditors: () => p, canDomainEdit: () => false, setDomainEdit: () => p }; return p; }
  rows() { return this.data.slice(1); }
}
const ss = { sheets: [], getSheetByName(n) { return this.sheets.find(s => s.name === n) || null; }, insertSheet(n) { const s = new Sheet(n); this.sheets.push(s); return s; },
  getSheets() { return this.sheets; }, getOwner: () => ({ getEmail: () => OWNER }) };
const PROPS = {}, CACHE = new Map();
const DIR = { 'boss@test.tjhs': '测试主任（通讯录）', 't1@test.tjhs': '测试老师（通讯录）' };
const tplObj = (f, extra) => { const o = Object.assign({ file: f, setTitle(t) { o.title = t; return o; }, addMetaTag() { return o; }, setFaviconUrl(u) { o.fav = u; return o; } }, extra); return o; };
const ctx = {
  SpreadsheetApp: { getActive: () => ss, ProtectionType: { SHEET: 'S' }, flush() {}, getUi: () => ({ alert(t) { ctx.__alert = t; }, createMenu: () => ({ addItem(n, fn) { (ctx.__menu = ctx.__menu || {})[n] = fn; return this; }, addToUi() {} }) }) },
  Session: { getActiveUser: () => ({ getEmail: () => ctx.__user }), getEffectiveUser: () => ({ getEmail: () => ctx.__effective || OWNER }) },
  Utilities: { base64Decode: s => Array.from(Buffer.from(s, 'base64')), base64Encode: b => Buffer.from(b).toString('base64'), newBlob: (b, m, n) => ({ b, m, n }), formatDate: (d, tz, f) => { const s = new Date(d.getTime() + 8 * 3600e3).toISOString(); return (f || 'yyyy-MM-dd HH:mm:ss').replace('yyyy', s.slice(0, 4)).replace('MM', s.slice(5, 7)).replace('dd', s.slice(8, 10)).replace('HH', s.slice(11, 13)).replace('mm', s.slice(14, 16)).replace('ss', s.slice(17, 19)); } },
  LockService: { getDocumentLock: () => ({ tryLock: () => true, releaseLock() {} }) },
  CacheService: { getScriptCache: () => ({ get: k => CACHE.get(k) || null, put: (k, v) => CACHE.set(k, v) }) },
  PropertiesService: { getScriptProperties: () => ({ getProperty: k => (k in PROPS ? PROPS[k] : null), setProperty: (k, v) => { PROPS[k] = String(v); } }) },
  HtmlService: {
    createTemplateFromFile: f => ({ evaluate() { return tplObj(f, { mode: this.mode, page: this.page, canEnter: this.canEnter, canDisc: this.canDisc, canApprove: this.canApprove, isAdmin: this.isAdmin, ver: this.ver, year: this.year, me: this.me }); } }),
    createHtmlOutputFromFile: f => ({ getContent: () => fs.readFileSync(path.join(SRC, f + '.html'), 'utf8') }),
    createHtmlOutput: h => tplObj('', { html: h })
  },
  // 假的 Google 通讯录（通讯录共享）：只有 DIR 里的人查得到；__dirDown = 通讯录没开 / 出错
  People: { People: { searchDirectoryPeople: q => {
    if (ctx.__dirDown) throw new Error('通讯录共享没开');
    const n = DIR[q.query]; ctx.__dirCalls++;
    return n ? { people: [{ names: [{ displayName: n }], emailAddresses: [{ value: q.query }] }] } : {};
  } } },
  // 假的「联课处应用中心」试算表（统一权限）：__central = 「权限」整页的值；null = 读不到
  // 其它分页（应用中心的「设定」、学生资料的「学生」）放在 __books[试算表ID][分页名]
  Sheets: { Spreadsheets: { Values: { get: (id, range) => {
    const tab = String(range).replace(/^'|'$/g, '');
    if (tab === '权限') { ctx.__centralReads++; if (!ctx.__central) throw new Error('没有权限'); return { values: ctx.__central }; }
    if (tab === '设定' && ctx.__noSet) throw new Error('没有权限');
    if (tab === '年份') ctx.__yearReads = (ctx.__yearReads || 0) + 1;
    const b = ctx.__books[id];
    if (!b && tab === '设定') return { values: [['项目', '值']] };   // 只测权限的应用中心：没写格式版本 = 1
    if (b && !b[tab]) throw new Error("Unable to parse range: '" + tab + "'");
    if (!b || !b[tab]) throw new Error('读不到 ' + id + ' ' + tab); return { values: b[tab] };
  } } } },
  // 假的云端硬盘：只记下建立的文件
  Drive: { Files: {
    create: (meta, blob) => { const id = 'F' + String(++ctx.__fileN).padStart(24, '0'); ctx.__files[id] = { meta, blob }; return { id }; },
    get: id => { if (!ctx.__files[id]) throw new Error('没有这个文件'); return { id, mimeType: ctx.__files[id].meta.mimeType, trashed: false }; }
  }, Permissions: { list: () => ({ permissions: ctx.__perms }) } },
  UrlFetchApp: { fetch: url => { const id = /files\/([^?]+)/.exec(url)[1]; const f = ctx.__files[decodeURIComponent(id)]; return { getResponseCode: () => f ? 200 : 404, getContent: () => f ? f.blob.b : [] }; } },
  ScriptApp: { AuthMode: { FULL: 'FULL' }, AuthorizationStatus: { REQUIRED: 'REQUIRED' }, getAuthorizationInfo: () => ({ getAuthorizationStatus: () => (ctx.__needAuth ? 'REQUIRED' : 'NOT_REQUIRED'), getAuthorizationUrl: () => 'https://script.google.com/auth/test' }), getService: () => ({ getUrl: () => 'https://script.google.com/a/macros/test/s/T/exec' }), getOAuthToken: () => 'tok' },
  console, Buffer, __user: '', __effective: OWNER, __dirDown: false, __dirCalls: 0, __central: null, __centralReads: 0, __books: {}, __files: {}, __fileN: 0, __perms: []
};
vm.createContext(ctx);
const gsFiles = fs.readdirSync(SRC).filter(f => f.endsWith('.gs'));
for (const f of gsFiles) vm.runInContext(fs.readFileSync(path.join(SRC, f), 'utf8'), ctx, { filename: f });
const as = (u, fn) => { const was = ctx.__user; ctx.__user = u; try { return fn(); } finally { ctx.__user = was; } };

/* ---------- 准备：初始化 + 合成人员 ---------- */
as(OWNER, () => ctx.initialize_(ss));
ss.getSheetByName('设定_人员').data.push(['boss@test.tjhs', '测试主任', '管理员', ''], ['t1@test.tjhs', '测试老师', '联课处老师', '']);

/* ===== 1. 规矩检查（每个项目都留着；lang-apps-script.md） ===== */
{
  // 网页叫得到所有不以 _ 结尾的函数 → 头 3 行要检查身份；公开函数要列在这里
  const PUBLIC_OK = ['doGet', 'onOpen', 'appMenuInit', 'appMenuAuth'];   // appMenuInit、appMenuAuth 头一行就 requireAdmin_()
  const bad = [];
  for (const f of gsFiles) {
    const s = fs.readFileSync(path.join(SRC, f), 'utf8');
    for (const m of s.matchAll(/^function\s+([A-Za-z0-9]+)\s*\([^)]*\)\s*\{([^\n]*\n){0,3}/gm)) {
      const name = m[1];
      if (name.endsWith('_') || PUBLIC_OK.includes(name)) continue;
      if (!/require(Admin|User|Login|Enter|Approve|Discipline)_\(/.test(m[0])) bad.push(f + ' ' + name);
    }
  }
  ok('规矩：网页叫得到的函数头 3 行都检查身份', !bad.length, bad);
  ok('规矩：.gs 和 .html 没有同名', !fs.readdirSync(SRC).filter(f => f.endsWith('.html')).some(h => gsFiles.includes(h.replace(/\.html$/, '.gs'))));
  const cfg = fs.readFileSync(path.join(SRC, 'Config.gs'), 'utf8');
  const cl = fs.readFileSync(path.join(__dirname, '..', 'CHANGELOG.md'), 'utf8');
  const ver = /var APP_VERSION = '([^']+)'/.exec(cfg)[1];
  ok('规矩：版本号只有 Config.gs 一个来源，CHANGELOG 第一条 = 当前版本', new RegExp('^## ' + ver.replace(/\./g, '\\.') + '（', 'm').test(cl) && (cl.match(/^## \d+\.\d+\.\d+/m) || [''])[0] === '## ' + ver, ver);
  ok('规矩：apps-script 里没有 push.js、测试（clasp 会全部上传）', !fs.readdirSync(SRC).some(f => /push\.js|test/i.test(f)));
  const th = fs.readFileSync(path.join(SRC, 'Theme.html'), 'utf8');
  ok('外观：深色模式三段都有', /prefers-color-scheme: dark/.test(th) && /:root:not\(\[data-theme="light"\]\)/.test(th) && /:root\[data-theme="dark"\]/.test(th));
  ok('外观：用规范的颜色变量名字', ['--bg', '--surface', '--surface-2', '--line', '--text', '--text-2', '--muted', '--accent', '--accent-soft', '--accent-ink', '--good', '--warn', '--bad', '--good-soft', '--warn-soft', '--bad-soft', '--radius', '--shadow', '--font', '--mono'].every(v => th.includes(v + ':')));
  const hard = fs.readdirSync(SRC).filter(f => f.endsWith('.html') && f !== 'Theme.html').map(f => [f, fs.readFileSync(path.join(SRC, f), 'utf8').match(/#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b/g) || []]).filter(x => x[1].length);
  ok('外观：网页组件里不写死颜色（只在 Theme.html 的变量里）', !hard.length, hard);
  // Google 的 createHtmlOutputFromFile 会检查 HTML：只有 JavaScript 的文件一定要整个包在 <script> 里（不然报 Malformed HTML content）
  const jsOnly = fs.readdirSync(SRC).filter(f => /^Js.*\.html$/.test(f)).filter(f => !/^\s*<script>[\s\S]*<\/script>\s*$/.test(fs.readFileSync(path.join(SRC, f), 'utf8')) || /<\/script/.test(fs.readFileSync(path.join(SRC, f), 'utf8').replace(/<\/script>\s*$/, '')));
  ok('外观：Js*.html 整个包在 <script> 里（Google 的 HTML 检查才会过），include_ 拿掉外层', !jsOnly.length && !/^\s*<script>/.test(ctx.include_('JsAdmin')), jsOnly);
  ok('外观：网页不连外网（Google Fonts、CDN）', fs.readdirSync(SRC).filter(f => f.endsWith('.html')).every(f => !/<(script|link)[^>]+(src|href)="https?:/.test(fs.readFileSync(path.join(SRC, f), 'utf8'))));
}

/* ===== 2. 系统设定是独立页面，只有管理员（前后端分离） ===== */
{
  const render = (file, vars) => {
    const src = fs.readFileSync(path.join(SRC, file + '.html'), 'utf8').replace(/<\?!=\s*include_\('(\w+)'\)\s*;?\s*\?>/g, (m, n) => ctx.include_(n));
    let code = 'let out = "";\n', i = 0, m; const re = /<\?(=|!=)?([\s\S]*?)\?>/g;
    while ((m = re.exec(src))) { code += 'out += ' + JSON.stringify(src.slice(i, m.index)) + ';\n'; code += m[1] ? 'out += (' + m[2] + ');\n' : m[2] + '\n'; i = re.lastIndex; }
    return new Function(...Object.keys(vars), code + 'out += ' + JSON.stringify(src.slice(i)) + ';\nreturn out;')(...Object.values(vars));
  };
  const V = { me: '测试老师(t1@test.tjhs)', appUrl: 'https://x/exec', adminUrl: 'https://x/exec?page=admin', ver: '9.9.9', year: '2026', name: '测试系统', seal: '得奖', canEnter: true, canDisc: false, canApprove: false, isAdmin: false };
  const app = render('AppPage', Object.assign({ mode: 'app', page: '' }, V)), adm = render('AppPage', Object.assign({ mode: 'admin', page: 'admin' }, V, { isAdmin: true }));
  const dsc = render('AppPage', Object.assign({ mode: 'app', page: 'disc' }, V, { canEnter: false, canDisc: true })), dsh = render('AppPage', Object.assign({ mode: 'app', page: 'dash' }, V));
  for (const [n, h] of [['训导处', dsc], ['统计', dsh]]) { let e = ''; try { new Function([...h.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(x => x[1]).join('\n;\n')); } catch (x) { e = x.message; } ok(n + '页：程序语法对', !e, e); }
  ok('训导处页：没有登记、审批的程序，也看不到那些链接；老师页没有打勾的程序', !/quickSave|dirApprove|dashLoad/.test(dsc) && /discMark/.test(dsc) && !/discMark/.test(app) && !/discMark/.test(dsh) && /exec" target="_top" hidden>登记比赛/.test(dsc) && /page=disc" target="_top" hidden/.test(app));
  const apv = render('AppPage', Object.assign({ mode: 'app', page: 'approve' }, V, { canApprove: true }));
  ok('审批页：只有审批页有审批的程序；老师页没有', /dirApprove/.test(apv) && !/dirApprove/.test(app) && !/dirApprove/.test(adm));
  ok('导航：老师看不到「审批」「系统设定」链接（后端照样检查）', /page=approve" target="_top" hidden/.test(app) && /id="setLink"[^>]* hidden/.test(app));
  { let e = ''; try { new Function([...apv.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(x => x[1]).join('\n;\n')); } catch (x) { e = x.message; } ok('审批页：程序语法对', !e, e); }
  ok('设定页：一般页的网页里没有设定的程序', !/setSave|function loadSet/.test(app));
  ok('设定页：设定页有设定的程序', /function loadSet/.test(adm) && /setSave/.test(adm));
  let syn = ''; for (const [n, h] of [['app', app], ['admin', adm]]) { try { new Function([...h.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(x => x[1]).join('\n;\n')); } catch (e) { syn += n + '：' + e.message; } }
  ok('设定页：两种网页的程序语法都对', !syn, syn);
  ok('用户名：两种网页都在页脚显示「登入者：姓名(电邮)」，顶栏不放', [app, adm].every(h => /<footer[^>]*>[\s\S]*登入者：<span id="who">测试老师\(t1@test\.tjhs\)<\/span><br>©/.test(h) && !/<header[\s\S]*id="who"[\s\S]*<\/header>/.test(h)));
  ok('外观：有主题切换按钮、页脚 © 循人中学', [app, adm].every(h => /id="themeBtn"/.test(h) && /© 2026 循人中学 · 测试系统 · v9\.9\.9/.test(h)));
  const g1 = as('boss@test.tjhs', () => ctx.doGet({ parameter: { page: 'admin' } }));
  ok('设定页：管理员打开 ?page=admin = 设定页', g1.file === 'AppPage' && g1.mode === 'admin', g1);
  const g2 = as('t1@test.tjhs', () => ctx.doGet({ parameter: { page: 'admin' } }));
  ok('设定页：老师打开只看到一句说明', /只有管理员/.test(g2.html || '') && !/网页图示/.test(g2.html || ''));
  const g0 = as('t1@test.tjhs', () => ctx.doGet({ parameter: {} }));
  ok('设定页：一般页 mode=app；页脚年份 = 今年（每年自动更新）', g0.mode === 'app' && g0.year === String(new Date(Date.now() + 8 * 3600e3).getUTCFullYear()), g0.year);
  throws('设定页：老师叫设定后端也挡下', () => as('t1@test.tjhs', () => ctx.setLoad()), /管理员/);
  throws('权限：没登记的人不能用（讯息不叫人去名单登记）', () => as('nobody@test.tjhs', () => { try { ctx.apiInit(); } catch (e) { if (/名单|加进去/.test(e.message)) throw new Error('讯息叫人去登记：' + e.message); throw e; } }), /只有登记的老师/);
  throws('权限：没登入 → 请先登入', () => as('', () => ctx.requireLogin_()), /请先用学校 Google 账号登入/);
  ok('权限：requireLogin_ 没登记也可以（给学生用的项目），isAdmin = false', (w => w.email === 'nobody@test.tjhs' && w.isAdmin === false && !w.role)(as('nobody@test.tjhs', () => ctx.requireLogin_())));
  ok('权限：试算表拥有者不用登记，固定是管理员', as(OWNER, () => ctx.requireAdmin_()).isAdmin === true);
  ok('设定页：系统设定页有人员名单，一般页没有', /function drawPeople/.test(adm) && /setPeopleSave/.test(adm) && !/setPeople/.test(app));
}

/* ===== 2b. 系统设定 › 人员名单（lang-apps-script.md 第 9 节） ===== */
{
  const rows = () => ss.getSheetByName('设定_人员').rows(), T2 = 't2@test.tjhs';
  const head = ss.getSheetByName('设定_人员').data[0]; head.splice(head.indexOf('更新时间'), 1);   // 模拟旧分页：还没有「更新时间」
  throws('人员名单：老师不能看', () => as('t1@test.tjhs', () => ctx.setPeople()), /管理员/);
  let r = as('boss@test.tjhs', () => ctx.setPeople());
  ok('人员名单：列出拥有者、角色选项（含停用）', r.owner === OWNER && r.me === 'boss@test.tjhs' && r.roles.join() === '管理员,联课处,联课处老师,训导处,停用' && r.list.find(x => x.email === 't1@test.tjhs').role === '联课处老师', r);
  ok('人员名单：分页名称跟角色数（两种 = 人员名单）', as('boss@test.tjhs', () => ctx.apiInit()).peopleTab === '人员名单');
  throws('人员名单：没加之前 t2 不能用', () => as(T2, () => ctx.apiInit()), /只有登记/);
  r = as('boss@test.tjhs', () => ctx.setPeopleSave({ adds: [{ email: T2, name: '测试新老师', role: '联课处老师' }, { email: 'abc' }] }));
  ok('人员名单：邮箱格式不对 → 整批不写', !r.ok && /格式不对/.test(r.errors.join()) && !rows().some(x => x[0] === T2), r);
  r = as('boss@test.tjhs', () => ctx.setPeopleSave({ adds: [{ email: 'BOSS@test.tjhs' }, { email: OWNER }, { email: 'x@test.tjhs', role: '校长' }] }));
  ok('人员名单：已经在名单 / 拥有者 / 角色不对 → 挡下', !r.ok && r.errors.length === 3, r);
  r = as('boss@test.tjhs', () => ctx.setPeopleSave({ adds: [{ email: ' T2@Test.tjhs ', name: '测试新老师', role: '联课处老师', note: '测试' }] }));
  ok('人员名单：新增（邮箱去空格、统一小写，有更新时间）', r.ok && r.saved === 1 && rows().some(x => x[0] === T2 && x[2] === '联课处老师' && x[4]), r);
  ok('人员名单：新加的人马上能用', as(T2, () => ctx.apiInit()).me.role === '联课处老师');
  r = as('boss@test.tjhs', () => ctx.setPeopleSave({ edits: [{ email: 'boss@test.tjhs', name: '测试主任（通讯录）', role: '联课处老师', note: '', old: { name: '测试主任（通讯录）', role: '管理员', note: '' } }] }));
  ok('人员名单：不能把自己改成不是管理员', !r.ok && /你自己/.test(r.errors.join()), r);
  r = as('boss@test.tjhs', () => ctx.setPeopleSave({ edits: [{ email: T2, name: '测试新老师', role: '停用', note: '测试', old: { name: '旧名字', role: '联课处老师', note: '测试' } }] }));
  ok('人员名单：别人改过 → 挡下', !r.ok && /被别人改过/.test(r.errors.join()), r);
  r = as('boss@test.tjhs', () => ctx.setPeopleSave({ edits: [{ email: T2, name: '测试新老师', role: '停用', note: '已调职', old: { name: '测试新老师', role: '联课处老师', note: '测试' } }] }));
  ok('人员名单：停用（不删除那一行）', r.ok && rows().find(x => x[0] === T2)[2] === '停用', r);
  throws('人员名单：停用后马上不能用', () => as(T2, () => ctx.apiInit()), /只有登记/);
  r = as('boss@test.tjhs', () => ctx.setPeopleSave({ edits: [{ email: T2, name: '测试新老师', role: '管理员', note: '已调职', old: { name: '测试新老师', role: '停用', note: '已调职' } }] }));
  ok('人员名单：停用可以改回（这次改成管理员）', r.ok && as(T2, () => ctx.setLoad()).order.length > 0, r);
  ok('人员名单：修改记录有旧值 → 新值', ss.getSheetByName('修改记录').rows().some(x => x[2] === '改人员名单' && /t2@test\.tjhs：联课处老师 → 停用，备注 测试 → 已调职/.test(x[3])));
  // 全部以邮箱为准：姓名从通讯录自动取（lang-apps-script.md 第 8 节，维护者定 2026-12-18）
  r = as('boss@test.tjhs', () => ctx.setPeople());
  ok('人员名单：姓名从通讯录取（通讯录有的人不用手填）', r.title === '人员名单' && r.list.find(x => x.email === 't1@test.tjhs').name === '测试老师（通讯录）' && r.list.find(x => x.email === 't1@test.tjhs').dir && !r.list.find(x => x.email === T2).dir, r.list);
  ok('人员名单：打邮箱就查到通讯录姓名', as('boss@test.tjhs', () => ctx.setPeopleLookup(' T1@test.tjhs ')).name === '测试老师（通讯录）' && as('boss@test.tjhs', () => ctx.setPeopleLookup('x@test.tjhs')).name === '' && !as('boss@test.tjhs', () => ctx.setPeopleLookup('abc')).ok);
  throws('人员名单：老师不能查通讯录', () => as('t1@test.tjhs', () => ctx.setPeopleLookup('x@test.tjhs')), /管理员/);
  r = as('boss@test.tjhs', () => ctx.setPeopleSave({ adds: [{ email: 't8@test.tjhs', role: '联课处老师' }] }));
  ok('人员名单：通讯录查不到又没手填 → 挡下', !r.ok && /通讯录查不到 t8@test\.tjhs，请手填姓名/.test(r.errors.join()), r);
  r = as('boss@test.tjhs', () => ctx.setPeopleSave({ edits: [{ email: 'boss@test.tjhs', name: '乱填', role: '管理员', note: '主任', old: { name: '测试主任（通讯录）', role: '管理员', note: '' } }] }));
  ok('人员名单：通讯录有的人，姓名照通讯录存（手填的不算）', r.ok && rows().find(x => x[0] === 'boss@test.tjhs')[1] === '测试主任（通讯录）', r);
  ok('人员名单：页面只填邮箱，姓名查不到才出现手填格', /call\('setPeopleLookup'/.test(fs.readFileSync(path.join(SRC, 'JsAdmin.html'), 'utf8')) && /data-pa="name"[^>]*hidden/.test(fs.readFileSync(path.join(SRC, 'JsAdmin.html'), 'utf8')));
  ok('人员名单：旧分页缺「更新时间」自动补（不用重新初始化）', ss.getSheetByName('设定_人员').data[0].includes('更新时间'));
}

/* ===== 3. 保存：整批写或整批不写、修改记录 ===== */
{
  const full = o => Object.assign({}, ctx.readSettings_(ss), o);
  let r = as('boss@test.tjhs', () => ctx.setSave({ settings: full({ '网址 / 管理页': 'abc', '网页图示': '' }) }));
  ok('设定：格式不对整批不写', !r.ok && /网址/.test(r.errors.join()), r);
  r = as('boss@test.tjhs', () => ctx.setSave({ settings: full({ '网址 / 管理页': '', '网页图示': 'https://raw.githubusercontent.com/test/icons/main/favicon.png' }) }));
  ok('设定：奖励上限、照片大小写错 → 整批不写', !as('boss@test.tjhs', () => ctx.setSave({ settings: full({ '同一场比赛奖励上限': 'abc', '照片大小上限（MB）': '99' }) })).ok);
  ok('设定：保存', r.ok && r.saved === 1 && r.data.settings['网页图示'].startsWith('https://'), r);
  ok('设定：有修改记录', ss.getSheetByName('修改记录').rows().some(x => x[2] === '改设定' && x[1] === 'boss@test.tjhs'));
  ok('设定：网页图示套到网页上', as('t1@test.tjhs', () => ctx.doGet({ parameter: {} })).fav === 'https://raw.githubusercontent.com/test/icons/main/favicon.png');
  ok('初始化：再按一次只补不改（已填的值留着）', as(OWNER, () => { ctx.initialize_(ss); return ctx.readSettings_(ss)['网页图示'].startsWith('https://'); }));
  ok('锁：分页都受保护（老师不能直接改）', ss.getSheets().every(s => s.prot));
}

/* ===== 3b. 设定页：别人刚改过、只有系统账号能改、提示字（维护者定 2026-12-31） ===== */
{
  const BOSS = 'boss@test.tjhs', K = '同一场比赛奖励上限', FAV = '网页图示', ICON = 'https://raw.githubusercontent.com/test/icons/main/b.png';
  const first = as(OWNER, () => ctx.setLoad()).settings, up = (u, o, old) => as(u, () => ctx.setSave({ settings: Object.assign({}, old, o), old: old }));
  const val = k => ctx.readSettings_(ss)[k];
  let r = up(OWNER, { [K]: '5' }, first);                         // 别人先改了 K
  ok('设定：（准备）别人先存', r.ok && val(K) === '5', r);
  r = up(BOSS, { [FAV]: ICON }, first);                                // 网页是之前打开的，只改图示
  ok('设定：没动过的项目不会把别人刚改的盖回旧值', r.ok && r.saved === 1 && val(K) === '5' && val(FAV) === ICON, r);
  r = up(BOSS, { [K]: '6', [FAV]: '' }, first);
  ok('设定：两个人改同一项 → 挡下，整批不写', !r.ok && r.errors.join().includes(K) && /别人改过/.test(r.errors.join()) && val(K) === '5' && val(FAV) === ICON, r);
  { const cur = as(OWNER, () => ctx.setLoad()).settings, was = ctx.withLock_;   // 检查完、上锁前，别人刚好存了
    ctx.withLock_ = fn => { ctx.withLock_ = was; up(OWNER, { [K]: '6' }, cur); return was(fn); };
    r = up(BOSS, { [FAV]: '' }, cur); ctx.withLock_ = was;
    ok('设定：两个人同一瞬间保存 → 后面那个挡下', !r.ok && /刚好有别人/.test(r.errors.join()) && val(FAV) === ICON && val(K) === '6', r); }
  const L = as(BOSS, () => ctx.setLoad());
  ok('设定：网页知道哪些只有系统账号能改', L.isOwner === false && as(OWNER, () => ctx.setLoad()).isOwner === true && ['统一权限试算表', '附件文件夹'].every(k => L.ownerOnly.includes(k)), L.ownerOnly);
  const h = fs.readFileSync(path.join(SRC, 'JsAdmin.html'), 'utf8');
  ok('设定页：灰格说明、N 项改了还没保存、重新载入、送出打开时的值', /要用系统账号登入才能填/.test(h) && /项改了还没保存/.test(h) && /setReload/.test(h) && /call\('setSave', \{ settings: st, old: |api\('setSave', \{ settings: st, old: /.test(h));
  r = as(OWNER, () => ctx.setSave({ settings: first }));
  ok('设定：旧网页没送「打开时的值」照样可以存（还原）', r.ok && val(K) === first[K] && val(FAV) === first[FAV], r);
}

/* ===== 4. push.js：版本号、CHANGELOG、README 一起改 ===== */
{
  const { plan } = require(path.join(__dirname, '..', 'push.js'));
  const p = plan({ config: "var APP_VERSION = '1.2.3';\nvar APP_DATE = '2026-01-01';", changelog: '# 更新记录\n\n---\n\n## 1.2.3（2026-01-01）\n', readme: '> 系统版本：**1.2.3**（2026-01-01）' }, 'minor', '加了测试', '2026-12-14');
  ok('push.js：中版本 +1，三个文件一起改', p.to === '1.3.0' && /APP_VERSION = '1\.3\.0'/.test(p.config) && /## 1\.3\.0（2026-12-14）\n\n- 加了测试/.test(p.changelog) && /\*\*1\.3\.0\*\*/.test(p.readme), p);
}

/* ===== 5. 每个页面显示「姓名(电邮)」，姓名从通讯录共享（维护者定 2026-12-17） ===== */
{
  const aj = JSON.parse(fs.readFileSync(path.join(SRC, 'appsscript.json'), 'utf8'));
  ok('用户名：appsscript.json 有 directory.readonly 和 People 进阶服务', aj.oauthScopes.includes('https://www.googleapis.com/auth/directory.readonly') && (aj.dependencies.enabledAdvancedServices || []).some(x => x.userSymbol === 'People'));
  ok('用户名：格式 姓名(电邮)，姓名从通讯录', as('t1@test.tjhs', () => ctx.apiInit()).me.label === '测试老师（通讯录）(t1@test.tjhs)');
  const g = as('t1@test.tjhs', () => ctx.doGet({ parameter: {} }));
  ok('用户名：一般页由 doGet 直接放进页面', g.me === '测试老师（通讯录）(t1@test.tjhs)', g.me);
  ok('用户名：系统设定页也有', as('boss@test.tjhs', () => ctx.doGet({ parameter: { page: 'admin' } })).me === '测试主任（通讯录）(boss@test.tjhs)');
  const d = as('t1@test.tjhs', () => ctx.doGet({ parameter: { page: 'admin' } }));
  ok('用户名：「只有管理员」说明页的页脚也有', /<footer[^>]*>登入者：<span id="who">测试老师（通讯录）\(t1@test\.tjhs\)<\/span><br>© \d{4} 循人中学/.test(d.html || ''), d.html);
  ok('用户名：没登记的人也显示（方便报给管理员）', as('nobody@test.tjhs', () => ctx.currentLabel_()) === 'nobody@test.tjhs');
  ctx.__dirDown = true; CACHE.clear();
  ok('用户名：通讯录查不到 → 用「设定_人员」的姓名', as('t1@test.tjhs', () => ctx.currentLabel_()) === '测试老师(t1@test.tjhs)');
  ok('用户名：都没有 → 只显示电邮，不报错', as('x@test.tjhs', () => ctx.currentLabel_()) === 'x@test.tjhs');
  ctx.__dirDown = false; CACHE.clear(); ctx.__dirCalls = 0;
  as('t1@test.tjhs', () => { ctx.currentLabel_(); ctx.currentLabel_(); });
  ok('用户名：同一个人只查一次通讯录（快取）', ctx.__dirCalls === 1, ctx.__dirCalls);
}

/* ===== 6. 统一权限（lang-apps-script-permission.md；没接上的项目也留着，测的是开关） ===== */
{
  const URL_ = 'https://docs.google.com/spreadsheets/d/TESTTESTTESTTESTTESTTEST/edit', code0 = ctx.APP_PERM_CODE;
  const H = ['邮箱', '姓名', '状态', '备注', 'portal', 'other', 'testsys'];
  const table = () => [H, ['c1@test.tjhs', '中央管理员', '使用中', '', '', '', '管理员'], ['C2@test.tjhs', '中央老师', '使用中', '', '', '管理员', '联课处老师'],
    ['c3@test.tjhs', '中央停用', '停用', '', '', '', '管理员'], ['c4@test.tjhs', '', '使用中', '', '管理员', '管理员', ''], ['c5@test.tjhs', '', '使用中', '', '', '', '校长'], ['c2@test.tjhs', '重复', '使用中', '', '', '', '管理员']];
  const role = u => as(u, () => ctx.whoIs_(ss, u).role);
  const put = (u, v) => as(u, () => ctx.setSave({ settings: Object.assign({}, ctx.readSettings_(ss), { '统一权限试算表': v }) }));
  const local = role('t1@test.tjhs');
  ok('统一权限：没接上 → 照用「设定_人员」，不去读', local === '联课处老师' && ctx.__centralReads === 0);
  ctx.APP_PERM_CODE = '';
  ok('统一权限：没设系统代码 → 不能填网址', !put(OWNER, URL_).ok);
  ctx.APP_PERM_CODE = 'testsys';
  ok('统一权限：一般管理员不能改来源', /系统账号/.test((put('boss@test.tjhs', URL_).errors || []).join()));
  ok('统一权限：读不到 → 不让保存', /读不到/.test((put(OWNER, URL_).errors || []).join()));
  ctx.__central = [H.slice(0, 6)];
  ok('统一权限：没有本系统那一栏 → 不让保存', /testsys/.test((put(OWNER, URL_).errors || []).join()));
  ctx.__central = table();
  ok('统一权限：系统账号可以接上', put(OWNER, URL_).ok);
  ok('统一权限：角色从中央来（只看本系统那一栏）', role('c1@test.tjhs') === '管理员' && role('c2@test.tjhs') === '联课处老师' && role('c4@test.tjhs') === '');
  ok('统一权限：停用、没有的角色、重复第二行都不算', role('c3@test.tjhs') === '' && role('c5@test.tjhs') === '' && role('c2@test.tjhs') === '联课处老师');
  ok('统一权限：旧名单不再有效（连旧管理员也是）', role('t1@test.tjhs') === '' && role('boss@test.tjhs') === '');
  ok('统一权限：系统账号固定是管理员', role(OWNER) === '管理员');
  ctx.__centralReads = 0; role('c1@test.tjhs'); role('c2@test.tjhs');
  ok('统一权限：有快取，不用每次读', ctx.__centralReads === 0);
  ok('统一权限：名单页只说明去哪里改', as('c1@test.tjhs', () => ctx.setPeople()).central === true);
  throws('统一权限：旧名单不能再改', () => as('c1@test.tjhs', () => ctx.setPeopleSave({ adds: [{ email: 'z@test.tjhs' }] })), /联课处应用中心/);
  ctx.__central = null; CACHE.clear();
  ok('统一权限：读不到 → 没有人有角色，不退回旧名单', role('c1@test.tjhs') === '' && role('boss@test.tjhs') === '' && role(OWNER) === '管理员');
  throws('统一权限：读不到 → 后端挡下', () => as('c1@test.tjhs', () => ctx.setLoad()), /只有管理员/);
  ctx.__central = table();
  ok('统一权限：读不到不快取，恢复后马上能用', role('c1@test.tjhs') === '管理员');
  ok('统一权限：拿掉网址 → 退回「设定_人员」', put(OWNER, '').ok && role('t1@test.tjhs') === '联课处老师' && role('c1@test.tjhs') === '');
  const aj = JSON.parse(fs.readFileSync(path.join(SRC, 'appsscript.json'), 'utf8'));
  ok('统一权限：appsscript.json 有 Sheets 进阶服务和只读权限', aj.oauthScopes.some(x => /auth\/spreadsheets(\.readonly)?$/.test(x)) && aj.dependencies.enabledAdvancedServices.some(x => x.userSymbol === 'Sheets'));
  ctx.APP_PERM_CODE = code0;
}

/* ===== 7. 本系统：校外比赛得奖（第一阶段）。只用合成资料：测试甲…、学号 A10001… ===== */
{
  const T = 't1@test.tjhs', B = 'boss@test.tjhs', DIS = 'dis@test.tjhs', ADM = 'adm@test.tjhs';
  const CID = 'TESTTESTTESTTESTTESTTEST', SID = 'STUSTUSTUSTUSTUSTUSTUSTU', URL_ = 'https://docs.google.com/spreadsheets/d/' + CID + '/edit';
  const Y = ctx.thisYear_(), Y0 = String(+Y - 1);
  // 统一权限（系统代码 awards）+ 应用中心的学生资料
  ctx.__central = [['邮箱', '姓名', '状态', '备注', 'portal', 'awards'], [T, '测试老师', '使用中', '', '', '联课处老师'], [B, '测试主任', '使用中', '', '', '联课处'],
    [DIS, '测试训导', '使用中', '', '', '训导处'], [ADM, '测试管理员', '使用中', '', '', '管理员']];
  const stu = [['年份', '学号', '姓名', '英文姓名', '班级', '更新时间']];
  for (let i = 1; i <= 70; i++) { const sid = 'A1' + String(i).padStart(4, '0'); stu.push([Y, sid, '测试' + i, 'Test ' + i, 'J1A', ''], [Y0, sid.slice(1), '测试' + i, '', 'P6', '']); }
  stu.push([Y0, 'A09999', '测试毕业', '', 'S3', '']);   // 只在去年的名单 = 可能已毕业或退学
  const book = { '设定': [['项目', '值', '说明'], ['学生资料试算表', 'https://docs.google.com/spreadsheets/d/' + SID + '/edit', ''], ['学生资料更新时间', 'v1', '']] };
  book['学会'] = [['代码', '学会名称', '组别', '状态', '英文名称'], ['A01', '测试学会甲', '学术', '使用中', ''], ['B02', '测试学会乙', '体育', '使用中', ''], ['C03', '测试学会停', '艺术', '停用', '']];
  ctx.__books[CID] = book; ctx.__books[SID] = { '学生': stu };
  ok('接上：系统账号填统一权限试算表', as(OWNER, () => ctx.setSave({ settings: Object.assign({}, ctx.readSettings_(ss), { '统一权限试算表': URL_ }) })).ok);
  CACHE.clear();
  const ids = n => Array.from({ length: n }, (_, i) => 'A1' + String(i + 1).padStart(4, '0'));
  const recs = () => ctx.tbl_(ss, 'recs').list, awards = () => ctx.tbl_(ss, 'awards').list;

  // ---- 学籍：从应用中心抄 ----
  throws('学籍：老师不能按立即更新', () => as(T, () => ctx.stuSyncNow()), /管理员/);
  let r = as(ADM, () => ctx.stuSyncNow());
  ok('学籍：从应用中心抄一份（eSchool 的 10001 统一成 A10001）', r.ok && r.rows === 141 && ctx.tbl_(ss, 'roster').list.filter(x => x['年份'] === Y0 && x['学号'] === 'A10001').length === 1, r);
  ok('学籍：再按一次内容一样就不写', as(ADM, () => ctx.stuSyncNow()).changed === false);
  ok('学籍：学号存文字', ctx.tbl_(ss, 'roster').list.every(x => typeof x['学号'] === 'string'));

  // ---- 纯计算 ----
  ok('比对：「集体项目 - 殿军」=「集体项目 -殿军」（全角半角、大小写、空格）', ctx.normKey_('集体项目 - 殿军') === ctx.normKey_('集体项目 -殿军') && ctx.normKey_('ＡＢＣ　x') === ctx.normKey_('abcX'));
  ok('学号：一次贴上（空格、换行、逗号、全角）', ctx.splitIds_('10001, a10002\nＡ１０００３、A10004').join() === 'A10001,A10002,A10003,A10004');
  ok('日期：存 yyyy-MM-dd，显示 dd.MM.yyyy；无效日期认得出', ctx.dateIn_('05.01.2027') === '2027-01-05' && ctx.dmy_('2027-01-05') === '05.01.2027' && ctx.dateIn_('2027-02-30') === '' && ctx.dateIn_('abc') === '');
  const tab = ctx.rewardRows_(ctx.tbl_(ss, 'rewards').list);
  const rf = (lv, rk, y) => ctx.rewardFor_(tab, y || '2027', lv, rk);
  ok('对照表（开发方向第 5 节）：全国B 第2名 = 小功2个', ctx.rewardText_(rf('全国B', '第2名')) === '小功2个');
  ok('对照表：国际 / 全国A 第1名 = 大功2个；州级 第3名 = 小功1个；区域 优胜奖 = 无', ctx.rewardText_(rf('国际', '第1名')) === '大功2个' && ctx.rewardText_(rf('全国A', '第1名')) === '大功2个' && ctx.rewardText_(rf('州级', '第3名')) === '小功1个' && ctx.rewardText_(rf('区域', '优胜奖')) === '无');
  ok('对照表：没有的组合不猜 → 待主任决定', rf('全国B', ctx.RANK_OTHER).pending && rf('全国B', '第5名').pending && rf('全国B', '第2名', '2025').pending);
  ok('对照表：级别「不批准」→ 不给奖励', rf(ctx.LEVEL_NO, '第1名').no === true);
  ok('对照表：按比赛年份用最新生效的一版', ctx.rewardFor_(ctx.rewardRows_([{ '生效年份': '2027', '级别': '州级', '名次类别': '第1名', '大功': 1 }, { '生效年份': '2030', '级别': '州级', '名次类别': '第1名', '小功': 3 }]), '2031', '州级', '第1名').b === 3);
  ok('奖状文字疑似两个奖', ctx.looksTwoAwards_('金奖、第一名') && !ctx.looksTwoAwards_('优胜奖'));

  // ---- 赛事 ----
  // 「主任」改名「联课处」（维护者定 2027-01-02）
  const can = role => ['enter', 'approve', 'discipline'].filter(k => ctx.CAN[k].includes(role)).join();
  ok('角色：联课处可以登记、审批；联课处老师只能登记', can('联课处') === 'enter,approve' && can('联课处老师') === 'enter', [can('联课处'), can('联课处老师')]);
  ctx.__central.push(['old@test.tjhs', '测试旧角色', '使用中', '', '', '主任']); CACHE.clear();
  ok('角色：旧的「主任」不再有效', ctx.whoIs_(ss, 'old@test.tjhs').role === '' && !ctx.APP_ROLES.includes('主任'));
  throws('角色：旧的「主任」不能审批', () => as('old@test.tjhs', () => ctx.dirQueue()), /只有联课处/);
  ctx.__central.pop(); CACHE.clear();

  throws('权限：训导处不能登记', () => as(DIS, () => ctx.evtSearch('')), /只有联课处、联课处老师/);
  r = as(T, () => ctx.evtCreate({ zh: '全国测试数学比赛', en: 'National Test Maths' }));
  ok('赛事：新增', r.ok && /^E\d{4}$/.test(r.id), r);
  const E1 = r.id;
  ok('赛事：名字一样挡下', !as(T, () => ctx.evtCreate({ zh: ' 全国测试数学比赛 ' })).ok);
  r = as(T, () => ctx.evtCreate({ zh: '2027年第3届全国测试数学竞赛' }));
  ok('赛事：相似要填说明（不自动合并）', !r.ok && r.missing.length === 1 && r.missing[0].key === 'similar', r);
  ok('赛事：填了说明可以继续', as(T, () => ctx.evtCreate({ zh: '全国测试数学竞赛', explain: { similar: '主办单位不同' } })).ok);
  ok('赛事：搜索中文名 / 英文名都找得到', as(T, () => ctx.evtSearch('maths')).list[0].id === E1 && as(T, () => ctx.evtSearch('测试数学比赛')).list[0].id === E1);

  // ---- 比赛 ----
  r = as(T, () => ctx.compCreate({ eventId: E1, host: '测试主办单位', year: Y, session: '12', date: Y + '-03-10' }));
  ok('比赛：新增；全名 = 年份 + 届数 + 赛事名', r.ok && ctx.tbl_(ss, 'comps').list.find(c => c['比赛ID'] === r.id)['全名'] === Y + '年第12届全国测试数学比赛', r);
  const C1 = r.id;
  ok('比赛：届数存文字', ctx.tbl_(ss, 'comps').list.find(c => c['比赛ID'] === C1)['届数'] === '12');
  ok('比赛：同一届不能建两次', !as(T, () => ctx.compCreate({ eventId: E1, host: '测试主办单位', year: Y, session: '12', date: Y + '-03-10' })).ok);
  ok('比赛：日期无效挡下', /不对/.test(as(T, () => ctx.compCreate({ eventId: E1, host: '测试主办单位', year: Y, session: '13', date: Y + '-02-31' })).errors.join()));
  r = as(T, () => ctx.compCreate({ eventId: E1, host: '测试主办单位', year: Y0, session: '11', date: Y0 + '-03-10' }));
  ok('比赛：年份不是今年 → 要填说明', !r.ok && r.missing[0].key === 'year', r);
  ok('比赛：补记往年，填了说明可以继续', as(T, () => ctx.compCreate({ eventId: E1, host: '测试主办单位', year: Y0, session: '11', date: Y0 + '-03-10', explain: { year: '补记往年' } })).ok);
  ok('比赛：主办方必填', /主办方不能空白/.test(as(T, () => ctx.compCreate({ eventId: E1, year: Y, session: '20', date: Y + '-03-10' })).errors.join()));
  ok('比赛：主办方存在比赛上', ctx.tbl_(ss, 'comps').list.find(c => c['比赛ID'] === C1)['主办方'] === '测试主办单位');
  const sg = as(T, () => ctx.evtSearch('测试数学比赛')).list[0].suggest;
  ok('比赛：建议「上一届 + 1」，年份建议今年（连续新增也不会自动递增）', sg.session === '13' && sg.year === Y, sg);

  // ---- 编辑赛事 ----
  let eh = as(T, () => ctx.evtSearch('测试数学比赛')).list.find(x => x.id === E1);
  const upd = (o) => as(T, () => ctx.evtUpdate(Object.assign({ id: E1, token: eh.token, zh: eh.zh, en: eh.en, alias: eh.alias, type: eh.type }, o)));
  ok('编辑赛事：和别的赛事名字一样 → 挡下', /已经有这个赛事/.test(upd({ zh: '全国测试数学竞赛' }).errors.join()));
  ok('编辑赛事：只改别名，不用填相似说明（不和自己比）', upd({ alias: '测试数赛' }).ok);
  ok('编辑赛事：用旧的识别码 → 挡下（别人刚改过）', !upd({ type: '学术' }).ok);
  eh = as(T, () => ctx.evtSearch('测试数学比赛')).list.find(x => x.id === E1);
  r = upd({ zh: '全国测试数学比赛（新名）', explain: { similar: '同一个赛事改名' } });
  ok('编辑赛事：改中文名 → 每一届比赛的全名跟着改，有修改记录', r.ok && r.renamed === 2 && ctx.tbl_(ss, 'comps').list.find(c => c['比赛ID'] === C1)['全名'] === Y + '年第12届全国测试数学比赛（新名）' && ss.getSheetByName('修改记录').rows().some(x => x[2] === '比赛全名跟着改'), r);
  eh = as(T, () => ctx.evtSearch('全国测试数学比赛（新名）')).list.find(x => x.id === E1);
  ok('编辑赛事：改回原名', upd({ zh: '全国测试数学比赛', explain: { similar: '改回' } }).ok && ctx.tbl_(ss, 'comps').list.find(c => c['比赛ID'] === C1)['全名'] === Y + '年第12届全国测试数学比赛');
  // 作废赛事（= 删除，不真的删）
  const EX = as(T, () => ctx.evtCreate({ zh: '测试登记错的赛事' })).id;
  const CX = as(T, () => ctx.compCreate({ eventId: EX, host: '测试', year: Y, session: '', date: Y + '-05-01' })).id;
  let ex = as(T, () => ctx.evtSearch('测试登记错的赛事')).list.find(x => x.id === EX);
  ok('作废赛事：要写原因', !as(T, () => ctx.evtVoid({ id: EX, token: ex.token, why: '' })).ok);
  r = as(T, () => ctx.evtVoid({ id: EX, token: ex.token, why: '登记错' }));
  ok('作废赛事：标「作废」不删除；搜索不到；它的比赛（没有学生）不再列在记录页', r.ok && ctx.tbl_(ss, 'events').list.find(x => x['赛事ID'] === EX)['状态'] === '作废' && !as(T, () => ctx.evtSearch('测试登记错的赛事')).list.some(x => x.id === EX) && !as(T, () => ctx.compList({})).list.some(c => c.id === CX), r);
  ok('作废赛事：同名可以重新新增', as(T, () => ctx.evtCreate({ zh: '测试登记错的赛事' })).ok);
  throws('编辑赛事：训导处不能改', () => as(DIS, () => ctx.evtUpdate({ id: E1 })), /只有联课处、联课处老师/);

  // ---- 申请（一张申请表：个人 / 联课团体）----
  const appSave = (u, p) => as(u, () => ctx.appSave(p));
  const AP = (o) => Object.assign({ '申请类型': '联课团体', '学会代码': 'a01', '接收日期': '10.03.' + Y, '是否颁奖': true }, o);
  ok('学会：从应用中心读（停用的不列）', (l => l.length === 2 && l[0].code === 'A01' && l[0].name === '测试学会甲')(ctx.clubs_(ss)));
  ok('申请：要选类型', /请选/.test(appSave(T, { compId: C1, f: AP({ '申请类型': '' }) }).errors.join()));
  ok('申请：联课团体不在学会名单 → 挡下', /不在应用中心的学会名单/.test(appSave(T, { compId: C1, f: AP({ '学会代码': 'C03' }) }).errors.join()));
  ok('申请：接收日期不对 → 挡下', /接收日期/.test(appSave(T, { compId: C1, f: AP({ '接收日期': '32.01.2027' }) }).errors.join()));
  ok('申请：PPT 链接要 https', /https/.test(appSave(T, { compId: C1, f: AP({ 'PPT链接': 'javascript:alert(1)' }) }).errors.join()));
  ok('申请：个人申请学号不存在 → 挡下', /不存在/.test(appSave(T, { compId: C1, f: { '申请类型': '个人', '学号': 'A99999', '接收日期': Y + '-03-10' } }).errors.join()));
  ok('照申请表登记：先填学号（还没选比赛）→ 用今年的名单显示姓名班级', (x => x.ok && x.year === Y && x.list[0].name === '测试1' && x.list[0].cls === 'J1A')(as(T, () => ctx.stuPreview({ text: '10001' }))));
  ok('照申请表登记：表格选项（类型、学会、今天）', (x => x.kinds.join() === '个人,联课团体' && x.clubs.length === 2 && /^\d{4}-\d\d-\d\d$/.test(x.today))(as(T, () => ctx.enterInit())));
  throws('照申请表登记：训导处不能用', () => as(DIS, () => ctx.enterInit()), /只有联课处、联课处老师/);
  r = appSave(T, { compId: C1, f: AP() });
  const P1 = r.appId, apps = () => ctx.tbl_(ss, 'apps').list;
  ok('申请：新增联课团体申请；学会名称存快照，接收者 = 登入的人，日期存 yyyy-MM-dd', r.ok && /^P\d{4}-\d{4}$/.test(P1) && (x => x['学会代码'] === 'A01' && x['学会名称'] === '测试学会甲' && x['接收者'] === T && x['接收日期'] === Y + '-03-10')(apps().find(x => x['申请ID'] === P1)), r);
  const pa = r.view.apps.find(x => x.id === P1);
  ok('申请：没交的附件列出来（申请表、团体名单、PPT），不挡', pa.missing.join() === '申请表,团体名单,PPT / Canva');
  r = appSave(T, { compId: C1, appId: P1, token: pa.token, f: AP({ '申请类型': '个人', '学会代码': 'B02', 'PPT链接': 'https://www.canva.com/design/test', 'PPT': true }) });
  ok('申请：类型、学会建立后不能改；PPT 链接算交了 PPT', r.ok && (x => x['申请类型'] === '联课团体' && x['学会代码'] === 'A01' && x['PPT链接'] && x['PPT'] === '是')(apps().find(x => x['申请ID'] === P1)) && r.view.apps.find(x => x.id === P1).missing.join() === '申请表,团体名单', r);
  ok('申请：用旧的识别码保存 → 挡下', !appSave(T, { compId: C1, appId: P1, token: pa.token, f: AP() }).ok);
  throws('申请：训导处不能登记', () => appSave(DIS, { compId: C1, f: AP() }), /只有联课处、联课处老师/);

  // ---- 奖项 + 学生 ----
  const F = (o) => Object.assign({ '个人团体': '个人', '组别项目': '初中组', '名次类别': '第1名', '奖状原文': '金奖', '奖状数': 1, '奖杯数': 0, '奖牌数': 1 }, o);
  const save = (u, p) => as(u, () => ctx.awardSave(Object.assign({ compId: C1, appId: P1 }, p)));
  ok('奖项：要属于一份申请', /申请/.test(as(T, () => ctx.awardSave({ compId: C1, f: F(), ids: 'A10001' })).errors.join()));
  ok('检查：学号不存在 → 挡下', /学号 A99999 不存在/.test(save(T, { f: F(), ids: 'A99999' }).errors.join()));
  ok('检查：必填空白 → 挡下', /组别项目不能空白/.test(save(T, { f: F({ '组别项目': ' ' }), ids: 'A10001' }).errors.join()));
  ok('检查：同一个学号贴两次 → 挡下', /贴了两次/.test(save(T, { f: F(), ids: 'A10001 10001' }).errors.join()));
  r = save(T, { f: F({ '组别项目': '初中组 · 个人赛' }), ids: 'A10001' });
  ok('保存：检查通过自动变「待审批」（没有送审按钮）', r.ok && recs().find(x => x['学号'] === 'A10001')['状态'] === '待审批', r);
  r = save(T, { f: F({ '组别项目': '初中组 · 速算' }), ids: 'A10001' });
  ok('验收：同一学生同场两个金奖 → 两笔', r.ok && recs().filter(x => x['学号'] === 'A10001' && x['比赛ID'] === C1).length === 2, r);
  ok('保存：姓名、班级存固定值（比赛那一年的）', recs().find(x => x['学号'] === 'A10001')['班级'] === 'J1A' && recs().find(x => x['学号'] === 'A10001')['姓名'] === '测试1');
  r = save(T, { f: F({ '组别项目': '初中组 · 速算', '名次类别': '第2名', '奖状原文': '银奖' }), ids: 'A10001' });
  ok('检查：同学生同项目不同名次 → 要填说明', !r.ok && r.missing.some(w => w.key === 'rank|A10001'), r);
  r = save(T, { f: F({ '个人团体': '团体', '组别项目': '集体项目 - 殿军', '名次类别': '第4名', '奖状原文': '殿军' }), ids: 'A10002' });
  ok('保存：团体奖', r.ok, r);
  r = save(T, { f: F({ '个人团体': '团体', '组别项目': '集体项目 -殿军', '名次类别': '第4名', '奖状原文': '殿军' }), ids: 'A10002' });
  ok('验收：「集体项目 - 殿军」和「集体项目 -殿军」→ 判定为重复', !r.ok && /不能重复/.test(r.errors.join()), r);
  r = save(T, { f: F({ '组别项目': '高中组', '奖状原文': '金奖、第一名' }), ids: 'A09999' });
  ok('检查：疑似两个奖、不在今年名单（可能已毕业）→ 要填说明', !r.ok && r.missing.some(w => w.key === 'two') && r.missing.some(w => w.key === 'left|A09999'), r);
  r = save(T, { f: F({ '组别项目': '高中组', '奖状原文': '金奖、第一名' }), ids: 'A09999', explain: { two: '同一个奖', 'left|A09999': '比赛时还在校' } });
  ok('检查：填了说明可以保存，警告和说明存在记录上；班级用最近一年的', r.ok && (x => x['警告'].includes('好像包含两个奖') && x['说明'].includes('比赛时还在校') && x['班级'] === 'S3')(recs().find(x => x['学号'] === 'A09999')), r);

  r = save(T, { f: F({ '个人团体': '团体', '组别项目': '合唱', '名次类别': '第2名', '奖状原文': '银奖', '奖杯数': 1, '是否共享': true }), ids: ids(56).join(' ') });
  const team = r.awardId;
  ok('验收：一次贴 56 个学号 → 56 笔', r.ok && r.added === 56 && recs().filter(x => x['奖项ID'] === team).length === 56, r);
  ok('验收：奖杯数量只算一次（数量在奖项，不在学生）', awards().filter(a => a['奖项ID'] === team).length === 1 && awards().filter(a => a['比赛ID'] === C1).reduce((s, a) => s + (+a['奖杯数'] || 0), 0) === 1 && !ctx.APP_SHEETS.recs.head.includes('奖杯数'));
  ok('保存：编号不重复', new Set(recs().map(x => x['记录ID'])).size === recs().length);

  // ---- 联课处 ----
  throws('验收：老师账号直接调用审批函数 → 被拒绝', () => as(T, () => ctx.dirApprove({ compId: C1 })), /只有联课处/);
  throws('权限：训导处也不能审批', () => as(DIS, () => ctx.dirQueue()), /只有联课处/);
  let q = as(B, () => ctx.dirQueue());
  ok('联课处：以比赛为单位列出；有异常的置顶', q.list[0].id === C1 && q.list[0].flagged >= 1, q);
  let v = as(B, () => ctx.dirComp({ compId: C1, level: '全国B' }));
  const all = () => v.awards.reduce((a, g) => a.concat(g.recs), []);
  const tm = v.awards.find(a => a.id === team);
  ok('验收：全国B 第2名 → 建议小功2个', tm.recs.every(x => x.sugText === '小功2个'));
  ok('联课处：异常置顶（有警告的奖项排最前）', v.awards[0].flagged > 0);
  const items = () => all().filter(x => x.status === '待审批').map(x => ({ id: x.id }));
  r = as(B, () => ctx.dirApprove({ compId: C1, level: '全国B', token: v.token, items: items().map(it => it.id === tm.recs[0].id ? { id: it.id, fin: { a: 1, b: 0, c: 0 } } : it) }));
  ok('验收：联课处改成大功1个时必须填原因', !r.ok && /必填例外原因/.test(r.errors.join()), r);
  ok('整批：有一项不对整批不写', recs().every(x => x['状态'] !== '已批准'));
  const tokenOld = v.token;
  r = as(B, () => ctx.dirApprove({ compId: C1, level: '全国B', token: v.token, items: items().map(it => it.id === tm.recs[0].id ? { id: it.id, fin: { a: 1, b: 0, c: 0 }, why: '表现特别突出' } : it) }));
  ok('联课处：整场批准', r.ok && r.approved === all().filter(x => x.status === '待审批').length, r);
  const one = recs().find(x => x['记录ID'] === tm.recs[0].id), two = recs().find(x => x['记录ID'] === tm.recs[1].id);
  ok('联课处：例外的核准大功1个 + 原因；其他照建议小功2个', one['核准大功'] === '1' && one['例外原因'] === '表现特别突出' && two['核准小功'] === '2' && two['审批人'] === B);
  ok('验收：两个金奖各大功1个', recs().filter(x => x['学号'] === 'A10001' && x['比赛ID'] === C1).every(x => x['核准大功'] === '1' && x['状态'] === '已批准'));
  ok('验收：连按两次批准 → 第二次挡下（不会重复审批）', !as(B, () => ctx.dirApprove({ compId: C1, level: '全国B', token: tokenOld, items: [] })).ok);
  ok('联课处：级别存在比赛上（审批人、时间）', (c => c['级别'] === '全国B' && c['级别审批人'] === B && c['级别时间'])(ctx.tbl_(ss, 'comps').list.find(c => c['比赛ID'] === C1)));

  // ---- 批准后 ----
  const awOf = (v0) => v0.apps.reduce((a, x) => a.concat(x.awards), []);
  const ta = awOf(as(T, () => ctx.compGet(C1))).find(a => a.id === team);
  r = save(T, { awardId: team, token: ta.token, f: F({ '个人团体': '团体', '组别项目': '合唱', '名次类别': '第1名', '奖状原文': '银奖', '奖杯数': 1 }) });
  ok('锁住：已批准后名次不能改', !r.ok && /不能再改/.test(r.errors.join()), r);
  r = save(T, { awardId: team, token: ta.token, f: F({ '个人团体': '团体', '组别项目': '合唱', '名次类别': '第2名', '奖状原文': '银奖', '奖杯数': 2 }) });
  ok('锁住：数量仍可更新', r.ok && awards().find(a => a['奖项ID'] === team)['奖杯数'] === '2', r);
  const pb = as(T, () => ctx.compGet(C1)).apps.find(x => x.id === P1);
  ok('锁住：申请已经有学生批准', pb.locked);
  r = appSave(T, { compId: C1, appId: P1, token: pb.token, f: AP({ 'Sites': true, 'PPT': true, 'PPT链接': 'https://www.canva.com/design/test' }) });
  ok('锁住：批准后申请的颁奖、周会、PPT、Sites 仍可更新', r.ok && apps().find(x => x['申请ID'] === P1)['Sites'] === '是', r);
  ok('锁住：有学生批准的申请不能整份作废', !as(T, () => ctx.appVoid({ appId: P1, token: as(T, () => ctx.compGet(C1)).apps.find(x => x.id === P1).token, why: 'x' })).ok);
  ok('锁住：已批准不能作废', !as(T, () => ctx.recVoid({ awardId: team, token: awOf(as(T, () => ctx.compGet(C1))).find(a => a.id === team).token, ids: [recs().find(x => x['奖项ID'] === team)['记录ID']], why: 'x' })).ok);

  // 对照表改了：已批准的不变
  const rw = as(ADM, () => ctx.tabLoad('rewards'));
  throws('对照表：老师不能改', () => as(T, () => ctx.tabSave({ kind: 'rewards', edits: [] })), /管理员/);
  const row = rw.rows.find(x => x.key === '2026|全国B|第2名');
  r = as(ADM, () => ctx.tabSave({ kind: 'rewards', edits: [{ key: row.key, token: row.token, vals: Object.assign({}, row.vals, { '小功': 'x' }) }] }));
  ok('对照表：格式错整批不写', !r.ok, r);
  r = as(ADM, () => ctx.tabSave({ kind: 'rewards', edits: [{ key: row.key, token: row.token, vals: Object.assign({}, row.vals, { '小功': '3' }) }] }));
  ok('对照表：保存，有修改记录（改前 → 改后）', r.ok && ss.getSheetByName('修改记录').rows().some(x => x[2] === '改奖励对照表' && /小功：2 → 3/.test(x[3])), r);
  ok('验收：修改奖励对照表后，已批准的奖励不变', recs().find(x => x['记录ID'] === tm.recs[1].id)['核准小功'] === '2');
  ok('对照表：别人刚改过 → 挡下', !as(ADM, () => ctx.tabSave({ kind: 'rewards', edits: [{ key: row.key, token: row.token, vals: row.vals }] })).ok);

  // 学籍更新：旧记录的班级不变
  stu.forEach(x => { if (x[0] === Y && x[1] === 'A10001') x[4] = 'J2B'; });
  book['设定'][2][1] = 'v2';
  r = as(ADM, () => ctx.stuSyncNow());
  ok('验收：更新学籍班级后，旧记录的班级不变', r.ok && r.changed && ctx.tbl_(ss, 'roster').list.find(x => x['年份'] === Y && x['学号'] === 'A10001')['班级'] === 'J2B' && recs().find(x => x['学号'] === 'A10001')['班级'] === 'J1A');

  // 补加奖项：沿用已定级别，但仍要批准
  r = save(T, { f: F({ '组别项目': '小学组', '名次类别': '第3名', '奖状原文': '铜奖' }), ids: 'A10060' });
  ok('补加：已批准的比赛加新奖项 → 待审批，建议奖励按已定级别', r.ok && (x => x['状态'] === '待审批' && x['建议小功'] === '1')(recs().find(x => x['学号'] === 'A10060' && x['比赛ID'] === C1)), r);
  v = as(B, () => ctx.dirComp({ compId: C1, level: '州级' }));
  ok('验收：同一场比赛的所有得奖者级别必定相同（已批准后不能换级别）', v.fixed && v.level === '全国B');
  r = as(B, () => ctx.dirApprove({ compId: C1, level: '州级', token: v.token, items: items() }));
  ok('验收：硬送另一个级别也挡下', !r.ok && /级别不能再改/.test(r.errors.join()), r);

  // 退回 → 草稿 → 老师改好保存 → 自动回到待审批
  r = as(B, () => ctx.dirReturn({ compId: C1, token: v.token, why: '' }));
  ok('退回：必填原因', !r.ok);
  r = as(B, () => ctx.dirReturn({ compId: C1, token: v.token, why: '请附奖状照片' }));
  const back = recs().find(x => x['学号'] === 'A10060' && x['比赛ID'] === C1);
  ok('退回：回到草稿，写原因', r.ok && back['状态'] === '草稿' && back['退回原因'] === '请附奖状照片', r);
  ok('退回：老师「只看被退回的」看得到', as(T, () => ctx.compList({ back: true })).list.some(c => c.id === C1));
  const ba = awOf(as(T, () => ctx.compGet(C1))).find(a => a.id === back['奖项ID']);
  ok('退回：被退回的奖项排在最前', awOf(as(T, () => ctx.compGet(C1)))[0].id === ba.id);
  r = save(T, { awardId: ba.id, token: ba.token, f: F({ '组别项目': '小学组', '名次类别': '第3名', '奖状原文': '铜奖' }) });
  ok('退回：改好保存 → 自动回到待审批', r.ok && r.back === 1 && recs().find(x => x['记录ID'] === back['记录ID'])['状态'] === '待审批', r);
  ok('别人改过：用旧的识别码保存 → 挡下', !save(T, { awardId: ba.id, token: ba.token, f: F({ '组别项目': '小学组', '名次类别': '第3名', '奖状原文': '铜奖' }) }).ok);

  // 待主任决定：名次「其他」
  r = save(T, { f: F({ '组别项目': '特别奖', '名次类别': ctx.RANK_OTHER, '奖状原文': 'Best Entry' }), ids: 'A10061' });
  v = as(B, () => ctx.dirComp({ compId: C1 }));
  const oth = all().find(x => x.sid === 'A10061') || { flags: [] };
  ok('待主任决定：标异常、没有建议奖励', r.ok && oth.sugPending && oth.flags.some(f => /其他/.test(f)), oth);
  r = as(B, () => ctx.dirApprove({ compId: C1, level: '全国B', token: v.token, items: items() }));
  ok('待主任决定：不填奖励不能批准', !r.ok && /请填奖励/.test(r.errors.join()), r);
  r = as(B, () => ctx.dirApprove({ compId: C1, level: '全国B', token: v.token, items: items().map(it => it.id === oth.id ? { id: it.id, fin: { a: 0, b: 0, c: 1 } } : it) }));
  ok('待主任决定：填了奖励也要写原因', !r.ok && /例外原因/.test(r.errors.join()), r);
  r = as(B, () => ctx.dirApprove({ compId: C1, level: '全国B', token: v.token, items: items().map(it => it.id === oth.id ? { id: it.id, no: true } : it) }));
  ok('不给奖励：要写原因', !r.ok && /不给奖励要写原因/.test(r.errors.join()), r);
  r = as(B, () => ctx.dirApprove({ compId: C1, level: '全国B', token: v.token, items: items().map(it => it.id === oth.id ? { id: it.id, fin: { a: 0, b: 0, c: 1 }, why: 'Best Entry 暂按优点1个' } : it) }));
  ok('待主任决定：填奖励 + 原因 → 批准', r.ok && recs().find(x => x['记录ID'] === oth.id)['核准优点'] === '1', r);

  // 级别「不批准」
  const C2 = as(T, () => ctx.compCreate({ eventId: E1, host: '测试主办单位', year: Y, session: '14', date: Y + '-08-01' })).id;
  const P2 = appSave(T, { compId: C2, f: { '申请类型': '个人', '学号': '10010', '接收日期': Y + '-08-02' } });
  ok('个人申请：学号统一成 A10010，姓名班级存快照', P2.ok && (x => x['学号'] === 'A10010' && x['姓名'] === '测试10' && x['班级'] === 'J1A')(apps().find(x => x['申请ID'] === P2.appId)), P2);
  r = as(T, () => ctx.awardSave({ compId: C2, appId: P2.appId, f: F({ '个人团体': '团体' }), ids: 'A10011 A10012' }));
  ok('个人申请：奖项一定是「个人」，学生自动 = 申请的学生（贴的学号不算）', r.ok && (x => x['个人团体'] === '个人')(awards().find(a => a['奖项ID'] === r.awardId)) && recs().filter(x => x['奖项ID'] === r.awardId).map(x => x['学号']).join() === 'A10010', r);
  ok('个人申请：只要申请表（没交 → 未交）', as(T, () => ctx.compGet(C2)).apps[0].missing.join() === '申请表');
  v = as(B, () => ctx.dirComp({ compId: C2, level: ctx.LEVEL_NO }));
  ok('不批准：没写原因挡下', !as(B, () => ctx.dirApprove({ compId: C2, level: ctx.LEVEL_NO, token: v.token, items: items() })).ok);
  r = as(B, () => ctx.dirApprove({ compId: C2, level: ctx.LEVEL_NO, token: v.token, levelWhy: '非正式比赛', items: items() }));
  ok('不批准：整场变「不给奖励」，原因写在记录上', r.ok && r.noReward === 1 && (x => x['状态'] === '不给奖励' && x['例外原因'] === '非正式比赛' && x['核准大功'] === '0')(recs().find(x => x['比赛ID'] === C2)), r);

  // 作废（不删除）
  r = save(T, { f: F({ '组别项目': '作废测试' }), ids: 'A10020 A10021' });
  ok('检查：选了「个人」却有两位学生 → 要填说明', !r.ok && r.missing.some(w => w.key === 'solo'), r);
  r = save(T, { f: F({ '个人团体': '团体', '组别项目': '作废测试' }), ids: 'A10020 A10021' });
  let wa = awOf(as(T, () => ctx.compGet(C1))).find(a => a.id === r.awardId);
  ok('作废：要写原因', !as(T, () => ctx.recVoid({ awardId: wa.id, token: wa.token, ids: [wa.recs[0].id], why: '' })).ok);
  r = as(T, () => ctx.recVoid({ awardId: wa.id, token: wa.token, ids: wa.recs.map(x => x.id), why: '登记错比赛' }));
  ok('作废：标「作废」不删除；全部作废 → 奖项也作废', r.ok && recs().filter(x => x['奖项ID'] === wa.id).length === 2 && recs().filter(x => x['奖项ID'] === wa.id).every(x => x['状态'] === '作废') && awards().find(a => a['奖项ID'] === wa.id)['状态'] === '作废', r);
  ok('作废：作废的不算重复，可以重新登记', save(T, { f: F({ '组别项目': '作废测试' }), ids: 'A10020' }).ok);

  ok('作废赛事：已经有得奖学生的不能作废', /不能作废/.test((as(T, () => ctx.evtVoid({ id: E1, token: as(T, () => ctx.evtSearch('测试数学比赛')).list.find(x => x.id === E1).token, why: 'x' })).errors || []).join()));
  // 一页登记：申请 + 赛事 + 这一届 + 奖项一次保存，整批写或整批不写
  const nEv = () => ctx.tbl_(ss, 'events').list.length, nRec = () => recs().length, nApp = () => apps().length;
  const QA = (o) => Object.assign({ app: { '申请类型': '联课团体', '学会代码': 'A01', '接收日期': Y + '-06-01' }, event: { zh: '测试一页登记赛事', en: 'Test One Page' },
    comp: { year: Y, session: '1', date: Y + '-05-20', host: '测试主办' },
    awards: [{ f: F({ '个人团体': '团体', '组别项目': '合唱', '名次类别': '第1名', '奖状原文': '冠军' }), ids: 'A10040 A10041' }, { f: F({ '个人团体': '个人', '组别项目': '独唱', '名次类别': '第2名', '奖状原文': '亚军' }), ids: 'A10042' }] }, o);
  let before = [nEv(), nRec(), nApp()];
  r = as(T, () => ctx.quickSave(QA({ awards: [{ f: F({ '个人团体': '团体', '组别项目': '合唱' }), ids: 'A10040 A99999' }] })));
  ok('一页登记：有一项不对（学号不存在）→ 全部不写（赛事、比赛、申请都没有）', !r.ok && /奖项 1：学号 A99999 不存在/.test(r.errors.join()) && nEv() === before[0] && nRec() === before[1] && nApp() === before[2], r);
  r = as(T, () => ctx.quickSave(QA({ awards: [{ f: F({ '个人团体': '团体', '组别项目': '合唱' }), ids: 'A10040' }, { f: F({ '个人团体': '团体', '组别项目': ' 合唱 ' }), ids: 'A10040' }] })));
  ok('一页登记：同一次的两个奖项也互相比对重复', !r.ok && /奖项 2：.*不能重复/.test(r.errors.join()), r);
  r = as(T, () => ctx.quickSave(QA({ comp: { year: Y0, session: '1', date: Y0 + '-05-20', host: '测试主办' } })));
  ok('一页登记：警告用前缀分开（比赛年份 → comp:year）', !r.ok && r.missing.some(w => w.key === 'comp:year'), r);
  r = as(T, () => ctx.quickSave(QA()));
  const qa = r.ok && apps().find(x => x['申请ID'] === r.appId);
  ok('一页登记：新赛事 + 新的一届 + 申请 + 两个奖项一次存好，学生待审批', r.ok && r.added === 3 && nEv() === before[0] + 1 && qa['比赛ID'] === r.compId &&
    recs().filter(x => x['比赛ID'] === r.compId).length === 3 && recs().filter(x => x['比赛ID'] === r.compId).every(x => x['状态'] === '待审批') &&
    ctx.tbl_(ss, 'comps').list.find(c => c['比赛ID'] === r.compId)['全名'] === Y + '年第1届测试一页登记赛事', r);
  r = as(T, () => ctx.quickSave(QA({ app: { '申请类型': '个人', '学号': 'A10043', '接收日期': Y + '-06-02' }, event: { id: E1 }, comp: { id: C2 },
    awards: [{ f: F({ '组别项目': '一页个人', '名次类别': '第3名', '奖状原文': '季军' }) }, { f: F({ '组别项目': '一页个人二', '名次类别': '第1名' }) }] })));
  ok('一页登记：选现有赛事和那一届；个人申请两个奖，学生自动 = 申请的学生', r.ok && r.compId === C2 && recs().filter(x => x['比赛ID'] === C2 && x['学号'] === 'A10043').length === 2, r);
  ok('一页登记：选的那一届不属于选的赛事 → 挡下', !as(T, () => ctx.quickSave(QA({ event: { id: EX }, comp: { id: C2 } }))).ok);
  throws('一页登记：训导处不能用', () => as(DIS, () => ctx.quickSave(QA())), /只有联课处、联课处老师/);

  // 作废整份申请（还没批准的）
  const P3 = appSave(T, { compId: C1, f: AP({ '学会代码': 'B02' }) }).appId;
  r = save(T, { appId: P3, f: F({ '个人团体': '团体', '组别项目': '整份作废测试' }), ids: 'A10065 A10066' });
  let p3 = as(T, () => ctx.compGet(C1)).apps.find(x => x.id === P3);
  ok('作废申请：要写原因', !as(T, () => ctx.appVoid({ appId: P3, token: p3.token, why: '' })).ok);
  r = as(T, () => ctx.appVoid({ appId: P3, token: p3.token, why: '重复登记' }));
  ok('作废申请：申请、奖项、学生都标「作废」，不删除', r.ok && apps().find(x => x['申请ID'] === P3)['状态'] === '作废' && recs().filter(x => x['学号'] === 'A10065').length === 1 && recs().filter(x => x['学号'] === 'A10065').every(x => x['状态'] === '作废') && awards().filter(a => a['申请ID'] === P3).every(a => a['状态'] === '作废'), r);
  ok('作废申请：不能再加奖项', !save(T, { appId: P3, f: F({ '个人团体': '团体', '组别项目': '再加' }), ids: 'A10067' }).ok);

  // 附件（奖状照片、申请表、名单、PPT）
  ok('附件：还没设文件夹 → 说明', /附件文件夹/.test(as(T, () => ctx.fileUpload({ target: 'award', id: team, kind: '照片', mime: 'image/jpeg', b64: 'AAAA' })).errors.join()));
  throws('附件：老师不能建文件夹', () => as(T, () => ctx.fileFolderCreate()), /管理员/);
  ok('附件：文件夹只有系统账号能建立（维护者定 2026-12-31）', (x => !x.ok && /只有系统账号/.test(x.errors.join()))(as(ADM, () => ctx.fileFolderCreate())) && !ctx.readSettings_(ss)['附件文件夹']);
  ok('附件：文件夹设定只有系统账号能改', (x => !x.ok && /附件文件夹：只有系统账号/.test(x.errors.join()))(as(ADM, () => ctx.setSave({ settings: Object.assign({}, ctx.readSettings_(ss), { '附件文件夹': 'https://drive.google.com/drive/folders/FAKEFAKEFAKEFAKEFAKE1' }) }))));
  ok('附件：系统账号建立文件夹（填进设定）', as(OWNER, () => ctx.fileFolderCreate()).ok && /^F\d+/.test(ctx.readSettings_(ss)['附件文件夹']));
  ok('附件：照片不收别的文件类型', !as(T, () => ctx.fileUpload({ target: 'award', id: team, kind: '照片', mime: 'text/html', b64: 'AAAA' })).ok);
  ok('附件：不认得的种类挡下', !as(T, () => ctx.fileUpload({ target: 'award', id: team, kind: '状态', mime: 'image/jpeg', b64: 'AAAA' })).ok);
  r = as(T, () => ctx.fileUpload({ target: 'award', id: team, kind: '照片', mime: 'image/jpeg', b64: Buffer.from('jpegdata').toString('base64') }));
  ok('附件：照片上传，存在奖项上', r.ok && awards().find(a => a['奖项ID'] === team)['照片'], r);
  r = as(B, () => ctx.fileGet({ target: 'award', id: team, kind: '照片' }));
  ok('附件：经过网页看（data: 网址），不用分享文件夹', r.ok && r.url === 'data:image/jpeg;base64,' + Buffer.from('jpegdata').toString('base64'), r);
  const PPTX = 'application/vnd.openxmlformats-officedocument.presentationml.presentation', XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  ok('附件：申请表不收 PPT', !as(T, () => ctx.fileUpload({ target: 'app', id: P1, kind: '申请表', mime: PPTX, b64: 'AAAA' })).ok);
  r = as(T, () => ctx.fileUpload({ target: 'app', id: P1, kind: '申请表', mime: 'application/pdf', b64: 'AAAA' }));
  const r2 = as(T, () => ctx.fileUpload({ target: 'app', id: P1, kind: '名单', mime: XLSX, b64: 'AAAA' }));
  const r3 = as(T, () => ctx.fileUpload({ target: 'app', id: P1, kind: 'PPT文件', mime: PPTX, b64: 'AAAA' }));
  ok('附件：申请表（PDF）、团体名单（Excel）、PPT 上传到申请上', r.ok && r2.ok && r3.ok && (x => x['申请表'] && x['名单'] && x['PPT文件'])(apps().find(x => x['申请ID'] === P1)) && !r3.view.apps.find(x => x.id === P1).missing.length, [r, r2, r3]);
  r = as(T, () => ctx.fileUpload({ target: 'app', id: P1, kind: '申请表', mime: 'application/pdf', b64: 'BBBB' }));
  ok('附件：换文件 → 修改记录有旧 → 新', r.ok && ss.getSheetByName('修改记录').rows().some(x => x[2] === '换申请表' && x[5] && x[6] && x[5] !== x[6]), r);
  ok('附件：大小上限 1 ~ 30 MB', !as(ADM, () => ctx.setSave({ settings: Object.assign({}, ctx.readSettings_(ss), { '附件大小上限（MB）': '31' }) })).ok);
  ctx.__perms = [{ type: 'anyone', role: 'reader' }];
  ok('附件：文件夹被分享给「知道链接的人」→ 系统设定页警告', /知道链接的人/.test(as(ADM, () => ctx.setLoad()).folder.text));
  ctx.__perms = [];
  v = as(B, () => ctx.dirComp({ compId: C2 }));
  ok('联课处：审批页按申请分组，附件没交的列出来（不挡、不算异常）', (x => x && x.missing.join() === '申请表' && x.flagged === 0 && x.awards.length === 1)(v.apps.find(x => x.id === P2.appId)) && v.apps.length === 2);

  // 名次类别 / 级别 / 周会
  let tl = as(ADM, () => ctx.tabLoad('ranks'));
  r = as(ADM, () => ctx.tabSave({ kind: 'ranks', adds: [{ '名称': '第1名' }] }));
  ok('名次类别：同名挡下', !r.ok, r);
  r = as(ADM, () => ctx.tabSave({ kind: 'ranks', adds: [{ '名称': '第5名', '排序': '6' }] }));
  ok('名次类别：新增（第5名以后给不给奖励由对照表决定，没有就待主任决定）', r.ok && as(T, () => ctx.compGet(C1)).ranks.includes('第5名'), r);
  r = as(ADM, () => ctx.tabSave({ kind: 'meetings', adds: [{ '名称': '一月第二周周会', '日期': '2027-01-11' }, { '名称': '坏日期', '日期': '2027-13-01' }] }));
  ok('周会：日期不对整批不写', !r.ok && !ctx.tbl_(ss, 'meetings').list.length, r);
  r = as(ADM, () => ctx.tabSave({ kind: 'meetings', adds: [{ '名称': '一月第二周周会', '日期': '11.01.2027' }] }));
  ok('周会：新增（周会ID 自动，日期存 yyyy-MM-dd）', r.ok && ctx.tbl_(ss, 'meetings').list[0]['周会ID'] === 'M001' && ctx.tbl_(ss, 'meetings').list[0]['日期'] === '2027-01-11', r);
  ok('周会：老师选得到，显示 dd.MM.yyyy', as(T, () => ctx.compGet(C1)).meetings[0].dateText === '11.01.2027');

  // 赛事导入
  const txt = '全国测试数学比赛\tx\n州际测试书法比赛\tState Test Calligraphy\n州际测试书法比赛（初赛）\n\n校际测试辩论赛';
  let pl = as(ADM, () => ctx.evtImportPlan(txt));
  ok('导入：名字一样的挡下、相似的标出来', pl.ok && pl.rows[0].errors.length && !pl.rows[1].like.length && pl.rows[2].like.length && !pl.rows[3].errors.length, pl.rows);
  r = as(ADM, () => ctx.evtImport({ text: txt, confirm: [] }));
  ok('导入：没确认的相似行不导入（不自动合并）', r.ok && r.saved === 2 && !ctx.tbl_(ss, 'events').list.some(e => e['中文名'] === '州际测试书法比赛（初赛）'), r);
  throws('导入：老师不能用', () => as(T, () => ctx.evtImportPlan(txt)), /管理员/);

  // 页面
  ok('页面：联课处可以打开审批页', as(B, () => ctx.doGet({ parameter: { page: 'approve' } })).page === 'approve');
  ok('页面：老师打开审批页只看到说明', /只有联课处/.test(as(T, () => ctx.doGet({ parameter: { page: 'approve' } })).html || ''));
  ok('页面：训导处打开没有 page 的网址 → 训导处输入页，其它链接藏起来', (g => g.page === 'disc' && g.canDisc && !g.canEnter && !g.canApprove)(as(DIS, () => ctx.doGet({ parameter: {} }))));
  ok('页面：训导处打不开审批、统计；老师、联课处打不开训导处输入', /只有联课处/.test(as(DIS, () => ctx.doGet({ parameter: { page: 'approve' } })).html || '') && /只有联课处、联课处老师/.test(as(DIS, () => ctx.doGet({ parameter: { page: 'dash' } })).html || '') &&
    [T, B].every(u => /只有训导处/.test(as(u, () => ctx.doGet({ parameter: { page: 'disc' } })).html || '')) && as(T, () => ctx.doGet({ parameter: { page: 'dash' } })).page === 'dash');
  ok('页面：老师的页面有「审批」链接的权限 = false', as(T, () => ctx.doGet({ parameter: {} })).canApprove === false);
  ok('修改记录：每次写入都有记录（时间、操作人、动作、记录ID、改前、改后）', ss.getSheetByName('修改记录').data[0].join() === '时间,邮箱,动作,内容,记录ID,改前,改后' && ss.getSheetByName('修改记录').rows().some(x => x[2] === '批准' && x[4] && x[5] === '待审批'));
  ok('锁：新分页也都受保护', ss.getSheets().every(s => s.prot));
}

/* ===== 8. 年份锁、共用格式版本、检查 / 更新授权、统一写法（维护者定 2026-12-30） ===== */
{
  const quiet = fn => { const e = console.error; console.error = () => {}; try { return fn(); } finally { console.error = e; } };
  const T = 't1@test.tjhs', B = 'boss@test.tjhs', ADM = 'adm@test.tjhs', book = ctx.__books['TESTTESTTESTTESTTESTTEST'], CU = ctx.readSettings_(ss)['统一权限试算表'];
  const Y = ctx.thisYear_(), Y0 = String(+Y - 1), LK = new RegExp(Y + ' 年已经锁住'), why = r => (r.errors || []).join();
  const years = (...l) => { if (l.length) book['年份'] = [['原因', '年份', '状态', '操作人', '时间']].concat(l.map(x => ['', x[0], x[1], '', ''])); else delete book['年份']; CACHE.clear(); };   // 栏的顺序故意不同：要照标题读
  const fmt = v => { book['设定'] = book['设定'].filter(r => r[0] !== '共用格式版本').concat(v ? [['共用格式版本', v, '']] : []); CACHE.clear(); };
  const F = o => Object.assign({ '个人团体': '团体', '组别项目': '年份锁项目', '名次类别': '第1名', '奖状原文': '冠军', '奖状数': 1, '奖杯数': 0, '奖牌数': 0 }, o);
  const E = as(T, () => ctx.evtCreate({ zh: '年份锁测试杯' })).id, ev = () => as(T, () => ctx.evtSearch('年份锁测试')).list.find(e => e.id === E);
  const mk = (year, session, date) => as(T, () => ctx.compCreate({ eventId: E, year, session, date: date || '05.03.' + year, host: '测试主办', explain: { year: '补记往年' } }));
  const C = mk(Y, '1').id, C0 = mk(Y0, '').id;
  const app = (comp, f, o) => as(T, () => ctx.appSave(Object.assign({ compId: comp, f: Object.assign({ '申请类型': '联课团体', '学会代码': 'A01', '接收日期': '06.03.' + Y, '是否颁奖': false }, f) }, o)));
  const award = (comp, appId, o) => as(T, () => ctx.awardSave(Object.assign({ compId: comp, appId, f: F(), ids: '10030 a10031@test.tjhs' }, o)));
  const P = app(C).appId, r0 = award(C, P), J = r0.awardId;
  ok('准备：没锁时可以登记；学号打 5 个数字、学校邮箱都认得', r0.ok && r0.added === 2 && ctx.tbl_(ss, 'recs').list.filter(x => x['奖项ID'] === J).map(x => x['学号']).join() === 'A10030,A10031', r0);
  ok('日期：比赛打 05.03.年，存 年-03-05', ctx.tbl_(ss, 'comps').list.find(c => c['比赛ID'] === C)['比赛日期'] === Y + '-03-05');

  years(); ok('年份锁：应用中心还没有「年份」分页 = 没有锁', JSON.stringify(ctx.yearLocks_(ss)) === '{"list":[],"error":""}');
  years([Y, '锁住'], [Y, '开放'], [Y0, '开放'], ['总数', '锁住']);
  ok('年份锁：只认「锁住」的年份，同一年只认第一行', ctx.yearLocks_(ss).list.join() === Y);
  ctx.__yearReads = 0; ctx.cacheBump_(); ctx.yearLocks_(ss); ctx.yearLocks_(ss);
  ok('年份锁：1 分钟内不重复读（保存过也一样）', ctx.__yearReads === 0);

  const snap = () => JSON.stringify(ss.getSheets().map(s => s.data)) + Object.keys(ctx.__files).length;
  const view = () => as(T, () => ctx.compGet(C)), ap = () => view().apps.find(x => x.id === P), aw = () => ap().awards.find(x => x.id === J), dir = () => as(B, () => ctx.dirComp({ compId: C, level: '州级' }));
  const quick = (u, o) => as(u, () => ctx.quickSave(Object.assign({ app: { '申请类型': '联课团体', '学会代码': 'A01', '接收日期': '06.03.' + Y }, event: { id: E }, comp: { id: C }, awards: [{ f: F({ '组别项目': '一页锁' }), ids: '10032' }] }, o)));
  const cases = [
    ['登记新的一届', () => mk(Y, '9')],
    ['新增申请', () => app(C, { '学会代码': 'B02' })],
    ['修改申请', () => app(C, { 'Sites': true }, { appId: P, token: ap().token })],
    ['作废申请', () => as(T, () => ctx.appVoid({ appId: P, token: ap().token, why: 'x' }))],
    ['新增奖项', () => award(C, P, { f: F({ '组别项目': '另一个' }) })],
    ['修改奖项', () => award(C, P, { awardId: J, token: aw().token, f: F({ '奖杯数': 2 }), ids: '' })],
    ['作废学生', () => as(T, () => ctx.recVoid({ awardId: J, token: aw().token, all: true, why: 'x' }))],
    ['照申请表登记（现有的一届）', () => quick(T)],
    ['照申请表登记（新赛事 + 新的一届）', () => quick(T, { event: { zh: '完全不同的锁定赛' }, comp: { year: Y, session: '1', date: '05.03.' + Y, host: '测试' } })],
    ['上传附件', () => as(T, () => ctx.fileUpload({ target: 'award', id: J, kind: '照片', mime: 'image/jpeg', b64: 'AAAA' }))],
    ['联课处批准', () => as(B, () => ctx.dirApprove({ compId: C, level: '州级', token: dir().token, items: dir().awards[0].recs.map(x => ({ id: x.id })) }))],
    ['联课处退回', () => as(B, () => ctx.dirReturn({ compId: C, token: dir().token, why: 'x' }))],
    ['作废赛事', () => as(T, () => ctx.evtVoid({ id: E, token: ev().token, why: 'x' })), true],
    ['系统账号也一样（照申请表登记）', () => quick(OWNER)]
  ];
  // 作废赛事本来就因为有学生挡下，另外用一个没有学生的赛事试
  years(); const E2 = as(T, () => ctx.evtCreate({ zh: '空白赛事丙' })).id; as(T, () => ctx.compCreate({ eventId: E2, year: Y, session: '', date: '05.03.' + Y, host: '测试' }));
  cases.push(['作废没有学生的赛事', () => as(T, () => ctx.evtVoid({ id: E2, token: ctx.evtToken_(ctx.tbl_(ss, 'events').list.find(e => e['赛事ID'] === E2)), why: 'x' }))]);
  years([Y, '锁住']);
  const b4 = snap();
  for (const [n, fn] of cases) { const r = fn(); ok('年份锁：' + n + ' 挡下', !r.ok && LK.test(why(r)), r); }
  ok('年份锁：挡下时一格都没写、没有留下文件', snap() === b4);
  ok('年份锁：看资料照常，每一页都知道锁住', LK.test(view().lock) && ap().awards.length === 1 && LK.test(dir().lock) && as(T, () => ctx.compList({})).list.find(c => c.id === C).locked === true &&
    as(B, () => ctx.dirQueue()).list.find(c => c.id === C).locked === true && ev().comps.find(c => c.id === C).locked === true && as(T, () => ctx.enterInit()).locks.list.join() === Y);
  ok('年份锁：别的年份照常可以登记、审批页不显示锁住', app(C0).ok && !as(T, () => ctx.compGet(C0)).lock);
  const e1 = ev(), r = as(T, () => ctx.evtUpdate({ id: E, token: e1.token, zh: '年份锁测试杯（新）', en: '', alias: '', type: '', explain: {} }));
  const nameOf = id => ctx.tbl_(ss, 'comps').list.find(c => c['比赛ID'] === id)['全名'];
  ok('年份锁：改赛事名 → 锁住年份的比赛全名也跟着改（维护者定 2026-12-30）', r.ok && r.renamed === 2 && /（新）$/.test(nameOf(C)) && /（新）$/.test(nameOf(C0)), r);
  ok('年份锁：对照表、周会不分年份，不锁', as(ADM, () => ctx.tabSave({ kind: 'meetings', adds: [{ '名称': '锁住时加的周会', '日期': '5.1.2027' }] })).ok && ctx.tbl_(ss, 'meetings').list.some(m => m['日期'] === '2027-01-05'));
  years([Y, '开放']);
  ok('年份锁：解锁后又可以改', app(C, { 'Sites': true }, { appId: P, token: ap().token }).ok);
  // 读不到
  ctx.__noSet = true; CACHE.clear();
  const own = f => quiet(() => as(OWNER, f)), b5 = snap();
  ok('年份锁：接上了但读不到 → 先不能保存，说明原因；看资料照常', /先不能保存.*没有权限/.test(why(quiet(() => quick(OWNER)))) && own(() => ctx.compGet(C)).apps.length === 1 && own(() => ctx.compList({})).list.length > 0);
  ok('年份锁：读不到时一格都没写', snap() === b5);
  ctx.__noSet = false;

  // 共用格式版本
  fmt('2');
  quiet(() => throws('格式版本：比认得的大 → 权限当成读不到，挡下并说明原因', () => as(T, () => ctx.compGet(C)), /联课处、联课处老师.*共用格式版本 2/));
  ok('格式版本：打不开的页面也写出原因', quiet(() => /共用格式版本 2/.test(as(ADM, () => ctx.doGet({ parameter: { page: 'admin' } })).html) && /共用格式版本 2/.test(as(T, () => ctx.doGet({ parameter: {} })).html)));
  ok('格式版本：系统账号照样进得去', !!own(() => ctx.setLoad()));
  throws('格式版本：学生名单不照新格式抄', () => ctx.stuHead_(ss), /共用格式版本 2/);
  throws('格式版本：学会名单不照新格式读', () => ctx.clubsFetch_(ctx.centralId_(CU)), /共用格式版本 2/);
  ok('格式版本：学会名单照用上一次的', quiet(() => ctx.clubs_(ss)).length === 2);
  fmt(''); ok('格式版本：没有写 = 1，照常', as(T, () => ctx.compGet(C)).comp.id === C);

  // 检查 / 更新授权
  years([Y, '锁住']); ctx.onOpen();
  ok('授权：选单有「检查 / 更新授权」', ctx.__menu['检查 / 更新授权'] === 'appMenuAuth', ctx.__menu);
  throws('授权：老师不能用', () => as(T, () => ctx.appMenuAuth()), /只有管理员/);
  const auth = () => { quiet(() => as(OWNER, () => ctx.appMenuAuth())); return ctx.__alert; };
  DIR[OWNER] = '测试系统账号'; let a = auth();
  ok('授权：都好了 → 每样一行，提醒更新部署', /^授权都好了/.test(a) && !/✘/.test(a) && ['本系统试算表', '权限读得到', '年份锁：读得到（锁住：' + Y + '）', '学会名单：读得到（2 个学会）', '学生名单：读得到', '附件文件夹（云端硬盘）：读得到', '在网页看附件：可以', '✔ 学校通讯录', '新版本'].every(x => a.includes(x)), a);
  delete DIR[OWNER]; a = auth();
  ok('授权：通讯录没有这个账号 → 提醒，不算失败', /・ 学校通讯录：可以查，但里面没有/.test(a) && !/✘/.test(a), a);
  ctx.__perms = [{ type: 'anyone', role: 'reader' }]; a = auth(); ctx.__perms = [];
  ok('授权：附件文件夹被分享出去 → ✘', /✘ 附件文件夹：.*知道链接的人/.test(a), a);
  ctx.__needAuth = true; a = auth(); ctx.__needAuth = false;
  ok('授权：还没授权 → 给网址', /^授权还没完成/.test(a) && a.includes('https://script.google.com/auth/test'), a);
  ctx.__noSet = true; a = auth(); ctx.__noSet = false;
  ok('授权：读不到应用中心 → ✘（不会拿快取当成读得到）', /^授权好了，但有 ✘/.test(a) && /✘ 联课处应用中心的年份锁/.test(a), a);

  // 统一写法
  ok('学号：5 个数字、a 开头、学校邮箱都认得，存的一样', ['27001', 'a27001', ' A27001 ', 'a27001@tsunjin.edu.my'].every(x => ctx.sidNorm_(x) === 'A27001'));
  ok('时间：显示 时:分，不显示秒', ctx.dmy_('2027-01-05 14:05:09') === '05.01.2027 14:05');
  const htmls = fs.readdirSync(SRC).filter(f => f.endsWith('.html')).map(f => fs.readFileSync(path.join(SRC, f), 'utf8')).join('\n');
  const human = new Function(/function human\([\s\S]*?\n  \}/.exec(htmls)[0] + '; return human;')();
  ok('写法：网页显示 日.月.年、时:分、学号 5 个数字；编号、学会代码不变', human('2027-01-05 14:05:09 A27001 测试') === '05.01.2027 14:05 27001 测试' && ['C2027-0001', 'J2027-00001', 'R2027-00001', 'P2027-0001', 'E0001', 'A01', 'a27001@test.tjhs'].every(x => human(x) === x));
  ok('写法：不用浏览器的日期格', !/type="date"/.test(htmls));
  years();
}

/* ===== 9. 训导处输入、统计（维护者定 2026-12-30：联课处批准就自动出现；训导处打勾，自己可以取消，要写原因） ===== */
{
  const T = 't1@test.tjhs', B = 'boss@test.tjhs', DIS = 'dis@test.tjhs', book = ctx.__books['TESTTESTTESTTESTTESTTEST'], Y = ctx.thisYear_();
  const recs = () => ctx.tbl_(ss, 'recs').list, rec = id => recs().find(x => x['记录ID'] === id), load = p => as(DIS, () => ctx.discLoad(p)), dash = () => as(T, () => ctx.dashLoad({ year: Y }));
  const mark = (items, u) => as(u || DIS, () => ctx.discMark({ items })), pick = x => ({ id: x.id, up: x.up }), snap = () => JSON.stringify(ss.getSheets().map(s => s.data)), why = r => (r.errors || []).join();
  const base = dash(), n0 = load().todo.length;
  const E = as(T, () => ctx.evtCreate({ zh: '训导输入测试赛' })).id, C = as(T, () => ctx.compCreate({ eventId: E, year: Y, session: '', date: '05.03.' + Y, host: '测试' })).id;
  const P = as(T, () => ctx.appSave({ compId: C, f: { '申请类型': '联课团体', '学会代码': 'A01', '接收日期': '06.03.' + Y } })).appId;
  const award = (rank, item, ids) => as(T, () => ctx.awardSave({ compId: C, appId: P, f: { '个人团体': '团体', '组别项目': item, '名次类别': rank, '奖状原文': item, '奖状数': 1, '奖杯数': 0, '奖牌数': 0 }, ids }));
  ok('准备：登记三个奖项', award('第1名', '甲组', '10051 10052').ok && award('第4名', '乙组', '10053').ok && award('第2名', '丙组', '10054').ok);
  ok('训导处：待审批的看不到', load().todo.length === n0 && dash().sum.pending === base.sum.pending + 4);
  const v = as(B, () => ctx.dirComp({ compId: C, level: '区域' })), all = v.awards.reduce((a, g) => a.concat(g.recs), []);
  const ap = as(B, () => ctx.dirApprove({ compId: C, level: '区域', token: v.token, items: all.map(x => x.sid === 'A10054' ? { id: x.id, no: true, why: '测试' } : { id: x.id }) }));
  const mine = () => load().todo.filter(x => /训导输入测试赛/.test(x.comp));
  ok('训导处：联课处一批准就出现；奖励是「无」的、不给奖励的不出现', ap.ok && mine().map(x => x.sid + x.a + x.b + x.c).join() === 'A10051010,A10052010', mine());
  let d = dash(), c = d.list.find(x => x.id === C);
  ok('训导处、统计：看得到批准者（姓名、日期）；训导处看得到级别（维护者 2026-12-31）', mine().every(x => x.okBy === '测试主任（通讯录）' && /^\d\d\.\d\d\.\d{4}$/.test(x.okAt) && x.level === '区域') && c.recs.every(x => x.okBy === '测试主任（通讯录）' && !!x.okAt), mine());
  ok('统计：批准的大功 / 小功 / 优点加对了，「无」另外算', d.sum.all.n === base.sum.all.n + 3 && d.sum.all.b === base.sum.all.b + 2 && d.sum.todo.n === base.sum.todo.n + 2 && d.sum.zero === base.sum.zero + 1 && d.sum.noReward === base.sum.noReward + 1 && c.todo === 2 && c.done === 0, d.sum);
  const byHand = recs().filter(r => ['已批准', '已加分'].includes(r['状态']) && r['比赛ID'].startsWith('C' + Y));
  ok('统计：总数和逐笔加起来一样', ['a', 'b', 'c'].every((k, i) => d.sum.all[k] === byHand.reduce((s, r) => s + (+r[['核准大功', '核准小功', '核准优点'][i]] || 0), 0)));
  throws('权限：老师不能打勾', () => mark([pick(mine()[0])], T), /只有训导处/);
  throws('权限：联课处不能打勾', () => mark([pick(mine()[0])], B), /只有训导处/);
  throws('权限：老师不能取消打勾', () => as(T, () => ctx.discUnmark({ id: mine()[0].id, why: 'x' })), /只有训导处/);
  throws('权限：训导处看不到统计', () => as(DIS, () => ctx.dashLoad({})), /只有联课处、联课处老师/);
  const [m1, m2] = mine(), zero = recs().find(r => r['学号'] === 'A10053' && r['比赛ID'] === C), s0 = snap();
  ok('打勾：没勾、找不到、改动过、没有奖励的 → 整批不写', [[], [pick(m1), { id: 'R0', up: '' }], [pick(m1), { id: m2.id, up: 'x' }], [pick(m1), { id: zero['记录ID'], up: zero['更新时间'] }]].every(x => !mark(x).ok) && snap() === s0);
  let r = mark([pick(m1), pick(m1)]);
  ok('打勾：变「已加分」，记下谁、什么时候，有修改记录', r.ok && r.saved === 1 && (x => x['状态'] === '已加分' && x['加分人'] === DIS && !!x['加分时间'])(rec(m1.id)) && rec(m2.id)['状态'] === '已批准' && ss.getSheetByName('修改记录').rows().some(x => x[2] === '训导处已输入' && x[4] === m1.id));
  ok('打勾：再送一次 → 挡下（不重复加分）', /已经打过勾/.test(why(mark([pick(m1)]))));
  d = dash(); c = d.list.find(x => x.id === C);
  ok('统计：联课处看得到训导处输入了（谁、时间）', c.done === 1 && c.todo === 1 && (x => x.state === 'done' && x.by === '测试训导' && !!x.at)(c.recs.find(x => x.sid === 'A10051')) && d.sum.all.b === base.sum.all.b + 2 && d.sum.done.b === base.sum.done.b + 1);
  ok('统计：没有逐笔送记录ID、附件', !/照片|R20/.test(JSON.stringify(c.recs)));
  const dn = load({ year: Y }).done.find(x => x.id === m1.id);
  ok('取消：必填原因', dn && /要写原因/.test(why(as(DIS, () => ctx.discUnmark({ id: dn.id, up: dn.up, why: ' ' })))));
  book['年份'] = [['年份', '状态'], [Y, '锁住']]; CACHE.clear();
  const s1 = snap();
  ok('年份锁：锁住的年份不能打勾、不能取消，一格都没写；看得到锁住', /已经锁住/.test(why(mark([pick(m2)]))) && /已经锁住/.test(why(as(DIS, () => ctx.discUnmark({ id: dn.id, up: dn.up, why: 'x' })))) && snap() === s1 && mine()[0].locked);
  delete book['年份']; CACHE.clear();
  r = as(DIS, () => ctx.discUnmark({ id: dn.id, up: dn.up, why: '勾错人' }));
  ok('取消：回到「还没输入」，清掉输入的人，留修改记录（原因、原本谁打勾）', r.ok && mine().length === 2 && rec(m1.id)['状态'] === '已批准' && rec(m1.id)['加分人'] === '' && ss.getSheetByName('修改记录').rows().some(x => x[2] === '取消训导处已输入' && /勾错人/.test(x[3]) && x[3].includes(DIS)));
  // 退回（维护者定 2026-12-31）
  const back = (items, why, u) => as(u || DIS, () => ctx.discReturn({ items, why }));
  throws('权限：老师、联课处不能用训导处的退回', () => back([pick(mine()[0])], 'x', B), /只有训导处/);
  const two = mine().sort((x, y) => x.sid < y.sid ? -1 : 1), s2 = snap();
  ok('退回：没写原因、没选、改动过、没有奖励的 → 整批不写', [back([pick(two[0])], ' '), back([], 'x'), back([pick(two[0]), { id: two[1].id, up: 'x' }], 'x'), back([{ id: zero['记录ID'], up: zero['更新时间'] }], 'x')].every(x => !x.ok) && snap() === s2);
  mark([pick(two[1])]);
  ok('退回：已经打勾的要先取消打勾', /先取消打勾/.test(why(back([pick(load({ year: Y }).done.find(x => x.id === two[1].id))], 'x'))));
  book['年份'] = [['年份', '状态'], [Y, '锁住']]; CACHE.clear();
  ok('年份锁：锁住的年份不能退回', /已经锁住/.test(why(back([pick(two[0])], 'x'))));
  delete book['年份']; CACHE.clear();
  const b0 = dash().sum.back, rb = back([pick(two[0])], '名字不对');
  ok('退回：回到草稿，写原因，清掉核准奖励和批准者，留修改记录；训导处看不到了', rb.ok && rb.returned === 1 && (x => x['状态'] === '草稿' && x['退回原因'] === '训导处退回：名字不对' && x['核准小功'] === '' && x['审批人'] === '')(rec(two[0].id)) && !mine().length &&
    ss.getSheetByName('修改记录').rows().some(x => x[2] === '训导处退回' && x[4] === two[0].id && /已批准 小功1个/.test(x[5])));
  ok('退回：联课处看得到（统计的数字、记录的「只看被退回的」、比赛页的原因）', dash().sum.back === b0 + 1 && as(T, () => ctx.compList({ back: true })).list.some(x => x.id === C) && /训导处退回：名字不对/.test(JSON.stringify(as(T, () => ctx.compGet(C)))));
  const aw = as(T, () => ctx.compGet(C)).apps[0].awards.find(x => x.item === '甲组');
  ok('退回：老师改好保存 → 待审批', as(T, () => ctx.awardSave({ compId: C, appId: P, awardId: aw.id, token: aw.token, f: { '个人团体': '团体', '组别项目': '甲组', '名次类别': '第1名', '奖状原文': '甲组', '奖状数': 1, '奖杯数': 0, '奖牌数': 0 }, ids: '' })).ok && rec(two[0].id)['状态'] === '待审批');
  const v2 = as(B, () => ctx.dirComp({ compId: C }));
  ok('退回：联课处看得到之前的原因，再批准 → 重新出现在训导处', /之前被退回：训导处退回：名字不对/.test(JSON.stringify(v2)) && as(B, () => ctx.dirApprove({ compId: C, level: '区域', token: v2.token, items: [{ id: two[0].id }] })).ok && mine().map(x => x.id + x.b).join() === two[0].id + '1');
  { const x = load({ year: Y }).done.find(q => q.id === two[1].id); as(DIS, () => ctx.discUnmark({ id: x.id, up: x.up, why: '还原' })); }
  ok('退回：同一个奖项可以一起退', (g => g.length === 2 && g[0].aw === g[1].aw && back(g.map(pick), '整队名次打错').returned === 2)(mine()) && !mine().length);
}


/* ===== 载入中遮罩（维护者定 2026-12-31）：等后端时整页盖住、「载入中…」居中、按不到别的按钮 ===== */
{
  const BDIR = path.join(__dirname, '..', 'apps-script');
  const bread = f => fs.readFileSync(path.join(BDIR, f), 'utf8');
  const bok = (name, cond, info) => { if (cond) pass++; else { fail++; fails.push(name + (info !== undefined ? '  → ' + JSON.stringify(info).slice(0, 300) : '')); } };
  const busy = bread('Busy.html');
  const pages = fs.readdirSync(BDIR).filter(f => f.endsWith('.html') && /<!DOCTYPE html>/i.test(bread(f)) && !/* 没人操作的电视看板 */['TVBoard.html'].includes(f));
  bok('载入中遮罩：每个网页都 include_(\'Busy\')', pages.length > 0 && pages.every(f => /include_\('Busy'\)/.test(bread(f))), pages.filter(f => !/include_\('Busy'\)/.test(bread(f))));
  bok('载入中遮罩：整页盖住，「载入中…」上下左右居中', /#busyMask \{ position: fixed; inset: 0;[^}]*align-items: center; justify-content: center;/.test(busy) && busy.includes('载入中…'));
  bok('载入中遮罩：键盘也挡（Tab / Enter 按不到下面的按钮）', /addEventListener\('keydown', stopKey, true\)/.test(busy));
  // 用假的 google.script.run 跑一次：送出就挡，回来（成功或失败）才拿掉；几个同时在等，全部回来才拿掉；quiet 不挡
  const timers = [], calls = [];
  const mkEl = () => { const c = new Set(); return { classList: { add: (...a) => a.forEach(x => c.add(x)), remove: (...a) => a.forEach(x => c.delete(x)), contains: x => c.has(x) }, setAttribute() {}, innerHTML: '' }; };
  let maskEl = null;
  const runner = st => new Proxy({}, { get: (_, k) => k === 'withSuccessHandler' ? f => runner(Object.assign({}, st, { ok: f })) : k === 'withFailureHandler' ? f => runner(Object.assign({}, st, { bad: f })) : k === 'withUserObject' ? u => runner(Object.assign({}, st, { u })) : typeof k === 'string' ? (...a) => { calls.push(Object.assign({ fn: k, args: a }, st)); } : undefined });
  const bctx = { Proxy, google: { script: { run: runner({}) } }, getComputedStyle: () => ({ display: 'none' }),
    setTimeout: (f, ms) => { timers.push({ f, ms }); return timers.length; }, clearTimeout: id => { if (timers[id - 1]) timers[id - 1].f = () => {}; },
    document: { body: { appendChild: el => { maskEl = el; } }, documentElement: {}, activeElement: null, addEventListener() {}, querySelectorAll: () => [], contains: () => false, createElement: mkEl } };
  bctx.window = bctx;
  vm.createContext(bctx);
  vm.runInContext(/<script>([\s\S]*)<\/script>/.exec(busy)[1], bctx);
  const tick = () => { for (const t of timers.splice(0)) if (t.ms <= 1000) t.f(); };
  const on = () => !!maskEl && maskEl.classList.contains('on'), shown = () => !!maskEl && maskEl.classList.contains('show');
  const got = [];
  bctx.google.script.run.withSuccessHandler((v, u) => got.push(v + '/' + u)).withUserObject(7).apiA(1);
  tick();
  bok('载入中遮罩：送出就盖住、显示「载入中…」', on() && shown() && calls.length === 1 && calls[0].args[0] === 1);
  bctx.google.script.run.withFailureHandler(e => got.push('错:' + e)).apiB();
  calls[0].ok('好', calls[0].u); tick();
  bok('载入中遮罩：还有一个没回来，继续挡', on() && got[0] === '好/7');
  calls[1].bad('x'); tick();
  bok('载入中遮罩：全部回来（含失败）才拿掉，原本的回调照常', !on() && got[1] === '错:x');
  bctx.Busy.quiet(() => bctx.google.script.run.apiC()); tick();
  bok('载入中遮罩：Busy.quiet（背景刷新）不挡', !on() && calls.length === 3);
  // ===== 顶栏右边显示现在的账号（维护者定 2027-01-01）：共用文件 Account.html，和 claude-rules 范本一样 =====
  {
    const ACC_SKIP = [];   // 公开页、对话框、电视看板不显示
    const acc = bread('Account.html');
    const apages = fs.readdirSync(BDIR).filter(f => f.endsWith('.html') && /<!DOCTYPE html>/i.test(bread(f)) && !ACC_SKIP.includes(f));
    bok('显示账号：每个网页都 include_(\'Account\')', apages.length > 0 && apages.every(f => /include_\('Account'\)/.test(bread(f))), apages.filter(f => !/include_\('Account'\)/.test(bread(f))));
    bok('显示账号：没有权限的说明页写明现在的账号和怎么办', /include_\('Account'\)[\s\S]*data-account-help/.test(bread('Portal.gs').split('function portalDeny_(')[1]));
    const run = (bar, title) => {
      const node = at => ({ getAttribute: k => at[k] || null, textContent: '' });
      const actx = { document: { body: node({}), addEventListener() {}, querySelector: s => s === '.appbar' ? node(bar) : s === 'footer #who' ? node({ title }) : null }, addEventListener() {}, setTimeout() {}, encodeURIComponent };
      actx.window = actx;
      vm.createContext(actx);
      vm.runInContext(/<script>([\s\S]*)<\/script>/.exec(acc)[1], actx);
      return actx.Account;
    };
    const a1 = run({ 'data-me': '测试老师(t1@test.tjhs)', 'data-app-url': 'https://script.google.com/macros/s/ABC/exec?page=x' }, '角色：管理员'), i1 = a1.info();
    bok('显示账号：分得出姓名、电邮、角色', i1.name === '测试老师' && i1.mail === 't1@test.tjhs' && i1.role === '管理员' && !i1.guest, i1);
    const back = decodeURIComponent(decodeURIComponent(a1.switchUrl()));
    bok('显示账号：换账号 = 先登出 → Google 登入 → 回到学校专用网址', back === 'https://accounts.google.com/Logout?continue=https://accounts.google.com/ServiceLogin?continue=https://script.google.com/a/macros/test.tjhs/s/ABC/exec?page=x', back);
    bok('显示账号：不是 Apps Script 的网址不带过去', run({ 'data-me': 't1@test.tjhs', 'data-app-url': 'https://example.com/exec' }).switchUrl() === '');
    const g = run({ 'data-guest': '只能查看' }).info();
    bok('显示账号：没登入显示「没登入」，没写 data-guest 的公开页不显示', g.guest === '只能查看' && g.name === '' && !run({}).info().guest);
  }
}
console.log(`\n通过 ${pass} 项，失败 ${fail} 项`);
if (fail) { console.log('\n失败：\n  ' + fails.join('\n  ')); process.exitCode = 1; }
module.exports = { CACHE, ctx, ss, as, OWNER, SRC };
