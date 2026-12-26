import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

/// <reference types="vitest/config" />
export default defineConfig({
  plugins: [react()],
  server: { port: 5173, proxy: { '/api': 'http://localhost:4177' } },
  build: { outDir: 'dist' },
  test: { include: ['tests/*.test.ts'], exclude: ['tests/e2e/**'] },
});
