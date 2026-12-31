'use strict';

// The LAN view shares the library and queue. Host-only commands stay out
// of the menu and shortcuts. The server independently checks permissions.
window.NaBisLibrary = (() => {
  const desk = window.NaBisDesk, panel = window.NaBisSidebar;
  const guest = desk.guest;
  const models = {
    fast:['Быстро · Fast','Быстро отделяет голос. В сложных местах в минусе может остаться часть вокала.'],
    kim:['Баланс · Kim','Для большинства песен. Сочетает качество разделения и скорость подготовки.'],
    mel:['Максимальное качество · RoFormer','Для сложных аранжировок. Обработка обычно дольше и требует больше памяти.'],
  };
  const hint = () => tr(models[options.separator]?.[1] || 'Модель выделения вокала');
  function modelHint() { if ($('modelHint')) $('modelHint').textContent = hint(); }
  function modelSetting() {
    if (guest || !flags.separators) return '';
    const choices = Object.entries(flags.separators).map(([id,label])=>
      `<option value="${esc(id)}"${id===options.separator?' selected':''}>${esc(tr(models[id]?.[0] || label))}</option>`).join('');
    return `<label class="separatorField"><span>${tr('Подавление вокала')}</span>
      <select name="karaokeModel">${choices}</select>
      <small id="modelHint">${hint()}</small><small>${tr('Выбор применяется только к новым песням.')}</small></label>`;
  }
  function settingsContent() {
    const open = $('moreSettings')?.open;
    const level = window.EncoreSound?.level;
    return `<div class="stack" id="opts">
      <h3>${tr('Внешний вид')}</h3>
      <label><span>${tr('Язык интерфейса')}</span><select name="uiLanguage">${i18n.options()}</select></label>
      <h3>${tr('Караоке')}</h3>
      ${!guest && level != null ? `<label class="effectsSetting">
        <span>${tr('Громкость эффектов')}</span>
        <span class="effectsLevel" dir="ltr">
          <input id="effectsVolume" type="range" min="0" max="100" step="1"
            value="${level}" aria-valuetext="${level}%" style="--ratio:${level}%">
          <span id="effectsPercent" aria-hidden="true">${level}%</span>
        </span></label>` : ''}
      ${modelSetting()}${languagesHTML()}
      ${check('video',tr('Показывать клип, если доступен'), options.video)}
      ${check('queue',tr('Добавлять готовые песни в очередь'),options.queue)}
      <details id="moreSettings"${open?' open':''}><summary>${tr('Дополнительно')}</summary>
      ${check('onlineHints',tr('Подсказки из интернета при вводе'),pref.get('onlineHints',true))}
      ${check('minus',tr('Сначала искать готовый минус'),options.minus)}
      </details></div>`;
  }
  function devices() {
    if (guest) return;
    const choice = (screen, title, caption) => `<button type="button" class="pairChoice" id="${screen?'manageScreen':'manageNetwork'}">
      ${pairPicture(data.tv ? !screen : screen)}<span><b>${tr(title)}</b><small>${tr(caption)}</small></span>${icon('down')}</button>`;
    modal(tr('Где показывать караоке?'),`<div class="pairing">
      ${data.tv ? choice(true,'Экран ТВ подключён','Управляй подключённым экраном или отключи его.')
        : choice(true,'На этом компьютере','Музыка и слова будут здесь. Управляй с телефона или другого компьютера.')}
      ${data.tv ? choice(false,'Подключить устройство','Телефон или телевизор в той же сети Wi-Fi.')
        : choice(false,'На другом устройстве','Открой караоке на телевизоре, телефоне или другом компьютере.')}
      <small class="pairWifi">${icon('wifi')}${tr('Все устройства должны быть в одной сети Wi-Fi.')}</small>
      ${data.network ? unshareButton() : ''}
    </div>`);
    const button = $('manageScreen');
    button.screen = data.tv?.screen;
    click('manageScreen', () => {
      // Managing another device must never turn into starting this display.
      if (button !== $('manageScreen') || button.screen !== data.tv?.screen) return;
      if (!data.tv) return setupPairing(true,button);
      dismiss();
      $('display').click();
    });
    click('manageNetwork', function () {
      if (this !== $('manageNetwork') || button.screen !== data.tv?.screen) return;
      return setupPairing(false,this);
    });
    if (data.network) bindUnshare();
  }

  // The system picker may use a different language from the app.
  function attachment(name,label,accept) {
    return `<label><span>${label}</span>
      <span class="filePicker"><b>${tr('Выбрать файл')}</b>
        <span id="${name}File" dir="auto" aria-hidden="true">${tr('Файл не выбран')}</span>
        <input type="file" name="${name}" accept="${accept}">
      </span></label>`;
  }
  function fileForm(aud) {
    return `<form class="stack" id="files">
      <div id="dropSong">${icon('upload')}<div>
        <label class="btn filePicker">${tr('Выбрать трек на компьютере')}
          <input type="file" name="audio" accept="${aud},.m4v,.mkv,.mov,.avi" required aria-describedby="trackFile">
        </label>
        <small id="trackFile" dir="auto">${tr('Или перетащи сюда аудио или видео')}</small>
      </div></div>
      <div class="split"><label><span>${tr('Исполнитель')}</span><input name="artist" maxlength="120"></label>
      <label><span>${tr('Название')}</span><input name="title" maxlength="140"></label></div>
      <details><summary>${tr('Дополнительно')}</summary><div class="stack">
        ${check('ready',tr('Это уже минус'))}
        ${attachment('lyrics',tr('Текст с метками LRC или обычный TXT · по желанию'),'.lrc,.txt')}
        ${attachment('video',tr('Клип · звук будет отключён'),'.mp4,.m4v,.mkv,.webm,.mov,.avi')}
        ${attachment('minus',tr('Отдельный минус к студийной записи'),aud)}${languagesHTML()}
        ${check('online',tr('Искать недостающие материалы в сети'),true)}
        ${check('queue',tr('Добавить в очередь после подготовки'),options.queue)}
        <small>${tr('До 12 минут и 650 МБ в сумме. Для готового минуса без голоса нужен LRC.')}</small>
      </div></details>
      ${check('save',tr('Сохранить после подготовки'))}
      <small>${tr('Без галочки песня доступна до закрытия программы.')}</small>
      <div class="failureInline" role="status" hidden></div>
      <button class="accent">${tr('Подготовить')}</button></form>`;
  }
  function guess(filename) {
    const base=filename.replace(/\.[^.]+$/,'').replace(/_/g,' ').replace(/^\d{1,2}\.\s+/,'').trim();
    const [artist,...rest] = base.split(/\s+[-–—]\s+/);
    return rest.length ? [artist,rest.join(' — ')] : ['',base];
  }
  function selectFile(dropped,recovery) {
    const fields=$('files').elements;
    for (const name of ['lyrics','video','minus']) {
      const field=fields[name];
      field.onchange=()=>{ $(name+'File').textContent=field.files[0]?.name || tr('Файл не выбран'); };
    }
    fields.audio.onchange=()=>{
      const file=fields.audio.files[0];
      $('trackFile').textContent=file?.name || tr('Или перетащи сюда аудио или видео');
      if (!file) return;
      const names = guess(file.name);
      [fields.artist,fields.title].forEach((el,i)=>{
        if (!el.value || el.dataset.guess===el.value) {
          el.value=names[i].slice(0,el.maxLength);
          el.dataset.guess=el.value;
        }
      });
    };
    if (recovery) $('files').querySelector('details').open=true;
    if (dropped) assignFile(dropped);
  }
  function fileNames(payload) {
    for (const k of ['artist','title']) {
      const field = $('files').elements[k];
      if (field.dataset.guess && field.value===field.dataset.guess) {
        payload.set(k==='title'?'guessTitle':'guessArtist',field.value);
        payload.delete(k);
      }
    }
  }
  function assignFile(file,input=$('files').elements.audio) {
    if (input.disabled) return;
    const name=file.name.toLowerCase();
    if (!input.accept.split(',').some(ext=>name.endsWith(ext.trim()))) {
      notify(input.name==='audio' ? tr('Выбери или перетащи аудио или видео') : input.labels[0].querySelector('span').textContent);
      return;
    }
    const transfer=new DataTransfer();
    transfer.items.add(file);
    input.files=transfer.files;
    input.dispatchEvent(new Event('change',{bubbles:true}));
  }
  function dropping(e) {
    return flags.host && e.dataTransfer?.types.includes('Files') &&
      (e.target.closest?.('#files') || !e.target.closest?.('input[type=file]'));
  }
  document.addEventListener('dragover',e=>{
    if (!dropping(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect='copy';
  });
  document.addEventListener('drop',e=>{
    if (!dropping(e)) return;
    e.preventDefault();
    if (window.NaBisGuide.active() || preparation || (!$('shade').hidden && !$('files'))) return;
    const files=e.dataTransfer.files;
    if (files.length!==1) return notify(tr('Выбери один файл.'));
    if (!$('files')) return uploadRecording(files[0]);
    // A label and its native file control are one drop target.
    const field=e.target.closest?.('#files label')?.control;
    assignFile(files[0],field?.type==='file' ? field : $('files').elements.audio);
  });

  // One menu for right-click, keyboard activation and the ellipsis.
  const popup=document.createElement('div');
  popup.id='songActions';
  popup.setAttribute('popover','auto');
  popup.setAttribute('role','menu');
  document.body.append(popup);
  // Some TV browsers lack HTML popovers and the :popover-open selector.
  const nativeMenu=typeof popup.showPopover==='function';
  const menuOpen=()=>nativeMenu ? popup.matches(':popover-open') : !popup.hidden;
  let menuTrigger;
  function closeMenu() {
    if (nativeMenu) popup.hidePopover();
    else popup.hidden=true;
  }
  if (!nativeMenu) {
    popup.hidden=true;
    const outside=e=>{if (!popup.hidden && !popup.contains(e.target)) closeMenu();};
    document.addEventListener('pointerdown',outside,true);
    document.addEventListener('focusin',outside,true);
  }
  function menu(id,trigger,event) {
    const track=byId[id];
    if (!track || (guest && (!live || display))) return;
    const selected=desk.isFavorite(track);
    const actions=[
      ['play',panel.current({id,ready:true})?'Вернуться':'Спеть',origin=>chooseFromMenu(track,origin)],
      ['add','В очередь',async()=>{await control('add',id); notify(tr('Добавлено в очередь'));}],
      ['heart',selected?'Убрать из избранного':'В избранное',()=>desk.setFavorite(byId[id],!selected)],
      ['disk','Сохранить песню',()=>saveTrack(id),!!track.temporary],
      ['table','Изменить текст и время',()=>info(id,'editText'),!guest],
      ['wave','Сверить с вокалом',()=>info(id,'syncWords'),!guest&&!!(track.vocal&&track.text)],
      ['dots','Подробнее',()=>info(id)],
      ['close','Удалить песню',()=>info(id,'delete'),!guest]
    ].filter(a=>a[3]!==false);
    popup.setAttribute('aria-label',track.title);
    popup.innerHTML=actions.map(([glyph,label],i)=>`<button role="menuitem" type="button" data-choice="${i}">${icon(glyph)}${tr(label)}</button>`).join('');
    popup.onclick=guard(async e=>{
      const button=e.target.closest('button');
      if(!button)return;
      const [action,,run]=actions[button.dataset.choice];
      const point=action==='play' ? launchOrigin(button,e) : undefined;
      closeMenu();
      if (guest && (!live || display || !byId[id])) return;
      await run(point);
    });
    const pos=trigger.getBoundingClientRect();
    const context=event.type==='contextmenu' && event.clientX;
    menuTrigger=trigger;
    if (nativeMenu) popup.showPopover();
    else popup.hidden=false;
    const x=context?event.clientX:pos.right-popup.offsetWidth, y=context?event.clientY:pos.bottom+4;
    popup.style.left=clamp(x,8,innerWidth-popup.offsetWidth-8)+'px';
    popup.style.top=clamp(y,($('windowBar')?.offsetHeight||0)+6,innerHeight-popup.offsetHeight-8)+'px';
    popup.firstElementChild.focus({preventScroll:true});
  }
  popup.onkeydown=e=>{
    e.stopPropagation();
    if (!nativeMenu && e.key==='Escape') {
      e.preventDefault();
      closeMenu();
      menuTrigger?.focus({preventScroll:true});
    }
    if (['ArrowDown','ArrowUp'].includes(e.key)) {
      e.preventDefault();
      const items=Array.from(popup.children), i=items.indexOf(document.activeElement);
      items[(i+(e.key==='ArrowDown'?1:-1)+items.length)%items.length].focus();
    }
  };
  window.addEventListener('resize',()=>{if(menuOpen())closeMenu()});
  function chooseFromMenu(track,origin) {
    if (panel.returnToSong({id:track.id,ready:true})) return;
    const fadeSound=!song&&!data.tv ? window.EncoreSound?.release() : null;
    return choose(track.id,null,{fadeSound,origin});
  }
  // Only the submitting window owns a retry. FormData holds the selected
  // File handles without reading their contents into JS or browser storage.
  const requests = new Map();
  function trackRequest(id,body,key) {
    requests.set(id,{body,key,seen:false,busy:false});
  }
  function pruneRequests() {
    if (!requests.size) return;
    for (const [id,request] of requests) {
      const job=data.jobs.find(j=>j.id===id);
      // One in-flight poll may predate the submission response.
      if (job?.cancel || job?.state==='done' || (!job && request.seen)) requests.delete(id);
      else request.seen=true;
    }
  }
  async function retry(id) {
    const request=requests.get(id);
    if (!request || request.busy) return;
    request.busy=true;
    try {
      const {body,key}=request;
      const job=key ? await window.NaBisFinder.prepare(key,body) :
        await api(body instanceof FormData?'upload':'prepare',body);
      if (!job) throw Error(tr('Эта запись уже добавлена в подготовку.'));
      if (!key) trackRequest(job.id,body);
      requests.delete(id);
      // Failure to hide an old message must never resubmit a successful request.
      command('dismiss',id).catch(()=>{});
      return job;
    } finally { request.busy=false; }
  }

  function failureInfo(job) {
    const {msg='',progress=0}=job;
    if (job.submission) {
      if (msg==='Выполни поиск ещё раз.') return [tr('Результаты поиска устарели'),''];
      if (msg.includes('В очереди уже')) return [tr('Очередь заполнена'),tr('Убери одну песню из очереди и попробуй ещё раз.')];
      return [tr('Не удалось начать подготовку'),/файл|аудио|видео/i.test(msg) ? tr('Проверь формат и размер файла.') : ''];
    }
    // Prefer the server's structured reason to a guess from the last stage.
    // Guests can retry a job, but only the host can supply a local file.
    const alternative = guest ? tr('Выбери другую запись.') : tr('Выбери другую версию песни или добавь свой файл.');
    switch (job.reason) {
      case 'HTML_RESPONSE': return [tr('Сервис вернул веб-страницу вместо записи.'),alternative];
      case 'NO_AUDIO': return [tr('В записи нет звуковой дорожки.'),alternative];
      case 'INCOMPLETE': return [tr('Запись загружена не полностью.'),tr('Проверь подключение к интернету и попробуй ещё раз.')];
      case 'RATE_LIMIT': return [tr('Сервис временно ограничил запросы'),tr('Подожди несколько минут и попробуй ещё раз.')];
      case 'NETWORK_ERROR': return [tr('Сервис не ответил'),tr('Проверь подключение к интернету и попробуй ещё раз.')];
      case 'ACCESS_DENIED': return [tr('Запись недоступна'),alternative];
      case 'NO_FORMAT': return [tr('Нет подходящего формата аудио.'),alternative];
      case 'NO_SPACE': return [tr('Не хватает места на диске.'),guest ?
        tr('Попроси освободить место на компьютере с NaBis.') : tr('Освободи место на диске и повтори попытку.')];
      case 'WRONG_RECORDING': return [tr('Найдена другая версия песни.'),alternative];
    }
    // Both vocal and lyric models can fail to download. Their details already
    // include recovery advice, not a diagnosis of a full disk.
    if (msg.startsWith('Не удалось загрузить модель с ') || msg.startsWith('Файл модели загружен не полностью.'))
      return [tr('Не удалось загрузить модель'),''];
    if (progress>=87) return [tr('Не удалось подготовить клип'),tr('Попробуй подготовить песню без клипа.')];
    if (progress>=65 || /LRC|TXT/.test(msg))
      return [tr('Не удалось подготовить текст'),guest?'':tr('Проверь язык песни или добавь свой файл с текстом.')];
    if (progress>=63 || msg.startsWith('Не удалось записать звук.'))
      return [tr('Не удалось сохранить звук'),guest?'':tr('Освободи место на диске и повтори попытку.')];
    if (progress>=18) return [tr('Не удалось отделить вокал'),guest?'':tr('Проверь запись или выбери другую модель в настройках и начни заново.')];
    if (progress>=9) return [tr('Не удалось подготовить минус'),guest?'':tr('Попробуй другую запись или добавь готовый минус.')];
    if (/429|слишком много запросов/i.test(msg))
      return [tr('Сервис временно ограничил запросы'),tr('Подожди несколько минут и попробуй ещё раз.')];
    if (/ожидания|не ответил|соединение|сеть/i.test(msg))
      return [tr('Сервис не ответил'),tr('Проверь подключение к интернету и попробуй ещё раз.')];
    if (requests.get(job.id)?.body instanceof FormData || /формат|поврежд|преобразовать файл/.test(msg))
      return [tr('Не удалось прочитать файл'),msg.includes('Проверь формат и наличие звука.') ? '' :
        tr('Проверь, есть ли в файле звук, или выбери другую запись.')];
    const source=job.music || /YouTube Music/.test(msg) ? tr('Не удалось получить запись из YouTube Music') :
      job.youtube ? tr('Не удалось получить запись из YouTube') : tr('Не удалось получить запись');
    return [source,guest?'':tr('Выбери другую версию песни или добавь свой файл.')];
  }

  function failure(job,mode='task') {
    const [title,hint]=failureInfo(job);
    const detail=guest && job.reason && hint ? '' : i18n.message(job.msg || '');
    const request=requests.get(job.id);
    const tag=mode==='stage'?'h2':'p';
    const again=request ? `<button type="button" class="accent" data-act="retry" data-id="${esc(job.id)}" ${request.busy?'disabled':''}>${tr('Попробовать ещё раз')}</button>` : '';
    return `<${tag} class="failureTitle">${esc(title)}</${tag}>
      <details class="failureDetails" data-failure="${esc(job.id || '')}">
        <summary>${tr('Подробнее')}</summary>
        ${detail && detail!==title?`<p>${esc(detail)}</p>`:''}
        ${!hint || detail.includes(hint)?'':`<p>${esc(hint)}</p>`}
        ${mode==='task' && job.youtube?`<button class="sub" data-videos="${esc(job.id)}">${tr('Другие ролики')}</button>`:''}
        ${mode==='task' && flags.host && (job.youtube || job.music)?`<button class="sub" data-act="recover" data-id="${esc(job.id)}">${tr('Выбрать свой файл')}</button>`:''}
      </details>
      ${mode==='stage'?`<div class="failureActions">${again}<button type="button" class="failureReturn">${tr('Вернуться')}</button></div>`:again}`;
  }
  let origin;
  function rememberOrigin(fromDrawer=false) {
    if (!fromDrawer && origin && (panel.playing() || preparation || !song)) return;
    origin={restoreView:desk.rememberView(), filter:$('sideFilter').value,
      restoreSearch:desk.view==='search' ? window.NaBisSearchSnapshot?.() : null,
      positions:['library','matches','queue'].map(id=>[id,$(id).scrollTop])};
  }
  function restoreOrigin() {
    if (!origin || panel.inSettings()) return;
    const saved=origin;
    origin=null;
    $('sideFilter').value=saved.filter;
    saved.restoreSearch?.();
    saved.restoreView();
    for(const [id,y] of saved.positions) $(id).scrollTop=y;
  }
  function markCurrent(root=document) {
    const selectors = song || data.tv?.id
      ? '#library .coverPlay[data-act=play],#matches .accent[data-act]'
      : '#library .nowPlaying .coverPlay,#matches .nowPlaying .accent[data-act]';
    for(const el of root.querySelectorAll(selectors)) {
      const track=panel.currentTrack(el.dataset);
      const current=!!track;
      const row=el.closest('.track');
      if(!row) continue;
      const action=tr(current?'Вернуться':'Спеть');
      row.classList.toggle('nowPlaying',current);
      const paused=current && (track===song ? audio.paused : !data.tv.playing);
      row.classList.toggle('songPaused',paused);
      if (current) {
        const status = tr(paused?'На паузе':'Сейчас играет');
        if (row.dataset.playing !== status) row.dataset.playing = status;
        if (!row.hasAttribute('aria-current')) row.setAttribute('aria-current','true');
      } else if (row.hasAttribute('aria-current')) {
        row.removeAttribute('data-playing');
        row.removeAttribute('aria-current');
      }
      if(el.classList.contains('accent')) {
        if(el.textContent!==action)el.textContent=action;
      } else {
        const label=action+' '+row.querySelector('strong').textContent;
        if(el.getAttribute('aria-label')!==label)el.setAttribute('aria-label',label);
      }
    }
  }

  const queue=$('queue');
  if (!guest) {
    $('startQueue').insertAdjacentHTML('beforebegin','<button id="emptyQueue" class="sub" hidden>Очистить</button>');
    click('emptyQueue',()=>{
      const order=data.queue.slice();
      modal(tr('Очистить очередь?'),`<p>${tr('Текущая песня и подготовка продолжатся.')}</p>
        <button class="danger" id="confirmClear">${tr('Очистить')}</button>`);
      click('confirmClear',async()=>{dismiss();await control('clear_queue','',null,{order});});
    });
  }
  let drag;
  function queueRows(){
    if (drag) return queue._html;
    const jobs=new Map(data.jobs.map(j=>[j.id,j]));
    return data.queue.map((id,i)=>{
      const ready=byId[id],track=ready||jobs.get(id);
      if(!track)return '';
      const state=ready ? '' : tr('Подготовка')+' · '+(track.progress||0)+'%';
      const first=!guest && i ? round('up','front',tr('Поставить следующей'),id,i) : '';
      return `<div class="row queueItem" data-index="${i}">
        <span class="number">${i+1}</span>${desk.tiles(track)}${name(track,state)}
        ${first}${round('close','remove',tr('Убрать из очереди'),id,i)}</div>`;
    }).join('');
  }
  function move(id,index,to,order=queue._order){
    if(!guest && index!==to) return control('move',id,null,{index,to,order});
  }
  function resetDrag(e) {
    if (!drag || (e?.pointerId!=null && e.pointerId!==drag.id)) return;
    if (drag.frame!=null) cancelAnimationFrame(drag.frame);
    drag=null;
    queue.querySelectorAll('.dropBefore,.dropAfter,.moving').forEach(el=>el.classList.remove('dropBefore','dropAfter','moving'));
    // Apply any poll deferred by queueRows, even after a click or cancelled drag.
    renderQueue();
  }
  // Pointer capture also works inside WKWebView, where native HTML drag
  // can be swallowed by the window's drag handlers. File drops stay native.
  queue.addEventListener('pointerdown',e=>{
    if (guest || drag || !e.isPrimary || e.button!==0 || e.target.closest('button')) return;
    const row=e.target.closest('.queueItem');
    if(!row)return;
    const index=Number(row.dataset.index);
    queue.setPointerCapture(e.pointerId);
    drag={index,order:queue._order,id:e.pointerId,start:e.clientY,row};
  });
  function dragTarget(e){
    if (!drag || drag.id!==e.pointerId || Math.abs(drag.start-e.clientY)<4 && drag.to===undefined) return;
    drag.row.classList.add('moving');
    drag.y=e.clientY;
    updateDrop();
  }
  function updateDrop(){
    const bounds=queue.getBoundingClientRect();
    const y=clamp(drag.y,bounds.top+1,bounds.bottom-1);
    const target=document.elementFromPoint(bounds.left+bounds.width/2,y)?.closest('.queueItem');
    const index=target ? Number(target.dataset.index) : y>=bounds.bottom-10 ? drag.order.length-1 : drag.index;
    if(index!==drag.to){
      queue.querySelectorAll('.dropBefore,.dropAfter').forEach(el=>el.classList.remove('dropBefore','dropAfter'));
      if(index!==drag.index) queue.children[index]?.classList.add(index>drag.index?'dropAfter':'dropBefore');
      drag.to=index;
    }
    drag.direction=y<bounds.top+28 ? -1 : y>bounds.bottom-28 ? 1 : 0;
    if (drag.direction && drag.frame==null) drag.frame=requestAnimationFrame(scrollDrag);
    if (!drag.direction && drag.frame!=null) {
      cancelAnimationFrame(drag.frame);
      drag.frame=drag.lastTime=null;
    }
  }
  function scrollDrag(now){
    drag.frame=null;
    const before=queue.scrollTop;
    const elapsed=drag.lastTime==null ? 16 : clamp(now-drag.lastTime,1,32);
    queue.scrollTop+=drag.direction*elapsed*.6;
    if (before===queue.scrollTop) {
      drag.lastTime=null;
      return;
    }
    drag.lastTime=now;
    // The row under a stationary pointer changes as the list scrolls.
    updateDrop();
  }
  queue.addEventListener('pointermove',dragTarget);
  queue.addEventListener('pointerup',guard(async e=>{
    if(!drag||drag.id!==e.pointerId)return;
    dragTarget(e);
    const {index,order,to}=drag;
    resetDrag();
    if(Number.isInteger(to)) await move(order[index],index,to,order);
  }));
  queue.addEventListener('lostpointercapture',resetDrag);
  queue.addEventListener('pointercancel',resetDrag);
  window.addEventListener('blur',resetDrag);
  function sync(){
    pruneRequests();
    if (!guest) $('emptyQueue').hidden=!data.queue.length;
    $('network').classList.toggle('connected',Boolean(data.network||data.tv));
    markCurrent();
  }
  function resetGuest(){
    if (!guest) return;
    if (menuOpen()) closeMenu();
    requests.clear();
    origin=null;
  }
  return {sync,menu,menuOpen,closeMenu,resetGuest,markCurrent,settingsContent,modelSetting,modelHint,devices,trackRequest,retry,failure,
    fileForm,selectFile,fileNames,queueRows,move,rememberOrigin,restoreOrigin};
})();
