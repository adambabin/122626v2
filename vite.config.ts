/// <reference types="vitest/config" />
import { defineConfig } from 'vite';

// `base: './'` keeps every asset path relative, so the same build works on
// GitHub Pages (served from a sub-path) and inside a Capacitor/WKWebView shell
// for the App Store (served from a file-like origin).
export default defineConfig({
  base: './',
  build: {
    target: 'es2020',
    sourcemap: false,
    chunkSizeWarningLimit: 1200,
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    // The heaviest tests play thousands of random moves. They take half a
    // second on a desktop and ten times that on a small shared build machine,
    // where the default five seconds is too close to call.
    testTimeout: 30_000,
  },
});
