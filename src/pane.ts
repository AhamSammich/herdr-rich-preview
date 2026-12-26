// Pane mode: an in-terminal approximation of the rich preview, for quick glances
// without leaving herdr (and for clients like Termius with no local tunnel).
//
// Fidelity is bounded by terminal graphics: markdown renders via glow, mermaid/D2
// render to SVG (mmdc / d2) and display via chafa as ANSI art, images via chafa.
// Styled HTML has no terminal path — the pane points to the browser URL instead.
//
// Usage: interactive TUI by default; `--render <file>` prints one file and exits.

import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { inferPreviewRenderer } from "./preview-renderer"
import { loadConfig, loadToken, readContext, resolveRoot, stateDir } from "./context"
import { touchedFiles } from "./git"

const ctx = readContext()
const root = resolveRoot(ctx)
const config = loadConfig()
const token = loadToken()

const cols = () => process.stdout.columns ?? 80
const rows = () => process.stdout.rows ?? 24

// Herdr spawns pane processes without the user's shell profile, so Homebrew
// and npm-global bins are often missing from PATH. Extend it explicitly.
const EXTRA_PATHS = ["/opt/homebrew/bin", "/usr/local/bin", `${process.env.HOME}/.bun/bin`, `${process.env.HOME}/.local/bin`]
const PATH = [...new Set([...(process.env.PATH ?? "").split(":"), ...EXTRA_PATHS])].join(":")

const has = (tool: string) => Bun.which(tool, { PATH }) !== null

function run(cmd: string[], stdin?: string): { ok: boolean; out: string; err: string } {
  try {
    const proc = Bun.spawnSync(cmd, {
      env: { ...process.env, PATH },
      ...(stdin ? { stdin: Buffer.from(stdin) } : {}),
    })
    return { ok: proc.exitCode === 0, out: proc.stdout.toString(), err: proc.stderr.toString() }
  } catch {
    return { ok: false, out: "", err: `${cmd[0]} not installed` }
  }
}

function chafa(file: string): string {
  const res = run(["chafa", `--size=${cols() - 2}x${rows() - 6}`, file])
  return res.ok ? res.out : `(chafa failed: ${res.err.trim()})`
}

/** Render SVG markup through chafa via a temp file. */
function chafaSvg(svg: string): string {
  const tmp = join(stateDir(), "pane-render.svg")
  writeFileSync(tmp, svg)
  const out = chafa(tmp)
  rmSync(tmp, { force: true })
  return out
}

function plain(content: string, note?: string): string {
  const head = content.split("\n").slice(0, rows() * 3).join("\n")
  return (note ? `${note}\n\n` : "") + head
}

function browserHint(file?: string): string {
  const query = `t=${token}&root=${encodeURIComponent(root)}${file ? `&file=${encodeURIComponent(file)}` : ""}`
  const host = config.bind !== "127.0.0.1" && config.advertiseHost ? config.advertiseHost : "127.0.0.1"
  return `http://${host}:${config.port}/?${query}`
}

export function renderFile(relPath: string): string {
  const abs = resolve(root, relPath)
  if (!existsSync(abs)) return `not found: ${relPath}`
  const renderer = inferPreviewRenderer(relPath)

  if (renderer.kind === "image") return chafa(abs)

  const content = readFileSync(abs, "utf8")

  if (renderer.kind === "markdown") {
    if (has("glow")) {
      const res = run(["glow", "-s", "auto", "-w", String(Math.min(cols() - 2, 110)), abs])
      if (res.ok) return res.out
    }
    return plain(content, "(install `glow` for styled markdown)")
  }

  if (renderer.kind === "embed") {
    if (renderer.format === "svg") return chafaSvg(content)
    if (renderer.format === "d2") {
      if (has("d2")) {
        const res = run(["d2", "-", "-"], content)
        if (res.ok) return chafaSvg(res.out)
        return plain(content, `(d2 failed: ${res.err.trim().split("\n")[0]})`)
      }
      return plain(content, "(install `d2` to render this diagram)")
    }
    if (renderer.format === "mermaid") {
      if (has("mmdc")) {
        const tmpIn = join(stateDir(), "pane-render.mmd")
        const tmpOut = join(stateDir(), "pane-render-mmd.svg")
        writeFileSync(tmpIn, content)
        const res = run(["mmdc", "-i", tmpIn, "-o", tmpOut, "--quiet"])
        const out = res.ok && existsSync(tmpOut) ? chafa(tmpOut) : plain(content, `(mmdc failed)`)
        rmSync(tmpIn, { force: true })
        rmSync(tmpOut, { force: true })
        return out
      }
      return plain(content, "(install mermaid-cli `mmdc` to render this diagram)")
    }
    // html: no terminal rendering path.
    return plain(content, `(HTML has no terminal preview — open ${browserHint(relPath)})`)
  }

  if (renderer.kind === "unsupported") return "(no preview for this file type)"
  return plain(content)
}

// ---------- TUI ----------

