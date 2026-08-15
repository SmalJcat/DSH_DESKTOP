import { defineConfig } from 'tsdown'

/** Build the Electron main process, Host wrapper, and packaging entry. */
export default defineConfig({
  entry: [
    'lib/types/main.js',
    'lib/types/host-wrapper.js',
    'lib/types/package-desktop.js',
  ],
  outDir: 'lib',
  format: ['esm'],
  platform: 'node',
  target: 'es2024',
  fixedExtension: false,
  dts: false,
  clean: false,
  deps: { neverBundle: ['electron', '@electron/packager', 'electron-builder'] },
})
