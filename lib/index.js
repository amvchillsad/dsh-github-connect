/**
 * dsh-github-connect − Host-половина.
 *
 * Простой Cordis-плагин: регистрирует инструменты GitHub REST на `ctx.tools`.
 * Заменяет dsh-plugin-github и держит четыре обещания, которых у того не было:
 *
 *   1. Нет копии токена на диске. Токен читается из хранилища креденшелов DSH
 *      (`ctx.credentials`), затем из окружения, затем через `gh auth token` − и
 *      никуда этим плагином не записывается.
 *   2. Нет своего OAuth-приложения. Входить некуда: используется тот токен,
 *      который уже есть у хоста.
 *   3. Открыты операции, которые dsh-plugin-github отдавал только панели:
 *      список доступных токену репозиториев и создание нового.
 *   4. Инструменты названы обычными `github_*`, поэтому промпты и привычки
 *      переносятся без переучивания.
 *
 * Каждый инструмент возвращает JSON без потерь (никаких `undefined`) и
 * однострочную сводку для человека через `output.render`.
 */

import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

export const name = 'dsh-github-connect'

/** Cordis: `ctx.tools` обязан быть объявлен до того, как `apply` к нему обратится. */
export const inject = ['tools']

const DEFAULT_API = 'https://api.github.com'
const TIMEOUT_MS = 25_000
const REPO_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/
/** Scopes для device flow: записи нужен `repo`, workflows − `workflow`. */
const OAUTH_SCOPE = 'repo read:user read:org workflow'

// −−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−
// Конфигурация
// −−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−

function readConfig(config) {
  const source = config && typeof config === 'object' ? config : {}
  const apiUrl =
    (typeof source.apiUrl === 'string' && source.apiUrl.trim()) ||
    process.env.GITHUB_API_URL ||
    DEFAULT_API
  const repository = typeof source.repository === 'string' ? source.repository.trim() : ''
  const tokenEnv = typeof source.tokenEnv === 'string' ? source.tokenEnv.trim() : ''
  const oauthClientId = typeof source.oauthClientId === 'string' ? source.oauthClientId.trim() : ''
  const gitCredential =
    source.gitCredential === true || /^(1|true|yes)$/i.test(String(process.env.GITHUB_CONNECT_GIT_CREDENTIAL || ''))
  return { apiUrl: apiUrl.replace(/\/+$/, ''), repository, tokenEnv, oauthClientId, gitCredential }
}

// −−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−
// Небольшое локальное хранилище: один JSON в <DSH_HOME>/storages/dsh-github-connect
// −−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−

function authStoreFile() {
  const home = process.env.DSH_HOME || join(homedir(), '.dsh')
  return join(home, 'storages', 'dsh-github-connect', 'auth.json')
}

function readAuthStore() {
  try {
    return JSON.parse(readFileSync(authStoreFile(), 'utf8')) || {}
  } catch {
    return {}
  }
}

function writeAuthStore(patch) {
  const next = { ...readAuthStore(), ...patch }
  try {
    mkdirSync(dirname(authStoreFile()), { recursive: true })
    writeFileSync(authStoreFile(), JSON.stringify(next, null, 2), 'utf8')
  } catch {
        // Домашний каталог только для чтения − не беда: client id просто не запомнится.
  }
  return next
}

// −−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−
// Разрешение токена
// −−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−

/**
 * Токен, введённый или полученный в панели: живёт в этом процессе, пока его не
 * приняло хранилище креденшелов. Больше нигде не записывается.
 */
let panelToken = ''

/**
 * Токены, на которые GitHub ответил 401. Они остаются отклонёнными до конца жизни
 * процесса, поэтому разрешение переходит к следующему источнику, а не повторяет
 * мёртвый токен на каждом вызове − отозванная запись в хранилище не должна
 * заслонять рабочий токен за ней.
 */
const rejectedTokens = new Set()

/**
 * Ставится явным выходом. Пока флаг поднят, фоновые источники (хранилище
 * креденшелов, окружение, `gh`, Git Credential Manager) игнорируются до конца
 * жизни процесса: «вышел» значит вышел до нового входа или перезапуска,
 * а не «вышел, пока не ответит фолбэк».
 */
let fallbacksSuppressed = false

/**
 * Последний шанс: токен, который Git Credential Manager уже держит для github.com.
 *
 * По умолчанию выключено и никогда не интерактивно. Если у хоста сохранено
 * несколько аккаунтов, GCM показывает GUI-выбор аккаунта, а фоновый поиск токена
 * не должен рисовать модальные окна, поэтому источник работает только по явной
 * просьбе: `config.gitCredential: true` или `GITHUB_CONNECT_GIT_CREDENTIAL=1`.
 * Результат, включая отказ, запоминается на всю жизнь процесса − одна попытка,
 * а не одна на каждый вызов.
 */
let gitCredentialTried = false
let gitCredentialValue = ''

function tokenFromGitCredential() {
  if (gitCredentialTried) return gitCredentialValue
  gitCredentialTried = true
  try {
    const out = execFileSync('git', ['-c', 'credential.interactive=false', 'credential', 'fill'], {
      input: 'protocol=https\nhost=github.com\n\n',
      encoding: 'utf8',
      timeout: 4_000,
      stdio: ['pipe', 'pipe', 'ignore'],
      env: {
        ...process.env,
        GIT_TERMINAL_PROMPT: '0',
        GCM_INTERACTIVE: 'never',
        GCM_PROMPT: 'never',
        GCM_GUI_PROMPT: '0',
      },
    })
    const match = /^password=(.+)$/m.exec(String(out || ''))
    gitCredentialValue = match ? match[1].trim() : ''
    return gitCredentialValue
  } catch {
    gitCredentialValue = ''
    return ''
  }
}

