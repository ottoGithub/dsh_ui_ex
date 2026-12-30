/** Menu actions capture the clicked row. Only the receiving window navigates. */
uiEx.define({
  id: 'open-in-new-window',
  defaultEnabled: false,
  locales: {
    zh: {
      open: '在新窗口打开',
      opening: '正在打开新窗口…',
      browser: '无法启动独立窗口，请确认已安装 Microsoft Edge 或 Google Chrome。',
      unavailable: '当前连接无法打开本机窗口，请从本机 DSH 桌面端重试。',
      invalid: '工作区或会话已不可用，请检查是否已删除或归档。',
      expired: '开窗请求已失效，请从原窗口重试。',
      busy: '正在打开窗口，请稍后再试。',
      failed: '无法在新窗口打开，请稍后重试。',
    },
    en: {
      open: 'Open in new window',
      opening: 'Opening a new window…',
      browser: 'Could not launch an app window. Check that Microsoft Edge or Google Chrome is installed.',
      unavailable: 'This connection cannot open a local window. Try again from DSH Desktop on this computer.',
      invalid: 'The workspace or session is unavailable. Check whether it was deleted or archived.',
      expired: 'The window request expired. Try again from the original window.',
      busy: 'A window is opening. Try again in a moment.',
      failed: 'Could not open in a new window. Try again.',
    },
  },
  setup(ctx, api) {
    const { protocol, hostname, hash } = window.location
    const desktop = protocol === 'dsh-app:' && hostname === 'app'
    const localWeb = ['http:', 'https:'].includes(protocol) && ['127.0.0.1', '[::1]'].includes(hostname)
    if (!desktop && !localWeb) return

    function register(scope) {
      const contextMenus = scope.get('contextMenus')
      const workspaces = scope.get('workspaces')
      const sessions = scope.get('sessions')
      const uiWorkspace = scope.get('uiWorkspace')
      const iconKey = 'ui-ex.open-in-new-window'
      const icon = () => api.h('svg', {
        width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor',
        strokeWidth: 1.15, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true,
      }, api.h('path', { d: 'M7 2.5H3.5a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1V9M8 8l5.5-5.5m-4 0h4v4' }))

      function available(kind, id) {
        if (typeof id !== 'string' || !id) return false
        const list = workspaces.list.getSnapshot()
        if (kind === 'workspace') return list.items.some(item => item.workspaceId === id)
        return kind === 'session' && Object.hasOwn(sessions.list.getSnapshot().byId, id) && !list.archivedSessionIds.includes(id)
      }
      const notice = key => contextMenus.notify(api.t(key), false)
      const waiting = new Set()
      scope.effect(() => () => {
        for (const timer of waiting) clearTimeout(timer)
        waiting.clear()
      }, 'ui-ex: release pending window notifications')
      for (const [target, order] of [['workspace', 180], ['session', 275]]) {
        scope.effect(() => contextMenus.register({
          id: `ui-ex.${target}.open-in-new-window`, target, order,
          observe: () => [scope.locale, workspaces.list],
          resolve(value) {
            const id = target === 'workspace' ? value.workspaceId : value.sessionId
            if (!available(target, id)) return []
            return [{
              id: 'open', label: api.t('open'), icon: { key: iconKey }, failureLabel: api.t('failed'),
              async run() {
                if (!available(target, id)) return notice('invalid')
                const timer = setTimeout(() => contextMenus.notify(api.t('opening'), true), 1200)
                waiting.add(timer)
                try {
                  const result = await api.rpc('open', { kind: target, id })
                  if (waiting.has(timer) && !result?.opened) notice(result?.error ?? 'failed')
                } finally {
                  clearTimeout(timer)
                  waiting.delete(timer)
                }
              },
            }]
          },
        }), `ui-ex: open ${target} in new window`)
      }
      scope.slots.inject('contextMenu.icon', () => scope.slots.register({ name: 'contextMenu.icon', key: iconKey }, icon))

      const key = localWeb && /^#ui-ex-window=([0-9a-f]{48})$/u.exec(hash)?.[1]
      if (!key || window.location.hash !== hash) return
      // Keep only a window-role marker across reloads. Never replay the original target.
      window.history.replaceState(window.history.state, '', '#ui-ex-window')
      scope.effect(() => {
        let done = false
        let target
        const cleanups = []
        const finish = () => {
          done = true
          for (const cleanup of cleanups.splice(0)) cleanup()
        }
        const fail = reason => {
          if (done) return
          finish()
          notice(reason)
        }
        const navigate = () => {
          if (done || !target || workspaces.list.getSnapshot().phase !== 'ready' || sessions.list.getSnapshot().phase !== 'ready') return
          const { kind, id } = target
          if (!available(kind, id)) return fail('invalid')
          finish()
          try {
            if (kind === 'session') uiWorkspace.openSession(id)
            else void uiWorkspace.openWorkspace(id).catch(() => notice('failed'))
          } catch { notice('failed') }
        }
        const timeout = setTimeout(() => fail('expired'), 30_000)
        cleanups.push(() => clearTimeout(timeout), workspaces.list.subscribe(navigate), sessions.list.subscribe(navigate))
        void api.rpc('claim', { key }).then(value => {
          if (!value) return fail('expired')
          target = value
          navigate()
        }, () => fail('failed'))
        return finish
      }, 'ui-ex: navigate once after both catalogs arrive')
    }

    // The row menu services normally exist when the suite receives its switches. On a cold
    // start defer installation until all dependencies have mounted, without polling the DOM.
    const services = ['contextMenus', 'workspaces', 'sessions', 'uiWorkspace']
    if (services.every(key => ctx.get(key) !== undefined)) register(ctx)
    else ctx.inject(services, register)
  },
})
