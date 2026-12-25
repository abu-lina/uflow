/// <reference types="vitest" />
import os from 'os';
import path from 'path';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tsconfigPaths from 'vite-tsconfig-paths';

export default defineConfig({
  plugins: [react(), tsconfigPaths()],
  test: {
    globals: true,
    clearMocks: false,
    environment: 'node',
    pool: 'forks',
    // Each jsdom-env fork can use ~2 GB. In CI, one fork per core and per 3 GB of RAM: 4 on a
    // public-repo runner (4 cores, 16 GB), 2 on a private-repo one (2 cores, 7 GB). Local dev uses all cores.
    maxWorkers: process.env.CI
      ? Math.max(1, Math.min(os.availableParallelism(), Math.floor(os.totalmem() / 3e9)))
      : undefined,
    setupFiles: ['src/__tests__/setup.ts'],
    include: ['./src/**/*.{test,spec}.{js,jsx,ts,tsx}', './tests/**/*.{test,spec}.{js,jsx,ts,tsx}'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html'],
      include: ['src/**/*.{js,jsx,ts,tsx}'],
      // Baseline on main: lines 43.82, branches 40.83, functions 37.12, statements 43.62 (#652).
      thresholds: {
        lines: 43,
        branches: 40,
        functions: 37,
        statements: 43,
      },
    },
    environmentOptions: {
      jsdom: {
        resources: 'usable',
      },
    },
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
});
