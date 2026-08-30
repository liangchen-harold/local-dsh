import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, watch as watchFileSystem } from 'node:fs';
import {
  access,
  chmod,
  cp,
  lstat,
  mkdir,
  mkdtemp,
  open,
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
import { tmpdir } from 'node:os';
import { basename, delimiter, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import process from 'node:process';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const targetIndex = args.indexOf('--target');
const target = targetIndex >= 0 ? args[targetIndex + 1] : hostTarget();
if (targetIndex >= 0) args.splice(targetIndex, 2);
const editionIndex = args.indexOf('--edition');
const runtimeEdition = editionIndex >= 0
  ? args[editionIndex + 1]
  : target.startsWith('darwin-') ? 'full' : 'lite';
if (editionIndex >= 0) args.splice(editionIndex, 2);
if (!['lite', 'full'].includes(runtimeEdition)) {
  throw new Error(`runtime edition must be lite or full, received ${runtimeEdition || '(empty)'}`);
}
const command = args.shift();

const desktopDir = join(repo, 'apps', 'desktop');
const tauriDir = join(desktopDir, 'src-tauri');
const runtimeSourceDir = join(desktopDir, 'packaging', 'runtime');
const modelCatalogPath = join(desktopDir, 'resources', 'models.json');
const websiteDir = join(repo, 'apps', 'website');
const buildDir = join(repo, '.build');
const toolsDir = join(buildDir, 'tools', target);
const nodeBin = join(toolsDir, 'node', target.startsWith('win32-') ? 'node.exe' : 'bin/node');
const pnpmCli = join(toolsDir, 'pnpm', 'node_modules', 'pnpm', 'bin', 'pnpm.cjs');
const pnpmWindowsFsArgs = target.startsWith('win32-')
  ? ['--config.enable-global-virtual-store=false']
  : [];
const pnpmConfigArgs = target.startsWith('win32-')
  ? ['--config.node-linker=hoisted']
  : [];
const runtimeBuildDir = join(buildDir, 'runtime', target, runtimeEdition);
const payloadDir = join(runtimeBuildDir, 'payload');
const llamaStageDir = join(buildDir, 'llama', target);
const archivePath = join(runtimeBuildDir, `local-dsh-runtime-${target}-${runtimeEdition}.tar.gz`);
const outerManifestPath = `${archivePath}.manifest.json`;
const runtimeSignStamp = join(payloadDir, '.signed.json');
const nodeEntitlementsPath = join(tauriDir, 'entitlements', 'node-runtime.plist');
const pluginDir = join(repo, 'packages', 'local-dsh');
const pluginDevPatch = join(pluginDir, 'dev-hmr.patch.yml');
const releaseBuild = process.env.LOCAL_DSH_RELEASE_BUILD === '1';
let cachedReleaseMetadata;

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

function developmentBuildVersion() {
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

function releaseMetadata() {
  if (cachedReleaseMetadata) return cachedReleaseMetadata;
  const tags = (gitOutput(['tag', '--points-at', 'HEAD']) ?? '')
    .split('\n')
    .map((value) => value.trim())
    .filter(Boolean);
  const releaseTags = tags.filter((tag) => /^v(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/.test(tag));
  if (releaseTags.length === 0) {
    const found = tags.length > 0 ? ` Found: ${tags.join(', ')}.` : '';
    throw new Error(`release build requires a v<major>.<minor>.<patch> tag on HEAD.${found}`);
  }
  if (releaseTags.length > 1) {
    throw new Error(`release build requires exactly one release tag on HEAD; found: ${releaseTags.join(', ')}`);
  }
  const worktree = spawnSync('git', ['status', '--porcelain=v1', '--untracked-files=normal'], {
    cwd: repo,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (worktree.status !== 0) {
    throw new Error(`failed to inspect Git worktree: ${worktree.stderr.trim() || `git exited with ${worktree.status}`}`);
  }
  if (worktree.stdout.trim()) {
    throw new Error('release build requires a clean Git worktree; commit or remove local changes after tagging');
  }
  const tag = releaseTags[0];
  cachedReleaseMetadata = { tag, bundleVersion: tag.slice(1) };
  return cachedReleaseMetadata;
}

function appBuildVersion() {
  return releaseBuild ? releaseMetadata().tag : developmentBuildVersion();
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

async function resetDirectory(path) {
  await rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 });
  for (let attempt = 0; ; attempt += 1) {
    try {
      await mkdir(path, { recursive: true });
      return;
    } catch (error) {
      if (!['EACCES', 'EBUSY', 'EPERM'].includes(error?.code) || attempt === 39) throw error;
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 250));
    }
  }
}

async function renameWithRetry(source, destination) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      await rename(source, destination);
      return;
    } catch (error) {
      if (!['EACCES', 'EBUSY', 'EPERM'].includes(error?.code) || attempt === 39) throw error;
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 250));
    }
  }
}

