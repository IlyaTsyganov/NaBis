'use strict';

// Audio preview uses the local Music endpoint on every desktop host.
window.NaBisListen = (() => {
  let current = null;
  const paths = {
    play: 'M6 4L20 12 6 20Z',
    pause: 'M7 5H9V19H7ZM15 5H17V19H15Z',
    sound: 'M3 9H7L12 5V19L7 15H3ZM16 8Q20 12 16 16M19 5Q26 12 19 19',
    quiet: 'M3 9H7L12 5V19L7 15H3ZM16 9L22 15M22 9L16 15',
    close: 'M6 6l12 12M6 18 18 6',
    search: 'M17.5 10.5a7 7 0 1 1-14 0 7 7 0 0 1 14 0ZM16 16l5 5',
    mic: 'M9 5a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0ZM5 10v1a7 7 0 0 0 14 0v-1M12 18v4M9 22h6',
    file: 'M3 19V5h7l2 3h9v11H3Z',
    link: 'M6 18 18 6M6 6h12v12',
  };

  function element(tag, style, text) {
    const node = document.createElement(tag);
    node.className = style;
    if (text) node.textContent = text;
    return node;
  }

  // Only a server-generated summary is copied. Do not copy URLs or UI text.
  function addDiagnostic(parent, line) {
    if (typeof line !== 'string' || !line.startsWith('NaBis ')) return;
    const box = element('div', 'music-log');
    const copy = element('button', 'sub', tr('Скопировать лог'));
    copy.type = 'button';
    const details = element('details', 'music-log-view');
    const field = element('textarea', 'music-log-text');
    field.readOnly = true;
    field.rows = 5;
    field.setAttribute('aria-label', tr('Диагностика YouTube Music'));
    field.value = line;
    details.append(element('summary', '', tr('Показать лог')), field);
    copy.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(line);
        copy.textContent = tr('Лог скопирован');
      } catch (_) {
        details.open = true;
        field.focus();
        field.select();
        copy.textContent = tr('Скопируй выделенный текст');
      }
    });
    box.append(copy, details);
    parent.append(box);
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

  function seconds(n) {
    return Number.isFinite(n) && n > 0 && n <= 86400 ? n : 0;
  }

  function clock(value) {
    const n = Math.floor(value);
    return Math.floor(n / 60) + ':' + String(n % 60).padStart(2, '0');
  }

  // Native media controls can estimate the wrong end of a fragmented MP4.
  // Compare metadata for this exact result, retaining the audio clock for position.
  function lengthOf(source, catalog, native) {
    const track = seconds(source.trackSeconds);
    const audio = seconds(source.duration);
    const agrees = (a, b) => a && b && Math.abs(a - b) <= 2;
    if (agrees(catalog, track) || agrees(catalog, audio)) return catalog;
    if (agrees(track, audio) || agrees(track, native)) return track;
    if (agrees(catalog, native)) return catalog;
    return track || audio || catalog || native;
  }

  function transport(session, catalogSeconds, start) {
    const {audio} = session;
    const catalog = seconds(catalogSeconds);
    const bar = element('div', 'listen-transport');
    bar.setAttribute('role', 'group');
    bar.setAttribute('aria-label', tr('Управление прослушиванием'));
    const toggle = button('play', '', tr('Воспроизвести'), () => {
      if (audio.paused || audio.ended) {
        if (audio.ended) audio.currentTime = 0;
        start();
      } else audio.pause();
    });
    const elapsed = element('span', 'listen-time', '0:00');
    const total = element('span', 'listen-time', '–:––');
    const seek = element('input', 'listen-scrub');
    seek.type = 'range';
    seek.min = 0;
    seek.step = 0.1;
    seek.setAttribute('aria-label', tr('Позиция в записи'));
    const mute = button('sound', '', tr('Выключить звук'), () => {
      if (!audio.volume) { audio.volume = 1; audio.muted = false; }
      else audio.muted = !audio.muted;
      updateVolume();
    });
    const volume = element('input', 'listen-volume');
    volume.type = 'range';
    volume.min = 0;
    volume.max = 1;
    volume.step = 0.01;
    volume.setAttribute('aria-label', tr('Громкость прослушивания'));
    bar.append(audio);
    bar.append(toggle, elapsed, seek, total, mute, volume);
    bar.hidden = true;

    function icon(node, path, label) {
      node.title = label;
      node.setAttribute('aria-label', label);
      node.replaceChildren(glyph(path));
    }
    function updateVolume() {
      const quiet = audio.muted || !audio.volume;
      icon(mute, quiet ? 'quiet' : 'sound', quiet ? tr('Включить звук') : tr('Выключить звук'));
      volume.value = quiet ? 0 : audio.volume;
      volume.style.setProperty('--ratio', (volume.value * 100) + '%');
    }
    volume.addEventListener('input', () => {
      audio.volume = Number(volume.value);
      audio.muted = false;
      updateVolume();
    });
    audio.addEventListener('volumechange', updateVolume);
    updateVolume();
    let length = 0, reported = false;
    const live = () => current === session && !session.failed;
    function position() {
      if (!live()) return;
      const value = audio.ended && length ? length : seconds(audio.currentTime);
      elapsed.textContent = clock(value);
      seek.value = Math.min(value, length);
      seek.style.setProperty('--ratio', (length ? 100 * seek.value / length : 0) + '%');
      seek.setAttribute('aria-valuetext', elapsed.textContent + tr(' из ') + total.textContent);
    }
    function refresh() {
      if (!live() || !session.source) return;
      const native = seconds(audio.duration);
      length = lengthOf(session.source, catalog, native);
      seek.disabled = !length || !audio.readyState;
      seek.max = length || 1;
      total.textContent = length ? clock(Math.round(length)) : '–:––';
      position();
      const readings = [native, catalog, seconds(session.source.duration),
        seconds(session.source.trackSeconds)].filter(Boolean);
      if (reported || !native || audio.readyState < 1 ||
          Math.max(...readings) - Math.min(...readings) <= 2) return;
      reported = true;
      fetch(session.statusUrl + '/duration', {
        method:'POST', headers:{'Content-Type':'application/json', 'X-NaBis':'1'},
        body:JSON.stringify({native:Math.round(native), catalog:Math.round(catalog), shown:Math.round(length)}),
      }).catch(() => {});
    }
    seek.addEventListener('input', () => {
      if (!live() || seek.disabled) return;
      audio.currentTime = Math.min(length, Math.max(0, Number(seek.value)));
      position();
    });
    for (const event of ['loadedmetadata', 'durationchange', 'canplay'])
      audio.addEventListener(event, refresh);
    for (const event of ['timeupdate', 'seeked'])
      audio.addEventListener(event, position);
    return {
      show() { bar.hidden = false; refresh(); },
      hide() { bar.hidden = true; },
      playing() { icon(toggle, 'pause', tr('Пауза')); refresh(); },
      paused() { icon(toggle, 'play', tr('Воспроизвести')); position(); },
      bar,
    };
  }

  function close(restoreFocus = false) {
    const session = current;
    if (!session) return;
    current = null;
    session.cancelWatch();
    session.abort.abort();
    session.audio.pause();
    session.audio.removeAttribute('src');
    session.audio.load();
    session.panel.remove();
    document.body.classList.remove('listen-open');
    if (restoreFocus && session.trigger?.isConnected) session.trigger.focus({preventScroll: true});
    session.onClose?.();
  }

  function open({videoId, title, artist, cover, catalogSeconds, saved, onSing, onClose, onFile}) {
    if (typeof videoId !== 'string' || !/^[a-zA-Z0-9_-]{11}$/.test(videoId))
      throw new Error(tr('В этой записи нет идентификатора YouTube Music.'));
    const trigger = document.activeElement;
    close();
    const panel = element('aside', 'listen-dock');
    panel.setAttribute('aria-label', tr('Аудиоплеер YouTube Music'));
    const audio = element('audio', 'listen-audio');
    audio.controls = false;
    audio.preload = 'none';
    audio.setAttribute('aria-label', tr('Воспроизведение · ') + (title || 'YouTube Music'));
    const session = current = {panel, audio, trigger, onClose, abort: new AbortController()};
    const head = element('div', 'listen-head');
    head.append(element('span', 'listen-source', 'YouTube Music'),
      element('span', 'listen-mode', tr('Оригинал')),
      button('close', '', tr('Закрыть плеер'), () => close(true)));

    const media = element('div', 'listen-media');
    const record = element('div', 'listen-record');
    record.setAttribute('aria-hidden', 'true');
    const image = cover && window.NaBisDesk?.image({cover}, 'record');
    const label = element('span', 'listen-record-label', image ? '' : tr('на бис'));
    if (image) label.insertAdjacentHTML('beforeend', image);
    record.append(label);
    const status = element('p', 'listen-status', tr('Подключаюсь к YouTube Music…'));
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    const controls = transport(session, catalogSeconds, startAudio);
    media.append(record, controls.bar, status);

    const copy = element('div', 'listen-copy');
    const heading = element('h2', 'listen-title', title || tr('Запись YouTube Music'));
    heading.title = heading.textContent;
    copy.append(heading);
    if (artist) copy.append(element('p', 'listen-artist', artist));
    const actions = element('div', 'listen-actions');
    let sing;
    if (typeof onSing === 'function') {
      sing = button('mic', tr('Спеть'), tr('Спеть'), () => {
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
      actions.append(button('search', tr('К поиску'), tr('К поиску'), () => {
        query.focus({preventScroll: true});
        query.select();
        query.scrollIntoView({block: 'center', behavior: 'instant'});
      }));
    }
    const file = button('file', tr('Выбрать свой файл'), tr('Выбрать свой файл'), () => {
      if (current !== session || !onFile) return;
      close();
      onFile({title, artist});
    });
    file.hidden = true;
    if (onFile) actions.append(file);
    const link = element('a', 'listen-link');
    const linkText = element('span', '', tr('Открыть в YouTube Music'));
    link.href = 'https://music.youtube.com/watch?v=' + videoId;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.append(linkText, glyph('link'));
    link.addEventListener('click', (event) => {
      if (window.NaBisMusicSite) {
        event.preventDefault();
        if (current !== session) return;
        close(true);
        window.NaBisMusicSite.open(videoId);
        return;
      }
      // In other hosts let the external browser start the navigation first.
      setTimeout(() => { if (current === session) close(true); }, 0);
    });
    copy.append(actions);
    copy.append(link);
    panel.append(head, media, copy);
    document.body.classList.add('listen-open');
    document.body.insertBefore(panel, document.querySelector('main'));
    if (getComputedStyle(panel).position !== 'fixed')
      panel.scrollIntoView({block: 'start', behavior: 'instant'});
    head.lastElementChild.focus({preventScroll: true});

    const active = () => current === session && !session.failed;
    const say = text => { if (active()) status.textContent = text; };
    let watch = 0, pollTimer, deadline;
    session.cancelWatch = () => {
      ++watch;
      clearTimeout(pollTimer);
      clearTimeout(deadline);
      pollTimer = deadline = undefined;
    };
    function fail(message, diagnostic, loginRequired = false) {
      if (!active()) return;
      session.failed = true;
      session.cancelWatch();
      session.abort.abort();
      media.classList.remove('is-playing');
      status.textContent = i18n.message(message);
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      controls.hide();
      if (loginRequired) {
        if (window.NaBisMusicSite) {
          const login = element('button', 'listen-login', tr('Войти в YouTube'));
          login.type = 'button';
          login.addEventListener('click', () => {
            if (current === session) window.NaBisMusicSite.signIn();
          });
          actions.append(login);
          linkText.textContent = tr('Открыть трек в YouTube Music');
          status.textContent += tr(' Вход действует только в окне сайта.');
        } else linkText.textContent = tr('Открыть YouTube Music в браузере');
        if (!saved && sing && onFile) {
          sing.hidden = true;
          status.textContent += tr(' Для караоке выбери свой аудиофайл.');
        }
      }
      file.hidden = !onFile;
      addDiagnostic(media, diagnostic);
    }
    const interrupted = tr('Воспроизведение прервалось. Открой запись заново.');
    // A media response can fail after WebKit has accepted its headers. In
    // that case we may get only "waiting", with no native "error" event.
    function checkStatus(terminal = false) {
      if (!active() || !session.statusUrl) return;
      if (!terminal && deadline !== undefined) return;
      session.cancelWatch();
      const ticket = watch;
      const inspect = async () => {
        let result;
        try {
          const response = await fetch(session.statusUrl, {signal: session.abort.signal, cache: 'no-store'});
          result = await response.json();
        } catch (_) {}
        if (!active() || ticket !== watch) return;
        if (result?.error || terminal) return fail(result?.error || interrupted, result?.diagnostic, result?.loginRequired);
        pollTimer = setTimeout(inspect, 1000);
      };
      deadline = setTimeout(() => {
        if (ticket === watch) fail(terminal ? interrupted : tr('Загрузка аудио остановилась. Открой запись заново.'));
      }, terminal ? 2500 : 20000);
      return inspect();
    }
    audio.addEventListener('playing', () => {
      if (!active()) return;
      session.cancelWatch();
      controls.playing();
      say(tr('Воспроизведение оригинала'));
      media.classList.add('is-playing');
    });
    audio.addEventListener('pause', () => {
      if (!active() || audio.error) return;
      session.cancelWatch();
      controls.paused();
      say(tr('Пауза'));
      media.classList.remove('is-playing');
    });
    audio.addEventListener('waiting', () => {
      if (!active() || audio.paused === true) return;
      media.classList.remove('is-playing');
      say(tr('Буферизация…'));
      return checkStatus();
    });
    audio.addEventListener('stalled', () => {
      // Playback can continue from an existing buffer during a network stall.
      if (audio.readyState < 3 && !audio.paused) return checkStatus();
    });
    audio.addEventListener('ended', () => {
      session.cancelWatch();
      controls.paused();
      say(tr('Запись завершена'));
      media.classList.remove('is-playing');
    });
    audio.addEventListener('error', () => {
      media.classList.remove('is-playing');
      return checkStatus(true);
    });
    async function startAudio() {
      if (!active() || !session.source) return;
      try { await audio.play(); }
      catch (error) {
        if (error.name === 'NotAllowedError') say(tr('Нажми ▶, чтобы начать воспроизведение.'));
        else if (active() && error.name !== 'AbortError') await checkStatus(true);
      }
    }
    session.ready = (async () => {
      try {
        const response = await fetch('/api/listen', {
          method: 'POST', headers: {'Content-Type': 'application/json', 'X-NaBis': '1'},
          body: JSON.stringify({videoId}), signal: session.abort.signal,
        });
        const source = await response.json();
        if (!response.ok) return fail(source.error || tr('YouTube Music не ответил.'), source.diagnostic, source.loginRequired);
        if (current !== session) return;
        if (!/^\/listen\/[a-f0-9]{20}$/.test(source.url || '') ||
            !/^\/api\/listen\/[a-f0-9]{20}$/.test(source.statusUrl || ''))
          throw new Error(tr('Не удалось открыть аудиопоток YouTube Music.'));
        session.statusUrl = source.statusUrl;
        session.source = source;
        audio.src = source.url;
        controls.show();
        say(tr('Загружаю аудиопоток…'));
        await startAudio();
      } catch (error) {
        if (error.name !== 'AbortError') fail(error.message);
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
  return {open, close, addDiagnostic, active: () => current !== null};
})();
