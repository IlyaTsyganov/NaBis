'use strict';

// One results list is shared by the desktop and the karaoke drawer. Local
// matches never depend on a remote request finishing.
window.NaBisFinder = (() => {
  const desk = window.NaBisDesk, input = $('query'), form = $('search');
  const results = $('results'), matches = $('matches');
  const files = $('upload'), tools = form.querySelector('.tools');
  const keep = $('keepTrack'), choice = $('keepChoice');
  const providers = ['yt','youtube','sc'];
  const fileLabel=document.createElement('span');
  fileLabel.textContent=files.textContent;
  files.replaceChildren(files.querySelector('svg'),fileLabel);
  results.querySelector('.heading').hidden = true;
  matches.innerHTML = `
    <section id="savedGroup" hidden><h3>Сохранённые</h3><div id="savedHits"></div></section>
    <section id="tempGroup" hidden><h3>Не сохранённые</h3><div id="tempHits"></div></section>
    <p id="libraryWarning" hidden></p>
    <section id="onlineGroup">
      <h3>Из сети</h3>
      <div id="onlineHits"></div><div id="onlineStatus" role="status"></div>
    </section>`;
  $('onlineHits').before(choice);
  input.setAttribute('role','searchbox');
  input.setAttribute('aria-controls','matches');
  for (const attr of ['aria-expanded','aria-autocomplete','aria-haspopup']) input.removeAttribute(attr);
  const query = () => input.value.trim().replace(/\s+/g,' ');
  const isLink = q => /^(?:[a-z][a-z0-9+.-]*:\/\/|\/\/|(?:[a-z0-9-]+\.)+[a-z]{2,}\/)/i.test(q);
  const keyOf = row => row.aliases?.find(ref=>jobs.has(ref)||submitting.has(ref)) || desk.sourceKey(row) || row.id;
  const normalize = s => s.normalize('NFKD').toLowerCase().replace(/\p{M}/gu,'')
    .replace(/[^\p{L}\p{N}]+/gu,' ').trim();
  const jobs = new Map(), submitting = new Set(), awaitingPoll = new Set();
  let active, composing = false, latestSing;
  const onlineList = $('onlineHits');
  const pageSize = 8;
  let tail = null, pendingDraw = 0;
  // Keep the expensive cover and button trees out of the drawer until the
  // user approaches them. The query still owns all provider results.
  const more = typeof IntersectionObserver === 'undefined' ? null :
    new IntersectionObserver(entries=>{
      if (entries.some(e=>e.isIntersecting && e.target===tail)) expand();
    }, {root:matches,rootMargin:'0px 0px 240px 0px'});
  function watchTail(node) {
    if (node===tail) return;
    if (tail) more.unobserve(tail);
    tail=node;
    if (tail) more.observe(tail);
  }
  function expand() {
    if (!active || !tail) return;
    watchTail(null);
    active.limit+=pageSize;
    refresh();
  }
  onlineList.addEventListener('focusin',e=>{
    if (tail?.contains(e.target)) expand();
  });
  // Provider results often arrive together. Commit them once, after the
  // player's frame callback. Direct actions and snapshot restores stay synchronous.
  function refresh() {
    if (!window.NaBisSidebar.playing()) return draw();
    if (!pendingDraw) pendingDraw=requestAnimationFrame(()=>{
      pendingDraw=0;
      draw();
    });
  }

  function open(on) {
    results.hidden = !on;
    main.classList.toggle('hasResults',on);
    if (on && files.parentElement===tools) $('find').before(files);
    else if (!on && files.parentElement!==tools) tools.append(files);
    $('emptyQuery').hidden = !input.value;
  }
  function stop() {
    watchTail(null);
    if (pendingDraw) cancelAnimationFrame(pendingDraw);
    pendingDraw=0;
    if (!active) return;
    clearTimeout(active.localTimer);
    clearTimeout(active.webTimer);
    active.localController?.abort();
    active.controller.abort();
    active = null;
  }
  function clear() {
    stop();
    keep.checked = false;
    open(false);
    for (const id of ['savedHits','tempHits','onlineHits']) $(id).replaceChildren();
    setIf('onlineStatus','');
    matches.scrollTop=0;
  }
  function resetGuest() {
    if (!desk.guest) return;
    input.value='';
    composing=false;
    jobs.clear();
    awaitingPoll.clear();
    clear();
  }
  function newQuery(q) {
    // Refreshing expired result IDs keeps the user's choice for this query.
    const save = active?.q===q && keep.checked;
    stop();
    const tokens = normalize(q).split(' ').filter(Boolean);
    const link = isLink(q);
    const local = link ? [] : data.tracks.filter(t=>{
      const label=normalize(t.artist+' '+t.title);
      return tokens.every(word=>label.includes(word));
    });
    active = {q, link, local, searchId:Date.now().toString(36)+Math.random().toString(36).slice(2), limit:more ? pageSize : Infinity, services:new Map(), controller:new AbortController(),
      submitted:false, localError:false, localPending:true};
    keep.checked = save;
    matches.scrollTop = 0;
    if (results.hidden) open(true);
    else $('emptyQuery').hidden=false;
    return active;
  }
  async function localSearch(state) {
    // A saved edit can change the matching words without changing the song ID.
    // Refresh local results independently of any ongoing provider searches.
    state.localController?.abort();
    state.localController = new AbortController();
    const signal=state.localController.signal;
    state.localPending = true;
    state.localStarted = true;
    try {
      const rows = await api('library-search',{query:state.q,all:true},signal);
      if (signal.aborted) return;
      state.local = rows;
      state.localError = false;
    } catch {
      if (!signal.aborted) state.localError = true;
    } finally {
      if (!signal.aborted) {
        state.localPending = false;
        if (state===active) refresh();
      }
    }
  }

  // Fan out once per query. Explicit links belong to a single resolver.
  async function request(state, service) {
    const batch = {pending:true,rows:[]};
    state.services.set(service,batch);
    const signal=state.controller.signal;
    try {
      const rows = await api('search',{query:state.q,searchId:state.searchId,service,serviceOnly:service!=='auto',
        studio:options.studio!==false, minus:options.minus, separator:options.separator},signal);
      if (signal.aborted) return;
      batch.rows = rows.filter(r=>!r.unavailable);
      for (const row of batch.rows) {
        if (row.ready && !state.local.some(t=>t.id===row.id)) state.local.push(row);
      }
    } catch (e) {
      batch.error = e.sourceMessage || e.message;
    } finally {
      batch.pending = false;
      if (state===active) refresh();
    }
  }
  function online(state, retry=false) {
    if (state!==active) return;
    clearTimeout(state.webTimer);
    state.webTimer = null;
    for (const service of state.link ? ['auto'] : providers.filter(id=>flags.services[id])) {
      const old = state.services.get(service);
      // Recheck local-only link replies on Enter. The song may have been
      // deleted before the next library poll reaches this window.
      if (!old || (retry && !old.pending && (old.error || !old.rows.some(row=>!row.ready))))
        request(state,service);
    }
    // Preserve the lyric/approximate-name resolver on an explicit search.
    if (!state.link && state.submitted && state.q.includes(' ') &&
        (!state.services.has('auto') || (retry && state.services.get('auto').error))) request(state,'auto');
    draw();
  }
  function start(explicit) {
    if (composing || !live) return;
    const q=query();
    if (!normalize(q)) {
      clear();
      if (explicit) {
        input.focus();
        notify(tr('Введи название, исполнителя или несколько слов.'));
      }
      return;
    }
    if (explicit) desk.searched(q);
    // The host expires old search IDs. A repeat search must fetch fresh
    // results rather than keep offering the rejected recording ID.
    const state = active?.q===q && !(explicit && active.rejected?.expired) ? active : newQuery(q);
    if (explicit) {
      state.submitted = true;
      clearTimeout(state.localTimer);
      localSearch(state);
      online(state,true);
    } else {
      clearTimeout(state.localTimer);
      clearTimeout(state.webTimer);
      state.localTimer=setTimeout(()=>{
        if (state!==active || state.localStarted) return;
        localSearch(state);
      },80);
      // Do not send pasted links, single letters or private typing to a service.
      if (!state.link && normalize(q).length>=2 && pref.get('onlineHints',true))
        state.webTimer=setTimeout(()=>{
          if (active!==state) return;
          state.webTimer=null;
          if (desk.view==='search' && !main.inert && !window.NaBisSidebar.inSettings() && !window.NaBisGuide?.active() &&
              pref.get('onlineHints',true)) online(state);
          else draw();
        },480);
      draw();
    }
  }
  function rowsFor(state) {
    const batches=[...state.services.values()];
    const local=new Map(), seen=new Set();
    function include(track,why) {
      if (!track || local.has(track.id)) return;
      local.set(track.id,{...track,ready:true,why});
      seen.add(keyOf(track));
    }
    for (const row of state.local) include(byId[row.id],row.why);
    // A later server snapshot can arrive first. Use the richest snapshot
    // of each recording for covers, pending jobs and library matches.
    const latest=new Map();
    const size=row=>row.versionCount || row.aliases?.length || 0;
    for (const batch of batches) for (const row of batch.rows) {
      const old=latest.get(row.id);
      if (!old || size(row)>size(old)) latest.set(row.id,row);
    }
    for (const row of latest.values()) {
      const key=keyOf(row);
      const match=byId[jobs.get(key)] || (row.ready ? byId[row.id] :
        window.NaBisSidebar.currentTrack(row) || byId[desk.recording(row).id]);
      if (match) {
        include(match,row.why);
        seen.add(key);
      }
    }
    const grouped=new Map(providers.map(id=>[id,[]]));
    const extra=[];
    for (const row of latest.values()) {
      const key=keyOf(row);
      if (row.ready || seen.has(key)) continue;
      seen.add(key);
      (grouped.get(row.service) || extra).push(row);
    }
    return {local:[...local.values()],remote:[...grouped.values(),extra].flat(),batches};
  }
  function card(row) {
    const {id,title,artist,ready,temporary}=row, key=keyOf(row);
    const job=ready ? null : jobs.get(key);
    const busy=submitting.has(key);
    const rejected=!ready && !job && !busy && active.rejected?.id===id ? active.rejected : null;
    const target=job || id;
    const i=data.queue.indexOf(target);
    const queued=i>=0;
    const queueLabel=queued ? tr('Убрать из очереди') :
      ready || job ? tr('В очередь') : tr('Подготовить и добавить в очередь');
    const queueAction=queued ? 'remove' : ready || job ? 'add' : 'enqueue';
    // Guests may reserve a slot during submission or remove an existing
    // one. Only the host can add an already pending job back to the queue.
    const queue=desk.guest && job && !queued ? '' : `<button class="round queueToggle" data-act="${queueAction}" data-id="${esc(target)}" data-i="${i}"
      aria-label="${queueLabel}" title="${queueLabel}" aria-pressed="${queued}" ${busy?'disabled':''}>${icon(queued?'check':'add')}</button>`;
    const meta=[row.duration?time(row.duration):''].filter(Boolean);
    if (row.why==='words') meta.push(tr('По словам'));
    if (row.why==='possible') meta.push(tr('Возможно'));
    const primary=ready
      ? `<button type="button" class="accent" data-act="play" data-id="${esc(id)}">${tr('Спеть')}</button>`
      : `<button type="button" class="${job||busy||rejected?'prepareTrack':'accent'}" data-act="${rejected?.act || 'prepare'}" data-id="${esc(id)}" ${job||busy?'disabled':''}>${job||busy?tr('Подготовка…'):rejected?.expired?tr('Повторить поиск'):rejected?tr('Попробовать ещё раз'):tr('Спеть')}</button>`;
    const details=ready?round('dots','info',tr('Действия с песней'),id):'';
    const note=!ready && row.reference
      ? `<small class="release-origin">${tr('Звук подберём из студийной записи')}</small>` : '';
    const link=!ready && row.externalUrl && /^https:\/\/(?:music\.apple\.com|open\.spotify\.com|vkvideo\.ru|rutube\.ru)\//.test(row.externalUrl)
      ? `<a class="watch-video" href="${esc(row.externalUrl)}" target="_blank" rel="noreferrer noopener">${tr('Открыть на сайте ↗')}</a>` : '';
    const description=[artist,...meta,row.album].filter(Boolean).join(' · ');
    const credits=[
      artist && `<bdi class="hitArtist">${esc(artist)}</bdi>`,
      meta.length && `<span>${esc(meta.join(' · '))}</span>`
    ].filter(Boolean).join('');
    return `<div class="row track" data-hit="${esc(id)}">
      ${desk.tiles(row)}<div class="stretch"><strong title="${esc(title)}">${esc(title)}</strong>
      <small class="hitCredits" title="${esc(description)}">${credits}</small>${note}${link}</div>
      <div class="hitActions">${desk.favoriteButton(row)}${temporary?keepButton(row):''}${queue}${primary}${details}</div>
      ${rejected?`<div class="failureInline" role="status">${window.NaBisLibrary.failure({submission:true,msg:rejected.msg},'submit')}</div>`:''}</div>`;
  }
  // Retain already mounted cards when a slower provider responds. In
  // particular, inserting a new batch must not reload the other covers,
  // lose keyboard focus or restart all the macOS graphic observers.
  const template=document.createElement('template');
  function renderRows(list,rows) {
    if (!rows.length) {
      if (!list.firstElementChild) return false;
      list.replaceChildren();
      return true;
    }
    const old=new Map(Array.from(list.children,node=>[node.dataset.hit,node]));
    let changed=false;
    const next=rows.map(row=>{
      const html=card(row);
      const mounted=old.get(row.id);
      if (mounted && mounted._card===html) {
        old.delete(row.id);
        return mounted;
      }
      template.innerHTML=html;
      const node=template.content.firstElementChild;
      node._card=html;
      return node;
    });
    for (const node of old.values()) node.remove();
    for (let i=0;i<next.length;i++) {
      if (list.children[i]===next[i]) continue;
      list.insertBefore(next[i],list.children[i] || null);
      changed=true;
    }
    return changed || old.size>0;
  }
  function draw() {
    if (pendingDraw) cancelAnimationFrame(pendingDraw);
    pendingDraw=0;
    if (!active) return;
    const focused=document.activeElement, hit=focused?.closest('#matches [data-hit]');
    const {local,remote,batches}=rowsFor(active);
    active.hits=new Map(remote.map(r=>[r.id,r]));
    const pending=batches.some(b=>b.pending);
    const failures=batches.filter(b=>b.error);
    let localChanged=false;
    for (const [prefix,temporary] of [['saved',false],['temp',true]]) {
      const rows=local.filter(t=>!!t.temporary===temporary);
      $(prefix+'Group').hidden=!rows.length;
      if (renderRows($(prefix+'Hits'),rows)) localChanged=true;
    }
    $('libraryWarning').hidden=!active.localError;
    if (active.localError) $('libraryWarning').textContent=tr('Не удалось проверить библиотеку.');
    $('onlineGroup').hidden=active.link && !!local.length && !remote.length && !pending;
    choice.hidden=!remote.some(r=>!jobs.has(keyOf(r)));
    renderRows(onlineList,remote.slice(0,active.limit));
    watchTail(remote.length>active.limit ? onlineList.lastElementChild : null);
    let feedback='';
    if (pending) feedback=tr('Ищу песни…');
    else if (!batches.length) feedback=active.webTimer ? '' : tr('Нажми «Найти», чтобы искать в сети.');
    else if (failures.length) feedback=remote.length?tr('Часть источников недоступна.'):i18n.message(failures[0].error);
    else if (!remote.length) feedback=tr(local.length?'В сети нет других совпадений.':'Нет совпадений');
    setIf('onlineStatus',esc(feedback)+(!pending && failures.length
      ? ` <button type="button" class="sub" data-retry>${tr('Повторить поиск')}</button>` : ''));
    matches.setAttribute('aria-busy',String(active.localPending));
    if (localChanged) window.NaBisLibrary.markCurrent(matches);
    // A changed heart, queue state or retention group can replace the focused
    // card. Follow its control by result ID, never by its position in the list.
    if (hit && document.activeElement===document.body) {
      const row=matches.querySelector('[data-hit="'+CSS.escape(hit.dataset.hit)+'"]');
      const control=['.favorite','.queueToggle','.watch-video','[data-act=save]','[data-act=info]']
        .find(selector=>focused.matches(selector));
      const replacement=control && row?.querySelector(control+':not(:disabled)');
      (replacement || row?.querySelector(resultAction) || input).focus({preventScroll:true});
    }
  }


  // A preparation can outlive the current query or song on stage.
  // Keep the reservation by recording, never by title or list index.
  let libraryVersion, queueVersion;
  function sync() {
    let changed = false;
    for (const [k,id] of jobs) {
      const job=data.jobs.find(j=>j.id===id);
      // An older poll may finish just after the prepare response.
      if (job || byId[id]) awaitingPoll.delete(id);
      else if (awaitingPoll.delete(id)) continue;
      if (job?.state==='error' || job?.cancel || (!job && !byId[id] && !submitting.has(k))) {
        jobs.delete(k);
        changed=true;
      }
    }
    const version=data.tracks.map(t=>t.id+(t.temporary?'?':'')).join(',');
    const order=data.queue.join(',');
    if (active && (changed || libraryVersion!==version || queueVersion!==order)) {
      if (libraryVersion!==version && active.localStarted) localSearch(active);
      draw();
    }
    libraryVersion=version;
    queueVersion=order;
  }
  // A retry can come from the task list after the search has changed.
  // Use the original recording key so the row follows the new job too.
  async function prepare(key,payload) {
    if (jobs.has(key) || submitting.has(key)) return;
    submitting.add(key);
    draw();
    try {
      const job=await api('prepare',payload);
      jobs.set(key,job.id);
      awaitingPoll.add(job.id);
      window.NaBisLibrary.trackRequest?.(job.id,payload,key);
      return job;
    } finally {
      submitting.delete(key);
      draw();
    }
  }
  async function action(button,origin) {
    if (!active || button.disabled || button.isConnected===false) return;
    const {id,act,i}=button.dataset;
    if (act==='add' || act==='remove') {
      if (desk.guest && act==='add' && !byId[id]) return;
      button.disabled=true;
      const order=data.queue.slice();
      try {
        await control(act,id,null,act==='add' ? {unique:true} : {index:Number(i),order,unique:true});
        if (act==='add') notify(tr('Добавлено в очередь'));
        else if (order.indexOf(id)!==order.lastIndexOf(id)) notify(tr('Убрана одна копия. Песня осталась в очереди.'));
        else notify(tr('Убрано из очереди'));
      } catch (e) {
        if (e.sourceMessage==='Очередь уже изменилась. Повтори действие.') await poll();
        throw e;
      } finally { button.disabled=false; }
      return;
    }
    const item=active.hits.get(id);
    if (!item) return;
    if (active.rejected?.id===id && active.rejected.expired) return start(true);
    const key=keyOf(item);
    const state=active;
    // Only the most recent explicit Sing may take the stage. A delayed
    // submission must never replace a newer song or a different display.
    const sing=act==='prepare';
    const intent=sing && (latestSing={playback:loadNo,drawer:window.NaBisSidebar.open()});
    const local=sing && !display && !data.tv && !!window.Encore;
    const target=sing && window.NaBisRemotePrep?.idleScreen();
    let job;
    try {
      job=await prepare(key,{...options,id,save:keep.checked,queue:act==='enqueue'});
    } catch (e) {
      if (state!==active || !e.sourceMessage) throw e;
      state.rejected={id,act,msg:e.sourceMessage,expired:e.sourceMessage==='Выполни поиск ещё раз.'};
      draw();
      return;
    }
    if (!job) return;
    if (state.rejected?.id===id) state.rejected=null;
    if (state===active) keep.checked=false;
    const current=intent && intent===latestSing && state===active && live &&
      intent.playback===loadNo && !display && !preparation && desk.view==='search' &&
      intent.drawer===window.NaBisSidebar.open() && !window.NaBisSidebar.inSettings() && !window.NaBisGuide?.active();
    if (current && local && !data.tv) {
      startLocalPreparation(job.id,{title:item.title,artist:item.artist,origin},window.EncoreSound?.release());
    } else if (!sing) {
      notify(tr('Добавлено в очередь'));
    } else if (!current || !target || !window.NaBisRemotePrep.begin(job.id,item,target,origin)) {
      notify(tr('Подготовка продолжится в фоне. Когда песня будет готова, нажми «Спеть».'));
    }
    await poll();
  }

  window.NaBisSearchSnapshot=()=>{
    const saved=active, value=input.value, checked=keep.checked;
    return ()=>{
      if (saved!==active) {
        stop();
        if (saved) {
          const services=new Map([...saved.services].filter(([,batch])=>!batch.pending));
          active={...saved,services,controller:new AbortController(),webTimer:null};
          localSearch(active);
        }
      }
      input.value=value;
      keep.checked=checked;
      open(!!active);
      draw();
    };
  };
  form.addEventListener('submit',e=>{e.preventDefault();start(true);});
  input.addEventListener('compositionstart',()=>{composing=true;stop();});
  input.addEventListener('compositionend',()=>{composing=false;start(false);});
  input.addEventListener('input',()=>start(false));
  const resultAction='button:is([data-act=play],[data-act=prepare]):enabled';
  input.addEventListener('keydown',e=>{
    if (composing || e.isComposing) return;
    if (e.key==='Escape' && !window.NaBisSidebar.open()) {
      e.preventDefault();
      input.value='';
      clear();
    }
    if (e.key==='ArrowDown' && active && !e.defaultPrevented && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) {
      e.preventDefault();
      matches.querySelector(resultAction)?.focus();
    }
  });
  matches.addEventListener('keydown',e=>{
    if (!active || e.isComposing || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey ||
        !['ArrowUp','ArrowDown'].includes(e.key) || !e.target.matches(resultAction)) return;
    const actions=Array.from(matches.querySelectorAll(resultAction));
    const index=actions.indexOf(e.target);
    if (index<0) return;
    e.preventDefault();
    if (e.key==='ArrowUp' && index===0) input.focus();
    else actions[index+(e.key==='ArrowDown'?1:-1)]?.focus();
  });
  click('emptyQuery',()=>{input.value='';clear();input.focus();});
  click('clear',clear);
  matches.addEventListener('click',e=>{
    if (active && e.target.closest('[data-retry]')) online(active,true);
  });
  $('jobs').addEventListener('click',e=>{
    const button=e.target.closest('[data-videos]');
    const job=button && data.jobs.find(j=>j.id===button.dataset.videos);
    if (!job) return;
    window.NaBisSidebar.revealSearch();
    input.value=job.artist+' — '+job.title;
    start(true);
  });
  i18n.onChange(draw);
  function lyricsChanged() {
    if (active?.localStarted && !active.link) localSearch(active);
  }
  return {sync,action,refresh,prepare,lyricsChanged,resetGuest};
})();
