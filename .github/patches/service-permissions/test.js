// Test for the service permission guard. Runs the REAL permissionGuard.ts and the REAL patched code
// from src/index.ts against stand-ins for Electron's dialog, session and files.
//
// Usage: node test.js <patched ferdium checkout> [<original src/index.ts>]
'use strict';

const fs = require('fs');
const path = require('path');
const { stripTypeScriptTypes } = require('module');

const root = process.argv[2];
const originalIndex = process.argv[3];
const read = file => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
const strip = code => stripTypeScriptTypes(code);

const loadGuard = () => {
  const code = strip(read(path.join(root, 'src/electron/permissionGuard.ts'))).replace(/^export /gm, '');
  return new Function(`${code}\nreturn { createPermissionGuard, isGuardedPermission, permissionQuestion };`)();
};

const between = (text, from, to, file) => {
  const a = text.indexOf(from);
  const b = text.indexOf(to, a);
  if (a < 0 || b < 0) throw new Error(`markers not found in ${file}: ${from.trim()} ... ${to.trim()}`);
  return text.slice(a, b);
};

const SETUP = '  // Service permission guard (patched by ferdium-autobuild';
const LISTENER = "  app.on('web-contents-created', (_e, contents) => {";
const HANDLERS = '      const ses = contents.session;';
const HANDLERS_END = '      contents.setWindowOpenHandler(';

// One Ferdium "run": the files survive between runs, everything else starts fresh.
function start(files, answers = [], settings = {}, visible = true) {
  const index = read(path.join(root, 'src/index.ts'));
  const world = { questions: [], settings, visible, onAsk: null, open: 0, mostOpen: 0 };
  const env = {
    ...loadGuard(),
    basename: path.win32.basename,
    userDataPath: (...parts) => parts.join('/'),
    readJsonSync: file => (files[file] === undefined ? null : JSON.parse(files[file])),
    outputJsonSync: (file, data) => {
      files[file] = JSON.stringify(data);
    },
    retrieveSettingValue: (key, fallback) => world.settings[key] ?? fallback,
    DEFAULT_APP_SETTINGS: { isLockingFeatureEnabled: false, locked: false },
    mainWindow: { isDestroyed: () => false, isVisible: () => world.visible },
    dialog: {
      showMessageBox: async (...args) => {
        const question = args[args.length - 1];
        world.questions.push({ ...question, hasParent: args.length === 2 });
        world.mostOpen = Math.max(world.mostOpen, ++world.open);
        await new Promise(resolve => setImmediate(resolve));
        world.open--;
        world.onAsk?.();
        const answer = answers.shift();
        if (answer === undefined) throw new Error('unexpected question: ' + question.message);
        if (answer === 'crash') throw new Error('dialog failed');
        return { response: { allow: 0, block: 1, later: 2, esc: question.cancelId }[answer] };
      },
    },
    debug: () => {},
  };
  const setup = strip(between(index, SETUP, LISTENER, 'index.ts'));
  const handlers = strip(between(index, HANDLERS, HANDLERS_END, 'index.ts'));
  const names = Object.keys(env);
  const attach = new Function(...names, `${setup}\nreturn contents => {\n${handlers}\n};`)(...names.map(n => env[n]));
  world.service = name => {
    const ses = {
      storagePath: `C:\\Users\\x\\AppData\\Roaming\\Ferdium\\Partitions\\${name}`,
      setPermissionRequestHandler: fn => (ses.onRequest = fn),
      setPermissionCheckHandler: fn => (ses.onCheck = fn),
    };
    attach({ session: ses });
    const page = { dead: false, isDestroyed: () => page.dead, getURL: () => 'https://a.example/' };
    return {
      page,
      request: (permission, details = {}) =>
        new Promise(resolve => ses.onRequest(page, permission, resolve, { isMainFrame: true, ...details })),
      check: (permission, origin, details = {}) => ses.onCheck(page, permission, origin, details),
    };
  };
  return world;
}

const A = 'https://a.example/';
const B = 'https://b.example/';
const media = (site, ...types) => ['media', { securityOrigin: site, requestingUrl: site + 'page', mediaTypes: types }];
const screen = site => ['display-capture', { securityOrigin: site, requestingUrl: site, mediaTypes: ['video'] }];
const clip = site => ['clipboard-read', { requestingUrl: site + 'page?q=1' }];

let passed = 0;
const failures = [];
const eq = (name, got, want) => {
  if (JSON.stringify(got) === JSON.stringify(want)) passed++;
  else failures.push(`${name}: got ${JSON.stringify(got)}, wanted ${JSON.stringify(want)}`);
};
const STORE = 'config/service-permissions.json';

