'use strict';

// Suggestions never enqueue songs. Only the explicit Prepare/Play buttons do.
(() => {
  const form = $('search'),
    input = $('query'),
    panel = $('hintPanel'),
    list = $('suggestions');
  const submit = $('find');
  let refreshResults, restoredResults = false;
  function showSubmit() {
    submit.querySelector('span').textContent = submit.disabled ? tr('Ищу…') : tr('Найти');
  }
  i18n.onChange(() => {
    showSubmit();
    refreshResults?.(restoredResults);
  });
  let highlighted = -1,
    hints = [],
    selected = null,
    composing = false;
  let localTimer,
    netTimer,
    queryGeneration = 0,
    controller = null;
  const text = () => input.value.trim().replace(/\s+/g, ' ');
  const service = () => $('source').value;
  const normalize = (s) =>
    s
      .toLocaleLowerCase()
      .replace(/ё/g, 'е')
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim();
  const isLink = (q) =>
    /^(?:[a-z][a-z0-9+.-]*:\/\/|\/\/|(?:[a-z0-9-]+\.)+[a-z]{2,}\/)/i.test(q);
  const identity = (t) => t.videoId || normalize(t.artist) + '|' + normalize(t.title);
  const recent = new Map();

  function stop() {
    ++queryGeneration;
    clearTimeout(localTimer);
    clearTimeout(netTimer);
    controller?.abort();
    controller = null;
    submit.disabled = false;
    showSubmit();
    $('matches').removeAttribute('aria-busy');
  }

  function closePanel() {
    panel.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
    highlighted = -1;
    hints = [];
    list.replaceChildren();
    $('lookupStatus').textContent = '';
  }

  function cancelHints() {
    if ($('results').hidden) stop();
    closePanel();
  }

  function clearResults() {
    refreshResults = null;
    restoredResults = false;
    $('results').hidden = true;
    main.classList.remove('hasResults');
    $('matches').replaceChildren();
  }

  // Save an in-memory result snapshot when the user enters karaoke.
  // Restoring it should not run an online search or rewrite search history.
  window.NaBisSearchSnapshot = () => {
    const value = input.value, attrs = {...input.dataset}, chosen = selected;
    const results = refreshResults, keep = $('keepTrack').checked, svc = service();
    const hidden = $('results').hidden;
    return () => {
      if (value === input.value && results === refreshResults && service()===svc) return;
      stop(); closePanel(); clearResults();
      input.value = value;
      delete input.dataset.artist; delete input.dataset.title;
      Object.assign(input.dataset,attrs);
      selected = chosen;
      $('source').value=svc;
      $('emptyQuery').hidden = !value;
      if (!hidden && results) {
        $('results').hidden = false;
        main.classList.add('hasResults');
        $('keepTrack').checked = keep;
        refreshResults = results;
        restoredResults = true;
        refreshResults(true);
      }
    };
  };
  function mark(index) {
    highlighted = index;
    [...list.children].forEach((el, i) => el.setAttribute('aria-selected', String(index === i)));
    if (index >= 0) {
      input.setAttribute('aria-activedescendant', 'suggestion-' + index);
      list.children[index]?.scrollIntoView({ block: 'nearest' });
    } else input.removeAttribute('aria-activedescendant');
  }

  function showHints(items, message = '') {
    const activeHint = hints[highlighted];
    hints = items.slice(0, 6);
    list.innerHTML = hints
      .map((item, i) => {
        const tag = item.videoId
          ? time(item.duration)
          : item.ready
            ? tr(item.source)
            : item.why === 'possible'
              ? tr('Возможно')
              : '';
        const glyph = item.videoId ? 'play' : item.ready ? 'disk' : 'music';
        return `<div class="hint" id="suggestion-${i}" role="option" data-index="${i}" aria-selected="false">
        <i>${window.NaBisDesk?.image(item, glyph) || icon(glyph)}</i>${name(item, item.videoId && item.uploader !== item.artist ? item.uploader || item.album || '' : '')}
        ${tag ? `<span class="hint-label">${esc(tag)}</span>` : ''}<i class="pickArrow">${icon('up')}</i>
      </div>`;
      })
      .join('');
    $('hintNote').hidden = !message;
    $('hintNote').textContent = message;
    $('lookupStatus').textContent = hints.length ? tr('Подсказок найдено — ') + hints.length : message;
    panel.hidden = !(message || hints.length);
    input.setAttribute('aria-expanded', String(!panel.hidden));
    mark(activeHint ? hints.findIndex((x) => identity(x) === identity(activeHint)) : -1);
  }

  function updateHints() {
    if (composing || !live) return;
    const q = text(),
      norm = normalize(q);
    const previous = hints;
    stop();
    closePanel();
    if (isLink(q)) return;
    if (norm.length < 2 || !$('results').hidden) return;
    const gen = queryGeneration;
    const signal = (controller = new AbortController()).signal;
    const current = () =>
      gen === queryGeneration && !signal.aborted && input === document.activeElement && text() === q;
    const online = pref.get('onlineHints', true);
    const cacheKey = service() + ':' + norm;
    const hit = recent.get(cacheKey);
    const fresh = hit && Date.now() - hit.timestamp < 60000;
    let local = data.tracks
      .filter((t) => identity(t).replace('|', ' ').includes(norm))
      .map((t) => ({
        ...t,
        ready: true,
        source: t.temporary ? 'Не сохранённые' : 'Мои песни',
      }));
    let remote = !online
      ? []
      : fresh
        ? hit.items
        : previous.filter((t) => !t.ready && identity(t).replace('|', ' ').includes(norm));
    let finished = !!fresh,
      warning = '';
    const paint = () => {
      if (!current()) return;
      const seen = new Set(),
        combined = [];
      for (const row of [...local, ...remote]) {
        if (!seen.has(identity(row))) {
          seen.add(identity(row));
          combined.push(row);
        }
      }
      if (combined.length) {
        const same =
          hints.length === Math.min(6, combined.length) &&
          hints.every(
            (t, i) =>
              identity(t) === identity(combined[i]) &&
              t.cover === combined[i].cover &&
              t.ready === combined[i].ready &&
              t.why === combined[i].why,
          );
        if (!same) showHints(combined);
      } else if (!online) closePanel();
      else if (finished) showHints([], warning || tr('Пока нет совпадений. Введи ещё пару слов.'));
      else showHints([], tr('Ищу песни…'));
    };
    if (local.length || remote.length || fresh) paint();
    localTimer = setTimeout(async () => {
      if (!current()) return;
      try {
        local = await api('library-search', { query: q }, signal);
      } catch {
        if (signal.aborted) return;
      }
      if (local.length || finished) paint();
    }, 75);
    if (fresh || !online) return;
    netTimer = setTimeout(async () => {
      if (!current()) return;
      paint();
      try {
        const until = Date.now() + 14500;
        while (current()) {
          const result = await api(
            'search',
            { query: q, service: service(), suggest: true, progressive: true },
            signal,
          );
          if (!current()) return;
          const items = Array.isArray(result) ? result : result.items;
          if (!result.more || items.length) remote = items;
          if (!result.more) {
            if (recent.size >= 36) recent.delete(recent.keys().next().value);
            recent.set(cacheKey, { timestamp: Date.now(), items: remote });
            break;
          }
          paint();
          if (Date.now() >= until) {
            warning = tr('Каталоги долго отвечают. Нажми «Найти», чтобы повторить поиск.');
            break;
          }
          await new Promise((done) => setTimeout(done, 210));
        }
      } catch {
        if (signal.aborted) return;
        warning = tr('Подсказки из сети недоступны. Нажми «Найти» или вставь ссылку на YouTube.');
      }
      finished = true;
      paint();
    }, 320);
  }

  function resultRow(r) {
    if (r.unavailable) {
      const manual = service() !== 'auto';
      const msg = manual
        ? tr('В этом сервисе запись не нашлась.')
        : tr('Название найдено. Подходящую запись подобрать не удалось. Вставь ссылку на YouTube.');
      const btn = manual
        ? `<button data-retry="all">${tr('Искать везде')}</button>`
        : `<button data-retry="youtube">${tr('На YouTube')}</button>`;
      return `<div class="row track"><div class="stretch"><strong>${esc(r.title)}</strong><small>${esc(r.artist)} · ${msg}</small></div>${btn}</div>`;
    }
    const meta = [r.artist, r.ready ? '' : r.album, r.duration ? time(r.duration) : ''].filter(Boolean);
    const origin = r.ready
      ? [tr(r.source), backingLabel(byId[r.id] || r)].filter(Boolean).join(' · ')
      : [tr(r.source), r.uploader ? (r.videoId ? tr('Канал ') : tr('Загрузил ')) + r.uploader : '']
          .filter(Boolean)
          .join(' · ');
    let explanation = '';
    if (r.why === 'words') explanation = `<span class="match-badge">${tr('По словам')}</span>`;
    else if (r.why === 'possible') explanation = `<span class="match-badge maybe">${tr('Возможно')}</span>`;
    if (r.videoId && /^[\w-]{11}$/.test(r.videoId)) {
      if (!r.ready && r.service !== 'yt' && options.studio !== false)
        explanation += `<small class="release-origin">${tr('Звук подберём из студийной записи')}</small>`;
      if (!window.NaBisDesktop) explanation += `<a class="watch-video" href="https://www.youtube.com/watch?v=${r.videoId}" target="_blank" rel="noreferrer noopener">${tr('Проверить ролик ↗')}</a>`;
    }
    if (r.reference)
      explanation += `<small class="release-origin">${tr('Для караоке подберём отдельную студийную запись')}</small>`;
    if (r.externalUrl && /^https:\/\/(?:music\.apple\.com|open\.spotify\.com|vkvideo\.ru|rutube\.ru)\//.test(r.externalUrl))
      explanation += `<a class="watch-video" href="${esc(r.externalUrl)}" target="_blank" rel="noreferrer noopener">${tr('Открыть на сайте ↗')}</a>`;
    const source = window.NaBisSidebar && !r.ready
      ? ` data-service="${esc(r.service)}" data-recording="${esc(r.recording)}" data-video-id="${esc(r.videoId)}" data-external-url="${esc(r.externalUrl)}"` : '';
    const metadata = `data-id="${esc(r.id)}" data-track-title="${esc(r.title)}" data-artist="${esc(r.artist)}"${source}`;
    const details = window.NaBisSidebar && r.ready ? round('dots','info',tr('Действия с песней'),r.id) : '';
    const action = r.ready
      ? `${round('add', 'add', tr('В очередь'), r.id)}<button class="accent" data-act="play" ${metadata}>${tr('Спеть')}</button>`
      : `${window.Encore ? round('add','enqueue',tr('Подготовить и добавить в очередь'),r.id) : ''}<button data-act="prepare" ${metadata} class="accent">${window.Encore ? tr('Спеть') : tr('Подготовить')}</button>`;
    return `<div class="row track">${window.NaBisDesk?.tiles(r) || ''}<div class="stretch">
       <strong title="${esc(r.title)}">${esc(r.title)}</strong><small title="${esc(meta.join(' · '))}">${esc(meta.join(' · '))}</small>${origin ? `<small class="release-origin" title="${esc(origin)}">${esc(origin)}</small>` : ''}${explanation}
       </div>${window.NaBisDesk?.favoriteButton(r) || ''}${action}${details}</div>`;
  }

  async function find(pick = null) {
    const q = (service() === 'yt' && pick?.videoId && pick._query) || text();
    if (!normalize(q)) {
      input.focus();
      notify(tr('Введи название, исполнителя или несколько слов.'));
      return;
    }
    window.NaBisDesk?.searched(q);
    const link = isLink(q);
    const from = link ? 'auto' : service();
    stop();
    closePanel();
    if (pick && window.NaBisSidebar?.returnToSong(pick)) return;
    const gen = queryGeneration;
    const signal = (controller = new AbortController()).signal;
    if (pick) {
      selected = {...pick, _query:q};
      input.value = pick.artist + ' — ' + pick.title;
      input.dataset.artist = pick.artist;
      input.dataset.title = pick.title;
      $('emptyQuery').hidden = false;
    }
    input.blur();
    $('keepTrack').checked = false;
    $('keepChoice').hidden = true;
    $('results').hidden = false;
    main.classList.add('hasResults');
    let ready = [],
      rows = [],
      pending = !pick?.ready,
      error = '';
    const renderRows = (restored=false) => {
      if (!restored && (gen !== queryGeneration || signal.aborted)) return;
      $('matchTitle').textContent = pick?.ready || (link && rows[0]?.ready)
        ? tr('Можно петь')
        : pick
          ? tr('Выбери запись')
          : tr('Результаты поиска');
      const waiting = pending && !restored
        ? `<p class="looking">${from === 'auto' ? tr('Проверяю доступные записи') : tr('Ищу в ') + esc(tr(flags.services[from]))}…</p>`
        : '';
      let extra = error ? `<p class="muted">${esc(i18n.message(error))}</p>` : waiting;
      if (!rows.length && !ready.length && !error && !pending) {
        extra =
          from === 'youtube'
            ? `<p>${tr('Подходящие ролики не нашлись. Попробуй другое название или вставь ссылку на видео.')}</p>`
            : `<p>${tr('Запись не нашлась. Попробуй другую строчку, уточни название или смени источник.')}</p>`;
      }
      const visible = rows.filter(
        (r) => !r.unavailable || !ready.some((t) => identity(t) === identity(r)),
      );
      $('keepChoice').hidden = !visible.some((r) => !r.unavailable && !r.ready);
      $('matches').innerHTML = ready.map(resultRow).join('') + visible.map(resultRow).join('') + extra;
      window.NaBisLibrary?.markCurrent();
      const retry = $('matches').querySelector('[data-retry]');
      const missing = visible.find((r) => r.unavailable);
      if (retry && missing)
        retry.onclick = guard(async () => {
          if (retry.dataset.retry === 'all') {
            $('source').value = 'auto';
            pref.set('service', 'auto');
            await find(missing);
          } else {
            await searchVideos(missing);
          }
        });
      $('matches').setAttribute('aria-busy', String(pending && !restored));
    };
    restoredResults = false;
    refreshResults = renderRows;
    if (pick?.ready) {
      ready = [pick];
      renderRows();
      return;
    }
    submit.disabled = true;
    showSubmit();
    renderRows();
    const library = link
      ? Promise.resolve()
      : api('library-search', { query: pick ? input.value : q }, signal)
          .then((hits) => {
            if (gen !== queryGeneration) return;
            ready = hits;
            renderRows();
          })
          .catch(() => {});
    try {
      rows = await api(
        'search',
        {
          query: q,
          service: from,
          studio: options.studio !== false,
          minus: options.minus,
          separator: options.separator,
          selected: pick ? { artist: pick.artist, title: pick.title, videoId: pick.videoId } : null,
        },
        signal,
      );
      if (gen !== queryGeneration || signal.aborted) return;
      if (link && rows[0]) {
        input.dataset.artist = rows[0].artist;
        input.dataset.title = rows[0].title;
      }
      if (!rows.length && pick) rows = [{ ...pick, unavailable: true }];
    } catch (e) {
      if (signal.aborted) return;
      error = e.sourceMessage || e.message;
    } finally {
      if (gen === queryGeneration) {
        await library;
        if (gen === queryGeneration) {
          pending = false;
          submit.disabled = false;
          showSubmit();
          renderRows();
        }
      }
    }
  }

  async function searchVideos(track) {
    window.NaBisSidebar?.revealSearch();
    $('source').value = 'youtube';
    input.value = track.artist + ' — ' + track.title;
    await find({ artist: track.artist, title: track.title });
    $('results').scrollIntoView({ block: 'start' });
  }
  $('jobs').addEventListener(
    'click',
    guard(async (e) => {
      const retry = e.target.closest('[data-videos]');
      if (!retry) return;
      const job = data.jobs.find((j) => j.id === retry.dataset.videos);
      if (job) await searchVideos(job);
    }),
  );

  function changed() {
    selected = null;
    delete input.dataset.artist;
    delete input.dataset.title;
    $('emptyQuery').hidden = !input.value;
    clearResults();
    updateHints();
  }
  input.addEventListener('compositionstart', () => {
    composing = true;
    cancelHints();
  });
  input.addEventListener('compositionend', () => {
    composing = false;
    changed();
  });
  input.addEventListener('input', () => {
    if (!composing) changed();
  });
  input.addEventListener('focus', () => {
    if ($('results').hidden) updateHints();
  });
  input.addEventListener('click', () => {
    if (panel.hidden && !controller && $('results').hidden) updateHints();
  });
  input.addEventListener('keydown', (e) => {
    if (composing || e.isComposing) return;
    if (e.key === 'Escape' && panel.hidden && window.NaBisSidebar?.open()) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (!panel.hidden) cancelHints();
      else if (!$('results').hidden) {
        stop();
        clearResults();
      } else {
        input.value = '';
        changed();
      }
    } else if (['ArrowDown', 'ArrowUp'].includes(e.key)) {
      e.preventDefault();
      if (panel.hidden) {
        if ($('results').hidden) updateHints();
        return;
      }
      if (!hints.length) return;
      mark(
        e.key === 'ArrowDown'
          ? (highlighted + 1) % hints.length
          : highlighted <= 0
            ? hints.length - 1
            : highlighted - 1,
      );
    } else if (e.key === 'Enter' && highlighted >= 0) {
      e.preventDefault();
      guard(find)(hints[highlighted]);
    } else if (e.key === 'Tab') cancelHints();
  });
  form.addEventListener(
    'submit',
    guard(async (e) => {
      e.preventDefault();
      if (!composing) await find(selected);
    }),
  );
  list.addEventListener('mousedown', (e) => e.preventDefault());
  list.addEventListener(
    'click',
    guard(async (e) => {
      const row = e.target.closest('[data-index]');
      if (row && hints[row.dataset.index]) await find(hints[row.dataset.index]);
    }),
  );
  document.addEventListener('pointerdown', (e) => {
    if (!form.contains(e.target)) cancelHints();
  });
  form.addEventListener('focusout', (e) => {
    if (e.relatedTarget && !form.contains(e.relatedTarget)) cancelHints();
  });
  click('emptyQuery', () => {
    input.value = '';
    changed();
    input.focus();
  });
  click('clear', () => {
    stop();
    clearResults();
    closePanel();
  });
  $('source').onchange = () => {
    pref.set('service', service());
    selected = null;
    const refresh = !$('results').hidden && text();
    stop();
    closePanel();
    if (refresh) guard(find)(selected);
  };
})();
