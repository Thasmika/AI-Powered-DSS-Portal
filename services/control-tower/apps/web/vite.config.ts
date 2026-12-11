import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Served from '/' on its own, or from '/m3/' as Module 3 of the DSS Portal (CT_BASE_PATH=/m3/).
const base = process.env.CT_BASE_PATH || '/';

// https://vite.dev/config/
export default defineConfig({
  base,
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      // Forward /api/... to the NestJS API during development
      '/api': 'http://localhost:3000',
    },
  },
});
