import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { thirdPartyNotices } from './third-party-notices.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const apiTarget = process.env.SINK_DEV_API_URL || 'http://127.0.0.1:3001';

/**
 * Moves Sink's own style and program files from the page's head to the end of its body. A browser draws nothing at
 * all until every style file in the head has arrived, so a slow or lost one left the whole screen blank, the launch
 * screen in index.html included.
 */
function filesAfterLaunchScreen(): Plugin {
  return {
    name: 'sink-files-after-launch-screen',
    apply: 'build',
    enforce: 'post',
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        const files: string[] = [];
        const rest = html.replace(
          /[ \t]*<(?:link rel="(?:stylesheet|modulepreload)"|script type="module")[^>]*>(?:<\/script>)?\n?/g,
          (tag) => {
            files.push(tag.trim());
            return '';
          },
        );
        // Styles first: the program waits for them, so Sink never shows without its looks.
        files.sort((a, b) => Number(a.startsWith('<script')) - Number(b.startsWith('<script')));
        if (!files.some((f) => f.includes('stylesheet')) || !files.at(-1)?.startsWith('<script'))
          throw new Error('index.html: Sink’s style or program file was not found');
        return rest.replace('</body>', () => `  ${files.join('\n    ')}\n  </body>`);
      },
    },
  };
}

export default defineConfig({
  plugins: [react(), filesAfterLaunchScreen(), thirdPartyNotices()],
  resolve: {
    alias: {
      '@sink/shared': path.resolve(__dirname, '../shared/src/index.ts'),
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: apiTarget,
        changeOrigin: true,
      },
      '/ws': {
        target: apiTarget,
        ws: true,
      },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
});
