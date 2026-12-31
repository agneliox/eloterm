// The split layout of a tab (RFC 0003): splitting on each side, moving a pane to an edge, closing, resizing, saving.
const test = require('node:test')
const assert = require('node:assert/strict')
const layout = require('../src/layout.ts')

const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≈ ${b}`)

test('splitting on each side puts the new pane there', () => {
  assert.deepEqual(layout.split({ pane: 'a' }, 'a', 'b', 'right'), { dir: 'row', children: [{ pane: 'a' }, { pane: 'b' }], sizes: [0.5, 0.5] })
  assert.deepEqual(layout.split({ pane: 'a' }, 'a', 'b', 'left'), { dir: 'row', children: [{ pane: 'b' }, { pane: 'a' }], sizes: [0.5, 0.5] })
  assert.deepEqual(layout.split({ pane: 'a' }, 'a', 'b', 'up'), { dir: 'column', children: [{ pane: 'b' }, { pane: 'a' }], sizes: [0.5, 0.5] })
  assert.deepEqual(layout.split({ pane: 'a' }, 'a', 'b', 'down'), { dir: 'column', children: [{ pane: 'a' }, { pane: 'b' }], sizes: [0.5, 0.5] })
})

test('a split in the same direction joins the row and halves only the target', () => {
  const row = layout.split(layout.split({ pane: 'a' }, 'a', 'b', 'right'), 'b', 'c', 'right')
  assert.deepEqual(layout.leaves(row), ['a', 'b', 'c'])
  assert.equal(row.dir, 'row')
  close(row.sizes[0], 0.5)
  close(row.sizes[1], 0.25)
  close(row.sizes[2], 0.25)
})

test('a split across the direction nests a column inside the row', () => {
  const t = layout.split(layout.split({ pane: 'a' }, 'a', 'b', 'right'), 'b', 'c', 'down')
  assert.deepEqual(t, { dir: 'row', children: [{ pane: 'a' }, { dir: 'column', children: [{ pane: 'b' }, { pane: 'c' }], sizes: [0.5, 0.5] }], sizes: [0.5, 0.5] })
})

test('closing a pane gives its space to the others and lifts a lone neighbour', () => {
  const t = layout.split(layout.split({ pane: 'a' }, 'a', 'b', 'right'), 'b', 'c', 'down')
  assert.deepEqual(layout.remove(t, 'c'), { dir: 'row', children: [{ pane: 'a' }, { pane: 'b' }], sizes: [0.5, 0.5] })
  assert.deepEqual(layout.remove(layout.remove(t, 'c'), 'b'), { pane: 'a' })
  assert.equal(layout.remove({ pane: 'a' }, 'a'), null)
})

test('moving a pane to an edge spans the whole tab', () => {
  const t = layout.split(layout.split({ pane: 'a' }, 'a', 'b', 'right'), 'b', 'c', 'down')
  const below = layout.moveToEdge(t, 'a', 'down')
  assert.equal(below.dir, 'column')
  // without a, the rest is the column b over c, so a joins it at the bottom, across the whole width
  assert.deepEqual(layout.leaves(below), ['b', 'c', 'a'])
  assert.deepEqual(below.children[2], { pane: 'a' })
  // a row is wrapped: the moved pane sits under all of it
  const under = layout.moveToEdge(layout.split({ pane: 'a' }, 'a', 'b', 'right'), 'a', 'down')
  assert.equal(under.dir, 'column')
  assert.deepEqual(under.children[0], { pane: 'b' })
  const wide = layout.moveToEdge(layout.split(layout.split({ pane: 'a' }, 'a', 'b', 'right'), 'b', 'c', 'right'), 'a', 'down')
  assert.deepEqual(wide.children[1], { pane: 'a' })
  assert.deepEqual(layout.leaves(wide.children[0]), ['b', 'c'])
  const left = layout.moveToEdge(t, 'c', 'left')
  assert.deepEqual(layout.leaves(left), ['c', 'a', 'b'])
  assert.equal(left.dir, 'row')
  close(left.sizes.reduce((x, y) => x + y, 0), 1)
  // a lone pane stays where it is
  assert.deepEqual(layout.moveToEdge({ pane: 'a' }, 'a', 'left'), { pane: 'a' })
})

test('measure tiles the tab without gaps and finds one divider between each pair', () => {
  const t = layout.split(layout.split({ pane: 'a' }, 'a', 'b', 'right'), 'b', 'c', 'down')
  const { panes, sashes } = layout.measure(t)
  assert.deepEqual(panes.a, { x: 0, y: 0, w: 0.5, h: 1 })
  assert.deepEqual(panes.b, { x: 0.5, y: 0, w: 0.5, h: 0.5 })
  assert.deepEqual(panes.c, { x: 0.5, y: 0.5, w: 0.5, h: 0.5 })
  const area = Object.values(panes).reduce((n, r) => n + r.w * r.h, 0)
  close(area, 1)
  assert.equal(sashes.length, 2)
  assert.deepEqual(sashes.map((s) => [s.dir, s.path.join('.'), s.index]), [['row', '', 0], ['column', '1', 0]])
})

test('resize changes only the branch it names', () => {
  const t = layout.split(layout.split({ pane: 'a' }, 'a', 'b', 'right'), 'b', 'c', 'down')
  const r = layout.resize(t, [1], [0.3, 0.7])
  assert.deepEqual(r.children[1].sizes, [0.3, 0.7])
  assert.deepEqual(r.sizes, [0.5, 0.5])
  assert.deepEqual(layout.branchAt(r, [1]).sizes, [0.3, 0.7])
})

test('restoring keeps only live panes; an old tab without a layout is a row', () => {
  const t = layout.split(layout.split({ pane: 'a' }, 'a', 'b', 'right'), 'b', 'c', 'down')
  assert.deepEqual(layout.normalize(t, new Set(['a', 'c'])), { dir: 'row', children: [{ pane: 'a' }, { pane: 'c' }], sizes: [0.5, 0.5] })
  assert.equal(layout.normalize(t, new Set()), null)
  assert.deepEqual(layout.fromPanes(['x', 'y']), { dir: 'row', children: [{ pane: 'x' }, { pane: 'y' }], sizes: [0.5, 0.5] })
})

test('a saved layout names panes by their place and comes back on new sessions', () => {
  const t = layout.split(layout.split({ pane: 'a' }, 'a', 'b', 'right'), 'b', 'c', 'down')
  const saved = layout.toSaved(t, ['a', 'b', 'c'])
  assert.deepEqual(saved, { dir: 'row', children: [{ pane: 0 }, { dir: 'column', children: [{ pane: 1 }, { pane: 2 }], sizes: [0.5, 0.5] }], sizes: [0.5, 0.5] })
  assert.deepEqual(layout.leaves(layout.fromSaved(saved, ['x', 'y', 'z'])), ['x', 'y', 'z'])
  // missing or broken layouts fall back to a row
  assert.deepEqual(layout.fromSaved(undefined, ['x', 'y']), layout.fromPanes(['x', 'y']))
  assert.deepEqual(layout.fromSaved({ dir: 'row', children: [{ pane: 0 }, { pane: 0 }], sizes: [0.5, 0.5] }, ['x', 'y']), layout.fromPanes(['x', 'y']))
})

test('a pane put in another\'s place keeps the split and its shares', () => {
  const tree = { dir: 'row', children: [{ pane: 'a' }, { dir: 'column', children: [{ pane: 'b' }, { pane: 'c' }], sizes: [0.3, 0.7] }], sizes: [0.4, 0.6] }
  const next = layout.replace(tree, 'c', 'new')
  assert.deepEqual(layout.leaves(next), ['a', 'b', 'new'])
  assert.deepEqual(next.children[1].sizes, [0.3, 0.7])
  assert.deepEqual(layout.leaves(tree), ['a', 'b', 'c'])
})
