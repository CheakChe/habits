import solid from 'vite-plugin-solid';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,tsx}'],
      exclude: ['src/main.tsx', 'src/vite-env.d.ts', 'src/sync/snapshot-codec.ts'],
      reporter: ['text', 'html'],
      thresholds: {
        'src/sync/**': {
          statements: 90,
          branches: 78,
          functions: 90,
          lines: 90,
        },
        'src/db/**': {
          statements: 90,
          branches: 75,
          functions: 85,
          lines: 90,
        },
      },
    },
    projects: [
      {
        resolve: {
          conditions: ['development', 'browser'],
        },
        test: {
          name: 'core',
          environment: 'node',
          include: ['tests/*.test.ts'],
        },
      },
      {
        plugins: [solid()],
        resolve: {
          conditions: ['development', 'browser'],
        },
        test: {
          name: 'ui',
          environment: 'jsdom',
          include: ['tests/ui/**/*.test.{ts,tsx}'],
          setupFiles: ['./tests/ui/setup.ts'],
        },
      },
    ],
  },
});
