// Smoke-тест dsh-github-connect: запускается вне DSH с мок-контекстом Cordis:
//   node smoke.mjs
// Проверяет контракт модуля (name/inject/apply), форму регистрации каждого
// инструмента и сквозной путь github_status без токена. Источники токена
// заранее выключены, чтобы проверялось именно «токена нет».
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))

process.env.DSH_HOME = join(tmpdir(), 'dsh-github-connect-smoke')
delete process.env.GITHUB_TOKEN
delete process.env.GH_TOKEN
delete process.env.GITHUB_OAUTH_CLIENT_ID
process.env.PATH = ``

const entry = pathToFileURL(join(here, 'lib/index.js')).href
const mod = await import(entry)

const defs = new Map()
const ctx = {
  get: () => undefined,
  tools: { register: (definition) => defs.set(definition.name, definition) },
}

if (typeof mod.apply !== 'function') throw new Error('apply is not exported')
if (!Array.isArray(mod.inject) || !mod.inject.includes('tools')) {
  throw new Error('inject must declare ["tools"] − Cordis rejects ctx.tools otherwise')
}
mod.apply(ctx, {})

console.log('name  :', mod.name)
console.log('inject:', mod.inject.join(', '))
console.log('tools :', [...defs.keys()].join(', '))

const expected = [
  'github_status',
  'github_list_repos',
  'github_create_repo',
  'github_read_file',
  'github_list_files',
  'github_commit_files',
  'github_create_branch',
  'github_repo_info',
  'github_list_branches',
  'github_list_commits',
  'github_list_pulls',
  'github_get_pull',
  'github_create_pull',
  'github_upload_file',
  'github_delete_file',
]
for (const toolName of expected) {
  if (!defs.has(toolName)) throw new Error(`missing tool ${toolName}`)
}

for (const [toolName, definition] of defs) {
  if (typeof definition.description !== 'string' || definition.description.length < 20) {
    throw new Error(`${toolName}: description missing`)
  }
  if (!definition.parameters || definition.parameters.type !== 'object') {
    throw new Error(`${toolName}: parameters must be an object schema`)
  }
  if (!definition.output || !definition.output.schema || typeof definition.output.render !== 'function') {
    throw new Error(`${toolName}: output needs schema + render`)
  }
  if (typeof definition.execute !== 'function') throw new Error(`${toolName}: execute missing`)
}

const status = defs.get('github_status')
const noToken = await status.execute({}, { signal: new AbortController().signal })
console.log('github_status without token ->', JSON.stringify(noToken))
console.log('render ->', status.output.render({}, noToken)[0].text)

console.log('OK')
