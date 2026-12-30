import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { APP_NAME } from '../../packages/schema/src/app-name.ts';

// OPS-102: the dev server binds to loopback only (dev-server file-exposure advisories, SEC-503). In development the
// API runs on port 3000; the proxy lets the browser reach /healthz from the same origin.
export default defineConfig({
  // OWN-D15: index.html names the product through `%APP_NAME%`, filled from the one constant (`packages/schema/src/app-name.ts`).
  plugins: [react(), { name: 'app-name', transformIndexHtml: (html: string) => html.replaceAll('%APP_NAME%', APP_NAME) }],
  server: { host: '127.0.0.1', port: 5173, strictPort: true, proxy: { '/healthz': 'http://127.0.0.1:3000', '/api': 'http://127.0.0.1:3000' } },
  preview: { host: '127.0.0.1', port: 4173 },
  // Owner 2026-12-30: the pages are files of their own (`shell/lazyPage.tsx`), the stylesheet stays one: its rules keep one order whichever page is opened
  // first, and a dialog the shell opens over any page (quick add) has the rules of the page it comes from.
  build: { outDir: 'dist', sourcemap: false, cssCodeSplit: false },
});
