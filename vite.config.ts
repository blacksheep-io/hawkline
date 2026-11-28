import { defineConfig } from 'vite';
import { Server } from 'node:http';
import { attachRooms } from './server/rooms';

export default defineConfig({
  base: './',
  plugins: [{
    name: 'hawkline-local-rooms',
    configureServer(dev) {
      if (dev.httpServer instanceof Server) attachRooms(dev.httpServer);
    }
  }],
  build: {
    outDir: 'dist',
    sourcemap: false,
    minify: 'esbuild',
    target: 'es2022'
  },
  server: {
    port: 5173,
    open: false
  }
});
