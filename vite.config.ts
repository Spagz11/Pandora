import { defineConfig } from 'vite';

// Relative base so the build works at https://<user>.github.io/Pandora/ and locally.
export default defineConfig({
  base: './',
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 2000,
  },
});
