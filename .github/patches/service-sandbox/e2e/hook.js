// End-to-end test of the service sandbox: runs the complete patched Ferdium with an empty profile,
// adds two services that show a local test page, and checks features and protections.
//
// Usage (the profile folder must not exist yet):
//   set FERDIUM_APPDATA_DIR=<empty test profile>  and  ELECTRON_IS_DEV=0
//   electron -r <this file> <built Ferdium: folder or app.asar>
//
// Nothing outside the test profile is touched: windows are invisible and never take the focus, and
// clipboard, notifications, browser and dialogs are replaced by recorders.
'use strict';

const fs = require('fs');
const http = require('http');
const path = require('path');
const electron = require('electron');

const { app, BrowserWindow, Menu, Notification, clipboard, dialog, shell, webContents, session } = electron;

const profile = process.env.FERDIUM_APPDATA_DIR;
// GitHub's machines are slower than a normal PC
const SLOW = process.env.CI ? 3 : 1;
const LIMIT_MS = 100_000 * SLOW;
const started = Date.now();
let failed = 0;
let passed = 0;

// Everything that is printed, so that a failure on GitHub shows the whole story as one annotation
// (readable without a sign-in)
const report = [];
const say = text => {
  report.push(text);
  console.log(text);
};

const finish = text => {
  if (text) {
    failed++;
    say(`FAIL ${text}`);
  }
  say(`${passed} checks passed, ${failed} failed, ${((Date.now() - started) / 1000).toFixed(0)} s`);
  if (failed > 0 && process.env.GITHUB_ACTIONS) {
    const text = report.filter(line => !line.startsWith('ok ')).join('\n').slice(-6000);
    console.log(`::error title=Sandbox test::${text.replaceAll('%', '%25').replaceAll('\r', '').replaceAll('\n', '%0A')}`);
  }
  app.exit(failed > 0 ? 1 : 0);
};
if (!profile || process.env.ELECTRON_IS_DEV !== '0' || fs.existsSync(profile)) {
  console.log('Needs FERDIUM_APPDATA_DIR (a folder that does not exist yet) and ELECTRON_IS_DEV=0');
  process.exit(2);
}
setTimeout(() => finish(`no result after ${LIMIT_MS / 1000} s`), LIMIT_MS);
// Ferdium carries on after such an error, so it is reported but does not end the test
process.on('uncaughtException', error => say(`     error in Ferdium's main process: ${error.stack}`));
process.on('unhandledRejection', error => say(`     rejected promise in Ferdium's main process: ${error?.stack ?? error}`));

const check = (name, got, want = true) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) passed++;
  else failed++;
  say(ok ? `ok   ${name}` : `FAIL ${name}: got ${JSON.stringify(got)}, wanted ${JSON.stringify(want)}`);
};
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const until = async (name, test, ms = 6_000) => {
  const end = Date.now() + ms * SLOW;
  let last;
  while (Date.now() < end) {
    try {
      last = await test();
      if (last) return last;
    } catch (error) {
      last = error.message;
    }
    await sleep(100);
  }
  throw new Error(`waited too long for: ${name} (last: ${JSON.stringify(last)})`);
};

// ---- recorders ------------------------------------------------------------------------------
const seen = { clipboard: [], notifications: [], opened: [], questions: [], menus: [], copyImage: 0, answers: [], requests: [], policy: [] };
clipboard.writeText = async text => void seen.clipboard.push(text);
Notification.prototype.show = function show() {
  seen.notifications.push([this.title, this.body]);
};
shell.openExternal = async url => void seen.opened.push(url);
dialog.showMessageBox = async (...args) => {
  const options = args.at(-1);
  seen.questions.push(options.message);
  return { response: seen.answers.length > 0 ? seen.answers.shift() : options.cancelId };
};
Menu.prototype.popup = function popup() {
  seen.menus.push(this);
};
// A simulated microphone: a build machine has none, and a real one must not be used
app.commandLine.appendSwitch('use-fake-device-for-media-stream');
// Another window may cover the test window; the pages must stay visible, or they drop mouse clicks
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.on('browser-window-created', (_e, window) => {
  window.setOpacity(0);
  window.setFocusable(false);
  window.setSkipTaskbar(true);
  window.show = () => window.showInactive();
  // Chromium reports every script that the page's own rules refuse
  window.webContents.on('console-message', event => {
    if (/content security policy|unsafe-eval/i.test(event.message)) seen.policy.push(event.message.slice(0, 200));
  });
});

