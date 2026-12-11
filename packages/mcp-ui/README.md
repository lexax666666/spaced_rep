# @repo/mcp-ui

MCP Apps views for the api's MCP server. A view is one HTML page that an MCP
host (claude.ai, Claude Desktop, VS Code and others) shows in a sandboxed
iframe next to a tool's result.

- `views/cards/`: the page for `list_cards`. `main.ts` talks to the host through
  `App` from `@modelcontextprotocol/ext-apps`; `render.ts` draws the cards.
- `src/contract.ts`: the view's `ui://` URI, the MIME type, and the shape of
  the tool's `structuredContent`, shared with the api.
- `src/index.ts`: the contract plus `CARDS_VIEW_HTML`. Importing it reads the
  built page, so code that needs only the contract imports
  `@repo/mcp-ui/contract`.

`pnpm build` runs Vite with `vite-plugin-singlefile`, which inlines the script
and styles into `dist/views/cards/index.html`, then compiles `src/` for the
api. The page loads nothing from outside, so its CSP needs no extra domains.
