import { build } from 'esbuild'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repository = resolve(root, '..', '..')
const lib = resolve(root, 'lib')
const checkOnly = process.argv.includes('--check')

const [localDshLicenseText, localDshNoticeText] = await Promise.all([
  readFile(resolve(repository, 'LICENSE'), 'utf8'),
  readFile(resolve(repository, 'NOTICE'), 'utf8'),
])

await mkdir(lib, { recursive: true })

const host = await build({
  entryPoints: [resolve(root, 'src/index.ts')],
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node24',
  packages: 'external',
  write: false,
  sourcemap: false,
  logLevel: 'info',
})
await writeIfChanged(resolve(lib, 'index.js'), host.outputFiles[0].text)

const client = await build({
  entryPoints: [resolve(root, 'src/client/index.tsx')],
  bundle: true,
  format: 'cjs',
  platform: 'browser',
  target: ['chrome120', 'safari17'],
  external: ['react', 'react/jsx-runtime', '@deepseek-ai/*'],
  define: {
    __LOCAL_DSH_LICENSE_TEXT__: JSON.stringify(localDshLicenseText),
    __LOCAL_DSH_NOTICE_TEXT__: JSON.stringify(localDshNoticeText),
  },
  write: false,
  sourcemap: false,
  logLevel: 'info',
})

const body = client.outputFiles[0].text
const wrapped = `window.__ModuleLoader__.load({\n  id: "@local-dsh/dsh-local-model",\n  factory: (require) => {\n    const module = { exports: {} };\n    const exports = module.exports;\n${body.split('\n').map((line) => line === '' ? '' : `    ${line}`).join('\n')}\n    return module.exports;\n  },\n});\n`
await writeIfChanged(resolve(lib, 'client.js'), wrapped)

if (checkOnly) {
  const output = await readFile(resolve(lib, 'client.js'), 'utf8')
  if (!output.includes('window.__ModuleLoader__.load')) {
    throw new Error('client bundle does not register with the DSH module loader')
  }
  let registration
  new Function('window', output)({
    __ModuleLoader__: {
      load(value) { registration = value },
    },
  })
  if (registration?.id !== '@local-dsh/dsh-local-model') {
    throw new Error('client bundle registered an unexpected DSH module id')
  }
  const clientExports = registration.factory(() => ({}))
  if (typeof clientExports.apply !== 'function') {
    throw new Error('client bundle does not export a DSH apply function')
  }
}

async function writeIfChanged(path, contents) {
  try {
    if (await readFile(path, 'utf8') === contents) return
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  await writeFile(path, contents)
}
