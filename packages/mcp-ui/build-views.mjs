import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';

// Builds every view: one Vite build for each folder under views/ that has an
// index.html. A folder without one, such as shared/, holds what views share.
const views = readdirSync('views', { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && existsSync(`views/${entry.name}/index.html`))
  .map((entry) => entry.name);

for (const view of views) {
  const built = spawnSync('vite', ['build'], {
    env: { ...process.env, VIEW: view },
    stdio: 'inherit',
  });
  if (built.error) {
    // The build never ran, for example because vite is not on the PATH.
    console.error(`Could not build the ${view} view: ${built.error.message}`);
    process.exit(1);
  }
  if (built.status !== 0) {
    process.exit(built.status ?? 1);
  }
}
