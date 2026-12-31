'use strict';

// The sidebar uses the live desktop views and their handlers. Only their
// presentation changes. Keep the player and its audio graph mounted throughout.
window.NaBisSidebar = (() => {
  const desk = window.NaBisDesk;
  const guest = desk.guest;
  const nav = document.querySelector('body > header');
  const body = document.body;
  const playing = () => body.classList.contains('sideStage');
  const open = () => !!main.dataset.side;
  let restorePriorView, priorScroll;
  const scroll = new Map();
  let slidingOut;
  const tabs = {mine:'Мои песни', search:'Поиск', queue:'Очередь', history:'История', favorites:'Избранное'};
  if (document.documentElement?.classList.contains('mac-window')) {
    const art = document.createElement('div');
    art.id = 'stageArt';
    player.prepend(art);
    art.append($('sky'),$('film'),$('dimming'));
  }
  const small = (id, label, glyph) => `<button type="button" id="${id}" class="round" aria-label="${label}" title="${label}">${icon(glyph)}</button>`;
  player.insertAdjacentHTML('beforebegin',`
    <section id="sideJobs" aria-label="Подготовка" hidden>
      <div class="heading"><h2>Подготовка</h2>${small('hideTasks','Закрыть','close')}</div>
      <p id="noTasks">Нет активных задач</p>
    </section>`);
  main.id='sideDesk';
  main.insertAdjacentHTML('afterbegin',`
    <div id="sideTitle" hidden><h2></h2>
      ${small('sideHide','Скрыть панель','close')}
    </div>
    <div id="sideLookup" hidden>
      ${icon('search')}
      <input id="sideFilter" type="text" maxlength="180" autocomplete="off" spellcheck="false"
             aria-label="Искать в моих песнях" placeholder="Искать в моих песнях">
      ${small('sideClear','Очистить поиск','close')}
      ${guest ? small('remoteFind','Искать в сети','search') : ''}
    </div>
    <p id="sideNone" hidden>Нет совпадений</p>`);
  main.insertAdjacentHTML('beforeend',`<button id="sideOnline" hidden>Искать в сети ${icon('search')}</button>
    <section id="preferences" aria-labelledby="prefsTitle" hidden>
      <div class="prefsColumn">
        <div class="heading"><h2 id="prefsTitle" tabindex="-1">Настройки</h2></div>
        <div id="prefsContent"></div>
      </div>
    </section>`);
  const prefs = $('preferences');
  const inSettings = () => !prefs.hidden;
  let returnStage = false, settingsScroll;
  const jobsButton = $('deskTasks'), jobs = $('sideJobs'), filter = $('sideFilter');
  const list = $('library'), collection = $('collection');
  $('working').querySelector('.heading').hidden = true;
  jobs.append($('working'));
  jobs.addEventListener('click',guard(handleTrackAction));

  function syncEscape() {
    const visible = window.NaBisGuide?.active() || inSettings() ||
      (playing() && (body.classList.contains('sideOpen') || !jobs.hidden));
    window.webkit?.messageHandlers?.nabisWindow?.postMessage(visible ? 'sidebar:open' : 'sidebar:closed');
  }
  function nativeEscape() {
    if (window.NaBisLibrary?.menuOpen?.()) window.NaBisLibrary.closeMenu();
    else if (window.NaBisGuide?.active()) window.NaBisGuide.skip();
    else if (!$('shade').hidden) dismiss();
    else if (!jobs.hidden) closeJobs(true);
    else if (inSettings()) closeSettings();
    else if (open()) hide();
  }
  function closeJobs(focus = false) {
    if (jobs.hidden) return;
    jobs.hidden = true;
    syncEscape();
    jobsButton.setAttribute('aria-expanded','false');
    if (focus) jobsButton.focus({preventScroll:true});
    if (playing()) showHUD();
  }
  function showJobs() {
    if (display || (guest && !live)) return;
    jobsButton.setAttribute('aria-expanded','true');
    jobs.hidden = false;
    syncEscape();
    $('hideTasks').focus({preventScroll:true});
    if (playing()) showHUD();
  }
  jobsButton.onclick = () => jobs.hidden ? showJobs() : closeJobs();
  $('hideTasks').onclick = () => closeJobs(true);
  document.addEventListener('pointerdown', e => {
    if (!jobs.hidden && !jobs.contains(e.target) && !jobsButton.contains(e.target)) closeJobs();
  });
  function revealSearch() {
    closeJobs();
    if (inSettings()) closeSettings();
    if (playing()) show('search');
    else desk.navigate('search');
  }

  const normalized = value => value.normalize('NFKD').toLowerCase()
    .replace(/[\u0300-\u036f]/g,'').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
  const filters = new Map();
  const touchRemote = () => guest && body.classList.contains('lanRemote') && matchMedia('(pointer:coarse)').matches;
  let filterScope = 'mine', previousList, previousQuery, previousScope, matchedCount = 0;
  function syncLookup(section) {
    const remote = guest && body.classList.contains('lanRemote') && !section;
    const visible = desk.view === 'mine' || (remote && desk.view !== 'search');
    $('sideLookup').hidden = !visible;
    if (!guest) return;
    $('remoteFind').hidden = !remote;
    const queries = desk.view === 'history' && $('viewPicker').hidden;
    const next = remote && visible ? (queries ? 'queries' : desk.view) : 'mine';
    if (filterScope !== next) {
      filterScope = next;
      filter.value = filters.get(next) || '';
    }
    const hint = tr(!remote ? 'Искать в моих песнях' : queries ? 'Поиск' : 'Песня или исполнитель');
    if (filter.placeholder !== hint) {
      filter.placeholder=hint;
      filter.setAttribute('aria-label',hint);
    }
  }
  function filterLibrary() {
    const visible = !$('sideLookup').hidden;
    const queue = desk.view === 'queue';
    const rows = queue ? $('queue') : list;
    const counter = queue ? $('qlen') : $('size');
    const tokens = visible ? normalized(filter.value).split(' ').filter(Boolean) : [];
    const query = tokens.join(' ');
    $('sideClear').hidden = !filter.value;
    if (previousQuery === query && previousList === rows.firstElementChild && previousScope===desk.view) {
      if (query) counter.textContent=matchedCount;
      return;
    }
    previousScope = desk.view;
    previousQuery = query;
    previousList = rows.firstElementChild;
    let matches = 0;
    const visibleGroups = new Set();
    const items = rows.querySelectorAll(queue ? '.queueItem' : '.track,.queryRow');
    for (const row of items) {
      const label = !query ? '' : queue ? row.querySelector('.stretch').textContent :
        row.dataset.again || row.querySelector('.coverPlay')?.title || '';
      const text = query && normalized(label);
      row.hidden = !!query && !tokens.every(word=>text.includes(word));
      if (!row.hidden) {
        matches++;
        if (guest) visibleGroups.add(row.querySelector('.retention') ? '1' : '0');
      }
    }
    for (const group of rows.querySelectorAll('.retentionGroup')) {
      const row = group.nextElementSibling;
      const isTable = row?.tagName === 'TABLE';
      const visible = guest ? visibleGroups.has(group.dataset.temp) : isTable ? !!row.querySelector('.track:not([hidden])') :
        !!list.querySelector('.track:not([hidden])'+(group.dataset.temp==='1'?':has(.retention)':':not(:has(.retention))'));
      group.hidden = !visible;
      if (isTable) row.hidden = !visible;
    }
    matchedCount=matches;
    if (query) counter.textContent=matches;
    $('sideNone').hidden = !query || matches !== 0 || !items.length;
  }
  filter.oninput = () => {
    if (guest && !window.NaBisGuide?.active()) filters.set(filterScope,filter.value);
    if (desk.view==='queue') {
      $('queue').scrollTop=0;
      $('qlen').textContent=data.queue.length;
    } else {
      list.scrollTop=0;
      if (desk.view==='mine') $('size').textContent=data.tracks.length;
      else desk.sync();
    }
    filterLibrary();
  };
  $('sideClear').onclick = () => {filter.value='';filter.oninput();filter.focus();};
  function searchFromList() {
    const term = filter.value.trim();
    revealSearch();
    if (term) {
      $('query').value = term;
      $('query').dispatchEvent(new Event('input',{bubbles:true}));
      $('search').requestSubmit();
    }
  }
  $('sideOnline').onclick = searchFromList;
  if (guest) {
    filter.inputMode = filter.enterKeyHint = 'search';
    filter.maxLength = 2048;
    $('remoteFind').onclick = searchFromList;
    $('search').addEventListener('submit',()=>{
      if (touchRemote() && $('query').value.trim()) $('query').blur();
    });
    filter.addEventListener('keydown',e=>{
      if (e.key!=='Enter' || e.isComposing || $('remoteFind').hidden) return;
      e.preventDefault();
      searchFromList();
    });
  }

  function sync() {
    const current = data.jobs.find(j=>j.state==='working') || data.jobs.find(j=>j.state==='pending');
    const failed = data.jobs.some(j=>j.state==='error'||j.saveError);
    const relevant = data.jobs.filter(j=>j.state!=='done'||j.saveError);
    const status = current ? Math.round(current.progress||0)+'%' : relevant.length || '';
    jobsButton.classList.toggle('noTasks',!relevant.length);
    jobsButton.disabled = !relevant.length;
    if (!relevant.length && !jobs.hidden) closeJobs();
    const label = [tr('Подготовка'),status,failed ? tr('Ошибка подготовки') : ''].filter(Boolean).join(' · ');
    if (jobsButton.title !== label) {
      jobsButton.title = label;
      jobsButton.setAttribute('aria-label', label);
      jobsButton.querySelector('b').textContent = status;
      jobsButton.classList.toggle('failed',failed);
      jobsButton.style.setProperty('--done',current ? status : '100%');
    }
    $('noTasks').hidden = !!data.jobs.length;
    const section = main.dataset.side;
    $('sideTitle').hidden = !section;
    $('sideTitle').querySelector('h2').textContent = section ? tr(tabs[section]) : '';
    syncLookup(section);
    $('sideOnline').hidden = section !== 'mine';
    collection.dataset.presentation = section ? 'compact' : desk.presentation;
    filterLibrary();
  }

  // Only an explicit second click on a navigation button toggles the drawer.
  // Programmatic navigation (e.g. Cmd+K) must always reveal its destination.
  function select(section) {
    if (inSettings()) closeSettings();
    if (!playing()) {
      // On a touch remote, browsing a section must not pull up the
      // keyboard and cover the very list the user came to see.
      const focus = !touchRemote();
      desk.navigate(section,focus);
      if (section==='mine' && focus) filter.focus({preventScroll:true});
      return;
    }
    if (main.dataset.side === section && !slidingOut) hide();
    else show(section);
  }
  function settingsPage(title, html) {
    if (!inSettings()) {
      closeJobs();
      const onStage = playing();
      if (onStage) minimize(true);
      returnStage = onStage;
      settingsScroll = [list.scrollTop,$('queue').scrollTop,$('matches').scrollTop];
      prefs.hidden = false;
      main.classList.add('settingsView');
      $('desktopSettings').setAttribute('aria-current','page');
      desk.sync();
      syncEscape();
      prefs.scrollTop = 0;
      $('prefsTitle').focus({preventScroll:true});
    }
    $('prefsTitle').textContent = title;
    $('prefsContent').innerHTML = html;
  }
  function closeSettings(restore = true) {
    if (!inSettings()) return;
    const resume = returnStage && song && !display;
    returnStage = false;
    prefs.hidden = true;
    main.classList.remove('settingsView');
    $('prefsContent').replaceChildren();
    $('desktopSettings').removeAttribute('aria-current');
    desk.sync();
    [list.scrollTop,$('queue').scrollTop,$('matches').scrollTop] = settingsScroll;
    syncEscape();
    if (!restore) return;
    if(!song) window.NaBisLibrary?.restoreOrigin();
    if (resume) enterPlayer();
    else $('desktopSettings').focus({preventScroll:true});
  }
  function toggleSettings() {
    if (inSettings()) closeSettings();
    else $('options').click();
  }
  // The modal guide borrows the real controls without sending clicks,
  // starting a song, or changing the drawer's own return destination.
  function guideViews() {
    if (slidingOut) hide(true);
    const saved = {view:desk.view, side:main.dataset.side, inert:main.inert,
      stage:playing(), settings:inSettings(), jobs:!jobs.hidden, filter:filter.value};
    const positions = [prefs,list,$('matches'),$('queue'),$('jobs')].map(el=>[el,el.scrollTop]);
    const content = $('prefsContent');
    let view, previewTimer;
    closeJobs();
    delete main.dataset.side;
    body.classList.remove('sideOpen');
    function settings(on) {
      if (on === inSettings()) return;
      if (on && !saved.settings && !content.childElementCount)
        content.innerHTML = window.NaBisLibrary.settingsContent();
      prefs.hidden = !on;
      main.classList.toggle('settingsView',on);
      if (on) $('desktopSettings').setAttribute('aria-current','page');
      else $('desktopSettings').removeAttribute('aria-current');
    }
    function showView(next) {
      if (view === next) return;
      view = next;
      if (previewTimer) clearInterval(previewTimer);
      const stage = next === 'stage';
      body.classList.toggle('sideStage',stage);
      body.classList.toggle('guideDesk',!stage);
      body.classList.toggle('guidePreview',stage && !saved.stage);
      main.inert = stage;
      settings(next === 'settings');
      if (stage) {
        if (!saved.stage) {
          player.dataset.previewLabel = tr('на бис');
          if (!song) {
            $('clock').textContent = $('total').textContent = '0:00';
            slider($('seek'),0);
          } else {
            // The mini player has no visual frame loop. Mirror its clock
            // read-only while the tutorial shows the transport controls.
            const updateClock = () => {
              const t = audio.currentTime;
              if (!song?.duration) return;
              $('clock').textContent = time(t);
              slider($('seek'),1000*t/song.duration);
            };
            updateClock();
            previewTimer = setInterval(updateClock,250);
          }
        }
        showHUD();
      }
      if (stage || inSettings()) desk.sync();
      else {
        desk.navigate(next,false,true);
        // A no-match filter should not hide all three song controls.
        if (next === 'mine' && filter.value && !matchedCount && data.tracks.length) {
          filter.value = '';
          filter.oninput();
        }
      }
    }
    function restore() {
      if (previewTimer) clearInterval(previewTimer);
      body.classList.remove('guideDesk','guidePreview');
      delete player.dataset.previewLabel;
      body.classList.toggle('sideStage',saved.stage);
      if (saved.side) main.dataset.side = saved.side;
      body.classList.toggle('sideOpen',!!saved.side);
      main.inert = saved.inert;
      filter.value = saved.filter;
      settings(saved.settings);
      if (!saved.settings) content.replaceChildren();
      desk.navigate(saved.view,false,true);
      if (saved.jobs && !jobsButton.disabled) showJobs();
      for (const [el,top] of positions) el.scrollTop = top;
    }
    return {show:showView, restore, live:!!song};
  }
  function show(section) {
    if (!playing()) return;
    slidingOut?.cancel();
    slidingOut = null;
    closeJobs();
    if (!open()) {
      restorePriorView = desk.rememberView();
      priorScroll = [list.scrollTop,$('queue').scrollTop,$('matches').scrollTop];
    } else rememberScroll();
    main.inert = false;
    main.dataset.side = section;
    body.classList.add('sideOpen');
    syncEscape();
    desk.navigate(section,section==='search');
    scrollTarget(section).scrollTop = scroll.get(section) || 0;
    if (section==='mine') filter.focus({preventScroll:true});
    showHUD();
  }
  const scrollTarget = section => section==='queue' ? $('queue') : section==='search' ? $('matches') : list;
  function rememberScroll() {
    const section = main.dataset.side;
    scroll.set(section,scrollTarget(section).scrollTop);
  }
  function restoreDesk() {
    slidingOut = null;
    delete main.dataset.side;
    restorePriorView();
    [list.scrollTop,$('queue').scrollTop,$('matches').scrollTop] = priorScroll;
  }
  function hide(immediate = false) {
    closeJobs();
    if (!open()) return;
    slidingOut?.cancel();
    rememberScroll();
    body.classList.remove('sideOpen');
    syncEscape();
    main.inert = playing();
    if (playing()) player.focus({preventScroll:true});
    if (immediate || !main.animate || matchMedia('(prefers-reduced-motion: reduce)').matches) restoreDesk();
    else {
      // Keep the live drawer in place until the stage finishes expanding.
      // A quick reopen cancels the exit without restoring the home grid.
      const overlay = guest && matchMedia('(max-width: 700px)').matches;
      const shift = overlay ? 0 : 100 * (1 - (body.clientWidth - player.clientWidth) / main.offsetWidth);
      const slide = slidingOut = main.animate(
        [{transform:'translateX('+shift+'%)'},{transform:'translateX(100%)'}],
        {duration:290,easing:'cubic-bezier(.22,.75,.18,1)',fill:'forwards'});
      slide.onfinish = () => {
        if (slidingOut !== slide) return;
        slide.cancel();
        restoreDesk();
      };
    }
    showHUD();
  }
  function enter() {
    // This also runs when the queue advances or a new song is selected from
    // the drawer. The arrival wave must reveal an unobstructed stage.
    window.NaBisGuide?.finish();
    closeSettings(false);
    hide(true);
    if (display) {
      if (guest && window.NaBisLibrary?.menuOpen()) window.NaBisLibrary.closeMenu();
      leave();
      return;
    }
    body.classList.add('sideStage');
    main.inert = true;
    desk.sync();
    sync();
  }
  function leave() {
    window.NaBisGuide?.finish();
    returnStage = false;
    hide(true);
    body.classList.remove('sideStage');
    main.inert = false;
    desk.sync();
  }
  // The PIN screen can replace a live session at any moment, including
  // inside the tutorial, the preparation list or a browser popover.
  function resetGuest() {
    if (!guest) return;
    window.NaBisGuide?.finish();
    window.NaBisLibrary?.resetGuest();
    closeSettings(false);
    leave();
    filter.value='';
    filters.clear();
    body.classList.remove('lanRemote');
    scroll.clear();
    window.NaBisFinder?.resetGuest();
    $('pin').value='';
  }
  nav.querySelector('.brand').addEventListener('click', e => {
    e.preventDefault();
    if (guest && (!live || display)) return;
    if (inSettings()) return closeSettings();
    if (playing()) hide();
    else desk.navigate('search',false);
  });
  $('sideHide').onclick = () => hide();
  function onFull() {
    if (playing() && document.documentElement.classList.contains('native-fullscreen')) hide();
  }
  window.addEventListener('nabis-fullscreen',onFull);
  document.addEventListener('fullscreenchange',onFull);

  function key(e) {
    if (display || (guest && !live)) return false;
    if (e.isComposing) return true;
    if (e.key==='Escape') {
      if (!jobs.hidden) {e.preventDefault();closeJobs(true);return true;}
      if (inSettings()) {e.preventDefault();closeSettings();return true;}
      if (open()) {e.preventDefault();hide();return true;}
    }
    if ((e.metaKey || e.ctrlKey) && e.code==='KeyK') {
      e.preventDefault();revealSearch();$('query').select();return true;
    }
    if (inSettings()) return true;
    if (!playing()) return false;
    // A disappearing or disabled result can leave focus on the document.
    // Only an explicit move back to the stage should resume its arrow keys.
    if (body.classList.contains('sideOpen') && (e.target===body || e.target===document.documentElement)
      && e.key.startsWith('Arrow')) return true;
    // Focus follows the results, not just the input. Keep the drawer's
    // keyboard navigation separate from the stage shortcuts.
    return (main.contains(e.target) || nav.contains(e.target) || jobs.contains(e.target)) &&
      (e.target.matches('input,textarea,select') || e.key.startsWith('Arrow') || [' ','Enter'].includes(e.key));
  }
  function keepVisible() {
    if (window.NaBisGuide?.active()) return true;
    if (!playing()) return false;
    if (window.NaBisLibrary?.menuOpen?.() || open() || !jobs.hidden) return true;
    if (guest) return !!((matchMedia('(hover:hover)').matches && nav.matches(':hover')) ||
      nav.querySelector(':focus-visible') || player.querySelector('.hud :focus-visible,.hud :active'));
    return nav.matches(':hover,:has(:focus-visible)') || player.matches(':has(.hud :focus-visible),:has(.hud :active)');
  }
  for (const event of ['pointerenter','pointerleave','focusin','focusout'])
    nav.addEventListener(event,()=>{ if (playing()) showHUD(); });
  player.addEventListener('pointerup',showHUD);
  player.addEventListener('focusout',showHUD);

  // Saved versions have independent IDs. Only compare the exact source of
  // an online result, never a title shared by a cover or another recording.
  function matchesTrack(item,track) {
    if (!track) return false;
    if (item.ready || item.act === 'play') return track.id === item.id;
    if (item.externalUrl && item.externalUrl === track.external_url) return true;
    if (item.aliases?.some(key=>[track.music_id && 'yt:'+track.music_id,
      track.youtube_audio_id && 'youtube:'+track.youtube_audio_id, track.recording && 'sc:'+track.recording,
      ...(track.aliases||[])].includes(key))) return true;
    if (item.service==='sc' && item.recording && track.recording)
      return String(item.recording)===String(track.recording);
    if (!item.videoId) return false;
    if (item.service === 'yt') return item.videoId === track.music_id;
    // YouTube suggestions can omit the service. Music always specifies "yt".
    return (!item.service || item.service === 'youtube') &&
      (item.videoId === track.youtube_id || item.videoId === track.youtube_audio_id);
  }
  function currentTrack(item) {
    if (!item || display) return null;
    if (matchesTrack(item,song)) return song;
    const remote = data.tv?.id && byId[data.tv.id];
    return matchesTrack(item,remote) ? remote : null;
  }
  const current = item => !!currentTrack(item);
  function returnToSong(item) {
    const track = currentTrack(item);
    if (!track) return false;
    if (track !== song) {
      // Bring the existing TV controls into view without sending Play.
      if (playing()) minimize(true);
      if (window.NaBisRemote) window.NaBisRemote.open();
      else $('remoteToggle').focus();
    } else if (!playing()) enterPlayer();
    else {
      hide();
      player.focus({preventScroll:true});
      showHUD();
    }
    return true;
  }
  // Delegate from the persistent container. Table cells, compact rows and
  // card captions all use the same accessible buttons as the artwork.
  main.addEventListener('click', e => {
    if (e.defaultPrevented || e.button !== 0 || e.target.closest('button,a,input,label,select')) return;
    const row = e.target.closest('.track');
    const action = row?.querySelector('[data-act="play"],[data-act="prepare"],.coverPlay[data-again]');
    if (!action || (action.dataset.act === 'prepare' && !current(action.dataset))) return;
    // A synthetic click() discards the point on the caption or table row.
    if (action.dataset.act === 'play' && e.detail && !action.disabled)
      action.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,
        detail:e.detail,clientX:e.clientX,clientY:e.clientY}));
    else action.click();
  });
  // On macOS contextmenu can precede pointerup. Opening an auto popover
  // between the two events lets that same release dismiss it immediately.
  let contextPress;
  main.addEventListener('pointerdown', e => {
    contextPress = e.button===2 || (e.button===0 && e.ctrlKey) ? {id:e.pointerId} : null;
  });
  function finishContext(e) {
    if (!contextPress || contextPress.id!==e.pointerId) return;
    const show = contextPress.show;
    contextPress = null;
    if (e.type==='pointerup') show?.();
  }
  document.addEventListener('pointerup',finishContext,true);
  document.addEventListener('pointercancel',finishContext,true);
  window.addEventListener('blur',()=>{contextPress=null;});
  main.addEventListener('contextmenu', e => {
    const details = e.target.closest('.track')?.querySelector('[data-act="info"]');
    if (!details || e.target.closest('a,input,select')) return;
    e.preventDefault();
    const show = () => {
      if (window.NaBisLibrary) window.NaBisLibrary.menu(details.dataset.id,details,e);
      else details.click();
    };
    if (contextPress && e.button===2) contextPress.show=show;
    else show();
  });
  return {enter,leave,resetGuest,playing,open,show,select,sync,key,keepVisible,showJobs,revealSearch,nativeEscape,
    current,currentTrack,returnToSong,inSettings,toggleSettings,settingsPage,syncEscape,guideViews};
})();
