import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

// One view per folder under views/. Each builds to dist/views/<name>/index.html
// with its script and styles inlined, because an MCP host loads the view as a
// single HTML document and nothing else.
export default defineConfig({
  root: 'views/cards',
  plugins: [viteSingleFile()],
  build: {
    outDir: '../../dist/views/cards',
    emptyOutDir: true,
  },
});
