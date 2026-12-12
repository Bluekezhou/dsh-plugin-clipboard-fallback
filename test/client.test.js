import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'

const source = await readFile(new URL('../client.js', import.meta.url), 'utf8')

/**
 * Load the Client module into a page whose browser exposes `clipboard` as `navigator.clipboard`.
 * @param options - `clipboard` is what the page exposes; `copyResult` is what its copy command
 *   returns, or `throws`; `sealed` forbids adding properties to `navigator`.
 * @returns the page, the textareas it created, its console warnings, and an `apply` that runs the
 *   plugin and returns its undo.
 */
function page({ clipboard, copyResult = true, sealed = false } = {}) {
  const calls = { commands: [], focused: [], removed: 0 }
  const fields = []
  const warnings = []
  const document = {
    body: { append() {} },
    activeElement: null,
    createElement(tag) {
      assert.equal(tag, 'textarea')
      const field = {
        value: '', style: {}, tabIndex: 0, attributes: {},
        setAttribute(name, value) { this.attributes[name] = value },
        focus() { calls.focused.push(field); document.activeElement = field },
        select() { field.selected = true },
        setSelectionRange(start, end) { field.range = [start, end] },
        remove() {
          calls.removed++
          if (document.activeElement === field) document.activeElement = document.body
        },
      }
      fields.push(field)
      return field
    },
    execCommand(command) {
      calls.commands.push(command)
      if (copyResult === 'throws') throw new Error('denied')
      return copyResult
    },
  }
  // As in a browser, the page exposes `clipboard` on Navigator's prototype, never as an own property.
  const Navigator = clipboard === undefined ? Object.create(null) : { clipboard }
  const navigator = Object.create(Navigator)
  if (sealed) Object.preventExtensions(navigator)
  let registered
  vm.runInNewContext(source, {
    window: { __ModuleLoader__: { load(row) { registered = row } } },
    navigator, document, DOMException,
    console: { warn(...args) { warnings.push(args) } },
  }, { filename: 'client.js' })
  const plugin = registered.factory()
  const apply = () => {
    const undo = []
    plugin.apply({ effect(execute) { const dispose = execute(); if (typeof dispose === 'function') undo.push(dispose) } })
    return () => { for (const dispose of undo.splice(0)) dispose() }
  }
  return { calls, fields, warnings, document, navigator, apply }
}

test('leaves a native Clipboard API alone', () => {
  const native = { writeText: async () => {} }
  const { navigator, apply, calls } = page({ clipboard: native })
  apply()
  assert.equal(navigator.clipboard, native)
  assert.equal(Object.hasOwn(navigator, 'clipboard'), false)
  assert.deepEqual(calls.commands, [])
})

test('lends writeText where the browser withheld the API', async () => {
  const { calls, fields, navigator, apply } = page()
  assert.equal(navigator.clipboard, undefined)
  apply()
  assert.equal(typeof navigator.clipboard?.writeText, 'function')
  const written = navigator.clipboard.writeText('/home/me/a b.md')
  // The copy runs inside the call, while the browser still sees the click that asked for it.
  assert.deepEqual(calls.commands, ['copy'])
  await written
  assert.equal(fields.length, 1)
  assert.equal(calls.removed, 1)
  assert.deepEqual(calls.focused, fields)
})

test('keeps the other methods of a partial object', () => {
  const partial = { read: () => 'kept' }
  const { navigator, apply } = page({ clipboard: partial })
  apply()
  assert.equal(typeof navigator.clipboard.writeText, 'function')
  assert.equal(navigator.clipboard.read(), 'kept')
})

test('writes the given text through a read-only hidden textarea', async () => {
  const { fields, navigator, apply } = page()
  apply()
  await navigator.clipboard.writeText('/a/b')
  const [field] = fields
  assert.equal(field.value, '/a/b')
  assert.equal(field.attributes.readonly, '')
  assert.equal(field.tabIndex, -1)
  assert.match(field.style.cssText, /position:fixed/)
  assert.match(field.style.cssText, /opacity:0/)
  assert.equal(field.selected, true)
  assert.deepEqual(field.range, [0, 4])
})