async function resolveToken(ctx, cfg) {
  const keys = [cfg.tokenEnv, 'GITHUB_TOKEN', 'GH_TOKEN'].filter(Boolean)
  const usable = (token) => typeof token === 'string' && token.trim() && !rejectedTokens.has(token.trim())

  if (usable(panelToken)) return { token: panelToken.trim(), source: 'panel-signin' }

  if (fallbacksSuppressed) return { token: '', source: '' }

  const credentials = ctx.get('credentials')
  if (credentials && typeof credentials.resolve === 'function') {
    for (const key of keys) {
      try {
        const resolved = await credentials.resolve(key)
        if (resolved && usable(resolved.value)) {
          return { token: resolved.value.trim(), source: `credential:${key}` }
        }
      } catch {
                // Незаполненная ссылка − ожидаемое дело; ищем дальше.
      }
    }
  }

  for (const key of keys) {
    const value = process.env[key]
    if (usable(value)) {
      return { token: value.trim(), source: `env:${key}` }
    }
  }

  try {
    const out = execFileSync('gh', ['auth', 'token'], {
      encoding: 'utf8',
      timeout: 5_000,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    if (usable(out)) {
      return { token: out.trim(), source: 'gh-cli' }
    }
  } catch {
        // gh не установлен или в него не вошли.
  }

  if (cfg.gitCredential) {
    const fromGit = tokenFromGitCredential()
    if (usable(fromGit)) return { token: fromGit.trim(), source: 'git-credential' }
  }

  return { token: '', source: '' }
}

// −−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−
// OAuth device flow GitHub (эндпоинты github.com, а не api.github.com)
// −−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−

async function deviceCodeRequest(clientId) {
  const response = await fetch('https://github.com/login/device/code', {
    method: 'POST',
    headers: { accept: 'application/json', 'content-type': 'application/json' },
    body: JSON.stringify({ client_id: clientId, scope: OAUTH_SCOPE }),
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok || data.error) {
    throw new Error(data.error_description || data.error || `device code request failed: ${response.status}`)
  }
  return data
}

async function deviceTokenRequest(clientId, deviceCode) {
  const response = await fetch('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: { accept: 'application/json', 'content-type': 'application/json' },
    body: JSON.stringify({
      client_id: clientId,
      device_code: deviceCode,
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
    }),
  })
  const data = await response.json().catch(() => ({}))
  if (data.access_token) return { status: 'ok', token: data.access_token }
  if (data.error === 'authorization_pending') return { status: 'pending' }
  if (data.error === 'slow_down') return { status: 'slow-down' }
  if (data.error === 'expired_token') return { status: 'expired' }
  if (data.error === 'access_denied') return { status: 'denied' }
  if (!response.ok) return { status: 'error', error: `device token request failed: ${response.status}` }
  return { status: 'error', error: data.error_description || data.error || 'unknown device flow error' }
}

async function requireToken(ctx, cfg) {
  const { token, source } = await resolveToken(ctx, cfg)
  if (!token) {
    throw new Error(
      'No GitHub token available. Set GITHUB_TOKEN (repo scope) in the host environment, ' +
        'or run `gh auth login` once − this plugin stores nothing itself.',
    )
  }
  return { token, source }
}

// −−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−
// Разрешение репозитория
// −−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−

function inferRepoFromGit() {
  try {
    const out = execFileSync('git', ['remote', 'get-url', 'origin'], {
      encoding: 'utf8',
      timeout: 3_000,
      stdio: ['ignore', 'pipe', 'ignore'],
      cwd: process.cwd(),
    })
    const match = /github\.com[:/]+([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?$/i.exec(out.trim())
    return match ? `${match[1]}/${match[2]}` : ''
  } catch {
    return ''
  }
}

function resolveRepo(args, cfg) {
  const explicit = args && typeof args.repo === 'string' ? args.repo.trim() : ''
  const candidate = explicit || cfg.repository || inferRepoFromGit()
  if (!candidate) {
    throw new Error('No repository given. Pass repo: "owner/name" (or run inside a checkout with a GitHub origin).')
  }
  if (!REPO_PATTERN.test(candidate)) {
    throw new Error(`Invalid repository "${candidate}" − expected "owner/name".`)
  }
  return candidate
}

function clampLimit(value, fallback, max = 100) {
  const n = Number(value)
  if (!Number.isFinite(n) || n <= 0) return fallback
  return Math.min(Math.floor(n), max)
}

// −−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−
// HTTP
// −−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−

async function github(ctx, cfg, token, path, { method = 'GET', body, signal } = {}, attempt = 0) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
  const forward = () => controller.abort()
  if (signal) {
    if (signal.aborted) controller.abort()
    else signal.addEventListener('abort', forward, { once: true })
  }

  const headers = {
    accept: 'application/vnd.github+json',
    'user-agent': 'dsh-github-connect',
    'x-github-api-version': '2022-11-28',
  }
  if (token) headers.authorization = `token ${token}`

  let response
  try {
    response = await fetch(`${cfg.apiUrl}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
      ...(body === undefined ? {} : { duplex: 'half' }),
    })
  } catch (error) {
    if (error && error.name === 'AbortError') {
      throw new Error(`GitHub request timed out after ${TIMEOUT_MS / 1000}s: ${method} ${path}`)
    }
    throw error
  } finally {
    clearTimeout(timer)
    if (signal) signal.removeEventListener('abort', forward)
  }

  const text = await response.text()
  let parsed
  try {
    parsed = text ? JSON.parse(text) : {}
  } catch {
    parsed = { raw: text.slice(0, 500) }
  }

  if (!response.ok) {
    if (response.status === 401 && token) {
      rejectedTokens.add(String(token).trim())
            // Мёртвый токен не должен заслонять рабочий за ним: один раз перечитываем
            // токен и повторяем запрос, чтобы отозванная запись превращалась в «вошёл
            // под другим аккаунтом», а не в отказ на каждом вызове.
      if (attempt === 0) {
        const retry = await resolveToken(ctx, cfg)
        if (retry.token && retry.token !== String(token).trim()) {
          return github(ctx, cfg, retry.token, path, { method, body, signal }, attempt + 1)
        }
      }
    }
    const detail =
      parsed && typeof parsed === 'object' && typeof parsed.message === 'string' ? parsed.message : text.slice(0, 200)
    const hint =
      response.status === 404
        ? ' (not found − wrong owner/repo/path/branch, or the token cannot see it; without the workflow scope GitHub also answers 404 for .github/workflows writes)'
        : response.status === 401
          ? ' (token rejected or expired)'
          : response.status === 403
            ? ' (token lacks the scope for this operation, or the rate limit is exhausted)'
            : ''
    throw new Error(`GitHub ${method} ${path} -> ${response.status} ${detail}${hint}`)
  }

  return {
    data: parsed,
    scopes: response.headers.get('x-oauth-scopes') || '',
    remaining: response.headers.get('x-ratelimit-remaining') || '',
  }
}

// −−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−
// Оформление вывода
// −−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−

function jsonResult(schema, summary) {
  return {
    schema,
    render(args, value) {
      if (summary) {
        const lines = summary(args, value)
        if (lines) return [{ type: 'text', text: lines }]
      }
      return [{ type: 'text', text: '```json\n' + JSON.stringify(value, null, 2) + '\n```' }]
    },
  }
}

function stripUndefined(value) {
  if (Array.isArray(value)) return value.map(stripUndefined)
  if (value && typeof value === 'object') {
    const out = {}
    for (const [key, item] of Object.entries(value)) {
      if (item !== undefined) out[key] = stripUndefined(item)
    }
    return out
  }
  return value
}

const repoParam = {
  type: 'string',
  description: 'Repository as "owner/name". Omit inside a checkout whose origin is GitHub.',
}

// −−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−
// Кеши панели (на уровне модуля: их сбрасывают и ручки, и вход)
// −−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−

const CACHE_TTL = 60_000
let repoCache = { at: 0, value: [] }
/** repo −> мета, и `branches:<repo>` −> список веток; живут недолго. */
const metaCache = new Map()

function clearCaches() {
  repoCache = { at: 0, value: [] }
  metaCache.clear()
}

// −−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−
// Плагин
// −−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−

export function apply(ctx, config) {
  const cfg = readConfig(config)

    // Client id, сохранённый на экране входа, переживает перезапуски; конфиг и
    // окружение остаются источниками с более высоким приоритетом.
  if (!cfg.oauthClientId) {
    const stored = String(readAuthStore().clientId || '').trim()
    if (stored) cfg.oauthClientId = stored
  }

    /**
     * Сохранить токен, который только что получила панель. Дом токена − хранилище
     * креденшелов; копия в процессе нужна, чтобы вход работал даже когда хранилище
     * в этом профиле только для чтения.
     */
  const adoptToken = async (candidate) => {
    panelToken = candidate
    rejectedTokens.delete(candidate)
    fallbacksSuppressed = false
    let stored = false
    const credentials = ctx.get('credentials')
    if (credentials && typeof credentials.set === 'function') {
      try {
        await credentials.set('GITHUB_TOKEN', candidate)
        stored = true
      } catch {
        stored = false
      }
    }
    clearCaches()
    return stored
  }
    /** Имя инструмента −> определение, чтобы ручки панели вызывали тот же код. */
  const defs = new Map()

  const tool = (definition) => {
    const execute = definition.execute
    const wrapped = {
      ...definition,
      execute: async (args, exec) => stripUndefined(await execute(args || {}, exec)),
    }
    defs.set(wrapped.name, wrapped)
    ctx.tools.register(wrapped)
  }

    // −−−− 1. состояние −−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−

  tool({
    name: 'github_status',
    description:
      'Report which GitHub account the available token belongs to, where the token came from, and which scopes it has. ' +
      'Call this first when any github_ tool fails with 401/403.',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    output: jsonResult(
      {
        type: 'object',
        properties: {
          authenticated: { type: 'boolean' },
          login: { type: 'string' },
          name: { type: 'string' },
          source: { type: 'string' },
          scopes: { type: 'array', items: { type: 'string' } },
          apiUrl: { type: 'string' },
          rateLimitRemaining: { type: 'string' },
        },
      },
      (args, value) =>
        value.authenticated
          ? `GitHub: **${value.login}** via ${value.source}; scopes: ${value.scopes.length ? value.scopes.join(', ') : '(none reported)'}.`
          : 'GitHub: **no token** − set GITHUB_TOKEN or run `gh auth login`.',
    ),
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const { token, source } = await resolveToken(ctx, cfg)
      if (!token) return { authenticated: false, apiUrl: cfg.apiUrl }
      const { data, scopes, remaining } = await github(ctx, cfg, token, '/user', { signal: exec.signal })
      return {
        authenticated: true,
        login: data.login,
        name: data.name || data.login,
        source,
        scopes: String(scopes)
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        apiUrl: cfg.apiUrl,
        rateLimitRemaining: String(remaining),
      }
    },
  })

    // −−−− 2. список репозиториев (не было в dsh-plugin-github) −−−−−−−−−−−−

  tool({
    name: 'github_list_repos',
    description:
      'List the repositories the token can reach, newest activity first. This is the operation dsh-plugin-github only offers inside its panel, not as a tool.',
    parameters: {
      type: 'object',
      properties: {
        limit: { type: 'number', description: 'Maximum repositories (1-100, default 30).' },
        visibility: { type: 'string', enum: ['all', 'public', 'private'], description: 'Default: all.' },
        sort: {
          type: 'string',
          enum: ['updated', 'pushed', 'created', 'full_name'],
          description: 'Default: updated.',
        },
        affiliation: {
          type: 'string',
          description: 'Default: owner,collaborator,organization_member.',
        },
      },
      additionalProperties: false,
    },
    output: jsonResult(
      {
        type: 'object',
        properties: {
          total: { type: 'number' },
          repositories: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                fullName: { type: 'string' },
                private: { type: 'boolean' },
                defaultBranch: { type: 'string' },
                description: { type: 'string' },
                language: { type: 'string' },
                pushedAt: { type: 'string' },
                htmlUrl: { type: 'string' },
              },
            },
          },
        },
      },
      (args, value) =>
        value.total === 0
          ? 'No repositories visible to this token.'
          : `${value.total} repository(ies):\n` +
            value.repositories
              .map((r) => `- \`${r.fullName}\`${r.private ? ' (private)' : ''}${r.language ? ' − ' + r.language : ''}`)
              .join('\n'),
    ),
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const limit = clampLimit(args.limit, 30)
      const visibility = ['all', 'public', 'private'].includes(args.visibility) ? args.visibility : 'all'
      const sort = ['updated', 'pushed', 'created', 'full_name'].includes(args.sort) ? args.sort : 'updated'
      const affiliation = args.affiliation || 'owner,collaborator,organization_member'
      const query =
        `/user/repos?per_page=${limit}&sort=${sort}&visibility=${visibility}` +
        `&affiliation=${encodeURIComponent(affiliation)}`
      const { token: auth } = await requireToken(ctx, cfg)
      const { data } = await github(ctx, cfg, auth, query, { signal: exec.signal })
      const repositories = (Array.isArray(data) ? data : []).slice(0, limit).map((r) => ({
        fullName: r.full_name,
        private: r.private === true,
        defaultBranch: r.default_branch || '',
        description: r.description || '',
        language: r.language || '',
        pushedAt: r.pushed_at || '',
        htmlUrl: r.html_url || '',
      }))
      return { total: repositories.length, repositories }
    },
  })

    // −−−− 3. создание репозитория (не было в dsh-plugin-github) −−−−−−−−−−−

  tool({
    name: 'github_create_repo',
    description:
      'Create a repository for the authenticated user (or for an organization the user belongs to). ' +
      'Idempotent: if the repository already exists it is reported instead of being an error. Works on the empty repository; fill it with github_commit_files.',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Repository name (no owner).' },
        owner: { type: 'string', description: 'Owner: a user or an organization. Default: the authenticated user.' },
        private: { type: 'boolean', description: 'Default: true.' },
        description: { type: 'string' },
        autoInit: { type: 'boolean', description: 'Create with an initial README commit. Default: false.' },
      },
      required: ['name'],
      additionalProperties: false,
    },
    output: jsonResult(
      {
        type: 'object',
        properties: {
          fullName: { type: 'string' },
          existed: { type: 'boolean' },
          created: { type: 'boolean' },
          private: { type: 'boolean' },
          defaultBranch: { type: 'string' },
          htmlUrl: { type: 'string' },
        },
      },
      (args, value) =>
        value.created
          ? `Created ${value.private ? 'private' : 'public'} repository **${value.fullName}** − ${value.htmlUrl}`
          : `**${value.fullName}** already exists − ${value.htmlUrl}`,
    ),
    async execute(args, exec) {
      const { token: auth } = await requireToken(ctx, cfg)
      const repoName = String(args.name || '').trim()
      if (!/^[A-Za-z0-9_.-]+$/.test(repoName)) throw new Error(`Invalid repository name "${repoName}".`)

      let owner = String(args.owner || '').trim()
      if (!owner) {
        const me = await github(ctx, cfg, auth, '/user', { signal: exec.signal })
        owner = me.data.login
      }

      const existing = await github(ctx, cfg, auth, `/repos/${owner}/${repoName}`, {
        signal: exec.signal,
      }).catch(() => null)

      if (existing) {
        return {
          fullName: existing.data.full_name,
          existed: true,
          created: false,
          private: existing.data.private === true,
          defaultBranch: existing.data.default_branch || '',
          htmlUrl: existing.data.html_url,
        }
      }

      const ownerInfo = await github(ctx, cfg, auth, `/users/${owner}`, { signal: exec.signal })
      const isOrg = ownerInfo.data && ownerInfo.data.type === 'Organization'
      const path = isOrg ? `/orgs/${owner}/repos` : '/user/repos'
      const body = {
        name: repoName,
        private: args.private !== false,
        description: typeof args.description === 'string' ? args.description : '',
        auto_init: args.autoInit === true,
        has_issues: true,
        has_wiki: false,
        has_projects: false,
      }
      const { data } = await github(ctx, cfg, auth, path, { method: 'POST', body, signal: exec.signal })
      return {
        fullName: data.full_name,
        existed: false,
        created: true,
        private: data.private === true,
        defaultBranch: data.default_branch || '',
        htmlUrl: data.html_url,
      }
    },
  })

    // −−−− 4. чтение файла −−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−

  tool({
    name: 'github_read_file',
    description: 'Read one file from a repository without cloning it. Returns text plus its blob sha (the sha is what an edit needs).',
    parameters: {
      type: 'object',
      properties: {
        repo: repoParam,
        path: { type: 'string', description: 'File path inside the repository.' },
        ref: { type: 'string', description: 'Branch, tag or commit. Default: the default branch.' },
        maxBytes: { type: 'number', description: 'Truncate the returned text above this size (default 200000).' },
      },
      required: ['path'],
      additionalProperties: false,
    },
    output: jsonResult(
      {
        type: 'object',
        properties: {
          repository: { type: 'string' },
          path: { type: 'string' },
          ref: { type: 'string' },
          sha: { type: 'string' },
          size: { type: 'number' },
          truncated: { type: 'boolean' },
          text: { type: 'string' },
        },
      },
      (args, value) =>
        `**${value.repository}/${value.path}** in \`${value.ref}\` − ${value.size} B, sha ${value.sha.slice(0, 7)}` +
        (value.truncated ? ` (text truncated to ${(value.text || '').length} chars)` : ''),
    ),
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const { token: auth } = await requireToken(ctx, cfg)
      const repo = resolveRepo(args, cfg)
      const path = String(args.path || '').replace(/^\/+/, '')
      if (!path) throw new Error('path is required')
      const ref = typeof args.ref === 'string' && args.ref.trim() ? `?ref=${encodeURIComponent(args.ref.trim())}` : ''
      const { data } = await github(ctx, cfg, auth, `/repos/${repo}/contents/${encodePath(path)}${ref}`, {
        signal: exec.signal,
      })
      if (data.type !== 'file') throw new Error(`"${path}" is not a file (type: ${data.type}).`)
      const text = typeof data.content === 'string' ? Buffer.from(data.content, 'base64').toString('utf8') : ''
      const limit = clampLimit(args.maxBytes, 200_000, 5_000_000)
      const truncated = text.length > limit
      return {
        repository: repo,
        path: data.path,
        ref: typeof args.ref === 'string' && args.ref.trim() ? args.ref.trim() : 'default',
        sha: data.sha,
        size: data.size,
        truncated,
        text: truncated ? text.slice(0, limit) : text,
      }
    },
  })

    // −−−− 5. список каталога −−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−

  tool({
    name: 'github_list_files',
    description: 'List one directory of a repository (path omitted = repository root).',
    parameters: {
      type: 'object',
      properties: { repo: repoParam, path: { type: 'string' }, ref: { type: 'string' } },
      additionalProperties: false,
    },
    output: jsonResult(
      {
        type: 'object',
        properties: {
          repository: { type: 'string' },
          path: { type: 'string' },
          total: { type: 'number' },
          entries: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                name: { type: 'string' },
                path: { type: 'string' },
                type: { type: 'string' },
                size: { type: 'number' },
                sha: { type: 'string' },
              },
            },
          },
        },
      },
      (args, value) =>
        value.total === 0
          ? `Empty: ${value.repository}/${value.path || ''}`
          : `${value.total} entr(ies) in ${value.repository}/${value.path || ''}:\n` +
            value.entries
              .map((e) => `- ${e.type === 'dir' ? '📁' : '📄'} \`${e.path}\`${e.size ? ' (' + e.size + ' B)' : ''}`)
              .join('\n'),
    ),
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const { token: auth } = await requireToken(ctx, cfg)
      const repo = resolveRepo(args, cfg)
      const path = String(args.path || '').replace(/^\/+/, '')
      const ref = typeof args.ref === 'string' && args.ref.trim() ? `?ref=${encodeURIComponent(args.ref.trim())}` : ''
      const { data } = await github(ctx, cfg, auth, `/repos/${repo}/contents/${encodePath(path)}${ref}`, {
        signal: exec.signal,
      })
      const list = Array.isArray(data) ? data : []
      const entries = list.map((e) => ({
        name: e.name,
        path: e.path,
        type: e.type,
        size: typeof e.size === 'number' ? e.size : 0,
        sha: e.sha || '',
      }))
      return { repository: repo, path, total: entries.length, entries }
    },
  })

    // −−−− 6. атомарный коммит нескольких файлов −−−−−−−−−−−−−−−−−−−−−−−−−−

  tool({
    name: 'github_commit_files',
    description:
      'Write, update or delete several files in one atomic commit (Git Data API): one commit, one push, no clone. ' +
      'Pass `encoding: "base64"` in a file entry to upload a binary (images, archives) − the blob route accepts up to 100 MB, ' +
      'where the Contents API used elsewhere stops at 1 MB. ' +
      'The branch must already exist − create it with github_create_branch, or let a new repository\'s default branch carry the first commit.',
    parameters: {
      type: 'object',
      properties: {
        repo: repoParam,
        branch: { type: 'string', description: 'Target branch. Default: the default branch.' },
        message: { type: 'string', description: 'Commit message.' },
        files: {
          type: 'array',
          description:
            'Files to write or delete; each entry is { path, content } or { path, delete: true }. ' +
            'Add encoding: "base64" when content is binary.',
          items: {
            type: 'object',
            properties: {
              path: { type: 'string' },
              content: { type: 'string' },
              encoding: {
                type: 'string',
                enum: ['utf8', 'base64'],
                description: 'How to read `content`. Default: utf8.',
              },
              delete: { type: 'boolean' },
            },
            required: ['path'],
          },
        },
      },
      required: ['message', 'files'],
      additionalProperties: false,
    },
    output: jsonResult(
      {
        type: 'object',
        properties: {
          repository: { type: 'string' },
          branch: { type: 'string' },
          commit: { type: 'string' },
          htmlUrl: { type: 'string' },
          written: { type: 'array', items: { type: 'string' } },
          deleted: { type: 'array', items: { type: 'string' } },
        },
      },
      (args, value) =>
        `Committed ${value.written.length} write(s) and ${value.deleted.length} delete(s) to **${value.repository}@${value.branch}** − ${value.commit.slice(0, 7)}\n${value.htmlUrl}`,
    ),
    async execute(args, exec) {
      const { token: auth } = await requireToken(ctx, cfg)
      const repo = resolveRepo(args, cfg)
      const message = String(args.message || '').trim()
      if (!message) throw new Error('message is required')
      const files = Array.isArray(args.files) ? args.files : []
      if (files.length === 0) throw new Error('files must contain at least one entry')

      const repoInfo = await github(ctx, cfg, auth, `/repos/${repo}`, { signal: exec.signal })
      const branch = (typeof args.branch === 'string' && args.branch.trim()) || repoInfo.data.default_branch

            // Текущий head ветки или undefined для самого первого коммита пустого репозитория.
      let parentSha = ''
      let baseTree = ''
      try {
        const ref = await github(ctx, cfg, auth, `/repos/${repo}/git/ref/heads/${encodeURIComponent(branch)}`, {
          signal: exec.signal,
        })
        parentSha = ref.data.object.sha
        const parent = await github(ctx, cfg, auth, `/repos/${repo}/git/commits/${parentSha}`, { signal: exec.signal })
        baseTree = parent.data.tree.sha
      } catch (error) {
        if (!/->\s*409|->\s*404/.test(String(error && error.message))) throw error
      }

      const tree = []
      const written = []
      const deleted = []
      for (const entry of files) {
        const path = String((entry && entry.path) || '').replace(/^\/+/, '')
        if (!path) throw new Error('every files[] entry needs a path')
        if (entry && entry.delete === true) {
          tree.push({ path, mode: '100644', type: 'blob', sha: null })
          deleted.push(path)
          continue
        }
        const content = typeof entry.content === 'string' ? entry.content : ''
                // `base64` пропускает байты как есть; всё остальное − текст, который
                // нужно закодировать здесь.
        const payload =
          entry && entry.encoding === 'base64'
            ? content.replace(/\s+/g, '')
            : Buffer.from(content, 'utf8').toString('base64')
        const blob = await github(ctx, cfg, auth, `/repos/${repo}/git/blobs`, {
          method: 'POST',
          body: { content: payload, encoding: 'base64' },
          signal: exec.signal,
        })
        tree.push({ path, mode: '100644', type: 'blob', sha: blob.data.sha })
        written.push(path)
      }

      const treeBody = { tree }
      if (baseTree) treeBody.base_tree = baseTree
      const newTree = await github(ctx, cfg, auth, `/repos/${repo}/git/trees`, {
        method: 'POST',
        body: treeBody,
        signal: exec.signal,
      })

      const commitBody = { message, tree: newTree.data.sha, parents: parentSha ? [parentSha] : [] }
      const commit = await github(ctx, cfg, auth, `/repos/${repo}/git/commits`, {
        method: 'POST',
        body: commitBody,
        signal: exec.signal,
      })

      if (parentSha) {
        await github(ctx, cfg, auth, `/repos/${repo}/git/refs/heads/${encodeURIComponent(branch)}`, {
          method: 'PATCH',
          body: { sha: commit.data.sha, force: false },
          signal: exec.signal,
        })
      } else {
        await github(ctx, cfg, auth, `/repos/${repo}/git/refs`, {
          method: 'POST',
          body: { ref: `refs/heads/${branch}`, sha: commit.data.sha },
          signal: exec.signal,
        })
      }

      return {
        repository: repo,
        branch,
        commit: commit.data.sha,
        htmlUrl: commit.data.html_url || `${repoInfo.data.html_url}/commit/${commit.data.sha}`,
        written,
        deleted,
      }
    },
  })

    // −−−− 7. создание ветки −−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−

  tool({
    name: 'github_create_branch',
    description: 'Create a branch from an existing commit (default: the head of another branch, default branch by default).',
    parameters: {
      type: 'object',
      properties: {
        repo: repoParam,
        branch: { type: 'string', description: 'New branch name.' },
        from: { type: 'string', description: 'Source branch or commit sha. Default: the default branch.' },
      },
      required: ['branch'],
      additionalProperties: false,
    },
    output: jsonResult(
      {
        type: 'object',
        properties: {
          repository: { type: 'string' },
          branch: { type: 'string' },
          from: { type: 'string' },
          sha: { type: 'string' },
        },
      },
      (args, value) => `Branch **${value.branch}** created in ${value.repository} at ${value.sha.slice(0, 7)} (from ${value.from}).`,
    ),
    async execute(args, exec) {
      const { token: auth } = await requireToken(ctx, cfg)
      const repo = resolveRepo(args, cfg)
      const branch = String(args.branch || '').trim()
      if (!branch) throw new Error('branch is required')

      const repoInfo = await github(ctx, cfg, auth, `/repos/${repo}`, { signal: exec.signal })
      const from = (typeof args.from === 'string' && args.from.trim()) || repoInfo.data.default_branch
      const ref = await github(ctx, cfg, auth, `/repos/${repo}/git/ref/heads/${encodeURIComponent(from)}`, {
        signal: exec.signal,
      })
      await github(ctx, cfg, auth, `/repos/${repo}/git/refs`, {
        method: 'POST',
        body: { ref: `refs/heads/${branch}`, sha: ref.data.object.sha },
        signal: exec.signal,
      })
      return { repository: repo, branch, from, sha: ref.data.object.sha }
    },
  })

    // −−−− 8. мета репозитория −−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−

  tool({
    name: 'github_repo_info',
    description:
      'Metadata for one repository: default branch, visibility, description, stars, forks, watchers, language and URL.',
    parameters: { type: 'object', properties: { repo: repoParam }, additionalProperties: false },
    output: jsonResult(
      {
        type: 'object',
        properties: {
          fullName: { type: 'string' },
          defaultBranch: { type: 'string' },
          private: { type: 'boolean' },
          description: { type: 'string' },
          stars: { type: 'number' },
          forks: { type: 'number' },
          watchers: { type: 'number' },
          openIssues: { type: 'number' },
          language: { type: 'string' },
          size: { type: 'number' },
          htmlUrl: { type: 'string' },
          createdAt: { type: 'string' },
          pushedAt: { type: 'string' },
          permissions: { type: 'object' },
        },
      },
      (args, value) =>
        `**${value.fullName}** − default branch \`${value.defaultBranch}\`, ${value.private ? 'private' : 'public'}, ` +
        `★ ${value.stars}, forks ${value.forks}${value.language ? ', ' + value.language : ''}. ${value.htmlUrl}`,
    ),
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const { token: auth } = await requireToken(ctx, cfg)
      const repo = resolveRepo(args, cfg)
      const { data } = await github(ctx, cfg, auth, `/repos/${repo}`, { signal: exec.signal })
      return {
        fullName: data.full_name,
        defaultBranch: data.default_branch || '',
        private: data.private === true,
        description: data.description || '',
        stars: data.stargazers_count || 0,
        forks: data.forks_count || 0,
        watchers: data.subscribers_count || 0,
        openIssues: data.open_issues_count || 0,
        language: data.language || '',
        size: data.size || 0,
        htmlUrl: data.html_url || '',
        createdAt: data.created_at || '',
        pushedAt: data.pushed_at || '',
        permissions: data.permissions && typeof data.permissions === 'object' ? data.permissions : {},
      }
    },
  })

    // −−−− 9. ветки −−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−

  tool({
    name: 'github_list_branches',
    description:
      'List the branches of a repository, newest commit first. Use it before creating a branch or opening a pull request.',
    parameters: {
      type: 'object',
      properties: {
        repo: repoParam,
        limit: { type: 'number', description: 'Maximum branches (1-100, default 30).' },
      },
      additionalProperties: false,
    },
    output: jsonResult(
      {
        type: 'object',
        properties: {
          repository: { type: 'string' },
          total: { type: 'number' },
          branches: { type: 'array', items: branchSchema() },
        },
      },
      (args, value) =>
        value.total === 0
          ? `No branches found in ${value.repository}.`
          : `${value.total} branch(es) in ${value.repository}:\n` +
            value.branches
              .map((b) => `- \`${b.name}\` (${b.sha.slice(0, 7)})${b.protected ? ' − protected' : ''}${b.message ? ' − ' + b.message : ''}`)
              .join('\n'),
    ),
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const { token: auth } = await requireToken(ctx, cfg)
      const repo = resolveRepo(args, cfg)
      const limit = clampLimit(args.limit, 30)
      const { data } = await github(ctx, cfg, auth, `/repos/${repo}/branches?per_page=${limit}`, {
        signal: exec.signal,
      })
      const branches = (Array.isArray(data) ? data : []).map(branchView)
      return { repository: repo, total: branches.length, branches }
    },
  })

    // −−−− 10. коммиты −−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−

  tool({
    name: 'github_list_commits',
    description: 'Recent commits of a repository, optionally limited to one path and one branch.',
    parameters: {
      type: 'object',
      properties: {
        repo: repoParam,
        path: { type: 'string', description: 'Only commits touching this path.' },
        branch: { type: 'string', description: 'Branch or sha. Default: the default branch.' },
        limit: { type: 'number', description: 'Maximum commits (1-100, default 20).' },
      },
      additionalProperties: false,
    },
    output: jsonResult(
      {
        type: 'object',
        properties: {
          repository: { type: 'string' },
          branch: { type: 'string' },
          total: { type: 'number' },
          commits: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                sha: { type: 'string' },
                shortSha: { type: 'string' },
                message: { type: 'string' },
                author: { type: 'string' },
                date: { type: 'string' },
                htmlUrl: { type: 'string' },
              },
            },
          },
        },
      },
      (args, value) =>
        value.total === 0
          ? `No commits found in ${value.repository}${value.branch ? ' on ' + value.branch : ''}.`
          : `${value.total} commit(s) in ${value.repository}${value.branch ? ' on `' + value.branch + '`' : ''}:\n` +
            value.commits.map((c) => `- ${c.shortSha} − ${c.message} − ${c.author} (${c.date})`).join('\n'),
    ),
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const { token: auth } = await requireToken(ctx, cfg)
      const repo = resolveRepo(args, cfg)
      const limit = clampLimit(args.limit, 20)
      const branch = typeof args.branch === 'string' && args.branch.trim() ? args.branch.trim() : ''
      const path = typeof args.path === 'string' && args.path.trim() ? args.path.trim() : ''
      let query = `/repos/${repo}/commits?per_page=${limit}`
      if (branch) query += `&sha=${encodeURIComponent(branch)}`
      if (path) query += `&path=${encodeURIComponent(path)}`
      const { data } = await github(ctx, cfg, auth, query, { signal: exec.signal })
      const commits = (Array.isArray(data) ? data : []).map(commitView)
      return { repository: repo, branch: branch || 'default', total: commits.length, commits }
    },
  })

    // −−−− 11. pull requests: список −−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−

  tool({
    name: 'github_list_pulls',
    description: 'List pull requests of a repository by state (open, closed or all), newest first.',
    parameters: {
      type: 'object',
      properties: {
        repo: repoParam,
        state: { type: 'string', enum: ['open', 'closed', 'all'], description: 'Default: open.' },
        base: { type: 'string', description: 'Only pull requests targeting this branch.' },
        limit: { type: 'number', description: 'Maximum pull requests (1-100, default 20).' },
      },
      additionalProperties: false,
    },
    output: jsonResult(
      {
        type: 'object',
        properties: {
          repository: { type: 'string' },
          state: { type: 'string' },
          total: { type: 'number' },
          pulls: { type: 'array', items: pullSchema() },
        },
      },
      (args, value) =>
        value.total === 0
          ? `No ${value.state} pull requests in ${value.repository}.`
          : `${value.total} ${value.state} pull request(s) in ${value.repository}:\n` +
            value.pulls
              .map((p) => `- #${p.number} ${p.title} − \`${p.head}\` → \`${p.base}\`${p.merged ? ' (merged)' : ''}${p.draft ? ' (draft)' : ''}`)
              .join('\n'),
    ),
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const { token: auth } = await requireToken(ctx, cfg)
      const repo = resolveRepo(args, cfg)
      const limit = clampLimit(args.limit, 20)
      const state = ['open', 'closed', 'all'].includes(args.state) ? args.state : 'open'
      const base = typeof args.base === 'string' && args.base.trim() ? args.base.trim() : ''
      let query = `/repos/${repo}/pulls?state=${state}&per_page=${limit}`
      if (base) query += `&base=${encodeURIComponent(base)}`
      const { data } = await github(ctx, cfg, auth, query, { signal: exec.signal })
      const pulls = (Array.isArray(data) ? data : []).map(pullView)
      return { repository: repo, state, total: pulls.length, pulls }
    },
  })

    // −−−− 12. pull requests: один −−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−

  tool({
    name: 'github_get_pull',
    description: 'One pull request with its body, diff stats and mergeability. Use it before deciding to review or merge.',
    parameters: {
      type: 'object',
      properties: {
        repo: repoParam,
        number: { type: 'number', description: 'Pull request number.' },
      },
      required: ['number'],
      additionalProperties: false,
    },
    output: jsonResult(
      {
        type: 'object',
        properties: {
          repository: { type: 'string' },
          ...pullSchema().properties,
          body: { type: 'string' },
          additions: { type: 'number' },
          deletions: { type: 'number' },
          changedFiles: { type: 'number' },
          commits: { type: 'number' },
          comments: { type: 'number' },
          mergeable: { type: 'boolean' },
          mergeableState: { type: 'string' },
          mergedAt: { type: 'string' },
          closedAt: { type: 'string' },
        },
      },
      (args, value) =>
        `#${value.number} **${value.title}** − ${value.state}${value.draft ? ' (draft)' : ''}, ` +
        `\`${value.head}\` → \`${value.base}\`, +${value.additions}/-${value.deletions} in ${value.changedFiles} file(s)` +
        `${typeof value.mergeable === 'boolean' ? ', mergeable: ' + value.mergeable : ''}. ${value.htmlUrl}`,
    ),
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const { token: auth } = await requireToken(ctx, cfg)
      const repo = resolveRepo(args, cfg)
      const number = Number(args.number)
      if (!Number.isFinite(number) || number <= 0) throw new Error('number must be a positive integer')
      const { data } = await github(ctx, cfg, auth, `/repos/${repo}/pulls/${number}`, { signal: exec.signal })
      return {
        repository: repo,
        ...pullView(data),
        body: typeof data.body === 'string' ? data.body : '',
        additions: data.additions || 0,
        deletions: data.deletions || 0,
        changedFiles: data.changed_files || 0,
        commits: data.commits || 0,
        comments: data.comments || 0,
        mergeable: typeof data.mergeable === 'boolean' ? data.mergeable : undefined,
        mergeableState: data.mergeable_state || '',
        mergedAt: data.merged_at || '',
        closedAt: data.closed_at || '',
      }
    },
  })

    // −−−− 13. pull requests: создание −−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−

  tool({
    name: 'github_create_pull',
    description:
      'Open a pull request. The head branch must already exist and differ from the base branch.',
    parameters: {
      type: 'object',
      properties: {
        repo: repoParam,
        title: { type: 'string' },
        head: { type: 'string', description: 'Source branch (or owner:branch for a fork).' },
        base: { type: 'string', description: 'Target branch, usually the default branch.' },
        body: { type: 'string' },
        draft: { type: 'boolean', description: 'Open as a draft.' },
      },
      required: ['title', 'head', 'base'],
      additionalProperties: false,
    },
    output: jsonResult(
      {
        type: 'object',
        properties: {
          repository: { type: 'string' },
          ...pullSchema().properties,
        },
      },
      (args, value) => `Opened #${value.number} **${value.title}** − \`${value.head}\` → \`${value.base}\`. ${value.htmlUrl}`,
    ),
    async execute(args, exec) {
      const { token: auth } = await requireToken(ctx, cfg)
      const repo = resolveRepo(args, cfg)
      const title = String(args.title || '').trim()
      const head = String(args.head || '').trim()
      const base = String(args.base || '').trim()
      if (!title) throw new Error('title is required')
      if (!head) throw new Error('head is required')
      if (!base) throw new Error('base is required')
      if (head === base) throw new Error('head and base must differ')
      const { data } = await github(ctx, cfg, auth, `/repos/${repo}/pulls`, {
        method: 'POST',
        body: {
          title,
          head,
          base,
          body: typeof args.body === 'string' ? args.body : '',
          draft: args.draft === true,
        },
        signal: exec.signal,
      })
      return { repository: repo, ...pullView(data) }
    },
  })

    // −−−− 14. запись одного файла −−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−

  tool({
    name: 'github_upload_file',
    description:
      'Create or update a single file with one commit. For several files at once use github_commit_files (one atomic commit) instead.',
    parameters: {
      type: 'object',
      properties: {
        repo: repoParam,
        path: { type: 'string', description: 'File path inside the repository.' },
        content: { type: 'string', description: 'New file content, as text.' },
        message: { type: 'string', description: 'Commit message.' },
        branch: { type: 'string', description: 'Target branch. Default: the default branch.' },
        sha: { type: 'string', description: 'Current blob sha; looked up automatically when omitted.' },
      },
      required: ['path', 'content', 'message'],
      additionalProperties: false,
    },
    output: jsonResult(
      {
        type: 'object',
        properties: {
          repository: { type: 'string' },
          path: { type: 'string' },
          branch: { type: 'string' },
          created: { type: 'boolean' },
          commit: { type: 'string' },
          htmlUrl: { type: 'string' },
          size: { type: 'number' },
        },
      },
      (args, value) =>
        `${value.created ? 'Created' : 'Updated'} **${value.path}** in ${value.repository}` +
        `${value.branch ? '@' + value.branch : ''} − ${value.commit.slice(0, 7)}\n${value.htmlUrl}`,
    ),
    async execute(args, exec) {
      const { token: auth } = await requireToken(ctx, cfg)
      const repo = resolveRepo(args, cfg)
      const path = String(args.path || '').replace(/^\/+/, '')
      if (!path) throw new Error('path is required')
      if (typeof args.content !== 'string') throw new Error('content must be a string')
      const message = String(args.message || '').trim()
      if (!message) throw new Error('message is required')

      const repoInfo = await github(ctx, cfg, auth, `/repos/${repo}`, { signal: exec.signal })
      const branch = (typeof args.branch === 'string' && args.branch.trim()) || repoInfo.data.default_branch

      let sha = typeof args.sha === 'string' && args.sha.trim() ? args.sha.trim() : ''
      if (!sha) {
        const existing = await github(
          ctx,
          cfg,
          auth,
          `/repos/${repo}/contents/${encodePath(path)}?ref=${encodeURIComponent(branch)}`,
          { signal: exec.signal },
        ).catch(() => null)
        if (existing && existing.data && existing.data.type === 'file') sha = existing.data.sha
      }

      const body = {
        message,
        content: Buffer.from(args.content, 'utf8').toString('base64'),
        branch,
      }
      if (sha) body.sha = sha

      const { data } = await github(ctx, cfg, auth, `/repos/${repo}/contents/${encodePath(path)}`, {
        method: 'PUT',
        body,
        signal: exec.signal,
      })
      return {
        repository: repo,
        path,
        branch,
        created: !sha,
        commit: data.commit ? data.commit.sha : '',
        htmlUrl: data.commit ? data.commit.html_url : repoInfo.data.html_url,
        size: data.content ? data.content.size : Buffer.byteLength(args.content, 'utf8'),
      }
    },
  })

    // −−−− 15. удаление одного файла −−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−

  tool({
    name: 'github_delete_file',
    description: 'Delete a single file with one commit. The blob sha is looked up automatically when omitted.',
    parameters: {
      type: 'object',
      properties: {
        repo: repoParam,
        path: { type: 'string' },
        message: { type: 'string', description: 'Commit message.' },
        branch: { type: 'string', description: 'Target branch. Default: the default branch.' },
        sha: { type: 'string', description: 'Blob sha of the file to delete.' },
      },
      required: ['path', 'message'],
      additionalProperties: false,
    },
    output: jsonResult(
      {
        type: 'object',
        properties: {
          repository: { type: 'string' },
          path: { type: 'string' },
          branch: { type: 'string' },
          commit: { type: 'string' },
          htmlUrl: { type: 'string' },
        },
      },
      (args, value) => `Deleted **${value.path}** from ${value.repository}${value.branch ? '@' + value.branch : ''} − ${value.commit.slice(0, 7)}`,
    ),
    async execute(args, exec) {
      const { token: auth } = await requireToken(ctx, cfg)
      const repo = resolveRepo(args, cfg)
      const path = String(args.path || '').replace(/^\/+/, '')
      if (!path) throw new Error('path is required')
      const message = String(args.message || '').trim()
      if (!message) throw new Error('message is required')

      const repoInfo = await github(ctx, cfg, auth, `/repos/${repo}`, { signal: exec.signal })
      const branch = (typeof args.branch === 'string' && args.branch.trim()) || repoInfo.data.default_branch

      let sha = typeof args.sha === 'string' && args.sha.trim() ? args.sha.trim() : ''
      const existing = await github(
        ctx,
        cfg,
        auth,
        `/repos/${repo}/contents/${encodePath(path)}?ref=${encodeURIComponent(branch)}`,
        { signal: exec.signal },
      )
      if (existing.data && existing.data.type !== 'file') throw new Error(`"${path}" is not a file (type: ${existing.data.type}).`)
      if (!sha) sha = existing.data.sha

      const { data } = await github(ctx, cfg, auth, `/repos/${repo}/contents/${encodePath(path)}`, {
        method: 'DELETE',
        body: { message, sha, branch },
        signal: exec.signal,
      })
      return {
        repository: repo,
        path,
        branch,
        commit: data.commit ? data.commit.sha : '',
        htmlUrl: data.commit ? data.commit.html_url : repoInfo.data.html_url,
      }
    },
  })

    // −−−− ручки панели (браузерная половина) −−−−−−−−−−−−−−−−−−−−−−−−−−−−

    /**
     * Три POST-ручки для панели: `state` читает снимок, `action` вызывает один из
     * инструментов выше по имени, `auth` ведёт вход. Все работают на хосте,
     * поэтому токен никогда не доходит до браузера − панель видит готовый результат.
     */
  const registerPanelRoutes = (scope) => {
    const connection = scope.get('connection')
    const registerRoute =
      connection && connection.fetch && typeof connection.fetch.register === 'function'
        ? connection.fetch.register.bind(connection.fetch)
        : undefined
    if (!registerRoute) return

    const json = (value, status = 200) =>
      new Response(JSON.stringify(value), {
        status,
        headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
      })

    const readJson = async (request) => {
      try {
        return (await request.json()) || {}
      } catch {
        return {}
      }
    }

    const listReposCached = async (auth) => {
      if (Date.now() - repoCache.at < CACHE_TTL && repoCache.value.length) return repoCache.value
      const { data } = await github(
        ctx,
        cfg,
        auth,
        '/user/repos?per_page=100&sort=updated&affiliation=owner,collaborator,organization_member',
      )
      const value = (Array.isArray(data) ? data : []).map((r) => ({
        fullName: r.full_name,
        private: r.private === true,
        defaultBranch: r.default_branch || '',
      }))
      repoCache = { at: Date.now(), value }
      return value
    }

    const repoMetaCached = async (auth, repo) => {
      const hit = metaCache.get(repo)
      if (hit && Date.now() - hit.at < CACHE_TTL) return hit.value
      const { data } = await github(ctx, cfg, auth, `/repos/${repo}`)
      const value = {
        defaultBranch: data.default_branch || '',
        private: data.private === true,
        description: data.description || '',
        stars: data.stargazers_count || 0,
        forks: data.forks_count || 0,
        openIssues: data.open_issues_count || 0,
        language: data.language || '',
        htmlUrl: data.html_url || '',
        permissions: data.permissions && typeof data.permissions === 'object' ? data.permissions : {},
      }
      metaCache.set(repo, { at: Date.now(), value })
      return value
    }

    const branchesCached = async (auth, repo) => {
      const key = `branches:${repo}`
      const hit = metaCache.get(key)
      if (hit && Date.now() - hit.at < CACHE_TTL) return hit.value
      const { data } = await github(ctx, cfg, auth, `/repos/${repo}/branches?per_page=100`)
      const value = (Array.isArray(data) ? data : []).map((branch) => ({
        name: branch.name,
        sha: (branch.commit && branch.commit.sha) || '',
        protected: branch.protected === true,
      }))
      metaCache.set(key, { at: Date.now(), value })
      return value
    }

        /** Файлы одного PR или коммита, каждый со своим unified patch (у бинарей пусто). */
    const filesOf = (list) =>
      (Array.isArray(list) ? list : []).map((file) => ({
        filename: file.filename || '',
        previousFilename: file.previous_filename || '',
        status: file.status || '',
        additions: file.additions || 0,
        deletions: file.deletions || 0,
        changes: file.changes || 0,
        patch: typeof file.patch === 'string' ? file.patch.slice(0, 40_000) : '',
      }))

    const pullDetailCached = async (auth, repo, number) => {
      const { data } = await github(ctx, cfg, auth, `/repos/${repo}/pulls/${number}`)
      const files = await github(ctx, cfg, auth, `/repos/${repo}/pulls/${number}/files?per_page=100`).catch(
        () => ({ data: [] }),
      )
      return {
        ...pullView(data),
        body: typeof data.body === 'string' ? data.body : '',
        additions: data.additions || 0,
        deletions: data.deletions || 0,
        changedFiles: data.changed_files || 0,
        commits: data.commits || 0,
        comments: data.comments || 0,
        mergeable: typeof data.mergeable === 'boolean' ? data.mergeable : undefined,
        mergeableState: data.mergeable_state || '',
        files: filesOf(files.data),
      }
    }

    const commitDetail = async (auth, repo, sha) => {
      const { data } = await github(ctx, cfg, auth, `/repos/${repo}/commits/${encodeURIComponent(sha)}`)
      const view = commitView(data)
      return {
        ...view,
        body: data.commit && typeof data.commit.message === 'string' ? data.commit.message : '',
        parents: (Array.isArray(data.parents) ? data.parents : []).map((parent) => parent.sha),
        files: filesOf(data.files),
      }
    }

    scope.effect(() =>
      registerRoute({
        path: '/api/dsh-github-connect/state',
        methods: ['POST'],
        requestBody: 'buffered',
        async fetch(request) {
          const body = await readJson(request)
          const view = ['code', 'commits', 'pulls', 'pull', 'commit'].includes(body.view)
            ? body.view
            : 'code'
          const snapshot = {
            authenticated: false,
            login: '',
            source: '',
            scopes: [],
            repos: [],
            repo: typeof body.repo === 'string' ? body.repo.trim() : '',
            defaultBranch: '',
            ref: '',
            view,
            path: typeof body.path === 'string' ? body.path.trim() : '',
            state: ['open', 'closed', 'all'].includes(body.state) ? body.state : 'open',
            branches: [],
            repoInfo: null,
            entries: [],
            file: null,
            commits: [],
            pulls: [],
            pull: null,
            commit: null,
            clientId: cfg.oauthClientId || String(readAuthStore().clientId || '').trim(),
            error: '',
          }
          try {
            const { token: auth, source } = await resolveToken(ctx, cfg)
            if (!auth) return json(snapshot)
            let me
            try {
              me = await github(ctx, cfg, auth, '/user')
            } catch (error) {
              const text = String((error && error.message) || error)
              if (/->\s*401\b/.test(text) || /Bad credentials/i.test(text)) {
                                // Протухший токен − это проблема входа, а не падение панели: говорим об этом
                                // и даём клиенту показать экран входа.
                snapshot.source = source
                snapshot.error = 'GitHub rejected the stored token (401). Sign in again.'
                return json(snapshot)
              }
              throw error
            }
            snapshot.authenticated = true
            snapshot.login = me.data.login || ''
            snapshot.source = source
            snapshot.scopes = String(me.scopes || '')
              .split(',')
              .map((scope) => scope.trim())
              .filter(Boolean)
            snapshot.repos = await listReposCached(auth)
            if (!snapshot.repo) return json(snapshot)

            const info = await repoMetaCached(auth, snapshot.repo)
            snapshot.repoInfo = info
            snapshot.defaultBranch = info.defaultBranch
            snapshot.ref =
              typeof body.ref === 'string' && body.ref.trim() ? body.ref.trim() : info.defaultBranch
            const ref = snapshot.ref
            snapshot.branches = await branchesCached(auth, snapshot.repo)

            if (view === 'pull') {
              const number = Number(body.pr)
              snapshot.pull = Number.isFinite(number) && number > 0 ? await pullDetailCached(auth, snapshot.repo, number) : null
              return json(snapshot)
            }

            if (view === 'commit') {
              const sha = typeof body.sha === 'string' ? body.sha.trim() : ''
              snapshot.commit = sha ? await commitDetail(auth, snapshot.repo, sha) : null
              return json(snapshot)
            }

            if (view === 'pulls') {
              const since = `state=${snapshot.state}`
              const { data } = await github(
                ctx,
                cfg,
                auth,
                `/repos/${snapshot.repo}/pulls?${since}&per_page=30`,
              )
              snapshot.pulls = (Array.isArray(data) ? data : []).map(pullView)
              return json(snapshot)
            }

            if (view === 'commits') {
              let query = `/repos/${snapshot.repo}/commits?per_page=30&sha=${encodeURIComponent(ref)}`
              if (snapshot.path) query += `&path=${encodeURIComponent(snapshot.path)}`
              const { data } = await github(ctx, cfg, auth, query)
              snapshot.commits = (Array.isArray(data) ? data : []).map(commitView)
              return json(snapshot)
            }

            const suffix = snapshot.path ? `/${encodePath(snapshot.path)}` : ''
            const contents = await github(
              ctx,
              cfg,
              auth,
              `/repos/${snapshot.repo}/contents${suffix}?ref=${encodeURIComponent(ref)}`,
            )
            if (Array.isArray(contents.data)) {
              snapshot.entries = contents.data
                .map((entry) => ({
                  name: entry.name,
                  path: entry.path,
                  type: entry.type,
                  size: entry.size || 0,
                  sha: entry.sha || '',
                }))
                .sort((a, b) =>
                  a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'dir' ? -1 : 1,
                )
            } else if (contents.data && contents.data.type === 'file') {
              const raw =
                typeof contents.data.content === 'string'
                  ? Buffer.from(contents.data.content, 'base64').toString('utf8')
                  : ''
              const limit = 60_000
              snapshot.file = {
                path: contents.data.path,
                size: contents.data.size || 0,
                sha: contents.data.sha || '',
                text: raw.slice(0, limit),
                truncated: raw.length > limit,
              }
            }
            return json(snapshot)
          } catch (error) {
            snapshot.error = String((error && error.message) || error)
            return json(snapshot)
          }
        },
      }),
    )

        /**
          * Одновременно только один device flow: секрет опроса не покидает хост,
          * браузер видит лишь короткий код.
          */
    let deviceFlow = null

    scope.effect(() =>
      registerRoute({
        path: '/api/dsh-github-connect/auth',
        methods: ['POST'],
        requestBody: 'buffered',
        async fetch(request) {
          const body = await readJson(request)
          const action = String(body.action || '')
          const requestedClientId = String(body.clientId || '').trim()
          const clientId =
            requestedClientId ||
            cfg.oauthClientId ||
            String(process.env.GITHUB_OAUTH_CLIENT_ID || '').trim() ||
            String(readAuthStore().clientId || '').trim()

          if (action === 'status') {
            return json({ clientId, hasClientId: !!clientId, panelSignIn: !!panelToken })
          }

          if (action === 'client-id') {
            if (!requestedClientId) return json({ error: 'clientId is empty' }, 400)
            writeAuthStore({ clientId: requestedClientId })
            cfg.oauthClientId = requestedClientId
            return json({ ok: true, clientId: requestedClientId })
          }

          if (action === 'device-start') {
            if (!clientId) {
              return json({
                error:
                  'No OAuth client id yet. Create a GitHub OAuth App (Settings → Developer settings), ' +
                  'tick "Enable Device Flow", and paste its Client ID here.',
              }, 400)
            }
            try {
              const data = await deviceCodeRequest(clientId)
              deviceFlow = {
                clientId,
                deviceCode: data.device_code,
                interval: Number(data.interval) || 5,
                expiresAt: Date.now() + (Number(data.expires_in) || 900) * 1000,
                nextPoll: 0,
              }
              if (requestedClientId) {
                writeAuthStore({ clientId: requestedClientId })
                cfg.oauthClientId = requestedClientId
              }
              return json({
                userCode: data.user_code,
                verificationUri: data.verification_uri,
                expiresIn: Number(data.expires_in) || 900,
                interval: deviceFlow.interval,
              })
            } catch (error) {
              return json({ error: String((error && error.message) || error) }, 400)
            }
          }

          if (action === 'device-poll') {
            if (!deviceFlow) return json({ status: 'idle' })
            if (Date.now() > deviceFlow.expiresAt) {
              deviceFlow = null
              return json({ status: 'expired' })
            }
            if (Date.now() < deviceFlow.nextPoll) return json({ status: 'pending' })
            deviceFlow.nextPoll = Date.now() + deviceFlow.interval * 1000
            const answer = await deviceTokenRequest(deviceFlow.clientId, deviceFlow.deviceCode)
            if (answer.status === 'pending') return json({ status: 'pending' })
            if (answer.status === 'slow-down') {
              deviceFlow.interval += 5
              return json({ status: 'pending', interval: deviceFlow.interval })
            }
            if (answer.status !== 'ok') {
              deviceFlow = null
              return json({ status: answer.status, error: answer.error || '' })
            }
            try {
              const me = await github(ctx, cfg, answer.token, '/user')
              const stored = await adoptToken(answer.token)
              deviceFlow = null
              return json({ status: 'authorized', login: me.data.login || '', stored })
            } catch (error) {
              deviceFlow = null
              return json({ status: 'error', error: String((error && error.message) || error) })
            }
          }

          if (action === 'token') {
            const candidate = String(body.token || '').trim()
            if (!candidate) return json({ error: 'token is empty' }, 400)
            try {
              const me = await github(ctx, cfg, candidate, '/user')
              const stored = await adoptToken(candidate)
              return json({ ok: true, login: me.data.login || '', stored })
            } catch (error) {
              return json({ error: String((error && error.message) || error) }, 400)
            }
          }

          if (action === 'signout') {
                        // Сначала помечаем отклонённым то, чем пользовались: если хранилище откажется
                        // удалять, тот же токен всё равно должен перестать работать.
            const active = await resolveToken(ctx, cfg)
            if (active.token) rejectedTokens.add(active.token)
            panelToken = ''
            fallbacksSuppressed = true
            const credentials = ctx.get('credentials')
            if (credentials && typeof credentials.unset === 'function') {
              try {
                await credentials.unset('GITHUB_TOKEN')
              } catch {
                                // Ничего не сохранено − тот же результат, что и успешное удаление.
              }
            }
            clearCaches()
            return json({ ok: true })
          }

          return json({ error: `Unknown auth action "${action}".` }, 400)
        },
      }),
    )

    scope.effect(() =>
      registerRoute({
        path: '/api/dsh-github-connect/action',
        methods: ['POST'],
        requestBody: 'buffered',
        async fetch(request) {
          const body = await readJson(request)
          const name = typeof body.tool === 'string' ? body.tool : ''
          const definition = defs.get(name)
          if (!definition) return json({ error: `Unknown tool "${name}".` }, 400)
          try {
            const result = await definition.execute(
              body.args && typeof body.args === 'object' ? body.args : {},
              { signal: new AbortController().signal },
            )
            clearCaches()
            return json({ result })
          } catch (error) {
            return json({ error: String((error && error.message) || error) }, 400)
          }
        },
      }),
    )
  }

  if (typeof ctx.inject === 'function') ctx.inject(['connection'], registerPanelRoutes)
  else registerPanelRoutes(ctx)
}

