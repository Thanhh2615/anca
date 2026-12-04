import { defineConfig } from 'vite';
import path from 'path';

export default defineConfig({
  root: path.resolve(__dirname, 'src/phone'),
  base: './',
  build: {
    outDir: path.resolve(__dirname, 'dist-phone'),
    emptyOutDir: true,
    sourcemap: false,
    rollupOptions: {
      input: path.resolve(__dirname, 'src/phone/index.html'),
    },
  },
});
