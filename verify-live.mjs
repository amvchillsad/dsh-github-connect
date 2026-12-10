// Живой тест ручек панели против настоящего API, вне DSH:
//
//   $env:TEST_GH_TOKEN = "<токен>"      # задаёт вызывающий, здесь не печатается
//   node verify-live.mjs owner/repo
//
// Подменяет только контекст Cordis (tools + connection + credentials), затем
// дёргает те же ручки, что и браузерная панель: все виды `state`, один
// read-only `action` и цикл выход / вход. В GitHub ничего не пишется,
// поэтому подойдёт любой репозиторий, который токен видит.
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const entry = pathToFileURL(join(here, 'lib/index.js')).href
const mod = await import(entry)

const repo = process.argv[2] || ``
if (!repo) throw new Error('usage: node verify-live.mjs owner/repo  (and set TEST_GH_TOKEN)')
const token = process.env.TEST_GH_TOKEN || ``
if (!token) throw new Error('TEST_GH_TOKEN is empty')

const tools = new Map()
const routes = new Map()
const ctx = {
  tools: { register: (definition) => tools.set(definition.name, definition) },
  get: (name) => {
    if (name === `credentials`) {
      return {
        resolve: async (key) => (key === `GITHUB_TOKEN` ? { value: token } : undefined),
      }
    }
    if (name === `connection`) {
      return {
        fetch: {
          register: (definition) => {
            routes.set(definition.path, definition)
            return () => {}
          },
        },
      }
    }
    return undefined
  },
  inject: (deps, apply) => apply(ctx),
  effect: (fn) => fn(),
}

mod.apply(ctx, {})

const call = async (path, body) => {
  const definition = routes.get(path)
  if (!definition) throw new Error(`route not registered: ${path}`)
  const response = await definition.fetch(
    new Request(`http://127.0.0.1${path}`, {
      method: `POST`,
      headers: { 'content-type': `application/json` },
      body: JSON.stringify(body || {}),
    }),
  )
  return { status: response.status, json: JSON.parse((await response.text()) || `{}`) }
}

const state = async (body) => {
  const answer = await call(`/api/dsh-github-connect/state`, { repo, ...body })
  if (answer.status !== 200) throw new Error(`state ${body.view || 'code'} -> ${answer.status}`)
  if (answer.json.error) throw new Error(`state ${body.view || 'code'} error: ${answer.json.error}`)
  return answer.json
}

const brief = {
  code: (snapshot) =>
    `entries=${snapshot.entries.length} branches=${snapshot.branches.length} ref=${snapshot.ref} stars=${snapshot.repoInfo.stars}`,
  commits: (snapshot) => `commits=${snapshot.commits.length} first=${snapshot.commits[0] && snapshot.commits[0].shortSha}`,
  pulls: (snapshot) => `pulls=${snapshot.pulls.length} state=${snapshot.state}`,
  pull: (snapshot) => `pull=#${snapshot.pull && snapshot.pull.number} ${snapshot.pull && snapshot.pull.state}`,
}

console.log('repo :', repo)
console.log('tools:', tools.size)

const code = await state({ view: `code` })
console.log('code :', brief.code(code))
if (!Array.isArray(code.branches) || code.branches.length === 0) throw new Error('no branches in the snapshot')
if (!code.repoInfo || typeof code.repoInfo.stars !== `number`) throw new Error('repoInfo missing')

const commits = await state({ view: `commits`, ref: code.ref })
console.log('commits:', brief.commits(commits))
if (!commits.commits.length) throw new Error('no commits for the default branch')

const pulls = await state({ view: `pulls`, state: `all` })
console.log('pulls :', brief.pulls(pulls))

if (pulls.pulls.length) {
  const detail = await state({ view: `pull`, pr: pulls.pulls[0].number })
  console.log('pull  :', brief.pull(detail))
  console.log('files :', (detail.pull.files || []).length, `patched:`, (detail.pull.files || []).filter((file) => file.patch).length)
  if (!detail.pull || detail.pull.number !== pulls.pulls[0].number) throw new Error('pull detail mismatch')
  if (!Array.isArray(detail.pull.files)) throw new Error('pull detail must carry changed files')
}

const firstCommit = commits.commits[0]
const commitDetail = await state({ view: `commit`, sha: firstCommit.sha })
console.log('commit:', commitDetail.commit && commitDetail.commit.sha.slice(0, 7), `files:`, (commitDetail.commit.files || []).length)
if (!commitDetail.commit || commitDetail.commit.sha !== firstCommit.sha) throw new Error('commit view mismatch')
if (!Array.isArray(commitDetail.commit.files)) throw new Error('commit view must carry changed files')

const listing = await state({ view: `code`, path: `` })
const firstFile = (listing.entries || []).find((entry) => entry.type === `file`) ||
  (listing.entries || []).find((entry) => entry.type === `dir`)
if (firstFile) {
  const opened = await state({ view: `code`, path: firstFile.path })
  console.log('open  :', firstFile.type, firstFile.path, `->`,
    opened.file ? `file ${opened.file.size} B` : `entries=${opened.entries.length}`)
}

const action = await call(`/api/dsh-github-connect/action`, {
  tool: `github_repo_info`,
  args: { repo },
})
console.log('action:', action.status, action.json.result && action.json.result.fullName)
if (action.status !== 200 || !action.json.result) throw new Error('action dispatch failed')

// Выход и вход обратно: выход обязан действительно очистить картину мира панели.
const signedOut = await call(`/api/dsh-github-connect/auth`, { action: `signout` })
if (signedOut.status !== 200) throw new Error('signout failed')
const afterSignOut = await state({ view: `code` })
console.log('out   :', afterSignOut.authenticated, `repos=${afterSignOut.repos.length}`)
if (afterSignOut.authenticated !== false) throw new Error('state must be unauthenticated after signout')

const back = await call(`/api/dsh-github-connect/auth`, { action: `token`, token })
console.log('in    :', back.status, back.json.login)
if (back.status !== 200 || !back.json.login) throw new Error('sign-in with a token failed')

const afterSignIn = await state({ view: `code` })
console.log('in    :', afterSignIn.authenticated, afterSignIn.login)
if (afterSignIn.authenticated !== true) throw new Error('state must be authenticated after sign-in')

console.log('OK')
