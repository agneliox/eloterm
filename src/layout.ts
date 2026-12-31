// How the terminals of one tab share its space (RFC 0003): a tree whose leaves are panes (host sessions) and whose
// branches split their space in a row (side by side) or a column (one above the other), each child with a share of it.
// Pure functions only, so the window and the tests use the same rules.

export type Layout = { pane: string } | { dir: 'row' | 'column'; children: Layout[]; sizes: number[] }
export type Side = 'left' | 'right' | 'up' | 'down'
export type Rect = { x: number; y: number; w: number; h: number } // fractions of the tab's area
export type Sash = { path: number[]; index: number; dir: 'row' | 'column'; rect: Rect; node: Rect }

export const MAX_PANES = 8

const isPane = (node: Layout): node is { pane: string } => 'pane' in node
const axis = (side: Side) => (side === 'left' || side === 'right' ? 'row' : 'column')
const before = (side: Side) => side === 'left' || side === 'up'

export function leaves(node: Layout | null | undefined): string[] {
  if (!node) return []
  return isPane(node) ? [node.pane] : node.children.flatMap(leaves)
}

// The layout of a tab saved before layouts existed: its panes side by side.
export function fromPanes(panes: string[]): Layout | null {
  if (!panes.length) return null
  if (panes.length === 1) return { pane: panes[0] }
  return { dir: 'row', children: panes.map((pane) => ({ pane })), sizes: panes.map(() => 1 / panes.length) }
}

// Keeps only the panes in `keep` (all when it is not given), drops empty branches, lifts a branch with one child,
// folds a branch into a parent of the same direction, and makes the shares add up to 1.
export function normalize(node: Layout | null | undefined, keep?: Set<string>): Layout | null {
  if (!node) return null
  if (isPane(node)) return !keep || keep.has(node.pane) ? { pane: node.pane } : null
  const children: Layout[] = []
  const sizes: number[] = []
  node.children.forEach((child, i) => {
    const kept = normalize(child, keep)
    if (!kept) return
    const share = Number.isFinite(node.sizes?.[i]) && node.sizes[i] > 0 ? node.sizes[i] : 1 / node.children.length
    if (!isPane(kept) && kept.dir === node.dir) {
      kept.children.forEach((c, j) => { children.push(c); sizes.push(share * kept.sizes[j]) })
    } else {
      children.push(kept)
      sizes.push(share)
    }
  })
  if (!children.length) return null
  if (children.length === 1) return children[0]
  const total = sizes.reduce((a, b) => a + b, 0)
  return { dir: node.dir, children, sizes: sizes.map((s) => s / total) }
}

// Opens `added` next to `target`, on the given side; the target gives up half of its space.
export function split(node: Layout, target: string, added: string, side: Side): Layout {
  const place = (n: Layout): Layout => {
    if (isPane(n)) {
      if (n.pane !== target) return n
      const pair = before(side) ? [{ pane: added }, n] : [n, { pane: added }]
      return { dir: axis(side), children: pair, sizes: [0.5, 0.5] }
    }
    const at = n.children.findIndex((c) => isPane(c) && c.pane === target)
    if (at !== -1 && n.dir === axis(side)) {
      const children = [...n.children]
      const sizes = [...n.sizes]
      const half = sizes[at] / 2
      sizes[at] = half
      const index = before(side) ? at : at + 1
      children.splice(index, 0, { pane: added })
      sizes.splice(index, 0, half)
      return { dir: n.dir, children, sizes }
    }
    return { dir: n.dir, children: n.children.map(place), sizes: n.sizes }
  }
  return normalize(place(node)) as Layout
}

// Takes a pane out; its neighbours share its space.
export function remove(node: Layout | null, target: string): Layout | null {
  if (!node) return null
  return normalize(node, new Set(leaves(node).filter((p) => p !== target)))
}

