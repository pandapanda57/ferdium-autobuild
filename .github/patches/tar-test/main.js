// Tests the tar package where Ferdium really uses it: in an Electron window with Node access, with
// the exact options from src/api/server/ServerApi.ts.
//   1. Every packaged service script archive unpacks and has a readable package.json.
//   2. Archives that try to write outside their folder cannot do so.
//
// Usage: electron main.js <ferdium checkout>     (exit code 0 = passed)
'use strict';

const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');

const root = path.resolve(process.argv[process.argv.length - 1]);

// Runs inside the window.
async function inWindow(checkout) {
  const fs = require('fs');
  const os = require('os');
  const nodePath = require('path');
  const zlib = require('zlib');
  const tar = require(require.resolve('tar', { paths: [checkout] }));
  const version = JSON.parse(
    fs.readFileSync(nodePath.join(checkout, 'node_modules/tar/package.json'), 'utf8'),
  ).version;

  const source = fs.readFileSync(nodePath.join(checkout, 'src/api/server/ServerApi.ts'), 'utf8');
  const call = source.match(/await tar\.x\(\{([\s\S]*?)\}\);/);
  if (!call) throw new Error('tar.x call not found in ServerApi.ts');
  for (const option of ['file: archivePath', 'cwd: recipeTempDirectory', 'preservePaths: false', 'unlink: true', 'preserveOwner: false']) {
    if (!call[1].includes(option)) throw new Error(`ServerApi.ts no longer uses "${option}": update this test`);
  }
  const unpack = (file, cwd) =>
    tar.x({ file, cwd, preservePaths: false, unlink: true, preserveOwner: false, onwarn: () => {} });

  const work = fs.mkdtempSync(nodePath.join(os.tmpdir(), 'tar-test-'));

  // 1. Real archives
  const archives = nodePath.join(checkout, 'recipes/archives');
  const names = fs.readdirSync(archives).filter(name => name.endsWith('.tar.gz'));
  if (names.length < 50) throw new Error(`only ${names.length} archives found`);
  for (const name of names) {
    const cwd = nodePath.join(work, 'real', name);
    fs.mkdirSync(cwd, { recursive: true });
    await unpack(nodePath.join(archives, name), cwd);
    const id = JSON.parse(fs.readFileSync(nodePath.join(cwd, 'package.json'), 'utf8')).id;
    if (`${id}.tar.gz` !== name) throw new Error(`${name} unpacked to id "${id}"`);
  }

  // 2. Archives written by hand: one harmless (must unpack without an error), then hostile ones
  const header = (name, type, size, link = '') => {
    const b = Buffer.alloc(512);
    b.write(name, 0, 100);
    b.write('0000644\0', 100);
    b.write('0000000\0', 108);
    b.write('0000000\0', 116);
    b.write(size.toString(8).padStart(11, '0') + '\0', 124);
    b.write('00000000000\0', 136);
    b.write('        ', 148);
    b.write(type, 156);
    b.write(link, 157, 100);
    b.write('ustar\0' + '00', 257);
    b.write([...b].reduce((sum, byte) => sum + byte, 0).toString(8).padStart(6, '0') + '\0 ', 148);
    return b;
  };
  const file = (name, text = 'evil') => {
    const body = Buffer.alloc(512);
    body.write(text);
    return Buffer.concat([header(name, '0', text.length), body]);
  };
  const link = (name, to, type = '2') => header(name, type, 0, to);
  const outside = nodePath.join(work, 'outside');
  const slashes = p => p.replace(/\\/g, '/');
  const hostile = {
    'parent folder': [file('../evil.txt')],
    'parent folder, deeper': [file('a/../../evil.txt')],
    'backslashes': [file('..\\evil.txt')],
    'full path': [file(slashes(nodePath.join(outside, 'evil.txt')))],
    'link to parent': [link('l', '..'), file('l/evil.txt')],
    'link to full path': [link('l', slashes(outside)), file('l/evil.txt')],
    'chained links': [link('a', '.'), link('a/b', '..'), file('a/b/evil.txt')],
    'hard link': [link('h', '../canary.txt', '1'), file('h', 'overwritten')],
  };
  const plain = nodePath.join(work, 'plain');
  fs.mkdirSync(plain);
  fs.writeFileSync(plain + '.tar.gz', zlib.gzipSync(Buffer.concat([file('dir/good.txt', 'good'), Buffer.alloc(1024)])));
  await unpack(plain + '.tar.gz', plain);
  if (fs.readFileSync(nodePath.join(plain, 'dir/good.txt'), 'utf8') !== 'good') throw new Error('harmless archive did not unpack');

  for (const [name, entries] of Object.entries(hostile)) {
    const base = nodePath.join(work, 'hostile', name.replace(/\W+/g, '-'));
    const cwd = nodePath.join(base, 'target');
    fs.mkdirSync(cwd, { recursive: true });
    fs.mkdirSync(outside, { recursive: true });
    fs.writeFileSync(nodePath.join(base, 'canary.txt'), 'canary');
    const archive = nodePath.join(work, 'hostile.tar.gz');
    // The harmless last file proves that the archive itself was readable.
    fs.writeFileSync(archive, zlib.gzipSync(Buffer.concat([...entries, file('good.txt', 'good'), Buffer.alloc(1024)])));
    try {
      await unpack(archive, cwd);
      if (!fs.existsSync(nodePath.join(cwd, 'good.txt'))) throw new Error('unreadable');
    } catch (error) {
      if (error.message === 'unreadable') throw new Error(`"${name}": the harmless file is missing, so the test proves nothing`);
    }
    const around = fs.readdirSync(base).sort().join(',');
    if (around !== 'canary.txt,target') throw new Error(`"${name}" wrote outside its folder: ${around}`);
    if (fs.readFileSync(nodePath.join(base, 'canary.txt'), 'utf8') !== 'canary') throw new Error(`"${name}" changed a file outside`);
    if (fs.readdirSync(outside).length > 0) throw new Error(`"${name}" wrote to a full path`);
  }
  fs.rmSync(work, { recursive: true, force: true });
  return `tar ${version}: ${names.length} service archives unpacked, ${Object.keys(hostile).length} hostile archives contained`;
}

const finish = (code, text) => {
  (code === 0 ? console.log : console.error)(text);
  app.exit(code);
};
setTimeout(() => finish(1, 'tar test: no result after 120 s'), 120_000);

app.whenReady().then(async () => {
  const window = new BrowserWindow({
    show: false,
    webPreferences: { nodeIntegration: true, contextIsolation: false },
  });
  ipcMain.once('result', (_event, code, text) => finish(code, text));
  await window.loadURL('data:text/html,<title>tar test</title>');
  await window.webContents.executeJavaScript(
    `(${inWindow.toString()})(${JSON.stringify(root)}).then(
      text => require('electron').ipcRenderer.send('result', 0, text),
      error => require('electron').ipcRenderer.send('result', 1, 'tar test failed: ' + (error && error.stack || error)),
    ); undefined`,
  );
}).catch(error => finish(1, `tar test failed: ${error.stack || error}`));
