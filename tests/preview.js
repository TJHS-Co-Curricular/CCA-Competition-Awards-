/**
 * preview.js —— 不用 Google 看网页：网页的 google.script.run 接到真的后端程序（假的试算表 + 测试的合成资料）
 *   node tests/preview.js            产生 .preview/ 截图（亮色、暗色，1280 宽 + 手机宽）
 * 只用合成资料（run_tests.js 跑完留下的：测试甲…、学号 A10001…）。
 */
'use strict';
const fs = require('fs'), path = require('path');
const { ctx, as } = require('./run_tests.js');
const SRC = path.join(__dirname, '..', 'apps-script'), OUT = path.join(__dirname, '..', '.preview');
const { chromium } = require(process.env.PW_MODULE || 'playwright');   // 没装在项目里时：PW_MODULE=…/playwright-core
const render = (file, vars) => {
  const src = fs.readFileSync(path.join(SRC, file + '.html'), 'utf8').replace(/<\?!=\s*include_\('(\w+)'\)\s*;?\s*\?>/g, (m, n) => ctx.include_(n));
  let code = 'let out = "";\n', i = 0, m; const re = /<\?(=|!=)?([\s\S]*?)\?>/g;
  while ((m = re.exec(src))) { code += 'out += ' + JSON.stringify(src.slice(i, m.index)) + ';\n' + (m[1] ? 'out += (' + m[2] + ');\n' : m[2] + '\n'); i = re.lastIndex; }
  return new Function(...Object.keys(vars), code + 'out += ' + JSON.stringify(src.slice(i)) + ';\nreturn out;')(...Object.values(vars));
};
const stub = '<script>window.google={script:{run:(function(){function mk(ok,bad){return new Proxy({},{get:function(t,k){if(k==="withSuccessHandler")return function(f){return mk(f,bad)};if(k==="withFailureHandler")return function(f){return mk(ok,f)};return function(){var a=Array.prototype.slice.call(arguments);window.__gs(k,JSON.stringify(a)).then(function(r){r=JSON.parse(r);r.err?bad(new Error(r.err)):ok(r.v)})}}})}return mk()})()}};</script>';

