'use strict';
// Only the controller that started the song mirrors the display's instrument.
// The display owns playback and effects. The controller never opens audio.
window.NaBisRemotePrep = (() => {
  let active, preview;
  const idleScreen = () => live && !display && !song && !data.tv?.id && !data.tv?.loading &&
    data.tv?.screen;

  // Serialize optional preview messages, including minimize followed by a
  // new request. An unavailable preview must not hold up actual playback.
  let messages = Promise.resolve();
  function sendPreview(op, item) {
    messages = messages.then(() => {
      if (!live || data.tv?.screen !== item.screen) return;
      if (op === 'stage_prepare') {
        if (active !== item || item.failed || idleScreen() !== item.screen) return;
        item.sent = true;
      } else if (!item.sent) return;
      return command(op,item.id,null,{screen:item.screen,
        ...(op==='stage_prepare' && {origin:item.origin,instrument:item.instrument})});
    }).catch(() => {});
  }
  function closeController() {
    const current = active;
    if (!current) return;
    active = null;
    if (!current.completing && !current.failed) sendPreview('stage_hide',current);
    if (current.scene != null) window.Encore.close(current.scene);
    current.layer?.close?.();
    current.layer?.remove();
  }
  function endPreview() {
    if (!preview) return;
    clearTimeout(preview.timer);
    window.Encore?.close(preview.scene);
    preview = null;
  }
  function close() {
    closeController();
    endPreview();
  }
  function idleDisplay() {
    return live && display && !song && !preparation && !pollSession.loading &&
      pollSession.screen && pollSession.screen === data.tv?.screen;
  }
  function syncPreview() {
    const p = preview;
    if (!p) return;
    const job = data.jobs.find(j => j.id === p.id);
    if (!idleDisplay() || p.session !== pollSession || p.screen !== pollSession.screen ||
        !window.Encore?.active(p.scene) || !job || job.cancel || job.state === 'error')
      return endPreview();
    window.Encore.progress(job.progress, preparationMessage(job), p.scene, downloadLabel(job));
    // The controller may have disconnected before it could request play.
    if (job.state === 'done' && !p.timer)
      p.timer = setTimeout(() => { if (p === preview) endPreview(); }, 5000);
  }
  function receive({op,id,origin,instrument}) {
    if (op === 'stage_hide') {
      if (preview?.id === id) endPreview();
      return;
    }
    if (op !== 'stage_prepare' || !idleDisplay() || !window.Encore || preview) return;
    const job = data.jobs.find(j => j.id === id);
    if (!job || job.cancel || job.state === 'error') return;
    const fadeSound = flags.host ? window.EncoreSound?.release() : undefined;
    const scene = window.Encore.begin({title:job.title,artist:job.artist,model:'',silent:!fadeSound,fadeSound,origin,instrument});
    preview = {id,scene,session:pollSession,screen:pollSession.screen};
    syncPreview();
  }
  // Transfer ownership to the player without closing or restarting the scene.
  function take(id) {
    syncPreview();
    if (!preview || preview.id !== id) {
      endPreview();
      return null;
    }
    const {scene,timer} = preview;
    clearTimeout(timer);
    preview = null;
    return scene;
  }
  function mirror(item, onMinimize, onCancel) {
    const {track, origin, ready} = item;
    item.instrument = window.Encore.nextInstrument();
    item.scene = window.Encore.begin({
      title:track.title, artist:track.artist, model:'', origin, instrument:item.instrument,
      ready, silent:true, onMinimize, onCancel,
    });
  }
  function play(id, point) {
    const screen = idleScreen();
    if (!screen || active) return;
    const item = active = {id, screen, ready:true, track:byId[id] || {}, origin:{x:point.x,y:point.y}};
    mirror(item);
    return complete(item);
  }
  function begin(id, track, screen, point) {
    if (!screen || screen !== idleScreen() || active) return false;
    const origin = point && {x:point.x,y:point.y};
    const current = active = {id, screen, track, origin, misses:0};
    const minimize = () => {
      if (current !== active || current.completing) return;
      close();
      notify(tr('Подготовка продолжится в фоне. Когда песня будет готова, нажми «Спеть».'));
    };
    const cancel = guard(async () => {
      if (current !== active || current.completing) return;
      close();
      await control('dismiss', id);
    });
    if (window.Encore) mirror(current,minimize,cancel);
    sendPreview('stage_prepare',current);
    if (current.scene != null) return true;
    // Plain progress dialog for clients without the motion module.
    const layer = document.createElement('dialog');
    layer.className = 'remotePrep';
    layer.setAttribute('aria-labelledby','remotePreparationTitle');
    layer.innerHTML = `<div class="remotePrepBody"><button class="sub dismissPrep">${icon('down')}${tr('Свернуть')}</button>
      <h2 id="remotePreparationTitle">${tr('Готовим караоке')}</h2>
      <p class="prepTrack" dir="auto">${esc([track.title, track.artist].filter(Boolean).join(' · '))}</p>
      <progress max="100" aria-label="${tr('Подготовка')}"></progress>
      <p role="status"></p><button class="sub cancelPrep">${tr('Отменить')}</button></div>`;
    current.layer = layer;
    document.body.append(layer);
    layer.oncancel = e => { e.preventDefault(); minimize(); };
    layer.querySelector('.dismissPrep').onclick = minimize;
    layer.querySelector('.cancelPrep').onclick = cancel;
    if (layer.showModal) layer.showModal();
    else layer.setAttribute('open','');
    return true;
  }
  function failed(item, job) {
    if (item.failed) return;
    item.failed = true;
    sendPreview('stage_hide',item);
    const {layer, id, track, screen} = item;
    if (item.scene != null) {
      window.Encore.fail(item.scene,job,close,async () => {
        const next = await window.NaBisLibrary.retry(id);
        if (item !== active || !next) return;
        close();
        begin(next.id,track,screen,item.origin);
      });
      return;
    }
    layer.oncancel = e => { e.preventDefault(); close(); };
    layer.innerHTML = `<div class="remotePrepBody"><div class="prepTrack" dir="auto">${esc(track.title)}</div>
      ${window.NaBisLibrary.failure(job,'stage')}<p role="status"></p></div>`;
    layer.querySelector('.failureReturn').onclick = close;
    const retry = layer.querySelector('[data-act=retry]');
    if (!retry) return;
    retry.onclick = async event => {
      const point = event && launchOrigin(retry,event);
      retry.disabled = true;
      try {
        const next = await window.NaBisLibrary.retry(id);
        if (item !== active || !next) return;
        close();
        begin(next.id,track,screen,point);
      } catch (e) {
        retry.disabled = false;
        layer.querySelector('[role=status]').textContent = e.message;
      }
    };
  }
  async function complete(item) {
    item.completing = true;
    const {id,screen,origin,instrument,scene} = item;
    const open = () => {
      if (item !== active || !live || display || data.tv?.screen !== screen) return;
      window.NaBisDesk?.sentToScreen?.(id);
      window.NaBisRemote.request(id);
    };
    try {
      const res = await command('play',id,null,{screen,ifIdle:!item.ready,origin,instrument});
      if (item !== active) return;
      if (res?.stale || screen !== data.tv?.screen || !live) {
        sendPreview('stage_hide',item);
        return notify(item.ready ? tr('Экран отключён') : tr('Песня готова. Выбери экран и нажми «Спеть».'));
      }
      // Do not defer the play command or wait for audio on the controller.
      // Change the view under the wave only once it covers the whole library.
      if (scene != null) await window.Encore.reveal(scene,open);
      else open();
    } catch (error) {
      sendPreview('stage_hide',item);
      throw error;
    } finally {
      if (active === item) closeController();
    }
  }
  function sync() {
    syncPreview();
    const item = active;
    if (!item) return;
    if (item.completing) {
      if (!live || display || data.tv?.screen !== item.screen || (data.tv.id && data.tv.id !== item.id))
        closeController();
      return;
    }
    if (idleScreen() !== item.screen) return close();
    if (item.failed) return;
    const job = data.jobs.find(j => j.id === item.id);
    // One response can have been requested before this submission.
    if (!job) { if (item.seen || ++item.misses > 1) close(); return; }
    item.seen = true;
    if (job.cancel) return close();
    if (job.state === 'error') return failed(item, job);
    if (job.state === 'done') {
      if (!byId[item.id]) return close();
      return guard(complete)(item);
    }
    if (item.scene != null) {
      window.Encore.progress(job.progress,preparationMessage(job),item.scene,downloadLabel(job));
      return;
    }
    const bar = item.layer.querySelector('progress');
    if (Number.isFinite(job.progress)) bar.value = job.progress;
    item.layer.querySelector('[role=status]').textContent =
      [preparationMessage(job),downloadLabel(job)].filter(Boolean).join(' · ');
  }
  return {begin, play, close, idleScreen, sync, receive, take, presenting:() => active?.scene != null};
})();
