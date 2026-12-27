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
  const pages = {search:'Поиск', history:'История', favorites:'Избранное', queue:'Очередь'};
  const inLibrary = () => view === 'history' || view === 'favorites';
  const read = key => {
    const value = pref.get(key, []);
    return Array.isArray(value) ? value : [];
  };
  const key = s => JSON.stringify([s.artist || '', s.title || ''].map(v => v.trim().toLowerCase()));
  const favorites = new Map(read('favorites').map(s => [key(s), s]));
  let history = read('played'), queries = read('queries');
  let view = 'search', queryList = false;
  const labels = {search:'search', history:'history', favorites:'heart', queue:'list'};
  Object.assign(icons, {
    history:'M3 5v5h5M3 10a9 9 0 1 1 1.8 7.5M12 7v5l3 2',
    heart:'M12 20.5 3.8 12C-1 6.6 6.7.2 12 6.4 17.3.2 25 6.6 20.2 12Z',
    external:'M7 17 17 7M7 7h10v10',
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
        `<button data-view="${id}">${icon(labels[id])}${title}${id==='queue'?'<b id="queueBadge"></b>':''}</button>`).join('')}
      <button id="desktopSettings">${icon('gear')}Настройки</button>
    </nav>`);
  function buttons(id, label, options) {
    return `<div id="${id}" class="switchBar" role="group" aria-label="${label}">
      ${Object.entries(options).map(([key,title]) =>
        `<button type="button" value="${key}" aria-label="${title}" title="${title}">${icon(key)}</button>`).join('')}
    </div>`;
  }
  $('controls').insertAdjacentHTML('afterbegin', buttons('themePicker','Тема', themes));
  library.querySelector('.heading').insertAdjacentHTML('beforeend', buttons('viewPicker','Вид библиотеки', views));
  function pressed(group, value) {
    for (const button of $(group).children)
      button.setAttribute('aria-pressed',String(button.value === value));
  }
  function viewSetting() {
    return `<label><span>Вид библиотеки</span><select name="presentation">
      ${Object.entries(views).map(([id,title]) =>
        `<option value="${id}"${presentation === id ? ' selected' : ''}>${title}</option>`).join('')}
    </select></label>`;
  }
  $('size').insertAdjacentHTML('afterend',`
    <div id="historyTabs" hidden>
      <button data-tab="played">Песни</button><button data-tab="queries">Запросы</button>
    </div><button hidden class="sub" id="clearHistory">Очистить</button>`);
  const narrow = matchMedia('(max-width: 650px)');
  function updatePlaceholder() {
    $('query').placeholder = narrow.matches ? 'Песня или исполнитель' : 'Песня, исполнитель, слова или ссылка';
  }
  narrow.addEventListener('change', updatePlaceholder);
  updatePlaceholder();
  $('sites').innerHTML = 'Другие сайты' + icon('external');
  $('search').querySelector('.tools').append($('sites'), $('upload'));
  for (const id of ['display','network']) {
    $(id).title = $(id).textContent;
    $(id).setAttribute('aria-label', $(id).textContent);
  }
  $('desktopSettings').onclick = () => $('options').click();
  $('upload').type = 'button';
  $('deskNav').addEventListener('click', e => {
    const button = e.target.closest('[data-view]');
    if (button) navigate(button.dataset.view);
  });
  $('historyTabs').onclick = e => {
    if (!e.target.dataset.tab) return;
    queryList = e.target.dataset.tab === 'queries';
    render();
  };
  $('clearHistory').onclick = () => {
    modal(queryList?'Очистить историю поиска?':'Очистить историю исполнений?',
      '<p>Песни и избранное сохранятся.</p><button class="danger" id="deleteHistory">Очистить</button>');
    click('deleteHistory', () => {
      if (queryList) { queries=[]; pref.set('queries', queries); }
      else { history=[]; pref.set('played', history); }
      dismiss();
      render();
    });
  };

  function setPresentation(value, save = true) {
    presentation = Object.hasOwn(views, value) ? value : 'grid';
    library.dataset.presentation = presentation;
    pressed('viewPicker', presentation);
    if (save) {
      pref.set('presentation', presentation);
      render();
    }
  }
  $('viewPicker').onclick = e => {
    const button = e.target.closest('button');
    if (button) setPresentation(button.value);
  };
  setPresentation(pref.get('presentation','grid'), false);

  function palette() {
    return mode === 'system' ? (systemDark.matches ? 'dark' : 'light') : mode;
  }
  function applyTheme() {
    document.body.dataset.theme = palette();
    pressed('themePicker', mode);
  }
  function changeTheme(button) {
    const animate = !reduced.matches && !document.hidden && button?.offsetWidth &&
      $('shade').hidden && $('stage').hidden && !document.querySelector('dialog[open]');
    if (animate) {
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

  function navigate(next) {
    if (!Object.hasOwn(pages,next)) return;
    view=next;
    render();
    window.scrollTo(0,0);
    if (next==='search') $('query').focus({preventScroll:true});
  }
  function sync() {
    $('deskNav').hidden = $('controls').hidden;
    $('queueBadge').textContent = data.queue.length || '';
    main.dataset.view = view;
    for (const b of $('deskNav').querySelectorAll('[data-view]')) {
      if (b.dataset.view===view) b.setAttribute('aria-current','page');
      else b.removeAttribute('aria-current');
    }
    const showHistory = view==='history';
    const showingQueries = showHistory && queryList;
    $('viewPicker').hidden = showingQueries;
    $('historyTabs').hidden = !showHistory;
    $('clearHistory').hidden = !showHistory || !(showingQueries?queries:history).length;
    for (const b of $('historyTabs').children)
      b.setAttribute('aria-pressed',String((b.dataset.tab==='queries')===queryList));
    library.querySelector('h2').textContent = inLibrary() ? pages[view] : 'Мои песни';
    $('size').textContent = view==='favorites'?favorites.size:showHistory?
      (queryList?queries:history).length:data.tracks.length;
  }

  function metadata(s) {
    return {id:s.id,title:s.title,artist:s.artist||'',duration:s.duration,cover:s.cover};
  }
  function favoriteButton(s) {
    const yes = favorites.has(key(s));
    const label=(yes?'Убрать из избранного':'В избранное')+' · '+s.title;
    return `<button class="round favorite" data-track="${esc(JSON.stringify(metadata(s)))}"
      aria-label="${esc(label)}" title="${esc(label)}" aria-pressed="${yes}">${icon('heart')}</button>`;
  }
  function repeatSearch(q) {
    navigate('search');
    $('query').value=q;
    $('query').dispatchEvent(new Event('input',{bubbles:true}));
    $('search').requestSubmit();
  }
  main.addEventListener('click', e => {
    const b=e.target.closest('button.favorite,button[data-again]');
    if (!b) return;
    if (b.hasAttribute('data-again')) return repeatSearch(b.dataset.again);
    const track = JSON.parse(b.dataset.track);
    if (!favorites.delete(key(track))) favorites.set(key(track), track);
    pref.set('favorites', [...favorites.values()]);
    for(const f of $('matches').querySelectorAll('button.favorite')) {
      const match = JSON.parse(f.dataset.track);
      if (key(match) === key(track)) f.outerHTML = favoriteButton(match);
    }
    render();
  });
  let lastSong=null;
  audio.addEventListener('playing', () => {
    if (!song || song===lastSong) return;
    lastSong=song;
    history=[{...metadata(song),at:Date.now()},...history.filter(t=>key(t)!==key(song))].slice(0,100);
    pref.set('played',history);
    render();
  });
  function searched(q) {
    if (view!=='search') navigate('search');
    queries=[q,...queries.filter(item=>item.toLowerCase()!==q.toLowerCase())].slice(0,40);
    pref.set('queries',queries);
  }
  // Keep the illustrated sleeve under each thumbnail, including on errors.
  document.body.addEventListener('load', e => {
    if (e.target.classList?.contains('albumCover')) e.target.classList.add('loaded');
  }, true);
  function image(s) {
    return /^(?:[a-f0-9]{20}|[a-f0-9]{32})$/.test(s.cover || '')
      ? `<img class="albumCover" loading="lazy" decoding="async" draggable="false" alt="" src="/covers/${s.cover}">`
      : '';
  }
  function tiles(s) {
    let n=0;
    for(const c of key(s)) n=(31*n+c.charCodeAt(0))>>>0;
    return `<i class="artwork art${n%10}" aria-hidden="true">${image(s)}</i>`;
  }
  function songRow(s,available=true) {
    const id=esc(s.id), title=esc(s.title);
    const link=available ? `data-act="play" data-id="${id}" aria-label="Спеть ${title}"`
      : `data-again="${esc([s.artist,s.title].filter(Boolean).join(' — '))}" aria-label="Найти ${title}"`;
    const detail=view==='history'?new Date(s.at).toLocaleDateString('ru-RU',{day:'numeric',month:'short'}):'';
    const extra=s.temporary?`<div class="retention">До закрытия ${keepButton(s)}</div>`:'';
    const cover = `<button class="coverPlay" title="${available?'Спеть':'Найти'}" ${link}>${tiles(s)}${icon(available?'play':'search')}</button>`;
    const actions = available ? round('add','add','В очередь',id)+round('dots','info','Подробнее',id)
      : `<button class="sub refind" ${link}>Найти</button>`;
    if (presentation === 'table') {
      return `<tr class="track">
        <td><div class="tableSong">${cover}<div class="stretch"><strong>${title}</strong><small>${esc(s.artist)}</small>${extra}</div></div></td>
        <td class="artist">${esc(s.artist)}</td>
        ${detail ? `<td class="date">${detail}</td>` : ''}
        <td class="length"><time>${s.duration ? time(s.duration) : '—'}</time></td>
        <td><div class="tableButtons">${favoriteButton(s)}${actions}</div></td>
      </tr>`;
    }
    return `<div class="row track">${cover}${name(s,detail,extra)}${favoriteButton(s)}${actions}</div>`;
  }
  function songList(rows) {
    if (presentation === 'grid') return rows;
    return `<table class="songs" aria-label="${inLibrary() ? pages[view] : 'Мои песни'}">
      <thead><tr><th scope="col">Песня</th><th scope="col" class="artist">Исполнитель</th>
      ${view === 'history' ? '<th scope="col" class="date">Когда</th>' : ''}
      <th scope="col" class="length">Длительность</th>
      <th scope="col"><span class="reader">Действия</span></th></tr></thead><tbody>${rows}</tbody></table>`;
  }
  function libraryRows(saved) {
    if(view==='history' && queryList) {
      return queries.map(q=>`<button class="queryRow" data-again="${esc(q)}">${icon('history')}<span>${esc(q)}</span>${icon('search')}</button>`).join('')
        || empty('search','Здесь появятся запросы','Найди песню в разделе «Поиск».');
    }
    if(!inLibrary()) return saved.length ? songList(saved.map(s=>songRow(s)).join('')) : null;
    const songs = view==='history' ? history : [...favorites.values()].reverse();
    if (!songs.length) return view==='favorites' ?
      empty('heart','Нет избранных песен','Нажми на сердечко в поиске или в списке песен.') :
      empty('history','Пока нет исполнений','Здесь появятся песни, которые ты пел на этом устройстве.');
    const matches=new Map(saved.map(s=>[key(s),s]));
    return songList(songs.map(item=>{
      const track=byId[item.id] || matches.get(key(item));
      return songRow(track?{...track,at:item.at}:item,!!track);
    }).join(''));
  }
  return {sync, libraryRows, tiles, image, favoriteButton, searched, viewSetting, setPresentation};
})();
// The first local poll may have finished before this script loaded.
if (live) render();