// ---- test profile ---------------------------------------------------------------------------
const recipe = path.join(profile, 'recipes', 'dev', 'sandbox-test');
fs.mkdirSync(path.join(recipe, 'css'), { recursive: true });
fs.mkdirSync(path.join(profile, 'config'), { recursive: true });
fs.writeFileSync(path.join(profile, 'config', 'settings.json'), JSON.stringify({
  automaticUpdates: false,
  enableSystemTray: false,
  enableTranslator: true,
  universalDarkMode: true,
  darkMode: true,
}));
const files = {
  'package.json': JSON.stringify({
    id: 'sandbox-test',
    name: 'Sandbox test',
    version: '1.0.0',
    license: 'MIT',
    config: { serviceURL: 'http://127.0.0.1/', hasCustomUrl: true, hasDirectMessages: true, hasIndirectMessages: true, hasNotificationSound: true },
  }),
  'index.js': 'module.exports = Ferdium => class SandboxTest extends Ferdium {};',
  'helper.js': "module.exports = { word: 'helper' };",
  'service.css': '#styled { color: rgb(1, 2, 3); }',
  'css/deep.css': '#styled { background-color: rgb(4, 5, 6); }',
  'user.css': '#styled { font-weight: 700; }',
  'user.js': "module.exports = (config, Ferdium) => { document.documentElement.dataset.userJs = typeof Ferdium.setBadge; };",
  'darkmode.css': '#styled { outline-color: rgb(7, 8, 9); outline-style: solid; }',
  'inject.js': 'window.injectedByRecipe = typeof require;',
  'secret.txt': 'must not be handed over',
  'webview.js': `
const _path = _interopRequireDefault(require('path'));
function _interopRequireDefault(obj) { return obj && obj.__esModule ? obj : { default: obj }; }
module.exports = (Ferdium, settings) => {
  const data = document.documentElement.dataset;
  const tryTo = fn => { try { return String(fn()); } catch (error) { return 'refused: ' + error.message; } };
  data.runs = Number(data.runs || 0) + 1;
  data.dirname = __dirname;
  data.helper = require('./helper.js').word;
  data.fs = tryTo(() => typeof require('fs'));
  data.electron = tryTo(() => typeof require('electron'));
  data.secret = tryTo(() => typeof require('./secret.txt'));
  data.recipePath = settings.recipe.path;
  data.process = typeof process;
  Ferdium.injectCSS(_path.default.join(__dirname, 'service.css'), _path.default.join(__dirname, 'css', 'deep.css'));
  Ferdium.injectCSS(_path.default.join(__dirname, 'missing.css'));
  Ferdium.injectJSUnsafe(_path.default.join(__dirname, 'inject.js'));
  Ferdium.loop(() => Ferdium.setBadge(Ferdium.safeParseInt('3'), 1));
  Ferdium.setDialogTitle('Test title');
  // Plays a page that broke out of its own code and can send any message
  const ipc = Ferdium.ipcRenderer;
  document.addEventListener('abuse', async () => {
    const result = {};
    const invoke = async (name, ...args) => { try { const v = await ipc.invoke(name, ...args); result[name] = 'answered: ' + JSON.stringify(v)?.slice(0, 40); } catch (error) { result[name] = /may not use/.test(error.message) ? 'refused' : 'error: ' + error.message; } };
    ipc.send('updateAppSettings', { type: 'app', data: { beta: true, userAgentPref: 'abused' } });
    ipc.send('knownCertificateHosts', { knownHosts: ['*'], serviceId: settings.id });
    ipc.send('modifyRequestHeaders', { modifiedRequestHeaders: [], serviceId: settings.id });
    ipc.send('open-browser-window', { url: 'http://127.0.0.1:1/abuse', serviceId: settings.id });
    ipc.send('download-file', { url: 'http://127.0.0.1:1/abuse' });
    ipc.send('relaunch-app', { message: 'abuse' });
    ipc.send('set-spellchecker-locales', { locale: 'fr', serviceId: data.other });
    await invoke('get-desktop-capturer-sources');
    await invoke('clear-storage-data', { serviceId: null });
    await invoke('clear-cache', { serviceId: null });
    await invoke('download-folder-select');
    await invoke('clipboard-write-text', 'abuse');
    await invoke('translate', { text: 'x', translateToLanguage: 'en', translatorEngine: 'Google' });
    result.remote = JSON.stringify(ipc.sendSync('REMOTE_BROWSER_GET_BUILTIN', 'x', 'app'));
    result.remoteRequire = JSON.stringify(ipc.sendSync('REMOTE_BROWSER_REQUIRE', 'x', 'child_process'));
    ipc.sendToHost('avatar', 'file://server/share/x.png');
    ipc.sendToHost('new-window', 'file:///C:/Windows/System32/calc.exe');
    data.abuse = JSON.stringify(result);
  });
  document.addEventListener('honest', async () => {
    const result = {};
    result.language = await ipc.invoke('detect-language', { sample: 'This is a plain English sentence that is long enough to be recognised.' });
    result.find = typeof ipc.sendSync('find-in-page', 'needle', {});
    ipc.sendSync('stop-find-in-page', 'clearSelection');
    ipc.send('set-spellchecker-locales', { locale: 'de', serviceId: settings.id });
    data.honest = JSON.stringify(result);
  });
};`,
};
for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(recipe, name), text);

