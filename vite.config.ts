import { defineConfig } from 'vite';
import { Server } from 'node:http';
import { attachRooms } from './server/rooms';
import { isPublicSupabaseKey } from './src/networking/publicKey';

export default defineConfig({
  base: './',
  plugins: [{
    name: 'hawkline-local-rooms',
    configResolved(config) {
      const key = config.env.VITE_SUPABASE_ANON_KEY;
      if (key && !isPublicSupabaseKey(key)) {
        throw new Error('VITE_SUPABASE_ANON_KEY must contain a Supabase publishable key or legacy anon key.');
      }
    },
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
