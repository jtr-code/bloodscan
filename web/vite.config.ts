import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { bloodScanPlugin } from './server/bloodPlugin';

export default defineConfig({
  plugins: [react(), bloodScanPlugin()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    cors: false,
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/testSetup.ts'],
  },
});
