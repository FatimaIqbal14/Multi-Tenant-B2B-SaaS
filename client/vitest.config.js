import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

// UI tests render the real app in jsdom against the REAL API (http://localhost:4000, seeded DB).
export default defineConfig({
  plugins: [react()],
  test: { environment: 'jsdom', globals: true, setupFiles: ['./tests/setup.js'], include: ['tests/**/*.test.{js,jsx}'], testTimeout: 30000 },
});
