import { existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { viteCommonjs } from '@originjs/vite-plugin-commonjs';

// Run the organ labeling service alongside the viewer, if it has been set up.
function labelingService() {
  const path = (p) => fileURLToPath(new URL(p, import.meta.url));
  const start = () => {
    const python = path(process.platform === 'win32' ? './.venv/Scripts/python.exe' : './.venv/bin/python');
    // globalThis survives Vite reloading this file, so only one is ever started.
    if (globalThis.labelingChild || !existsSync(python)) return;
    const child = (globalThis.labelingChild = spawn(python, [path('./segmentation/server.py')], { stdio: 'inherit' }));
    process.once('exit', () => child.kill());
  };
  return { name: 'labeling-service', configureServer: start, configurePreviewServer: start };
}

export default defineConfig({
  plugins: [viteCommonjs(), labelingService()],
  optimizeDeps: {
    exclude: ['@cornerstonejs/dicom-image-loader'],
    include: ['dicom-parser'],
  },
  worker: { format: 'es' },
  build: { chunkSizeWarningLimit: 4000 },
  server: { port: 5173, open: false, proxy: { '/api': 'http://127.0.0.1:8765' } },
});
