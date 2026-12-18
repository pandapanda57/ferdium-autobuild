// Password Lock inactivity timer fix for Ferdium's src/stores/SettingsStore.ts
// (upstream bug: ferdium/ferdium-app issue 2576, "lock triggers randomly while typing").
//
// Upstream code starts a new timer on every window "blur" but clears only the newest one on
// "focus". A second blur without a focus in between leaves the older timer running, so it can
// lock Ferdium while the user works in it.
//
// The patched code keeps the same rule ("lock N minutes after the window lost focus") and is
// never later than that rule:
//   - one timer per period without focus, counted from the FIRST blur (a later blur in the same
//     period does not move the deadline);
//   - focus stops the timer and ends the period;
//   - at the deadline it locks unless the window has focus at that moment (the window is in use);
//   - a check every 30 s starts the period if a blur event never arrived (upstream never locks
//     in that case);
//   - no new timer while Ferdium is already locked (upstream's extra lock there does nothing).
// Lock on startup, the lock shortcut and the lock button are not touched.
//
// Usage: node apply.js <path to src/stores/SettingsStore.ts>
'use strict';

const fs = require('fs');

const ORIGINAL = `    // Inactivity lock timer
    let inactivityTimer;
    getCurrentWindow().on('blur', () => {
      if (
        this.all.app.isLockingFeatureEnabled &&
        this.all.app.inactivityLock !== 0
      ) {
        inactivityTimer = setTimeout(
          () => {
            this.actions.settings.update({
              type: 'app',
              data: {
                locked: true,
              },
            });
          },
          this.all.app.inactivityLock * 1000 * 60,
        );
      }
    });
    getCurrentWindow().on('focus', () => {
      if (inactivityTimer) {
        clearTimeout(inactivityTimer);
      }
    });
`;

const PATCHED = `    // Inactivity lock timer (patched by ferdium-autobuild, see .github/patches/inactivity-lock)
    // One timer per period without focus, counted from the first blur of that period.
    let inactivityTimer;
    let unfocusedSince = 0; // 0 = the window has focus
    let lockAfterMs = 0;
    const checkInactivity = () => {
      inactivityTimer = undefined;
      if (unfocusedSince === 0) {
        return;
      }
      if (getCurrentWindow().isFocused()) {
        // The window is in use: this period without focus has ended.
        unfocusedSince = 0;
        return;
      }
      const msLeft = unfocusedSince + lockAfterMs - Date.now();
      if (msLeft > 0) {
        inactivityTimer = setTimeout(checkInactivity, msLeft);
        return;
      }
      // Close this period, so a missed focus event can never leave the timer off for good.
      unfocusedSince = 0;
      this.actions.settings.update({
        type: 'app',
        data: {
          locked: true,
        },
      });
    };
    const startUnfocusedPeriod = () => {
      if (
        unfocusedSince !== 0 ||
        this.all.app.locked ||
        !this.all.app.isLockingFeatureEnabled ||
        this.all.app.inactivityLock === 0
      ) {
        // A period is already running (keep its earlier deadline), Ferdium is already locked,
        // or no inactivity lock is set.
        return;
      }
      unfocusedSince = Date.now();
      lockAfterMs = this.all.app.inactivityLock * 1000 * 60;
      inactivityTimer = setTimeout(checkInactivity, lockAfterMs);
    };
    getCurrentWindow().on('blur', startUnfocusedPeriod);
    getCurrentWindow().on('focus', () => {
      unfocusedSince = 0;
      if (inactivityTimer) {
        clearTimeout(inactivityTimer);
        inactivityTimer = undefined;
      }
    });
    // Starts the period if a blur event never arrived.
    setInterval(() => {
      if (unfocusedSince === 0 && !getCurrentWindow().isFocused()) {
        startUnfocusedPeriod();
      }
    }, 30 * 1000);
`;

const count = (text, part) => text.split(part).length - 1;

function apply(file) {
  const raw = fs.readFileSync(file, 'utf8');
  const crlf = raw.includes('\r\n');
  const src = raw.replace(/\r\n/g, '\n');
  if (count(src, ORIGINAL) !== 1) {
    throw new Error(
      `inactivity-lock: expected the upstream timer code exactly once in ${file}, found ${count(src, ORIGINAL)}. ` +
        'Upstream changed this code: review the patch before building.',
    );
  }
  const out = src.replace(ORIGINAL, () => PATCHED);
  if (count(out, PATCHED) !== 1 || count(out, ORIGINAL) !== 0) {
    throw new Error('inactivity-lock: patch did not apply exactly once');
  }
  fs.writeFileSync(file, crlf ? out.replace(/\n/g, '\r\n') : out);
  console.log(`Patched the Password Lock inactivity timer in ${file}`);
}

module.exports = { ORIGINAL, PATCHED };

if (require.main === module) {
  if (!process.argv[2]) {
    console.error('usage: node apply.js <src/stores/SettingsStore.ts>');
    process.exit(2);
  }
  try {
    apply(process.argv[2]);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
