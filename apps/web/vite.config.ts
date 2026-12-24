import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';

export default defineConfig({
  plugins: [react()],
  base: './',
  resolve: {
    alias: {
      '@zeckout/sdk': path.resolve(__dirname, '../../packages/sdk/dist/index.js'),
    },
  },
  server: {
    fs: {
      allow: [path.resolve(__dirname, '../..')],
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: true,
    target: 'es2022',
    rollupOptions: {
      input: {
        main: path.resolve(__dirname, 'index.html'),
        judges: path.resolve(__dirname, 'judges.html'),
        verify: path.resolve(__dirname, 'verify.html'),
      },
    },
  },
});
