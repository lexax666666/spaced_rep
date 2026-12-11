import { App } from '@modelcontextprotocol/ext-apps';

/*
 * A throwaway trial, not for merging. It answers one question for the
 * step preview: does this host let a view open an inner sandboxed frame from
 * srcdoc, run a script in it, and talk to it by postMessage? It also checks
 * what that frame can reach, and whether the view can tell the model
 * something. Each check is one row: yes, no, or what happened.
 */

const WAIT_MS = 4000;
const rows = document.getElementById('rows') as HTMLElement;
const summary = document.getElementById('summary') as HTMLElement;
const results = new Map<string, string>();

function report(check: string, outcome: string): void {
  results.set(check, outcome);
  rows.replaceChildren(
    ...[...results].map(([name, value]) => {
      const row = document.createElement('tr');
      const nameCell = document.createElement('td');
      const valueCell = document.createElement('td');
      nameCell.textContent = name;
      valueCell.textContent = value;
      valueCell.className = value.startsWith('yes') ? 'yes' : value.startsWith('no') ? 'no' : '';
      row.append(nameCell, valueCell);
      return row;
    }),
  );
  summary.textContent = [...results].map(([name, value]) => `${name}: ${value}`).join('\n');
}

const CHECKS = {
  connected: '1. The view connected to the host',
  result: '2. The tool result reached the view',
  frameRan: '3. A script ran in the inner frame',
  roundTrip: '4. A message went to the inner frame and an answer came back',
  parentBlocked: '5. The inner frame cannot read the view around it',
  networkBlocked: '6. The inner frame cannot reach the network',
  modelContext: '7. The view can tell the model something',
};
for (const name of Object.values(CHECKS)) report(name, 'waiting');

// Written in two pieces, so this file's own script tag is not closed by it.
const CLOSE_SCRIPT = '</' + 'script>';

// What runs inside the inner frame: the stand-in for a step type's code.
function innerDocument(apiOrigin: string): string {
  return `<!doctype html><meta charset="utf-8"><body style="margin:6px;font:13px system-ui">inner frame: no script ran
<script>
  document.body.textContent = 'inner frame: script ran';
  const say = (message) => parent.postMessage(message, '*');
  let parentReach = 'blocked';
  try { void parent.document.title; parentReach = 'reachable'; } catch (error) { parentReach = 'blocked'; }
  say({ type: 'ready', parentReach });
  fetch(${JSON.stringify(apiOrigin)} + '/health', { mode: 'no-cors' })
    .then(() => say({ type: 'network', outcome: 'reached' }), (error) => say({ type: 'network', outcome: 'blocked: ' + error.message }));
  addEventListener('message', (event) => {
    if (event.source !== parent || !event.data || event.data.type !== 'init') return;
    document.body.textContent = 'inner frame: got "' + event.data.text + '"';
    say({ type: 'finish', echo: event.data.text });
  });
${CLOSE_SCRIPT}</body>`;
}

function runFrameChecks(apiOrigin: string): void {
  const frame = document.createElement('iframe');
  frame.sandbox.add('allow-scripts');
  frame.title = 'Inner frame';
  frame.srcdoc = innerDocument(apiOrigin);

  window.addEventListener('message', (event) => {
    if (event.source !== frame.contentWindow) return;
    const message = event.data as { type?: string; parentReach?: string; outcome?: string; echo?: string };
    if (message.type === 'ready') {
      report(CHECKS.frameRan, 'yes');
      report(CHECKS.parentBlocked, message.parentReach === 'blocked' ? 'yes' : 'no: it could read the view');
      frame.contentWindow?.postMessage({ type: 'init', text: 'hello from the view' }, '*');
    }
    if (message.type === 'finish') {
      report(CHECKS.roundTrip, message.echo === 'hello from the view' ? 'yes' : `no: got ${String(message.echo)}`);
      void tellModel();
    }
    if (message.type === 'network') {
      report(CHECKS.networkBlocked, message.outcome === 'reached' ? 'no: it reached the api' : `yes (${message.outcome})`);
    }
  });
  (document.getElementById('frame') as HTMLElement).replaceChildren(frame);

  window.setTimeout(() => {
    for (const name of [CHECKS.frameRan, CHECKS.roundTrip, CHECKS.parentBlocked, CHECKS.networkBlocked]) {
      if (results.get(name) === 'waiting') report(name, `no answer after ${WAIT_MS / 1000} seconds`);
    }
  }, WAIT_MS);
}

const app = new App({ name: 'Spaced Rep inner frame trial', version: '0.0.1' });

async function tellModel(): Promise<void> {
  try {
    await app.updateModelContext({
      content: [{ type: 'text', text: 'Inner frame trial: the inner frame answered the view.' }],
    });
    report(CHECKS.modelContext, 'yes');
  } catch (error) {
    report(CHECKS.modelContext, `no: ${error instanceof Error ? error.message : 'refused'}`);
  }
}

let started = false;
app.ontoolresult = (result) => {
  report(CHECKS.result, 'yes');
  if (started) return;
  started = true;
  const data = result.structuredContent as { apiOrigin?: string } | undefined;
  runFrameChecks(typeof data?.apiOrigin === 'string' ? data.apiOrigin : 'https://invalid.invalid');
};

try {
  await app.connect();
  const host = app.getHostVersion();
  report(CHECKS.connected, `yes (${host?.name ?? 'unknown host'} ${host?.version ?? ''})`.trim());
} catch (error) {
  report(CHECKS.connected, `no: ${error instanceof Error ? error.message : 'unknown error'}`);
}
