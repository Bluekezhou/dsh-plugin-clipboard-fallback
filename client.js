/**
 * Client half of the bundle. A page served over plain HTTP on a LAN address is not a secure
 * context, so the browser withholds the Async Clipboard API and `navigator.clipboard` is
 * undefined; a direct `navigator.clipboard.writeText` call then throws. DSH's `writeClipboard`
 * helper falls back to `document.execCommand('copy')` in that case, but the file panel's
 * Copy path and Copy link menu items call the API directly. This module lends every such caller
 * the same fallback and leaves a native Clipboard API untouched.
 */
window.__ModuleLoader__.load({ id: 'dsh-plugin-clipboard-fallback', factory() {
  /** @param value - what the page exposes as `navigator.clipboard`. @returns whether it can already write text. */
  const writable = value => value !== null && typeof value === 'object' && typeof value.writeText === 'function'

  /** The refusal the native API reports when a document is not allowed to write. */
  function notAllowed() {
    const message = 'Clipboard write is not allowed in this context.'
    return typeof DOMException === 'function' ? new DOMException(message, 'NotAllowedError') : new Error(message)
  }

  // A form field's selection is independent of document.getSelection(). Save it before
  // moving focus; a live Selection object alone would follow the temporary textarea.
  function saveSelection(active) {
    try {
      if (typeof active?.selectionStart === 'number' && typeof active.setSelectionRange === 'function') {
        const { selectionStart, selectionEnd, selectionDirection } = active
        return () => active.setSelectionRange(selectionStart, selectionEnd, selectionDirection)
      }
      const selection = document.getSelection?.()
      if (!selection) return
      const ranges = Array.from({ length: selection.rangeCount }, (_, i) => selection.getRangeAt(i).cloneRange())
      const { anchorNode, anchorOffset, focusNode, focusOffset } = selection
      return () => {
        if (ranges.length === 1 && selection.setBaseAndExtent && anchorNode?.isConnected && focusNode?.isConnected) {
          try {
            selection.setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset)
            return
          } catch { /* The original offsets may no longer exist; use the live cloned range. */ }
        }
        selection.removeAllRanges()
        for (const range of ranges) if (range.commonAncestorContainer.isConnected) selection.addRange(range)
      }
    } catch { /* A missing or restricted selection API must not prevent copying. */ }
  }

  /**
   * Copy text through a hidden textarea, as pages did before the Async Clipboard API. The copy
   * runs synchronously so the browser still sees the click or key that asked for it.
   * @param text - text for the system clipboard.
   * @returns whether the browser accepted the copy.
   */
  function copyByTextarea(text) {
    const field = document.createElement('textarea')
    field.value = text
    field.setAttribute('readonly', '')
    field.tabIndex = -1
    field.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;padding:0;border:0;opacity:0;pointer-events:none'
    const active = document.activeElement
    const restore = saveSelection(active)
    const refocus = active !== null && active !== document.body && typeof active.focus === 'function' ? active : undefined
    document.body.append(field)
    try {
      field.focus({ preventScroll: true })
      field.select()
      field.setSelectionRange(0, field.value.length)
      return document.execCommand('copy') === true
    } catch (_error) {
      return false
    } finally {
      field.remove()
      // Copy handlers may have unmounted the editor. Restoration is best effort and
      // must not change a successful copy into a rejected promise (or mask a refusal).
      if (refocus?.isConnected !== false) {
        try { refocus?.focus({ preventScroll: true }) } catch {}
        try { restore?.() } catch {}
      }
    }
  }

  /**
   * Lend `navigator.clipboard.writeText` its fallback where the browser withheld the API.
   * @returns the undo, or nothing to undo when the page can already write or refuses the patch.
   */
  function install() {
    let native
    try { native = navigator.clipboard } catch (_error) { native = undefined }
    if (writable(native)) return undefined
    // A partial object keeps its other methods reachable through the prototype chain.
    const clipboard = native !== null && typeof native === 'object' ? Object.create(native) : {}
    clipboard.writeText = text => new Promise((resolve, reject) => {
      copyByTextarea(String(text)) ? resolve() : reject(notAllowed())
    })
    const before = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
    try {
      Object.defineProperty(navigator, 'clipboard', { value: clipboard, writable: true, configurable: true })
    } catch (error) {
      console.warn('dsh-plugin-clipboard-fallback: could not provide navigator.clipboard.writeText', error)
      return undefined
    }
    return () => {
      // A later owner of the property keeps it; undo only the patch made here.
      if (navigator.clipboard !== clipboard) return
      if (before === undefined) delete navigator.clipboard
      else Object.defineProperty(navigator, 'clipboard', before)
    }
  }

  return { apply(ctx) {
    ctx.effect(() => install() ?? (() => {}), 'clipboard-fallback: navigator.clipboard.writeText fallback')
  } }
} })
