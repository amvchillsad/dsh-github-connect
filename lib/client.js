/**
 * dsh-github-connect − клиентская (браузерная) половина.
 *
 * Контракт: `window.__ModuleLoader__.load({ id, factory })`, где `require`
 * приходит АРГУМЕНТОМ фабрики, а фабрика возвращает объект exports в стиле
 * CommonJS. Никакого глобального `require` в этой области нет, и единственный
 * модуль, который просит бандл, − `react` (платформенное зерно).
 *
 * Всё, что касается GitHub, остаётся на хосте, за тремя POST-ручками:
 *   POST api/dsh-github-connect/state   −> снимок для текущего вида
 *   POST api/dsh-github-connect/action  −> вызов инструмента хоста по имени
 *   POST api/dsh-github-connect/auth    −> device flow, PAT, выход
 * поэтому токен не попадает в браузер и утекать здесь нечему.
 */

window.__ModuleLoader__.load({
  id: `dsh-github-connect`,
  factory: (require) => {
    const module = { exports: {} }
    const exports = module.exports

    const React = require('react')
    const h = React.createElement

    const PLUGIN_ID = `dsh-github-connect`
    const STATE_URL = `api/dsh-github-connect/state`
    const ACTION_URL = `api/dsh-github-connect/action`
    const AUTH_URL = `api/dsh-github-connect/auth`
    const STORE_KEY = `dsh-github-connect:selected-repo`
    const LANG_KEY = `dsh-github-connect:lang`

    // −−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−
        // i18n − два словаря, русский первым, потому что так принято в проекте
    // −−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−

    const STRINGS = {
      ru: {
        title: `GitHub`,
        selectRepo: `Выбрать репозиторий…`,
        newRepo: `Новый репозиторий`,
        cancel: `Отмена`,
        refresh: `Обновить`,
        loading: `Загрузка…`,
        signOut: `Выйти`,
        signingOut: `Выходим…`,
        signOutConfirm: `Выйти из GitHub? GITHUB_TOKEN будет удалён из хранилища DSH.`,
        notSignedIn: `Вход не выполнен`,
        noDescription: `Без описания`,
        public: `public`,
        private: `private`,
        pickRepo: `Выбери репозиторий выше или создай новый.`,
                // вход
        authTitle: `Вход в GitHub`,
        authDevice: `OAuth device flow − вход без ручного токена`,
        authClientPlaceholder: `Client ID OAuth App (Ov23li…)`,
        authSignIn: `Войти через GitHub`,
        authStarting: `Запускаем…`,
        authCreateApp: `Нужен свой OAuth App: github.com/settings/applications/new → галочка «Enable Device Flow» → скопировать Client ID.`,
        authCreate: `Создать`,
        authOr: `− или −`,
        authPat: `Personal access token`,
        authPatPlaceholder: `ghp_… / github_pat_… (scopes: repo, workflow)`,
        authUseToken: `Использовать токен`,
        authChecking: `Проверяем…`,
        authOpenEnter: `Открой этот адрес и введи код:`,
        authWaiting: `Ждём подтверждения… страница обновится сама`,
        authTokenNote: `Токен проверяется через GET /user и сохраняется в хранилище DSH`,
        signedInAs: `Вход выполнен: {login}`,
        signedOut: `Вы вышли из GitHub.`,
        memoryOnly: ` (только в памяти)`,
                // код
        branch: `Ветка`,
        newBranchPlaceholder: `Новая ветка от {ref}`,
        createBranch: `Создать ветку`,
        newFile: `Новый файл`,
        uploadFile: `Загрузить файл`,
        uploadBinary: `Загрузить бинарный`,
        up: `↑ выше`,
        edit: `Править`,
        history: `История`,
        openOnGithub: `Открыть на github.com`,
        remove: `Удалить`,
        deleteConfirm: `Удалить {path}?`,
        deleteMessage: `Удалить {path}`,
        newFileTitle: `Новый файл`,
        editTitle: `Правка {path}`,
        path: `Путь`,
        commitMessage: `Коммит`,
        commitChanges: `Закоммитить`,
        createFile: `Создать файл`,
        saving: `Сохраняем…`,
        creatingFile: `Создан {path}`,
        updatedFile: `Обновлён {path}`,
        deletedFile: `Удалён {path}`,
        branchCreated: `Ветка {branch} создана.`,
        branchFrom: `Из {ref}`,
        emptyDir: `Каталог пуст.`,
        truncated: `Обрезано`,
        uploaded: `Загружено файлов: {count}`,
        uploadTooBig: `Файл больше 50 МБ: {name}`,
        uploadFailed: `Не удалось прочитать {name}`,
        name: `Имя`,
        type: `Тип`,
        size: `Размер`,
                // коммиты
        ref: `Ref: {ref}`,
        wholeTree: `Всё дерево`,
        filterPath: `Путь: {path}`,
        clearPath: `Сбросить путь`,
        noCommits: `Коммитов на этом ref нет.`,
        colCommit: `Коммит`,
        colMessage: `Сообщение`,
        colAuthor: `Автор`,
        colWhen: `Когда`,
        backToCommits: `← назад к коммитам`,
        parents: `Родители`,
                // diff
        noDiff: `Diff недоступен: бинарь или слишком большой файл`,
        filesChanged: `Файлов: {count}`,
                // pull request'ы
        tabCode: `Код`,
        tabCommits: `Коммиты`,
        tabPulls: `Pull requests`,
        stateOpen: `Open`,
        stateClosed: `Closed`,
        stateAll: `All`,
        newPull: `Новый pull request`,
        noPulls: `Pull request'ов ({state}) нет.`,
        prTitle: `Заголовок`,
        prHead: `Откуда (head)`,
        prBase: `Куда (base)`,
        prBody: `Описание`,
        prDraft: `Draft`,
        prCreate: `Создать pull request`,
        prCreating: `Создаём…`,
        prOpened: `Pull request создан.`,
        prChooseBranch: `Выбери ветку…`,
        backToList: `← назад к списку`,
        mergeable: `Mergeable`,
        conflicts: `Конфликты`,
        merged: `Merged`,
        commitsCount: `Коммитов: {count}`,
        commentsCount: `Комментариев: {count}`,
                // форма репозитория
        repoNew: `Новый репозиторий`,
        repoName: `Имя`,
        repoDescription: `Описание`,
        repoPrivate: `Приватный`,
        repoCreate: `Создать репозиторий`,
        repoCreating: `Создаём…`,
        repoReady: `Репозиторий {name} готов.`,
                // ошибки
        noToken: `На этом хосте нет токена GitHub.`,
      },
      en: {
        title: `GitHub`,
        selectRepo: `Select a repository…`,
        newRepo: `New repo`,
        cancel: `Cancel`,
        refresh: `Refresh`,
        loading: `Loading…`,
        signOut: `Sign out`,
        signingOut: `Signing out…`,
        signOutConfirm: `Sign out of GitHub? GITHUB_TOKEN will be removed from the DSH credential store.`,
        notSignedIn: `Not authenticated`,
        noDescription: `No description`,
        public: `public`,
        private: `private`,
        pickRepo: `Pick a repository above, or create one.`,
        authTitle: `Sign in to GitHub`,
        authDevice: `OAuth device flow − no token to paste`,
        authClientPlaceholder: `OAuth App Client ID (Ov23li…)`,
        authSignIn: `Sign in with GitHub`,
        authStarting: `Starting…`,
        authCreateApp: `You need your own OAuth App: github.com/settings/applications/new → tick "Enable Device Flow" → copy the Client ID.`,
        authCreate: `Create`,
        authOr: `− or −`,
        authPat: `Personal access token`,
        authPatPlaceholder: `ghp_… / github_pat_… (scopes: repo, workflow)`,
        authUseToken: `Use token`,
        authChecking: `Checking…`,
        authOpenEnter: `Open this address and enter the code:`,
        authWaiting: `Waiting for authorization… the page updates itself`,
        authTokenNote: `The token is checked with GET /user and stored in the DSH credential store`,
        signedInAs: `Signed in as {login}`,
        signedOut: `Signed out.`,
        memoryOnly: ` (memory only)`,
        branch: `Branch`,
        newBranchPlaceholder: `New branch from {ref}`,
        createBranch: `Create branch`,
        newFile: `New file`,
        uploadFile: `Upload file`,
        uploadBinary: `Upload binary`,
        up: `↑ up`,
        edit: `Edit`,
        history: `History`,
        openOnGithub: `Open on github.com`,
        remove: `Delete`,
        deleteConfirm: `Delete {path}?`,
        deleteMessage: `Delete {path}`,
        newFileTitle: `New file`,
        editTitle: `Edit {path}`,
        path: `Path`,
        commitMessage: `Commit message`,
        commitChanges: `Commit changes`,
        createFile: `Create file`,
        saving: `Saving…`,
        creatingFile: `Created {path}`,
        updatedFile: `Updated {path}`,
        deletedFile: `Deleted {path}`,
        branchCreated: `Branch {branch} created.`,
        branchFrom: `From {ref}`,
        emptyDir: `This directory is empty.`,
        truncated: `Truncated`,
        uploaded: `Uploaded files: {count}`,
        uploadTooBig: `File is larger than 50 MB: {name}`,
        uploadFailed: `Could not read {name}`,
        name: `Name`,
        type: `Type`,
        size: `Size`,
        ref: `Ref: {ref}`,
        wholeTree: `Whole tree`,
        filterPath: `Path: {path}`,
        clearPath: `Clear path`,
        noCommits: `No commits on this ref.`,
        colCommit: `Commit`,
        colMessage: `Message`,
        colAuthor: `Author`,
        colWhen: `When`,
        backToCommits: `← back to commits`,
        parents: `Parents`,
        noDiff: `No textual diff (binary or too large)`,
        filesChanged: `Files: {count}`,
        tabCode: `Code`,
        tabCommits: `Commits`,
        tabPulls: `Pull requests`,
        stateOpen: `Open`,
        stateClosed: `Closed`,
        stateAll: `All`,
        newPull: `New pull request`,
        noPulls: `No {state} pull requests.`,
        prTitle: `Title`,
        prHead: `Head`,
        prBase: `Base`,
        prBody: `Body`,
        prDraft: `Draft`,
        prCreate: `Open pull request`,
        prCreating: `Creating…`,
        prOpened: `Pull request opened.`,
        prChooseBranch: `Choose a branch…`,
        backToList: `← back to list`,
        mergeable: `Mergeable`,
        conflicts: `Conflicts`,
        merged: `Merged`,
        commitsCount: `Commits: {count}`,
        commentsCount: `Comments: {count}`,
        repoNew: `New repository`,
        repoName: `Name`,
        repoDescription: `Description`,
        repoPrivate: `Private`,
        repoCreate: `Create repository`,
        repoCreating: `Creating…`,
        repoReady: `Repository {name} is ready.`,
        noToken: `No GitHub token on this host.`,
      },
    }

    let lang = `ru`

    function t(key, vars) {
      const table = STRINGS[lang] || STRINGS.en
      const template = table[key] !== undefined ? table[key] : STRINGS.en[key] !== undefined ? STRINGS.en[key] : key
      if (!vars) return template
      return String(template).replace(/\{(\w+)\}/g, (all, name) => (vars[name] === undefined ? all : String(vars[name])))
    }

    // −−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−
        // стили
    // −−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−

    const CSS = `
.dgc-root { display: flex; flex-direction: column; height: 100%; min-height: 0; font-size: 13px; color: inherit; --dgc-kw:#d2a8ff; --dgc-str:#7ee787; --dgc-num:#79c0ff; --dgc-com:#8b949e; --dgc-fn:#ffa657; --dgc-add:#3fb950; --dgc-del:#f85149; }
@media (prefers-color-scheme: light) { .dgc-root { --dgc-kw:#8250df; --dgc-str:#116329; --dgc-num:#0550ae; --dgc-com:#6e7781; --dgc-fn:#953800; --dgc-add:#1a7f37; --dgc-del:#cf222e; } }
.dgc-head { display: flex; align-items: center; gap: 8px; padding: 10px 14px; border-bottom: 1px solid color-mix(in srgb, currentColor 16%, transparent); flex-wrap: wrap; }
.dgc-title { font-weight: 600; font-size: 14px; display: flex; align-items: center; gap: 6px; }
.dgc-sub { opacity: .65; font-size: 12px; }
.dgc-spacer { flex: 1 1 auto; }
.dgc-tabs { display: flex; gap: 2px; padding: 0 14px; border-bottom: 1px solid color-mix(in srgb, currentColor 16%, transparent); flex-wrap: wrap; }
.dgc-tab { appearance: none; background: none; border: 0; border-bottom: 2px solid transparent; color: inherit; opacity: .7; padding: 8px 10px; cursor: pointer; font: inherit; }
.dgc-tab.on { opacity: 1; border-bottom-color: currentColor; font-weight: 600; }
.dgc-body { flex: 1 1 auto; min-height: 0; overflow: auto; padding: 12px 14px 24px; }
.dgc-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 10px; }
.dgc-bar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; padding: 8px 10px; margin-bottom: 10px; border: 1px solid color-mix(in srgb, currentColor 16%, transparent); border-radius: 8px; }
.dgc-select, .dgc-input, .dgc-textarea { appearance: none; font: inherit; color: inherit; background: color-mix(in srgb, currentColor 6%, transparent); border: 1px solid color-mix(in srgb, currentColor 20%, transparent); border-radius: 6px; padding: 5px 8px; min-width: 0; box-sizing: border-box; }
.dgc-select { max-width: 260px; }
.dgc-input { flex: 0 1 220px; }
.dgc-textarea { width: 100%; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px; line-height: 1.5; resize: vertical; min-height: 180px; }
.dgc-btn { appearance: none; font: inherit; color: inherit; background: color-mix(in srgb, currentColor 8%, transparent); border: 1px solid color-mix(in srgb, currentColor 20%, transparent); border-radius: 6px; padding: 5px 10px; cursor: pointer; }
.dgc-btn:hover { background: color-mix(in srgb, currentColor 14%, transparent); }
.dgc-btn[disabled] { opacity: .5; cursor: default; }
.dgc-btn.primary { background: #1f883d; border-color: #1a7f37; color: #fff; }
.dgc-btn.primary:hover { background: #1a7f37; }
.dgc-btn.danger { color: #d9534f; border-color: color-mix(in srgb, #d9534f 45%, transparent); }
.dgc-pill { font-size: 11px; padding: 1px 7px; border-radius: 999px; border: 1px solid color-mix(in srgb, currentColor 24%, transparent); opacity: .85; }
.dgc-pill.ok { color: var(--dgc-add); border-color: color-mix(in srgb, var(--dgc-add) 45%, transparent); }
.dgc-pill.warn { color: #bf8700; border-color: color-mix(in srgb, #bf8700 45%, transparent); }
.dgc-crumb { font-size: 12px; opacity: .85; margin-bottom: 8px; display: flex; gap: 4px; flex-wrap: wrap; align-items: center; }
.dgc-crumb button { appearance: none; background: none; border: 0; padding: 0; font: inherit; color: #4c8ef7; cursor: pointer; }
.dgc-table { width: 100%; border-collapse: collapse; }
.dgc-table th { text-align: left; font-weight: 600; font-size: 12px; opacity: .6; padding: 6px 8px; border-bottom: 1px solid color-mix(in srgb, currentColor 16%, transparent); }
.dgc-table td { padding: 6px 8px; border-bottom: 1px solid color-mix(in srgb, currentColor 9%, transparent); vertical-align: top; }
.dgc-table tr:hover td { background: color-mix(in srgb, currentColor 5%, transparent); }
.dgc-link { color: #4c8ef7; text-decoration: none; cursor: pointer; }
.dgc-link:hover { text-decoration: underline; }
.dgc-file { border: 1px solid color-mix(in srgb, currentColor 16%, transparent); border-radius: 8px; overflow: hidden; margin-bottom: 10px; }
.dgc-file-head { padding: 6px 10px; font-size: 12px; border-bottom: 1px solid color-mix(in srgb, currentColor 16%, transparent); display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.dgc-pre { margin: 0; padding: 10px 12px; overflow: auto; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px; line-height: 1.5; max-height: 60vh; white-space: pre; }
.dgc-t.kw { color: var(--dgc-kw); }
.dgc-t.str { color: var(--dgc-str); }
.dgc-t.num { color: var(--dgc-num); }
.dgc-t.com { color: var(--dgc-com); font-style: italic; }
.dgc-t.fn { color: var(--dgc-fn); }
.dgc-card { border: 1px solid color-mix(in srgb, currentColor 16%, transparent); border-radius: 8px; padding: 10px 12px; margin-bottom: 8px; }
.dgc-card-head { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin-bottom: 4px; }
.dgc-card-title { font-weight: 600; }
.dgc-note { font-size: 12px; opacity: .7; }
.dgc-err { color: #d9534f; font-size: 12px; white-space: pre-wrap; margin-bottom: 8px; }
.dgc-ok { color: var(--dgc-add); font-size: 12px; margin-bottom: 8px; }
.dgc-empty { opacity: .6; padding: 20px 0; text-align: center; }
.dgc-mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px; }
.dgc-form { display: grid; gap: 8px; }
.dgc-label { display: grid; gap: 4px; font-size: 12px; }
.dgc-diff { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px; line-height: 1.45; max-height: 50vh; overflow: auto; }
.dgc-diffline { white-space: pre; padding: 0 10px; }
.dgc-diffline.add { background: color-mix(in srgb, var(--dgc-add) 16%, transparent); color: var(--dgc-add); }
.dgc-diffline.del { background: color-mix(in srgb, var(--dgc-del) 16%, transparent); color: var(--dgc-del); }
.dgc-diffline.hunk { color: var(--dgc-num); background: color-mix(in srgb, currentColor 6%, transparent); }
.dgc-diffline.meta { opacity: .6; }
`

    function installStyles() {
      if (typeof document === `undefined`) return
      const existing = document.querySelector(`style[data-plugin="` + PLUGIN_ID + `"]`)
      if (existing) existing.remove()
      const style = document.createElement(`style`)
      style.setAttribute(`data-plugin`, PLUGIN_ID)
      style.textContent = CSS
      document.head.appendChild(style)
    }

    // −−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−
        // иконки
    // −−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−

        /**
         * Знак GitHub в `currentColor` и без подложки: рейл монохромный, поэтому
         * фиксированная чёрная плашка пропадает на тёмной теме и выглядит пятном
         * на светлой. Наследование цвета текста делает его читаемым в обеих.
         *
         * ICON_SCALE чуть уменьшает знак, чтобы он оптически сравнялся с соседними
         * иконками рейла − octicon заполняет свой квадрат до краёв, а линейные
         * иконки держат поля.
         */
    const ICON_SCALE = 0.9

    function icon(size) {
      const base = typeof size === `number` && size > 0 ? size : 18
      const px = Number((base * ICON_SCALE).toFixed(1))
      return h(
        `svg`,
        {
          width: px,
          height: px,
          viewBox: `0 0 16 16`,
          'aria-hidden': `true`,
          focusable: `false`,
          style: { display: `block`, flex: `0 0 auto` },
        },
        h(`path`, {
          d: `M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z`,
          fill: `currentColor`,
        }),
      )
    }

    // −−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−
        // транспорт и мелкие хелперы
    // −−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−

    async function post(url, body) {
      const response = await fetch(url, {
        method: `POST`,
        headers: { 'content-type': `application/json` },
        body: JSON.stringify(body || {}),
      })
      const text = await response.text()
      let parsed = {}
      try {
        parsed = text ? JSON.parse(text) : {}
      } catch {
        parsed = { error: text.slice(0, 300) }
      }
      if (!response.ok) throw new Error(parsed.error || `request failed: ${response.status}`)
      return parsed
    }

    const bytes = (n) => {
      const size = Number(n) || 0
      if (size < 1024) return size + ` B`
      if (size < 1024 * 1024) return (size / 1024).toFixed(1) + ` KB`
      return (size / (1024 * 1024)).toFixed(1) + ` MB`
    }

    const parts = (input) => String(input || ``).split(`/`).filter(Boolean)
    const parentOf = (input) => {
      const list = parts(input)
      list.pop()
      return list.join(`/`)
    }
    const shortSha = (sha) => String(sha || ``).slice(0, 7)
    const since = (iso) => {
      if (!iso) return ``
      const then = new Date(iso).getTime()
      if (!Number.isFinite(then)) return String(iso)
      const minutes = Math.round((Date.now() - then) / 60000)
      if (minutes < 60) return minutes + `m`
      const hours = Math.round(minutes / 60)
      if (hours < 48) return hours + `h`
      return Math.round(hours / 24) + `d`
    }

    const readAsBase64 = (file) =>
      new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => {
          const value = String(reader.result || ``)
          const comma = value.indexOf(`,`)
          resolve(comma === -1 ? `` : value.slice(comma + 1))
        }
        reader.onerror = () => reject(reader.error || new Error(`read failed`))
        reader.readAsDataURL(file)
      })

    // −−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−
        // подсветка синтаксиса − небольшая, без зависимостей, по возможности
    // −−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−

    const GRAMMAR = {
      js: {
        line: [ `//` ],
        block: [[ `/*`, `*/` ]],
        quotes: [ `"`, `'`, '`' ],
        words: `const let var function return if else for while of in new class extends import from export default async await try catch finally throw typeof instanceof null undefined true false this super switch case break continue do delete void static get set yield`,
      },
      ts: {
        line: [ `//` ],
        block: [[ `/*`, `*/` ]],
        quotes: [ `"`, `'`, '`' ],
        words: `const let var function return if else for while of in new class extends import from export default async await try catch finally throw typeof instanceof null undefined true false this super switch case break continue do delete void static get set yield interface type enum implements readonly public private protected declare namespace string number boolean any unknown never`,
      },
      json: { line: [], block: [], quotes: [ `"` ], words: `true false null` },
      css: { line: [], block: [[ `/*`, `*/` ]], quotes: [ `"`, `'` ], words: `media import keyframes layer supports` },
      yaml: { line: [ `#` ], block: [], quotes: [ `"`, `'` ], words: `true false null yes no on off` },
      py: {
        line: [ `#` ],
        block: [],
        quotes: [ `"`, `'` ],
        words: `def class return if elif else for while in import from as try except finally raise with lambda None True False and or not pass yield async await global nonlocal del assert`,
      },
      sh: {
        line: [ `#` ],
        block: [],
        quotes: [ `"`, `'` ],
        words: `if then else elif fi for in do done case esac function return local export echo set unset while until`,
      },
      c: {
        line: [ `//` ],
        block: [[ `/*`, `*/` ]],
        quotes: [ `"`, `'` ],
        words: `int char void struct class public private static const return if else for while switch case break continue enum typedef namespace using new delete template typename auto nullptr true false import package func var type`,
      },
      html: { line: [], block: [[ `<!--`, `-->` ]], quotes: [ `"`, `'` ], words: `` },
      md: { line: [], block: [], quotes: [], words: `` },
    }

    const EXT_LANG = {
      js: `js`, mjs: `js`, cjs: `js`, jsx: `js`,
      ts: `ts`, tsx: `ts`, mts: `ts`, cts: `ts`,
      json: `json`, jsonc: `json`,
      css: `css`, scss: `css`, less: `css`,
      yml: `yaml`, yaml: `yaml`, toml: `yaml`, ini: `yaml`,
      py: `py`, pyw: `py`,
      sh: `sh`, bash: `sh`, zsh: `sh`, ps1: `sh`,
      go: `c`, rs: `c`, java: `c`, kt: `c`, swift: `c`, cs: `c`, c: `c`, h: `c`, cpp: `c`, hpp: `c`,
      html: `html`, htm: `html`, xml: `html`, svg: `html`,
      md: `md`, markdown: `md`, txt: `md`, log: `md`,
    }

    const langOf = (path) => {
      const name = String(path || ``)
      const dot = name.lastIndexOf(`.`)
      const ext = dot === -1 ? `` : name.slice(dot + 1).toLowerCase()
      return EXT_LANG[ext] || ``
    }

    function tokenize(text, grammar) {
      const tokens = []
      const push = (value, cls) => {
        if (value) tokens.push({ v: value, c: cls || `` })
      }
      const words = grammar.words ? new Set(String(grammar.words).split(/\s+/).filter(Boolean)) : null
      const quotes = grammar.quotes || []
      const lineMarkers = grammar.line || []
      const blockMarkers = grammar.block || []
      const n = text.length
      let i = 0

      while (i < n) {
        let matched = false

        for (const pair of blockMarkers) {
          if (text.startsWith(pair[0], i)) {
            const end = text.indexOf(pair[1], i + pair[0].length)
            const stop = end === -1 ? n : end + pair[1].length
            push(text.slice(i, stop), `com`)
            i = stop
            matched = true
            break
          }
        }
        if (matched) continue

        for (const marker of lineMarkers) {
          if (text.startsWith(marker, i)) {
            const end = text.indexOf(`\n`, i)
            const stop = end === -1 ? n : end
            push(text.slice(i, stop), `com`)
            i = stop
            matched = true
            break
          }
        }
        if (matched) continue

        const ch = text[i]

        if (quotes.indexOf(ch) !== -1) {
          let j = i + 1
          while (j < n) {
            if (text[j] === `\\`) {
              j += 2
              continue
            }
            if (text[j] === ch) {
              j += 1
              break
            }
            if (text[j] === `\n` && ch !== '`') break
            j += 1
          }
          push(text.slice(i, j), `str`)
          i = j
          continue
        }

        if (ch >= `0` && ch <= `9`) {
          let j = i + 1
          while (j < n && /[0-9a-fA-FxXoO._]/.test(text[j])) j += 1
          push(text.slice(i, j), `num`)
          i = j
          continue
        }

        if (/[A-Za-z_$@]/.test(ch)) {
          let j = i + 1
          while (j < n && /[A-Za-z0-9_$-]/.test(text[j])) j += 1
          const word = text.slice(i, j)
          let cls = ``
          if (words && words.has(word)) cls = `kw`
          else if (text[j] === `(`) cls = `fn`
          push(word, cls)
          i = j
          continue
        }

        let j = i + 1
        while (
          j < n &&
          !/[A-Za-z0-9_$@]/.test(text[j]) &&
          quotes.indexOf(text[j]) === -1 &&
          !lineMarkers.some((marker) => text.startsWith(marker, j)) &&
          !blockMarkers.some((pair) => text.startsWith(pair[0], j))
        ) {
          j += 1
        }
        push(text.slice(i, j), ``)
        i = j
      }

      return tokens
    }

    function renderCode(text, path) {
      const grammar = GRAMMAR[langOf(path)]
      const source = String(text || ``)
      if (!grammar || (!grammar.words && !grammar.quotes.length && !grammar.line.length && !grammar.block.length)) {
        return h(`pre`, { className: `dgc-pre` }, source)
      }
      const tokens = tokenize(source, grammar)
      return h(
        `pre`,
        { className: `dgc-pre` },
        tokens.map((token, index) =>
          token.c ? h(`span`, { key: index, className: `dgc-t ` + token.c }, token.v) : token.v,
        ),
      )
    }

    // −−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−
        // отрисовка diff
    // −−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−

    function renderPatch(patch) {
      if (!patch) return h(`div`, { className: `dgc-note`, style: { padding: `8px 12px` } }, t(`noDiff`))
      const lines = String(patch).split(`\n`)
      return h(
        `div`,
        { className: `dgc-diff` },
        lines.map((line, index) => {
          let kind = ``
          if (line.startsWith(`@@`)) kind = `hunk`
          else if (line.startsWith(`+++`) || line.startsWith(`---`)) kind = `meta`
          else if (line.startsWith(`+`)) kind = `add`
          else if (line.startsWith(`-`)) kind = `del`
          return h(`div`, { key: index, className: `dgc-diffline ` + kind }, line || ` `)
        }),
      )
    }

    function renderFiles(files) {
      const list = Array.isArray(files) ? files : []
      if (!list.length) return null
      return h(
        `div`,
        null,
        list.map((file) =>
          h(
            `div`,
            { className: `dgc-file`, key: file.filename },
            h(
              `div`,
              { className: `dgc-file-head` },
              h(`strong`, null, file.filename),
              h(`span`, { className: `dgc-pill` }, file.status),
              h(`span`, { className: `dgc-pill ok` }, `+` + file.additions),
              h(`span`, { className: `dgc-pill warn` }, `-` + file.deletions),
            ),
            renderPatch(file.patch),
          ),
        ),
      )
    }

    // −−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−
        // детали
    // −−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−

    function renderSignIn(data, handlers) {
      const device = handlers.device
      return h(
        `div`,
        { className: `dgc-file`, style: { maxWidth: `640px` } },
        h(`div`, { className: `dgc-file-head` }, h(`strong`, null, t(`authTitle`))),
        h(
          `div`,
          { className: `dgc-form`, style: { padding: `10px 12px` } },
          device
            ? h(
                `div`,
                { style: { display: `grid`, gap: `8px` } },
                h(
                  `div`,
                  { className: `dgc-note` },
                  h(`span`, null, t(`authOpenEnter`)),
                  h(
                    `a`,
                    { className: `dgc-link`, href: device.verificationUri, target: `_blank`, rel: `noreferrer` },
                    device.verificationUri,
                  ),
                ),
                h(
                  `div`,
                  {
                    className: `dgc-mono`,
                    style: {
                      fontSize: `24px`,
                      letterSpacing: `4px`,
                      padding: `8px 12px`,
                      border: `1px solid color-mix(in srgb, currentColor 24%, transparent)`,
                      borderRadius: `8px`,
                      width: `fit-content`,
                    },
                  },
                  device.userCode,
                ),
                h(`div`, { className: `dgc-note` }, t(`authWaiting`)),
                h(`button`, { className: `dgc-btn`, onClick: handlers.cancelDevice }, t(`cancel`)),
              )
            : h(
                `div`,
                { className: `dgc-label` },
                h(`span`, null, t(`authDevice`)),
                h(
                  `div`,
                  { className: `dgc-row`, style: { marginBottom: 0 } },
                  h(`input`, {
                    className: `dgc-input`,
                    style: { flex: `1 1 280px` },
                    placeholder: t(`authClientPlaceholder`),
                    value: handlers.clientId,
                    onChange: (event) => handlers.setClientId(event.target.value),
                  }),
                  h(
                    `button`,
                    {
                      className: `dgc-btn primary`,
                      onClick: handlers.startDevice,
                      disabled: handlers.busy === `device-start` || !handlers.clientId.trim(),
                    },
                    handlers.busy === `device-start` ? t(`authStarting`) : t(`authSignIn`),
                  ),
                ),
                h(
                  `div`,
                  { className: `dgc-note` },
                  t(`authCreateApp`),
                  ` `,
                  h(
                    `a`,
                    {
                      className: `dgc-link`,
                      href: `https://github.com/settings/applications/new`,
                      target: `_blank`,
                      rel: `noreferrer`,
                    },
                    t(`authCreate`),
                  ),
                ),
              ),
          h(`div`, { className: `dgc-note` }, t(`authOr`)),
          h(
            `div`,
            { className: `dgc-label` },
            h(`span`, null, t(`authPat`)),
            h(
              `div`,
              { className: `dgc-row`, style: { marginBottom: 0 } },
              h(`input`, {
                className: `dgc-input`,
                style: { flex: `1 1 280px` },
                type: `password`,
                placeholder: t(`authPatPlaceholder`),
                value: handlers.pat,
                onChange: (event) => handlers.setPat(event.target.value),
              }),
              h(
                `button`,
                {
                  className: `dgc-btn`,
                  onClick: handlers.useToken,
                  disabled: handlers.busy === `token` || !handlers.pat.trim(),
                },
                handlers.busy === `token` ? t(`authChecking`) : t(`authUseToken`),
              ),
            ),
            h(`div`, { className: `dgc-note` }, t(`authTokenNote`)),
          ),
        ),
      )
    }

    function renderFileTable(snapshot, handlers) {
      const entries = Array.isArray(snapshot.entries) ? snapshot.entries : []
      if (!entries.length) return h(`div`, { className: `dgc-empty` }, t(`emptyDir`))
      return h(
        `table`,
        { className: `dgc-table` },
        h(
          `thead`,
          null,
          h(`tr`, null, h(`th`, null, t(`name`)), h(`th`, null, t(`type`)), h(`th`, null, t(`size`))),
        ),
        h(
          `tbody`,
          null,
          entries.map((entry) =>
            h(
              `tr`,
              { key: entry.path },
              h(
                `td`,
                null,
                h(
                  `a`,
                  { className: `dgc-link`, role: `button`, onClick: () => handlers.open(entry) },
                  (entry.type === `dir` ? `▸ ` : ``) + entry.name,
                ),
              ),
              h(`td`, { className: `dgc-note` }, entry.type),
              h(`td`, { className: `dgc-note` }, entry.type === `file` ? bytes(entry.size) : `−`),
            ),
          ),
        ),
      )
    }

    function renderFile(snapshot, handlers) {
      const file = snapshot.file
      return h(
        `div`,
        null,
        h(
          `div`,
          { className: `dgc-row` },
          h(`button`, { className: `dgc-btn`, onClick: handlers.up }, t(`up`)),
          h(`button`, { className: `dgc-btn`, onClick: () => handlers.edit(file) }, t(`edit`)),
          h(`button`, { className: `dgc-btn`, onClick: () => handlers.history(file.path) }, t(`history`)),
          h(
            `a`,
            {
              className: `dgc-link`,
              href:
                snapshot.repoInfo && snapshot.repoInfo.htmlUrl
                  ? snapshot.repoInfo.htmlUrl + `/blob/` + snapshot.ref + `/` + file.path
                  : `#`,
              target: `_blank`,
              rel: `noreferrer`,
            },
            t(`openOnGithub`),
          ),
          h(`span`, { className: `dgc-spacer` }),
          h(`button`, { className: `dgc-btn danger`, onClick: () => handlers.remove(file.path) }, t(`remove`)),
        ),
        h(
          `div`,
          { className: `dgc-file` },
          h(
            `div`,
            { className: `dgc-file-head` },
            h(`strong`, null, file.path),
            h(`span`, { className: `dgc-note` }, bytes(file.size)),
            h(`span`, { className: `dgc-note` }, `sha ` + shortSha(file.sha)),
            file.truncated ? h(`span`, { className: `dgc-pill warn` }, t(`truncated`)) : null,
          ),
          renderCode(file.text, file.path),
        ),
      )
    }

    function renderEditor(editor, handlers) {
      return h(
        `div`,
        { className: `dgc-file` },
        h(
          `div`,
          { className: `dgc-file-head` },
          h(`strong`, null, editor.isNew ? t(`newFileTitle`) : t(`editTitle`, { path: editor.path })),
        ),
        h(
          `div`,
          { style: { padding: `10px 12px`, display: `grid`, gap: `8px` } },
          h(
            `label`,
            { className: `dgc-label` },
            t(`path`),
            h(`input`, {
              className: `dgc-input`,
              style: { flex: `1 1 auto`, width: `100%` },
              value: editor.path,
              disabled: !editor.isNew,
              onChange: (event) => handlers.change({ path: event.target.value }),
            }),
          ),
          h(
            `label`,
            { className: `dgc-label` },
            t(`commitMessage`),
            h(`input`, {
              className: `dgc-input`,
              style: { flex: `1 1 auto`, width: `100%` },
              value: editor.message,
              onChange: (event) => handlers.change({ message: event.target.value }),
            }),
          ),
          h(`textarea`, {
            className: `dgc-textarea`,
            value: editor.content,
            onChange: (event) => handlers.change({ content: event.target.value }),
          }),
          h(
            `div`,
            { className: `dgc-row`, style: { marginBottom: 0 } },
            h(
              `button`,
              { className: `dgc-btn primary`, onClick: handlers.save, disabled: handlers.busy },
              handlers.busy ? t(`saving`) : editor.isNew ? t(`createFile`) : t(`commitChanges`),
            ),
            h(`button`, { className: `dgc-btn`, onClick: handlers.cancel }, t(`cancel`)),
            h(`span`, { className: `dgc-note` }, t(`branch`) + `: ` + (handlers.branch || `−`)),
          ),
        ),
      )
    }

    function renderCommits(snapshot, handlers) {
      const commits = Array.isArray(snapshot.commits) ? snapshot.commits : []
      if (!commits.length) return h(`div`, { className: `dgc-empty` }, t(`noCommits`))
      return h(
        `table`,
        { className: `dgc-table` },
        h(
          `thead`,
          null,
          h(
            `tr`,
            null,
            h(`th`, null, t(`colCommit`)),
            h(`th`, null, t(`colMessage`)),
            h(`th`, null, t(`colAuthor`)),
            h(`th`, null, t(`colWhen`)),
          ),
        ),
        h(
          `tbody`,
          null,
          commits.map((commit) =>
            h(
              `tr`,
              { key: commit.sha },
              h(
                `td`,
                null,
                h(
                  `a`,
                  { className: `dgc-link dgc-mono`, role: `button`, onClick: () => handlers.open(commit) },
                  commit.shortSha,
                ),
              ),
              h(`td`, null, commit.message || `−`),
              h(`td`, { className: `dgc-note` }, commit.author || `−`),
              h(`td`, { className: `dgc-note` }, since(commit.date)),
            ),
          ),
        ),
      )
    }

    function renderCommitDetail(snapshot, handlers) {
      const commit = snapshot.commit
      if (!commit) return h(`div`, { className: `dgc-empty` }, t(`loading`))
      return h(
        `div`,
        null,
        h(
          `div`,
          { className: `dgc-row` },
          h(`button`, { className: `dgc-btn`, onClick: handlers.back }, t(`backToCommits`)),
          h(`span`, { className: `dgc-note` }, `sha ` + commit.sha),
          commit.parents && commit.parents.length
            ? h(`span`, { className: `dgc-note` }, t(`parents`) + `: ` + commit.parents.map(shortSha).join(`, `))
            : null,
        ),
        h(
          `div`,
          { className: `dgc-card` },
          h(`div`, { className: `dgc-card-title` }, commit.message || `−`),
          h(`div`, { className: `dgc-note` }, (commit.author || `?`) + ` · ` + since(commit.date)),
          h(`div`, { className: `dgc-row`, style: { marginTop: `8px`, marginBottom: 0 } },
            h(`span`, { className: `dgc-pill` }, t(`filesChanged`, { count: (commit.files || []).length })),
          ),
        ),
        renderFiles(commit.files),
      )
    }

    function renderPulls(snapshot, handlers) {
      const pulls = Array.isArray(snapshot.pulls) ? snapshot.pulls : []
      return h(
        `div`,
        null,
        h(
          `div`,
          { className: `dgc-row` },
          [ `open`, `closed`, `all` ].map((value) =>
            h(
              `button`,
              {
                key: value,
                className: `dgc-btn` + (handlers.state === value ? ` primary` : ``),
                onClick: () => handlers.setState(value),
              },
              t(value === `open` ? `stateOpen` : value === `closed` ? `stateClosed` : `stateAll`),
            ),
          ),
          h(`span`, { className: `dgc-spacer` }),
          h(`button`, { className: `dgc-btn`, onClick: handlers.toggleForm }, handlers.form ? t(`cancel`) : t(`newPull`)),
        ),
        handlers.form ? renderPullForm(snapshot, handlers) : null,
        pulls.length === 0
          ? h(`div`, { className: `dgc-empty` }, t(`noPulls`, { state: handlers.state }))
          : pulls.map((pull) =>
              h(
                `div`,
                { className: `dgc-card`, key: pull.number },
                h(
                  `div`,
                  { className: `dgc-card-head` },
                  h(
                    `a`,
                    { className: `dgc-link dgc-card-title`, role: `button`, onClick: () => handlers.open(pull.number) },
                    `#` + pull.number + ` ` + pull.title,
                  ),
                  h(`span`, { className: `dgc-pill` }, pull.state),
                  pull.draft ? h(`span`, { className: `dgc-pill` }, t(`prDraft`)) : null,
                  pull.merged ? h(`span`, { className: `dgc-pill ok` }, t(`merged`)) : null,
                ),
                h(
                  `div`,
                  { className: `dgc-note` },
                  (pull.author || `?`) + ` · ` + pull.head + ` → ` + pull.base + ` · ` + since(pull.updatedAt || pull.createdAt),
                ),
              ),
            ),
      )
    }

    function renderPullForm(snapshot, handlers) {
      const branches = Array.isArray(snapshot.branches) ? snapshot.branches : []
      const options = (selected) =>
        branches.map((branch) =>
          h(`option`, { key: branch.name, value: branch.name, selected: branch.name === selected }, branch.name),
        )
      const form = handlers.form
      return h(
        `div`,
        { className: `dgc-file`, style: { marginBottom: `10px` } },
        h(`div`, { className: `dgc-file-head` }, h(`strong`, null, t(`newPull`))),
        h(
          `div`,
          { className: `dgc-form`, style: { padding: `10px 12px` } },
          h(
            `label`,
            { className: `dgc-label` },
            t(`prTitle`),
            h(`input`, {
              className: `dgc-input`,
              style: { width: `100%` },
              value: form.title,
              onChange: (event) => handlers.changeForm({ title: event.target.value }),
            }),
          ),
          h(
            `div`,
            { className: `dgc-row`, style: { marginBottom: 0 } },
            h(
              `label`,
              { className: `dgc-label` },
              t(`prHead`),
              h(
                `select`,
                {
                  className: `dgc-select`,
                  value: form.head,
                  onChange: (event) => handlers.changeForm({ head: event.target.value }),
                },
                [ h(`option`, { key: ``, value: `` }, t(`prChooseBranch`)) ].concat(options(form.head)),
              ),
            ),
            h(
              `label`,
              { className: `dgc-label` },
              t(`prBase`),
              h(
                `select`,
                {
                  className: `dgc-select`,
                  value: form.base,
                  onChange: (event) => handlers.changeForm({ base: event.target.value }),
                },
                options(form.base),
              ),
            ),
          ),
          h(
            `label`,
            { className: `dgc-label` },
            t(`prBody`),
            h(`textarea`, {
              className: `dgc-textarea`,
              style: { minHeight: `90px`, fontFamily: `inherit` },
              value: form.body,
              onChange: (event) => handlers.changeForm({ body: event.target.value }),
            }),
          ),
          h(
            `div`,
            { className: `dgc-row`, style: { marginBottom: 0 } },
            h(
              `label`,
              { className: `dgc-note` },
              h(`input`, {
                type: `checkbox`,
                checked: form.draft,
                onChange: (event) => handlers.changeForm({ draft: event.target.checked }),
              }),
              ` ` + t(`prDraft`),
            ),
            h(
              `button`,
              {
                className: `dgc-btn primary`,
                onClick: handlers.create,
                disabled: handlers.busy || !form.title.trim() || !form.head || !form.base,
              },
              handlers.busy ? t(`prCreating`) : t(`prCreate`),
            ),
          ),
        ),
      )
    }

    function renderPullDetail(snapshot, handlers) {
      const pull = snapshot.pull
      if (!pull) return h(`div`, { className: `dgc-empty` }, t(`loading`))
      return h(
        `div`,
        null,
        h(
          `div`,
          { className: `dgc-row` },
          h(`button`, { className: `dgc-btn`, onClick: handlers.back }, t(`backToList`)),
          h(`a`, { className: `dgc-link`, href: pull.htmlUrl, target: `_blank`, rel: `noreferrer` }, t(`openOnGithub`)),
        ),
        h(
          `div`,
          { className: `dgc-card` },
          h(
            `div`,
            { className: `dgc-card-head` },
            h(`span`, { className: `dgc-card-title` }, `#` + pull.number + ` ` + pull.title),
            h(`span`, { className: `dgc-pill` }, pull.state),
            pull.draft ? h(`span`, { className: `dgc-pill` }, t(`prDraft`)) : null,
            typeof pull.mergeable === `boolean`
              ? h(`span`, { className: `dgc-pill` + (pull.mergeable ? ` ok` : ` warn`) }, pull.mergeable ? t(`mergeable`) : t(`conflicts`))
              : null,
          ),
          h(
            `div`,
            { className: `dgc-note` },
            (pull.author || `?`) + ` · ` + pull.head + ` → ` + pull.base + ` · ` + since(pull.createdAt),
          ),
          h(
            `div`,
            { className: `dgc-row`, style: { marginTop: `8px`, marginBottom: 0 } },
            h(`span`, { className: `dgc-pill ok` }, `+` + pull.additions),
            h(`span`, { className: `dgc-pill warn` }, `-` + pull.deletions),
            h(`span`, { className: `dgc-pill` }, t(`filesChanged`, { count: pull.changedFiles })),
            h(`span`, { className: `dgc-pill` }, t(`commitsCount`, { count: pull.commits })),
            h(`span`, { className: `dgc-pill` }, t(`commentsCount`, { count: pull.comments })),
          ),
        ),
        pull.body
          ? h(`div`, { className: `dgc-card`, style: { whiteSpace: `pre-wrap` } }, pull.body)
          : null,
        renderFiles(pull.files),
      )
    }

    function renderRepoCreate(form, handlers) {
      return h(
        `div`,
        { className: `dgc-file`, style: { marginBottom: `10px` } },
        h(`div`, { className: `dgc-file-head` }, h(`strong`, null, t(`repoNew`))),
        h(
          `div`,
          { className: `dgc-form`, style: { padding: `10px 12px` } },
          h(
            `label`,
            { className: `dgc-label` },
            t(`repoName`),
            h(`input`, {
              className: `dgc-input`,
              style: { width: `100%` },
              value: form.name,
              onChange: (event) => handlers.change({ name: event.target.value }),
            }),
          ),
          h(
            `label`,
            { className: `dgc-label` },
            t(`repoDescription`),
            h(`input`, {
              className: `dgc-input`,
              style: { width: `100%` },
              value: form.description,
              onChange: (event) => handlers.change({ description: event.target.value }),
            }),
          ),
          h(
            `div`,
            { className: `dgc-row`, style: { marginBottom: 0 } },
            h(
              `label`,
              { className: `dgc-note` },
              h(`input`, {
                type: `checkbox`,
                checked: form.private,
                onChange: (event) => handlers.change({ private: event.target.checked }),
              }),
              ` ` + t(`repoPrivate`),
            ),
            h(
              `button`,
              { className: `dgc-btn primary`, onClick: handlers.create, disabled: handlers.busy || !form.name.trim() },
              handlers.busy ? t(`repoCreating`) : t(`repoCreate`),
            ),
            h(`button`, { className: `dgc-btn`, onClick: handlers.cancel }, t(`cancel`)),
          ),
        ),
      )
    }

    // −−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−
        // панель
    // −−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−

    function Panel() {
      const [ repo, setRepo ] = React.useState(() => {
        try {
          return localStorage.getItem(STORE_KEY) || ``
        } catch {
          return ``
        }
      })
      const [ view, setView ] = React.useState(`code`)
      const [ ref, setRef ] = React.useState(``)
      const [ path, setPath ] = React.useState(``)
      const [ prState, setPrState ] = React.useState(`open`)
      const [ selectedPr, setSelectedPr ] = React.useState(0)
      const [ commitSha, setCommitSha ] = React.useState(``)
      const [ snapshot, setSnapshot ] = React.useState(null)
      const [ loading, setLoading ] = React.useState(true)
      const [ busy, setBusy ] = React.useState(``)
      const [ error, setError ] = React.useState(``)
      const [ notice, setNotice ] = React.useState(``)
      const [ tick, setTick ] = React.useState(0)
      const [ editor, setEditor ] = React.useState(null)
      const [ branchName, setBranchName ] = React.useState(``)
      const [ prForm, setPrForm ] = React.useState(null)
      const [ repoForm, setRepoForm ] = React.useState(null)
      const [ pat, setPat ] = React.useState(``)
      const [ clientIdInput, setClientIdInput ] = React.useState(``)
      const [ device, setDevice ] = React.useState(null)
      const [ authPoll, setAuthPoll ] = React.useState(0)
      const [ dict, setDict ] = React.useState(lang)

      React.useEffect(() => {
        let alive = true
        setLoading(true)
        post(STATE_URL, { repo, view, ref, path, state: prState, pr: selectedPr, sha: commitSha })
          .then((next) => {
            if (!alive) return
            setSnapshot(next)
            setError(next && next.error ? next.error : ``)
          })
          .catch((failure) => {
            if (alive) setError(String((failure && failure.message) || failure))
          })
          .finally(() => {
            if (alive) setLoading(false)
          })
        return () => {
          alive = false
        }
      }, [ repo, view, ref, path, prState, selectedPr, commitSha, tick ])

      const data = snapshot || {
        authenticated: false,
        repos: [],
        branches: [],
        entries: [],
        commits: [],
        pulls: [],
        repoInfo: null,
      }
      const repos = Array.isArray(data.repos) ? data.repos : []
      const currentBranch = data.ref || data.defaultBranch || ``

      React.useEffect(() => {
        if (clientIdInput || !data.clientId) return
        setClientIdInput(data.clientId)
      }, [ data.clientId ])

      React.useEffect(() => {
        if (!device) return undefined
        const wait = Math.max(2, Number(device.interval) || 5) * 1000
        const handle = setTimeout(() => {
          post(AUTH_URL, { action: `device-poll` })
            .then((answer) => {
              if (answer.status === `pending`) {
                if (answer.interval && answer.interval !== device.interval) {
                  setDevice({ ...device, interval: answer.interval })
                }
                setAuthPoll((n) => n + 1)
                return
              }
              if (answer.status === `authorized`) {
                setDevice(null)
                setNotice(t(`signedInAs`, { login: answer.login }) + (answer.stored ? `` : t(`memoryOnly`)))
                setTick((n) => n + 1)
                return
              }
              setDevice(null)
              setError(answer.error || `authorization ` + answer.status)
            })
            .catch((failure) => {
              setDevice(null)
              setError(String((failure && failure.message) || failure))
            })
        }, wait)
        return () => clearTimeout(handle)
      }, [ device, authPoll ])

      const switchLang = () => {
        const next = dict === `ru` ? `en` : `ru`
        lang = next
        setDict(next)
        try {
          localStorage.setItem(LANG_KEY, next)
        } catch {
                    /* хранилище может быть недоступно; панель всё равно работает */
        }
      }

      const useToken = () => {
        const token = pat.trim()
        if (!token) return
        setBusy(`token`)
        setError(``)
        setNotice(``)
        post(AUTH_URL, { action: `token`, token })
          .then((answer) => {
            if (answer.error) {
              setError(answer.error)
              return
            }
            setPat(``)
            setNotice(t(`signedInAs`, { login: answer.login }) + (answer.stored ? `` : t(`memoryOnly`)))
            setTick((n) => n + 1)
          })
          .catch((failure) => setError(String((failure && failure.message) || failure)))
          .finally(() => setBusy(``))
      }

      const startDevice = () => {
        const clientId = clientIdInput.trim()
        if (!clientId) return
        setBusy(`device-start`)
        setError(``)
        setNotice(``)
        post(AUTH_URL, { action: `device-start`, clientId })
          .then((answer) => {
            if (answer.error) {
              setError(answer.error)
              return
            }
            setDevice({
              userCode: answer.userCode,
              verificationUri: answer.verificationUri,
              interval: Number(answer.interval) || 5,
            })
          })
          .catch((failure) => setError(String((failure && failure.message) || failure)))
          .finally(() => setBusy(``))
      }

      const signOut = () => {
        if (typeof confirm === `function` && !confirm(t(`signOutConfirm`))) return
        setBusy(`signout`)
        setError(``)
        setNotice(``)
        post(AUTH_URL, { action: `signout` })
          .then((answer) => {
            if (answer.error) {
              setError(answer.error)
              return
            }
            setDevice(null)
            setPat(``)
            setEditor(null)
            setPrForm(null)
            setView(`code`)
            setPath(``)
            setNotice(t(`signedOut`))
            setTick((n) => n + 1)
          })
          .catch((failure) => setError(String((failure && failure.message) || failure)))
          .finally(() => setBusy(``))
      }

      const chooseRepo = (value) => {
        setRepo(value)
        setPath(``)
        setRef(``)
        setEditor(null)
        setPrForm(null)
        setView(`code`)
        setError(``)
        setNotice(``)
        try {
          if (value) localStorage.setItem(STORE_KEY, value)
          else localStorage.removeItem(STORE_KEY)
        } catch {
                    /* хранилище может быть недоступно; панель всё равно работает */
        }
      }

      const run = (tool, args, okText) => {
        setBusy(tool)
        setError(``)
        setNotice(``)
        return post(ACTION_URL, { tool, args })
          .then((answer) => {
            setNotice(okText)
            setTick((n) => n + 1)
            return answer
          })
          .catch((failure) => {
            setError(String((failure && failure.message) || failure))
            return null
          })
          .finally(() => setBusy(``))
      }

            // −−−− вкладка кода −−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−

      const openEntry = (entry) => setPath(entry.path)

      const startEdit = (file) => {
        setEditor({ isNew: false, path: file.path, content: file.text || ``, message: t(`updatedFile`, { path: file.path }) })
      }

      const startNewFile = () => {
        setEditor({ isNew: true, path: path ? path + `/` : ``, content: ``, message: t(`newFileTitle`) })
      }

      const saveEditor = () => {
        if (!editor || !editor.path.trim() || !editor.message.trim()) return
        run(
          `github_upload_file`,
          {
            repo: data.repo || repo,
            path: editor.path.trim(),
            content: editor.content,
            message: editor.message.trim(),
            branch: currentBranch,
          },
          (editor.isNew ? t(`creatingFile`, { path: editor.path.trim() }) : t(`updatedFile`, { path: editor.path.trim() })),
        ).then((answer) => {
          if (!answer) return
          setEditor(null)
          setPath(editor.path.trim())
        })
      }

      const removeFile = (filePath) => {
        if (typeof confirm === `function` && !confirm(t(`deleteConfirm`, { path: filePath }))) return
        run(
          `github_delete_file`,
          { repo: data.repo || repo, path: filePath, message: t(`deleteMessage`, { path: filePath }), branch: currentBranch },
          t(`deletedFile`, { path: filePath }),
        ).then((answer) => {
          if (answer) setPath(parentOf(filePath))
        })
      }

      const createBranch = () => {
        const name = branchName.trim()
        if (!name) return
        run(
          `github_create_branch`,
          { repo: data.repo || repo, branch: name, from: currentBranch },
          t(`branchCreated`, { branch: name }),
        ).then((answer) => {
          if (!answer) return
          setBranchName(``)
          setRef(name)
        })
      }

      const uploadFiles = (fileList) => {
        const files = Array.from(fileList || []).filter(Boolean)
        if (!files.length) return
        const dir = data.path || path || ``
        setBusy(`upload`)
        setError(``)
        setNotice(``)
        Promise.all(
          files.map((file) =>
            file.size > 50 * 1024 * 1024
              ? Promise.reject(new Error(t(`uploadTooBig`, { name: file.name })))
              : readAsBase64(file)
                  .then((base64) => ({
                    path: (dir ? dir + `/` : ``) + file.name,
                    content: base64,
                    encoding: `base64`,
                  }))
                  .catch(() => Promise.reject(new Error(t(`uploadFailed`, { name: file.name })))),
          ),
        )
          .then((entries) =>
            post(ACTION_URL, {
              tool: `github_commit_files`,
              args: {
                repo: data.repo || repo,
                branch: currentBranch,
                message: `Upload ` + files.map((file) => file.name).join(`, `),
                files: entries,
              },
            }),
          )
          .then((answer) => {
            setNotice(t(`uploaded`, { count: files.length }))
            setTick((n) => n + 1)
            return answer
          })
          .catch((failure) => setError(String((failure && failure.message) || failure)))
          .finally(() => setBusy(``))
      }

            // −−−− pull request'ы и коммиты −−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−

      const openPull = (number) => {
        setSelectedPr(number)
        setView(`pull`)
      }

      const openCommit = (commit) => {
        setCommitSha(commit.sha)
        setView(`commit`)
      }

      const submitPull = () => {
        const form = prForm
        if (!form) return
        run(
          `github_create_pull`,
          {
            repo: data.repo || repo,
            title: form.title.trim(),
            head: form.head,
            base: form.base,
            body: form.body,
            draft: form.draft === true,
          },
          t(`prOpened`),
        ).then((answer) => {
          if (!answer) return
          setPrForm(null)
          setView(`pulls`)
        })
      }

      const submitRepo = () => {
        const form = repoForm
        if (!form) return
        run(
          `github_create_repo`,
          {
            name: form.name.trim(),
            private: form.private !== false,
            description: form.description,
            autoInit: true,
          },
          t(`repoReady`, { name: form.name.trim() }),
        ).then((answer) => {
          if (!answer) return
          setRepoForm(null)
          const created = answer.result && answer.result.fullName
          setTick((n) => n + 1)
          if (created) chooseRepo(created)
        })
      }

            // −−−− шапка и вкладки −−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−

      const tab = view === `pull` ? `pulls` : view === `commit` ? `commits` : view
      const crumbs = parts(data.path || path)
      const repoInfo = data.repoInfo || null

      return h(
        `div`,
        { className: `dgc-root` },
        h(
          `div`,
          { className: `dgc-head` },
          h(`div`, { className: `dgc-title` }, icon(16), t(`title`)),
          data.authenticated
            ? h(
                `span`,
                { className: `dgc-sub` },
                `@` + data.login + (data.scopes && data.scopes.length ? ` · ` + data.scopes.join(`, `) : ``),
              )
            : h(`span`, { className: `dgc-sub` }, t(`notSignedIn`)),
          h(`span`, { className: `dgc-spacer` }),
          h(
            `select`,
            { className: `dgc-select`, value: repo, onChange: (event) => chooseRepo(event.target.value) },
            [ h(`option`, { key: ``, value: `` }, t(`selectRepo`)) ].concat(
              repos.map((entry) =>
                h(
                  `option`,
                  { key: entry.fullName, value: entry.fullName },
                  entry.fullName + (entry.private ? ` (private)` : ``),
                ),
              ),
            ),
          ),
          h(
            `button`,
            {
              className: `dgc-btn`,
              onClick: () => setRepoForm(repoForm ? null : { name: ``, private: true, description: `` }),
            },
            repoForm ? t(`cancel`) : t(`newRepo`),
          ),
          data.authenticated
            ? h(
                `button`,
                { className: `dgc-btn`, onClick: signOut, disabled: busy === `signout` },
                busy === `signout` ? t(`signingOut`) : t(`signOut`),
              )
            : null,
          h(
            `button`,
            { className: `dgc-btn`, onClick: () => setTick((n) => n + 1), disabled: loading },
            loading ? t(`loading`) : t(`refresh`),
          ),
          h(`button`, { className: `dgc-btn`, onClick: switchLang, title: `language` }, dict === `ru` ? `EN` : `RU`),
        ),
        h(
          `div`,
          { className: `dgc-tabs` },
          [ [ `code`, `tabCode` ], [ `commits`, `tabCommits` ], [ `pulls`, `tabPulls` ] ].map((pair) =>
            h(
              `button`,
              {
                key: pair[0],
                className: `dgc-tab` + (tab === pair[0] ? ` on` : ``),
                onClick: () => {
                  setView(pair[0])
                  if (pair[0] !== `code`) setEditor(null)
                  if (pair[0] !== `pulls`) setPrForm(null)
                },
              },
              t(pair[1]),
            ),
          ),
        ),
        h(
          `div`,
          { className: `dgc-body` },
          !data.authenticated
            ? renderSignIn(data, {
                clientId: clientIdInput,
                setClientId: setClientIdInput,
                pat,
                setPat,
                device,
                busy,
                startDevice,
                useToken,
                cancelDevice: () => setDevice(null),
              })
            : null,
          data.authenticated && !data.repo
            ? h(
                `div`,
                null,
                repoForm
                  ? renderRepoCreate(repoForm, {
                      change: (patch) => setRepoForm({ ...repoForm, ...patch }),
                      create: submitRepo,
                      cancel: () => setRepoForm(null),
                      busy: busy === `github_create_repo`,
                    })
                  : h(`div`, { className: `dgc-empty` }, t(`pickRepo`)),
              )
            : null,
          repoForm && data.repo
            ? renderRepoCreate(repoForm, {
                change: (patch) => setRepoForm({ ...repoForm, ...patch }),
                create: submitRepo,
                cancel: () => setRepoForm(null),
                busy: busy === `github_create_repo`,
              })
            : null,
          error ? h(`div`, { className: `dgc-err` }, error) : null,
          notice ? h(`div`, { className: `dgc-ok` }, notice) : null,
          data.repo && repoInfo
            ? h(
                `div`,
                { className: `dgc-note`, style: { marginBottom: `10px` } },
                repoInfo.description || t(`noDescription`),
                ` · ★ ` + repoInfo.stars,
                ` · ` + repoInfo.forks,
                repoInfo.language ? ` · ` + repoInfo.language : ``,
                ` · ` + (repoInfo.private ? t(`private`) : t(`public`)),
              )
            : null,
          data.repo && tab === `code`
            ? h(
                `div`,
                null,
                h(
                  `div`,
                  { className: `dgc-bar` },
                  h(`span`, { className: `dgc-note` }, t(`branch`)),
                  h(
                    `select`,
                    {
                      className: `dgc-select`,
                      value: currentBranch,
                      onChange: (event) => {
                        setRef(event.target.value)
                        setPath(``)
                        setEditor(null)
                      },
                    },
                    (Array.isArray(data.branches) ? data.branches : []).map((branch) =>
                      h(`option`, { key: branch.name, value: branch.name }, branch.name),
                    ),
                  ),
                  h(`span`, { className: `dgc-spacer` }),
                  h(`input`, {
                    className: `dgc-input`,
                    placeholder: t(`newBranchPlaceholder`, { ref: currentBranch }),
                    value: branchName,
                    onChange: (event) => setBranchName(event.target.value),
                  }),
                  h(
                    `button`,
                    {
                      className: `dgc-btn`,
                      onClick: createBranch,
                      disabled: busy === `github_create_branch` || !branchName.trim(),
                    },
                    t(`createBranch`),
                  ),
                  h(`button`, { className: `dgc-btn`, onClick: startNewFile }, t(`newFile`)),
                  h(
                    `label`,
                    { className: `dgc-btn` },
                    busy === `upload` ? t(`saving`) : t(`uploadBinary`),
                    h(`input`, {
                      type: `file`,
                      multiple: true,
                      style: { display: `none` },
                      onChange: (event) => {
                        uploadFiles(event.target.files)
                        event.target.value = ``
                      },
                    }),
                  ),
                ),
                editor
                  ? renderEditor(editor, {
                      change: (patch) => setEditor({ ...editor, ...patch }),
                      save: saveEditor,
                      cancel: () => setEditor(null),
                      branch: currentBranch,
                      busy: busy === `github_upload_file`,
                    })
                  : h(
                      `div`,
                      null,
                      h(
                        `div`,
                        { className: `dgc-crumb` },
                        h(`button`, { key: `root`, onClick: () => setPath(``) }, (data.repo || ``).split(`/`)[1]),
                        crumbs.map((segment, index) =>
                          h(
                            `button`,
                            { key: segment + index, onClick: () => setPath(crumbs.slice(0, index + 1).join(`/`)) },
                            `/ ` + segment,
                          ),
                        ),
                      ),
                      data.file
                        ? renderFile(data, {
                            up: () => setPath(parentOf(data.file.path)),
                            edit: startEdit,
                            remove: removeFile,
                            history: (filePath) => {
                              setPath(filePath)
                              setView(`commits`)
                            },
                          })
                        : renderFileTable(data, { open: openEntry }),
                    ),
              )
            : null,
          data.repo && tab === `commits` && view !== `commit`
            ? h(
                `div`,
                null,
                h(
                  `div`,
                  { className: `dgc-bar` },
                  h(`span`, { className: `dgc-note` }, t(`ref`, { ref: currentBranch })),
                  data.path
                    ? h(`span`, { className: `dgc-pill` }, t(`filterPath`, { path: data.path }))
                    : h(`span`, { className: `dgc-note` }, t(`wholeTree`)),
                  h(`span`, { className: `dgc-spacer` }),
                  data.path ? h(`button`, { className: `dgc-btn`, onClick: () => setPath(``) }, t(`clearPath`)) : null,
                  h(
                    `a`,
                    {
                      className: `dgc-link`,
                      href: (repoInfo && repoInfo.htmlUrl ? repoInfo.htmlUrl : ``) + `/commits/` + currentBranch,
                      target: `_blank`,
                      rel: `noreferrer`,
                    },
                    t(`openOnGithub`),
                  ),
                ),
                renderCommits(data, { open: openCommit }),
              )
            : null,
          data.repo && view === `commit`
            ? renderCommitDetail(data, { back: () => setView(`commits`) })
            : null,
          data.repo && tab === `pulls` && view !== `pull`
            ? renderPulls(data, {
                state: data.state || prState,
                setState: (value) => setPrState(value),
                form: prForm,
                toggleForm: () =>
                  setPrForm(
                    prForm
                      ? null
                      : { title: ``, head: ``, base: data.defaultBranch || ``, body: ``, draft: false },
                  ),
                changeForm: (patch) => setPrForm({ ...prForm, ...patch }),
                create: submitPull,
                busy: busy === `github_create_pull`,
                open: openPull,
              })
            : null,
          data.repo && view === `pull`
            ? renderPullDetail(data, { back: () => setView(`pulls`) })
            : null,
        ),
      )
    }

    // −−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−
        // плагин
    // −−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−−

    function apply(ctx) {
      try {
        installStyles()
        try {
          const stored = localStorage.getItem(LANG_KEY) || ``
          if (stored === `ru` || stored === `en`) lang = stored
          else if (typeof navigator !== `undefined` && navigator.language && !/^ru/i.test(navigator.language)) lang = `en`
        } catch {
          lang = `ru`
        }
        if (!ctx || !ctx.slots) {
          console.error(`[dsh-github-connect] slots service is unavailable; panel not mounted`)
          return
        }
        ctx.slots.inject(`main`, () =>
          ctx.slots.register({ name: `main`, key: PLUGIN_ID }, (slotProps) => h(Panel, slotProps)),
        )
        ctx.slots.inject(`sidebar.panellist`, () =>
          ctx.slots.register(
            { name: `sidebar.panellist`, id: PLUGIN_ID, order: 40, label: () => `GitHub` },
            (props) => icon(props && typeof props.size === `number` ? props.size : 18),
          ),
        )
      } catch (failure) {
        console.error(`[dsh-github-connect] client activation failed:`, failure)
      }
    }

    exports.Panel = Panel
    exports.apply = apply
    exports.inject = [ `slots` ]
    exports.strings = STRINGS
        /**
         * Открыто только для офлайн-теста контракта: подсветка и отрисовка diff −
         * чистые функции, поэтому их можно проверить без браузера.
         */
    exports.internals = { t, tokenize, renderCode, renderPatch, langOf, GRAMMAR }
    return module.exports
  },
})
