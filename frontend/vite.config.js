import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5174,
    // /m3 = Module 3 (Control Tower), passed through the portal API like /api
    proxy: { '/api': 'http://localhost:5100', '/m3': 'http://localhost:5100' },
  },
});
