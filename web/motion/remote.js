'use strict';

// The controller is a view of the paired display. Neither opening the view nor
// changing its size creates a local player or restarts the audio on the screen.
window.NaBisRemote = (() => {
  const panel=$('remote'), play=$('remoteToggle'), next=$('remoteNext');
  const scrubber=$('remoteSeek');
  const mic='<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 10v1a7 7 0 0 0 14 0v-1m-7 8v4m-3 0h6"/></svg>';
  const stop='<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="5" y="5" width="14" height="14" rx="2"/></svg>';
  const jump=forward=>`<svg aria-hidden="true" viewBox="0 0 28 28" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
    <path transform="${forward?'translate(28 0) scale(-1 1)':''}" d="M13.5 4a10.5 10.5 0 1 1-9.6 6.2M14 1l-3.5 3L14 7"/>
    <path stroke-width="1.65" d="M8.2 12.6l2.4-1.6v7.5M14.4 13.5a2.45 2.45 0 0 1 4.9 0V16a2.45 2.45 0 0 1-4.9 0z"/></svg>`;
  const level=(id,label,svg,name)=>`<div class="remoteLevel" id="${id}Row">
    <button type="button" id="${id}Mute">${svg}<span>${label}</span></button>
    <input type="range" min="0" max="100" step="1" id="${id}" aria-label="${name}">
    <output id="${id}Percent" for="${id}" dir="ltr"></output></div>`;
  // Reuse the transport and its gesture handling from the basic browser.
  panel.innerHTML=`
    <div class="remoteHeader">
      <div class="brand"><i class="brandMark" aria-hidden="true"></i><span>на бис</span></div>
      <div><b class="remotePhone">Пульт на телефоне</b><b class="remoteDesktop">Пульт на компьютере</b>
        <small id="remoteScreen"></small></div>
      <button id="remoteFold" class="round" aria-label="Свернуть">${icon('down')}</button>
    </div>
    <div class="remoteMixer">${level('remoteVoice','Вокал',mic,'Громкость вокала')}${level('remoteVol','Громкость',icon('sound'),'Громкость')}</div>
    <div class="remoteBody">
      <div class="remoteSummary">
        <div id="remoteArt"></div>
        <div class="remoteNames">
          <strong id="remoteTitle" dir="auto"></strong>
          <small id="remoteArtist" dir="auto"></small>
        </div>
        <button id="remoteSettings" aria-label="Развернуть пульт">${icon('up')}</button>
      </div>
      <div class="remoteControls">
        <div id="remoteTimeline">
          <div class="remoteClocks" dir="ltr"><time id="remoteTime"></time><time id="remoteDuration"></time></div>
        </div>
        <div id="remoteTransport" dir="ltr">
          <button class="round" id="remotePrev" aria-label="Предыдущая песня">${icon('skip')}</button>
          <button class="round" id="remoteBack" aria-label="Назад на 10 секунд">${jump(false)}</button>
          <button class="round" id="remoteForward" aria-label="Вперёд на 10 секунд">${jump(true)}</button>
        </div>
        <div class="remoteActions">
          <span id="remoteModeHint" role="status" aria-atomic="true" dir="auto"></span>
          <button id="remoteMode" class="round">${icon('list')}</button>
          <button id="stopRemote">${stop}Стоп</button>
        </div>
      </div>
      <div id="remoteLine" aria-hidden="true"></div>
    </div>`;
  $('remoteTimeline').prepend(scrubber);
  scrubber.setAttribute('aria-label','Перемотка');
  scrubber.removeAttribute('title');
  $('remoteTransport').append(play,$('remoteForward'),next);
  const title=$('remoteTitle'), artist=$('remoteArtist'), art=$('remoteArt');
  const clock=$('remoteTime'), line=$('remoteLine');
  let last, requestInfo, track, full=false, waiting=false, artworkKey, tick;
  const label=(node,value)=>{if(node.textContent!==value) node.textContent=value;};
  const position=()=>track?.duration && data.tv?.id===track.id
    ? Math.min(track.duration,Math.max(0,data.tv.time||0)) : 0;

  // A new poll can precede the response from the screen that owns a command.
  // Keep only the requested value until it is reflected or the network stalls.
  const pending=new Map();
  function preview(key,value) {
    pending.set(key,{value,until:performance.now()+1800});
  }
  function read(key,reported) {
    const held=pending.get(key);
    if(!held) return reported;
    const tolerance=key==='seek' ? 1 : .5;
    if(performance.now()<held.until && Math.abs(held.value-reported)>tolerance) return held.value;
    pending.delete(key);
    return reported;
  }
  function mix(id,key,initial,restore) {
    const input=$(id), button=$(id+'Mute');
    let previous=restore, level;
    function apply(value) {
      if((value>0)!==(level>0)||level===undefined) {
        if(key==='volume') button.firstElementChild.outerHTML=icon(value?'sound':'mute');
        else button.firstElementChild.outerHTML=value?mic:mic.replace('</svg>','<path d="M3 3l18 18"/></svg>');
      }
      level=value;
      if(value>0) previous=value;
      button.setAttribute('aria-pressed',String(value>0));
      input.setAttribute('aria-valuetext',Math.round(value)+'%');
    }
    function send(target,value) {
      if(!samePlayback(target)||waiting) return;
      preview(key,value);
      return key==='volume'
        ? command('volume','',value/100,{screen:target.screen})
        : remoteAction(key,target,value/100);
    }
    const draw=remoteRange(input,()=>read(key,100*(data.tv?.[key]??initial)),send,$(id+'Percent'),apply);
    click(id+'Mute',()=>{
      if(button.disabled) return;
      const action=send(data.tv,level?0:previous);
      draw();
      return action;
    });
    return (disabled)=>{
      button.disabled=input.disabled=disabled;
      draw();
    };
  }
  const volume=mix('remoteVol','volume',.9,90), voice=mix('remoteVoice','vocal',0,60);
  let sample=0, sampledAt=0, running=false;
  function elapsed() {
    // Interpolate only the remote's clock between polls. No timing from this
    // view is fed back to the lyrics, the audio graph or the video.
    const delta=running ? Math.min(1,(performance.now()-sampledAt)/1000) : 0;
    return Math.min(track?.duration||0,sample+delta);
  }
  function restartClock(seconds) {
    preview('seek',seconds);
    sample=seconds;sampledAt=performance.now();
  }
  const timeline=remoteRange(scrubber,
    ()=>track?.duration ? Math.round(1000*elapsed()/track.duration) : 0,
    (target,value)=>{
      if(!target.id||waiting||!track?.duration) return;
      restartClock(track.duration*value/1000);
      return remoteAction('seek',target,value/1000);
    },null,(value,dragging)=>{
      const stamp=time(dragging?(track?.duration||0)*value/1000:elapsed());
      label(clock,waiting?tr('Загрузка песни…'):stamp);
      scrubber.setAttribute('aria-valuetext',stamp);
      line.style.transform='scaleX('+value/1000+')';
    });
  function animate() {
    clearTimeout(tick);
    timeline();
    if(!panel.hidden&&!document.hidden&&running&&performance.now()-sampledAt<1000)
      tick=setTimeout(animate,100);
  }
  document.addEventListener('visibilitychange',()=>{ if(!panel.hidden) animate(); });

  function show(expand,focus=true) {
    if(expand===full) return;
    clearSwipe();
    clearSlide();
    const keyboard=focus&&document.activeElement?.matches(':focus-visible');
    full=expand;
    if(!full) clearModeHint();
    // The library is a size-query container and a scroller. In WebKit that
    // can clip fixed descendants, so move this one view out while expanded.
    if(full) {
      window.NaBisLibrary?.closeMenu();
      if(!$('sideJobs').hidden) $('hideTasks').click();
      document.body.append(panel);
      panel.scrollTop=0;
    } else main.append(panel);
    panel.classList.toggle('isFull',full);
    document.body.classList.toggle('remoteExpanded',full);
    if(keyboard) $(full?'remoteFold':'remoteSettings').focus({preventScroll:true});
  }
  function minimize(){show(false);}
  function open(){
    if(!live||display||!data.tv||panel.hidden) return;
    show(true);
  }
  function reset() {
    clearSwipe();
    clearTimeout(tick);
    requestInfo=last=track=artworkKey=null;
    waiting=false;
    pending.clear();
    show(false,false);
    panel.hidden=true;
    art.replaceChildren();
    label(title,''); label(artist,'');
  }
  function request(id) {
    if(!live||display||!data.tv||!byId[id]) return;
    // Only the acknowledged playback number may be sent with controls.
    // Until then show the chosen cover but never operate on the old song.
    requestInfo={id,screen:data.tv.screen,until:performance.now()+8000};
    sync();
    open();
  }
  function sync() {
    const tv=data.tv;
    if(!live||!tv||display) {
      if(!panel.hidden||last) reset();
      return;
    }
    const changed=!samePlayback(last), wasWaiting=waiting;
    const requested=requestInfo && requestInfo.screen===tv.screen && requestInfo.until>performance.now();
    if(!requested||tv.id===requestInfo.id) requestInfo=null;
    if(changed) {
      clearModeHint();
      pending.clear();
      clearSwipe();
    }
    const id=requestInfo?.id||tv.id;
    waiting=!!(requestInfo||tv.loading);
    track=byId[id];
    panel.hidden=false;
    showPlaying(!!read('playing',!!tv.playing) && !waiting);
    panel.classList.toggle('isIdle',!id);
    label($('remoteScreen'),tr(tv.host?'Караоке на основном компьютере':'Караоке на другом устройстве'));
    label(title,track?.title||tr(waiting?'Загрузка песни…':'Экран подключён'));
    label(artist,track?.artist||(!id?$('remoteScreen').textContent:''));
    const key=(id||'')+':'+(track?.cover||'');
    if(artworkKey!==key) {
      artworkKey=key;
      art.innerHTML=track?window.NaBisDesk.remoteArt(track):icon('tv');
    }
    if(!id&&(last?.id||wasWaiting)) show(false,false);
    else if(id&&changed&&!requested&&(!last?.id||last.screen!==tv.screen)&&
        !song&&!window.NaBisRemotePrep?.presenting?.()&&!window.NaBisGuide?.active()&&$('shade').hidden&&!main.classList.contains('settingsView')) open();
    last=tv;
    play.disabled=next.disabled=waiting;
    scrubber.disabled=$('remoteBack').disabled=$('remoteForward').disabled=!track?.duration||waiting;
    $('remotePrev').disabled=waiting||!tv.hasPrevious;
    $('remoteMode').disabled=waiting||!id;
    drawMode(read('mode',modeIndex(tv.mode)));
    $('stopRemote').hidden=!id;
    $('stopRemote').disabled=!!requestInfo;
    $('remoteVoiceRow').hidden=!track?.vocal;
    volume(waiting);
    voice(waiting||!track?.vocal);
    sample=waiting?0:read('seek',position());
    sampledAt=performance.now();
    label($('remoteDuration'),time(track?.duration));
    animate();
  }
  function showPlaying(value) {
    running=value;
    panel.classList.toggle('isPlaying',running);
    setIf('remoteToggle',icon(running?'pause':'play'));
  }
  // A pause and a quick resume can both precede the next status poll.
  // Derive the new intent from what the controller shows and preserve send
  // order even if the network takes longer than the interval between taps.
  let transport=Promise.resolve();
  click('remoteToggle',()=>{
    const target=data.tv;
    if(!target || waiting) return;
    if(!target.id) return remoteAction('toggle',target,true);
    const desired=!running;
    sample=elapsed();
    sampledAt=performance.now();
    showPlaying(desired);
    animate();
    return sendIntent('toggle',desired,desired);
  });
  panel.querySelector('.remoteSummary').addEventListener('click',()=>{if(!full)open();});
  const modes=['order','shuffle','repeat','stop'];
  const modeIndex=mode=>Math.max(0,modes.indexOf(mode));
  const modeNames=['По порядку','Вперемешку','Повтор песни','Остановиться после песни'];
  const modePaths=[
    'M3 6h12M3 12h12M3 18h9M17 16l3 3-3 3M14 19h6',
    'M3 6h2c6 0 7 12 13 12h3m-3-3 3 3-3 3M3 18h2c2.4 0 3.7-2 5-4m4-5c1.3-2 2.4-3 4-3h3m-3-3 3 3-3 3',
    'M16 2l3 3-3 3M19 5H7a4 4 0 0 0-4 4v3m5 10-3-3 3-3m-3 3h12a4 4 0 0 0 4-4v-3M11 11l2-1.5V15',
    'M3 6h16M3 12h7M3 18h7M14 13h7v7h-7z'
  ];
  const modeHint=$('remoteModeHint');
  let modeTimer;
  function clearModeHint() {
    clearTimeout(modeTimer);
    modeHint.textContent='';
  }
  const modeButtons=new WeakMap();
  function drawMode(index,button=$('remoteMode')) {
    const name=tr(modeNames[index]);
    button.setAttribute('aria-label',name);
    if(button===$('remoteMode') && modeHint.textContent) label(modeHint,name);
    if(index===modeButtons.get(button)) return;
    modeButtons.set(button,index);
    button.classList.toggle('enabledMode',index!==0);
    button.innerHTML=`<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="${modePaths[index]}"/></svg>`;
  }
  click('remotePrev',()=>{if(!waiting&&data.tv?.hasPrevious) return remoteAction('previous');});
  click('remoteMode',()=>{
    if(waiting||!data.tv?.id) return;
    const index=(modeButtons.get($('remoteMode'))+1)%modes.length;
    clearModeHint();
    drawMode(index);
    modeHint.textContent=tr(modeNames[index]);
    modeTimer=setTimeout(clearModeHint,1300);
    return sendIntent('mode',index,modes[index]);
  });
  // Both surfaces use the same icons and ordering. The stage is also
  // available offline, so its controls use the local clock directly.
  function syncPlayback() {
    const {mode,hasPrevious}=playbackState();
    $('stagePrev').disabled=!hasPrevious;
    drawMode(modeIndex(mode),$('stageMode'));
  }
  if($('repeat')) {
    $('repeat').outerHTML=`<button class="round" id="stagePrev" aria-label="Предыдущая песня">${icon('skip')}</button>
      <button class="round" id="stageBack" aria-label="Назад на 10 секунд">${jump(false)}</button>`;
    $('next').insertAdjacentHTML('beforebegin',`<button class="round" id="stageForward" aria-label="Вперёд на 10 секунд">${jump(true)}</button>`);
    $('play').parentElement.dir='ltr';
    $('full').insertAdjacentHTML('beforebegin','<button class="round" id="stageMode"></button>');
    click('stagePrev',()=>advance(-1));
    click('stageBack',()=>seek(audio.currentTime-10));
    click('stageForward',()=>seek(audio.currentTime+10));
    click('stageMode',()=>{
      const index=(modeIndex(playbackState().mode)+1)%modes.length;
      setPlaybackMode(modes[index]);
      notify(tr(modeNames[index]),1300);
    });
    syncPlayback();
    i18n.onChange(syncPlayback);
  }
  for(const [name,delta] of [['remoteBack',-10],['remoteForward',10]]) click(name,()=>{
    if(waiting||!track?.duration||!data.tv?.id) return;
    // Only preview the relative jump here. The screen applies it to
    // its real media clock, including any preceding jumps in flight.
    sample=Math.max(0,Math.min(track.duration,elapsed()+delta));
    sampledAt=performance.now();
    animate();
    return sendIntent('jump',sample,delta);
  });
  function sendIntent(op,value,argument) {
    const key=op==='jump'?'seek':op==='toggle'?'playing':op, target=data.tv;
    preview(key,value);
    const intent=pending.get(key);
    const send=transport.then(()=>remoteAction(op,target,argument));
    transport=send.catch(()=>{});
    const revert=()=>{
      if(pending.get(key)===intent) {
        pending.delete(key);
        sync();
      }
    };
    return send.then(res=>{if(res?.stale) revert();},error=>{revert();throw error;});
  }
  click('stopRemote',()=>{if(!requestInfo&&data.tv?.id) return remoteAction('stop');});
  // Move the sheet itself. Keep the library inert underneath and reuse the
  // same controls when the sheet docks, including the current cover and time.
  const header=panel.querySelector('.remoteHeader');
  const motion=()=>panel.animate&&!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  let drag, slide, ignoreClick=false;
  function clearSlide() {
    drag=null;
    if(slide) {
      slide.onfinish=null;
      slide.cancel();
      slide=null;
    }
    document.body.classList.toggle('remotePeeking',false);
    panel.style.transform=panel.style.borderRadius='';
  }
  function frame(y,height) {
    const pct=Math.min(1,Math.max(0,y/height));
    return {transform:`translate3d(0,${y}px,0) scale(${1-.04*pct})`,
      borderRadius:Math.min(20,y*.38)+'px'};
  }
  function settle(fold,y=0) {
    if(!full||slide) return;
    if(!motion()) {
      clearSlide();
      if(fold) minimize();
      return;
    }
    const height=panel.offsetHeight;
    document.body.classList.toggle('remotePeeking',true);
    const end=fold?Math.max(y,height-54):0;
    slide=panel.animate([frame(y,height),{...frame(end,height),opacity:fold ? .15 : 1}],
      {duration:160+120*Math.abs(end-y)/height,easing:'cubic-bezier(.22,.72,.24,1)',fill:'forwards'});
    slide.onfinish=()=>{
      clearSlide();
      if(!fold||!full) return;
      minimize();
      panel.animate([{opacity:.35,transform:'translateY(7px)'},{opacity:1,transform:'translateY(0)'}],
        {duration:135,easing:'ease-out'});
    };
  }
  click('remoteFold',e=>{if(!ignoreClick||!e?.detail) settle(true);});
  header.addEventListener('pointerdown',e=>{
    if(!full||slide||!e.isPrimary||e.button!==0) return;
    ignoreClick=false;
    drag={id:e.pointerId,x:e.clientX,y:e.clientY,dy:0,height:panel.offsetHeight,motion:motion()};
  });
  header.addEventListener('pointermove',e=>{
    if(!drag||e.pointerId!==drag.id) return;
    const dy=Math.max(0,e.clientY-drag.y);
    if(!drag.captured) {
      if(dy<7||dy<Math.abs(e.clientX-drag.x)) return;
      header.setPointerCapture(e.pointerId);
      drag.captured=true;
      ignoreClick=true;
      document.body.classList.toggle('remotePeeking',true);
    }
    drag.dy=dy;
    if(drag.motion) Object.assign(panel.style,frame(dy,drag.height));
  });
  function release(e) {
    if(!drag||e.pointerId!==drag.id) return;
    if(e.type==='lostpointercapture'&&e.target!==header) return;
    const {captured,dy,height}=drag;
    drag=null;
    if(captured) settle(e.type==='pointerup'&&dy>=Math.min(110,height*.15),dy);
  }
  for(const type of ['pointerup','pointercancel','lostpointercapture']) header.addEventListener(type,release);
  window.addEventListener('blur',()=>{if(drag) clearSlide();});

  // Both compact players can be dismissed in either direction. Pin the
  // gesture to the playback that was under the finger, even across a poll.
  let swipe, glide;
  function clearSwipe() {
    if(swipe) swipe.bar.style.transform='';
    swipe=null;
    if(glide) {
      glide.onfinish=null;
      glide.cancel();
      glide=null;
    }
  }
  function swipeToStop(bar,button) {
    const remote=bar===panel;
    const available=()=>live&&!display&&!bar.hidden&&!full&&!button.disabled&&
      (remote ? !requestInfo&&data.tv?.id : song&&!data.tv);
    let suppress=false;
    bar.addEventListener('pointerdown',e=>{
      if(!e.isPrimary) return clearSwipe();
      suppress=false;
      if(e.pointerType!=='touch'||!available()) return;
      clearSwipe();
      swipe={bar,id:e.pointerId,x:e.clientX,y:e.clientY,width:bar.offsetWidth,
        target:remote?data.tv:loadNo,animate:motion()};
    });
    bar.addEventListener('pointermove',e=>{
      if(!swipe||swipe.id!==e.pointerId) return;
      const dx=e.clientX-swipe.x,dy=e.clientY-swipe.y;
      if(!suppress) {
        if(Math.max(Math.abs(dx),Math.abs(dy))<9) return;
        if(Math.abs(dx)<1.5*Math.abs(dy)) return clearSwipe();
        suppress=true;
        bar.setPointerCapture(e.pointerId);
      }
      if(swipe.animate) bar.style.transform=`translateX(${dx}px)`;
    });
    function finish(e) {
      if(!swipe||swipe.id!==e.pointerId) return;
      // Capture transferred from the tapped button to its parent bar.
      if(e.type==='lostpointercapture'&&e.target!==bar) return;
      const {x,width,target,animate}=swipe;
      swipe=null;
      if(!suppress) return;
      const dx=e.clientX-x;
      const valid=()=>available()&&(remote?samePlayback(target):target===loadNo);
      const stop=e.type==='pointerup'&&Math.abs(dx)>=Math.min(148,width*.3)&&valid();
      const from=bar.style.transform;
      bar.style.transform='';
      if(stop&&(remote||!animate)) button.click();
      if(!animate) return;
      const end=stop?Math.sign(dx)*width:0;
      // The display acknowledges Stop on a later poll. Keep the old track
      // offscreen until sync clears the glide, or restore it on timeout.
      const hold=stop&&remote;
      glide=bar.animate([{transform:from},{transform:`translateX(${end}px)`,opacity:stop?0:1}],
        {duration:165,easing:'cubic-bezier(.22,.72,.24,1)',fill:hold?'forwards':'none',
          endDelay:hold?1800:0});
      glide.onfinish=()=>{
        clearSwipe();
        if(stop&&!remote&&valid()) button.click();
      };
    }
    for(const type of ['pointerup','pointercancel','lostpointercapture']) bar.addEventListener(type,finish);
    bar.addEventListener('click',e=>{
      // Keep ordinary taps, keyboard activation and the original stop buttons.
      if(suppress&&e.detail) {e.preventDefault();e.stopImmediatePropagation();}
    },true);
  }
  if(window.NaBisDesk.guest) {
    swipeToStop(panel,$('stopRemote'));
    swipeToStop($('mini'),$('miniStop'));
    window.addEventListener('blur',clearSwipe);
  }
  window.addEventListener('keydown',e=>{
    if(!full||!$('shade').hidden||window.NaBisGuide?.active()||e.isComposing) return;
    if(['Escape','BrowserBack','GoBack'].includes(e.key)) {
      e.preventDefault();
      minimize();
    } else if((e.metaKey||e.ctrlKey)&&e.code==='KeyK') minimize();
  },true);
  return {sync,request,open,minimize,reset,syncPlayback};
})();