async function shot(browser, name, user, page, dark, width, act) {
  const g = as(user, () => ctx.doGet({ parameter: page ? { page } : {} }));
  const html = render('AppPage', { mode: g.mode, page: g.page, canEnter: g.canEnter, canDisc: g.canDisc, canApprove: g.canApprove, isAdmin: g.isAdmin, seal: '得奖', me: g.me, appUrl: 'x', adminUrl: 'x?page=admin', ver: ctx.APP_VERSION, year: g.year, name: ctx.APP_NAME }).replace('<head>', () => '<head>' + stub);
  const p = await browser.newPage({ viewport: { width, height: 900 }, colorScheme: dark ? 'dark' : 'light' });
  const errs = [];
  p.on('pageerror', e => errs.push(e.message)); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  await p.exposeFunction('__gs', (fn, args) => { try { return JSON.stringify({ v: as(user, () => ctx[fn].apply(null, JSON.parse(args))) }); } catch (e) { return JSON.stringify({ err: e.message }); } });
  await p.setContent(html, { waitUntil: 'load' });
  await p.waitForTimeout(300);
  if (act) await act(p);
  await p.waitForTimeout(300);
  const old = await p.evaluate(() => { const t = document.body.innerText + Array.from(document.querySelectorAll('input:not([type=hidden]),textarea')).map(e => e.type === 'file' ? '' : ' ' + e.value + ' ' + e.placeholder).join(''); return (t.match(/\b\d{4}-\d{2}-\d{2}\b|\bA\d{5}\b/g) || []); });
  const wide = await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
  await p.screenshot({ path: path.join(OUT, name + '.png'), fullPage: true });
  await p.close();
  return { name, errs, wide, old };
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const T = 't1@test.tjhs', B = 'boss@test.tjhs', ADM = 'adm@test.tjhs', DIS = 'dis@test.tjhs';
  const C1 = ctx.tbl_(ctx.ssActive_(), 'comps').list[0]['比赛ID'];
  // 给联课处页一点待审批的资料
  const P = as(T, () => ctx.appSave({ compId: C1, f: { '申请类型': '个人', '学号': 'A10050', '接收日期': ctx.thisYear_() + '-03-12', '是否颁奖': true } })).appId;
  as(T, () => ctx.awardSave({ compId: C1, appId: P, f: { '组别项目': '高中组 · 100米', '名次类别': '第3名', '奖状原文': '季军', '奖状数': 1, '奖杯数': 0, '奖牌数': 1 } }));
  as(T, () => ctx.awardSave({ compId: C1, appId: P, f: { '组别项目': '高中组 · 200米', '名次类别': '第1名', '奖状原文': '冠军', '奖状数': 1, '奖杯数': 0, '奖牌数': 1 } }));
  const browser = await chromium.launch();
  const res = [];
  const click = sel => async p => { await p.click(sel); await p.waitForTimeout(400); };
  for (const dark of [false, true]) {
    const s = dark ? '-dark' : '';
    res.push(await shot(browser, '1-enter' + s, T, '', dark, 1280));
    res.push(await shot(browser, '2-comp' + s, T, '', dark, 1280, async p => { await p.locator('[data-open]:has-text("第12届")').first().click(); await p.waitForTimeout(500); }));
    res.push(await shot(browser, '3-award-form' + s, T, '', dark, 1280, async p => {
      await p.locator('[data-open]:has-text("第12届")').first().click(); await p.waitForTimeout(500); await p.locator('.appcard:has-text("联课团体申请") [data-anew]').first().click(); await p.fill('#fi', '初中组 · 测试'); await p.selectOption('#fr2', '第1名'); await p.fill('#ft', '金奖');
      await p.fill('#fids', 'A10040 A10041 A99999 A09999'); await p.click('#fchk'); await p.waitForTimeout(500);
    }));
    res.push(await shot(browser, '3b-app-form' + s, T, '', dark, 1280, async p => {
      await p.locator('[data-open]:has-text("第12届")').first().click(); await p.waitForTimeout(500); await p.click('#addP'); await p.selectOption('#pk', '联课团体'); await p.waitForTimeout(200);
    }));
    res.push(await shot(browser, '1b-comp-form' + s, T, '', dark, 1280, async p => { await p.click('[data-newc]'); await p.waitForTimeout(300); }));
    res.push(await shot(browser, '0a-quick' + s, T, '', dark, 1280, async p => {
      await p.click('#wStart'); await p.waitForTimeout(400); await p.selectOption('#pk', '联课团体'); await p.selectOption('#pclub', 'A01');
      await p.fill('#qq', '测试数学'); await p.click('#qqGo'); await p.waitForTimeout(400); await p.click('[data-qev="0"]'); await p.waitForTimeout(200);
      await p.selectOption('#qc', 'new'); await p.fill('#qd', '01.09.' + ctx.thisYear_()); await p.fill('#qh', '测试主办');
      await p.selectOption('[data-qk="0"] [data-f="名次类别"]', '第1名'); await p.fill('[data-qk="0"] [data-f="组别项目"]', '合唱'); await p.fill('[data-qk="0"] [data-f="奖状原文"]', '冠军');
      await p.fill('[data-qk="0"] [data-ids]', 'A10044 A10045 A99999'); await p.click('[data-qk="0"] [data-qchk]'); await p.waitForTimeout(400); await p.click('#qMore');
    }));
    res.push(await shot(browser, '0b-quick-saved' + s, T, '', dark, 1280, async p => {
      await p.click('#wStart'); await p.waitForTimeout(400); await p.selectOption('#pk', '个人'); await p.fill('#psid', 'A1004' + (dark ? '7' : '6')); await p.press('#psid', 'Tab');
      await p.fill('#qq', '测试数学'); await p.click('#qqGo'); await p.waitForTimeout(400); await p.click('[data-qev="0"]'); await p.waitForTimeout(200);
      await p.selectOption('#qc', { index: 1 });
      await p.selectOption('[data-qk="0"] [data-f="名次类别"]', '第2名'); await p.fill('[data-qk="0"] [data-f="组别项目"]', '一页测试' + s); await p.fill('[data-qk="0"] [data-f="奖状原文"]', '亚军');
      await p.click('#qSave'); await p.waitForTimeout(800);
    }));
    res.push(await shot(browser, '4-list' + s, T, 'list', dark, 1280));
    res.push(await shot(browser, '5-queue' + s, B, 'approve', dark, 1280));
    res.push(await shot(browser, '6-approve' + s, B, 'approve', dark, 1280, click('[data-dir]')));
    res.push(await shot(browser, 'd1-disc' + s, DIS, '', dark, 1280, async p => { await p.locator('[data-x]').nth(0).check(); await p.locator('[data-x]').nth(1).check(); }));
    res.push(await shot(browser, 'd2-disc-saved' + s, DIS, 'disc', dark, 1280, async p => { await p.locator('[data-x]').nth(0).check(); await p.locator('[data-x]').nth(2).check(); await p.click('#xs'); await p.waitForTimeout(500); }));
    res.push(await shot(browser, 'd3-disc-done' + s, DIS, 'disc', dark, 1280, async p => { await p.click('[data-dt="done"]'); await p.locator('[data-un]').first().click(); }));
    res.push(await shot(browser, 'd5-disc-back' + s, DIS, 'disc', dark, 1280, async p => { await p.locator('[data-x]').nth(0).check(); await p.locator('[data-bk]').nth(3).click(); }));
    res.push(await shot(browser, 'd6-disc-returned' + s, DIS, 'disc', dark, 1280, async p => { await p.locator('[data-bk]').nth(1).click(); await p.fill('#bkRow input[type=text]', '测试原因'); await p.click('#bkRow .danger'); await p.waitForTimeout(500); }));
    res.push(await shot(browser, 'd4-dash' + s, T, 'dash', dark, 1280, click('[data-ho]')));
    res.push(await shot(browser, '7-admin-rewards' + s, ADM, 'admin', dark, 1280, click('[data-tab="rewards"]')));
  }
  res.push(await shot(browser, '8-admin-set', ADM, 'admin', false, 1280));
  res.push(await shot(browser, '9-admin-import', ADM, 'admin', false, 1280, async p => { await p.click('[data-tab="import"]'); await p.fill('#imT', '全国测试数学比赛\n州际测试科学展\tState Test Science Fair\n州际测试科学展览'); await p.click('#imP'); await p.waitForTimeout(400); }));
  res.push(await shot(browser, 'm-disc', DIS, '', false, 390));
  res.push(await shot(browser, 'm-dash', T, 'dash', false, 390));
  res.push(await shot(browser, 'm-comp', T, '', false, 390, async p => { await p.locator('[data-open]:has-text("第12届")').first().click(); await p.waitForTimeout(500); }));
  // 年份锁：锁住今年再看一次（登记表单、比赛页、记录、审批）
  ctx.__books['TESTTESTTESTTESTTESTTEST']['年份'] = [['年份', '状态', '操作人', '时间', '原因'], [ctx.thisYear_(), '锁住', '', '', '']];
  const open12 = async p => { await p.locator('[data-open]:has-text("第12届")').first().click(); await p.waitForTimeout(500); };
  const { CACHE } = require('./run_tests.js'); CACHE.clear();
  for (const [s, dark, w] of [['', false, 1280], ['-dark', true, 1280], ['-m', false, 390]]) {
    res.push(await shot(browser, 'k1-comp' + s, T, '', dark, w, open12));
    res.push(await shot(browser, 'k2-list' + s, T, 'list', dark, w));
    res.push(await shot(browser, 'k3-approve' + s, B, 'approve', dark, w, click('[data-dir]')));
    res.push(await shot(browser, 'k4-newcomp' + s, T, '', dark, w, click('[data-newc]')));
  }
  res.push(await shot(browser, 'k5-meetings', ADM, 'admin', false, 1280, async p => { await p.click('[data-tab="meetings"]'); await p.waitForTimeout(300); await p.click('#tMore'); }));
  await browser.close();
  res.forEach(r => console.log(r.name.padEnd(20), r.errs.length ? '错误：' + r.errs.join(' | ') : '无错误', r.wide ? '（要左右拉）' : '', r.old.length ? '（旧写法：' + r.old.slice(0, 5).join(' ') + '）' : ''));
})();