async function run(bin, runArgs, options = {}) {
  const printable = [bin, ...runArgs].map((value) => value.includes(' ') ? JSON.stringify(value) : value).join(' ');
  console.log(`> ${options.display ?? printable}`);
  return await new Promise((resolvePromise, reject) => {
    const child = spawn(bin, runArgs, {
      cwd: options.cwd ?? repo,
      env: {
        ...process.env,
        PATH: [dirname(nodeBin), process.env.PATH ?? ''].join(delimiter),
        ...options.env,
      },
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
  hash.update(runtimeEdition);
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
  await run(nodeBin, [pnpmCli, ...pnpmConfigArgs, ...common, '--store-dir', join(buildDir, 'pnpm-store')], { cwd: repo });
  const stamp = join(buildDir, 'stamps', target, 'dep.json');
  await mkdir(dirname(stamp), { recursive: true });
  await writeFile(stamp, `${JSON.stringify({ target, installedAt: new Date().toISOString() }, null, 2)}\n`);
}

async function buildPlugin({ check = false } = {}) {
  await run(nodeBin, [pnpmCli, ...pnpmConfigArgs, '--filter', '@local-dsh/local-dsh', check ? 'check' : 'build'], { cwd: repo });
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
  await run(nodeBin, [pnpmCli, ...pnpmConfigArgs, 'install', '--lockfile-only', '--no-frozen-lockfile', '--store-dir', join(buildDir, 'pnpm-store')], { cwd: repo });
  await run(nodeBin, [pnpmCli, 'install', '--lockfile-only', '--no-frozen-lockfile', '--store-dir', join(buildDir, 'pnpm-store')], { cwd: runtimeSourceDir });
}

async function stageLlama() {
  if (runtimeEdition !== 'full') throw new Error('the lite edition does not stage llama.cpp');
  const manifest = await json(join(runtimeSourceDir, 'llama-checksums.json'));
  const item = manifest.targets[target];
  if (!item) throw new Error(`llama.cpp has no asset for ${target}`);
  const archives = item.archives ?? [item];
  if (archives.some((archive) => !archive.filename || !archive.sha256)) {
    throw new Error(`llama.cpp ${target} has an invalid archive manifest`);
  }
  const extracted = `${llamaStageDir}.extracted-${process.pid}`;
  const staged = `${llamaStageDir}.partial-${process.pid}`;
  await rm(extracted, { recursive: true, force: true });
  await rm(staged, { recursive: true, force: true });
  await mkdir(extracted, { recursive: true });
  for (const archiveItem of archives) {
    const archive = join(buildDir, 'downloads', archiveItem.filename);
    const url = `https://github.com/ggml-org/llama.cpp/releases/download/${manifest.version}/${archiveItem.filename}`;
    await download(url, archive, archiveItem.sha256);
    if (archiveItem.filename.endsWith('.zip')) {
      await run('unzip', ['-qo', archiveItem.filename, '-d', extracted], { cwd: dirname(archive) });
    } else {
      await run('tar', ['-xf', archive, '-C', extracted]);
    }
  }
  const serverName = target.startsWith('win32-') ? 'llama-server.exe' : 'llama-server';
  const server = await findFile(extracted, serverName);
  if (!server) throw new Error(`${serverName} not found in ${target} archives`);
  const root = dirname(server);
  await mkdir(staged, { recursive: true });
  let stagedFiles = 0;
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (!isLlamaServerRuntimeFile(entry.name, serverName)) continue;
    await cp(join(root, entry.name), join(staged, entry.name), {
      recursive: true,
      dereference: false,
      preserveTimestamps: true,
      verbatimSymlinks: true,
    });
    stagedFiles += 1;
  }
  if (!await exists(join(staged, serverName))) throw new Error(`failed to stage ${serverName}`);
  if (!target.startsWith('win32-')) await chmod(join(staged, serverName), 0o755);
  await rm(llamaStageDir, { recursive: true, force: true });
  await mkdir(dirname(llamaStageDir), { recursive: true });
  await rename(staged, llamaStageDir);
  await rm(extracted, { recursive: true, force: true });
  const source = {
    version: manifest.version,
    target,
    minimumDriver: item.minimumDriver,
    archives,
  };
  await writeFile(join(llamaStageDir, '.source.json'), `${JSON.stringify(source, null, 2)}\n`);
  console.log(`llama.cpp ${manifest.version} server runtime staged for ${target}: ${stagedFiles + 1} files`);
}

function isLlamaServerRuntimeFile(filename, serverName) {
  if (filename === serverName || /^LICENSE(?:[.-]|$)/i.test(filename)) return true;
  const lower = filename.toLowerCase();
  const isLibrary = target.startsWith('darwin-')
    ? lower.endsWith('.dylib')
    : target.startsWith('linux-')
      ? lower.endsWith('.so') || lower.includes('.so.')
      : lower.endsWith('.dll');
  if (!isLibrary) return false;
  return lower.startsWith('libggml')
    || lower.startsWith('ggml')
    || lower === 'libomp.dll'
    || /^cudart64_.*\.dll$/.test(lower)
    || /^cublas64_.*\.dll$/.test(lower)
    || /^cublaslt64_.*\.dll$/.test(lower)
    || lower.startsWith('libllama-server')
    || lower.startsWith('llama-server')
    || lower.startsWith('libllama-common')
    || lower.startsWith('llama-common')
    || /^(?:lib)?llama(?:\.|$)/.test(lower)
    || /^(?:lib)?mtmd(?:\.|-)/.test(lower);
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
  if (!(await exists(join(runtimeSourceDir, 'pnpm-lock.yaml')))) {
    throw new Error('apps/desktop/packaging/runtime/pnpm-lock.yaml is missing; run make lock once');
  }
  const installDir = join(runtimeBuildDir, 'install');
  const runtimeStoreCacheDir = target.startsWith('win32-')
    ? join(buildDir, 'runtime', target, '.pnpm-store')
    : join(runtimeBuildDir, '.pnpm-store');
  const runtimeStoreDir = target.startsWith('win32-')
    ? join(installDir, '.pnpm-store')
    : join(buildDir, 'pnpm-store');
  if (target.startsWith('win32-') && await exists(runtimeStoreDir)) {
    await rm(runtimeStoreCacheDir, { recursive: true, force: true });
    await rename(runtimeStoreDir, runtimeStoreCacheDir);
  }
  await resetDirectory(installDir);
  if (target.startsWith('win32-') && await exists(runtimeStoreCacheDir)) {
    await rename(runtimeStoreCacheDir, runtimeStoreDir);
  }
  await cp(join(runtimeSourceDir, 'package.json'), join(installDir, 'package.json'));
  await cp(join(runtimeSourceDir, 'pnpm-lock.yaml'), join(installDir, 'pnpm-lock.yaml'));
  await cp(join(runtimeSourceDir, 'pnpm-workspace.yaml'), join(installDir, 'pnpm-workspace.yaml'));
  await run(nodeBin, [
    pnpmCli,
    'install',
    '--prod',
    '--frozen-lockfile',
    '--config.node-linker=hoisted',
    ...pnpmWindowsFsArgs,
    '--store-dir', runtimeStoreDir,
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
  if (target.startsWith('win32-')) {
    await rm(runtimeStoreCacheDir, { recursive: true, force: true });
    await rename(runtimeStoreDir, runtimeStoreCacheDir);
  }
  await cp(join(toolsDir, 'pnpm', 'node_modules', 'pnpm'), join(partial, 'lib', 'node_modules', 'pnpm'), { recursive: true, dereference: false, preserveTimestamps: true, force: true, verbatimSymlinks: true });
  await pruneRuntimeDependencies(join(partial, 'lib', 'node_modules'));
  if (runtimeEdition === 'full') {
    await cp(llamaStageDir, join(partial, 'tools', 'llama'), { recursive: true, dereference: false, preserveTimestamps: true, verbatimSymlinks: true });
  }
  const pluginDestination = join(partial, 'lib', 'node_modules', '@local-dsh', 'local-dsh');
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
    join(runtimeSourceDir, 'package.json'),
    join(runtimeSourceDir, 'pnpm-lock.yaml'),
    join(runtimeSourceDir, 'pnpm-workspace.yaml'),
    join(runtimeSourceDir, 'node-checksums.json'),
    join(repo, 'scripts', 'run.mjs'),
    ...pluginFiles,
  ];
  if (runtimeEdition === 'full') inputFiles.push(join(runtimeSourceDir, 'llama-checksums.json'));
  const runtimeId = `${target}-${runtimeEdition}-${await hashInputs(inputFiles)}`;
  const packageManifest = await json(join(runtimeSourceDir, 'package.json'));
  const llamaSource = runtimeEdition === 'full'
    ? await json(join(llamaStageDir, '.source.json'))
    : undefined;
  const manifest = {
    schemaVersion: 2,
    runtimeId,
    target,
    runtimeEdition,
    localInference: llamaSource === undefined ? null : {
      version: llamaSource.version,
      entry: llamaEntry,
    },
    versions: {
      node: packageManifest.engines.node,
      pnpm: packageManifest.packageManager.replace(/^pnpm@/, ''),
      dsh: packageManifest.dependencies['@deepseek-ai/dsh'],
      localDshPlugin: (await json(join(pluginDir, 'package.json'))).version,
    },
    entries: {
      node: target.startsWith('win32-') ? 'bin/node.exe' : 'bin/node',
      dsh: dshEntry,
      pnpm: pnpmEntry,
      localDshPlugin: 'lib/node_modules/@local-dsh/local-dsh',
    },
  };
  await writeFile(join(partial, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  await assertNativeArtifactsMatchTarget(partial);

  await rm(payloadDir, {
    recursive: true,
    force: true,
    maxRetries: 40,
    retryDelay: 250,
  });
  await renameWithRetry(partial, payloadDir);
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

async function pruneRuntimeDependencies(nodeModulesRoot) {
  let removed = 0;
  const nodePty = join(nodeModulesRoot, 'node-pty');
  const nodePtyPrebuilds = join(nodePty, 'prebuilds');
  if (await exists(nodePtyPrebuilds)) {
    if (!await exists(join(nodePtyPrebuilds, target))) {
      throw new Error(`node-pty has no prebuild for ${target}`);
    }
    for (const entry of await readdir(nodePtyPrebuilds, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name === target) continue;
      await rm(join(nodePtyPrebuilds, entry.name), { recursive: true, force: true });
      removed += 1;
    }
  }
  if (await exists(join(nodePty, 'third_party'))) {
    await rm(join(nodePty, 'third_party'), { recursive: true, force: true });
    removed += 1;
  }

  const pnpmRoot = join(nodeModulesRoot, 'pnpm');
  const reflinkRoot = join(pnpmRoot, 'dist', 'node_modules', '@reflink');
  const reflinkTarget = target.startsWith('win32-')
    ? `reflink-win32-${target.slice('win32-'.length)}-msvc`
    : target.startsWith('linux-')
      ? `reflink-linux-${target.slice('linux-'.length)}-gnu`
      : `reflink-${target}`;
  if (await exists(reflinkRoot)) {
    for (const entry of await readdir(reflinkRoot, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name === 'reflink' || entry.name === reflinkTarget) continue;
      await rm(join(reflinkRoot, entry.name), { recursive: true, force: true });
      removed += 1;
    }
  }
  if (!target.startsWith('win32-')) {
    for (const vendorDir of [
      join(pnpmRoot, 'artifacts', 'exe', 'dist', 'vendor'),
      join(pnpmRoot, 'dist', 'vendor'),
    ]) {
      if (!await exists(vendorDir)) continue;
      for (const entry of await readdir(vendorDir, { withFileTypes: true })) {
        if (!entry.isFile() || !/^fastlist-.*\.exe$/i.test(entry.name)) continue;
        await rm(join(vendorDir, entry.name), { force: true });
        removed += 1;
      }
    }
  }
  console.log(`Runtime native dependencies pruned for ${target}: ${removed} foreign platform entries removed`);
}

async function nativeBinaryPlatform(path) {
  const handle = await open(path, 'r');
  try {
    const header = Buffer.alloc(4096);
    const { bytesRead } = await handle.read(header, 0, header.length, 0);
    if (bytesRead >= 4 && header[0] === 0x7f && header[1] === 0x45 && header[2] === 0x4c && header[3] === 0x46) return 'linux';
    if (bytesRead >= 2 && header[0] === 0x4d && header[1] === 0x5a) return 'win32';
    if (bytesRead >= 4) {
      const magic = header.subarray(0, 4).toString('hex');
      if (['feedface', 'cefaedfe', 'feedfacf', 'cffaedfe', 'cafebabe', 'bebafeca', 'cafebabf', 'bfbafeca'].includes(magic)) return 'darwin';
    }
    return undefined;
  } finally {
    await handle.close();
  }
}

async function assertNativeArtifactsMatchTarget(root) {
  const expected = target.split('-')[0];
  const foreign = [];
  await walk(root, async (path, entry) => {
    if (!entry.isFile()) return;
    const info = await stat(path);
    const likelyNative = (info.mode & 0o111) !== 0
      || /\.(?:node|dylib|so(?:\.[\d.]+)?|dll|exe)$/i.test(entry.name);
    if (!likelyNative || info.size < 4) return;
    const actual = await nativeBinaryPlatform(path);
    if (actual && actual !== expected) foreign.push(`${relative(root, path)} (${actual})`);
  });
  if (foreign.length > 0) {
    throw new Error(`runtime for ${target} contains foreign native binaries:\n${foreign.join('\n')}`);
  }
}

async function nativeBinaries(root, platform) {
  const binaries = [];
  await walk(root, async (path, entry) => {
    if (!entry.isFile()) return;
    const info = await stat(path);
    const likelyNative = (info.mode & 0o111) !== 0
      || /\.(?:node|dylib|so(?:\.[\d.]+)?|dll|exe)$/i.test(entry.name);
    if (!likelyNative || info.size < 4) return;
    if (await nativeBinaryPlatform(path) === platform) binaries.push(path);
  });
  return binaries.sort((left, right) => left.localeCompare(right));
}

async function signRuntime() {
  if (!target.startsWith('darwin-')) throw new Error(`runtime signing is only supported for macOS, received ${target}`);
  const identity = process.env.APPLE_SIGNING_IDENTITY?.trim();
  if (!identity) throw new Error('APPLE_SIGNING_IDENTITY is required for macOS distribution builds');
  if (!await exists(nodeEntitlementsPath)) throw new Error(`Node entitlements are missing: ${nodeEntitlementsPath}`);

  const manifestPath = join(payloadDir, 'manifest.json');
  const manifest = await json(manifestPath);
  const node = join(payloadDir, manifest.entries.node);
  const binaries = await nativeBinaries(payloadDir, 'darwin');
  if (!binaries.includes(node)) throw new Error(`runtime Node executable is not a Mach-O file: ${node}`);

  // Sign nested code explicitly. Node is last because it hosts the native addons above.
  binaries.sort((left, right) => Number(left === node) - Number(right === node) || left.localeCompare(right));
  for (const binary of binaries) {
    const signArgs = ['--force', '--options', 'runtime', '--timestamp', '--sign', identity];
    if (binary === node) signArgs.push('--entitlements', nodeEntitlementsPath);
    signArgs.push(binary);
    await run('codesign', signArgs);
    await run('codesign', ['--verify', '--strict', '--verbose=2', binary]);
  }

  const nodeEntitlements = await run('codesign', ['--display', '--entitlements', ':-', node], { capture: true });
  if (`${nodeEntitlements.stdout}\n${nodeEntitlements.stderr}`.includes('com.apple.security.get-task-allow')) {
    throw new Error('distribution Node signature unexpectedly contains com.apple.security.get-task-allow');
  }

  const unsignedRuntimeId = manifest.unsignedRuntimeId ?? manifest.runtimeId;
  const identityHash = createHash('sha256').update(identity).digest('hex').slice(0, 12);
  const entitlementsHash = await hashFile(nodeEntitlementsPath);
  const signatureProfileHash = createHash('sha256')
    .update(identity)
    .update('\0')
    .update(entitlementsHash)
    .digest('hex')
    .slice(0, 12);
  const signedAt = new Date().toISOString();
  manifest.unsignedRuntimeId = unsignedRuntimeId;
  manifest.runtimeId = `${unsignedRuntimeId}-signed-${signatureProfileHash}`;
  manifest.signing = {
    platform: 'darwin',
    identityHash,
    entitlementsHash,
    signatureProfileHash,
    hardenedRuntime: true,
    binaryCount: binaries.length,
  };
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);

  const checkMarker = join(payloadDir, '.checked.json');
  if (await exists(checkMarker)) {
    const marker = await json(checkMarker);
    await writeFile(checkMarker, `${JSON.stringify({ ...marker, runtimeId: manifest.runtimeId, signedAt }, null, 2)}\n`);
  }
  await writeFile(runtimeSignStamp, `${JSON.stringify({
    runtimeId: manifest.runtimeId,
    identityHash,
    entitlementsHash,
    signatureProfileHash,
    signedAt,
    binaries: binaries.map((path) => relative(payloadDir, path)),
  }, null, 2)}\n`);
  console.log(`Runtime signed for distribution: ${binaries.length} Mach-O files`);
}

async function checkRuntime() {
  const manifest = await json(join(payloadDir, 'manifest.json'));
  if (manifest.schemaVersion !== 2 || !['lite', 'full'].includes(manifest.runtimeEdition)) {
    throw new Error('runtime manifest has an unsupported edition schema');
  }
  if ((manifest.runtimeEdition === 'lite') !== (manifest.localInference === null)) {
    throw new Error('runtime edition and local inference capability are inconsistent');
  }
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
  await assertNativeArtifactsMatchTarget(payloadDir);
  const node = join(payloadDir, manifest.entries.node);
  const dsh = join(payloadDir, manifest.entries.dsh);
  const pnpm = join(payloadDir, manifest.entries.pnpm);
  const nodeVersion = (await run(node, ['--version'], { capture: true })).stdout.trim();
  const pnpmVersion = (await run(node, [pnpm, '--version'], { capture: true })).stdout.trim();
  const dshHelp = await run(node, [dsh, '--help'], { capture: true });
  if (!/DeepSeek|dsh/i.test(`${dshHelp.stdout}\n${dshHelp.stderr}`)) throw new Error('DSH help smoke test returned unexpected output');
  let llamaVersion = '';
  let llamaDevices = '';
  if (manifest.localInference === null) {
    if (await exists(join(payloadDir, 'tools', 'llama'))) {
      throw new Error('lite runtime unexpectedly contains llama.cpp');
    }
  } else {
    const llama = join(payloadDir, manifest.localInference.entry);
    if (!(await exists(llama))) throw new Error(`missing llama.cpp entry: ${manifest.localInference.entry}`);
    llamaVersion = (await run(llama, ['--version'], { capture: true })).stdout.trim().split('\n')[0] || 'ok';
  }
  if (manifest.localInference !== null && target === 'win32-x64') {
    const llama = join(payloadDir, manifest.localInference.entry);
    const llamaFiles = await readdir(dirname(llama));
    for (const [label, pattern] of [
      ['ggml-cuda.dll', /^ggml-cuda\.dll$/i],
      ['CUDA runtime', /^cudart64_.*\.dll$/i],
      ['cuBLAS', /^cublas64_.*\.dll$/i],
      ['cuBLAS Lt', /^cublaslt64_.*\.dll$/i],
    ]) {
      if (!llamaFiles.some((filename) => pattern.test(filename))) {
        throw new Error(`CUDA runtime is missing ${label}`);
      }
    }
    const devices = await run(llama, ['--list-devices'], { capture: true });
    llamaDevices = `${devices.stdout}\n${devices.stderr}`.trim();
  }
  const pluginManifest = join(payloadDir, 'lib', 'node_modules', '@local-dsh', 'local-dsh', 'package.json');
  const pluginClient = join(payloadDir, 'lib', 'node_modules', '@local-dsh', 'local-dsh', 'lib', 'client.js');
  if (!(await exists(pluginManifest)) || !(await exists(pluginClient))) throw new Error('Local DSH plugin is missing from the runtime');
  const profileHome = await mkdtemp(join(tmpdir(), 'local-dsh-profile-check-'));
  const profileDir = join(profileHome, 'profiles', 'local-dsh');
  await mkdir(profileDir, { recursive: true });
  await writeFile(join(profileDir, 'package.json'), `${JSON.stringify({
    name: 'dsh-profile-local-dsh',
    private: true,
    dependencies: {},
    dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', '@dsh-fish/hub', 'dshmarket', '@local-dsh/local-dsh'] } },
  }, null, 2)}\n`);
  await writeFile(join(profileDir, 'cordis.patch.yml'), '# Local DSH marketplace selection (managed)\n- id: hub\n  disabled: true\n- id: dsh-market\n  disabled: true\n# End Local DSH marketplace selection\n');
  await writeFile(join(profileDir, 'pnpm-workspace.yaml'), 'packages:\n  - .\nnodeLinker: hoisted\nautoInstallPeers: false\n');
  await writeFile(join(profileDir, 'pnpm-lock.yaml'), "lockfileVersion: '9.0'\n\nimporters:\n\n  .:\n    dependencies:\n      '@local-dsh/local-dsh':\n        specifier: 0.1.0\n        version: 0.1.0\n");
  const fallbackModules = join(profileHome, 'profiles', 'node_modules');
  for (const [packageName, sourcePath] of [
    ['@local-dsh/local-dsh', manifest.entries.localDshPlugin],
    ['@dsh-fish/hub', 'lib/node_modules/@dsh-fish/hub'],
    ['dshmarket', 'lib/node_modules/dshmarket'],
  ]) {
    const source = join(payloadDir, sourcePath);
    const destination = join(fallbackModules, packageName);
    await mkdir(dirname(destination), { recursive: true });
    await symlink(source, destination, target.startsWith('win32-') ? 'junction' : 'dir');
  }
  const fixturePlugin = join(profileHome, 'profile-smoke-plugin');
  await mkdir(fixturePlugin);
  await writeFile(join(fixturePlugin, 'package.json'), `${JSON.stringify({
    name: 'local-dsh-profile-smoke-plugin',
    version: '1.0.0',
    dsh: { bundle: { patch: './cordis.patch.yml' } },
  }, null, 2)}\n`);
  await writeFile(join(fixturePlugin, 'cordis.patch.yml'), '- insert:\n    - id: local-dsh-profile-smoke\n      name: local-dsh-profile-smoke-plugin\n');
  const launchWorkspace = join(profileHome, 'launch-workspace');
  await mkdir(launchWorkspace);
  try {
    const dump = await run(node, [dsh, '--profile', 'local-dsh', '--dump-config'], {
      cwd: launchWorkspace,
      capture: true,
      env: { DSH_HOME: profileHome, PATH: [join(payloadDir, 'bin'), process.env.PATH ?? ''].join(delimiter) },
    });
    for (const id of ['local-dsh-models', 'hub', 'dsh-market']) {
      if (!dump.stdout.includes(id)) throw new Error(`desktop profile dump did not compose ${id}`);
    }
    await run(node, [dsh, 'plugin', '--profile', 'local-dsh', 'install', '--offline'], {
      cwd: launchWorkspace,
      capture: true,
      env: { DSH_HOME: profileHome, PATH: [join(payloadDir, 'bin'), process.env.PATH ?? ''].join(delimiter) },
    });
    const profilePackage = await json(join(profileDir, 'package.json'));
    if (profilePackage.dependencies?.['@local-dsh/local-dsh'] !== undefined) {
      throw new Error('Local DSH plugin must not be a pnpm-managed profile dependency');
    }
    await run(node, [
      dsh,
      'plugin',
      '--profile',
      'local-dsh',
      'add',
      '--offline',
      `file:${fixturePlugin}`,
    ], {
      cwd: launchWorkspace,
      capture: true,
      env: { DSH_HOME: profileHome, PATH: [join(payloadDir, 'bin'), process.env.PATH ?? ''].join(delimiter) },
    });
    const installedProfile = await json(join(profileDir, 'package.json'));
    if (installedProfile.dependencies?.['@local-dsh/local-dsh'] !== undefined) {
      throw new Error('pnpm add attempted to manage the Local DSH plugin');
    }
    if (installedProfile.dependencies?.['local-dsh-profile-smoke-plugin'] === undefined) {
      throw new Error('profile plugin smoke fixture was not installed');
    }
    if (!installedProfile.dsh?.profile?.bundles?.includes('local-dsh-profile-smoke-plugin')) {
      throw new Error('profile plugin smoke fixture was not added to DSH bundles');
    }
    await run(node, ['--input-type=module', '--eval', `
      import { createRequire } from 'node:module'
      import { pathToFileURL } from 'node:url'
      const profileRequire = createRequire(process.env.LOCAL_DSH_PROFILE_MANIFEST)
      for (const packageName of ['@local-dsh/local-dsh', '@dsh-fish/hub', 'dshmarket']) {
        await import(pathToFileURL(profileRequire.resolve(packageName)).href)
      }
    `], {
      cwd: launchWorkspace,
      capture: true,
      env: {
        LOCAL_DSH_PROFILE_MANIFEST: join(profileDir, 'package.json'),
        PATH: [join(payloadDir, 'bin'), process.env.PATH ?? ''].join(delimiter),
      },
    });
  } finally {
    await rm(profileHome, { recursive: true, force: true });
  }
  const checkMarker = join(payloadDir, '.checked.json');
  if (!(await exists(checkMarker))) {
    await writeFile(checkMarker, `${JSON.stringify({ runtimeId: manifest.runtimeId, checkedAt: new Date().toISOString() }, null, 2)}\n`);
  }
  const deviceLines = llamaDevices.split(/\r?\n/).filter(Boolean);
  const deviceSummary = llamaDevices
    ? `, devices: ${deviceLines.find((line) => /^\s*(?:CUDA|Vulkan|ROCm)\d+:/i.test(line)) ?? deviceLines[0] ?? 'checked'}`
    : '';
  const inferenceSummary = manifest.localInference === null
    ? ', lite edition, local inference omitted'
    : `, llama.cpp ${llamaVersion}${deviceSummary}`;
  console.log(`Runtime check passed: ${files} files, ${(bytes / 1024 / 1024).toFixed(1)} MiB, Node ${nodeVersion}, pnpm ${pnpmVersion}${inferenceSummary}`);
}

async function packRuntime() {
  const manifest = await json(join(payloadDir, 'manifest.json'));
  await mkdir(runtimeBuildDir, { recursive: true });
  await rm(archivePath, { force: true });
  const env = { COPYFILE_DISABLE: '1', GZIP: '-n' };
  await run('tar', ['-czf', basename(archivePath), '-C', basename(payloadDir), '.'], {
    cwd: runtimeBuildDir,
    env,
  });
  const archiveSha256 = await hashFile(archivePath);
  const archiveStat = await stat(archivePath);
  const outerManifest = {
    schemaVersion: 2,
    runtimeId: manifest.runtimeId,
    target,
    runtimeEdition: manifest.runtimeEdition,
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
    DSH_MODEL_CATALOG_PATH: modelCatalogPath,
    LOCAL_DSH_BUILD_VERSION: appBuildVersion(),
    PATH: [join(toolsDir, 'pnpm', 'node_modules', '.bin'), dirname(nodeBin), process.env.PATH ?? ''].join(delimiter),
  };
}

async function tauri() {
  const subcommand = args.shift();
  if (!subcommand) throw new Error('tauri subcommand is required');
  const tauriArgs = [pnpmCli, ...pnpmConfigArgs, 'exec', 'tauri', subcommand, ...args];
  if (subcommand === 'build') {
    const buildConfig = {};
    if (releaseBuild) buildConfig.version = releaseMetadata().bundleVersion;
    if (target.startsWith('win32-')) {
      const tauriConfig = await json(join(tauriDir, 'tauri.conf.json'));
      const bundleVersion = releaseBuild ? releaseMetadata().bundleVersion : tauriConfig.version;
      const editionSuffix = runtimeEdition === 'lite' ? '_lite' : '';
      buildConfig.mainBinaryName = `${tauriConfig.productName}_${bundleVersion}${editionSuffix}_${bundleArchitecture()}`;
    }
    if (Object.keys(buildConfig).length > 0) tauriArgs.push('--config', JSON.stringify(buildConfig));
  }
  await run(nodeBin, tauriArgs, { cwd: desktopDir, env: embeddedEnv() });
}

function bundleArchitecture() {
  if (target === 'win32-x64') return 'x86';
  return target.endsWith('-arm64')
    ? 'arm64'
    : target.endsWith('-x64')
      ? 'x64'
      : target.slice(target.lastIndexOf('-') + 1);
}

async function builtDmgPath() {
  const tauriConfig = await json(join(tauriDir, 'tauri.conf.json'));
  const bundleVersion = releaseBuild ? releaseMetadata().bundleVersion : tauriConfig.version;
  const bundleArch = target.endsWith('-arm64') ? 'aarch64' : bundleArchitecture();
  return {
    bundleArch,
    path: join(
      tauriDir,
      'target',
      'release',
      'bundle',
      'dmg',
      `${tauriConfig.productName}_${bundleVersion}_${bundleArch}.dmg`,
    ),
  };
}

async function notarizeDmg() {
  if (!target.startsWith('darwin-')) throw new Error(`DMG notarization is only supported for macOS, received ${target}`);
  const issuer = process.env.APPLE_API_ISSUER?.trim();
  const keyId = process.env.APPLE_API_KEY?.trim();
  const keyPath = process.env.APPLE_API_KEY_PATH?.trim();
  if (!issuer || !keyId || !keyPath) throw new Error('APPLE_API_ISSUER, APPLE_API_KEY, and APPLE_API_KEY_PATH are required');

  const { path: dmg } = await builtDmgPath();
  if (!await exists(dmg)) throw new Error(`built DMG is missing: ${dmg}`);

  await run('xcrun', [
    'notarytool',
    'submit',
    dmg,
    '--issuer', issuer,
    '--key-id', keyId,
    '--key', keyPath,
    '--wait',
  ], { display: `xcrun notarytool submit ${JSON.stringify(dmg)} --issuer [redacted] --key-id [redacted] --key [redacted] --wait` });
  await run('xcrun', ['stapler', 'staple', dmg]);
  await run('xcrun', ['stapler', 'validate', dmg]);
  await run('codesign', ['--verify', '--strict', '--verbose=2', dmg]);
  await run('spctl', ['--assess', '--type', 'open', '--context', 'context:primary-signature', '--verbose=4', dmg]);
  console.log(`DMG notarized and stapled: ${dmg}`);
}

async function copyWebsiteDmg() {
  if (!target.startsWith('darwin-')) throw new Error(`website DMG publishing is only supported for macOS, received ${target}`);
  const { path: source } = await builtDmgPath();
  if (!await exists(source)) throw new Error(`built DMG is missing: ${source}`);
  await run('xcrun', ['stapler', 'validate', source]);
  await run('spctl', ['--assess', '--type', 'open', '--context', 'context:primary-signature', '--verbose=4', source]);
  const destination = join(websiteDir, 'public', 'assets', basename(source));
  await mkdir(dirname(destination), { recursive: true });
  await cp(source, destination, { preserveTimestamps: true });
  console.log(`Website DMG updated: ${destination}`);
}

async function dev() {
  const watcher = watchPlugin();
  console.log('Watching the local-model plugin; successful builds will hot-reload the managed DSH profile.');
  try {
    await run(nodeBin, [pnpmCli, ...pnpmConfigArgs, 'exec', 'tauri', 'dev', ...args], {
      cwd: desktopDir,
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
  await run('cargo', ['fmt', '--manifest-path', join(tauriDir, 'Cargo.toml'), '--check'], { env: embeddedEnv() });
  await run('cargo', ['clippy', '--manifest-path', join(tauriDir, 'Cargo.toml'), '--all-targets', '--', '-D', 'warnings'], { env: embeddedEnv() });
  await run('cargo', ['check', '--manifest-path', join(tauriDir, 'Cargo.toml')], { env: embeddedEnv() });
  await run('cargo', ['test', '--manifest-path', join(tauriDir, 'Cargo.toml')], { env: embeddedEnv() });
}

async function clean(kind) {
  const targets = kind === 'runtime'
    ? [runtimeBuildDir, llamaStageDir]
    : kind === 'tools'
      ? [toolsDir]
      : [buildDir, join(tauriDir, 'target')];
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
  'runtime-sign': signRuntime,
  'runtime-pack': packRuntime,
  check,
  dev,
  tauri,
  'release-version': () => {
    try {
      const release = releaseMetadata();
      console.log(`Release version: ${release.tag} (Tauri bundle version ${release.bundleVersion})`);
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    }
  },
  'dmg-notarize': notarizeDmg,
  'website-dmg': copyWebsiteDmg,
  'clean-runtime': () => clean('runtime'),
  'clean-tools': () => clean('tools'),
  clean: () => clean('all'),
};

if (!commands[command]) {
  console.error(`unknown command: ${command ?? '(missing)'}`);
  process.exit(2);
}

await commands[command]();
