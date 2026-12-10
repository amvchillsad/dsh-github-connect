// Тест контракта браузерной половины, запускается вне DSH:
//   node verify-client.mjs
//
// Подменяет `window.__ModuleLoader__`, минимальный `react` и сервис слотов,
// затем проверяет: бандл регистрируется под нужным id, фабрика просит только
// react, apply() регистрирует запись панелиста и главную панель,
// а оба компонента рендерят дерево без исключений.
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const entry = pathToFileURL(join(here, 'lib/client.js')).href

const loaded = []
globalThis.window = { __ModuleLoader__: { load: (row) => loaded.push(row) } }
globalThis.localStorage = {
  getItem: () => null,
  setItem: () => {},
  removeItem: () => {},
}

const React = {
  createElement: (type, props, ...children) => ({
    type,
    props: { ...(props || {}), ...(children.length ? { children: children.length === 1 ? children[0] : children } : {}) },
  }),
  useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
  useEffect: () => {},
  Fragment: `fragment`,
}

await import(entry)

if (loaded.length !== 1) throw new Error(`expected exactly one module registration, got ${loaded.length}`)
const row = loaded[0]
if (row.id !== `dsh-github-connect`) throw new Error(`wrong id: ${row.id}`)

const requested = []
const exports_ = row.factory((name) => {
  requested.push(name)
  if (name === `react`) return React
  throw new Error(`unexpected require(${name}) − the bundle must be self-contained`)
})

for (const name of [`apply`]) {
  if (typeof exports_[name] !== `function`) throw new Error(`missing export ${name}`)
}
if (!Array.isArray(exports_.inject) || !exports_.inject.includes(`slots`)) {
  throw new Error(`exports.inject must contain "slots"`)
}

const injected = []
const registered = []
const ctx = {
  slots: {
    inject: (name, factory) => {
      injected.push(name)
      factory()
    },
    register: (options, component) => {
      registered.push({ options, component })
      return () => {}
    },
  },
}

exports_.apply(ctx)

console.log('id        :', row.id)
console.log('requires  :', requested.join(', ') || '(none)')
console.log('inject    :', exports_.inject.join(', '))
console.log('injected  :', injected.join(', '))
console.log('registered:', registered.map((entry) => `${entry.options.name}${entry.options.key ? ':' + entry.options.key : ''}${entry.options.id ? ':' + entry.options.id : ''}`).join(' | '))

if (!injected.includes(`main`)) throw new Error('main slot was not injected')
if (!injected.includes(`sidebar.panellist`)) throw new Error('sidebar.panellist was not injected')

const panellist = registered.find((entry) => entry.options.name === `sidebar.panellist`)
if (!panellist) throw new Error('no sidebar.panellist registration')
if (panellist.options.id !== `dsh-github-connect`) throw new Error('panellist id must equal the plugin id')
const iconTree = panellist.component({ size: 20 })
if (!iconTree || iconTree.type !== `svg`) throw new Error('panellist entry must render an svg')

const main = registered.find((entry) => entry.options.name === `main`)
if (!main) throw new Error('no main registration')
if (main.options.key !== `dsh-github-connect`) throw new Error('main key must equal the plugin id')

// h(Panel, props) −> { type: Panel, props }; вызываем тело компонента с заглушками хуков.
const wrapper = main.component({})
const tree = wrapper.type(wrapper.props)
if (!tree || tree.type !== `div`) throw new Error('panel did not render a root element')
if (tree.props.className !== `dgc-root`) throw new Error(`unexpected root class: ${tree.props.className}`)

console.log('icon      : svg', iconTree.props.width + 'x' + iconTree.props.height)
console.log('panel     : rendered root with', Array.isArray(tree.props.children) ? tree.props.children.length : 1, 'children')

// −−−− подсветка и отрисовка diff (чистые функции) −−−−−−−−−−−−−−−−−−−−−

const { tokenize, renderCode, renderPatch, langOf, t, GRAMMAR } = exports_.internals

if (langOf(`src/app.ts`) !== `ts`) throw new Error('langOf must detect ts')
if (langOf(`README.md`) !== `md`) throw new Error('langOf must detect md')
if (langOf(`noext`) !== ``) throw new Error('langOf must return empty for unknown files')

const tokens = tokenize(`const x = "y" // tail\nreturn 42`, GRAMMAR.js)
const kinds = tokens.map((token) => `${token.c}:${token.v}`)
console.log('tokens    :', kinds.join(' | '))
for (const expected of [`kw:const`, `str:"y"`, `com:// tail`, `kw:return`, `num:42`]) {
  if (!kinds.includes(expected)) throw new Error(`tokenizer missed ${expected}`)
}

const code = renderCode(`const a = 1`, `x.js`)
if (!code || code.type !== `pre`) throw new Error('renderCode must return a pre')

const patch = renderPatch(`@@ -1 +1 @@\n-old\n+new\n context`)
const rows = patch.props.children
if (rows.length !== 4) throw new Error(`diff must keep every line, got ${rows.length}`)
const classes = rows.map((row) => row.props.className)
console.log('diff      :', classes.join(`, `))
for (const expected of [`dgc-diffline hunk`, `dgc-diffline del`, `dgc-diffline add`]) {
  if (!classes.includes(expected)) throw new Error(`diff lost ${expected}`)
}
if (renderPatch(``).props.className !== `dgc-note`) throw new Error('empty patch must say so')

const ru = t(`refresh`)
console.log('i18n      :', ru, `/`, exports_.strings.en.refresh)
if (!ru || ru === `refresh`) throw new Error('Russian refresh label missing')

console.log('OK')
