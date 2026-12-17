import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    // shared/ (the @supplychainx/shared file: dependency) sits outside the frontend root.
    fs: { allow: ['.', '../shared'] },
  },
});
