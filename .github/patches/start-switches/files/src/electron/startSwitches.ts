// Added by ferdium-autobuild (see .github/patches/start-switches). Not part of official Ferdium.
//
// Chrome has start switches that let another program control Ferdium (--remote-debugging-port) or
// that turn protections off (--no-sandbox, --disable-web-security, --proxy-server and many more).
// Password-stealing programs start an app with such a switch to take over its signed-in sessions.
// Ferdium needs none of them, so it accepts only the switches in this list.

const ALLOWED = new Set([
  'updated', // the installer starts Ferdium with it after an update
  'embedding', // Windows starts Ferdium with it after a click on a notification
  'reset-window', // taskbar menu: "Move Ferdium to Current Display"
  'quit', // taskbar menu: "Quit Ferdium"
  'devtools', // Ferdium's own switch: opens a visible window with developer tools
]);

// Chrome skips blanks before a switch, and on Windows it also accepts "-name" and "/name".
const SWITCH = /^[\s\p{C}\p{Z}]*(--|-|\/)/u;

/** Returns the switches that Ferdium must not be started with (without their values). */
export const findRefusedSwitches = (args: string[]): string[] =>
  args
    .filter(arg => SWITCH.test(arg))
    .filter(arg => {
      const name = /^(?:--|-|\/)([a-z][a-z-]*)$/i.exec(arg)?.[1];
      return name === undefined || !ALLOWED.has(name.toLowerCase());
    })
    .map(arg =>
      arg
        .split('=')[0]
        .replaceAll(/[^\w/-]/g, '')
        .slice(0, 60),
    );
