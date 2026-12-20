// Downloads the newest AKSmash build from GitHub Actions and shows it in Explorer, ready to drag
// into Sideloadly. Usage: npm run ios:get [-- branch]. Needs the GitHub CLI, signed in.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';

const branch = process.argv[2] ?? 'main';
const gh = (...args) => execFileSync('gh', args, { encoding: 'utf8' });

const [run] = JSON.parse(
  gh('run', 'list', '--workflow', 'build-ios-ipa.yml', '--branch', branch, '--limit', '1',
    '--json', 'databaseId,status,conclusion,headSha,url')
);
if (!run) {
  console.error(`No build found for branch "${branch}".`);
  process.exit(1);
}
console.log(`Build ${run.databaseId} of ${branch} (${run.headSha.slice(0, 7)})`);

if (run.status !== 'completed') {
  console.log('Still building. Waiting...');
  spawnSync('gh', ['run', 'watch', String(run.databaseId), '--interval', '15'], { stdio: 'ignore' });
  run.conclusion = JSON.parse(gh('run', 'view', String(run.databaseId), '--json', 'conclusion')).conclusion;
}
if (run.conclusion !== 'success') {
  console.error(`That build ended as "${run.conclusion}": ${run.url}`);
  process.exit(1);
}

const dir = resolve('ios-build');
const ipa = resolve(dir, 'AKSmash-unsigned.ipa');
rmSync(ipa, { force: true });
gh('run', 'download', String(run.databaseId), '--name', 'AKSmash-unsigned-ipa', '--dir', dir);
if (!existsSync(ipa)) throw new Error(`Download finished without ${ipa}`);
console.log(`Ready: ${ipa}`);
if (process.platform === 'win32') {
  spawn('explorer.exe', [`/select,${ipa}`], { detached: true, stdio: 'ignore' }).unref();
}
