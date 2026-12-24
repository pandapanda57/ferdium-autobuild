// Loads the script of every packaged service in a sandboxed page with Ferdium's real service script,
// and fails if one of them needs something that the sandbox does not offer.
//
// Usage: electron recipes.js <built Ferdium: folder or app.asar> <folder with one folder per recipe> [--old] [--light] [--json=<file>]
//   --old   loads them the way official Ferdium does (no sandbox); used to compare both results
//   --light turns dark mode off
//   --json  writes the messages of every recipe to a file
'use strict';

const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs');
const http = require('http');
const path = require('path');

const args = process.argv.slice(process.argv.findIndex(a => path.basename(a) === path.basename(__filename)) + 1);
const [built, recipes] = args.filter(a => !a.startsWith('--')).map(a => path.resolve(a));
const old = args.includes('--old');
const dark = !args.includes('--light');
const json = args.find(a => a.startsWith('--json='))?.slice(7);
const PAGES = 8;
const started = Date.now();

const finish = (code, text) => {
  const line = `${text} (${((Date.now() - started) / 1000).toFixed(0)} s)`;
  console.log(line);
  if (code !== 0 && process.env.GITHUB_ACTIONS) {
    console.log(`::error title=Service scripts::${line.replaceAll('%', '%25').replaceAll('\r', '').replaceAll('\n', '%0A')}`);
  }
  app.exit(code);
};
const SLOW = process.env.CI ? 2 : 1;
setTimeout(() => finish(1, `recipes: no result after ${100 * SLOW} s`), 100_000 * SLOW);
app.setPath('userData', path.join(fs.mkdtempSync(path.join(require('os').tmpdir(), 'ferdium-recipes-')), 'profile'));

const preload = path.join(built, 'webview', 'recipe.js');
if (old) {
  const remote = require(require.resolve('@electron/remote/main', { paths: [built] }));
  remote.initialize();
  app.on('web-contents-created', (_e, contents) => remote.enable(contents));
}
// Messages that the service script sends at start
ipcMain.on('request-translation-cache', event => event.sender.send('translation-cache', {}));
ipcMain.on('set-spellchecker-locales', () => {});
ipcMain.on('clear-storage-data', () => {});

// Runs in the window that holds the pages
async function inWindow({ url, preload, old, dark, recipes, ids, pages, helper }) {
  const fs = require('fs');
  const path = require('path');
  const { readServiceFiles } = helper ? require(helper) : { readServiceFiles: () => undefined };
  const results = {};
  const queue = [...ids];

  const worker = async number => {
    const view = document.createElement('webview');
    view.setAttribute('preload', preload);
    view.setAttribute('partition', `persist:recipes-${number}`);
    if (old) view.setAttribute('nodeintegration', '');
    view.setAttribute('webpreferences', old ? 'contextIsolation=1' : 'contextIsolation=1, sandbox=1');
    let messages = [];
    let onMessage = () => {};
    view.addEventListener('console-message', event => {
      if (event.level >= 2 || event.level === 'error' || event.level === 'warning') messages.push(event.message);
    });
    view.addEventListener('ipc-message', event => onMessage(event.channel));
    const waitFor = (channel, ms) => new Promise(resolve => {
      const timer = setTimeout(() => resolve(false), ms);
      onMessage = name => {
        if (name === channel) {
          clearTimeout(timer);
          resolve(true);
        }
      };
    });
    let first = true;
    while (queue.length > 0) {
      const id = queue.shift();
      messages = [];
      const hello = waitFor('hello', 8000);
      if (first) {
        view.setAttribute('src', url);
        document.body.append(view);
        first = false;
      } else {
        view.reload();
      }
      const ready = await hello;
      const folder = path.join(recipes, id);
      const config = JSON.parse(fs.readFileSync(path.join(folder, 'package.json'), 'utf8'));
      const service = { id, name: id, team: '', url, spellcheckerLanguage: '', isDarkModeEnabled: dark, darkReaderSettings: { brightness: 100, contrast: 90, sepia: 10 }, trapLinkClicks: false };
      view.send('initialize-recipe', service, { id, name: config.name, version: config.version, path: folder }, readServiceFiles(folder));
      const alive = waitFor('alive', 1000);
      view.send('poll');
      results[id] = { ready, alive: await alive, messages };
    }
  };
  await Promise.all(Array.from({ length: pages }, (_x, number) => worker(number)));
  return results;
}

app.whenReady().then(async () => {
  const server = http.createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    response.end('<!doctype html><html><head><title>recipe test</title></head><body><div id="root"><a href="/x">link</a></div></body></html>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));

  const ids = fs.readdirSync(recipes).filter(id => fs.existsSync(path.join(recipes, id, 'webview.js')) && fs.existsSync(path.join(recipes, id, 'package.json')));
  if (ids.length < 400) return finish(1, `recipes: only ${ids.length} found in ${recipes}`);

  const window = new BrowserWindow({ show: false, webPreferences: { nodeIntegration: true, contextIsolation: false, webviewTag: true, backgroundThrottling: false } });
  await window.loadURL('data:text/html,<body></body>');
  const input = {
    url: `http://127.0.0.1:${server.address().port}/`,
    preload: `file:///${preload.replaceAll('\\', '/')}`,
    old,
    dark,
    recipes,
    ids,
    pages: PAGES,
    helper: old ? null : path.join(built, 'helpers', 'service-files-helpers.js'),
  };
  const results = await window.webContents.executeJavaScript(`(${inWindow.toString()})(${JSON.stringify(input)})`);
  if (json) fs.writeFileSync(json, JSON.stringify(results, null, 1));

  const bad = Object.entries(results).filter(([, r]) =>
    !r.ready || r.messages.some(m => /is not available: services run in a sandbox|Recipe script has an error|Recipe file not found|require is not defined|__dirname is not defined|process is not defined|Buffer is not defined|Unable to load preload/i.test(m)));
  const silent = Object.entries(results).filter(([, r]) => !r.alive).map(([id]) => id);
  for (const [id, r] of bad) console.log(`FAIL ${id}: ${r.ready ? r.messages.join(' | ').slice(0, 300) : 'page did not start'}`);
  console.log(`no answer to the first poll (script error on an empty page): ${silent.length}${silent.length > 0 ? `, for example ${silent.slice(0, 5).join(', ')}` : ''}`);
  const examples = bad.slice(0, 10).map(([id, r]) => `\n${id}: ${r.ready ? r.messages.join(' | ').slice(0, 200) : 'page did not start'}`).join('');
  return finish(bad.length > 0 ? 1 : 0, `recipes: ${ids.length} loaded, ${bad.length} failed${examples}`);
}).catch(error => finish(1, `recipes: ${error.stack}`));
