# herdr-rich-preview

Browser-based **rich preview of the files an AI agent touched in your herdr session**: rendered markdown (with inline mermaid fences), mermaid `.mmd`, D2 diagrams, styled HTML (sandboxed iframe), SVG, images, and syntax-highlighted code. The file classification mirrors [Shuttle](https://github.com/)'s touched-file preview, so both UIs render the same file the same way.

herdr plugin panes are terminals, so true diagram/HTML rendering can't happen in a pane — this plugin instead runs a small read-only Bun server on the herdr host and opens the preview in your browser. Because the server runs where herdr runs, the **same code path works locally and over `herdr --remote` (SSH)**; only URL reachability differs.

## Requirements

- [Bun](https://bun.sh) on the herdr host
- Optional: [`d2`](https://d2lang.com) CLI on the herdr host for D2 rendering

## Install

```bash
herdr plugin install thanh-dong/herdr-rich-preview
```

Bind a key in `~/.config/herdr/config.toml`:

```toml
[[keys.command]]
key = "prefix+p"
type = "shell"
command = "herdr plugin action invoke open-preview --plugin herdr-rich-preview"
```

## Usage

- **`open-preview`** — starts (or reuses) the preview server and opens the browser on the focused pane's worktree. The sidebar lists the session's touched files (`git status` + merge-base diff) with live refresh; the open file re-renders when the agent writes to it.
- **`preview-file`** — link handler: Ctrl+click a `file://…​.md|.mmd|.d2|.html|.svg` URL in any pane to jump straight to that file's preview.
- **`stop-server`** — stops the background server.

### Pane mode (in-terminal preview)

For quick glances without leaving the terminal — or from SSH clients with no easy tunnel (mobile apps, etc.) — open the TUI pane:

```bash
herdr plugin pane open --plugin herdr-rich-preview --entrypoint preview-pane
```

It lists the session's touched files and renders each in-terminal, best-effort. In the list: `j`/`k` move, `enter` opens the file, `y` copies the browser URL, `r` refreshes, `q` quits. In a file: `j`/`k` scroll, `d`/`u` move half a page, `g`/`G` jump to the ends, `n`/`p` change file, `y` copies that file's URL, `esc` or `q` returns to the list. `refreshed` and `url copied to clipboard` print on their own line.

| Format | Renderer | Install |
|---|---|---|
| Markdown | `glow` (styled) | `brew install glow` |
| Mermaid `.mmd` | `mmdc` → SVG → `chafa` ANSI art | `npm i -g @mermaid-js/mermaid-cli; brew install chafa` |
| D2 | `d2` → SVG → `chafa` ANSI art | `brew install d2 chafa` |
| SVG / images | `chafa` ANSI art | `brew install chafa` |
| HTML | no terminal path — shows the browser URL | — |

Missing tools degrade to plain source with an install hint. Every view shows the full-fidelity browser URL for the same file, so the pane doubles as a launcher.

## SSH / `herdr --remote`

The plugin (and its server) run on the **remote** host; your browser is local. `open-preview` detects the SSH session, shows a notification with the URL, and opens the preview pane. The URL in that pane is clickable. Press `y` there to copy it to the client clipboard (herdr forwards the pane's OSC 52 write only while that machine is the active surface).

With the default bind (`127.0.0.1`), reach the server through a tunnel. The port is `7719` unless `config.json` changes it:

```bash
ssh -N -f -L 7719:127.0.0.1:7719 you@host
```

For tailnet or LAN access without a tunnel, set `bind` and `advertiseHost` in the plugin config dir (`herdr plugin config-dir herdr-rich-preview`):

```json
{
  "port": 7719,
  "bind": "0.0.0.0",
  "advertiseHost": "my-machine.tailnet.ts.net",
  "pane": {
    "placement": "zoomed"
  }
}
```

`pane` controls the pane `open-preview` opens over SSH. Omit it and the placement is `zoomed`: a real pane that fills the tab and restores the previous layout when it closes.

| Key | Values | Applies when |
|---|---|---|
| `placement` | `zoomed` (default), `split`, `popup`, `overlay`, `tab` | always |
| `direction` | `right` (default), `down` | `placement` is `split` |
| `width`, `height` | cells (`80`) or a percent (`"80%"`) | `placement` is `popup` |

```json
{ "pane": { "placement": "split", "direction": "down" } }
```

```json
{ "pane": { "placement": "popup", "width": "80%", "height": 30 } }
```

Every URL carries a per-install random token; the server is read-only and only serves worktrees you explicitly opened.

## Development

```bash
herdr plugin link /path/to/herdr-rich-preview
bun test
```
