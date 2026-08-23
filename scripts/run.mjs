import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, watch as watchFileSystem } from 'node:fs';
import {
  access,
  chmod,
  cp,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  readlink,
  realpath,
  rename,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { Readable } from 'node:stream';
import { finished } from 'node:stream/promises';
import { spawn, spawnSync } from 'node:child_process';
import { basename, delimiter, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import process from 'node:process';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const targetIndex = args.indexOf('--target');
const target = targetIndex >= 0 ? args[targetIndex + 1] : hostTarget();
if (targetIndex >= 0) args.splice(targetIndex, 2);
const command = args.shift();

const buildDir = join(repo, '.build');
const toolsDir = join(buildDir, 'tools', target);
const nodeBin = join(toolsDir, 'node', target.startsWith('win32-') ? 'node.exe' : 'bin/node');
const pnpmCli = join(toolsDir, 'pnpm', 'node_modules', 'pnpm', 'bin', 'pnpm.cjs');
const runtimeBuildDir = join(buildDir, 'runtime', target);
const payloadDir = join(runtimeBuildDir, 'payload');
const llamaStageDir = join(buildDir, 'llama', target);
const archivePath = join(runtimeBuildDir, `local-dsh-runtime-${target}.tar.gz`);
const outerManifestPath = `${archivePath}.manifest.json`;
const pluginDir = join(repo, 'packages', 'dsh-local-model');
const pluginDevPatch = join(pluginDir, 'dev-hmr.patch.yml');
const buildVersion = appBuildVersion();

function gitOutput(arguments_) {
  const result = spawnSync('git', arguments_, {
    cwd: repo,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  if (result.status !== 0) return null;
  return result.stdout.trim() || null;
}

function sanitizeVersionPart(value) {
  return value
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function appBuildVersion() {
  const branch = sanitizeVersionPart(
    gitOutput(['symbolic-ref', '--short', '-q', 'HEAD'])
      ?? process.env.GITHUB_HEAD_REF
      ?? process.env.GITHUB_REF_NAME
      ?? process.env.CI_COMMIT_REF_NAME
      ?? 'detached',
  ) || 'detached';
  const commitDate = gitOutput(['show', '-s', '--format=%cs', 'HEAD'])
    ?.replace(/-/g, '') ?? '00000000';
  const revision = sanitizeVersionPart(
    gitOutput(['rev-parse', '--short=8', 'HEAD']) ?? 'unknown',
  ) || 'unknown';
  return `${branch}-${commitDate}-${revision}`;
}

function hostTarget() {
  const platform = process.platform;
  const arch = process.arch === 'x64' ? 'x64' : process.arch === 'arm64' ? 'arm64' : process.arch;
  return `${platform}-${arch}`;
}

async function json(path) {
  return JSON.parse(await readFile(path, 'utf8'));
}

async function exists(path) {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

async function run(bin, runArgs, options = {}) {
  const printable = [bin, ...runArgs].map((value) => value.includes(' ') ? JSON.stringify(value) : value).join(' ');
  console.log(`> ${printable}`);
  return await new Promise((resolvePromise, reject) => {
    const child = spawn(bin, runArgs, {
      cwd: options.cwd ?? repo,
      env: { ...process.env, ...options.env },
      stdio: options.capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
    });
    let stdout = '';
    let stderr = '';
    if (options.capture) {
      child.stdout.on('data', (chunk) => { stdout += chunk; });
      child.stderr.on('data', (chunk) => { stderr += chunk; });
    }
    child.once('error', reject);
    child.once('exit', (code, signal) => {
      if (code === 0) resolvePromise({ stdout, stderr });
      else reject(new Error(`${basename(bin)} exited with ${code ?? signal}${stderr ? `\n${stderr}` : ''}`));
    });
  });
}

async function hashFile(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

async function hashInputs(paths) {
  const hash = createHash('sha256');
  for (const path of paths) {
    hash.update(relative(repo, path));
    hash.update(await readFile(path));
  }
  hash.update(target);
  return hash.digest('hex').slice(0, 20);
}

async function download(url, destination, expectedSha) {
  await mkdir(dirname(destination), { recursive: true });
  if (await exists(destination) && await hashFile(destination) === expectedSha) return;
  const part = `${destination}.part`;
  await rm(part, { force: true });
  console.log(`Downloading ${url}`);
  const response = await fetch(url, { redirect: 'follow' });
  if (!response.ok || !response.body) throw new Error(`download failed: ${response.status} ${url}`);
  await finished(Readable.fromWeb(response.body).pipe(createWriteStream(part)));
  const actual = await hashFile(part);
  if (actual !== expectedSha) {
    await rm(part, { force: true });
    throw new Error(`checksum mismatch for ${basename(destination)}: expected ${expectedSha}, got ${actual}`);
  }
  await rename(part, destination);
}

async function installDeps({ frozen = true } = {}) {
  const common = frozen ? ['install', '--frozen-lockfile'] : ['install', '--no-frozen-lockfile'];
  await run(nodeBin, [pnpmCli, ...common, '--store-dir', join(buildDir, 'pnpm-store')], { cwd: repo });
  const stamp = join(buildDir, 'stamps', target, 'dep.json');
  await mkdir(dirname(stamp), { recursive: true });
  await writeFile(stamp, `${JSON.stringify({ target, installedAt: new Date().toISOString() }, null, 2)}\n`);
}

async function buildPlugin({ check = false } = {}) {
  await run(nodeBin, [pnpmCli, '--filter', '@local-dsh/dsh-local-model', check ? 'check' : 'build'], { cwd: repo });
  if (!check) {
    const stamp = join(buildDir, 'stamps', target, 'plugin.json');
    await mkdir(dirname(stamp), { recursive: true });
    await writeFile(stamp, `${JSON.stringify({ target, builtAt: new Date().toISOString() }, null, 2)}\n`);
  }
}

function watchPlugin() {
  let closed = false;
  let timer;
  let running;
  let dirty = false;
  const watchers = [];

  const rebuild = async () => {
    if (running) {
      dirty = true;
      return running;
    }
    running = (async () => {
      do {
        dirty = false;
        console.log('Plugin source changed; rebuilding Host and Client bundles...');
        try {
          await buildPlugin();
          console.log('Plugin bundles rebuilt; DSH HMR will load them from the development link.');
        } catch (error) {
          console.error(`Plugin rebuild failed; watching for the next change.\n${error.stack ?? error}`);
        }
      } while (dirty && !closed);
    })().finally(() => { running = undefined; });
    return running;
  };

  const schedule = (_eventType, filename) => {
    if (closed) return;
    if (filename) console.log(`Plugin change detected: ${filename.toString()}`);
    dirty = true;
    clearTimeout(timer);
    timer = setTimeout(() => { void rebuild(); }, 150);
  };

  for (const directory of [join(pluginDir, 'src'), join(pluginDir, 'scripts')]) {
    const watcher = watchFileSystem(directory, { recursive: true }, schedule);
    watcher.on('error', (error) => console.error(`Plugin watcher error: ${error.stack ?? error}`));
    watchers.push(watcher);
  }

  return {
    async close() {
      closed = true;
      clearTimeout(timer);
      for (const watcher of watchers) watcher.close();
      await running;
    },
  };
}

async function lock() {
  await run(nodeBin, [pnpmCli, 'install', '--lockfile-only', '--no-frozen-lockfile', '--store-dir', join(buildDir, 'pnpm-store')], { cwd: repo });
  await run(nodeBin, [pnpmCli, 'install', '--lockfile-only', '--no-frozen-lockfile', '--store-dir', join(buildDir, 'pnpm-store')], { cwd: join(repo, 'runtime') });
}

async function stageLlama() {
  const manifest = await json(join(repo, 'runtime', 'llama-checksums.json'));
  const item = manifest.targets[target];
  if (!item) throw new Error(`llama.cpp has no asset for ${target}`);
  const archive = join(buildDir, 'downloads', item.filename);
  const url = `https://github.com/ggml-org/llama.cpp/releases/download/${manifest.version}/${item.filename}`;
  await download(url, archive, item.sha256);
  const partial = `${llamaStageDir}.partial-${process.pid}`;
  await rm(partial, { recursive: true, force: true });
  await mkdir(partial, { recursive: true });
  await run('tar', ['-xf', archive, '-C', partial]);
  const serverName = target.startsWith('win32-') ? 'llama-server.exe' : 'llama-server';
  const server = await findFile(partial, serverName);
  if (!server) throw new Error(`${serverName} not found in ${item.filename}`);
  const root = dirname(server);
  await rm(llamaStageDir, { recursive: true, force: true });
  await mkdir(dirname(llamaStageDir), { recursive: true });
  await cp(root, llamaStageDir, { recursive: true, dereference: false, preserveTimestamps: true, verbatimSymlinks: true });
  if (!target.startsWith('win32-')) await chmod(join(llamaStageDir, serverName), 0o755);
  await rm(partial, { recursive: true, force: true });
  await writeFile(join(llamaStageDir, '.source.json'), `${JSON.stringify({ version: manifest.version, ...item }, null, 2)}\n`);
  console.log(`llama.cpp ${manifest.version} staged for ${target}`);
}

async function findFile(root, filename) {
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const path = join(root, entry.name);
    if (entry.isFile() && entry.name === filename) return path;
    if (entry.isDirectory()) {
      const found = await findFile(path, filename);
      if (found) return found;
    }
  }
  return undefined;
}

async function stageRuntime() {
  if (!(await exists(join(repo, 'runtime', 'pnpm-lock.yaml')))) {
    throw new Error('runtime/pnpm-lock.yaml is missing; run make lock once');
  }
  const installDir = join(runtimeBuildDir, 'install');
  await rm(installDir, { recursive: true, force: true });
  await mkdir(installDir, { recursive: true });
  await cp(join(repo, 'runtime', 'package.json'), join(installDir, 'package.json'));
  await cp(join(repo, 'runtime', 'pnpm-lock.yaml'), join(installDir, 'pnpm-lock.yaml'));
  await cp(join(repo, 'runtime', 'pnpm-workspace.yaml'), join(installDir, 'pnpm-workspace.yaml'));
  await run(nodeBin, [
    pnpmCli,
    'install',
    '--prod',
    '--frozen-lockfile',
    '--config.node-linker=hoisted',
    '--store-dir', join(buildDir, 'pnpm-store'),
  ], { cwd: installDir });

  const partial = `${payloadDir}.partial-${process.pid}`;
  await rm(partial, { recursive: true, force: true });
  await mkdir(join(partial, 'bin'), { recursive: true });
  await mkdir(join(partial, 'lib', 'node_modules'), { recursive: true });
  await mkdir(join(partial, 'tools'), { recursive: true });
  await mkdir(join(partial, 'licenses'), { recursive: true });

  const runtimeNode = join(partial, 'bin', target.startsWith('win32-') ? 'node.exe' : 'node');
  await cp(nodeBin, runtimeNode, { preserveTimestamps: true });
  if (!target.startsWith('win32-')) await chmod(runtimeNode, 0o755);
  await cp(join(installDir, 'node_modules'), join(partial, 'lib', 'node_modules'), { recursive: true, dereference: false, preserveTimestamps: true, verbatimSymlinks: true });
  await rewriteInternalSymlinks(
    join(partial, 'lib', 'node_modules'),
    join(installDir, 'node_modules'),
    join(partial, 'lib', 'node_modules'),
  );
  await cp(join(toolsDir, 'pnpm', 'node_modules', 'pnpm'), join(partial, 'lib', 'node_modules', 'pnpm'), { recursive: true, dereference: false, preserveTimestamps: true, force: true, verbatimSymlinks: true });
  await cp(llamaStageDir, join(partial, 'tools', 'llama'), { recursive: true, dereference: false, preserveTimestamps: true, verbatimSymlinks: true });
  const pluginDestination = join(partial, 'lib', 'node_modules', '@local-dsh', 'dsh-local-model');
  await mkdir(pluginDestination, { recursive: true });
  await cp(join(pluginDir, 'package.json'), join(pluginDestination, 'package.json'));
  await cp(join(pluginDir, 'cordis.patch.yml'), join(pluginDestination, 'cordis.patch.yml'));
  await cp(join(pluginDir, 'lib'), join(pluginDestination, 'lib'), { recursive: true });
  await cp(join(repo, 'LICENSE'), join(pluginDestination, 'LICENSE'));
  await cp(join(repo, 'NOTICE'), join(pluginDestination, 'NOTICE'));
  await cp(join(repo, 'LICENSE'), join(partial, 'licenses', 'LOCAL-DSH-LICENSE'));
  await cp(join(repo, 'NOTICE'), join(partial, 'licenses', 'LOCAL-DSH-NOTICE'));
  await cp(join(repo, 'THIRD_PARTY_NOTICES.md'), join(partial, 'licenses', 'THIRD_PARTY_NOTICES.md'));
  const nodeLicense = join(toolsDir, 'node', 'LICENSE');
  if (await exists(nodeLicense)) await cp(nodeLicense, join(partial, 'licenses', 'NODE-LICENSE'));

  const dshEntry = 'lib/node_modules/@deepseek-ai/dsh/lib/bin.js';
  const pnpmEntry = 'lib/node_modules/pnpm/bin/pnpm.cjs';
  const llamaEntry = `tools/llama/${target.startsWith('win32-') ? 'llama-server.exe' : 'llama-server'}`;
  if (target.startsWith('win32-')) {
    await writeFile(join(partial, 'bin', 'dsh.cmd'), '@echo off\r\n"%~dp0node.exe" "%~dp0..\\lib\\node_modules\\@deepseek-ai\\dsh\\lib\\bin.js" %*\r\n');
    await writeFile(join(partial, 'bin', 'pnpm.cmd'), '@echo off\r\n"%~dp0node.exe" "%~dp0..\\lib\\node_modules\\pnpm\\bin\\pnpm.cjs" %*\r\n');
  } else {
    await writeFile(join(partial, 'bin', 'dsh'), '#!/bin/sh\nSELF_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"\nexec "$SELF_DIR/node" "$SELF_DIR/../lib/node_modules/@deepseek-ai/dsh/lib/bin.js" "$@"\n');
    await writeFile(join(partial, 'bin', 'pnpm'), '#!/bin/sh\nSELF_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"\nexec "$SELF_DIR/node" "$SELF_DIR/../lib/node_modules/pnpm/bin/pnpm.cjs" "$@"\n');
    await chmod(join(partial, 'bin', 'dsh'), 0o755);
    await chmod(join(partial, 'bin', 'pnpm'), 0o755);
  }
  const pluginFiles = await filesUnder(pluginDir, (path) => !path.includes(`${sep}node_modules${sep}`));
  const inputFiles = [
    join(repo, 'LICENSE'),
    join(repo, 'NOTICE'),
    join(repo, 'THIRD_PARTY_NOTICES.md'),
    join(repo, 'runtime', 'package.json'),
    join(repo, 'runtime', 'pnpm-lock.yaml'),
    join(repo, 'runtime', 'pnpm-workspace.yaml'),
    join(repo, 'runtime', 'node-checksums.json'),
    join(repo, 'runtime', 'llama-checksums.json'),
    join(repo, 'scripts', 'run.mjs'),
    ...pluginFiles,
  ];
  const runtimeId = `${target}-${await hashInputs(inputFiles)}`;
  const packageManifest = await json(join(repo, 'runtime', 'package.json'));
  const llamaManifest = await json(join(repo, 'runtime', 'llama-checksums.json'));
  const manifest = {
    schemaVersion: 1,
    runtimeId,
    target,
    versions: {
      node: packageManifest.engines.node,
      pnpm: packageManifest.packageManager.replace(/^pnpm@/, ''),
      dsh: packageManifest.dependencies['@deepseek-ai/dsh'],
      llamaCpp: llamaManifest.version,
      localDshPlugin: (await json(join(pluginDir, 'package.json'))).version,
    },
    entries: {
      node: target.startsWith('win32-') ? 'bin/node.exe' : 'bin/node',
      dsh: dshEntry,
      pnpm: pnpmEntry,
      llamaServer: llamaEntry,
      localDshPlugin: 'lib/node_modules/@local-dsh/dsh-local-model',
    },
  };
  await writeFile(join(partial, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);

  await rm(payloadDir, { recursive: true, force: true });
  await rename(partial, payloadDir);
  console.log(`Runtime staged: ${runtimeId}`);
}

async function walk(root, visit) {
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const path = join(root, entry.name);
    await visit(path, entry);
    if (entry.isDirectory()) await walk(path, visit);
  }
}

async function filesUnder(root, include = () => true) {
  const files = [];
  await walk(root, async (path, entry) => {
    if (entry.isFile() && include(path)) files.push(path);
  });
  return files.sort();
}

async function rewriteInternalSymlinks(root, sourceRoot, destinationRoot) {
  const sourcePrefix = `${resolve(sourceRoot)}${sep}`;
  await walk(root, async (path, entry) => {
    if (!entry.isSymbolicLink()) return;
    const link = await readlink(path);
    if (!isAbsolute(link)) return;
    const normalized = resolve(link);
    if (!normalized.startsWith(sourcePrefix)) {
      throw new Error(`staging produced an external absolute symlink: ${relative(root, path)} -> ${link}`);
    }
    const mapped = join(destinationRoot, relative(sourceRoot, normalized));
    const replacement = relative(dirname(path), mapped) || '.';
    await rm(path, { force: true });
    await symlink(replacement, path);
  });
}

async function checkRuntime() {
  const manifest = await json(join(payloadDir, 'manifest.json'));
  for (const [name, entry] of Object.entries(manifest.entries)) {
    if (!(await exists(join(payloadDir, entry)))) throw new Error(`missing ${name} entry: ${entry}`);
  }
  const rootReal = await realpath(payloadDir);
  let files = 0;
  let bytes = 0;
  await walk(payloadDir, async (path, entry) => {
    if (entry.isSymbolicLink()) {
      const link = await readlink(path);
      if (isAbsolute(link)) throw new Error(`absolute symlink in payload: ${relative(payloadDir, path)} -> ${link}`);
      const resolved = await realpath(path);
      if (resolved !== rootReal && !resolved.startsWith(`${rootReal}${sep}`)) throw new Error(`escaping symlink: ${relative(payloadDir, path)}`);
    } else if (entry.isFile()) {
      files += 1;
      bytes += (await stat(path)).size;
    }
  });
  const node = join(payloadDir, manifest.entries.node);
  const dsh = join(payloadDir, manifest.entries.dsh);
  const llama = join(payloadDir, manifest.entries.llamaServer);
  const pnpm = join(payloadDir, 'bin', target.startsWith('win32-') ? 'pnpm.cmd' : 'pnpm');
  const nodeVersion = (await run(node, ['--version'], { capture: true })).stdout.trim();
  const pnpmVersion = (await run(pnpm, ['--version'], { capture: true })).stdout.trim();
  const dshHelp = await run(node, [dsh, '--help'], { capture: true });
  if (!/DeepSeek|dsh/i.test(`${dshHelp.stdout}\n${dshHelp.stderr}`)) throw new Error('DSH help smoke test returned unexpected output');
  const llamaVersion = await run(llama, ['--version'], { capture: true });
  const pluginManifest = join(payloadDir, 'lib', 'node_modules', '@local-dsh', 'dsh-local-model', 'package.json');
  const pluginClient = join(payloadDir, 'lib', 'node_modules', '@local-dsh', 'dsh-local-model', 'lib', 'client.js');
  if (!(await exists(pluginManifest)) || !(await exists(pluginClient))) throw new Error('Local DSH plugin is missing from the runtime');
  const profileHome = await mkdtemp(join(runtimeBuildDir, '.profile-check-'));
  const profileDir = join(profileHome, 'profiles', 'local-dsh');
  await mkdir(profileDir, { recursive: true });
  await writeFile(join(profileDir, 'package.json'), `${JSON.stringify({
    name: 'dsh-profile-local-dsh',
    private: true,
    dependencies: { '@local-dsh/dsh-local-model': manifest.versions.localDshPlugin },
    dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', '@local-dsh/dsh-local-model'] } },
  }, null, 2)}\n`);
  await writeFile(join(profileDir, 'cordis.patch.yml'), '[]\n');
  await writeFile(join(profileDir, 'pnpm-workspace.yaml'), 'packages:\n  - .\nnodeLinker: hoisted\nautoInstallPeers: false\n');
  const profilePlugin = join(profileDir, 'node_modules', '@local-dsh', 'dsh-local-model');
  await mkdir(dirname(profilePlugin), { recursive: true });
  await cp(join(payloadDir, manifest.entries.localDshPlugin), profilePlugin, { recursive: true });
  const launchWorkspace = join(profileHome, 'launch-workspace');
  await mkdir(launchWorkspace);
  try {
    const dump = await run(node, [dsh, '--profile', 'local-dsh', '--dump-config'], {
      cwd: launchWorkspace,
      capture: true,
      env: { DSH_HOME: profileHome, PATH: [join(payloadDir, 'bin'), process.env.PATH ?? ''].join(delimiter) },
    });
    if (!dump.stdout.includes('local-dsh-models')) throw new Error('desktop profile dump did not mount the Local DSH plugin');
  } finally {
    await rm(profileHome, { recursive: true, force: true });
  }
  const checkMarker = join(payloadDir, '.checked.json');
  if (!(await exists(checkMarker))) {
    await writeFile(checkMarker, `${JSON.stringify({ runtimeId: manifest.runtimeId, checkedAt: new Date().toISOString() }, null, 2)}\n`);
  }
  console.log(`Runtime check passed: ${files} files, ${(bytes / 1024 / 1024).toFixed(1)} MiB, Node ${nodeVersion}, pnpm ${pnpmVersion}, llama.cpp ${llamaVersion.stdout.trim().split('\n')[0] || 'ok'}`);
}

async function packRuntime() {
  const manifest = await json(join(payloadDir, 'manifest.json'));
  await mkdir(runtimeBuildDir, { recursive: true });
  await rm(archivePath, { force: true });
  const env = { COPYFILE_DISABLE: '1', GZIP: '-n' };
  await run('tar', ['-czf', archivePath, '-C', payloadDir, '.'], { env });
  const archiveSha256 = await hashFile(archivePath);
  const archiveStat = await stat(archivePath);
  const outerManifest = {
    schemaVersion: 1,
    runtimeId: manifest.runtimeId,
    target,
    archive: basename(archivePath),
    archiveSha256,
    archiveSize: archiveStat.size,
  };
  await writeFile(outerManifestPath, `${JSON.stringify(outerManifest, null, 2)}\n`);
  console.log(`Runtime archive: ${archivePath} (${(archiveStat.size / 1024 / 1024).toFixed(1)} MiB)`);
}

function embeddedEnv() {
  return {
    DSH_RUNTIME_ARCHIVE_PATH: archivePath,
    DSH_RUNTIME_MANIFEST_PATH: outerManifestPath,
    DSH_MODEL_CATALOG_PATH: join(repo, 'catalog', 'models.json'),
    LOCAL_DSH_BUILD_VERSION: buildVersion,
    PATH: [join(toolsDir, 'pnpm', 'node_modules', '.bin'), dirname(nodeBin), process.env.PATH ?? ''].join(delimiter),
  };
}

async function tauri() {
  const subcommand = args.shift();
  if (!subcommand) throw new Error('tauri subcommand is required');
  await run(nodeBin, [pnpmCli, 'exec', 'tauri', subcommand, ...args], { cwd: repo, env: embeddedEnv() });
}

async function dev() {
  const watcher = watchPlugin();
  console.log('Watching the local-model plugin; successful builds will hot-reload the managed DSH profile.');
  try {
    await run(nodeBin, [pnpmCli, 'exec', 'tauri', 'dev', ...args], {
      cwd: repo,
      env: {
        ...embeddedEnv(),
        LOCAL_DSH_DEV_PATCH_PATH: pluginDevPatch,
        LOCAL_DSH_PLUGIN_DEV_DIR: pluginDir,
        LOCAL_DSH_PLUGIN_DEV_URL: pathToFileURL(pluginDir).href,
      },
    });
  } finally {
    await watcher.close();
  }
}

async function check() {
  await buildPlugin({ check: true });
  await checkRuntime();
  await run('cargo', ['check', '--manifest-path', join(repo, 'src-tauri', 'Cargo.toml')], { env: embeddedEnv() });
}

async function clean(kind) {
  const targets = kind === 'runtime'
    ? [runtimeBuildDir, llamaStageDir]
    : kind === 'tools'
      ? [toolsDir]
      : [buildDir, join(repo, 'dist'), join(repo, 'src-tauri', 'target')];
  for (const path of targets) {
    if (!resolve(path).startsWith(`${repo}${sep}`)) throw new Error(`refusing to clean path outside repository: ${path}`);
    await rm(path, { recursive: true, force: true });
  }
}

const commands = {
  lock,
  dep: () => installDeps(),
  'plugin-build': () => buildPlugin(),
  'llama-stage': stageLlama,
  'runtime-stage': stageRuntime,
  'runtime-check': checkRuntime,
  'runtime-pack': packRuntime,
  check,
  dev,
  tauri,
  'clean-runtime': () => clean('runtime'),
  'clean-tools': () => clean('tools'),
  clean: () => clean('all'),
};

if (!commands[command]) {
  console.error(`unknown command: ${command ?? '(missing)'}`);
  process.exit(2);
}

await commands[command]();