// Puts another pane in a pane's place, with the same share of the space.
export function replace(node: Layout, target: string, pane: string): Layout {
  if (isPane(node)) return node.pane === target ? { pane } : node
  return { ...node, children: node.children.map((child) => replace(child, target, pane)) }
}

// Moves a pane to one edge of the tab, across its whole width or height.
export function moveToEdge(node: Layout, target: string, side: Side): Layout {
  const rest = remove(node, target)
  if (!rest) return node
  const moved: Layout = { pane: target }
  const dir = axis(side)
  if (!isPane(rest) && rest.dir === dir) {
    const share = 1 / (rest.children.length + 1)
    const sizes = rest.sizes.map((s) => s * (1 - share))
    return before(side)
      ? { dir, children: [moved, ...rest.children], sizes: [share, ...sizes] }
      : { dir, children: [...rest.children, moved], sizes: [...sizes, share] }
  }
  return { dir, children: before(side) ? [moved, rest] : [rest, moved], sizes: [0.5, 0.5] }
}

// Sets the shares of the branch at `path` (child indexes from the top).
export function resize(node: Layout, path: number[], sizes: number[]): Layout {
  if (isPane(node)) return node
  if (!path.length) return { ...node, sizes }
  const [head, ...tail] = path
  return { ...node, children: node.children.map((c, i) => (i === head ? resize(c, tail, sizes) : c)) }
}

export function branchAt(node: Layout, path: number[]): Layout | null {
  let current: Layout = node
  for (const i of path) {
    if (isPane(current) || !current.children[i]) return null
    current = current.children[i]
  }
  return current
}

// Where each pane and each divider goes, as fractions of the tab's area.
export function measure(node: Layout, rect: Rect = { x: 0, y: 0, w: 1, h: 1 }, path: number[] = []): { panes: Record<string, Rect>; sashes: Sash[] } {
  if (isPane(node)) return { panes: { [node.pane]: rect }, sashes: [] }
  const panes: Record<string, Rect> = {}
  const sashes: Sash[] = []
  let offset = 0
  node.children.forEach((child, i) => {
    const share = node.sizes[i]
    const r = node.dir === 'row'
      ? { x: rect.x + rect.w * offset, y: rect.y, w: rect.w * share, h: rect.h }
      : { x: rect.x, y: rect.y + rect.h * offset, w: rect.w, h: rect.h * share }
    const inner = measure(child, r, [...path, i])
    Object.assign(panes, inner.panes)
    sashes.push(...inner.sashes)
    offset += share
    if (i < node.children.length - 1) {
      sashes.push({
        path,
        index: i,
        dir: node.dir,
        node: rect,
        rect: node.dir === 'row' ? { x: rect.x + rect.w * offset, y: rect.y, w: 0, h: rect.h } : { x: rect.x, y: rect.y + rect.h * offset, w: rect.w, h: 0 },
      })
    }
  })
  return { panes, sashes }
}

// The same tree with panes named by their place in `panes`, for saved workspaces, and back.
export type SavedLayout = { pane: number } | { dir: 'row' | 'column'; children: SavedLayout[]; sizes: number[] }

export function toSaved(node: Layout, panes: string[]): SavedLayout {
  if (isPane(node)) return { pane: panes.indexOf(node.pane) }
  return { dir: node.dir, children: node.children.map((c) => toSaved(c, panes)), sizes: node.sizes }
}

export function fromSaved(node: SavedLayout | undefined, panes: string[]): Layout | null {
  const build = (n: SavedLayout): Layout | null => {
    if ('pane' in n) return panes[n.pane] ? { pane: panes[n.pane] } : null
    const children = n.children.map(build)
    if (children.some((c) => !c)) return null
    return { dir: n.dir, children: children as Layout[], sizes: n.sizes }
  }
  const built = node ? normalize(build(node)) : null
  // a saved layout that does not hold every pane exactly once is ignored
  if (!built || leaves(built).length !== panes.length || new Set(leaves(built)).size !== panes.length) return fromPanes(panes)
  return built
}
