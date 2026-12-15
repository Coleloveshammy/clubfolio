import { defineConfig } from 'vite';

// In development the Vite server forwards /api to the FastAPI backend.
export default defineConfig({
  server: {
    port: 5173,
    proxy: { '/api': { target: process.env.CLUBFOLIO_API || 'http://127.0.0.1:8000', changeOrigin: true } },
  },
  test: { include: ['tests/**/*.test.js'] },
});
