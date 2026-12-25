import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// In Docker the API lives at http://server:4000; locally it's http://localhost:4000.
const target = process.env.API_PROXY_TARGET ?? 'http://localhost:4000';

export default defineConfig({
  plugins: [react()],
  build: {
    sourcemap: false,
    rollupOptions: {
      output: {
        // Libraries change rarely: in their own file they stay cached in the browser across releases.
        manualChunks: { react: ['react', 'react-dom', 'react-router-dom'], forms: ['zod'] },
      },
    },
  },
  server: {
    port: 5173,
    host: true,
    allowedHosts: true,                       // lets acme.localhost:5173 style subdomains work
    proxy: {
      '/api': { target, changeOrigin: false },
      '/ws': { target, ws: true, changeOrigin: false },   // live notes (WebSocket upgrade)
    },
    watch: process.env.VITE_USE_POLLING ? { usePolling: true } : undefined, // needed on Docker + Windows
  },
});
