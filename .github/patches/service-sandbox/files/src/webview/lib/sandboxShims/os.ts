// Added by ferdium-autobuild (see .github/patches/service-sandbox). Not part of official Ferdium.
// Stand-in for "node:os" inside the bundled service script (named by src/environment.ts).
export const arch = (): string => process.arch;
export const release = (): string => '';
