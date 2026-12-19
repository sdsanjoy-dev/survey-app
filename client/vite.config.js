import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';

const API = process.env.API_URL || 'http://127.0.0.1:4000';

export default defineConfig({
  plugins: [react()],
  root: 'client',
  server: {
    port: 5173,
    fs: { allow: [path.resolve(__dirname, '..')] },
    proxy: { '/api': API },
  },
  // Used by end-to-end tests to serve the production build with the same API proxy.
  preview: {
    port: 5180,
    proxy: { '/api': API },
  },
  build: { outDir: '../dist', emptyOutDir: true },
});