// ---- test page: very strict rules for scripts, as on ChatGPT-like sites -----------------------
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const page = title => `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head><body style="margin:0">
<p id="styled" style="height:40px;margin:0">needle in a page</p>
<a id="link" style="position:absolute;left:0;top:60px;width:200px;height:30px" href="/linked">link</a>
<img id="image" style="position:absolute;left:0;top:100px;width:100px;height:60px" src="/x.png">
<textarea id="text" style="position:absolute;left:0;top:180px;width:200px;height:60px">helllo</textarea></body></html>`;
const server = http.createServer((request, response) => {
  seen.requests.push(request.url);
  if (request.url === '/x.png') {
    response.writeHead(200, { 'content-type': 'image/png' });
    response.end(PNG);
    return;
  }
  response.writeHead(200, {
    'content-type': 'text/html; charset=utf-8',
    'content-security-policy': "default-src 'self'; script-src 'self'; style-src 'unsafe-inline'; require-trusted-types-for 'script'",
  });
  response.end(page(request.url));
});

// ---- helpers for the running Ferdium ----------------------------------------------------------
let main;
const inApp = code => main.webContents.executeJavaScript(`(async () => { ${code} })()`);
const inPage = (contents, code) => contents.executeJavaScript(`(async () => { ${code} })()`, true);
const isSandboxed = contents => app.getAppMetrics().find(m => m.pid === contents.getOSProcessId())?.sandboxed;
const services = () => webContents.getAllWebContents().filter(c => c.getType() === 'webview');
const rightClick = async (contents, x, y) => {
  const before = seen.menus.length;
  let sent = 0;
  await until('a right-click menu', () => {
    // A page that has not been drawn yet drops mouse events, so click again every second
    if (seen.menus.length === before && Date.now() - sent > 1000) {
      sent = Date.now();
      contents.sendInputEvent({ type: 'mouseDown', button: 'right', x, y, clickCount: 1 });
      contents.sendInputEvent({ type: 'mouseUp', button: 'right', x, y, clickCount: 1 });
    }
    return seen.menus.length > before;
  }, 10_000);
  return seen.menus.at(-1);
};
const item = (menu, label) => menu.items.find(entry => entry.label === label);
const readSettings = () => JSON.parse(fs.readFileSync(path.join(profile, 'config', 'settings.json'), 'utf8'));

