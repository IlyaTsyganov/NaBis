'use strict';

function guideContour(rect, segment, fraction, turn = 1) {
  const {left:x, top:y, width:w, height:h} = rect;
  const r = Math.min(14, w/2, h/2);
  const corners = [[x+r,y+r],[x+w-r,y+r],[x+w-r,y+h-r],[x+r,y+h-r]];
  const sweep = turn > 0 ? 1 : 0;
  // Even segments are straight edges, odd ones are quarter circles.
  function point(k, t) {
    const i = Math.floor(k/2);
    const angle = (i - 1 + (k%2 ? t : 0)) * Math.PI/2;
    const cos = Math.cos(angle), sin = Math.sin(angle);
    const a = corners[k%2 ? (i+1)%4 : i], b = corners[(i+1)%4];
    return {x:a[0]+(b[0]-a[0])*t+r*cos, y:a[1]+(b[1]-a[1])*t+r*sin,
      dx:-turn*sin, dy:turn*cos};
  }
  const start = point(segment,fraction);
  let path = '';
  for (let j=0; j<=8; j++) {
    const k = (segment + turn*j + 8)%8;
    const end = j===8 ? start : point(k,sweep);
    path += k%2 ? ' A'+r+' '+r+' 0 0 '+sweep+' ' : ' L';
    path += end.x+' '+end.y;
  }
  return {start,path,length:2*(w+h-4*r)+2*Math.PI*r};
}

// A single open SVG path runs once around the old focus, along a cubic,
// then once around the new focus. Distances are in CSS pixels. Both ends
// of the cubic share the position AND the tangent of the adjacent contour.
function guideRoute(from, to, bounds, backwards = false) {
  const [a,b] = backwards ? [to,from] : [from,to];
  const dx = (b.left+b.right-a.left-a.right)/2;
  const dy = (b.top+b.bottom-a.top-a.bottom)/2;
  // Rotate a left-to-right arch for vertical steps. Reflect it away from
  // nearby window edges, including the reserved Mac title bar.
  const horizontal = Math.abs(dx) >= Math.abs(dy);
  const rotation = horizontal ? (dx>=0 ? 0 : 2) : (dy>=0 ? 1 : 3);
  const room = [Math.min(a.top,b.top)-bounds.top, bounds.right-Math.max(a.right,b.right),
    bounds.bottom-Math.max(a.bottom,b.bottom), Math.min(a.left,b.left)-bounds.left];
  const opposite = (rotation+2)%4;
  const flip = room[rotation] < Math.min(90,Math.hypot(dx,dy)*.23) && room[opposite] > room[rotation];
  const turn = (flip ? -1 : 1) * (backwards ? -1 : 1);
  function port(rect,k,t) {
    return guideContour(rect, ((flip ? 4-k : k) + 2*rotation + 8)%8,flip ? 1-t : t,turn);
  }
  // For a diagonal step towards an adjacent field, peel off the long
  // edge and fly straight into the facing corner, like the short sweep
  // from the search field to its source selector.
  const sweep = horizontal && (flip ? -1 : 1)*(dx<0 ? dy : -dy) > 12 &&
    Math.abs(dx) > b.width/2 + 24 && Math.abs(dx) < (a.width+b.width)/2 + 180;
  const climb = horizontal && !flip && dx < 0 && dy < -40 && -dx > a.width/2 + 24;
  let first = sweep ? port(a,0,.5) : climb ? port(a,2,.5) : port(a,7,.62);
  let last = port(b,sweep ? 7 : 1,sweep ? .68 : .34);
  if (backwards) [first,last] = [last,first];
  const p = first.start, q = last.start;
  const reach = Math.hypot(q.x-p.x,q.y-p.y) * (sweep ? .38 : .34);
  // Keep the entire Bezier hull on-screen. Limit the scalar, never x
  // and y independently, so the join is still tangent at the edges.
  function handle(pt,sign) {
    const x = pt.dx*sign, y = pt.dy*sign;
    const length = Math.max(.1,Math.min(reach,
      Math.abs(x)<1e-6 ? Infinity : ((x>0 ? bounds.right : bounds.left)-pt.x)/x,
      Math.abs(y)<1e-6 ? Infinity : ((y>0 ? bounds.bottom : bounds.top)-pt.y)/y));
    return {x:pt.x+x*length,y:pt.y+y*length};
  }
  const c = handle(p,1), d = handle(q,-1);
  const path = 'M'+p.x+' '+p.y + first.path +
    ' C'+c.x+' '+c.y+' '+d.x+' '+d.y+' '+q.x+' '+q.y + last.path;
  return {path,old:first.length,next:last.length};
}