const ESC = "\x1b"
const clear = () => process.stdout.write(`${ESC}[2J${ESC}[H`)
const dim = (s: string) => `${ESC}[2m${s}${ESC}[0m`
const bold = (s: string) => `${ESC}[1m${s}${ESC}[0m`
const invert = (s: string) => `${ESC}[7m${s}${ESC}[0m`

// OSC 52: terminal clipboard escape. Works through SSH and herdr's remote
// machine view — the URL lands on the *client* machine's clipboard, which a
// popup pane can't reach with mouse selection.
function copyToClipboard(text: string) {
  process.stdout.write(`${ESC}]52;c;${Buffer.from(text).toString("base64")}\x07`)
}

// Rendered-preview cache: renderFile shells out to glow/chafa, so a file is
// rendered once and scrolled by slicing lines.
let renderCacheKey = ""
let renderCacheLines: string[] = []
function fileLines(path: string): string[] {
  if (renderCacheKey !== path) {
    renderCacheLines = renderFile(path).split("\n")
    renderCacheKey = path
  }
  return renderCacheLines
}
const fileViewHeight = () => Math.max(rows() - 7, 1)

function drawList(files: { path: string; status: string }[], selected: number, note = "") {
  clear()
  console.log(bold(` Rich Preview — ${root.split("/").pop()}`))
  console.log(dim(` browser: ${browserHint()}`))
  console.log()
  if (!files.length) console.log(dim("  no files touched in this session yet"))
  const visible = files.slice(0, rows() - 8)
  visible.forEach((f, i) => {
    const line = ` ${f.status[0]} ${f.path}`
    console.log(i === selected ? invert(line) : line)
  })
  if (note) {
    console.log()
    console.log(dim(` ${note}`))
  }
  console.log()
  console.log(dim(" j/k move · enter preview · y copy url · r refresh · q quit"))
}

function drawFile(files: { path: string; status: string }[], index: number, scroll = 0, note = "") {
  clear()
  const f = files[index]
  console.log(bold(` ${f.path}`) + dim(`  (${index + 1}/${files.length})`))
  console.log(dim(` browser: ${browserHint(f.path)}`))
  if (note) {
    console.log()
    console.log(dim(` ${note}`))
  }
  console.log()
  const lines = fileLines(f.path)
  const view = fileViewHeight()
  const max = Math.max(lines.length - view, 0)
  const top = Math.min(Math.max(scroll, 0), max)
  for (const line of lines.slice(top, top + view)) console.log(line)
  console.log()
  console.log(dim(" j/k scroll · d/u half · g/G ends · n/p file · y copy url · esc/q back"))
  return top
}

async function tui() {
  let files = touchedFiles(root)
  let selected = 0
  let mode: "list" | "file" = "list"
  let scroll = 0
  let note = ""

  const maxScroll = () => {
    if (!files.length) return 0
    return Math.max(fileLines(files[selected].path).length - fileViewHeight(), 0)
  }
  const halfPage = () => Math.max(Math.floor(fileViewHeight() / 2), 1)

  process.stdin.setRawMode?.(true)
  process.stdin.resume()
  drawList(files, selected)

  for await (const chunk of process.stdin) {
    const key = chunk.toString()
    if (mode === "list") {
      if (key === "q" || key === "\x03") break
      if (key === "r") { files = touchedFiles(root); note = "refreshed" }
      if (key === "y") { copyToClipboard(browserHint()); note = "url copied to clipboard" }
      if ((key === "j" || key === `${ESC}[B`) && selected < files.length - 1) selected++
      if ((key === "k" || key === `${ESC}[A`) && selected > 0) selected--
      if (key === "\r" && files.length) { mode = "file"; scroll = 0; note = "" }
      drawList(files, selected, note)
      note = ""
    } else {
      if (key === "q" || key === ESC || key === "\x03") { mode = "list"; scroll = 0 }
      else if (key === "n" && selected < files.length - 1) { selected++; scroll = 0 }
      else if (key === "p" && selected > 0) { selected--; scroll = 0 }
      else if (key === "j" || key === `${ESC}[B`) scroll = Math.min(scroll + 1, maxScroll())
      else if (key === "k" || key === `${ESC}[A`) scroll = Math.max(scroll - 1, 0)
      else if (key === "d" || key === "\x04") scroll = Math.min(scroll + halfPage(), maxScroll())
      else if (key === "u" || key === "\x15") scroll = Math.max(scroll - halfPage(), 0)
      else if (key === "g") scroll = 0
      else if (key === "G") scroll = maxScroll()
      else if (key === "r") { renderCacheKey = ""; files = touchedFiles(root); scroll = 0 }
      else if (key === "y") { copyToClipboard(browserHint(files[selected]?.path)); note = "url copied to clipboard" }
      if (mode === "file") drawFile(files, selected, scroll, note)
      else drawList(files, selected, note)
      note = ""
    }
  }
  clear()
  process.exit(0)
}

if (import.meta.main) {
  const renderArg = process.argv.indexOf("--render")
  if (renderArg !== -1) {
    console.log(renderFile(process.argv[renderArg + 1] ?? ""))
  } else {
    await tui()
  }
}
