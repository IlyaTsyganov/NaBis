'use strict';

// Only an explicit Listen action creates an iframe. There is no remote
// script in the host page, and the karaoke engine never reads the iframe.
window.NaBisListen = (() => {
  let current = null;
  const paths = {
    close: 'M6 6l12 12M6 18 18 6',
    search: 'M17.5 10.5a7 7 0 1 1-14 0 7 7 0 0 1 14 0ZM16 16l5 5',
    mic: 'M9 5a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0ZM5 10v1a7 7 0 0 0 14 0v-1M12 18v4M9 22h6',
    link: 'M6 18 18 6M6 6h12v12',
  };

  function element(tag, style, text) {
    const node = document.createElement(tag);
    node.className = style;
    if (text) node.textContent = text;
    return node;
  }

  function glyph(name) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', paths[name]);
    svg.append(path);
    return svg;
  }

  function button(name, text, label, action) {
    const node = element('button', 'listen-' + name);
    node.type = 'button';
    node.title = label;
    node.setAttribute('aria-label', label);
    node.append(glyph(name));
    if (text) node.append(text);
    node.addEventListener('click', action);
    return node;
  }

  function close(restoreFocus = false) {
    const session = current;
    if (!session) return;
    current = null;
    session.panel.remove(); // Stop playback and dispose of the browsing context.
    document.body.classList.remove('listen-open');
    if (restoreFocus && session.trigger?.isConnected) session.trigger.focus({preventScroll: true});
    session.onClose?.();
  }

  function open({videoId, title, artist, onSing, onClose}) {
    if (typeof videoId !== 'string' || !/^[a-zA-Z0-9_-]{11}$/.test(videoId))
      throw new Error('В этой записи нет ссылки на плеер YouTube.');
    const trigger = document.activeElement;
    close();
    const panel = element('aside', 'listen-dock');
    panel.setAttribute('aria-label', 'Оригинал на YouTube');
    const session = current = {panel, trigger, onClose};
    const head = element('div', 'listen-head');
    head.append(element('span', 'listen-source', 'YouTube'),
      element('span', 'listen-mode', 'Оригинал'),
      button('close', '', 'Закрыть плеер YouTube', () => close(true)));

    const frame = element('iframe', 'listen-video');
    frame.title = 'YouTube · ' + (title || 'Оригинал');
    frame.referrerPolicy = 'strict-origin-when-cross-origin';
    frame.allow = 'autoplay; encrypted-media; fullscreen; picture-in-picture';
    frame.allowFullscreen = true;

    const copy = element('div', 'listen-copy');
    const heading = element('h2', 'listen-title', title || 'Видео на YouTube');
    heading.title = heading.textContent;
    copy.append(heading);
    if (artist) copy.append(element('p', 'listen-artist', artist));
    const actions = element('div', 'listen-actions');
    if (typeof onSing === 'function') {
      const sing = button('mic', 'Спеть', 'Спеть', () => {
        if (current !== session) return;
        // Stop the original before handing back to the host's preparation UI.
        const triggerRect = sing.getBoundingClientRect();
        close();
        onSing(triggerRect);
      });
      sing.classList.add('accent');
      actions.append(sing);
    }
    const query = document.getElementById('query');
    if (query) {
      actions.append(button('search', 'К поиску', 'К поиску', () => {
        query.focus({preventScroll: true});
        query.select();
        query.scrollIntoView({block: 'center', behavior: 'instant'});
      }));
    }
    const link = element('a', 'listen-link', 'Открыть на YouTube');
    link.href = 'https://www.youtube.com/watch?v=' + videoId;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.append(glyph('link'));
    // Let the browser finish the user-initiated navigation first.
    link.addEventListener('click', () => setTimeout(() => {
      if (current === session) close(true);
    }, 0));
    copy.append(actions, link);
    panel.append(head, frame, copy);
    document.body.classList.add('listen-open');
    document.body.insertBefore(panel, document.querySelector('main'));
    if (getComputedStyle(panel).position !== 'fixed')
      panel.scrollIntoView({block: 'start', behavior: 'instant'});
    head.lastElementChild.focus({preventScroll: true});

    // Keep YouTube's standard controls and branding visible. On small screens
    // where the frame cannot be seen, leave playback to the built-in Play button.
    const box = frame.getBoundingClientRect();
    const width = Math.max(0, Math.min(box.right, innerWidth) - Math.max(box.left, 0));
    const height = Math.max(0, Math.min(box.bottom, innerHeight) - Math.max(box.top, 0));
    const autoplay = !document.hidden && width * height > box.width * box.height / 2;
    frame.src = 'https://www.youtube-nocookie.com/embed/' + videoId +
      '?playsinline=1&controls=1&autoplay=' + Number(autoplay);
  }

  window.addEventListener('keydown', (event) => {
    if (!current || event.defaultPrevented || event.isComposing || document.fullscreenElement) return;
    if (event.key !== 'Escape' || event.target.isContentEditable ||
        /^(INPUT|SELECT|TEXTAREA)$/.test(event.target.tagName)) return;
    event.preventDefault();
    close(true);
  });
  window.addEventListener('pagehide', () => close());
  return {open, close, active: () => current !== null};
})();
