'use strict';

// Desktop library. Store metadata only: a temporary track may disappear when
// the desktop host exits. A missing recording can still be found by name.
window.NaBisDesk = (() => {
  const views = {grid:'Сетка', table:'Таблица'};
  const themes = {light:'Светлая', dark:'Тёмная', system:'Как в системе'};
  const systemDark = matchMedia('(prefers-color-scheme: dark)');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let mode = pref.get('theme', 'system');
  if (!Object.hasOwn(themes, mode)) mode = 'system';
  let presentation;
  const sidebar = document.body.dataset.sidebar != null;
  const guest = sidebar && document.body.dataset.lan != null;
  const controlling = () => guest && live && !display && !!data.tv;
  const pages = {search:'Поиск', ...(sidebar ? {mine:'Мои песни'} : {}),
    history:'История', favorites:'Избранное', queue:'Очередь'};
  const inLibrary = () => view === 'history' || view === 'favorites';
  const read = key => {
    const value = pref.get(key, []);
    return Array.isArray(value) ? value : [];
  };
  // A prepared mix is a separate recording, even for identical display names.
  const key = s => sidebar && s.id ? 'track:' + s.id : JSON.stringify([s.artist || '', s.title || ''].map(v => v.trim().toLowerCase()));
  // A prepared track can reference both a selected video and a studio release.
  // Keep the provider in each key, even when two services use the same ID.
  const sourceKeys = s => [
    s.externalUrl || s.external_url, s.music_id && 'yt:'+s.music_id,
    s.youtube_audio_id && 'youtube:'+s.youtube_audio_id, s.youtube_id && 'youtube:'+s.youtube_id,
    s.videoId && s.service+':'+s.videoId,
    s.recording && 'sc:'+s.recording, ...(s.aliases || [])
  ].filter(Boolean);
  const sourceKey = s => sourceKeys(s)[0] || '';
  let indexedTracks;
  const bySource = new Map();
  const recording = s => {
    if (!sidebar || !s) return s;
    if (byId[s.id]) return byId[s.id];
    if (s.local) return s;
    const refs = sourceKeys(s);
    if (!refs.length) return s;
    // Poll replaces the tracks array, newest first. Index it only on demand.
    if (indexedTracks!==data.tracks) {
      indexedTracks=data.tracks;
      bySource.clear();
      for (const track of indexedTracks)
        for (const source of sourceKeys(track))
          if (!bySource.has(source)) bySource.set(source,track);
    }
    return bySource.get(refs.find(ref=>bySource.has(ref))) || s;
  };
  const favorites = new Map(read('favorites').map(s => [key(s), s]));
  const favoriteId = target => {
    const ref = sidebar && !target.local && !byId[target.id] && sourceKey(target);
    return ref ? 'source:'+ref : key(target);
  };
  // Keep the original bookmarks if the file disappears. While both sources
  // resolve to one prepared ID, show and remove them as a single favorite.
  let groups, groupedTracks;
  function groupedFavorites() {
    if (groups && groupedTracks===data.tracks) return groups;
    groupedTracks=data.tracks;
    groups=new Map();
    for (const [k,item] of [...favorites].reverse()) {
      const target=recording(item), id=favoriteId(target);
      if (!groups.has(id)) groups.set(id,{target,keys:[]});
      groups.get(id).keys.push(k);
    }
    return groups;
  }
  function favoriteGroup(s) {
    const target=recording(s), index=groupedFavorites();
    const group=index.get(favoriteId(target));
    if (group || !sidebar || target.local || byId[target.id]) return group;
    // An expired temporary file can still be found by its exact source.
    // Never use that fallback to identify a different prepared mix.
    const refs=sourceKeys(target);
    if (refs.length) for (const entry of index.values()) {
      const file=entry.target;
      if ((!file.local || file.ephemeral) && !byId[file.id] && sourceKeys(file).some(ref=>refs.includes(ref))) return entry;
    }
  }
  const isFavorite = s => !!favoriteGroup(s);
  let history = read('played'), queries = read('queries');
  let view = 'search', queryList = false, firstLibrary = true;
  changeSearchTitle();
  const labels = {search:'search', mine:'books', history:'history', favorites:'heart', queue:'list'};
  Object.assign(icons, {
    books:'M4 4v16M9 4v16M14 5l6 14',
    clock:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l3 2',
    history:'M3 5v5h5M3 10a9 9 0 1 1 1.8 7.5M12 7v5l3 2',
    heart:'M12 20.5 3.8 12C-1 6.6 6.7.2 12 6.4 17.3.2 25 6.6 20.2 12Z',
    grid:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
    table:'M3 4h18v16H3zM3 9h18M3 14.5h18M9 4v16',
    light:'M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0M12 1.5V4m0 16v2.5M1.5 12H4m16 0h2.5M4.6 4.6l1.8 1.8m11.2 11.2 1.8 1.8m0-14.8-1.8 1.8M6.4 17.6l-1.8 1.8',
    dark:'M20.9 14.3A9.2 9.2 0 0 1 9.7 3.1a9.1 9.1 0 1 0 11.2 11.2Z',
    system:'M4 4h16q2 0 2 2v9q0 2-2 2H4q-2 0-2-2V6q0-2 2-2ZM12 17v4M8 21h8',
    gear:'M10 3h4l.7 2.6 2 .9 2.5-.9 2 3.4-2 2v2l2 2-2 3.4-2.5-.9-2 .9L14 21h-4l-.7-2.6-2-.9-2.5.9-2-3.4 2-2v-2l-2-2 2-3.4 2.5.9 2-.9ZM15.2 12a3.2 3.2 0 1 1-6.4 0 3.2 3.2 0 0 1 6.4 0',
  });

  document.body.dataset.layout = 'gallery';
  const library = $('library').parentElement, queue = $('queue').parentElement;
  library.id = 'collection';
  queue.id = 'lineup';
  $('controls').insertAdjacentHTML('beforebegin',`
    <nav id="deskNav" aria-label="Разделы" hidden>
      ${Object.entries(pages).map(([id,title]) =>
        `<button data-view="${id}" title="${title}" aria-label="${title}">${icon(labels[id])}<span>${title}</span>${id==='queue'?'<b id="queueBadge"></b>':''}</button>`).join('')}
      <button id="desktopSettings" title="Настройки" aria-label="Настройки">${icon('gear')}<span>Настройки</span></button>
    </nav>`);
  function buttons(id, label, options) {
    return `<div id="${id}" class="switchBar" role="group" aria-label="${label}">
      ${Object.entries(options).map(([key,title]) =>
        `<button type="button" value="${key}" aria-label="${title}" title="${title}">${icon(key)}</button>`).join('')}
    </div>`;
  }
  $('controls').insertAdjacentHTML('afterbegin', buttons('themePicker','Тема', themes));
  if (sidebar) $('controls').insertAdjacentHTML('afterbegin',
    `<button id="deskTasks" type="button" aria-controls="sideJobs" aria-expanded="false">
       ${icon('clock')}<span class="controlLabel">Подготовка</span><b></b></button>`);
  library.querySelector('.heading').insertAdjacentHTML('beforeend', buttons('viewPicker','Вид библиотеки', views));
  function pressed(group, value) {
    for (const button of $(group).children)
      button.setAttribute('aria-pressed',String(button.value === value));
  }
  function viewSetting() {
    return `<label><span>${tr('Вид библиотеки')}</span><select name="presentation">
      ${Object.entries(views).map(([id,title]) =>
        `<option value="${id}"${presentation === id ? ' selected' : ''}>${tr(title)}</option>`).join('')}
    </select></label>`;
  }
  $('size').insertAdjacentHTML('afterend',`
    <div id="historyTabs" hidden>
      <button data-tab="played">Песни</button><button data-tab="queries">Запросы</button>
    </div><button hidden class="sub" id="clearHistory">Очистить</button>`);
  // Keep the native label, caret and input in place. Only the two visual
  // hints crossfade, and :placeholder-shown hides both as soon as we type.
  const query = $('query');
  query.placeholder = 'Песня, исполнитель, слова или ссылка';
  query.insertAdjacentHTML('afterend', `<span class="queryHints replacement" aria-hidden="true">
    <span>${query.placeholder}</span><span>${sidebar ? 'Песня или артист' : 'Песня или исполнитель'}</span>
  </span>`);
  $('search').querySelector('.tools').append($('upload'));
  if (sidebar) {
    $('network').querySelector('.controlLabel').textContent = 'Устройства';
    $('display').hidden = true;
    if (guest) $('network').hidden = $('upload').hidden = true;
  }
  for (const id of ['display','network','upload']) {
    $(id).title = $(id).textContent;
    $(id).setAttribute('aria-label', $(id).textContent);
  }
  $('desktopSettings').onclick = () => window.NaBisSidebar
    ? window.NaBisSidebar.toggleSettings() : $('options').click();
  $('upload').type = 'button';
  $('deskNav').addEventListener('click', e => {
    const button = e.target.closest('[data-view]');
    if (!button) return;
    if (window.NaBisSidebar) window.NaBisSidebar.select(button.dataset.view);
    else navigate(button.dataset.view);
  });
  $('historyTabs').onclick = e => {
    if (!e.target.dataset.tab) return;
    queryList = e.target.dataset.tab === 'queries';
    render();
  };
  $('clearHistory').onclick = () => {
    modal(queryList?tr('Очистить историю поиска?'):tr('Очистить историю исполнений?'),
      `<p>${tr('Песни и избранное сохранятся.')}</p><button class="danger" id="deleteHistory">${tr('Очистить')}</button>`);
    click('deleteHistory', () => {
      if (queryList) { queries=[]; pref.set('queries', queries); }
      else { history=[]; pref.set('played', history); }
      dismiss();
      render();
    });
  };

  const preferred = pref.get('presentation', '');
  let automatic = guest && !Object.hasOwn(views,preferred);
  function setPresentation(value, save = true) {
    const previous = presentation;
    presentation = Object.hasOwn(views, value) ? value : 'grid';
    library.dataset.presentation = presentation;
    pressed('viewPicker', presentation);
    if (save) {
      automatic = false;
      pref.set('presentation', presentation);
      render();
      if (presentation !== previous) revealCovers();
    }
  }
  $('viewPicker').onclick = e => {
    const button = e.target.closest('button');
    if (button) setPresentation(button.value);
  };
  setPresentation(preferred, false);

  // CSS handles all continuous spacing. Finish each discrete transition
  // even if the user stops resizing halfway through the range.
  function progress(size, start, end) {
    const t = Math.max(0, Math.min(1, (size - start) / (end - start)));
    return t * t * (3 - 2 * t);
  }
  function property(el, name, value) {
    const key = '--' + name, text = String(value);
    if (el.style.getPropertyValue(key) !== text) el.style.setProperty(key, text);
  }

  // Only the artwork springs. Hit targets and spacing never overshoot.
  const entrances = new Map();
  function finishEntrances() {
    for (const animation of entrances.values()) animation.cancel();
    entrances.clear();
  }
  function stopEntrance(el) {
    const active = entrances.get(el);
    if (!active) return;
    entrances.delete(el);
    active.cancel();
  }
  reduced.addEventListener('change', () => { if (reduced.matches) finishEntrances(); });
  function animateOnce(el, frames, options) {
    if (reduced.matches || document.hidden || !el?.animate || entrances.has(el)) return;
    const animation = el.animate(frames, options);
    entrances.set(el, animation);
    animation.onfinish = animation.oncancel = () => {
      if (entrances.get(el) === animation) entrances.delete(el);
    };
  }
  function entrance(el, order) {
    animateOnce(el, [
      {transform:'translateY(7px) scale(.84)', opacity:0, filter:'blur(3px)', easing:'cubic-bezier(.2,.72,.28,1)'},
      {offset:.56, transform:'translateY(-1px) scale(1.045)', opacity:1, filter:'none', easing:'ease-in-out'},
      {offset:.82, transform:'scale(.993)', opacity:1, filter:'none', easing:'ease-out'},
      {transform:'none', opacity:1, filter:'none'},
    ], {duration:430, delay:Math.min(order, 7) * 17, fill:'backwards'});
  }
  function iconsIn(selector) {
    if (reduced.matches || document.hidden) return;
    const icons = Array.from(document.querySelectorAll(selector)).filter(icon => icon.getClientRects().length);
    icons.forEach((icon, i) => entrance(icon, i));
  }
  function revealCovers() {
    const list = $('library');
    if (reduced.matches || document.hidden || !list.clientHeight) return;
    const bounds = list.getBoundingClientRect(), visible = [];
    for (const art of list.querySelectorAll('.coverPlay .artwork')) {
      const box = art.getBoundingClientRect();
      if (box.top >= bounds.bottom) break;
      if (box.bottom > bounds.top) visible.push(art);
    }
    visible.forEach((art, i) => entrance(art, i));
  }
  const navIcons = '#deskNav button > svg';
  function revealDesk() {
    iconsIn(navIcons + ', #controls button > svg');
    revealCovers();
  }

  // Match the search prototype's cubic-bezier(.22,.72,.32,1).
  function easeOut(x) {
    if (x <= 0 || x >= 1) return x;
    const bezier = (t,a,b) => 3*t*(1-t)*((1-t)*a+t*b) + t*t*t;
    let lo = 0, hi = 1;
    for (let i=0; i<16; i++) {
      const t = (lo+hi)/2;
      if (bezier(t,.22,.32) < x) lo = t;
      else hi = t;
    }
    return bezier((lo+hi)/2,.72,1);
  }

  // A caption folds into its button. Standalone headings fade before
  // giving up their space. Neither case replaces one label with another.
  function fold(el, name, threshold, {button=false, room}={}) {
    let target, frame, start, width, opacity, fromWidth, fromOpacity;
    function paint() {
      property(el, name, width);
      property(el, name + '-focus', opacity);
    }
    function tick(now) {
      frame = null;
      const elapsed = Math.max(0, now - start);
      // Finish sharpening three frames before the 22-frame expansion.
      // Keep the existing softer timing when folding back to an icon.
      const fade = (button ? 1000 * (target ? 19 : 26)/60 : 250) * Math.abs(target - fromOpacity);
      const slide = 1000 * 22/60 * Math.abs(target - fromWidth);
      const duration = button ? Math.max(fade,slide) : fade + slide;
      if (reduced.matches || document.hidden || elapsed >= duration) {
        width = opacity = target;
      } else {
        const move = slide ? Math.max(0, Math.min(1, (elapsed - (button || target ? 0 : fade))/slide)) : 1;
        const show = fade ? progress(elapsed - (!button && target ? slide : 0), 0, fade) : 1;
        const nextWidth = fromWidth + (target-fromWidth)*easeOut(move);
        // A fast resize may have already freed more space. Never give
        // it back mid-collapse, and never restart the clock on each pixel.
        width = target ? nextWidth : Math.min(width, nextWidth);
        opacity = fromOpacity + (target-fromOpacity)*show;
        frame = requestAnimationFrame(tick);
      }
      paint();
    }
    return size => {
      if (!size) return;
      const edge = threshold + (target == null ? 0 : target ? -10 : 10);
      const next = Number(size >= edge);
      if (room && !next && width != null) {
        const [compact, full] = room;
        const maxWidth = Math.max(0, Math.min(1, (size-compact)/(full-compact)));
        if (width > maxWidth) {
          width = maxWidth;
          property(el,name,width);
        }
      }
      if (next === target) return;
      target = next;
      if (width == null || reduced.matches || document.hidden) {
        width = opacity = target;
        paint();
      } else {
        fromWidth = width;
        fromOpacity = opacity;
        start = performance.now();
        if (frame == null) frame = requestAnimationFrame(tick);
      }
    };
  }

  // A single reversible playhead for both layers, including a change
  // of direction halfway through a resize.
  function responsiveTransition(threshold, frames, paint) {
    const duration = 1000 * frames/60;
    let target, elapsed, last, frame;
    function tick(now) {
      frame = null;
      const step = Math.max(0, now - last);
      elapsed = target ? Math.min(duration, elapsed+step) : Math.max(0, elapsed-step);
      if (reduced.matches || document.hidden) elapsed = target * duration;
      last = now;
      paint(elapsed / duration);
      if (elapsed !== target * duration) frame = requestAnimationFrame(tick);
    }
    return size => {
      if (!size) return;
      const next = Number(size >= threshold + (target == null ? 0 : target ? -10 : 10));
      if (next === target) return;
      target = next;
      if (elapsed == null || reduced.matches || document.hidden) {
        elapsed = target * duration;
        paint(target);
      } else if (frame == null) {
        last = performance.now();
        frame = requestAnimationFrame(tick);
      }
    };
  }

  function replacement(el, name, threshold, {resize=false}={}) {
    return responsiveTransition(threshold, 22, t => {
      property(el, name + '-focus', progress(t, 0, 1));
      // Reserve space early when opening and release it late when closing.
      // The column width never drives either layer's visibility.
      if (resize) property(el, name, easeOut(t));
    });
  }

  // The artist moves between two different positions, with 18 frames
  // of overlap. Retain the timing of the title and its reserved space.
  function artistTransition(el) {
    return responsiveTransition(900, 26, t => {
      const below = 1-progress(t,0,22/26), column = progress(t,4/26,1);
      const blur = alpha => alpha === 1 || alpha === 0 ? 'none' : `blur(${3.2 * (1-alpha)}px)`;
      property(el, 'below-focus', below);
      property(el, 'below-filter', blur(below));
      property(el, 'column-focus', column);
      property(el, 'column-filter', blur(column));
      property(el, 'column-hit', column ? 'auto' : 'none');
      property(el, 'below-hit', below ? 'auto' : 'none');
      property(el, 'artist-room', progress(t,0,4/26));
      property(el, 'rise', progress(t,12/26,1));
    });
  }

  // Grid tracks only reflow at column boundaries. Animate that discrete
  // change once, leaving ordinary resizes and scrolling entirely to CSS.
  function observeCovers(list) {
    let previous;
    return () => {
      const first = list.querySelector('.track:not([hidden])');
      if (presentation !== 'grid' || !list.clientWidth || !first) {
        previous = null;
        return;
      }
      const columns = getComputedStyle(list).gridTemplateColumns.split(' ').length;
      const width = first.offsetWidth;
      const changed = previous && previous.first === first && previous.columns !== columns;
      if (changed && !reduced.matches && !document.hidden) {
        const top = list.scrollTop, bottom = top + list.clientHeight;
        const visible = [];
        for (const card of list.children) {
          if (card.hidden || !card.classList.contains('track')) continue;
          if (card.offsetTop >= bottom) break;
          if (card.offsetTop + card.offsetHeight <= top) continue;
          // A card wrapping to another row enters locally, without crossing its neighbours.
          const sameRow = card.offsetTop === first.offsetTop && visible.length < previous.columns;
          // A fast drag can skip whole columns. Keep the slide within the
          // gap and the zoom inside the same gutter as the entrance spring.
          const dx = Math.max(-6, Math.min(0, (card.offsetLeft - first.offsetLeft) * (previous.width / width - 1)));
          visible.push({card, dx, sameRow});
        }
        const options = {duration:330, easing:'cubic-bezier(.18,.82,.22,1)'};
        for (const [i, {card, dx, sameRow}] of visible.entries()) {
          const art = card.querySelector('.artwork');
          // A running resize has the wrong geometry after a reversal.
          stopEntrance(card);
          stopEntrance(art);
          if (sameRow) {
            // Translate the card, but never scale its labels or buttons.
            if (dx) animateOnce(card, [{transform:`translateX(${dx}px)`}, {transform:'none'}], options);
            const scale = Math.max(.955, Math.min(1.045, previous.width / width));
            animateOnce(art, [{transform:`scale(${scale})`}, {transform:'none'}], options);
          } else {
            entrance(art, i);
          }
        }
      }
      previous = {first, columns, width};
    };
  }
  // WebKit snaps inline SVGs to whole CSS pixels, even on Retina. A
  // translate (even zero) makes WebKit snap to device pixels instead.
  // Restore the remaining fraction without accumulating it on each frame.
  const offsets = new WeakMap();
  function alignGraphics(elements, scale) {
    const updates = [];
    for (const el of elements) {
      const box = el.getBoundingClientRect();
      if (!box.width || !box.height) continue;
      const previous = offsets.get(el);
      // A CSS mask and live text round differently in WebKit. Lay out
      // the brand on a device pixel first, then move both by the exact
      // remainder. The two offsets cancel in getBoundingClientRect().
      const brand = el.classList?.contains('brand');
      const x = brand ? box.x : box.x - (previous?.x ?? 0);
      const y = brand ? box.y : box.y - (previous?.y ?? 0);
      const dx = x - Math.round(x * scale) / scale;
      const dy = y - Math.round(y * scale) / scale;
      if (previous?.x !== dx || previous?.y !== dy) updates.push({el,brand,x:dx,y:dy});
    }
    // Batch the reads before writing any styles.
    for (const {el,brand,x,y} of updates) {
      if (brand) {
        el.style.left = `${-x}px`;
        el.style.top = `${-y}px`;
      }
      el.style.translate = `${x}px ${y}px`;
      offsets.set(el, {x,y});
    }
  }
  function macGraphics() {
    // Only track visible graphics. A large library need not be measured
    // on every resize, and nothing should poll while the window is idle.
    const visible = new Set();
    const paint = () => alignGraphics(visible, window.devicePixelRatio || 1);
    // Translate the surface along with the glyph when its inset is fixed.
    // For right-aligned or half-pixel insets, align the glyph itself.
    const selector = [
      'header .brand', '#deskNav button', '#themePicker', '#controls > button',
      '#find', '#upload', '#search .tools .source', '#emptyQuery svg',
      'main svg:not(.coverPlay svg, #search svg, .remoteVinyl)', '.hint > i',
      'main .coverPlay', 'main .artwork:not(.coverPlay .artwork)',
      '#popup svg', '#stage button svg',
    ].join(',');
    const visibility = new IntersectionObserver(entries => {
      for (const {target, isIntersecting} of entries) {
        if (isIntersecting && target.isConnected) visible.add(target);
        else visible.delete(target);
      }
      paint();
    });
    function track(node) {
      if (node.nodeType !== 1 || !node.isConnected) return;
      if (node.matches(selector)) visibility.observe(node);
      for (const el of node.querySelectorAll(selector)) visibility.observe(el);
    }
    function forget(node) {
      if (node.nodeType !== 1 || node.isConnected) return;
      // Removed descendants no longer match their ancestor selectors.
      visibility.unobserve(node);
      visible.delete(node);
      for (const el of node.querySelectorAll('svg,img,i,button,label,.switchBar,.brand')) {
        visibility.unobserve(el);
        visible.delete(el);
      }
    }
    track(document.body);
    new MutationObserver(records => {
      for (const {target,addedNodes,removedNodes} of records) {
        if (target.closest?.('#cue')) continue;
        for (const node of removedNodes) forget(node);
        for (const node of addedNodes) track(node);
      }
    }).observe(document.body, {subtree:true, childList:true});
    return paint;
  }
  if (typeof ResizeObserver !== 'undefined') {
    const header = $('controls').closest('header'), list = $('library');
    const align = document.documentElement?.classList.contains('mac-window') ? macGraphics() : null;
    // Reserve room for the navigation first, then for the two device
    // labels. The ranges only constrain resizes faster than the animation.
    const labels = fold(header, 'labels', sidebar ? 1170 : 1060,
      {button:true,room:sidebar ? [680,1160] : [640,1020]});
    const devices = fold(header, 'devices', sidebar ? 1440 : 1310,
      {button:true,room:sidebar ? [1160,1430] : [1020,1220]});
    const hints = replacement($('query').parentElement, 'hint', 650);
    const duration = replacement(main, 'duration', 823, {resize:true});
    const date = fold(main, 'date', 735), artist = artistTransition(main);
    const headline = fold(document.body, 'headline', 665);
    const covers = observeCovers(list);
    // Measure the text inside its collapsing slot, including changes
    // when the app font loads. Guessed widths cause a pause then a jump.
    const captions = document.querySelectorAll('#deskNav button > span, #controls .controlLabel');
    const observer = new ResizeObserver(entries => {
      for (const {target, contentRect:{width}} of entries) {
        if (!width) continue;
        if (target === header) {
          // A pinned player takes space from the header even when the
          // viewport stays the same size, including while it slides in.
          labels(width);
          devices(width);
          hints(width);
        } else if (target === main) {
          duration(width);
          date(width);
          artist(width);
        } else if (target === document.body) {
          headline(sidebar ? document.body.offsetHeight || innerHeight : innerHeight);
        } else if (target === list) covers();
        else if (!target.classList.contains('captionSlot')) property(target.closest('.captionSlot'), 'natural', width + 'px');
      }
      align?.();
    });
    for (const el of [header, main, document.body, list]) observer.observe(el);
    for (const label of captions) {
      const mask = document.createElement('span');
      mask.className = 'captionMask';
      const text = document.createElement('span');
      text.className = 'captionText';
      const ink = document.createElement('span');
      ink.append(...label.childNodes);
      // Keep the same glyph positions for all three blur levels, including
      // captions with a nested .wide suffix. Only the original is spoken.
      for (let i=0; i<2; i++) {
        const layer = ink.cloneNode(true);
        layer.setAttribute('aria-hidden','true');
        text.append(layer);
      }
      text.append(ink);
      mask.append(text);
      label.append(mask);
      label.classList.add('captionSlot');
      observer.observe(text);
      if (align) observer.observe(label);
    }
  }

  function palette() {
    return mode === 'system' ? (systemDark.matches ? 'dark' : 'light') : mode;
  }
  function applyTheme() {
    const theme = palette();
    document.body.dataset.theme = theme;
    document.documentElement?.setAttribute('data-theme',theme);
    const chrome = guest && document.querySelector('meta[name="theme-color"]');
    if (chrome) chrome.content = getComputedStyle(document.body).getPropertyValue('--paper').trim();
    window.NaBisWindowTheme?.(theme);
    pressed('themePicker', mode);
  }
  function changeTheme(button) {
    const animate = !reduced.matches && !document.hidden && button?.offsetWidth &&
      $('shade').hidden && ($('stage').hidden || window.NaBisSidebar?.playing()) && !document.querySelector('dialog[open]');
    if (animate && window.OrbitStudio?.revealTheme) {
      window.OrbitStudio.revealTheme(button, applyTheme);
    } else {
      applyTheme();
    }
  }
  $('themePicker').onclick = e => {
    const button = e.target.closest('button');
    if (!button || mode === button.value) return;
    mode = button.value;
    pref.set('theme', mode);
    changeTheme(button);
  };
  systemDark.addEventListener('change', () => {
    if (mode === 'system') changeTheme($('themePicker').querySelector('[value=system]'));
  });
  applyTheme();

  function rememberView() {
    const saved = view, savedQueries = queryList;
    return () => {
      if (saved==='history') queryList = savedQueries;
      navigate(saved,false);
    };
  }
  function navigate(next, focus = true, preview = false) {
    if (!Object.hasOwn(pages,next)) return;
    const changed = next !== view;
    if (changed && !preview && next === 'search') changeSearchTitle();
    view=next;
    render();
    if (changed && !preview) revealCovers();
    window.scrollTo(0,0);
    if (next==='search' && focus) $('query').focus({preventScroll:true});
  }
  function sync() {
    $('deskNav').hidden = $('controls').hidden || (guest && (!live || display));
    // A guest may become the TV only when the room has no display.
    // A connected display is controlled from #remote, never from host settings.
    if (guest) $('display').hidden = !live || display || !!data.tv;
    $('queueBadge').textContent = data.queue.length || '';
    main.dataset.view = view;
    const selected = window.NaBisSidebar?.inSettings() ? null :
      window.NaBisSidebar?.playing() ? main.dataset.side : view;
    for (const b of $('deskNav').querySelectorAll('[data-view]')) {
      if (b.dataset.view===selected) b.setAttribute('aria-current','page');
      else b.removeAttribute('aria-current');
    }
    const showHistory = view==='history';
    const showingQueries = showHistory && queryList;
    $('viewPicker').hidden = showingQueries;
    $('historyTabs').hidden = !showHistory;
    $('clearHistory').hidden = !showHistory || !(showingQueries?queries:history).length;
    for (const b of $('historyTabs').children)
      b.setAttribute('aria-pressed',String((b.dataset.tab==='queries')===queryList));
    library.querySelector('h2').textContent = inLibrary() ? tr(pages[view]) : tr('Мои песни');
    $('size').textContent = view==='favorites'?groupedFavorites().size:showHistory?
      (queryList?queries:history).length:data.tracks.length;
  }

  function metadata(s) {
    const {id,title,artist,duration,cover,externalUrl,external_url,videoId,service,music_id,youtube_id,youtube_audio_id,recording,aliases} = s;
    return {id,title,artist:artist||'',duration,cover,...(sidebar?{
      local:!!(s.local||byId[id]), ephemeral:!!(byId[id]?.temporary ?? s.ephemeral),
      externalUrl,external_url,videoId,service,music_id,youtube_id,youtube_audio_id,recording,aliases
    }:{})};
  }
  function favoriteButton(s) {
    const yes = isFavorite(s);
    const label=(yes?tr('Убрать из избранного'):tr('В избранное'))+' · '+s.title;
    return `<button class="round favorite" data-track="${esc(JSON.stringify(metadata(s)))}"
      aria-label="${esc(label)}" title="${esc(label)}" aria-pressed="${yes}">${icon('heart')}</button>`;
  }
  function repeatSearch(q) {
    if (window.NaBisSidebar?.open()) window.NaBisSidebar.show('search');
    else navigate('search');
    $('query').value=q;
    $('query').dispatchEvent(new Event('input',{bubbles:true}));
    $('search').requestSubmit();
  }
  function setFavorite(track,selected) {
    if (!track) return;
    const group=favoriteGroup(track);
    if (selected===!!group) return;
    if (group) {
      for (const k of group.keys) favorites.delete(k);
    } else {
      const target=recording(track);
      favorites.set(key(target),metadata(target));
    }
    groups=null;
    pref.set('favorites', [...favorites.values()]);
    if (window.NaBisFinder) window.NaBisFinder.refresh();
    else for(const f of $('matches').querySelectorAll('button.favorite')) {
      const match = JSON.parse(f.dataset.track);
      if (sidebar || key(match) === key(track)) f.outerHTML = favoriteButton(match);
    }
    render();
  }
  main.addEventListener('click', e => {
    const b=e.target.closest('button.favorite,button[data-again]');
    if (!b) return;
    if (b.hasAttribute('data-again')) return repeatSearch(b.dataset.again);
    const track=JSON.parse(b.dataset.track);
    setFavorite(track,!isFavorite(track));
  });
  let lastSong=null, sent;
  function recordPlay(track) {
    history=[{...metadata(track),at:Date.now()},...history.filter(t=>key(t)!==key(track))].slice(0,100);
    pref.set('played',history);
  }
  function played() {
    if (!song || song===lastSong) return;
    lastSong=song;
    recordPlay(song);
    render();
  }
  // Only add this controller's own selection after the display reports
  // actual playback. Polling, joining a room and resuming cannot add entries.
  function sentToScreen(id) {
    if (sidebar && data.tv) sent={id,screen:data.tv.screen,previous:data.tv.playback};
  }
  audio.addEventListener('playing', played);
  function searched(q) {
    if (view!=='search') navigate('search');
    queries=[q,...queries.filter(item=>item.toLowerCase()!==q.toLowerCase())].slice(0,40);
    pref.set('queries',queries);
  }
  // Keep a single surface. Paint the fallback only if a thumbnail fails.
  document.body.addEventListener('load', e => {
    if (e.target.classList?.contains('albumCover')) e.target.classList.add('loaded');
  }, true);
  document.body.addEventListener('error', e => {
    const img = e.target;
    if (!img.classList?.contains('albumCover') || !img.parentElement) return;
    const parent = img.parentElement, fallback = img.dataset.fallback;
    img.remove();
    if (fallback === 'vinyl') parent.innerHTML = vinyl;
    else if (/^art\d$/.test(fallback)) parent.classList.add(fallback);
    else if (fallback === 'record') parent.textContent = tr('на бис');
    else if (['play','disk','music'].includes(fallback)) parent.innerHTML = icon(fallback);
  }, true);
  function image(s, fallback='', eager=false) {
    return /^(?:[a-f0-9]{20}|[a-f0-9]{32})$/.test(s.cover || '')
      ? `<img class="albumCover" loading="${eager?'eager':'lazy'}" decoding="async" draggable="false" alt="" data-fallback="${esc(fallback)}" src="/covers/${s.cover}">`
      : '';
  }
  const vinyl = `<svg class="remoteVinyl" viewBox="0 0 200 200" aria-hidden="true">
    <rect width="200" height="200" fill="#ffdcbc"/><circle cx="20" cy="162" r="128" fill="#ca6645"/><circle cx="186" cy="9" r="86" fill="#723752" opacity=".72"/>
    <g class="remoteRecord"><circle cx="100" cy="100" r="82" fill="#723752"/>
      <path d="M25 100a75 75 0 1 0 150 0a75 75 0 1 0-150 0M33 100a67 67 0 1 0 134 0a67 67 0 1 0-134 0M41 100a59 59 0 1 0 118 0a59 59 0 1 0-118 0M49 100a51 51 0 1 0 102 0a51 51 0 1 0-102 0M57 100a43 43 0 1 0 86 0a43 43 0 1 0-86 0" fill="none" stroke="#ffdcbc" opacity=".23"/>
      <path d="M43 69A65 65 0 0 1 101 35M153 137A65 65 0 0 1 116 163" fill="none" stroke="#ffdcbc" opacity=".28" stroke-width="14"/>
      <circle cx="100" cy="100" r="33" fill="#ffdcbc"/><circle cx="100" cy="100" r="5" fill="#723752"/><path d="M79 91q19-30 43-6" fill="none" stroke="#ca6645" stroke-width="6" stroke-linecap="round"/>
    </g><path d="M179 22v63l-22 41" fill="none" stroke="#ffdcbc" stroke-width="5" stroke-linecap="round"/><path d="m157 126-9 13" stroke="#ffdcbc" stroke-width="10" stroke-linecap="round"/><circle cx="179" cy="21" r="10" fill="#ca6645" stroke="#ffdcbc" stroke-width="4"/></svg>`;
  function remoteArt(s, lazy=false) {
    return `<i class="artwork remoteArt" aria-hidden="true">${image(s,'vinyl',!lazy) || vinyl}</i>`;
  }
  function tiles(s, grid=false) {
    if (sidebar && !grid) return remoteArt(s,true);
    let n=0;
    for(const c of key(s)) n=(31*n+c.charCodeAt(0))>>>0;
    const art = 'art' + (n%10), cover = image(s,art);
    return `<i class="artwork${cover ? '' : ' '+art}" aria-hidden="true">${cover}</i>`;
  }
  function songRow(s,available=true) {
    const id=esc(s.id), title=esc(s.title);
    const link=available ? `data-act="play" data-id="${id}" aria-label="${tr('Спеть')} ${title}"`
      : `data-again="${esc([s.artist,s.title].filter(Boolean).join(' — '))}" aria-label="${tr('Найти')} ${title}"`;
    const detail=view==='history'?new Date(s.at).toLocaleDateString(i18n.lang,{day:'numeric',month:'short'}):'';
    const extra=s.temporary?`<div class="retention">${tr('Не сохранена')} ${keepButton(s)}</div>`:'';
    const grid = presentation === 'grid' && !window.NaBisSidebar?.open();
    const cover = `<button class="coverPlay" title="${esc([s.artist,s.title].filter(Boolean).join(' — '))}" ${link}>${tiles(s, grid)}${icon(available?'play':'search')}</button>`;
    const actions = available ? round('add','add',tr('В очередь'),id)+round('dots','info',tr(sidebar?'Действия с песней':'Подробнее'),id)
      : `<button class="sub refind" ${link}>${tr('Найти')}</button>`;
    if (presentation === 'table' && !window.NaBisSidebar?.open()) {
      return `<tr class="track">
        <td><div class="tableSong">${cover}<strong title="${title}">${title}</strong></div>${extra}</td>
        <td class="artist" title="${esc(s.artist)}"><span class="artistColumn">${esc(s.artist)}</span>
          <span class="artistBelow" aria-hidden="true" data-copy="${esc(s.artist)}"></span></td>
        ${detail ? `<td class="date">${detail}</td>` : ''}
        <td class="length"><time>${s.duration ? time(s.duration) : '—'}</time></td>
        <td><div class="tableButtons">${favoriteButton(s)}${actions}</div></td>
      </tr>`;
    }
    const duration = window.NaBisSidebar?.open() && s.duration ? `<time>${time(s.duration)}</time>` : '';
    return `<div class="row track">${cover}${name(s,detail,extra)}${duration}${favoriteButton(s)}${actions}</div>`;
  }
  function songList(rows) {
    if (presentation === 'grid' || window.NaBisSidebar?.open()) return rows;
    const combined = sidebar ? `<span aria-hidden="true" class="combinedColumn"> · ${tr('Исполнитель')}</span>` : '';
    return `<table class="songs" aria-label="${inLibrary() ? tr(pages[view]) : tr('Мои песни')}">
      <thead><tr><th scope="col">${tr('Песня')}${combined}</th><th scope="col" class="artist"><span>${tr('Исполнитель')}</span></th>
      ${view === 'history' ? `<th scope="col" class="date">${tr('Когда')}</th>` : ''}
      <th scope="col" class="length replacement" title="${tr('Длительность')}" aria-label="${tr('Длительность')}"><span>${tr('Длительность')}</span>${icon('clock')}</th>
      <th scope="col"><span class="reader">${tr('Действия')}</span></th></tr></thead><tbody>${rows}</tbody></table>`;
  }
  function syncController() {
    if (guest) {
      const remote=controlling();
      document.body.classList.toggle('lanRemote',remote);
      if (firstLibrary && live) {
        firstLibrary=false;
        if (remote && view==='search' && !$('query').value && !song) view='mine';
      }
      const layout=remote ? 'table' : 'grid';
      if (automatic && presentation!==layout) setPresentation(layout,false);
    }
    if (sent) {
      if (!data.tv || sent.screen!==data.tv.screen || !byId[sent.id] ||
          (data.tv.playback!=null && sent.previous!==data.tv.playback && sent.id!==data.tv.id)) sent=null;
      else if (sent.id===data.tv.id && data.tv.playing && !data.tv.loading) {
        recordPlay(byId[sent.id]);
        sent=null;
      }
    }
  }
  function libraryRows(saved) {
    syncController();
    if(view==='history' && queryList) {
      return queries.map(q=>`<button class="queryRow" data-again="${esc(q)}">${icon('history')}<span>${esc(q)}</span>${icon('search')}</button>`).join('')
        || empty('search',tr('Здесь появятся запросы'),tr('Найди песню в разделе «Поиск».'));
    }
    if (!inLibrary() && sidebar && saved.length && (view==='mine' || saved.some(t=>t.temporary))) {
      return [false,true].map(temp=>{
        const tracks=saved.filter(t=>!!t.temporary===temp);
        if (!tracks.length) return '';
        return '<h3 class="retentionGroup" data-temp="'+Number(temp)+'">'+
          tr(temp?'Не сохранённые':'Сохранённые')+'</h3>'+songList(tracks.map(s=>songRow(s)).join(''));
      }).join('');
    }
    if(!inLibrary()) return saved.length ? songList(saved.map(s=>songRow(s)).join('')) : null;
    const songs = view==='history' ? history : Array.from(groupedFavorites().values(),group=>group.target);
    if (!songs.length) return view==='favorites' ?
      empty('heart',tr('Нет избранных песен'),tr('Нажми на сердечко в поиске или в списке песен.')) :
      empty('history',tr('Пока нет исполнений'),tr('Здесь появятся песни, которые ты пел на этом устройстве.'));
    const matches=new Map(saved.map(s=>[key(s),s]));
    return songList(songs.map(item=>{
      const track=byId[item.id] || (sidebar ? byId[recording(item).id] : matches.get(key(item)));
      return songRow(track?{...track,at:item.at}:item,!!track);
    }).join(''));
  }
  return {guest, sync, played, sentToScreen, recording, sourceKey, libraryRows, tiles, image, remoteArt, favoriteButton, isFavorite, setFavorite, searched, viewSetting, setPresentation, revealDesk,
    navigate, rememberView, get view() {return view;}, get presentation() {return presentation;}};
})();
// The first local poll may have finished before this script loaded.
if (live) render();
