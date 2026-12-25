// Added by ferdium-autobuild (see .github/patches/start-switches). Not part of official Ferdium.
//
// Must be the very first import of src/index.ts: Electron runs this file before Chrome opens the
// remote-control port, so ending the program here keeps that port closed.

import { app, dialog } from 'electron';
import { findRefusedSwitches } from './startSwitches';

// "electron <folder>" (development and tests) has arguments of its own. A finished Ferdium.exe
// loads only its own app file, so process.defaultApp is never set there.
const refused = process.defaultApp
  ? []
  : findRefusedSwitches(process.argv.slice(1));

// Second look, at Chrome's own reading of the command line
for (const name of ['remote-debugging-port', 'remote-debugging-pipe']) {
  if (app.commandLine.hasSwitch(name) && !refused.includes(`--${name}`)) {
    refused.push(`--${name}`);
  }
}

if (refused.length > 0) {
  dialog.showErrorBox(
    'Ferdium did not start',
    `Ferdium was started with a switch that it does not accept:\n\n${refused.slice(0, 5).join('\n')}\n\nSuch a switch can let another program control Ferdium or turn off its protections.\n\nIf you did not add it yourself, a program on this computer did. Run a virus scan, and start Ferdium from the Start menu.`,
  );
  app.exit(1);
  // This early, app.exit() ends the program at once. If that ever changes, this still does.
  process.kill(process.pid, 'SIGKILL');
}
