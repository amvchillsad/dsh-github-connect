GitHub inside DeepSeek Harness: fifteen agent tools and a panel on the left rail.

## Finding it

The panel is the GitHub icon on the left rail. The same capability is available to the agent as
`github_*` tools, so a request can be answered from chat without opening the panel.

## Signing in

The plugin uses the token the host already has: the panel's own sign-in, the DSH credential store
(`GITHUB_TOKEN`), the environment, or `gh auth token`. If none is present, the panel shows a sign-in
screen with two paths: an OAuth device flow with your own OAuth App Client ID, or a personal access
token with `repo` and `workflow` scopes. Either way the token lands in the DSH credential store; the
plugin itself writes no copy to disk, and the browser never receives it.

## What the panel shows

Three tabs. **Code**: branch picker, directory table, file view with syntax highlighting, editing and
creating files, deletion, upload of files and binaries, and a jump to the history of one path.
**Commits**: the last 30 commits of the chosen ref and a commit diff with patches. **Pull requests**:
a list by state, a card with the diff of every changed file, and a creation form. The header switches
repository, creates one, signs out, and switches the interface language between Russian and English.

## Privacy

Only `api.github.com` (or the configured `apiUrl`) and `github.com` for the device flow. No telemetry.
The selected repository and the interface language are kept in `localStorage`; the OAuth client id is
kept in the DSH storage directory.

## Limits

No issues, reviews, comments, merges or releases. No cloning: everything goes through REST, which is
slower than `git clone` on large repositories. The file viewer cuts at 60,000 characters. The tools
are named `github_*` and collide with `dsh-plugin-github`, so the two plugins cannot both be active.

The full documentation, installation options and configuration fields are in the repository README:
github.com/amvchillsad/dsh-github-connect
