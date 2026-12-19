import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'

const clientSource = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')

class FakeElement {
  constructor(localName, options = {}) {
    this.localName = localName
    this.nodeType = 1
    this.id = options.id || ''
    this.classList = options.classes || []
    this.attributes = options.attributes || {}
    this.children = []
    this.parentElement = null
    this.shadowRoot = null
    this.rect = options.rect || { x: 10, y: 20, width: 100, height: 40 }
    this.outerHTML = options.html || `<${localName}></${localName}>`
    this.innerText = options.text || ''
    this.style = {}
    this.listeners = new Map()
  }

  getAttribute(name) { return this.attributes[name] || null }
  hasAttribute(name) { return name in this.attributes }
  removeAttribute(name) {
    delete this.attributes[name]
    this.outerHTML = this.outerHTML.replace(new RegExp(`\\s+${name}="[^"]*"`, 'g'), '')
  }
  setAttribute(name, value) {
    this.attributes[name] = value
    const escaped = String(value).replace(/"/g, '&quot;')
    const pattern = new RegExp(`\\s+${name}="[^"]*"`)
    if (pattern.test(this.outerHTML)) this.outerHTML = this.outerHTML.replace(pattern, ` ${name}="${escaped}"`)
    else this.outerHTML = this.outerHTML.replace(/>$/, ` ${name}="${escaped}">`)
  }
  getBoundingClientRect() { return this.rect }
  getRootNode() {
    let node = this
    while (node.parentElement) node = node.parentElement
    return node.root || this.root || null
  }
  remove() {}
  addEventListener(name, fn) {
    if (!this.listeners.has(name)) this.listeners.set(name, [])
    this.listeners.get(name).push(fn)
  }
  removeEventListener(name, fn) {
    this.listeners.set(name, (this.listeners.get(name) || []).filter((item) => item !== fn))
  }
  matches() { return false }
  showPopover() { this.popoverOpen = true }
  hidePopover() { this.popoverOpen = false }
  cloneNode() {
    const clone = new FakeElement(this.localName, { html: this.outerHTML, text: this.innerText })
    clone.attributes = { ...this.attributes }
    return clone
  }
  querySelectorAll() { return [] }
  append(...children) {
    for (const child of children) {
      child.parentElement = this
      this.children.push(child)
    }
  }
}

function createGuest({ crossOriginFrame = false, lateFrame = false, duplicateTestId = false } = {}) {
  const makeDocument = (title, hit, frames = []) => {
    const listeners = new Map()
    const doc = {
      title,
      documentElement: new FakeElement('html'),
      body: new FakeElement('body'),
      elementFromPoint: () => hit,
      createElement: (name) => new FakeElement(name),
      querySelectorAll: (selector) => {
        if (selector === 'iframe') return frames
        const pool = []
        const walk = (node) => {
          if (!node) return
          pool.push(node)
          for (const child of node.children || []) walk(child)
        }
        walk(doc.documentElement)
        walk(doc.body)
        return pool.filter((node) => {
          const match = selector.match(/^([a-z][\w-]*)(?:\[([\w-]+)="([^"]*)"\])?(?::nth-of-type\((\d+)\))?$/)
          if (!match || node.localName !== match[1]) return false
          if (match[2] && node.getAttribute(match[2]) !== match[3]) return false
          if (match[4] && node.parentElement) {
            const siblings = node.parentElement.children.filter((child) => child.localName === node.localName)
            if (siblings.indexOf(node) + 1 !== Number(match[4])) return false
          }
          return true
        })
      },
      addEventListener: (name, fn) => {
        if (!listeners.has(name)) listeners.set(name, [])
        listeners.get(name).push(fn)
      },
      removeEventListener: (name, fn) => {
        listeners.set(name, (listeners.get(name) || []).filter((item) => item !== fn))
      },
    }
    doc.documentElement.root = doc
    doc.body.root = doc
    return { doc, listeners }
  }
  const parent = new FakeElement('main')
  const button = new FakeElement('button', {
    id: 'save', classes: ['primary'], html: '<button id="save" class="primary">Save</button>', text: 'Save',
  })
  parent.append(button)
  button.parentElement = parent
  const top = makeDocument('Fixture page', button)
  const document = top.doc

  let childButton
  let childParent
  if (duplicateTestId) {
    const first = new FakeElement('button', { attributes: { 'data-testid': 'save' }, html: '<button data-testid="save">First</button>', text: 'First' })
    childButton = new FakeElement('button', { attributes: { 'data-testid': 'save' }, html: '<button data-testid="save">Second</button>', text: 'Second' })
    childParent = new FakeElement('div')
    childParent.append(first, childButton)
  } else {
    childButton = new FakeElement('a', {
      id: 'child-save',
      classes: ['secondary'],
      attributes: { href: '/reset?token=secret#frag', 'data-token': 'secret', onclick: 'collect()' },
      html: '<a id="child-save" class="secondary" href="/reset?token=secret#frag" data-token="secret" onclick="collect()">Save child</a>',
      text: 'Save child',
    })
  }
  const child = makeDocument('Child frame', childButton)
  if (childParent) child.doc.body.append(childParent)
  const childWin = {
    document: child.doc,
    location: { href: 'https://example.test/child?private=1' },
    innerWidth: 600,
    innerHeight: 400,
    CSS: { escape: (value) => value },
    addEventListener() {},
    removeEventListener() {},
  }
  const frame = new FakeElement('iframe', { html: '<iframe src="/child"></iframe>' })
  frame.contentWindow = childWin
  frame.contentDocument = crossOriginFrame ? null : child.doc
  if (crossOriginFrame) frame.contentWindow = null
  const frames = lateFrame || crossOriginFrame ? [] : [frame]
  let observerCallback
  class FakeMutationObserver {
    constructor(callback) { observerCallback = callback }
    observe() {}
    disconnect() {}
  }
  const win = {
    document,
    location: { href: 'https://example.test/form?token=secret#frag' },
    innerWidth: 800,
    innerHeight: 600,
    CSS: { escape: (value) => value },
    MutationObserver: FakeMutationObserver,
    addEventListener() {},
    removeEventListener() {},
  }
  win.top = win
  childWin.top = win
  const withFrame = makeDocument('Fixture page', button, frames)
  Object.assign(document, withFrame.doc, { listeners: top.listeners })
  const topListeners = withFrame.listeners
  const context = vm.createContext({ window: win, document, Promise, Array, String, Math, Error, URL })
  const click = (listeners) => {
    const handler = listeners.get('click')?.[0]
    assert.equal(typeof handler, 'function')
    let prevented = false
    handler({
      button: 0,
      clientX: 30,
      clientY: 30,
      preventDefault() { prevented = true },
      stopImmediatePropagation() {},
    })
    assert.equal(prevented, true)
  }
  return {
    context,
    win,
    click: () => click(topListeners),
    clickChild: () => click(child.listeners),
    hoverFrame() {
      const handler = topListeners.get('mouseover')?.[0]
      assert.equal(typeof handler, 'function')
      handler({ target: frame, clientX: 30, clientY: 30 })
    },
    clickBlocker() {
      const blocker = document.documentElement.children.find((node) => node.attributes['data-dsh-browser-dom-frame-blocker'] !== undefined)
      assert(blocker)
      const handler = topListeners.get('click')?.[0]
      assert.equal(typeof handler, 'function')
      handler({ target: blocker, button: 0, clientX: 30, clientY: 30, preventDefault() {}, stopImmediatePropagation() {} })
    },
    popoverStyles() {
      return document.documentElement.children.filter((node) => node.attributes.popover === 'manual').map((node) => node.style.cssText)
    },
    addLateFrame() {
      frames.push(frame)
      assert.equal(typeof observerCallback, 'function')
      observerCallback([{ addedNodes: [frame] }])
    },
    resolveChildSelector(selector) { return child.doc.querySelectorAll(selector) },
  }
}

function createHookRuntime() {
  const slots = []
  let index = 0
  return {
    reset() { index = 0 },
    useRef(initial) {
      const current = index++
      if (!(current in slots)) slots[current] = { current: initial }
      return slots[current]
    },
    useState(initial) {
      const current = index++
      if (!(current in slots)) slots[current] = typeof initial === 'function' ? initial() : initial
      return [slots[current], (value) => {
        slots[current] = typeof value === 'function' ? value(slots[current]) : value
      }]
    },
    useCallback(callback) { index++; return callback },
    useEffect() { index++ },
    useId() { index++; return 'fixture-title' },
  }
}

function nodesOf(tree) {
  const nodes = []
  const visit = (node) => {
    if (!node || typeof node !== 'object') return
    nodes.push(node)
    for (const child of node.props?.children || []) visit(child)
  }
  visit(tree)
  return nodes
}

test('selects a webview element and inserts a structured note into the composer', async () => {
  let definition
  let registration
  const hooks = createHookRuntime()
  const React = {
    createElement: (type, props, ...children) => ({ type, props: { ...(props || {}), children } }),
    ...hooks,
  }
  const loaderContext = { window: { __ModuleLoader__: { load: (value) => { definition = value } } }, console, setTimeout, clearTimeout }
  vm.runInNewContext(clientSource.replace('SELECTION_TIMEOUT_MS = 120_000', 'SELECTION_TIMEOUT_MS = 1_000'), loaderContext)
  const plugin = definition.factory((name) => {
    assert.equal(name, 'react')
    return React
  })
  const Original = () => null
  const originalEntry = {
    component: Original,
    inject: () => ({
      useTabInfo: () => ({ tab: { id: 'tab-1' } }),
      useBrowserState: () => ({ frame: { sandboxEnabled: undefined } }),
    }),
    options: { key: '@deepseek-ai/dsh-client-ui-sidebar-browser', priority: 0 },
    store: {},
    locale: 'sidebarBrowser',
  }
  const ctx = {
    locale: { register: () => () => {}, bind: () => (key) => key },
    slots: {
      entriesOfSlot: () => [originalEntry],
      inject: (_key, callback) => callback(),
      register: (options, component) => {
        registration = { options, component }
        return () => {}
      },
    },
    effect: (fn) => fn(),
  }
  plugin.apply(ctx)
  assert.equal(registration.options.priority, -100)

  const guest = createGuest({ lateFrame: true })
  const webview = {
    getURL: () => 'https://example.test/form',
    isLoading: () => false,
    executeJavaScript: (code) => vm.runInContext(code, guest.context),
  }
  const selectorCalls = []
  const root = { querySelector: (selector) => { selectorCalls.push(selector); return selector === 'webview' ? webview : null } }
  let insertedText
  const props = {
    ...originalEntry.inject('session', {}),
    __browserDomOriginal: Original,
    inputActions: {
      captureInsertion: () => ({ draftRev: 7 }),
      insertText: (text) => { insertedText = text; return true },
    },
  }
  const render = () => {
    hooks.reset()
    const tree = registration.component(props)
    const rootNode = nodesOf(tree).find((node) => node.props?.ref)
    if (rootNode) rootNode.props.ref.current = root
    return tree
  }

  let tree = render()
  const annotate = nodesOf(tree).find((node) => node.type === 'button')
  assert.equal(annotate.props['aria-label'], 'Annotate a page element')
  const selecting = annotate.props.onClick()
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.deepEqual(selectorCalls, ['webview'])
  assert.equal(typeof guest.win.__dshBrowserDomPickerV1?.cancel, 'function')
  guest.addLateFrame()
  guest.clickChild()
  await selecting

  tree = render()
  const textarea = nodesOf(tree).find((node) => node.type === 'textarea')
  assert(textarea)
  textarea.props.onChange({ currentTarget: { value: 'Make this a primary button.' } })
  tree = render()
  const insert = nodesOf(tree).find((node) => node.props?.className === 'dsh-browser-dom-primary')
  assert(insert)
  insert.props.onClick()

  assert.match(insertedText, /iframe >> a#child-save/)
  assert.match(insertedText, /https:\/\/example\.test\/child/)
  assert.doesNotMatch(insertedText, /token=secret|#frag/)
  assert.doesNotMatch(insertedText, /data-token|onclick/)
  assert.match(insertedText, /Make this a primary button\./)
  assert.equal(guest.win.__dshBrowserDomPickerV1, undefined)
})

test('reports a timeout instead of cancellation when no element is clicked', async () => {
  let definition
  let registration
  const hooks = createHookRuntime()
  const React = {
    createElement: (type, props, ...children) => ({ type, props: { ...(props || {}), children } }),
    ...hooks,
  }
  const loaderContext = { window: { __ModuleLoader__: { load: (value) => { definition = value } } }, console, setTimeout, clearTimeout }
  vm.runInNewContext(clientSource.replace('SELECTION_TIMEOUT_MS = 120_000', 'SELECTION_TIMEOUT_MS = 25'), loaderContext)
  const plugin = definition.factory(() => React)
  const Original = () => null
  const originalEntry = {
    component: Original,
    inject: () => ({
      useTabInfo: () => ({ tab: { id: 'tab-timeout' } }),
      useBrowserState: () => ({ frame: { sandboxEnabled: undefined } }),
    }),
    options: { key: '@deepseek-ai/dsh-client-ui-sidebar-browser', priority: 0 },
    store: {},
    locale: 'sidebarBrowser',
  }
  const ctx = {
    locale: { register: () => () => {}, bind: () => (key) => key },
    slots: {
      entriesOfSlot: () => [originalEntry],
      inject: (_key, callback) => callback(),
      register: (options, component) => { registration = { options, component }; return () => {} },
    },
    effect: (fn) => fn(),
  }
  plugin.apply(ctx)
  const guest = createGuest()
  const webview = {
    getURL: () => 'https://example.test/',
    isLoading: () => false,
    executeJavaScript: (code) => vm.runInContext(code, guest.context),
  }
  const props = {
    ...originalEntry.inject('session', {}),
    __browserDomOriginal: Original,
    inputActions: { captureInsertion: () => ({}), insertText: () => true },
  }
  const render = () => {
    hooks.reset()
    const tree = registration.component(props)
    const rootNode = nodesOf(tree).find((node) => node.props?.ref)
    if (rootNode) rootNode.props.ref.current = { querySelector: () => webview }
    return tree
  }
  const tree = render()
  const annotate = nodesOf(tree).find((node) => node.type === 'button')
  await annotate.props.onClick()
  const settled = render()
  const alert = nodesOf(settled).find((node) => node.props?.role === 'alert')
  assert(alert)
  const text = JSON.stringify(alert.props.children)
  assert.match(text, /timed out/i)
  assert.doesNotMatch(text, /cancelled/i)
})

test('blocks cross-origin frame clicks with a specific error', async () => {
  let definition
  let registration
  const hooks = createHookRuntime()
  const React = {
    createElement: (type, props, ...children) => ({ type, props: { ...(props || {}), children } }),
    ...hooks,
  }
  const loaderContext = { window: { __ModuleLoader__: { load: (value) => { definition = value } } }, console, setTimeout, clearTimeout }
  vm.runInNewContext(clientSource.replace('SELECTION_TIMEOUT_MS = 120_000', 'SELECTION_TIMEOUT_MS = 1_000'), loaderContext)
  const plugin = definition.factory(() => React)
  const Original = () => null
  const originalEntry = {
    component: Original,
    inject: () => ({
      useTabInfo: () => ({ tab: { id: 'tab-cross-origin' } }),
      useBrowserState: () => ({ frame: { sandboxEnabled: undefined } }),
    }),
    options: { key: '@deepseek-ai/dsh-client-ui-sidebar-browser', priority: 0 },
    store: {},
    locale: 'sidebarBrowser',
  }
  const ctx = {
    locale: { register: () => () => {}, bind: () => (key) => key },
    slots: {
      entriesOfSlot: () => [originalEntry],
      inject: (_key, callback) => callback(),
      register: (options, component) => { registration = { options, component }; return () => {} },
    },
    effect: (fn) => fn(),
  }
  plugin.apply(ctx)
  const guest = createGuest({ crossOriginFrame: true })
  const webview = {
    getURL: () => 'https://example.test/',
    isLoading: () => false,
    executeJavaScript: (code) => vm.runInContext(code, guest.context),
  }
  const props = {
    ...originalEntry.inject('session', {}),
    __browserDomOriginal: Original,
    inputActions: { captureInsertion: () => ({}), insertText: () => true },
  }
  const render = () => {
    hooks.reset()
    const tree = registration.component(props)
    const rootNode = nodesOf(tree).find((node) => node.props?.ref)
    if (rootNode) rootNode.props.ref.current = { querySelector: () => webview }
    return tree
  }
  const tree = render()
  const annotate = nodesOf(tree).find((node) => node.type === 'button')
  const selecting = annotate.props.onClick()
  await new Promise((resolve) => setTimeout(resolve, 0))
  guest.hoverFrame()
  const popoverStyles = guest.popoverStyles()
  assert.equal(popoverStyles.length, 3)
  for (const style of popoverStyles) {
    assert.match(style, /inset:auto/)
    assert.match(style, /margin:0/)
  }
  guest.clickBlocker()
  await selecting
  const settled = render()
  const alert = nodesOf(settled).find((node) => node.props?.role === 'alert')
  assert(alert)
  assert.match(JSON.stringify(alert.props.children), /cross-origin iframes/i)
})

test('disambiguates duplicate test ids so the locator selects the clicked node', async () => {
  let definition
  let registration
  const hooks = createHookRuntime()
  const React = {
    createElement: (type, props, ...children) => ({ type, props: { ...(props || {}), children } }),
    ...hooks,
  }
  const loaderContext = { window: { __ModuleLoader__: { load: (value) => { definition = value } } }, console, setTimeout, clearTimeout }
  vm.runInNewContext(clientSource.replace('SELECTION_TIMEOUT_MS = 120_000', 'SELECTION_TIMEOUT_MS = 1_000'), loaderContext)
  const plugin = definition.factory(() => React)
  const Original = () => null
  const originalEntry = {
    component: Original,
    inject: () => ({
      useTabInfo: () => ({ tab: { id: 'tab-duplicate-test-id' } }),
      useBrowserState: () => ({ frame: { sandboxEnabled: undefined } }),
    }),
    options: { key: '@deepseek-ai/dsh-client-ui-sidebar-browser', priority: 0 },
    store: {},
    locale: 'sidebarBrowser',
  }
  const ctx = {
    locale: { register: () => () => {}, bind: () => (key) => key },
    slots: {
      entriesOfSlot: () => [originalEntry],
      inject: (_key, callback) => callback(),
      register: (options, component) => { registration = { options, component }; return () => {} },
    },
    effect: (fn) => fn(),
  }
  plugin.apply(ctx)
  const guest = createGuest({ lateFrame: true, duplicateTestId: true })
  const webview = {
    getURL: () => 'https://example.test/',
    isLoading: () => false,
    executeJavaScript: (code) => vm.runInContext(code, guest.context),
  }
  let insertedText
  const props = {
    ...originalEntry.inject('session', {}),
    __browserDomOriginal: Original,
    inputActions: { captureInsertion: () => ({}), insertText: (text) => { insertedText = text; return true } },
  }
  const render = () => {
    hooks.reset()
    const tree = registration.component(props)
    const rootNode = nodesOf(tree).find((node) => node.props?.ref)
    if (rootNode) rootNode.props.ref.current = { querySelector: () => webview }
    return tree
  }
  const tree = render()
  const annotate = nodesOf(tree).find((node) => node.type === 'button')
  const selecting = annotate.props.onClick()
  await new Promise((resolve) => setTimeout(resolve, 0))
  guest.addLateFrame()
  guest.clickChild()
  await selecting
  let settled = render()
  const textarea = nodesOf(settled).find((node) => node.type === 'textarea')
  assert(textarea)
  textarea.props.onChange({ currentTarget: { value: 'Change the second button.' } })
  settled = render()
  nodesOf(settled).find((node) => node.props?.className === 'dsh-browser-dom-primary').props.onClick()
  const selector = insertedText.match(/CSS selector: (.+)/)?.[1]
  assert.equal(selector, 'iframe >> button[data-testid="save"]:nth-of-type(2)')
  const matches = guest.resolveChildSelector(selector.split(' >> ').at(-1))
  assert.equal(matches.length, 1)
  assert.equal(matches[0].innerText, 'Second')
})

test('registers after the built-in browser appears during cold startup', () => {
  let definition
  let registration
  let original
  const listeners = []
  const React = {
    createElement: (type, props, ...children) => ({ type, props: { ...(props || {}), children } }),
    useCallback: (callback) => callback,
    useEffect() {},
    useId: () => 'fixture-title',
    useRef: (value) => ({ current: value }),
    useState: (value) => [value, () => {}],
  }
  const loaderContext = { window: { __ModuleLoader__: { load: (value) => { definition = value } } }, console, setTimeout, clearTimeout }
  vm.runInNewContext(clientSource, loaderContext)
  const plugin = definition.factory(() => React)
  const ctx = {
    locale: { register: () => () => {}, bind: () => (key) => key },
    slots: {
      entries: () => original ? [original] : [],
      inject: (_key, callback) => callback(),
      subscribe: (_key, listener) => { listeners.push(listener); return () => {} },
      register: (options, component) => { registration = { options, component }; return () => {} },
    },
    effect: (fn) => fn(),
  }
  plugin.apply(ctx)
  assert.equal(registration, undefined)
  original = {
    component: () => null,
    inject: () => ({}),
    options: { key: '@deepseek-ai/dsh-client-ui-sidebar-browser', priority: 0 },
    store: {},
    locale: 'sidebarBrowser',
  }
  listeners[0]()
  assert.equal(registration.options.priority, -100)
  assert.equal(registration.options.key, '@deepseek-ai/dsh-client-ui-sidebar-browser')
})
