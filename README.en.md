# dsh-github-connect

**English** | [Русский](README.md)

A **DeepSeek Harness** plugin: GitHub inside the app. Fifteen tools give the agent repositories,
branches, commits, pull requests and atomic multi-file commits, and a panel on the left rail shows the
same repository the way a person reads it: a directory tree, file view and editing, diffs, branch and
pull-request creation.

- Version: **0.5.1**
- Tested on: DSH Desktop **0.2.2-rc.5**, Windows
- Dependencies: none, and no build step: plain ESM using Node built-ins only
- Type: bundle with both a Host and a Client half
- License: MIT

## Install

### From a folder (for editing)

```powershell
dsh plugin --profile desktop add "C:\Users\<user>\.dsh\plugins\dsh-github-connect"
```

Or in the app: **Settings → Plugins → Add plugin** and pick the folder. The profile keeps a link to
the folder, so edits to `lib/index.js` and `lib/client.js` are picked up, but the folder must not be
moved or deleted.

### With the agent through plugin_manager

Pass the same absolute path to `install_bundle`. Installation adds the dependency and enables the
bundle in one step; after an edit, disable and enable the row.

### From git or from a tarball

```powershell
dsh plugin --profile desktop add "github:amvchillsad/dsh-github-connect#v0.5.1"

pnpm pack
dsh plugin --profile desktop add "dsh-github-connect-0.5.1.tgz"
```

A tag is cut on the commit whose `package.json` version matches the tag.

After installation the panel appears on the left rail as a GitHub icon. If it does not, reload the
page: client-half changes only arrive with a page reload.

## Signing in

The plugin asks for no token at install time. It uses what the host already has, in this order:

1. a token entered or obtained in the panel (kept in the process only);
2. the DSH credential store: `GITHUB_TOKEN`, `GH_TOKEN`, or the key named by `tokenEnv`;
3. environment variables with the same names;
4. `gh auth token`, when the GitHub CLI is installed.

When none of them yields a token, the panel shows a sign-in screen with two paths.

**OAuth device flow.** You need your own OAuth App: github.com/settings/applications/new → tick
**Enable Device Flow** → copy the Client ID into the panel. The **Sign in with GitHub** button then
shows an eight-character code, you enter it at `github.com/login/device`, and the panel picks up the
token by itself. Requested scopes: `repo read:user read:org workflow`. The long `device_code` secret
stays on the host; only the short code reaches the browser.

**Personal access token.** No OAuth App needed: paste a `ghp_…` or `github_pat_…` with `repo` and
`workflow` scopes. The token is checked against `GET /user` before it is stored, so a typo never
becomes the saved credential.

Either way the token lands in the DSH credential store (`ctx.credentials.set('GITHUB_TOKEN', …)`).
**Sign out** removes it from the store and switches off the background sources for the rest of the
process.

## What it does

| Group | Tools |
|---|---|
| Account and repositories | `github_status`, `github_list_repos`, `github_create_repo`, `github_repo_info` |
| Branches and commits | `github_list_branches`, `github_list_commits`, `github_create_branch`, `github_commit_files` |
| Files | `github_list_files`, `github_read_file`, `github_upload_file`, `github_delete_file` |
| Pull requests | `github_list_pulls`, `github_get_pull`, `github_create_pull` |

15 tools in total. Reads go through the REST API with no clone, so a repository can be browsed, read
and written on a machine that never ran `git clone`.

The panel (tabs **Code**, **Commits**, **Pull requests**):

- a repository switcher that remembers the choice between runs;
- branch picker, breadcrumbs, directory table, file view with syntax highlighting
  (js/ts, json, css, yaml, py, sh, the c family, html, markdown);
- editing and creating a file with a commit-message field, deletion with confirmation, `history`
  jumps to commits filtered by that path;
- uploading files, binaries included, into the current directory as one commit;
- a commit list and a **commit diff** (files, `+/-`, unified patch);
- a pull-request list by state `open`/`closed`/`all`, a PR card with the diff of every file,
  mergeability and body, and a PR creation form;
