import { resolve } from 'node:path';
import { defineConfig } from 'vite';

const root = import.meta.dirname;

export default defineConfig({
  // Relative asset paths so the site works under https://<user>.github.io/<repo>/
  base: './',
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 2000,
    rollupOptions: {
      input: {
        home: resolve(root, 'index.html'),
        packages: resolve(root, 'packages.html'),
        lighting: resolve(root, 'demos/lighting/index.html'),
        ifc: resolve(root, 'demos/ifc-copilot/index.html'),
        georef: resolve(root, 'demos/georef/index.html'),
        flood: resolve(root, 'demos/flood/index.html'),
        trees: resolve(root, 'demos/trees/index.html'),
        shm: resolve(root, 'demos/shm/index.html'),
        ev: resolve(root, 'demos/ev/index.html'),
        kcn: resolve(root, 'demos/kcn/index.html'),
        report: resolve(root, 'demos/report/index.html'),
        odoo: resolve(root, 'demos/odoo/index.html'),
        sat: resolve(root, 'demos/sat/index.html'),
        lease: resolve(root, 'demos/lease/index.html'),
      },
    },
  },
  optimizeDeps: {
    exclude: ['web-ifc'],
  },
});
