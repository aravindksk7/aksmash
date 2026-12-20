// VS Code starts terminals in "c:\..." while Node resolves modules as "C:\...". Vitest 5 then loads
// itself twice and every suite fails with "Cannot read properties of undefined (reading 'config')".
import { spawnSync } from 'node:child_process';

const cwd = process.cwd().replace(/^[a-z]:/, (d) => d.toUpperCase());
const { status } = spawnSync(
  process.execPath,
  [`${cwd}/node_modules/vitest/vitest.mjs`, ...process.argv.slice(2)],
  { cwd, stdio: 'inherit' }
);
process.exit(status ?? 1);