async function run() {
  const origin = `http://127.0.0.1:${server.address().port}`;
  main = await until('the Ferdium window', () => BrowserWindow.getAllWindows().find(w => w.webContents.getURL().startsWith('file:')), 40_000);
  check('separate profile', path.resolve(app.getPath('userData')), path.resolve(profile));
  main.webContents.on('console-message', event => {
    if (event.level === 'error') say(`     app window: ${event.message.slice(0, 300)}`);
  });
  await until('the Ferdium app', () => inApp("return Boolean(window.ferdium?.stores?.services && window.ferdium.stores.settings.loaded !== false)"), 40_000);
  await inApp(`
    window.testNotifications = [];
    window.Notification = class {
      constructor(title, options) { window.testNotifications.push([title, options.body, options.icon]); }
      addEventListener(name, listener) { if (name === 'click') window.testNotificationClick = listener; }
    };
    const { shell } = require('electron');
    window.testOpened = [];
    shell.openExternal = async url => { window.testOpened.push(url); };
    const { actions } = window.ferdium;
    actions.settings.update({ type: 'app', data: { server: 'You are using Ferdium without a server' } });
    window.testLogin = () => actions.user.login({ email: 'ferdium@localhost', password: 'FERDIUM_' });`);
  let nextLogin = Date.now() + 500;
  await until('the local account', async () => {
    if (await inApp('return window.ferdium.stores.user.isLoggedIn && !window.ferdium.stores.services.allServicesRequest.isExecuting')) return true;
    // The local server may still be starting: try again every 4 seconds
    if (Date.now() > nextLogin) {
      nextLogin = Date.now() + 4000;
      await inApp('if (!window.ferdium.stores.user.isLoggedIn) window.testLogin();');
    }
    return false;
  }, 40_000);
  await sleep(500);
  for (const [recipeId, name] of [['sandbox-test', 'one'], ['franz-custom-website', 'two']]) {
    await inApp(`await window.ferdium.stores.services._createService({ recipeId: '${recipeId}', serviceData: { name: '${name}', customUrl: '${origin}/${name}', isDarkModeEnabled: true }, redirect: false });`);
  }
  await inApp("window.ferdium.stores.router.push('/');");
  const [one, two] = await until('two service pages', () => {
    const list = ['/one', '/two'].map(end => services().find(c => c.getURL() === origin + end));
    return list.every(Boolean) && list;
  }, 40_000);
  const serviceId = await inApp("return window.ferdium.stores.services.all.find(s => s.name === 'one').id");

  // ---- sandbox
  for (const [name, contents] of [['one', one], ['two', two]]) {
    check(`service ${name}: process is in the sandbox`, isSandboxed(contents));
    const prefs = contents.getLastWebPreferences();
    check(`service ${name}: settings`, [prefs.sandbox, prefs.nodeIntegration, prefs.contextIsolation], [true, false, true]);
  }
  check('only Ferdium\'s own window runs without the sandbox', webContents.getAllWebContents().filter(c => !isSandboxed(c)).map(c => c.id), [main.webContents.id]);

  // ---- recipe
  await until('the recipe script', () => inPage(one, 'return document.documentElement.dataset.runs'));
  const data = await inPage(one, 'return { ...document.documentElement.dataset }');
  check('recipe: no Node.js process', data.process, 'undefined');
  check('recipe: own files', [data.dirname, data.helper, data.recipePath], ['/recipe', 'helper', '/recipe']);
  check('recipe: no other modules', [data.fs, data.electron, data.secret].map(x => x.startsWith('refused')), [true, true, true]);
  const style = await inPage(one, "const s = getComputedStyle(document.querySelector('#styled')); return [s.color, s.backgroundColor, s.fontWeight]");
  check('recipe: styles, also from a subfolder and user.css', style, ['rgb(1, 2, 3)', 'rgb(4, 5, 6)', '700']);
  check('recipe: user.js', await until('user.js', () => inPage(one, 'return document.documentElement.dataset.userJs')), 'function');
  check('recipe: script for the page itself', await until('inject.js', () => inPage(one, 'return window.injectedByRecipe')), 'undefined');
  check('page sees no Node.js and no leftovers', await inPage(one, "return [typeof require, typeof process, Object.keys(window).filter(k => /recipe/i.test(k) && k !== 'injectedByRecipe')]"), ['undefined', 'undefined', []]);
  await until('the badge', () => inApp(`return window.ferdium.stores.services.one('${serviceId}').unreadDirectMessageCount === 3`));
  check('badge and title', await inApp(`const s = window.ferdium.stores.services.one('${serviceId}'); return [s.unreadDirectMessageCount, s.unreadIndirectMessageCount, s.dialogTitle]`), [3, 1, 'Test title']);

  // ---- dark mode
  check('dark mode: style of the recipe', await until('darkmode.css', () => inPage(one, "return getComputedStyle(document.querySelector('#styled')).outlineColor === 'rgb(7, 8, 9)'")), true);
  check('dark mode: Dark Reader', await until('Dark Reader', () => inPage(two, "return document.querySelectorAll('style.darkreader').length > 0")), true);

  // ---- notifications, windows, links
  await inPage(one, "window.testNotification = new Notification('Hello', { body: 'World', icon: 'file://server/share/x.png' }); window.testNotification.onclick = () => { document.documentElement.dataset.clicked = 'yes'; };");
  const shown = await until('a notification', () => inApp('return window.testNotifications[0]'));
  check('notification: text', shown.slice(0, 2), ['Hello', 'World']);
  check('notification: no icon from a network share', String(shown[2]).includes('server/share'), false);
  await inApp('window.testNotificationClick();');
  check('notification: click reaches the page', await until('the click', () => inPage(one, 'return document.documentElement.dataset.clicked')), 'yes');
  await inPage(one, `window.open('${origin}/outside');`);
  check('link for the browser', await until('a link', () => inApp('return window.testOpened[0]')), `${origin}/outside`);
  await inPage(one, `window.open('${origin}/popup', 'popup', 'width=300,height=200');`);
  const popup = await until('a pop-up', () => webContents.getAllWebContents().find(c => c.getURL() === `${origin}/popup`));
  const remoteServer = require(require.resolve('@electron/remote/dist/src/main/server', { paths: [app.getAppPath()] }));
  const hasRemote = contents => Boolean(remoteServer.isRemoteModuleEnabled(contents));
  check('pop-up: sandbox, same sign-in, no remote control', [isSandboxed(popup), popup.session === one.session, hasRemote(popup)], [true, true, false]);
  check('remote control: only Ferdium\'s own window', [main.webContents, one, two].map(hasRemote), [true, false, false]);
  BrowserWindow.fromWebContents(popup)?.destroy();

  // ---- microphone question
  seen.answers.push(1);
  const media = await inPage(one, "try { await navigator.mediaDevices.getUserMedia({ audio: true }); return 'allowed'; } catch (error) { return error.name; }");
  check('microphone: asked, and blocked after "Block"', [seen.questions.at(-1), media], [`Allow ${origin} to use your microphone?`, 'NotAllowedError']);

  // ---- right-click menu
  await inApp(`window.ferdium.actions.service.setActive({ serviceId: '${serviceId}' });`);
  await until('a visible page', () => inPage(one, "return document.visibilityState === 'visible'"));
  let menu = await rightClick(one, 20, 70);
  check('menu on a link', menu.items.filter(i => i.type !== 'separator').map(i => i.label), ['Copy Link', 'Open Link', 'Go Back', 'Go Forward', 'Copy Page URL', 'Open in Browser', 'Open in Ferdium', 'Go to Home Page']);
  item(menu, 'Copy Link').click();
  await until('the copied link', () => seen.clipboard.length > 0);
  check('menu: copy link', [seen.clipboard.at(-1), seen.notifications.length], [`${origin}/linked`, readSettings().clipboardNotifications === false ? 1 : 0]);
  item(menu, 'Open Link').click();
  check('menu: open link', seen.opened.at(-1), `${origin}/linked`);
  item(menu, 'Copy Page URL').click();
  await until('the copied page address', () => seen.clipboard.length > 1);
  check('menu: copy page address', seen.clipboard.at(-1), `${origin}/one`);
  menu = await rightClick(one, 20, 120);
  one.copyImageAt = () => void seen.copyImage++;
  item(menu, 'Copy Image').click();
  check('menu on an image', [Boolean(item(menu, 'Copy Image Address')), seen.copyImage], [true, 1]);
  menu = await rightClick(one, 20, 200);
  check('menu in a text field', ['Cut', 'Copy', 'Paste'].map(label => Boolean(item(menu, label))), [true, true, true]);
  // Ferdium offers this only while the clipboard holds something; on a build machine it is empty
  check('menu: paste and match style', Boolean(item(menu, 'Paste and match style')), item(menu, 'Paste').enabled);
  await inPage(one, "const t = document.querySelector('#text'); t.focus(); t.select();");
  menu = await rightClick(one, 20, 190);
  check('menu on selected text', [menu.items.some(i => i.label.startsWith('Search with')), Boolean(item(menu, 'Translate to ...')?.submenu?.items.length > 10)], [true, true]);
  one.send('service-translate-popup', 'Translated <b>text</b>', false);
  check('translation is shown as text', await until('the translation', () => inPage(one, "return document.querySelector('#container-ferdium-translator p')?.textContent")), 'Translated <b>text</b>');

  // ---- messages that services need
  await inPage(one, "document.dispatchEvent(new Event('honest'));");
  check('needed messages work', JSON.parse(await until('honest messages', () => inPage(one, 'return document.documentElement.dataset.honest'))), { language: 'en', find: 'number' });
  check('spell check language', await until('spell check', () => one.session.getSpellCheckerLanguages().includes('de')), true);
  await inApp(`window.ferdium.stores.services.one('${serviceId}').webview.send('find-in-page');`);
  check('find box opens', await until('the find box', () => inPage(one, "return document.querySelectorAll('body > div input').length > 0")), true);

  // ---- messages that services must not send
  const windowsBefore = BrowserWindow.getAllWindows().length;
  const twoLanguages = JSON.stringify(two.session.getSpellCheckerLanguages());
  const openedBefore = await inApp('return window.testOpened.length');
  const iconBefore = await inApp(`return window.ferdium.stores.services.one('${serviceId}').iconUrl`);
  const questionsBefore = seen.questions.length;
  const otherId = await inApp("return window.ferdium.stores.services.all.find(s => s.name === 'two').id");
  await inPage(one, `document.documentElement.dataset.other = '${otherId}'; document.dispatchEvent(new Event('abuse'));`);
  const abuse = JSON.parse(await until('abuse', () => inPage(one, 'return document.documentElement.dataset.abuse')));
  await sleep(1000);
  check('refused: every other request', abuse, {
    'get-desktop-capturer-sources': 'refused',
    'clear-storage-data': 'refused',
    'clear-cache': 'refused',
    'download-folder-select': 'refused',
    'clipboard-write-text': 'refused',
    translate: 'refused',
    remote: 'null',
    remoteRequire: 'null',
  });
  check('refused: change of settings', [readSettings().beta, readSettings().userAgentPref === 'abused'], [false, false]);
  check('refused: new window, restart question, other service', [BrowserWindow.getAllWindows().length, seen.questions.length, JSON.stringify(two.session.getSpellCheckerLanguages())], [windowsBefore, questionsBefore, twoLanguages]);
  check('refused: file links and network-share icons', [await inApp('return window.testOpened.length'), await inApp(`return window.ferdium.stores.services.one('${serviceId}').iconUrl`)], [openedBefore, iconBefore]);
  check('Ferdium itself can still save settings', await (async () => {
    await inApp("window.ferdium.actions.settings.update({ type: 'app', data: { beta: true } });");
    return until('saved settings', () => readSettings().beta === true);
  })(), true);

  // ---- a tag that asks for more than it may have
  await inApp(`
    const tag = document.createElement('webview');
    tag.setAttribute('nodeintegration', '');
    tag.setAttribute('webpreferences', 'sandbox=0, contextIsolation=0, nodeIntegrationInSubFrames=1');
    tag.setAttribute('preload', 'file:///' + require('path').join(require('os').tmpdir(), 'other-preload.js').replaceAll('\\\\', '/'));
    tag.setAttribute('partition', 'persist:forced');
    tag.setAttribute('src', '${origin}/forced');
    document.body.append(tag);`);
  const forced = await until('the forced page', () => services().find(c => c.getURL() === `${origin}/forced`));
  const prefs = forced.getLastWebPreferences();
  check('sandbox is forced, unknown preload is removed', [isSandboxed(forced), prefs.sandbox, prefs.nodeIntegration, prefs.contextIsolation, prefs.preload ?? null], [true, true, false, true, null]);

  // ---- Ferdium's own window: it has full access to files, so it may only show and run its own code
  const home = main.webContents.getURL();
  for (const screen of ['recipes', 'recipes/all', 'services', 'user', 'team', 'app', 'support', 'invite']) {
    await inApp(`window.ferdium.stores.router.push('/settings/${screen}');`);
    await sleep(250);
  }
  await inApp("window.ferdium.stores.router.push('/');");
  check('own window: every screen works with the script rule', seen.policy, []);
  const leaks = await inApp(`
    window.leaks = [];
    const add = (tag, values) => document.body.append(Object.assign(document.createElement(tag), values));
    add('div', { innerHTML: '<img src="data:," onerror="window.leaks.push(1)"><a id="testlink" href="${origin}/away-link">x</a>' });
    add('script', { textContent: 'window.leaks.push(2)' });
    add('script', { src: '${origin}/own.js' });
    add('script', { src: 'data:text/javascript,window.leaks.push(3)' });
    add('iframe', { src: '${origin}/own-frame' });
    try { (0, eval)('window.leaks.push(4)'); } catch {}
    try { new Function('window.leaks.push(5)')(); } catch {}
    try { new Worker('data:text/javascript,1').onmessage = () => {}; window.leaks.push(6); } catch {}
    await new Promise(resolve => setTimeout(resolve, 700));
    return window.leaks;`);
  check('own window: injected scripts do not run', leaks.filter(n => n !== 6), []);
  check('own window: refused scripts are reported', seen.policy.length >= 6, true);
  await inApp("window.stillHere = 'yes'; document.querySelector('#testlink').click();");
  await sleep(300);
  await inApp(`location.href = '${origin}/away-code';`);
  await sleep(300);
  await inApp("location.href = 'file:///C:/Windows/win.ini';");
  await sleep(300);
  await inApp(`document.body.append(Object.assign(document.createElement('form'), { id: 'testform', action: '${origin}/away-form' })); document.querySelector('#testform').submit();`);
  await sleep(700);
  check('own window: cannot leave its page', [main.webContents.getURL().split('#')[0], await inApp('return window.stillHere')], [home.split('#')[0], 'yes']);
  const other = new BrowserWindow({ show: false });
  const loaded = await other.loadURL(`${origin}/away-window`).then(() => 'loaded', error => error.code);
  check('own window: no outside page in a new one either', loaded, 'ERR_BLOCKED_BY_CLIENT');
  other.destroy();
  check('own window: nothing outside was even asked for', seen.requests.filter(url => /own|away/.test(url)), []);

  await inApp("require('electron').ipcRenderer.send('openProcessManager');");
  // Its window is a class of its own, which BrowserWindow.getAllWindows() does not list
  const manager = await until('the process manager', () => webContents.getAllWebContents().find(c => c.getURL().endsWith('process-manager.html')));
  check('process manager still opens', await until('its table', () => manager.executeJavaScript("document.querySelectorAll('tr').length > 1")), true);
  manager.close();

  // ---- reload
  await inPage(one, "delete document.documentElement.dataset.runs; sessionStorage.setItem('x', '1');");
  one.reload();
  check('recipe runs again after a reload', await until('the recipe after a reload', () => inPage(one, 'return document.documentElement.dataset.runs')), '1');
  item(await rightClick(one, 20, 20), 'Go to Home Page').click();
  check('menu: go to home page', await until('the home page', () => one.getURL() === `${origin}/`), true);
  await inApp('window.beforeReload = true;');
  main.webContents.reload();
  check('Ferdium itself can still be reloaded', await until('Ferdium after a reload', () => inApp('return !window.beforeReload && Boolean(window.ferdium?.stores?.services)'), 20_000), true);
}

server.listen(0, '127.0.0.1');
app.whenReady().then(run).then(() => finish(), error => finish(error.stack));
