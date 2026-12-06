import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    conditions: ['development'],
  },
  optimizeDeps: {
    exclude: ['@hydra/engine', '@hydra/genome'],
  },
  server: {
    port: 5173,
    strictPort: false,
    fs: {
      allow: ['../..'],
    },
  },
  build: {
    target: 'es2022',
    sourcemap: true,
  },
});