- repository creation right from the header;
- a **RU/EN** language switch: dictionaries with 90+ keys, the choice is remembered.

## Configuration

The `dsh-github-connect` row in `cordis.patch.yml`:

| Field | Default | Meaning |
|---|---|---|
| `repository` | none | default repository when a tool call omits `repo` |
| `tokenEnv` | none | first key the plugin tries in the credential store |
| `apiUrl` | `https://api.github.com` | API base, for GitHub Enterprise |
| `oauthClientId` | none | your OAuth App's Client ID for the device flow |
| `gitCredential` | `false` | also read a token from Git Credential Manager (see below) |

`gitCredential` is off on purpose: GCM on a machine with several stored accounts shows a GUI account
picker, and a background token lookup must not put a modal window on screen. When enabled, it makes one
attempt per process, with `credential.interactive=false` and `GCM_INTERACTIVE=never`.

## Storage and privacy

- The token is never stored by the plugin and never written to disk by it: it lives in the DSH
  credential store or in process memory. It never reaches the browser − the panel talks to the host
  through JSON routes.
- The OAuth client id is remembered in `<DSH_HOME>/storages/dsh-github-connect/auth.json`.
- The panel keeps only the selected repository name and the interface language in `localStorage`.
- No telemetry and no other traffic: only `api.github.com` (or your `apiUrl`) and `github.com` for the
  device flow.
- A 401 marks that token dead for the life of the process and retries with the next source, so a stale
  credential in the store cannot mask a working token behind it.

## Limits

- No issues, reviews, comments, merges, releases or notifications − deliberately, not by oversight.
- No cloning: everything goes through REST, which is slower than `git clone` on large repositories.
- The viewer cuts a file at 60,000 characters (marked `truncated`).
- `github_upload_file` uses the Contents API, whose limit is 1 MB per file. Binaries and larger files
  go through `github_commit_files` with `encoding: "base64"` − the blob API, up to 100 MB; the panel
  caps a single file at 50 MB.
- Repository metadata and the branch list are cached for 60 seconds, so the header may lag a foreign
  commit by up to a minute; `refresh` drops the cache.
- The tools are named `github_*` and therefore **collide with `dsh-plugin-github`**: two plugins with
  the same tool names cannot both be active, the second one will not activate.
- Sign out also silences the background token sources until the app restarts or a new sign-in happens.

## Development

```
package.json            manifest, exports, bundle and client declarations
cordis.patch.yml        the Host row insertion
lib/index.js            Host half: 15 tools, three POST routes, sign-in and tokens
lib/client.js           Client half: panel, highlighting, diffs, RU/EN dictionaries
locale/en.json          title and description for the plugin list
locale/ru.json          the same in Russian
docs/DETAIL.md          plugin page text (English, declared in locale/en.json)
docs/DETAIL.ru.md       the same in Russian, declared in locale/ru.json
icon.svg                icon (GitHub mark, octicons, MIT)
smoke.mjs               module contract and tool registration
verify-client.mjs       loader, slots, render, tokenizer, diff, dictionaries
verify-host.mjs         state, action and auth routes
verify-live.mjs         live run against the real API
```

The tests run on plain Node, without DSH and without Electron:

```powershell
node smoke.mjs
node verify-client.mjs
node verify-host.mjs

# live run: needs a token and any repository you can read
$env:TEST_GH_TOKEN = "<token>"
node verify-live.mjs owner/repo
```

A `cordis.patch.yml` edit is picked up by profile recomposition. Replacing `lib/index.js` or
`lib/client.js` in an installed copy needs a page reload, and with a folder install through `file:` it
needs a reinstall too, because pnpm copies the content. A `link:` spec keeps the profile on the source
folder, so edits are live.

Save `package.json` **without a BOM**: DSH validates the installed manifest and rejects it with
`Unexpected token '\uFEFF'`.

## License

MIT, see [LICENSE](LICENSE). The icon and the path inside it come from GitHub octicons, also MIT;
attribution is in LICENSE.