const tests = {
  async 'allow is asked once and survives a restart'() {
    const files = {};
    let w = start(files, ['allow']);
    let s = w.service('service-1');
    eq('first', await s.request(...media(A, 'audio')), true);
    eq('second', await s.request(...media(A, 'audio')), true);
    eq('questions', w.questions.length, 1);
    w = start(files, []);
    s = w.service('service-1');
    eq('after restart', await s.request(...media(A, 'audio')), true);
    eq('no question', w.questions.length, 0);
  },
  async 'block is asked once and survives a restart'() {
    const files = {};
    eq('blocked', await start(files, ['block']).service('service-1').request(...media(A, 'video')), false);
    const w = start(files, []);
    eq('after restart', await w.service('service-1').request(...media(A, 'video')), false);
    eq('no question', w.questions.length, 0);
  },
  async 'not now and Esc block until restart, then ask again'() {
    for (const answer of ['later', 'esc']) {
      const files = {};
      let w = start(files, [answer]);
      const s = w.service('service-1');
      eq(answer, await s.request(...media(A, 'audio')), false);
      eq(answer + ' repeat', await s.request(...media(A, 'audio')), false);
      eq(answer + ' questions', w.questions.length, 1);
      eq(answer + ' not saved', files[STORE], undefined);
      w = start(files, ['allow']);
      eq(answer + ' asks again', await w.service('service-1').request(...media(A, 'audio')), true);
    }
  },
  async 'an answer counts only for its own kind, site and service'() {
    const w = start({}, ['allow', 'block', 'block', 'block']);
    const s = w.service('service-1');
    eq('microphone', await s.request(...media(A, 'audio')), true);
    eq('camera asks', await s.request(...media(A, 'video')), false);
    eq('other site asks', await s.request(...media(B, 'audio')), false);
    eq('other service asks', await w.service('service-2').request(...media(A, 'audio')), false);
    eq('questions', w.questions.length, 4);
    eq('first answer still valid', await s.request(...media(A, 'audio')), true);
  },
  async 'camera and microphone together ask only for what is open'() {
    const w = start({}, ['allow', 'allow', 'block']);
    const s = w.service('service-1');
    await s.request(...media(A, 'audio'));
    eq('both', await s.request(...media(A, 'audio', 'video')), true);
    eq('second question', w.questions[1].message, 'Allow https://a.example to use your camera?');
    eq('both new', await s.request(...media(B, 'audio', 'video')), false);
    eq('third question', w.questions[2].message, 'Allow https://b.example to use your camera and your microphone?');
  },
  async 'one blocked kind blocks the pair without a question'() {
    const w = start({}, ['block']);
    const s = w.service('service-1');
    await s.request(...media(A, 'video'));
    eq('pair', await s.request(...media(A, 'audio', 'video')), false);
    eq('questions', w.questions.length, 1);
  },
  async 'media without types asks for both'() {
    const w = start({}, ['allow']);
    await w.service('service-1').request('media', { securityOrigin: A });
    eq('question', w.questions[0].message, 'Allow https://a.example to use your camera and your microphone?');
  },
  async 'screen is asked every time and never saved as allowed'() {
    const files = {};
    let w = start(files, ['allow', 'allow', 'block']);
    let s = w.service('service-1');
    eq('one', await s.request(...screen(A)), true);
    eq('two', await s.request(...screen(A)), true);
    eq('nothing saved', JSON.parse(files[STORE] ?? '{}'), {});
    eq('three', await s.request(...screen(A)), false);
    eq('blocked now', await s.request(...screen(A)), false);
    eq('questions', w.questions.length, 3);
    files[STORE] = JSON.stringify({ 'service-1|https://a.example|screen': 'allow' });
    w = start(files, ['block']);
    eq('edited file is ignored', await w.service('service-1').request(...screen(A)), false);
    eq('asked', w.questions.length, 1);
  },
  async 'clipboard contents ask, writing does not'() {
    const w = start({}, ['allow']);
    const s = w.service('service-1');
    eq('undecided check', s.check('clipboard-read', A, { embeddingOrigin: A }), false);
    eq('read', await s.request(...clip(A)), true);
    eq('question', w.questions[0].message, 'Allow https://a.example to read the contents of your clipboard?');
    eq('check after allow', s.check('clipboard-read', A), true);
    eq('write', await s.request('clipboard-sanitized-write', { requestingUrl: A }), true);
    eq('questions', w.questions.length, 1);
  },
  async 'status checks'() {
    const w = start({}, ['allow', 'block']);
    const s = w.service('service-1');
    eq('query, undecided', s.check('media', A, { mediaType: 'audio', embeddingOrigin: A }), true);
    eq('device names, undecided', s.check('media', A, { mediaType: 'audio', securityOrigin: A }), false);
    await s.request(...media(A, 'audio'));
    eq('device names, allowed', s.check('media', A, { mediaType: 'audio', securityOrigin: A }), true);
    eq('camera still undecided', s.check('media', A, { mediaType: 'video', securityOrigin: A }), false);
    await s.request(...media(A, 'video'));
    eq('query, blocked', s.check('media', A, { mediaType: 'video', embeddingOrigin: A }), false);
    eq('a check never asks', w.questions.length, 2);
  },
  async 'Password Lock refuses without a question or a memory'() {
    const files = {};
    const w = start(files, ['allow', 'allow'], { isLockingFeatureEnabled: true, locked: true });
    const s = w.service('service-1');
    eq('locked', await s.request(...media(A, 'audio')), false);
    eq('no question', w.questions.length, 0);
    w.settings.locked = false;
    w.onAsk = () => (w.settings.locked = true);
    eq('locked while open', await s.request(...media(A, 'audio')), false);
    eq('not saved', files[STORE], undefined);
    w.onAsk = null;
    w.settings.locked = false;
    eq('unlocked', await s.request(...media(A, 'audio')), true);
    const off = start({}, ['allow'], { isLockingFeatureEnabled: false, locked: true });
    eq('old lock flag, lock is off', await off.service('service-1').request(...media(A, 'audio')), true);
  },
  async 'only web sites can be allowed'() {
    const w = start({}, []);
    const s = w.service('service-1');
    for (const url of ['file:///C:/x.html', 'about:blank', 'data:text/html,x', 'not a url', '', undefined]) {
      eq(`request ${url}`, await s.request('media', { securityOrigin: url, mediaTypes: ['audio'] }), false);
      eq(`check ${url}`, s.check('media', url, { mediaType: 'audio', embeddingOrigin: A }), false);
    }
    eq('no question', w.questions.length, 0);
  },
  async 'questions come one at a time and equal requests share one answer'() {
    const w = start({}, ['allow', 'block']);
    const s = w.service('service-1');
    const all = await Promise.all([
      s.request(...media(A, 'audio')),
      s.request(...media(A, 'audio')),
      s.request(...media(B, 'audio')),
      s.request(...media(A, 'audio')),
    ]);
    eq('answers', all, [true, true, false, true]);
    eq('questions', w.questions.length, 2);
    eq('open at the same time', w.mostOpen, 1);
  },
  async 'closed page and failed dialog count as no'() {
    const w = start({}, ['crash', 'allow']);
    const s = w.service('service-1');
    eq('crash', await s.request(...media(A, 'audio')), false);
    eq('next one works', await s.request(...media(A, 'audio')), true);
    const other = w.service('service-2');
    other.page.dead = true;
    eq('closed page', await other.request(...media(A, 'audio')), false);
    eq('questions', w.questions.length, 2);
  },
  async 'damaged file asks again'() {
    for (const text of ['{ broken', '[1,2]', '"x"', '{"service-1|https://a.example|microphone":"yes"}']) {
      const w = start({ [STORE]: text }, ['block']);
      eq(text, await w.service('service-1').request(...media(A, 'audio')), false);
      eq(text + ' asked', w.questions.length, 1);
    }
  },
  async 'the safe button is the default'() {
    for (const visible of [true, false]) {
      const w = start({}, ['later'], {}, visible);
      await w.service('service-1').request(...media(A, 'audio'));
      const q = w.questions[0];
      eq('default', q.buttons[q.defaultId], 'Not now');
      eq('cancel', q.buttons[q.cancelId], 'Not now');
      eq('attached only to a visible window', q.hasParent, visible);
    }
  },
  async 'other permissions keep the old rules'() {
    const w = start({}, []);
    const s = w.service('service-1');
    for (const p of ['notifications', 'fullscreen', 'pointerLock', 'idle-detection', 'clipboard-sanitized-write', 'speaker-selection']) {
      eq(p, [await s.request(p, { requestingUrl: A }), s.check(p, A)], [true, true]);
    }
    for (const p of ['hid', 'serial', 'usb']) eq(p, [await s.request(p), s.check(p, A)], [false, true]);
    for (const p of ['geolocation', 'midi', 'openExternal', 'fileSystem', 'deprecated-sync-clipboard-read']) {
      eq(p, [await s.request(p, { requestingUrl: A }), s.check(p, A)], [false, false]);
    }
    eq('no question', w.questions.length, 0);
  },
};

(async () => {
  for (const [name, run] of Object.entries(tests)) {
    const before = failures.length;
    try {
      await run();
    } catch (error) {
      failures.push(`${name}: ${error.message}`);
    }
    console.log(`${failures.length === before ? 'ok  ' : 'FAIL'} ${name}`);
  }
  if (originalIndex) {
    // Shows that the upstream code grants without a question, so this patch is still needed.
    const code = strip(between(read(originalIndex), HANDLERS, HANDLERS_END, originalIndex));
    const ses = { setPermissionRequestHandler: fn => (ses.on = fn), setPermissionCheckHandler() {} };
    new Function('contents', 'debug', code)({ session: ses }, () => {});
    let granted = false;
    ses.on({}, 'media', value => (granted = value));
    eq('original code grants the camera without a question', granted, true);
  }
  for (const failure of failures) console.error('FAILED', failure);
  console.log(`${passed} checks passed, ${failures.length} failed`);
  process.exit(failures.length > 0 ? 1 : 0);
})();
