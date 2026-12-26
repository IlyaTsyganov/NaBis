'use strict';

// Listen uses the same native Music audio source as karaoke preparation.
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
    session.abort.abort();
    session.audio.pause();
    session.audio.removeAttribute('src');
    session.audio.load();
    session.panel.remove();
    document.body.classList.remove('listen-open');
    if (restoreFocus && session.trigger?.isConnected) session.trigger.focus({preventScroll: true});
    session.onClose?.();
  }

  function open({videoId, title, artist, onSing, onClose}) {
    if (typeof videoId !== 'string' || !/^[a-zA-Z0-9_-]{11}$/.test(videoId))
      throw new Error('В этой записи нет идентификатора YouTube Music.');
    const trigger = document.activeElement;
    close();
    const panel = element('aside', 'listen-dock');
    panel.setAttribute('aria-label', 'Аудиоплеер YouTube Music');
    const audio = element('audio', 'listen-audio');
    audio.controls = true;
    audio.preload = 'none';
    audio.setAttribute('aria-label', 'Воспроизведение · ' + (title || 'YouTube Music'));
    const session = current = {panel, trigger, onClose, audio, abort: new AbortController()};
    const head = element('div', 'listen-head');
    head.append(element('span', 'listen-source', 'YouTube Music'),
      element('span', 'listen-mode', 'Оригинал'),
      button('close', '', 'Закрыть аудиоплеер', () => close(true)));

    const media = element('div', 'listen-media');
    const record = element('div', 'listen-record');
    record.setAttribute('aria-hidden', 'true');
    record.append(element('span', 'listen-record-label', 'на бис'));
    const status = element('p', 'listen-status', 'Подключаюсь к YouTube Music…');
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    media.append(record, audio, status);

    const copy = element('div', 'listen-copy');
    const heading = element('h2', 'listen-title', title || 'Запись YouTube Music');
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
    const link = element('a', 'listen-link', 'Открыть в YouTube Music');
    link.href = 'https://music.youtube.com/watch?v=' + videoId;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.append(glyph('link'));
    // Let the browser finish the user-initiated navigation first.
    link.addEventListener('click', () => setTimeout(() => {
      if (current === session) close(true);
    }, 0));
    copy.append(actions, link);
    panel.append(head, media, copy);
    document.body.classList.add('listen-open');
    document.body.insertBefore(panel, document.querySelector('main'));
    if (getComputedStyle(panel).position !== 'fixed')
      panel.scrollIntoView({block: 'start', behavior: 'instant'});
    head.lastElementChild.focus({preventScroll: true});

    const say = text => { if (current === session) status.textContent = text; };
    audio.addEventListener('playing', () => { say('Воспроизведение оригинала'); media.classList.add('is-playing'); });
    audio.addEventListener('pause', () => { say('Пауза'); media.classList.remove('is-playing'); });
    audio.addEventListener('waiting', () => say('Буферизация…'));
    audio.addEventListener('ended', () => { say('Запись завершена'); media.classList.remove('is-playing'); });
    audio.addEventListener('error', async () => {
      media.classList.remove('is-playing');
      let message = 'Не удалось воспроизвести аудиопоток. Открой запись заново.';
      if (session.statusUrl) {
        try {
          const response = await fetch(session.statusUrl, {signal: session.abort.signal});
          const details = await response.json();
          if (details.error) message = details.error;
        } catch (_) {}
      }
      say(message);
    });
    session.ready = (async () => {
      try {
        const response = await fetch('/api/listen', {
          method: 'POST', headers: {'Content-Type': 'application/json', 'X-NaBis': '1'},
          body: JSON.stringify({videoId}), signal: session.abort.signal,
        });
        const source = await response.json();
        if (!response.ok) throw new Error(source.error || 'YouTube Music не ответил.');
        if (current !== session) return;
        if (!/^\/listen\/[a-f0-9]{20}$/.test(source.url || '') ||
            !/^\/api\/listen\/[a-f0-9]{20}$/.test(source.statusUrl || ''))
          throw new Error('Не удалось открыть аудиопоток YouTube Music.');
        session.statusUrl = source.statusUrl;
        audio.src = source.url;
        say('Загружаю аудиопоток…');
        try { await audio.play(); }
        catch (error) {
          if (error.name === 'NotAllowedError') say('Нажми ▶, чтобы начать воспроизведение.');
          else if (current === session) say('Не удалось воспроизвести аудиопоток. Открой запись заново.');
        }
      } catch (error) {
        if (error.name !== 'AbortError') say(error.message);
      }
    })();
    return session.ready;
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