// One route from every screen. The modal owns pointer and keyboard input
// while the sidebar presents the actual controls for each step.
window.NaBisGuide = (() => {
  const sidebar = window.NaBisSidebar;
  const guest = window.NaBisDesk?.guest;
  document.body.insertAdjacentHTML('beforeend', `
    <dialog id="guide" aria-labelledby="guideTitle" aria-describedby="guideCopy">
      <div id="guideSpot" aria-hidden="true"></div>
      <div id="guideOrigin" hidden aria-hidden="true"></div>
      <svg id="guideFlight" aria-hidden="true" focusable="false">
        <use href="#guideLine" stroke-width="7" stroke-opacity=".16"/>
        <path id="guideLine"/><path id="guideLead"/><circle id="guideHead"/>
      </svg>
      <canvas id="guideFX" width="0" height="0" hidden aria-hidden="true"></canvas>
      <div id="guideGreeting" role="status" hidden><div></div><p></p></div>
      <section id="guideCard">
        <div class="guideTop">
          <span id="guideStep"></span><span id="guideTrack" aria-hidden="true"><i></i></span>
        </div>
        <div aria-live="polite" aria-atomic="true">
          <h2 id="guideTitle"></h2><p id="guideCopy"></p>
        </div>
        <div class="guideActions">
          <button type="button" id="guideSkip">Пропустить гид</button>
          <button type="button" id="guidePrev">Назад</button>
          <button type="button" id="guideNext" autofocus>Далее</button>
        </div>
      </section>
    </dialog>`);
  const dialog = $('guide'), card = $('guideCard'), spot = $('guideSpot');
  const next = $('guideNext'), prev = $('guidePrev');
  if (guest && !dialog.showModal) {
    // A non-modal overlay must not leak inputs to the transport below it.
    $('help').hidden=dialog.hidden=true;
    return {start(){},finish(){},skip(){},active:()=>false};
  }
  const active = () => dialog.open;
  let steps, index, frame, views;
  const observer = typeof ResizeObserver==='undefined' ? {observe(){},disconnect(){}} : new ResizeObserver(schedule);
  const origin = $('guideOrigin');
  // Only a running transition owns an animation frame. A resize, Skip,
  // Esc or another step can clear it synchronously, including mid-flight.
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const line = $('guideLine'), lead = $('guideLead'), head = $('guideHead');
  const canvas = $('guideFX'), greeting = $('guideGreeting');
  let flight, effect;
  const closing = () => effect && effect.kind !== 'intro';
  const animate = () => !reduced.matches && !document.hidden;
  function clearEffect() {
    if (!effect) return;
    cancelAnimationFrame(effect.frame);
    clearTimeout(effect.timer);
    effect = null;
    delete dialog.dataset.effect;
    canvas.hidden = greeting.hidden = true;
    // Drop the Retina backing store between effects, even with the tour open.
    canvas.width = canvas.height = 0;
    for (const node of [card,spot,...greeting.children]) {
      for (const name of ['opacity','transform','pointer-events','background-color'])
        node.style.removeProperty(name);
    }
    card.removeAttribute('inert');
  }
  function settle() {
    clearEffect();
    if (!flight) return;
    cancelAnimationFrame(flight.frame);
    flight.copy.remove();
    flight = null;
    dialog.classList.remove('tracing');
    card.style.removeProperty('opacity');
    card.style.removeProperty('transform');
    card.style.removeProperty('pointer-events');
    spot.style.removeProperty('background-color');
    spot.style.removeProperty('visibility');
    origin.hidden = true;
  }
  function interrupt() {
    if (closing()) finish();
    else settle();
  }
  reduced.addEventListener('change',interrupt);
  function resize() {
    interrupt();
    schedule();
  }
  function playEffect(kind) {
    settle();
    const opening = kind === 'intro', complete = kind === 'complete';
    const done = opening ? settle : finish;
    if (document.hidden || (!complete && !animate())) return done();
    const state = effect = {kind, destination:spot.getBoundingClientRect()};
    dialog.dataset.effect = kind;
    if (!opening) {
      dialog.focus({preventScroll:true});
      card.inert = true;
    }
    if (complete) {
      const title = tr('Отлично!');
      const mark = document.createElement('span');
      mark.textContent = title.slice(-1);
      greeting.firstElementChild.replaceChildren(title.slice(0,-1),mark);
      greeting.lastElementChild.textContent = tr(views.live ? 'Микрофон твой!' : 'А теперь давай споём!');
      greeting.hidden = false;
      if (reduced.matches) {
        dialog.dataset.effect = 'still';
        state.timer = setTimeout(finish,1500);
        return;
      }
    }
    // A missing or off-screen search control must never cause navigation.
    const find = !sidebar.playing() && !sidebar.inSettings() && target('#find svg');
    const landing = find && find.getBoundingClientRect();
    const visible = landing && landing.top >= 0 && landing.bottom <= dialog.clientHeight &&
      landing.left >= 0 && landing.right <= dialog.clientWidth;
    let scene;
    try {
      scene = createGuideEffect(kind, {
        canvas,card,spot,greeting,focus:state.destination,
        width:dialog.clientWidth,height:dialog.clientHeight,
        help:$('help').getBoundingClientRect(),skip:$('guideSkip').getBoundingClientRect(),
        landing:visible ? landing : $('help').getBoundingClientRect(),
      });
    } catch (error) {
      console.warn('Guide animation unavailable',error);
      return done();
    }
    canvas.hidden = false;
    const start = performance.now();
    function tick(now) {
      if (state !== effect) return;
      const t = Math.max(0,(now-start)/1000);
      if (t >= scene.duration) return done();
      try {
        scene.draw(t);
      } catch (error) {
        console.warn('Guide animation interrupted',error);
        return done();
      }
      state.frame = requestAnimationFrame(tick);
    }
    tick(start);
  }
  function skip() {
    if (!active()) return;
    // Escape in the middle of an entrance or an exit dismisses it directly.
    if (closing() || ((effect || flight) && card.style.opacity === '0')) return finish();
    playEffect('skip');
  }
  function depart() {
    const rect = spot.getBoundingClientRect();
    const copy = card.cloneNode(true);
    // Keep only the visual impression of the departing card. There must
    // be one keyboard target, one accessible step and no duplicate IDs.
    copy.inert = true;
    copy.setAttribute('aria-hidden','true');
    for (const el of [copy,...copy.querySelectorAll('[id]')]) {
      el.classList.add(el.id);
      el.removeAttribute('id');
    }
    origin.style.cssText = spot.style.cssText;
    return {rect,copy};
  }
  function fly(previous, backwards) {
    const destination = spot.getBoundingClientRect();
    const bounds = {left:4,top:($('windowBar')?.getBoundingClientRect().bottom || 0)+2,
      right:dialog.clientWidth-4,bottom:dialog.clientHeight-4};
    const route = guideRoute(previous.rect,destination,bounds,backwards);
    dialog.classList.add('tracing');
    line.setAttribute('d',route.path);
    lead.setAttribute('d',route.path);
    const total = line.getTotalLength(), travel = total - route.old;
    const bridge = Math.max(0,travel - route.next);
    const copy = previous.copy;
    dialog.append(copy);
    flight = {copy,destination,frame:0};
    if (bridge < 1) return settle();
    const smooth = v => { const t = clamp(v,0,1); return t*t*(3-2*t); };
    const dash = (path,start,end) => {
      path.style.strokeDasharray = (end-start)+' '+(total+1);
      path.style.strokeDashoffset = -start;
    };
    const start = performance.now();
    function draw(now) {
      const t = Math.max(0,(now-start)/1020);
      if (t >= 1) return settle();
      const out = 1-smooth(t/.30), into = smooth((t-.47)/.38);
      origin.hidden = !out;
      spot.style.visibility = out ? 'hidden' : 'visible';
      const hole = out ? origin : spot;
      hole.style.backgroundColor = 'rgba(6,6,13,'+(.70*(1-out-into))+')';
      copy.style.opacity = out;
      copy.style.transform = 'translateY('+9*(1-out)+'px)';
      const enter = smooth((t-.67)/.33);
      card.style.opacity = enter;
      card.style.pointerEvents = enter ? '' : 'none';
      card.style.transform = 'translateY('+10*(1-enter)+'px)';
      // Ease only at launch and landing. The leading point passes the
      // tangent join at full speed on a continuous, arc-length scale.
      const u = clamp((t-.14)/.86,0,1);
      const end = route.old + travel*(u-Math.sin(u*2*Math.PI)/(2*Math.PI));
      const tail = route.old*(1-out) + clamp(end-route.old-Math.min(155,.56*bridge),0,bridge);
      const glow = smooth(t/.13)*(1-smooth((t-.85)/.15));
      dash(line,tail,end);
      dash(lead,Math.max(tail,end-64*glow),end);
      const point = line.getPointAtLength(end);
      head.setAttribute('cx',point.x);
      head.setAttribute('cy',point.y);
      head.setAttribute('r',3.8*glow);
      lead.style.opacity = glow;
      flight.frame = requestAnimationFrame(draw);
    }
    draw(start);
  }

  function target(selector) {
    return Array.from(document.querySelectorAll(selector)).find(el =>
      !el.closest('[inert]') && el.getClientRects().length && getComputedStyle(el).visibility === 'visible');
  }
  function tour() {
    const list = [];
    const queueTip = 'Плюс добавляет песню в очередь. Новая запись подготовится в фоне.';
    function add(view, selector, title, copy) {
      list.push({view,selector,title:tr(title),copy:tr(copy)});
    }
    add('search','#query','Поиск','Введи название, исполнителя, слова песни или ссылку. Подсказки покажут и сохранённые песни.');
    add('search','#find','Найти','Нажми на лупу или Enter. Готовые песни можно спеть сразу, а записи из сети сначала нужно подготовить.');
    if (!$('results').hidden && !$('source').parentElement.hidden && !$('onlineGroup').hidden)
      add('search','#source','Источник','Источник меняет только результаты из сети. Песни из твоей библиотеки остаются на месте.');
    if (!guest && !$('upload').hidden)
      add('search','#upload','Выбрать файл','Можно подготовить караоке из своей записи и добавить локальный текст.');
    if (!$('deskTasks').disabled)
      add('search','#deskTasks:not(.noTasks)','Подготовка','Следи за ходом подготовки новых песен. Список открывается по нажатию.');
    const onlinePlus = '#matches [data-act=enqueue],#matches [data-act=add]';
    if (!data.tracks.length && !$('results').hidden && document.querySelector(onlinePlus))
      add('search',onlinePlus,'В очередь',queueTip);
    add('mine','#deskNav [data-view=mine]','Мои песни','Здесь собраны готовые песни. Сохрани временную запись, чтобы она осталась после закрытия приложения.');
    add('mine','#sideFilter','Искать в моих песнях','Ищи по названию или исполнителю. Песни из раздела «Не сохранённые» исчезнут при выходе. Нажми «Сохранить», чтобы перенести песню в «Сохранённые».');
    add('mine','#viewPicker','Сетка или таблица','Выбери сетку обложек или таблицу с названиями и длительностью песен.');
    if (data.tracks.length) {
      add('mine','#library .coverPlay[data-act=play]','Спеть','Нажми на обложку или название. Выбор уже играющей песни вернёт на сцену без перезапуска.');
      add('mine','#library [data-act=info]','Действия с песней','Открой меню через троеточие или правой кнопкой мыши на песне.');
      add('mine','#library [data-act=add]','В очередь',queueTip);
    }
    add('history','#deskNav [data-view=history]','История','Здесь можно снова открыть песню или повторить поиск.');
    add('favorites','#deskNav [data-view=favorites]','Избранное','Нажми на сердечко у песни, чтобы быстро найти её здесь.');
    if (!guest)
      add('queue','#deskNav [data-view=queue]','Очередь','Добавляй песни плюсом. Перетащи песню или поставь её следующей стрелкой вверх.');
    add('queue','#themePicker','Тема','Выбери светлую, тёмную или системную тему.');
    if (!guest && !$('network').hidden)
      add('queue','#network','Устройства','Подключи телефон или открой экран ТВ.');
    add('settings','#desktopSettings','Настройки','Здесь можно сменить язык и выбрать, как готовить новые песни.');
    if (!guest && flags.separators)
      add('settings','#opts [name=karaokeModel]','Подавление вокала','Выбери скорость и качество разделения голоса и музыки. Настройка действует только для новых песен.');
    // While controlling another display we only have its remote, not
    // the local stage controls that the existing steps describe.
    if (guest && data.tv && !song) return list;
    if (!song || !$('vocalControl').hidden)
      add('stage','#vocalControl','Громкость вокала','Ползунок добавляет голос к минусу. Кнопка рядом выключает вокал и возвращает прежний уровень.');
    add('stage','#seek','Перемотка','Выбери место в песне. Текст, минус и вокал перейдут к нему вместе.');
    add('stage','#play','Пауза или воспроизведение','Нажми здесь или используй пробел, когда курсор вне поля ввода.');
    add('stage','#deskNav [data-view=mine]','Мои песни','Открой список справа, не прерывая песню. Нажми на активный раздел ещё раз, чтобы скрыть панель.');
    add('stage','#min','Свернуть','Открой библиотеку с мини-плеером. Нажатие на название вернёт тебя на сцену.');
    return list;
  }

  function position() {
    if (!active() || closing()) return;
    const el = target(steps[index].selector);
    if (!el) return move(0);
    const edge = 12, gap = 14;
    const innerWidth = dialog.clientWidth, innerHeight = dialog.clientHeight;
    const top = ($('windowBar')?.getBoundingClientRect().bottom || 0) + edge;
    const scroller = el.closest('#preferences,#library,#matches,#queue');
    if (scroller) {
      const bounds = scroller.getBoundingClientRect(), item = el.getBoundingClientRect();
      if (item.top < bounds.top || item.bottom > bounds.bottom)
        el.scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant'});
    }
    const rect = el.getBoundingClientRect();
    const left = Math.max(4,rect.left - 5), right = Math.min(innerWidth - 4,rect.right + 5);
    const y = Math.max(top - 10,rect.top - 5), bottom = Math.min(innerHeight - 4,rect.bottom + 5);
    const w = card.offsetWidth, h = card.offsetHeight;
    const centerX = clamp((left + right - w) / 2,edge,innerWidth - edge - w);
    const centerY = clamp((y + bottom - h) / 2,top,innerHeight - edge - h);
    const places = [[centerX,bottom + gap],[centerX,y - h - gap],
      [right + gap,centerY],[left - w - gap,centerY]];
    const [x,t] = places.find(([x,t]) => x >= edge && t >= top &&
      x+w <= innerWidth-edge && t+h <= innerHeight-edge) ||
      [centerX, y + bottom > innerHeight + top ? top : innerHeight - edge - h];
    Object.assign(spot.style,{left:left+'px',top:y+'px',width:(right-left)+'px',height:(bottom-y)+'px'});
    Object.assign(card.style,{left:x+'px',top:t+'px'});
    if (flight || effect) {
      const end = (flight || effect).destination;
      if (Math.max(Math.abs(left-end.left),Math.abs(y-end.top),
          Math.abs(right-end.right),Math.abs(bottom-end.bottom)) > .5) settle();
    }
  }
  function schedule() {
    if (active() && !closing() && !frame) frame = requestAnimationFrame(()=>{frame=0;position();});
  }
  function move(delta) {
    if (!active() || closing()) return;
    let i = index + delta;
    if (i < 0) return;
    settle();
    const previous = delta && animate() ? depart() : null;
    // A job can finish or a song can disappear during the tour. Remove
    // unavailable targets from the count in either direction.
    let el;
    while (i >= 0 && i < steps.length) {
      views.show(steps[i].view);
      el = target(steps[i].selector);
      if (el) break;
      steps.splice(i,1);
      if (delta < 0) i--;
    }
    if (!el) return finish();
    index = i;
    const step = steps[i];
    el.scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant'});
    $('guideTitle').textContent = step.title;
    $('guideCopy').textContent = step.copy;
    $('guideStep').textContent = (i+1) + ' / ' + steps.length;
    $('guideTrack').firstElementChild.style.width = (100 * (i+1)/steps.length) + '%';
    prev.disabled = i === 0;
    next.textContent = tr(i === steps.length-1 ? 'Завершить' : 'Далее');
    if (!i || !card.contains(document.activeElement)) next.focus({preventScroll:true});
    observer.disconnect();
    observer.observe(el);
    observer.observe(card);
    // The target may move without resizing as adjacent captions and the
    // large search heading fold. Track those layout changes only on tour.
    for (const node of document.querySelectorAll('#searchTitle,header .captionSlot,#sideDesk'))
      observer.observe(node);
    position();
    if (previous && active()) fly(previous,delta < 0);
  }
  function start() {
    if (active() || (guest && (!live || display))) return;
    showHUD();
    steps = tour();
    if (!steps.length) return;
    views = sidebar.guideViews();
    index = 0;
    dialog.showModal();
    sidebar.syncEscape();
    window.addEventListener('resize',resize);
    document.addEventListener('visibilitychange',interrupt);
    document.addEventListener('transitionend',schedule);
    document.addEventListener('animationend',schedule);
    move(0);
    if (active() && animate()) playEffect('intro');
  }
  function finish() {
    if (!active()) return;
    settle();
    observer.disconnect();
    cancelAnimationFrame(frame);
    frame = 0;
    window.removeEventListener('resize',resize);
    document.removeEventListener('visibilitychange',interrupt);
    document.removeEventListener('transitionend',schedule);
    document.removeEventListener('animationend',schedule);
    dialog.close();
    views.restore();
    views = null;
    sidebar.syncEscape();
    showHUD();
  }
  function advance() {
    if (!active() || closing()) return;
    if (index === steps.length-1) playEffect('complete');
    else move(1);
  }
  next.onclick = advance;
  prev.onclick = () => move(-1);
  $('guideSkip').onclick = skip;
  dialog.onclick = e => {
    if (effect && e.target === dialog) interrupt();
  };
  dialog.oncancel = e => {e.preventDefault();skip();};
  dialog.onkeydown = e => {
    if (e.key === 'Escape') { e.preventDefault();skip(); }
    else if (closing()) {
      e.preventDefault();
      if (!e.repeat && (e.key === 'Enter' || e.key === ' ')) finish();
    }
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      if (e.key === 'ArrowLeft') move(-1);
      else advance();
    }
    e.stopPropagation();
  };
  return {start,finish,skip,active};
})();
