window.__ModuleLoader__.load({
  id: '@local/dsh-browser-dom',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useId, useRef, useState } = React

    const BROWSER_KEY = '@deepseek-ai/dsh-client-ui-sidebar-browser'
    const TAB_SLOT = 'sidebar.right.pane.tab'
    const SELECTION_TIMEOUT_MS = 120_000

    const dictionaries = {
      zh: {
        'action.start': '标注网页元素',
        'action.cancel': '取消元素选择',
        'action.insert': '插入输入框',
        'dialog.title': '添加元素备注',
        'dialog.description': '页面地址、DOM 摘要和备注会一起插入当前会话输入框，发送后会随会话提交。',
        'dialog.placeholder': '例如：这里的按钮应该改为实心主按钮，文字改为“立即提交”。',
        'dialog.element': '选中的元素',
        'dialog.page': '页面',
        'dialog.note': '修改备注',
        'dialog.preview': '预览插入内容',
        'dialog.close': '关闭',
        'status.selecting': '点击网页中的元素 · Esc 取消',
        'status.inserted': '已插入会话输入框',
        'status.cancelled': '已取消元素选择',
        'error.empty': '请先输入备注。',
        'error.noPage': '请先在浏览器中加载一个网页。',
        'error.loading': '页面仍在加载，请稍后再试。',
        'error.unsupported': '当前页面无法读取 DOM。请使用 DSH Desktop 内置浏览器。',
        'error.crossOriginFrame': '暂不支持跨域 iframe 内的元素，请在独立标签页中打开后标注。',
        'error.timeout': '选择超时，请重新开始。',
        'error.selection': '无法读取这个页面的 DOM，请刷新页面后重试。',
        'error.insert': '输入框状态已变化，请重新点击插入。',
        'message.heading': '【网页元素修改备注】',
        'message.page': '页面',
        'message.url': '地址',
        'message.element': '元素',
        'message.selector': 'CSS 选择器',
        'message.rect': '视口位置',
        'message.dom': 'DOM 摘要',
        'message.note': '修改备注',
        'message.request': '请根据以上元素定位和备注修改页面。',
      },
      en: {
        'action.start': 'Annotate a page element',
        'action.cancel': 'Cancel element selection',
        'action.insert': 'Insert into composer',
        'dialog.title': 'Add an element note',
        'dialog.description': 'The page address, DOM excerpt, and note will be inserted into the current draft and sent with the conversation.',
        'dialog.placeholder': 'For example: make this a solid primary button and change the label to “Submit now”.',
        'dialog.element': 'Selected element',
        'dialog.page': 'Page',
        'dialog.note': 'Change note',
        'dialog.preview': 'Preview inserted content',
        'dialog.close': 'Close',
        'status.selecting': 'Click an element on the page · Esc to cancel',
        'status.inserted': 'Inserted into the conversation draft',
        'status.cancelled': 'Element selection cancelled',
        'error.empty': 'Enter a note first.',
        'error.noPage': 'Load a web page in the browser first.',
        'error.loading': 'The page is still loading. Try again shortly.',
        'error.unsupported': 'This page’s DOM cannot be read. Use the built-in browser in DSH Desktop.',
        'error.crossOriginFrame': 'Elements inside cross-origin iframes are not supported. Open the page in its own tab and try again.',
        'error.timeout': 'Element selection timed out. Start again.',
        'error.selection': 'Could not read this page’s DOM. Refresh the page and try again.',
        'error.insert': 'The composer changed. Click insert again.',
        'message.heading': '[Page element change note]',
        'message.page': 'Page',
        'message.url': 'URL',
        'message.element': 'Element',
        'message.selector': 'CSS selector',
        'message.rect': 'Viewport rectangle',
        'message.dom': 'DOM excerpt',
        'message.note': 'Change note',
        'message.request': 'Please update the page according to the element locator and note above.',
      },
    }

    function translate(t, key) {
      const value = t(key)
      return value === key ? dictionaries.en[key] ?? key : value
    }

    /**
     * This function is serialized into the Electron guest, so it must remain
     * self-contained and must not close over the DSH renderer’s scope.
     */
    function installDomPickerV2(win, token, unsupportedMessage) {
      const pickerKey = '__dshBrowserDomPickerV1'
      const previous = win[pickerKey]
      if (previous && previous.token !== token) previous.cancel()

      return new Promise((resolve) => {
        let done = false
        const cleanups = []
        const childInstallations = new Map()
        const observedFrames = new WeakSet()
        const removeCleanup = (cleanup) => {
          const index = cleanups.indexOf(cleanup)
          if (index >= 0) cleanups.splice(index, 1)
        }

        const cssEscape = (value) => {
          if (win.CSS && typeof win.CSS.escape === 'function') return win.CSS.escape(value)
          return String(value).replace(/([^a-zA-Z0-9_-])/g, '\\$1')
        }

        const selectorWithin = (element) => {
          const parts = []
          let node = element
          while (node && node.nodeType === 1 && parts.length < 24) {
            let part = node.localName
            const testId = node.getAttribute('data-testid') || node.getAttribute('data-test')
            if (testId) {
              const attribute = node.hasAttribute('data-testid') ? 'data-testid' : 'data-test'
              const candidate = `${part}[${attribute}="${String(testId).replace(/"/g, '\\"')}"]`
              const root = node.getRootNode()
              if (typeof root?.querySelectorAll === 'function' && root.querySelectorAll(candidate).length === 1) {
                parts.unshift(candidate)
                break
              }
              part = candidate
            }
            if (node.id) {
              const candidate = `${part}#${cssEscape(node.id)}`
              const root = node.getRootNode()
              if (typeof root?.querySelectorAll === 'function' && root.querySelectorAll(candidate).length === 1) {
                parts.unshift(candidate)
                break
              }
              part = candidate
            }
            const classes = Array.from(node.classList || []).slice(0, 3).map((name) => `.${cssEscape(name)}`).join('')
            const parent = node.parentElement
            if (parent) {
              const siblings = Array.from(parent.children).filter((candidate) => candidate.localName === node.localName)
              if (siblings.length > 1) part += `:nth-of-type(${siblings.indexOf(node) + 1})`
            }
            const candidate = part + classes
            const root = node.getRootNode()
            if (typeof root?.querySelectorAll === 'function' && root.querySelectorAll(candidate).length === 1) {
              parts.unshift(candidate)
              break
            }
            parts.unshift(candidate)
            node = parent
          }
          return parts.join(' > ')
        }

        const selectorFor = (element) => {
          const root = element.getRootNode()
          if (root && root.host && root.nodeType === 11) {
            return `${selectorFor(root.host)} >> shadow-root >> ${selectorWithin(element)}`
          }
          return selectorWithin(element)
        }

        const deepestAt = (frameWindow, x, y) => {
          let element = frameWindow.document.elementFromPoint(x, y)
          while (element && element.shadowRoot) {
            const inner = element.shadowRoot.elementFromPoint(x, y)
            if (!inner || inner === element) break
            element = inner
          }
          return element
        }

        const compact = (value, limit) => {
          const text = String(value || '').replace(/\s+/g, ' ').trim()
          return text.length > limit ? `${text.slice(0, limit - 1)}…` : text
        }

        const sanitizedMarkup = (element, frameWindow) => {
          let clone
          try { clone = element.cloneNode(true) } catch { return '[DOM excerpt unavailable]' }
          const sensitiveAttribute = /(?:token|secret|password|authorization|api[-_]?key|credential|session)/i
          const urlAttributes = new Set(['href', 'src', 'action', 'formaction', 'poster', 'data', 'cite', 'background', 'longdesc', 'manifest', 'xlink:href'])
          const sanitizeUrl = (value) => {
            try {
              const url = new URL(String(value), frameWindow.location.href)
              url.search = ''
              url.hash = ''
              return url.href
            } catch { return '' }
          }
          const cleanNode = (node) => {
            if (!node || node.nodeType !== 1) return
            const attributes = typeof node.getAttributeNames === 'function'
              ? node.getAttributeNames().map((name) => ({ name }))
              : Object.keys(node.attributes || {}).map((name) => ({ name }))
            for (const attribute of attributes) {
              if (/^on/i.test(attribute.name) || sensitiveAttribute.test(attribute.name) || attribute.name === 'srcset' || attribute.name === 'srcdoc') {
                node.removeAttribute(attribute.name)
                continue
              }
              if (attribute.name === 'value') {
                node.removeAttribute(attribute.name)
                continue
              }
              if (urlAttributes.has(attribute.name)) {
                const value = node.getAttribute(attribute.name)
                const sanitized = value ? sanitizeUrl(value) : ''
                if (sanitized) node.setAttribute(attribute.name, sanitized)
                else node.removeAttribute(attribute.name)
                continue
              }
              if (attribute.name === 'style' && /url\(/i.test(node.getAttribute(attribute.name) || '')) node.removeAttribute(attribute.name)
            }
            if (node.localName === 'textarea') node.textContent = ''
            if (node.localName === 'meta' && /refresh/i.test(node.getAttribute('http-equiv') || '')) node.removeAttribute('content')
          }
          cleanNode(clone)
          for (const node of clone.querySelectorAll('*')) cleanNode(node)
          for (const script of clone.querySelectorAll('script')) script.remove()
          return String(clone.outerHTML || '')
        }

        const safeUrl = (frameWindow) => {
          try {
            const url = new URL(frameWindow.location.href)
            url.search = ''
            url.hash = ''
            return url.href
          } catch { return frameWindow.location.href }
        }

        const describe = (element, frameWindow, frameChain) => {
          const rect = element.getBoundingClientRect()
          let selector = selectorFor(element)
          for (let index = frameChain.length - 1; index >= 0; index -= 1) {
            selector = `${selectorFor(frameChain[index].element)} >> ${selector}`
          }
          const html = sanitizedMarkup(element, frameWindow)
          const classes = Array.from(element.classList || []).slice(0, 4)
          const elementLabel = `${element.localName}${element.id ? `#${element.id}` : ''}${classes.length ? `.${classes.join('.')}` : ''}`
          return {
            selector: selector || elementLabel,
            element: elementLabel,
            text: compact(element.innerText || element.textContent, 500),
            html: html.length > 4000 ? `${html.slice(0, 3999)}…` : html,
            rect: {
              x: Math.round(rect.x),
              y: Math.round(rect.y),
              width: Math.round(rect.width),
              height: Math.round(rect.height),
            },
            viewport: { width: frameWindow.innerWidth, height: frameWindow.innerHeight },
            title: compact(frameWindow.document.title, 200),
            url: safeUrl(frameWindow),
            frame: frameChain.length ? 'iframe' : 'main',
            frames: frameChain.map((frame) => ({ url: safeUrl(frame.window), selector: selectorFor(frame.element) })),
          }
        }

        const finish = (value) => {
          if (done) return
          done = true
          for (const cleanup of cleanups.reverse()) cleanup()
          if (win[pickerKey] && win[pickerKey].token === token) delete win[pickerKey]
          resolve(value)
        }

        const installFrame = (frameWindow, frameChain) => {
          if (done) return
          const doc = frameWindow.document
          let overlay
          let label
          let blocker
          let blockedFrame
          let observer
          const ownedFrameListeners = []

          const setVisible = (element, visible) => {
            if (!element) return
            try {
              if (visible && typeof element.showPopover === 'function') {
                if (!element.matches(':popover-open')) element.showPopover()
              } else if (!visible && typeof element.hidePopover === 'function') {
                if (element.matches(':popover-open')) element.hidePopover()
              } else {
                element.style.display = visible ? 'block' : 'none'
              }
            } catch {
              element.style.display = visible ? 'block' : 'none'
            }
          }

          const hide = () => {
            setVisible(overlay, false)
            setVisible(label, false)
          }

          const hideBlocker = () => {
            blockedFrame = undefined
            setVisible(blocker, false)
          }

          const canInspectFrame = (frame) => {
            try { return Boolean(frame.contentWindow && frame.contentDocument) } catch { return false }
          }

          const showBlocker = (frame) => {
            const rect = frame.getBoundingClientRect()
            hide()
            blockedFrame = frame
            blocker.style.left = `${Math.max(0, rect.left)}px`
            blocker.style.top = `${Math.max(0, rect.top)}px`
            blocker.style.width = `${rect.width}px`
            blocker.style.height = `${rect.height}px`
            label.textContent = compact(unsupportedMessage, 160)
            label.style.left = `${Math.max(4, rect.left)}px`
            label.style.top = `${Math.max(4, rect.top - 24)}px`
            label.style.maxWidth = `${Math.max(120, frameWindow.innerWidth - 16)}px`
            setVisible(blocker, true)
            setVisible(label, true)
          }

          const show = (element) => {
            if (!element) return hide()
            const rect = element.getBoundingClientRect()
            if (rect.width <= 0 || rect.height <= 0) return hide()
            const selector = selectorFor(element) || element.localName
            overlay.style.left = `${Math.max(0, rect.left)}px`
            overlay.style.top = `${Math.max(0, rect.top)}px`
            overlay.style.width = `${rect.width}px`
            overlay.style.height = `${rect.height}px`
            label.textContent = compact(selector, 120)
            label.style.left = `${Math.max(4, rect.left)}px`
            label.style.top = `${Math.max(4, rect.top - 24)}px`
            label.style.maxWidth = `${Math.max(120, frameWindow.innerWidth - 16)}px`
            setVisible(overlay, true)
            setVisible(label, true)
          }

          const onMove = (event) => {
            const target = event.target
            if (target && target.localName === 'iframe' && !canInspectFrame(target)) {
              showBlocker(target)
              return
            }
            if (blockedFrame) {
              const rect = blockedFrame.getBoundingClientRect()
              if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) hideBlocker()
              else return
            }
            show(deepestAt(frameWindow, event.clientX, event.clientY))
          }
          const onScroll = () => { hide(); hideBlocker() }
          const onClick = (event) => {
            if (event.button !== 0) return
            if (event.target === blocker || (blockedFrame && event.clientX >= blockedFrame.getBoundingClientRect().left
              && event.clientX <= blockedFrame.getBoundingClientRect().right && event.clientY >= blockedFrame.getBoundingClientRect().top
              && event.clientY <= blockedFrame.getBoundingClientRect().bottom)) {
              event.preventDefault()
              event.stopImmediatePropagation()
              finish({ unsupported: 'cross-origin-frame' })
              return
            }
            const element = deepestAt(frameWindow, event.clientX, event.clientY)
            if (!element) return finish(null)
            event.preventDefault()
            event.stopImmediatePropagation()
            finish(describe(element, frameWindow, frameChain))
          }
          const onBlockerClick = (event) => {
            if (event.button !== 0) return
            event.preventDefault()
            event.stopImmediatePropagation()
            finish({ unsupported: 'cross-origin-frame' })
          }
          const onKeyDown = (event) => {
            if (event.key !== 'Escape') return
            event.preventDefault()
            event.stopImmediatePropagation()
            finish(null)
          }

          overlay = doc.createElement('div')
          overlay.setAttribute('data-dsh-browser-dom-outline', '')
          overlay.setAttribute('popover', 'manual')
          overlay.style.cssText = 'position:fixed;inset:auto;margin:0;padding:0;border:0;z-index:2147483647;pointer-events:none;box-sizing:border-box;border:2px solid #3b82f6;background:rgba(59,130,246,0.10);box-shadow:0 0 0 1px rgba(255,255,255,0.75) inset;'
          label = doc.createElement('div')
          label.setAttribute('data-dsh-browser-dom-label', '')
          label.setAttribute('popover', 'manual')
          label.style.cssText = 'position:fixed;inset:auto;margin:0;border:0;z-index:2147483647;pointer-events:none;box-sizing:border-box;max-width:calc(100vw - 16px);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:3px 7px;border-radius:4px;color:#fff;background:#2563eb;font:12px/18px -apple-system,BlinkMacSystemFont,sans-serif;box-shadow:0 2px 8px rgba(0,0,0,0.22);'
          blocker = doc.createElement('div')
          blocker.setAttribute('data-dsh-browser-dom-frame-blocker', '')
          blocker.setAttribute('popover', 'manual')
          blocker.style.cssText = 'position:fixed;inset:auto;margin:0;padding:0;border:0;z-index:2147483647;pointer-events:auto;cursor:not-allowed;background:rgba(220,38,38,0.06);'
          ;(doc.documentElement || doc.body).append(overlay, label, blocker)
          blocker.addEventListener('click', onBlockerClick, true)

          doc.addEventListener('mousemove', onMove, true)
          doc.addEventListener('mouseover', onMove, true)
          doc.addEventListener('click', onClick, true)
          doc.addEventListener('keydown', onKeyDown, true)
          doc.addEventListener('scroll', onScroll, true)
          frameWindow.addEventListener('resize', onScroll)
          const cleanup = () => {
            doc.removeEventListener('mousemove', onMove, true)
            doc.removeEventListener('mouseover', onMove, true)
            doc.removeEventListener('click', onClick, true)
            doc.removeEventListener('keydown', onKeyDown, true)
            doc.removeEventListener('scroll', onScroll, true)
            frameWindow.removeEventListener('resize', onScroll)
            blocker.removeEventListener('click', onBlockerClick, true)
            for (const [frame, listener] of ownedFrameListeners) frame.removeEventListener('load', listener)
            observer?.disconnect()
            overlay.remove()
            label.remove()
            blocker.remove()
          }

          const attachFrame = (frame) => {
            if (observedFrames.has(frame)) return
            observedFrames.add(frame)
            const sync = () => {
              if (done) return
              let childWindow
              let childDocument
              try {
                childWindow = frame.contentWindow
                childDocument = frame.contentDocument
              } catch { return }
              if (!childWindow || !childDocument) return
              const previous = childInstallations.get(frame)
              if (previous?.window === childWindow && previous.document === childDocument) return
              if (previous) {
                previous.cleanup()
                removeCleanup(previous.cleanup)
                childInstallations.delete(frame)
              }
              const childCleanup = installFrame(childWindow, [...frameChain, { element: frame, window: childWindow }])
              if (childCleanup) {
                childInstallations.set(frame, { window: childWindow, document: childDocument, cleanup: childCleanup })
                cleanups.push(childCleanup)
              }
            }
            frame.addEventListener('load', sync)
            ownedFrameListeners.push([frame, sync])
            sync()
          }

          for (const frame of doc.querySelectorAll('iframe')) attachFrame(frame)
          if (typeof frameWindow.MutationObserver === 'function') {
            observer = new frameWindow.MutationObserver((records) => {
              for (const record of records) {
                for (const node of record.addedNodes) {
                  if (!node || node.nodeType !== 1) continue
                  if (node.localName === 'iframe') attachFrame(node)
                  if (typeof node.querySelectorAll === 'function') {
                    for (const frame of node.querySelectorAll('iframe')) attachFrame(frame)
                  }
                }
              }
            })
            observer.observe(doc.documentElement || doc, { childList: true, subtree: true })
          }
          return cleanup
        }

        win[pickerKey] = { token, cancel: () => finish(null) }
        cleanups.push(installFrame(win, []))
      })
    }

    function cancelDomPicker(win, token) {
      const active = win && win.__dshBrowserDomPickerV1
      if (active && active.token === token) active.cancel()
    }

    function serializedCall(fn, ...args) {
      return `(${fn.toString()})(window${args.map((value) => `,${JSON.stringify(value)}`).join('')})`
    }

    function cancelTarget(target) {
      if (!target) return
      try {
        if (target.kind === 'webview') {
          void target.element.executeJavaScript(serializedCall(cancelDomPicker, target.token)).catch(() => {})
        } else {
          cancelDomPicker(target.window, target.token)
        }
      } catch {
        // A navigated or destroyed guest no longer has a picker to clean up.
      }
    }

    function truncateMiddle(value, limit) {
      const text = String(value || '')
      return text.length > limit ? `${text.slice(0, Math.floor(limit / 2))}…${text.slice(-Math.floor(limit / 2))}` : text
    }

    function formatAnnotation(selected, note, t) {
      const rect = selected.rect
      return [
        translate(t, 'message.heading'),
        `${translate(t, 'message.page')}: ${selected.title || '(untitled)'}`,
        `${translate(t, 'message.url')}: ${selected.url}`,
        `${translate(t, 'message.element')}: ${selected.element}`,
        `${translate(t, 'message.selector')}: ${selected.selector}`,
        `${translate(t, 'message.rect')}: x=${rect.x}, y=${rect.y}, width=${rect.width}, height=${rect.height}`,
        '',
        `${translate(t, 'message.dom')}:`,
        '```html',
        truncateMiddle(selected.html, 1800),
        '```',
        '',
        `${translate(t, 'message.note')}:`,
        note,
        '',
        translate(t, 'message.request'),
      ].join('\n')
    }

    function AnnotationIcon() {
      return h('svg', {
        width: 16, height: 16, viewBox: '0 0 24 24', fill: 'currentColor', 'aria-hidden': true,
        style: { display: 'block', pointerEvents: 'none' },
      },
      h('path', {
        d: 'M10.59,13.41Q10,12.83 10,12t0.59-1.41T12,10t1.41,0.59Q14,11.18 14,12t-0.59,1.41T12,14t-1.41-0.59ZM11,8V3h2V8H11Zm0,13V16h2v5H11Zm5-8V11h5v2H16ZM3,13V11H8v2H3Z',
      }))
    }

    function createBody(Original, t) {
      return function BrowserDomBody(props) {
        const { __browserDomOriginal, ...originalProps } = props
        const rootRef = useRef(null)
        const buttonRef = useRef(null)
        const noteRef = useRef(null)
        const cancelRef = useRef(null)
        const insertRef = useRef(null)
        const dialogRef = useRef(null)
        const activeTargetRef = useRef(undefined)
        const tokenRef = useRef(0)
        const titleId = useId()
        const [selecting, setSelecting] = useState(false)
        const [selected, setSelected] = useState(undefined)
        const [note, setNote] = useState('')
        const [error, setError] = useState('')
        const [status, setStatus] = useState('')
        const { tab } = props.useTabInfo()
        const browserState = props.useBrowserState(tab.id)
        const right = browserState?.frame.sandboxEnabled === undefined ? 38 : 66
        const addressGap = browserState?.frame.sandboxEnabled === undefined ? 34 : 62

        const stopSelection = useCallback(() => {
          tokenRef.current += 1
          cancelTarget(activeTargetRef.current)
          activeTargetRef.current = undefined
          setSelecting(false)
          buttonRef.current?.focus()
        }, [])

        useEffect(() => () => {
          tokenRef.current += 1
          cancelTarget(activeTargetRef.current)
          activeTargetRef.current = undefined
        }, [])

        useEffect(() => {
          if (!status) return
          const timer = setTimeout(() => setStatus(''), 4200)
          return () => clearTimeout(timer)
        }, [status])

        useEffect(() => {
          if (!selecting) return
          const onKeyDown = (event) => {
            if (event.key !== 'Escape') return
            event.preventDefault()
            stopSelection()
            setStatus(translate(t, 'status.cancelled'))
          }
          window.addEventListener('keydown', onKeyDown, true)
          return () => window.removeEventListener('keydown', onKeyDown, true)
        }, [selecting, stopSelection, t])

        useEffect(() => {
          if (!selected) return
          const dialog = dialogRef.current
          if (!dialog) return
          if (!dialog.open) dialog.showModal()
          noteRef.current?.focus()
          return () => {
            if (dialog.open) dialog.close()
          }
        }, [selected])

        const startSelection = async () => {
          if (selecting) {
            stopSelection()
            setStatus(translate(t, 'status.cancelled'))
            return
          }
          setError('')
          setStatus('')
          setSelected(undefined)
          const root = rootRef.current
          const webview = root?.querySelector('webview') || null
          const iframe = webview ? null : root?.querySelector('iframe') || null
          const token = ++tokenRef.current
          let target
          let pending

          if (webview) {
            if (typeof webview.executeJavaScript !== 'function') {
              setError(translate(t, 'error.unsupported'))
              return
            }
            let url = ''
            try { url = webview.getURL() } catch { /* Guest is not ready. */ }
            if (!url || url.startsWith('about:')) {
              setError(translate(t, 'error.noPage'))
              return
            }
            try {
              if (webview.isLoading && webview.isLoading()) {
                setError(translate(t, 'error.loading'))
                return
              }
            } catch { /* Older guests may not expose isLoading. */ }
            target = { kind: 'webview', element: webview, token }
            try {
              pending = webview.executeJavaScript(serializedCall(installDomPickerV2, token, translate(t, 'error.crossOriginFrame')))
            } catch (cause) {
              console.error('Browser DOM picker could not start', cause)
              setError(translate(t, 'error.selection'))
              return
            }
          } else if (iframe) {
            try {
              const frameWindow = iframe.contentWindow
              if (!frameWindow || !iframe.contentDocument) throw new Error('Cross-origin frame')
              target = { kind: 'iframe', window: frameWindow, token }
              pending = installDomPickerV2(frameWindow, token, translate(t, 'error.crossOriginFrame'))
            } catch (cause) {
              console.error('Browser DOM picker could not start', cause)
              setError(translate(t, 'error.unsupported'))
              return
            }
          } else {
            setError(translate(t, 'error.noPage'))
            return
          }

          activeTargetRef.current = target
          setSelecting(true)
          let timer
          let timedOut = false
          try {
            const timeout = new Promise((_, reject) => {
              timer = setTimeout(() => {
                timedOut = true
                cancelTarget(target)
                reject(new Error('selection-timeout'))
              }, SELECTION_TIMEOUT_MS)
            })
            const result = await Promise.race([pending, timeout])
            if (timedOut) throw new Error('selection-timeout')
            if (token !== tokenRef.current) return
            activeTargetRef.current = undefined
            setSelecting(false)
            if (result?.unsupported === 'cross-origin-frame') {
              setError(translate(t, 'error.crossOriginFrame'))
              buttonRef.current?.focus()
              return
            }
            if (result) {
              setSelected(result)
              setNote('')
            } else {
              setStatus(translate(t, 'status.cancelled'))
              buttonRef.current?.focus()
            }
          } catch (cause) {
            if (token !== tokenRef.current) return
            if (cause?.message !== 'selection-timeout') console.error('Browser DOM selection failed', cause)
            activeTargetRef.current = undefined
            setSelecting(false)
            setError(translate(t, cause?.message === 'selection-timeout' ? 'error.timeout' : 'error.selection'))
            buttonRef.current?.focus()
          } finally {
            clearTimeout(timer)
          }
        }

        const closeDialog = () => {
          setSelected(undefined)
          setNote('')
          setError('')
          setTimeout(() => buttonRef.current?.focus(), 0)
        }

        const insertNote = () => {
          if (!selected) return
          const value = note.trim()
          if (!value) {
            setError(translate(t, 'error.empty'))
            noteRef.current?.focus()
            return
          }
          setError('')
          const span = props.inputActions.captureInsertion()
          const inserted = props.inputActions.insertText(formatAnnotation(selected, value, t), span)
          if (!inserted) {
            setError(translate(t, 'error.insert'))
            return
          }
          setSelected(undefined)
          setNote('')
          setStatus(translate(t, 'status.inserted'))
          setTimeout(() => buttonRef.current?.focus(), 0)
        }

        const buttonStyle = {
          position: 'absolute', top: 5, right: right + 1, zIndex: 12,
          display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
          width: 28, height: 28, padding: 0,
          color: selecting ? 'var(--dsw-alias-state-business-primary)' : 'var(--dsw-alias-label-secondary)',
          background: selecting ? 'color-mix(in srgb, var(--dsw-alias-state-business-primary) 12%, transparent)' : 'transparent',
          border: 0, borderRadius: 'var(--dsw-radius-sm)', cursor: 'pointer',
        }
        const preview = selected ? formatAnnotation(selected, note.trim(), t) : ''

        return h('div', {
          ref: rootRef,
          className: 'dsh-browser-dom-shell',
          style: { position: 'relative', display: 'flex', flex: '1 1 auto', minWidth: 0, minHeight: 0, overflow: 'hidden' },
        },
        h('style', null, `
          .dsh-browser-dom-shell form > div:has(input) { margin-right: ${addressGap}px; }
          .dsh-browser-dom-tool:hover:not([aria-pressed="true"]) { color: var(--dsw-alias-label-primary) !important; background: var(--dsw-alias-interactive-bg-hover) !important; }
          .dsh-browser-dom-tool:focus-visible { outline: 1px solid var(--dsw-alias-state-business-primary); outline-offset: 1px; }
          .dsh-browser-dom-primary:hover { background: var(--dsw-alias-button-primary-hover) !important; }
          .dsh-browser-dom-ghost:hover { background: var(--dsw-alias-interactive-bg-hover) !important; }
          .dsh-browser-dom-note:focus { border-color: var(--dsw-alias-state-business-primary); }
          .dsh-browser-dom-dialog::backdrop { background: rgba(0,0,0,0.28); }
        `),
        h(Original, originalProps),
        h('button', {
          ref: buttonRef, type: 'button', className: 'dsh-browser-dom-tool', style: buttonStyle,
          'aria-label': translate(t, selecting ? 'action.cancel' : 'action.start'),
          title: translate(t, selecting ? 'action.cancel' : 'action.start'),
          'aria-pressed': selecting,
          onClick: startSelection,
        }, h(AnnotationIcon, { active: selecting })),
        selecting && h('div', {
          role: 'status',
          style: {
            position: 'absolute', left: '50%', bottom: 18, transform: 'translateX(-50%)',
            zIndex: 11, maxWidth: 'calc(100% - 24px)', padding: '7px 11px',
            color: 'var(--dsw-alias-label-primary)', background: 'var(--dsw-alias-bg-layer-1)',
            border: '0.5px solid var(--dsw-alias-border-l2)', borderRadius: 'var(--dsw-radius-sm)',
            boxShadow: '0 4px 16px rgba(0,0,0,0.16)', font: 'var(--dsw-font-xxs-12)',
            whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', pointerEvents: 'none',
          },
        }, translate(t, 'status.selecting')),
        (status || error) && !selected && h('div', {
          role: error ? 'alert' : 'status',
          style: {
            position: 'absolute', left: 8, right: 8, bottom: 8, zIndex: 13,
            padding: '8px 10px', color: error ? 'var(--dsw-alias-state-error-primary)' : 'var(--dsw-alias-label-primary)',
            background: 'var(--dsw-alias-bg-layer-1)',
            border: `0.5px solid ${error ? 'var(--dsw-alias-state-error-primary)' : 'var(--dsw-alias-border-l2)'}`,
            borderRadius: 'var(--dsw-radius-sm)', boxShadow: '0 4px 16px rgba(0,0,0,0.16)',
            font: 'var(--dsw-font-xxs-12)', lineHeight: 1.45,
          },
        }, error || status),
        selected && h('dialog', {
          ref: dialogRef,
          className: 'dsh-browser-dom-dialog',
          'aria-labelledby': titleId,
          onCancel: (event) => { event.preventDefault(); closeDialog() },
          style: {
            width: 'min(380px, calc(100vw - 32px))', maxWidth: 'calc(100vw - 32px)',
            maxHeight: 'calc(100vh - 32px)', margin: 'auto', padding: 16, boxSizing: 'border-box',
            overflow: 'auto', color: 'var(--dsw-alias-label-primary)', background: 'var(--dsw-alias-bg-base)',
            border: '0.5px solid var(--dsw-alias-border-l2)', borderRadius: 'var(--dsw-radius-sm)',
            boxShadow: '0 12px 36px rgba(0,0,0,0.24)',
          },
        },
        h('div', { style: { display: 'flex', flexDirection: 'column', gap: 12 } },
        h('div', { style: { display: 'flex', flexDirection: 'column', gap: 4 } },
          h('h2', { id: titleId, style: { margin: 0, font: 'var(--dsw-font-xs-13)', fontWeight: 600 } }, translate(t, 'dialog.title')),
          h('p', { style: { margin: 0, color: 'var(--dsw-alias-label-secondary)', font: 'var(--dsw-font-xxs-12)', lineHeight: 1.5 } }, translate(t, 'dialog.description'))),
        h('div', { style: { display: 'flex', flexDirection: 'column', gap: 5, minWidth: 0 } },
          h('span', { style: { color: 'var(--dsw-alias-label-secondary)', font: 'var(--dsw-font-xxxs-11)' } }, translate(t, 'dialog.element')),
          h('code', {
            style: {
              display: 'block', padding: '7px 8px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
              color: 'var(--dsw-alias-label-primary)', background: 'var(--dsw-alias-bg-layer-1)',
              border: '0.5px solid var(--dsw-alias-border-l3)', borderRadius: 'var(--dsw-radius-sm)',
              font: 'var(--dsw-font-xxxs-11)',
            },
            title: selected.selector,
          }, selected.selector),
          selected.title && h('span', { style: { color: 'var(--dsw-alias-label-tertiary)', font: 'var(--dsw-font-xxxs-11)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, selected.title)),
        h('label', { style: { display: 'flex', flexDirection: 'column', gap: 6 } },
          h('span', { style: { color: 'var(--dsw-alias-label-secondary)', font: 'var(--dsw-font-xxxs-11)' } }, translate(t, 'dialog.note')),
          h('textarea', {
            ref: noteRef, className: 'dsh-browser-dom-note', value: note, rows: 5, placeholder: translate(t, 'dialog.placeholder'),
            onChange: (event) => { setNote(event.currentTarget.value); if (error) setError('') },
            style: {
              width: '100%', boxSizing: 'border-box', resize: 'vertical', minHeight: 92, padding: '8px 9px',
              color: 'var(--dsw-alias-label-primary)', background: 'var(--dsw-alias-bg-layer-1)',
              border: '0.5px solid var(--dsw-alias-border-l2)', borderRadius: 'var(--dsw-radius-sm)',
              font: 'var(--dsw-font-xxs-12)', lineHeight: 1.55, outline: 'none',
            },
          })),
        h('details', { style: { display: 'flex', flexDirection: 'column', gap: 6 } },
          h('summary', { style: { color: 'var(--dsw-alias-label-secondary)', font: 'var(--dsw-font-xxxs-11)', cursor: 'pointer' } }, translate(t, 'dialog.preview')),
          h('pre', {
            style: {
              maxHeight: 150, margin: 0, padding: '7px 8px', overflow: 'auto', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere',
              color: 'var(--dsw-alias-label-secondary)', background: 'var(--dsw-alias-bg-layer-1)',
              border: '0.5px solid var(--dsw-alias-border-l3)', borderRadius: 'var(--dsw-radius-sm)',
              font: 'var(--dsw-font-xxxs-11)', lineHeight: 1.45,
            },
          }, preview)),
        error && h('div', { role: 'alert', style: { color: 'var(--dsw-alias-state-error-primary)', font: 'var(--dsw-font-xxxs-11)', lineHeight: 1.45 } }, error),
        h('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: 8 } },
          h('button', {
            ref: cancelRef, className: 'dsh-browser-dom-ghost', type: 'button', onClick: closeDialog,
            style: {
              padding: '6px 11px', color: 'var(--dsw-alias-label-secondary)', background: 'transparent',
              border: '0.5px solid var(--dsw-alias-border-l2)', borderRadius: 'var(--dsw-radius-sm)',
              font: 'var(--dsw-font-xxs-12)', cursor: 'pointer',
            },
          }, translate(t, 'dialog.close')),
          h('button', {
            ref: insertRef, className: 'dsh-browser-dom-primary', type: 'button', onClick: insertNote,
            style: {
              padding: '6px 11px', color: 'var(--dsw-alias-label-primary-foreground)',
              background: 'var(--dsw-alias-button-primary-fill)', border: 0,
              borderRadius: 'var(--dsw-radius-sm)', font: 'var(--dsw-font-xxs-12)', cursor: 'pointer',
            },
          }, translate(t, 'action.insert'))))))
      }
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register('browserDom', dictionaries), 'browser-dom.locale')
        ctx.effect(() => ctx.slots.inject(TAB_SLOT, () => {
          const t = ctx.locale.bind('browserDom')
          let currentOriginal
          let disposeWrapper
          let syncing = false
          const sync = () => {
            if (syncing) return
            syncing = true
            try {
              const entries = typeof ctx.slots.entries === 'function'
                ? ctx.slots.entries(TAB_SLOT)
                : typeof ctx.slots.entriesOfSlot === 'function' ? ctx.slots.entriesOfSlot(TAB_SLOT) : []
              const original = entries.find((entry) => entry.options.key === BROWSER_KEY
                && (entry.options.priority ?? 0) >= 0 && typeof entry.component === 'function')
              if (!original) {
                disposeWrapper?.()
                disposeWrapper = undefined
                currentOriginal = undefined
                return
              }
              if (original === currentOriginal && disposeWrapper) return
              disposeWrapper?.()
              currentOriginal = original
              const Original = original.component
              const originalInject = original.inject
              const Body = createBody(Original, t)
              disposeWrapper = ctx.slots.register({
                name: TAB_SLOT,
                key: BROWSER_KEY,
                priority: -100,
                store: original.store,
                locale: original.locale,
                inject: (...args) => ({
                  ...(originalInject ? originalInject(...args) : {}),
                  __browserDomOriginal: Original,
                }),
              }, Body)
            } finally {
              syncing = false
            }
          }
          sync()
          const unsubscribe = typeof ctx.slots.subscribe === 'function' ? ctx.slots.subscribe(TAB_SLOT, sync) : undefined
          return () => {
            unsubscribe?.()
            disposeWrapper?.()
            disposeWrapper = undefined
            currentOriginal = undefined
          }
        }), 'browser-dom.body')
      },
    }
  },
})
