// Тест ручек host-половины, запускается вне DSH:
//   node verify-host.mjs
//
// Собирает мок-контекст Cordis, применяет плагин и дёргает ручки панели
// настоящими объектами Request. Без токена на этой машине оба пути
// должны отвечать штатно, а не падать − это ровно то состояние, в котором
// оказывается свежая установка.
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))

// Держим маленькое хранилище авторизации плагина подальше от настоящего профиля,
// а источники токена (`gh`, Git Credential Manager) − вне игры, чтобы тест
// проверял именно путь «токена нет».
process.env.DSH_HOME = join(tmpdir(), 'dsh-github-connect-verify')
delete process.env.GITHUB_TOKEN
delete process.env.GH_TOKEN
delete process.env.GITHUB_OAUTH_CLIENT_ID
process.env.PATH = ``

const entry = pathToFileURL(join(here, 'lib/index.js')).href
const mod = await import(entry)

const tools = new Map()
const routes = new Map()
const connection = {
  fetch: {
    register: (definition) => {
      routes.set(definition.path, definition)
      return () => {}
    },
  },
}

const ctx = {
  tools: { register: (definition) => tools.set(definition.name, definition) },
  get: (name) => (name === `connection` ? connection : undefined),
  inject: (deps, apply) => apply(ctx),
  effect: (fn) => fn(),
}

mod.apply(ctx, {})

const call = async (path, body) => {
  const definition = routes.get(path)
  if (!definition) throw new Error(`route not registered: ${path}`)
  const request = new Request(`http://127.0.0.1${path}`, {
    method: `POST`,
    headers: { 'content-type': `application/json` },
    body: JSON.stringify(body || {}),
  })
  const response = await definition.fetch(request)
  const text = await response.text()
  return { status: response.status, json: text ? JSON.parse(text) : null }
}

console.log('tools :', tools.size)
console.log('routes:', [...routes.keys()].join(', '))

const state = await call(`/api/dsh-github-connect/state`, {})
console.log('state  :', state.status, JSON.stringify(state.json))
if (state.status !== 200) throw new Error('state route must answer 200 without a token')
for (const key of [`authenticated`, `repos`, `entries`, `pulls`, `error`]) {
  if (!(key in state.json)) throw new Error(`state snapshot is missing "${key}"`)
}

const unknown = await call(`/api/dsh-github-connect/action`, { tool: `github_nope` })
console.log('unknown:', unknown.status, JSON.stringify(unknown.json))
if (unknown.status !== 400) throw new Error('an unknown tool must answer 400')

const noToken = await call(`/api/dsh-github-connect/action`, {
  tool: `github_repo_info`,
  args: { repo: `octocat/Hello-World` },
})
console.log('no token:', noToken.status, JSON.stringify(noToken.json))
if (noToken.status !== 400 || !/token/i.test(noToken.json.error || ``)) {
  throw new Error('a tool that needs a token must answer 400 with a token hint')
}

const authStatus = await call(`/api/dsh-github-connect/auth`, { action: `status` })
console.log('auth   :', authStatus.status, JSON.stringify(authStatus.json))
if (authStatus.status !== 200 || typeof authStatus.json.hasClientId !== `boolean`) {
  throw new Error('auth status must answer 200 with hasClientId')
}

const authUnknown = await call(`/api/dsh-github-connect/auth`, { action: `nope` })
console.log('auth x :', authUnknown.status, JSON.stringify(authUnknown.json))
if (authUnknown.status !== 400) throw new Error('an unknown auth action must answer 400')

const authDevice = await call(`/api/dsh-github-connect/auth`, { action: `device-start` })
console.log('device :', authDevice.status, String(authDevice.json.error || ``).slice(0, 80))
if (authDevice.status !== 400 || !/client id/i.test(authDevice.json.error || ``)) {
  throw new Error('device-start without a client id must answer 400 and explain')
}

const authPoll = await call(`/api/dsh-github-connect/auth`, { action: `device-poll` })
console.log('poll   :', authPoll.status, JSON.stringify(authPoll.json))
if (authPoll.status !== 200 || authPoll.json.status !== `idle`) {
  throw new Error('polling without a started flow must answer idle')
}

const signout = await call(`/api/dsh-github-connect/auth`, { action: `signout` })
console.log('signout:', signout.status, JSON.stringify(signout.json))
if (signout.status !== 200) throw new Error('signout must answer 200')

const after = await call(`/api/dsh-github-connect/state`, {})
console.log('after  :', JSON.stringify({ authenticated: after.json.authenticated }))
if (after.json.authenticated !== false) throw new Error('state must stay unauthenticated after signout')

console.log('OK')