// Connects permissionGuard.ts to Ferdium's src/index.ts: camera, microphone, clipboard contents and
// screen capture are asked for instead of granted without a question. The other permissions keep
// Ferdium's own rules.
//
// Usage: node apply.js <path to the Ferdium checkout>
'use strict';

const fs = require('fs');
const path = require('path');

const EDITS = [
  {
    name: 'node:path import',
    from: "import { join } from 'node:path';\n",
    to: "import { basename, join } from 'node:path';\n",
  },
  {
    name: 'fs-extra import',
    from: "import { emptyDirSync, ensureFileSync } from 'fs-extra';\n",
    to: "import {\n  emptyDirSync,\n  ensureFileSync,\n  outputJsonSync,\n  readJsonSync,\n} from 'fs-extra';\n",
  },
  {
    name: 'guard import',
    from: "import './electron/exception';\n",
    to:
      "import './electron/exception';\n" +
      "import {\n  createPermissionGuard,\n  isGuardedPermission,\n  permissionQuestion,\n} from './electron/permissionGuard';\n",
  },
  {
    name: 'guard setup',
    from: `  app.on('web-contents-created', (_e, contents) => {
    if (contents.getType() === 'webview') {
`,
    to: `  // Service permission guard (patched by ferdium-autobuild, see .github/patches/service-permissions)
  const permissionsFile = userDataPath('config', 'service-permissions.json');
  const permissionGuard = createPermissionGuard({
    load: () => readJsonSync(permissionsFile, { throws: false }),
    save: decisions =>
      outputJsonSync(permissionsFile, decisions, { spaces: 2 }),
    isLocked: () =>
      retrieveSettingValue(
        'isLockingFeatureEnabled',
        DEFAULT_APP_SETTINGS.isLockingFeatureEnabled,
      ) === true &&
      retrieveSettingValue('locked', DEFAULT_APP_SETTINGS.locked) === true,
    ask: async (site, kinds) => {
      const question = {
        type: 'question' as const,
        title: 'Ferdium',
        ...permissionQuestion(site, kinds),
        buttons: ['Allow', 'Block', 'Not now'],
        // Enter or Esc while typing in a service must never allow anything.
        defaultId: 2,
        cancelId: 2,
        noLink: true,
      };
      const { response } =
        mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible()
          ? await dialog.showMessageBox(mainWindow, question)
          : await dialog.showMessageBox(question);
      return (['allow', 'block', 'later'] as const)[response] ?? 'later';
    },
  });

  app.on('web-contents-created', (_e, contents) => {
    if (contents.getType() === 'webview') {
`,
  },
  {
    name: 'request handler',
    from: `        ses.setPermissionRequestHandler((webContents, permission, callback) => {
          const allowedPermissions = [
            'media',
            'notifications',
            'fullscreen',
            'pointerLock',
            'display-capture',
            'idle-detection',
            'clipboard-read',
            'clipboard-sanitized-write',
            'speaker-selection',
          ];
`,
    to: `        const permissionService = basename(ses.storagePath || 'default');

        ses.setPermissionRequestHandler((webContents, permission, callback, details) => {
          if (isGuardedPermission(permission)) {
            permissionGuard
              .request({
                service: permissionService,
                permission,
                details,
                isAlive: () => Boolean(webContents) && !webContents.isDestroyed(),
              })
              .then(callback);
            return;
          }

          const allowedPermissions = [
            'notifications',
            'fullscreen',
            'pointerLock',
            'idle-detection',
            'clipboard-sanitized-write',
            'speaker-selection',
          ];
`,
  },
  {
    name: 'check handler',
    from: `        ses.setPermissionCheckHandler((_webContents, permission) => {
          const allowedChecks = [
            'media',
            'notifications',
            'fullscreen',
            'pointerLock',
            'display-capture',
            'idle-detection',
            'clipboard-read',
            'clipboard-sanitized-write',
            'hid',
`,
    to: `        ses.setPermissionCheckHandler((_webContents, permission, requestingOrigin, details) => {
          if (isGuardedPermission(permission)) {
            return permissionGuard.check({
              service: permissionService,
              permission,
              requestingOrigin,
              details,
            });
          }

          const allowedChecks = [
            'notifications',
            'fullscreen',
            'pointerLock',
            'idle-detection',
            'clipboard-sanitized-write',
            'hid',
`,
  },
];

const count = (text, part) => text.split(part).length - 1;

function apply(root) {
  const file = path.join(root, 'src', 'index.ts');
  const raw = fs.readFileSync(file, 'utf8');
  const crlf = raw.includes('\r\n');
  let src = raw.replace(/\r\n/g, '\n');
  for (const { name, from } of EDITS) {
    if (count(src, from) !== 1) {
      throw new Error(
        `service-permissions: expected the upstream code for "${name}" exactly once, found ${count(src, from)}. ` +
          'Upstream changed this code: review the patch before building.',
      );
    }
  }
  for (const { from, to } of EDITS) {
    src = src.replace(from, () => to);
  }
  for (const { name, to } of EDITS) {
    if (count(src, to) !== 1) {
      throw new Error(`service-permissions: "${name}" did not apply exactly once`);
    }
  }
  // A second place that grants permissions would bypass the guard.
  for (const call of ['setPermissionRequestHandler(', 'setPermissionCheckHandler(']) {
    if (count(src, `.${call}`) !== 1) {
      throw new Error(`service-permissions: expected one ${call}...) call in src/index.ts`);
    }
  }
  const target = path.join(root, 'src', 'electron', 'permissionGuard.ts');
  if (fs.existsSync(target)) {
    throw new Error(`service-permissions: ${target} already exists`);
  }
  fs.copyFileSync(path.join(__dirname, 'permissionGuard.ts'), target);
  fs.writeFileSync(file, crlf ? src.replace(/\n/g, '\r\n') : src);
  console.log('Patched src/index.ts: camera, microphone, clipboard and screen access now ask first');
}

if (require.main === module) {
  if (!process.argv[2]) {
    console.error('usage: node apply.js <ferdium checkout>');
    process.exit(2);
  }
  try {
    apply(process.argv[2]);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
