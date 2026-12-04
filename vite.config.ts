import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';

export default defineConfig({
  plugins: [react()],
  base: './',
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src/renderer'),
      '@shared': path.resolve(__dirname, 'src/shared'),
    },
  },
  server: {
    port: 51888,
    strictPort: true,
  },
  build: {
    outDir: 'dist',
    // Open Electron windows may still reference lazy chunks from the previous build.
    emptyOutDir: false,
  },
});
