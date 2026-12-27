'use strict';

(() => {
  // Allow the read-only log to be copied if the clipboard is unavailable.
  document.addEventListener('selectstart', event => {
    if (!event.target.closest?.('#query, .music-log-text[readonly]')) event.preventDefault();
  });
  const bridge = window.NaBisNative && window.chrome?.webview;
  const mac = window.webkit?.messageHandlers?.nabisWindow;
  if (!bridge && !mac) return;
  document.documentElement.classList.add('native-window');
  const startup = document.createElement('div');
  startup.id = 'startupCover';
  startup.setAttribute('role', 'status');
  startup.innerHTML = '<img src="/logo.svg" alt=""><strong>на бис</strong><span>Готовимся к выходу на сцену</span>';
  document.body.append(startup);
  // The Mac title bar, controls, zoom, drag and resize belong to AppKit.
  // Reserve the same strip in the page, including during WebGL warmup.
  if (mac) {
    // The local UI sends only actions and video IDs. WebKit owns sign-in.
    window.NaBisMusicSite = Object.freeze({
      signIn: () => mac.postMessage('music:login'),
      home: () => mac.postMessage('music:home'),
      open(id) {
        if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{11}$/.test(id))
          throw new Error('Некорректный идентификатор YouTube Music.');
        mac.postMessage('music:track:' + id);
      },
      close: () => mac.postMessage('music:close'),
    });
    document.documentElement.classList.add('mac-window');
    const strip = document.createElement('div');
    strip.id = 'windowBar';
    strip.setAttribute('aria-hidden', 'true');
    document.body.prepend(strip);
    let nativeFull = false;
    const sync = () => document.documentElement.classList.toggle(
      'native-fullscreen', nativeFull || Boolean(document.fullscreenElement));
    window.addEventListener('nabis-fullscreen', event => {
      nativeFull = event.detail === true;
      sync();
    });
    document.addEventListener('fullscreenchange', sync);
    mac.postMessage('state');
    return;
  }
  const send = command => bridge.postMessage('window:' + command);
  const bar = document.createElement('div');
  bar.id = 'windowBar';
  bar.setAttribute('aria-label', 'Управление окном');
  const drag = document.createElement('div');
  drag.className = 'windowDrag';
  drag.setAttribute('aria-hidden', 'true');
  bar.append(drag);
  const paths = {minimize:'M5 12h14', maximize:'M5 5h14v14H5Z',
    restore:'M8 5V3h13v13h-2M3 8h13v13H3Z', close:'M5 5l14 14M5 19 19 5'};
  function button(action, label) {
    const node = document.createElement('button');
    node.type = 'button';
    node.dataset.window = action;
    node.setAttribute('aria-label', label);
    node.title = label;
    node.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="' + paths[action] + '"/></svg>';
    node.addEventListener('click', () => send(action));
    bar.append(node);
    return node;
  }
  button('minimize', 'Свернуть окно');
  const maximize = button('maximize', 'Развернуть окно');
  button('close', 'Закрыть окно');
  document.body.prepend(bar);
  for (const edge of ['n','s','e','w','ne','nw','se','sw']) {
    const grip = document.createElement('div');
    grip.className = 'windowGrip grip-' + edge;
    grip.setAttribute('aria-hidden', 'true');
    grip.addEventListener('pointerdown', event => {
      if (event.button !== 0 || !event.isPrimary) return;
      event.preventDefault();
      send('resize:' + edge);
    });
    document.body.append(grip);
  }
  bridge.addEventListener('message', ({data}) => {
    if (data?.type !== 'window-state') return;
    document.documentElement.classList.toggle('window-maximized', Boolean(data.maximized));
    const label = data.maximized ? 'Восстановить окно' : 'Развернуть окно';
    maximize.setAttribute('aria-label', label);
    maximize.title = label;
    maximize.querySelector('path').setAttribute('d', paths[data.maximized ? 'restore' : 'maximize']);
  });
  document.addEventListener('fullscreenchange', () =>
    document.documentElement.classList.toggle('native-fullscreen', Boolean(document.fullscreenElement)));
  send('state');
})();
