import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

// One view per folder under views/. Each builds to dist/views/<name>/index.html
// with its script and styles inlined, because an MCP host loads the view as a
// single HTML document and nothing else.
// Which view to build: `VIEW=spike vite build`. One build makes one page.
const view = process.env.VIEW ?? 'cards';

export default defineConfig({
  root: `views/${view}`,
  plugins: [viteSingleFile()],
  build: {
    outDir: `../../dist/views/${view}`,
    emptyOutDir: true,
  },
});
