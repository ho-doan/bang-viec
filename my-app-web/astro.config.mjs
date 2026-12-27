import { defineConfig } from 'astro/config';
import react from '@astrojs/react';
import tailwindcss from '@tailwindcss/vite';

const apiTarget = `http://127.0.0.1:${process.env.BANGVIEC_DEV_API_PORT || '3001'}`;

export default defineConfig({
  output: 'static',
  integrations: [react()],
  server: {
    host: '127.0.0.1',
    port: 3000,
  },
  vite: {
    plugins: [tailwindcss()],
    resolve: {
      dedupe: ['react', 'react-dom'],
    },
    optimizeDeps: {
      include: ['react', 'react-dom', 'react-dom/client', 'lucide-react'],
    },
    server: {
      proxy: {
        '^/api/events$': { target: apiTarget, ws: true, xfwd: true },
        '^/api/research(?:/|$)': { target: apiTarget, xfwd: true },
        '^/api(?:/|$)': { target: apiTarget, xfwd: true },
      },
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  },
});
