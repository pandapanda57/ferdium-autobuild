# ferdium-autobuild

**Unofficial personal builds of [Ferdium](https://github.com/ferdium/ferdium-app). Not affiliated with the Ferdium project.**

This repository holds only a GitHub Actions workflow and a few patch files. Every 6 hours the workflow checks for a new Electron patch release and, when there is one, rebuilds official Ferdium on it for Windows x64, then publishes the installer here as a release.

What each build changes compared with official Ferdium:

- **Electron** moved to the newest patch of a chosen major version (currently 45), for security fixes.
- **npm packages:** patch/minor security updates forced for shipped packages, and tar 8 for Ferdium's own code.
- **Electron fuses** (switches inside the program): run-as-Node, `NODE_OPTIONS` and the inspect arguments are off; cookie encryption is on.
- **Patches** in `.github/patches/`:
  - clipboard handler for the Electron 44+ clipboard API
  - recipe unpacking without `preservePaths`
  - a token check on Ferdium's built-in local server that rejects requests before body parsing
  - a fix for the Password Lock inactivity timer ([ferdium-app issue 2576](https://github.com/ferdium/ferdium-app/issues/2576): random locks while Ferdium is in use). The lock still comes no later than the "Lock after inactivity" setting.
  - a question before a service may use the camera, the microphone, the contents of the clipboard or the screen
  - the normal link check also for "open link in browser" in the right-click menu
  - the Chromium sandbox for every service page (see below)

Every build runs Ferdium's lint and tests, a real-framework test of the local-server token check, a simulated-clock test of the lock timer against the original code, tests of the permission question and the link check, a test of tar 8 in a real Electron window, and a check that the replaced package versions are gone. The finished program must have the right fuses, start, and stay open. It is also run with an empty profile and two test services: the features must work, and a service that tries to misuse Ferdium must be refused. Every packaged service script must load in the sandbox. Only then is it published.

The job that builds runs code from npm packages and has no right to change this repository. A separate job publishes the finished files and runs no code from npm packages.

## Service sandbox

Official Ferdium loads a script with full access to files and the system into every service page. That switches Chromium's sandbox off for these pages. Since r6, every service runs in the sandbox:

- The script is one file that can load only Electron's own page functions.
- Ferdium's window reads the files of a service and hands them over as text.
- The right-click menu runs in the main process. Services have no `@electron/remote` access.
- Services can send the main process only a few messages, with checked contents, and only about themselves.
- The main process forces the sandbox, whatever a page tag asks for.

Your own `user.js` files keep working, but can only require `path` and files in the same service folder.

The patches match the exact code of one official Ferdium version (`FERDIUM_BASE` in the workflow). A newer official version opens an issue here. Until the patches are adapted, builds go on with that version and new Electron versions.

## TEST versions

A push to a branch `test/...` publishes a pre-release. Ferdium's updater does not offer it. Its zip file runs beside the normal Ferdium with its own empty profile: unpack it and start `Start Ferdium TEST.cmd`.

## Before you update from r4 or older

Since r5, Ferdium encrypts its cookies. This is a one-way step: if you go back to r4 or older, you must sign in to your services again. Quit Ferdium and copy the folder `%APPDATA%\Ferdium` before you update.

## Permission answers

Ferdium remembers "Allow" and "Block" for each site in each service. It asks about the screen every time. To be asked again, quit Ferdium and delete `%APPDATA%\Ferdium\config\service-permissions.json`.

Builds are **unsigned**. Install them only if you understand what that means.