test('offers no way to read the clipboard', () => {
  const { navigator, apply } = page()
  apply()
  assert.equal('readText' in navigator.clipboard, false)
})

test('reports a refusal the way the native API does', async () => {
  for (const copyResult of [false, 'throws']) {
    const { navigator, apply } = page({ copyResult })
    apply()
    await assert.rejects(navigator.clipboard.writeText('x'), { name: 'NotAllowedError' })
  }
})

test('returns focus to the element that had it', async () => {
  const { document, navigator, apply } = page()
  let refocused = 0
  const active = { focus() { refocused++; document.activeElement = active } }
  document.activeElement = active
  apply()
  await navigator.clipboard.writeText('x')
  assert.equal(refocused, 1)
  assert.equal(document.activeElement, active)
})

test('leaves focus on the body when nothing else was focused', async () => {
  const { calls, fields, document, navigator, apply } = page()
  document.activeElement = document.body
  apply()
  await navigator.clipboard.writeText('x')
  assert.deepEqual(calls.focused, fields)
  assert.equal(document.activeElement, document.body)
})

test('reports a page it could not patch and leaves it alone', async () => {
  const { calls, fields, warnings, navigator, apply } = page({ sealed: true })
  apply()
  assert.equal(navigator.clipboard, undefined)
  assert.equal(warnings.length, 1)
  assert.match(warnings[0][0], /could not provide navigator\.clipboard\.writeText$/)
  assert.deepEqual(calls.commands, [])
  assert.equal(fields.length, 0)
})

test('undoes only the patch it made', () => {
  const kept = page()
  const undo = kept.apply()
  assert.equal(typeof kept.navigator.clipboard?.writeText, 'function')
  undo()
  assert.equal(kept.navigator.clipboard, undefined)
  assert.equal(Object.hasOwn(kept.navigator, 'clipboard'), false)

  const replaced = page()
  const undoReplaced = replaced.apply()
  const other = { writeText: async () => {} }
  replaced.navigator.clipboard = other
  undoReplaced()
  assert.equal(replaced.navigator.clipboard, other)
})

test('restores form selection and direction after refocusing on both success and refusal', async () => {
  for (const copyResult of [true, false, 'throws']) {
    const { document, navigator, apply } = page({ copyResult })
    const restored = []
    document.activeElement = {
      selectionStart: 2, selectionEnd: 7, selectionDirection: 'backward',
      focus() { this.selectionStart = 0; restored.push('focus') },
      setSelectionRange(...args) { restored.push(...args) },
    }
    apply()
    const copy = navigator.clipboard.writeText('text')
    if (copyResult === true) await copy
    else await assert.rejects(copy, { name: 'NotAllowedError' })
    assert.deepEqual(restored, ['focus', 2, 7, 'backward'])
  }
})

test('captures anchor and focus before the temporary field changes document selection', async () => {
  const { document, navigator, apply } = page()
  const node = { isConnected: true }, restored = []
  const selection = {
    rangeCount: 1, anchorNode: node, anchorOffset: 8, focusNode: node, focusOffset: 2,
    getRangeAt: () => ({ cloneRange: () => ({ commonAncestorContainer: node }) }),
    setBaseAndExtent(...args) { restored.push(...args) },
  }
  document.getSelection = () => selection
  document.execCommand = () => { selection.focusOffset = 0; return true }
  apply(); await navigator.clipboard.writeText('text')
  assert.deepEqual(restored, [node, 8, node, 2])
})

test('restores cloned ranges, tolerates unavailable selection and failing focus', async () => {
  const { document, navigator, apply } = page()
  const restored = [], ranges = [1, 2].map(id => ({ id, commonAncestorContainer: { isConnected: true } }))
  document.getSelection = () => ({
    rangeCount: 2, getRangeAt: i => ({ cloneRange: () => ranges[i] }),
    removeAllRanges: () => restored.push('clear'), addRange: range => restored.push(range.id),
  })
  apply(); await navigator.clipboard.writeText('text')
  assert.deepEqual(restored, ['clear', 1, 2])
  document.getSelection = () => { throw Error('restricted') }
  document.activeElement = { focus() { throw Error('disposed') } }
  await navigator.clipboard.writeText('text')
})