// −−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−

function encodePath(path) {
  return String(path)
    .replace(/^\/+/, '')
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/')
}

// −−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−
// Хелперы форм, общие для инструментов чтения
// −−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−

function branchView(branch) {
  const commit = branch && branch.commit ? branch.commit : {}
  const meta = commit.commit || {}
  const author = meta.author || {}
  return {
    name: branch && branch.name ? branch.name : '',
    sha: commit.sha || '',
    protected: branch && branch.protected === true,
    message: typeof meta.message === 'string' ? meta.message.split('\n')[0] : '',
    author: author.name || '',
    date: author.date || '',
  }
}

function commitView(item) {
  const commit = item && item.commit ? item.commit : {}
  const author = commit.author || {}
  const gitAuthor = item && item.author ? item.author : {}
  return {
    sha: item && item.sha ? item.sha : '',
    shortSha: String((item && item.sha) || '').slice(0, 7),
    message: typeof commit.message === 'string' ? commit.message.split('\n')[0] : '',
    author: author.name || gitAuthor.login || '',
    date: author.date || '',
    htmlUrl: (item && item.html_url) || '',
  }
}

function pullView(pr) {
  return {
    number: pr.number,
    title: pr.title || '',
    state: pr.merged_at ? 'merged' : pr.state || '',
    draft: pr.draft === true,
    author: pr.user ? pr.user.login : '',
    head: pr.head ? pr.head.ref : '',
    headSha: pr.head ? pr.head.sha : '',
    base: pr.base ? pr.base.ref : '',
    htmlUrl: pr.html_url || '',
    createdAt: pr.created_at || '',
    updatedAt: pr.updated_at || '',
    merged: pr.merged === true || !!pr.merged_at,
  }
}

function branchSchema() {
  return {
    type: 'object',
    properties: {
      name: { type: 'string' },
      sha: { type: 'string' },
      protected: { type: 'boolean' },
      message: { type: 'string' },
      author: { type: 'string' },
      date: { type: 'string' },
    },
  }
}

function pullSchema() {
  return {
    type: 'object',
    properties: {
      number: { type: 'number' },
      title: { type: 'string' },
      state: { type: 'string' },
      draft: { type: 'boolean' },
      author: { type: 'string' },
      head: { type: 'string' },
      headSha: { type: 'string' },
      base: { type: 'string' },
      htmlUrl: { type: 'string' },
      createdAt: { type: 'string' },
      updatedAt: { type: 'string' },
      merged: { type: 'boolean' },
    },
  }
}
