# @repo/mcp-ui

MCP Apps views for the api's MCP server. A view is one HTML page that an MCP
host (claude.ai, Claude Desktop, VS Code and others) shows in a sandboxed
iframe next to a tool's result.

- `views/cards/`: the page for `list_cards`. `main.ts` talks to the host through
  `App` from `@modelcontextprotocol/ext-apps`; `render.ts` draws the cards.
- `views/step-preview/`: the page for `preview_step`. It shows one step, drawn
  by its step type's code in a frame of its own inside the page.
- `views/cards-preview/`: the page for `preview_cards`. It plays cards before
  they are saved: one card at a time, and on a card one step at a time, each
  step in a frame of its own. A card drawn by code that is not saved waits for
  the user to press Run the cards.
- `views/shared/`: the theme, the page helpers the views use, and
  `step-frame.ts`, which puts a step in its frame and talks to it for both
  previews. A folder under `views/` without an `index.html` is not a view.
- `src/step-frame/`: how a step type's code is run, wherever a step is shown.
  It imports nothing from the views, so the web app can use the same files.
  - `document.ts`: `buildStepDocument(code)`, the document for the frame. The
    code travels in it as data, with a content security policy that allows
    nothing from the network.
  - `runtime.ts`: our script inside the frame. It adds the code to the page,
    creates the `step` object and calls the author's
    `render({ data, seed, root, step, mode })`.
  - `messages.ts`: the messages between the frame and the app (`ready`, `init`,
    `finish`, `resize`, `error`) and `parseFrameMessage`, which the app reads
    them with.
- `src/contract.ts`: each view's `ui://` URI, the MIME type, and the shape of
  each tool's `structuredContent`, shared with the api.
- `src/index.ts`: the contract plus `CARDS_VIEW_HTML`, `STEP_PREVIEW_HTML` and
  `CARDS_PREVIEW_HTML`.
  Importing it reads the built pages, so code that needs only the contract
  imports `@repo/mcp-ui/contract`.

`pnpm build` runs `build-views.mjs`, which runs Vite with
`vite-plugin-singlefile` once for each view, inlining the script and styles
into `dist/views/<name>/index.html`, then compiles `src/` for the api. The
pages load nothing from outside, so their CSP needs no extra domains.
`pnpm dev` rebuilds the cards view on change; `VIEW=step-preview pnpm dev`
or `VIEW=cards-preview pnpm dev` another.

## The frame a step runs in

A step type's code is written by a user or by a model, so it is never run in
a view itself: a view can call tools as the signed-in user. It runs in an
iframe with `sandbox="allow-scripts"` and nothing more. Without
`allow-same-origin` the frame has an origin of its own, and its code cannot
read the view, the host's page, cookies or storage. The view and the frame
exchange plain data with `postMessage`, and the view drops any message that
`parseFrameMessage` does not accept.
