/// <reference types="vitest/config" />
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// The UI calls /api/*; the proxy strips the prefix and forwards to the API.
// Same config for `vite` (dev) and `vite preview` (docker), so there is no nginx.
const target = process.env.API_PROXY_TARGET ?? 'http://localhost:3001';
const proxy = {
  '/api': { target, changeOrigin: true, rewrite: (p: string) => p.replace(/^\/api/, '') },
};

export default defineConfig({
  plugins: [react()],
  server: { host: true, port: 5173, strictPort: true, proxy },
  preview: { host: true, port: 5173, strictPort: true, proxy },
  test: { globals: true, include: ['src/**/*.spec.ts'] },
});
