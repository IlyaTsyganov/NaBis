'use strict';
const $ = (id) => document.getElementById(id);
const esc = (s) =>
  String(s ?? '').replace(
    /[<>&"']/g,
    (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;' })[c],
  );
const icons = {
  wave: 'M3 10v4m4-8v12m5-15v18m5-14v10m4-7v4',
  wifi: 'M2 8q10-9 20 0M5.5 12q6.5-6 13 0M9 16q3-3 6 0M12 20h.01',
  tv: 'M4 4h16q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V6q0-2 2-2M8 21h8',
  search: 'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0M16 16l5 5',
  music:
    'M9 18V5l12-2v13M9 8l12-2M9 18a3.5 2.8 0 1 1-7 0 3.5 2.8 0 1 1 7 0M21 16a3.5 2.8 0 1 1-7 0 3.5 2.8 0 1 1 7 0',
  help: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M9.5 9a2.55 2.55 0 1 1 4 2.1Q12 12 12 13.5M12 16.7h.01',
  down: 'm6 9 6 6 6-6',
  up: 'm6 15 6-6 6 6',
  settings:
    'M3 7h3m5 0h10M3 17h10m5 0h3M11 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0M18 17a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0',
  play: 'M6 4.5q0-2 2-1l12 7.2q2 1.3 0 2.6L8 20.5q-2 1-2-1Z',
  pause: 'M6 4h4v16H6zM14 4h4v16h-4z',
  skip: 'M4 5l11 7-11 7V5zM18 5h1.7v14H18z',
  replay: 'M4 10a8.3 8.3 0 1 1 1 7M4 4v6h6',
  add: 'M12 5v14M5 12h14',
  list: 'M3 5h18M3 11h12M3 17h8m5-3 5 3-5 3z',
  dots: 'M4.5 12h.2M12 12h.2M19.5 12h.2',
  upload: 'M4 15v4q0 2 2 2h12q2 0 2-2v-4M7 8l5-5 5 5M12 3v12',
  close: 'm6 6 12 12M6 18 18 6',
  sound: 'M3 9h4l5-4v14l-5-4H3zM16 8q4 4 0 8M19 5q7 7 0 14',
  mute: 'M3 9h4l5-4v14l-5-4H3zM16 9l6 6m-6 0 6-6',
  expand: 'M4 9V4h5m6 0h5v5M4 15v5h5m6 0h5v-5',
  disk: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0M6 12q0-5 5-6',
  check: 'M5 12l5 5L20 6',
  dash: 'M5 12h14',
};
function icon(k) {
  return `<svg aria-hidden="true" viewBox="0 0 24 24" fill="${['play', 'pause', 'skip'].includes(k) ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="${k === 'dots' ? 3.5 : 1.85}" stroke-linejoin="round" stroke-linecap="round"><path d="${icons[k]}"/></svg>`;
}
document.querySelectorAll('[data-icon]').forEach((x) => {
  x.insertAdjacentHTML('afterbegin', icon(x.dataset.icon));
  if (x.ariaLabel) x.title = x.ariaLabel;
});
const client = Math.random().toString(36).slice(2) + Date.now();
let flags = {},
  data = { tracks: [], jobs: [], queue: [], tv: null },
  byId = {},
  display = false,
  live = false,
  popupBack = null;
const player = $('stage'),
  nativeAudio = $('sound'),
  voice = $('voiceTrack'),
  film = $('film');
let audio = nativeAudio, loadingPair;
const main = document.querySelector('main');
const pref = {
  get(k, d) {
    try {
      return JSON.parse(localStorage.getItem('nabis.' + k)) ?? d;
    } catch {
      return d;
    }
  },
  set(k, v) {
    try {
      localStorage.setItem('nabis.' + k, JSON.stringify(v));
    } catch {}
  },
};
let options = pref.get('opts', {
  video: true,
  minus: true,
  lang: 'auto',
  queue: false,
  fallback: true,
  studio: true,
});
function backingLabel(track) {
  if (!track?.audio) return '';
  if (track.audio.startsWith('Минус · ')) return track.separator || track.audio.slice('Минус · '.length);
  if (track.audio.startsWith('Готовый минус') || track.audio === 'Свой минус')
    return track.separator ? i18n.message(track.audio) + tr(' · Вокал · ') + track.separator : i18n.message(track.audio);
  return '';
}
// Ignore legacy model identifiers. Only offer models advertised by this host.
delete options.separator;
const languages = {
  auto: 'Авто',
  ru: 'Русский',
  en: 'Английский',
  uk: 'Украинский',
  es: 'Испанский',
  'es-ES': 'Испанский (Испания)',
  'es-MX': 'Испанский (Мексика)',
  de: 'Немецкий',
  fr: 'Французский',
  it: 'Итальянский',
  ja: 'Японский',
  ko: 'Корейский',
  zh: 'Китайский',
  pt: 'Португальский',
  'pt-PT': 'Португальский (Португалия)',
  'pt-BR': 'Португальский (Бразилия)',
  'pl': 'Польский',
  'tr': 'Турецкий',
  'nl': 'Нидерландский',
  'sv': 'Шведский',
  'fi': 'Финский',
  'ar': 'Арабский',
  'hi': 'Хинди',
  'el': 'Греческий',
  'he': 'Иврит',
  'id': 'Индонезийский',
  'vi': 'Вьетнамский',
  'cs': 'Чешский',
  'ro': 'Румынский',
  'hu': 'Венгерский',
  'da': 'Датский',
  'no': 'Норвежский',
};
function modelOptions() {
  return Object.entries(flags.separators || {}).map(([key,label]) =>
    `<option value="${esc(key)}"${key === options.separator ? ' selected' : ''}>${esc(label)}</option>`).join('');
}
function setModel(key, save = true) {
  if (!Object.hasOwn(flags.separators || {}, key)) return;
  options.separator = key;
  $('modelChoice').value = key;
  if (save) pref.set('karaokeModel', key);
}
function modelSetting() {
  if (!flags.separators) return '';
  return `<label class="separatorField"><span>${tr('Подавление вокала')}</span>
    <select name="karaokeModel">${modelOptions()}</select>
    <small>${tr('Fast — быстрая подготовка. Kim — баланс качества и скорости. RoFormer — для мощного ПК с видеокартой. Выбор применяется к новым песням.')}</small></label>`;
}
function languagesHTML() {
  return `<label><span>${tr('Язык песни')}</span><select name="lang">${Object.entries(languages)
    .map(([v, n]) => `<option value="${v}" ${options.lang === v ? 'selected' : ''}>${tr(n)}</option>`)
    .join('')}</select></label>`;
}
const time = (s) =>
  `${Math.floor((s || 0) / 60)}:${String(Math.floor((s || 0) % 60)).padStart(2, '0')}`;
const clamp = (x, a, b) => Math.max(a, Math.min(x, b));
function slider(el, val) {
  el.value = val;
  el.style.setProperty('--ratio', (100 * el.value) / el.max + '%');
}
let toastTimer;
function notify(msg) {
  $('toast').hidden = false;
  $('toast').textContent = msg;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($('toast').hidden = true), 4300);
}
function requestError(source) {
  const error = Error(i18n.message(source));
  error.sourceMessage = source;
  return error;
}
async function api(url, body, signal) {
  let r;
  try {
    r = await fetch(
      '/api/' + url,
      body === undefined
        ? {}
        : {
            method: 'POST',
            signal,
            headers: {
              'X-Nabis': '1',
              ...(body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
            },
            body: body instanceof FormData ? body : JSON.stringify(body),
          },
    );
  } catch (e) {
    if (signal?.aborted) throw e;
    throw requestError('Нет связи с программой. Проверь компьютер и сеть.');
  }
  if (r.status === 401) {
    showGate();
    throw requestError('Введи код заново.');
  }
  const obj = await r.json().catch(() => ({ error: 'Не удалось получить ответ от программы.' }));
  if (!r.ok || obj.error) throw requestError(obj.error || 'Ошибка запроса');
  return obj;
}
function guard(fn) {
  return async function (...a) {
    try {
      return await fn.apply(this, a);
    } catch (e) {
      notify(e.message || String(e));
    }
  };
}
const click = (k, fn) => ($(k).onclick = guard(fn));
function modal(title, content) {
  window.NaBisListen?.close();
  if ($('shade').hidden) popupBack = document.activeElement;
  $('shade').hidden = false;
  $('modalName').textContent = title;
  $('content').innerHTML = content;
  $('popup').scrollTop = 0;
  $('close').focus({ preventScroll: true });
  showHUD();
}
function dismiss() {
  if ($('shade').hidden) return;
  $('shade').hidden = true;
  $('content').replaceChildren();
  popupBack?.focus({ preventScroll: true });
  showHUD();
}
click('close', dismiss);
$('shade').onclick = (e) => {
  if (e.target === $('shade')) dismiss();
};
function check(k, t, value = false) {
  return `<label class="check"><input type="checkbox" name="${k}" ${value ? 'checked' : ''}>${esc(t)}</label>`;
}
function empty(kind, title, note) {
  return `<div class="empty"><i>${icon(kind)}</i><h3>${title}</h3><p>${note}</p></div>`;
}
function round(k, act, name, id = '', i = -1) {
  return `<button class="round" data-act="${act}" data-id="${id}" data-i="${i}" aria-label="${name}" title="${name}">${icon(k)}</button>`;
}
const temporaryShifts = new Map();
function keepButton(track) {
  return track?.temporary
    ? `<button class="sub keep-song" data-act="save" data-id="${esc(track.id)}">${tr('Сохранить')}</button>`
    : '';
}
async function saveTrack(id) {
  await command('save', id);
  if (temporaryShifts.has(id)) {
    pref.set('shifts.' + id, temporaryShifts.get(id));
    temporaryShifts.delete(id);
  }
  if (song?.id === id) {
    song.temporary = false;
    $('savePlaying').hidden = true;
  }
  await poll();
  notify(tr('Песня сохранена на компьютере'));
}
click('savePlaying', async () => {
  if (song?.temporary) await saveTrack(song.id);
});
function name(s, info, extra = '') {
  return `<div class="stretch"><strong title="${esc(s.title)}">${esc(s.title)}</strong><small title="${esc(s.artist)}">${esc(s.artist)}${info ? ' · ' + esc(info) : ''}</small>${extra}</div>`;
}
function setIf(k, html) {
  if ($(k)._html !== html) {
    $(k).innerHTML = html;
    $(k)._html = html;
    return true;
  }
  return false;
}
function render() {
  byId = Object.fromEntries(data.tracks.map((t) => [t.id, t]));
  if (song && byId[song.id]) {
    song.temporary = !!byId[song.id].temporary;
    $('savePlaying').hidden = !song.temporary || display;
  }
  const saved = data.tracks;
  $('size').textContent = saved.length;
  $('qlen').textContent = data.queue.length;
  $('startQueue').hidden = !data.queue.length;
  $('working').hidden = !data.jobs.length;
  const jobsChanged = setIf(
    'jobs',
    data.jobs
      .map(
        (j) =>
          `<div class="row"><div class="stretch"><strong>${esc(j.title)} · ${esc(j.artist)}</strong><p class="${j.state === 'error' ? 'error' : ''}">${esc(i18n.message(j.msg))}</p>${j.state === 'done' ? keepButton(byId[j.id]) : ''}${j.state === 'error' && j.youtube ? `<button class="sub" data-videos="${j.id}">${tr('Другие ролики')}</button>` : ''}${j.state === 'error' && flags.host && (j.youtube || j.music) ? `<button class="sub" data-act="recover" data-id="${j.id}">${tr('Выбрать свой файл')}</button>` : ''}${['pending', 'working'].includes(j.state) ? `<div class="jobbar"><span style="width:${j.progress}%"></span></div>` : ''}</div>${j.state === 'done' ? `<button class="accent" data-act="play" data-id="${j.id}">${icon('play')}${tr('Спеть')}</button>` : j.state === 'working' ? j.progress + '%' : ''}${round('close', 'dismiss', tr('Отменить или скрыть'), j.id)}</div>`,
      )
      .join(''),
  );
  if (jobsChanged && flags.host && window.NaBisListen) {
    data.jobs.forEach((job, index) => {
      if (job.state === 'error' && job.diagnostic)
        window.NaBisListen.addDiagnostic($('jobs').children[index].querySelector('.stretch'), job.diagnostic);
    });
  }
  setIf(
    'library',
    window.NaBisDesk?.libraryRows(saved) || saved
      .map(
        (s) =>
          `<div class="row track"><button class="disc" data-act="play" data-id="${s.id}" aria-label="${tr('Спеть')} ${esc(s.title)}">${icon('play')}</button>${name(s, [backingLabel(s), s.clip ? tr('Клип') : tr('Фон'), s.text ? '' : tr('Без текста')].filter(Boolean).join(' · '), s.temporary ? `<div class="retention">${tr('До закрытия')} ${keepButton(s)}</div>` : '')}<time>${time(s.duration)}</time>${round('add', 'add', tr('В очередь'), s.id)}${round('dots', 'info', tr('Подробнее'), s.id)}</div>`,
      )
      .join('') ||
      empty(
        'disk',
        tr('Здесь будут готовые песни'),
        tr('Новые песни доступны до закрытия программы. Нажми «Сохранить», чтобы оставить песню на компьютере.'),
      ),
  );
  setIf(
    'queue',
    data.queue
      .map((id, i) => {
        const track = byId[id];
        const description = track
          ? (window.NaBisDesk?.tiles(track) || '') + name(track, backingLabel(track))
          : `<div class="stretch">${tr('Запись недоступна')}</div>`;
        return `<div class="row"><span class="number">${i + 1}</span>${description}${round('close', 'remove', tr('Убрать из очереди'), id, i)}</div>`;
      })
      .join('') ||
      empty('list', tr('Очередь пуста'), tr('Нажми «+» у готовой песни, чтобы она прозвучала следующей.')),
  );
  window.NaBisDesk?.sync();
  const status = $('connectState');
  status.className = '';
  if (window.NaBisDesk) {
    status.textContent = '';
    $('network').classList.toggle('connected', Boolean(data.network));
    $('network').title = data.network ? tr('Доступ в домашней сети включён') : tr('Подключить устройство');
  } else {
    status.textContent = data.network ? tr('Доступ в домашней сети включён') : tr('Локальное караоке');
  }
  $('remote').hidden = !(data.tv && !display);
  if (!$('remote').hidden) {
    const cur = byId[data.tv.id];
    $('remoteTitle').textContent = cur ? cur.title + ' · ' + cur.artist : tr('Экран ТВ подключён');
    $('remoteTime').textContent = cur
      ? time(data.tv.time) + ' / ' + time(cur.duration)
      : tr('Выбери песню для телевизора');
    setIf('remoteToggle', icon(data.tv.playing ? 'pause' : 'play'));
    if (!dragging) slider($('remoteSeek'), cur ? (1000 * data.tv.time) / cur.duration : 0);
    if ($('remoteVol')) {
      $('wordsShift').textContent = Number(data.tv.lyrics || 0).toFixed(2).replace('.', i18n.lang === 'en' ? '.' : ',') + tr(' с');
      if ($('videoShift')) $('videoShift').textContent = Number(data.tv.video || 0).toFixed(1).replace('.', i18n.lang === 'en' ? '.' : ',') + tr(' с');
      const remoteVoice = $('remoteVoice');
      if ($('remoteVol').dataset.song !== (data.tv.id || '')) settings(true);
      else if (remoteVoice && document.activeElement !== remoteVoice) {
        const level = Math.round((data.tv.vocal || 0) * 100);
        slider(remoteVoice, level);
        $('remoteVoicePercent').textContent = level + '%';
      }
    }
  }

}
const command = (op, id = '', value = null, extra = {}) =>
  api('control', { op, id, value, client, ...extra });
async function control(op, id = '', value = null, extra = {}) {
  await command(op, id, value, extra);
  await poll();
}
// Only the client that pressed Sing can auto-start a job. Background preparation
// never changes what is already playing, and an old result cannot steal the stage.
let preparation = null;
function openPreparation(id, track, fadeSound) {
  window.NaBisMusicSite?.close();
  window.NaBisListen?.close();
  if (!window.Encore) return;
  const item = {id, display, tv: Boolean(data.tv)};
  const leave = () => { if (preparation === item) preparation = null; };
  preparation = item;
  item.scene = window.Encore.begin({
    title: track.title, artist: track.artist, origin: track.origin, fadeSound,
    model: track.ready ? tr('Готовый минус') : flags.separators?.[options.separator],
    onMinimize() {
      leave();
      notify(tr('Подготовка продолжится в фоне. Когда песня будет готова, нажми «Спеть».'));
    },
    onCancel: guard(async () => { leave(); await control('dismiss', id); }),
  });
}
async function followPreparation() {
  const item = preparation;
  if (!item) return;
  const job = data.jobs.find(j => j.id === item.id);
  if (!job) {
    // The first poll may have been sent before the submit response.
    if (!item.seen) return;
    preparation = null;
    window.Encore.close(item.scene);
    return;
  }
  item.seen = true;
  if (job.state === 'error' || job.cancel) {
    preparation = null;
    window.Encore.close(item.scene);
    $('working').scrollIntoView({block:'nearest'});
    return;
  }
  window.Encore.progress(job.progress, i18n.message(job.msg), item.scene);
  if (job.state !== 'done') return;
  preparation = null;
  if (item.display !== display || item.tv !== Boolean(data.tv)) {
    window.Encore.close(item.scene);
    notify(tr('Песня готова. Выбери экран и нажми «Спеть».'));
    return;
  }
  try {
    await choose(item.id, item.scene);
  } catch (e) {
    window.Encore.close(item.scene);
    notify(e.message);
  }
}
async function singResult(b, background = false, triggerRect = null) {
  const {id, ready, trackTitle, artist} = b.dataset;
  if (b.disabled) return;
  b.disabled = true;
  let fadeSound;
  try {
    const auto = !!window.Encore && !background;
    // Start both sounds in the release gesture, before any server or 3D work.
    if (auto) fadeSound = window.EncoreSound?.release();
    // Measure before the request can change layout or replace the search row.
    const box = auto ? triggerRect || b.getBoundingClientRect() : null;
    const origin = box?.width && box.height ? {
      x: (box.left + box.width / 2) / window.innerWidth,
      y: (box.top + box.height / 2) / window.innerHeight,
      width: box.width, height: box.height,
    } : null;
    if (ready === '1' || b.dataset.act === 'play') {
      const transition = {origin, fadeSound};
      fadeSound = null;
      return await choose(id, null, transition);
    }
    const job = await api('prepare', {...options, id, save: $('keepTrack').checked,
      queue: auto ? false : background || options.queue});
    $('keepTrack').checked = false;
    if (auto) {
      if (song) stopSong();
      connectDesktopSound();
      openPreparation(job.id, {title:trackTitle, artist, origin}, fadeSound);
      fadeSound = null; // The scene owns the loop until departure or cancellation.
    } else {
      $('results').hidden = true;
      main.classList.remove('hasResults');
    }
    await poll();
    if (!auto) notify(tr('Подготовка началась'));
  } finally {
    fadeSound?.(); // Failed submission, no scene to close.
    b.disabled = false;
  }
}
let polling = false;
async function poll() {
  if (polling || !live) return;
  polling = true;
  try {
    data = await api('poll', {
      client,
      display,
      status: {
        id: song?.id || '',
        time: audio.currentTime || 0,
        playing: !audio.paused,
        lyrics: lyricsShift,
        video: videoShift,
        volume,
        vocal: vocalLevel,
      },
    });
    if (display && !data.display) {
      display = false;
      stopSong();
      notify(tr('Экран отключён'));
    }
    render();
    await followPreparation();
    for (let event of data.events) await receive(event);
  } catch (e) {
    $('connectState').className = 'error';
    $('connectState').textContent = e.message;
    console.warn(e);
  } finally {
    polling = false;
  }
}
function showGate() {
  window.NaBisMusicSite?.close();
  window.NaBisListen?.close();
  window.Encore?.close();
  preparation = null;
  live = false;
  $('gate').hidden = false;
  main.hidden = $('controls').hidden = true;
  if (song || display) {
    display = false;
    stopSong();
  }
  dismiss();
}
function updateCardTitle() {
  $('cardTitle').innerHTML = flags.host ? `${tr('Своя')}<br>${tr('запись')}` : `${tr('Экран')}<br>${tr('караоке')}`;
}
async function boot() {
  flags = await api('init');
  $('network').hidden = $('upload').hidden = !flags.host;
  $('guestTV').hidden = flags.host;
  updateCardTitle();
  if (!flags.access) {
    showGate();
    return;
  }
  $('controls').hidden = main.hidden = false;
  $('gate').hidden = true;
  $('source').innerHTML = Object.entries(flags.services)
    .map(([k, n]) => `<option value="${k}">${esc(tr(n))}</option>`)
    .join('');
  const service = pref.get('service', flags.separators && flags.services.yt ? 'yt' : 'auto');
  if (flags.services[service]) $('source').value = service;
  if (flags.separators) {
    if (!pref.get('opts', null)) {
      // Keep the selected recording and use its own separated vocal for timing.
      Object.assign(options, {studio:false, minus:false, fallback:false, video:false});
    }
    const choice = $('modelChoice');
    choice.parentNode.hidden = false;
    choice.innerHTML = modelOptions();
    const key = pref.get('karaokeModel', flags.defaultSeparator);
    setModel(Object.hasOwn(flags.separators, key) ? key : flags.defaultSeparator, false);
    choice.onchange = () => setModel(choice.value);
  }
  live = true;
  await poll();
}
async function join(pin) {
  await api('login', { pin });
  await boot();
}
$('login').onsubmit = guard(async (e) => {
  e.preventDefault();
  await join($('pin').value);
});
function musicMode() {
  // Keep explicit website opt-ins. Retired video modes fall back to audio.
  const mode = pref.get('listenMode', pref.get('listenOnSite', false) ? 'site' : 'audio');
  return mode === 'site' ? 'site' : 'audio';
}
function musicSiteSetting(firstRun = false) {
  if (!flags.host || !window.NaBisMusicSite) return '';
  const mode = musicMode();
  return `<section class="music-account">
    ${firstRun ? '' : '<strong>YouTube Music</strong>'}
    <label><span>${tr('По кнопке «Слушать»')}</span><select name="listenMode">
      <option value="audio" ${mode === 'audio' ? 'selected' : ''}>${tr('Аудиоплеер «На бис»')}</option>
      <option value="site" ${mode === 'site' ? 'selected' : ''}>${tr('Сайт YouTube Music')}</option>
    </select></label>
    <p>${tr('Вход действует в отдельном окне сайта YouTube Music. Аудиоплеер «На бис» и «Спеть» работают без аккаунта.')}</p>
    <div class="music-account-buttons">
      <button type="button" class="accent" id="musicLogin">${tr('Войти в YouTube')}</button>
      ${firstRun ? `<button type="button" class="dim" id="musicSkip">${tr('Пропустить')}</button>`
        : `<button type="button" class="dim" id="musicHome">${tr('Открыть сайт')}</button>`}
    </div>
    ${firstRun ? `<small>${tr('Войти позже можно в настройках.')}</small>` : ''}
  </section>`;
}
function offerMusicSite() {
  if (!flags.host || !live || display || song || !$('shade').hidden ||
      !window.NaBisMusicSite || pref.get('musicIntro', false)) return;
  modal('YouTube Music', musicSiteSetting(true));
  pref.set('musicIntro', true);
  const mode = $('content').querySelector('[name=listenMode]');
  mode.onchange = () => pref.set('listenMode', mode.value);
  click('musicSkip', dismiss);
  click('musicLogin', () => {
    dismiss();
    window.NaBisMusicSite.signIn();
  });
}
click('options', function showOptions() {
  modal(
    window.NaBisDesk ? tr('Настройки') : tr('Поиск и подготовка'),
    `<div class="stack" id="opts">
 <label><span>${tr('Язык интерфейса')}</span><select name="uiLanguage">
   <option value="ru"${i18n.lang === 'ru' ? ' selected' : ''}>Русский</option>
   <option value="en"${i18n.lang === 'en' ? ' selected' : ''}>English</option>
 </select></label>
 ${musicSiteSetting()}
 ${window.NaBisDesk?.viewSetting() || ''}
 ${modelSetting()}
 ${check('onlineHints', tr('Подсказки из интернета при вводе'), pref.get('onlineHints', true))}
 ${check('studio', tr('Для ссылок и роликов YouTube искать студийный звук отдельно'), options.studio !== false)}
 ${check('minus', tr('Сначала искать готовый минус'), options.minus)}
 ${check('fallback', tr('При ошибке искать ту же песню в другом сервисе'), options.fallback !== false)}
 ${check('video', tr('Показывать клип, если доступен'), options.video)}
 ${check('queue', tr('Добавлять готовые песни в очередь'), options.queue)}
 ${languagesHTML()}
 <p>${tr('В студийном режиме клип используется только для изображения. Если клип недоступен, появится динамический фон. Отключи студийный режим, чтобы взять звук прямо из выбранного ролика.')}</p></div>`,
  );
  if (flags.host && window.NaBisMusicSite) {
    click('musicLogin', () => window.NaBisMusicSite.signIn());
    click('musicHome', () => {
      if (song) stopSong();
      window.NaBisMusicSite.home();
    });
  }
  $('opts').onchange = ({target}) => {
    const {name, value, checked} = target;
    switch (name) {
      case 'uiLanguage': {
        if (value === i18n.lang) return;
        const top = $('popup').scrollTop;
        i18n.set(value);
        // Rebuild the translated controls while keeping this dialog open.
        showOptions();
        $('popup').scrollTop = top;
        $('opts').querySelector('[name=uiLanguage]').focus({preventScroll:true});
        return;
      }
      case 'presentation': return window.NaBisDesk?.setPresentation(value);
      case 'karaokeModel': return setModel(value);
      case 'listenMode': return pref.set(name, value);
      case 'onlineHints': return pref.set(name, checked);
      case 'lang': options.lang = value; break;
      case 'studio': case 'minus': case 'fallback': case 'video': case 'queue':
        options[name] = checked;
        break;
      default: return;
    }
    pref.set('opts', options);
  };
});
function fileInput(n, label, accept, req = false) {
  return `<label><span>${label}</span><input type="file" name="${n}" accept="${accept}" ${req ? 'required' : ''}></label>`;
}
function useLocalRecording({artist, title}) {
  if (!flags.host) return;
  $('upload').click();
  const fields = $('files').elements;
  fields.artist.value = artist || '';
  fields.title.value = title || '';
  // Start with just the selected file. Network lookups remain opt-in for recovery.
  fields.online.checked = false;
  fields.audio.focus();
}
click('upload', () => {
  const aud = '.wav,.flac,.mp3,.ogg,.m4a,.mp4,.webm,.aac,.aiff,.opus';
  modal(
    tr('Свой трек'),
    `<form class="stack" id="files">
 <div class="split"><label><span>${tr('Исполнитель')}</span><input name="artist" value="${esc($('query').dataset.artist || '')}" maxlength="120"></label><label><span>${tr('Название')}</span><input name="title" value="${esc($('query').dataset.title || '')}" maxlength="140"></label></div>
 ${fileInput('audio', tr('Запись с вокалом · аудио или видео'), aud + ',.m4v,.mkv,.mov,.avi', true)}
 <small>${tr('Если загрузишь ролик, звук пойдёт на разделение, а изображение останется фоном.')}</small>
 ${check('ready', tr('Это уже минус'))}
 ${fileInput('lyrics', tr('Текст с метками LRC или обычный TXT · по желанию'), '.lrc,.txt')}
 <details><summary>${tr('Свой клип, минус и язык')}</summary><div class="stack">${fileInput('video', tr('Клип · звук будет отключён'), '.mp4,.m4v,.mkv,.webm,.mov,.avi')}${fileInput('minus', tr('Отдельный минус к студийной записи'), aud)}${languagesHTML()}</div></details>
 ${check('online', tr('Искать недостающие материалы в сети'), true)}
 ${check('queue', tr('Добавить в очередь после подготовки'), options.queue)}
 ${check('save', tr('Сохранить после подготовки'))}
 <small>${tr('Без галочки песня доступна до закрытия программы.')}</small>
 <small>${tr('До 12 минут и 650 МБ в сумме. Для готового минуса без голоса нужен LRC. Если отключить поиск, модели всё равно могут потребовать разовой загрузки.')}</small>
 <button class="accent">${tr('Подготовить')}</button></form>`,
  );
  $('files').onsubmit = guard(async (e) => {
    e.preventDefault();
    const form = e.target,
      b = form.querySelector('button');
    b.disabled = true;
    b.textContent = tr('Загружаю…');
    try {
      const payload = new FormData(form);
      if (options.separator) payload.set('separator', options.separator);
      const job = await api('upload', payload);
      dismiss();
      const automatic = window.Encore && !payload.has('queue') && !song && !display && !data.tv;
      if (automatic) openPreparation(job.id, {
        title: payload.get('title') || payload.get('audio')?.name,
        artist: payload.get('artist') || tr('Свой файл'),
        ready: payload.has('ready'),
      });
      await poll();
      if (!automatic) notify(tr('Трек добавлен в обработку'));
    } finally {
      b.disabled = false;
      b.textContent = tr('Подготовить');
    }
  });
});
click('help', () =>
  modal(
    tr('Как петь'),
    `<p>${tr('1. Введи название, имя исполнителя или несколько слов подряд. Для обычного YouTube выбери «YouTube» под поиском или вставь ссылку на один ролик. Выбери подсказку или нажми «Найти». Режим «Все источники» проверяет доступные сервисы. Сверь исполнителя, источник и длительность. Если песня уже есть в «Моих песнях», можно петь сразу.')}</p>
<p>${tr('В строку поиска можно вставить прямую ссылку на трек из Apple Music или Spotify либо на клип из VK Видео, RUTUBE или YouTube. Для караоке программа отдельно подберёт доступную студийную запись.')}</p>
<p>${tr('2. Нажми «Спеть» для подготовки и перехода к караоке. Пока программа открыта, песню можно повторять. Чтобы оставить её на следующий раз, отметь «Сохранить после подготовки» или нажми «Сохранить» у готовой песни.')}</p>
<p>${tr('3. Нажми ▶ у готового трека. В плеере можно сдвигать отдельно текст и видео. Кнопка «+» добавляет трек в очередь.')}</p>
<p>${tr('4. Для телевизора открой «Подключить устройство» на компьютере. На ТВ открой показанный адрес и нажми «Экран ТВ». Теперь с телефона можно выбирать песни.')}</p>
<p>${tr('Используй музыку и видео, на обработку которых у тебя есть разрешение. «Слушать» открывает исходную запись в аудиоплеере. «Спеть» запускает отдельную подготовку. Настройки звука и модель можно поменять в параметрах.')}</p>`,
  ),
);

async function network(action = 'status', ip = '') {
  const r = await api('network', { action, ip });
  if (r.url) {
    modal(
      tr('Подключить устройство'),
      `<p>${tr('Открой адрес на телевизоре или отсканируй код телефоном в той же сети Wi-Fi.')}</p><img src="/api/qr?t=${Date.now()}" alt="${tr('QR для входа')}">
  <h3 style="text-align:center">${esc(r.url)}</h3><div class="code">${esc(r.pin)}</div>
  <p>${tr('На телевизоре нажми «Экран ТВ». Теперь на телефоне появится пульт. При отключении доступа все устройства выйдут из комнаты.')}</p>
  <button id="unshare">${tr('Отключить доступ')}</button>`,
    );
    click('unshare', async () => {
      await api('network', { action: 'stop' });
      dismiss();
      await poll();
    });
  } else {
    modal(
      tr('Домашняя сеть'),
      r.ips.length
        ? `<p>${tr('Выбери адрес компьютера в домашней сети. Другие устройства смогут открыть караоке по шестизначному коду.')}</p>
  <select id="lanIp" aria-label="${tr('Адрес компьютера')}">${r.ips.map((i) => `<option>${esc(i)}</option>`).join('')}</select>
  <p>${tr('Подключай только доверенные устройства. В локальной сети используется HTTP. Гостям доступны песни, поиск и управление очередью.')}</p>
  <button class="accent" id="startSharing">${tr('Включить доступ')}</button>`
        : `<p>${tr('Не нашёл локальный адрес. Подключи компьютер к домашней сети и открой это окно снова.')}</p>`,
    );
    if (r.ips.length) click('startSharing', () => network('start', $('lanIp').value));
  }
}
click('network', () => network());
async function info(id) {
  const t = await api('track/' + id);
  modal(
    t.title,
    `<h3>${esc(t.artist)}</h3><p>${esc(tr(t.source))} · ${time(t.duration)}<br>${esc(i18n.message(t.audio))}<br>${t.video.length ? tr('Клип без звука') : tr('Динамический фон')}</p>
 ${t.separator && !t.audio.includes(t.separator) ? `<p>${tr('Модель выделения вокала ·')} ` + esc(t.separator) + '</p>' : ''}
 <p>${tr('Текст и время —')} ${esc(i18n.message(t.timing)).replace(/^lrc\.red/, '<a href="https://lrc.red/" target="_blank" rel="noopener noreferrer">lrc.red</a>')}</p>
 ${t.uploader ? `<p>${tr('Публикация ·')} ` + esc(t.uploader) + '</p>' : ''}
 ${t.vocal ? `<p>${tr('В плеере можно добавить голос ползунком «Вокал». Начальная громкость — 0%.')}</p>` : `<p>${tr('Отдельного вокала нет. Для его регулировки подготовь песню заново из записи с голосом.')}</p>`}
 ${t.temporary ? `<p>${tr('Песня доступна до закрытия программы.')}</p><button class="accent" id="saveInInfo">${tr('Сохранить песню')}</button>` : ''}
 ${t.notes.map((n) => `<p>${esc(i18n.message(n))}</p>`).join('')}
 ${t.lines.length ? `<a class="btn" href="/media/${id}/words.lrc" download>${tr('Сохранить текст LRC')}</a>` : ''}
 ${flags.host && t.vocal && t.lines.length ? `<button id="syncWords">${tr('Сверить с вокалом')}</button>` : ''}
 ${flags.host ? `<button id="editText">${tr('Изменить текст и время')}</button><button class="danger" id="delete">${tr('Удалить песню')}</button>` : ''}`,
  );
  if (t.temporary)
    click('saveInInfo', async () => {
      await saveTrack(t.id);
      dismiss();
    });
  if (!flags.host) return;
  function editWords(text, preview = false) {
    modal(
      preview ? tr('Сверка с вокалом') : tr('Текст и время'),
      `<p>${preview ? tr('Метки уточнены по отдельной дорожке голоса. Нажми «Сохранить», чтобы применить их, или закрой окно, чтобы оставить прежние.') : tr('В квадратных скобках — начало строки, в угловых — границы слов. Можно вставить свой LRC целиком.')}</p>
  <textarea id="words" spellcheck="false" aria-label="${tr('Метки LRC')}" placeholder="${tr('[00:01.00]Первая строка')}"></textarea>
  <button id="saveWords" class="accent">${tr('Сохранить')}</button>`,
    );
    $('words').value = text;
    click('saveWords', async () => {
      const revised = await api('lyrics', { id, text: $('words').value });
      if (song?.id === id) {
        song = revised;
        lineIndex = -1;
      }
      dismiss();
      await poll();
      notify(t.temporary ? tr('Текст обновлён до закрытия программы') : tr('Текст сохранён'));
    });
  }
  click('editText', async () => {
    const button = $('editText');
    const text = await (await fetch('/media/' + id + '/words.lrc')).text();
    if (button.isConnected) editWords(text);
  });
  if ($('syncWords')) click('syncWords', async () => {
    const button = $('syncWords');
    button.disabled = true;
    button.textContent = tr('Сверяю слова с вокалом…');
    try {
      const result = await api('lyrics-sync', { id });
      if (!button.isConnected) return;
      if (result.changed) editWords(result.text, true);
      else notify(tr('Уверенных поправок нет. Метки остались прежними.'));
    } finally {
      button.disabled = false;
      button.textContent = tr('Сверить с вокалом');
    }
  });
  click('delete', () => {
    modal(
      tr('Удалить песню?'),
      `<p>${tr('Минус, клип и текст «')}${esc(t.title)}${tr('» будут удалены из караоке. Исходный файл останется на месте.')}</p><button class="danger" id="confirmDelete">${tr('Удалить')}</button>`,
    );
    click('confirmDelete', async () => {
      if (song?.id === id) stopSong();
      await control('delete', id);
      dismiss();
    });
  });
}
main.addEventListener(
  'click',
  guard(async (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const { act, id, i } = b.dataset;
    if (act === 'save') return saveTrack(id);
    if (act === 'play') return window.Encore && b.matches('.accent, .coverPlay') ? singResult(b) : choose(id);
    if (act === 'info') return info(id);
    if (act === 'recover') {
      const job = data.jobs.find((x) => x.id === id);
      if (job) useLocalRecording(job);
      return;
    }
    if (act === 'listen') {
      if (song) stopSong();
      const mode = flags.host && window.NaBisMusicSite ? musicMode() : 'audio';
      if (mode === 'site') {
        window.NaBisListen.close();
        return window.NaBisMusicSite.open(b.dataset.video);
      }
      window.NaBisMusicSite?.close();
      window.NaBisListen.open({
        videoId: b.dataset.video, title: b.dataset.trackTitle, artist: b.dataset.artist, cover: b.dataset.cover,
        catalogSeconds: Number(b.dataset.seconds), saved: b.dataset.ready === '1',
        onSing: guard(rect => singResult(b, false, rect)),
        onFile: flags.host ? useLocalRecording : null,
      });
      return;
    }
    if (act === 'prepare' || act === 'enqueue') return singResult(b, act === 'enqueue');
    await control(act, id, null, { index: +i });
    if (act === 'add') notify(tr('Добавлено в очередь'));
  }),
);
click('guestTV', () => $('display').click());
click('startQueue', () => (data.tv && !display ? command('skip') : advance()));
click('remoteToggle', () => command('toggle'));
click('remoteNext', () => command('skip'));
click('remoteSettings', () => settings(true));
let dragging = false;
$('remoteSeek').oninput = (e) => {
  dragging = true;
  slider(e.target, e.target.value);
};
$('remoteSeek').onchange = guard(async (e) => {
  dragging = false;
  await command('seek', '', e.target.value / 1000);
});
let song = null,
  lineIndex = -1,
  spans = [],
  widths = [],
  totalWidth = 0,
  lyricsShift = 0,
  videoShift = 0,
  visual = false;
let hudTimer,
  loadNo = 0,
  clipSync = 0,
  volume = pref.get('volume', 0.9);
audio.volume = volume;
slider($('volume'), volume * 100);
let vocalLevel = 0, vocalBuffering = false, previousVocal = 1;
function showVocalButton() {
  $('toggleVocal').textContent = vocalLevel ? tr('Убрать вокал') : tr('Вернуть вокал');
  $('toggleVocal').setAttribute('aria-pressed', String(!vocalLevel));
}
click('toggleVocal', () => setVocal(vocalLevel ? 0 : previousVocal));
function connectDesktopSound() {
  window.NaBisDesktop?.attach(nativeAudio, voice, () =>
    notify(tr('Часть звуковых эффектов недоступна. Проверь громкость.')));
}
function pauseVocal() {
  voice.muted = true;
  voice.pause();
}
function clearVocal() {
  loadingPair?.abort();
  loadingPair = null;
  if (audio.paired) {
    audio.dispose();
    audio = nativeAudio;
    audio.volume = volume;
    audio.muted = volume === 0;
  }
  pauseVocal();
  vocalLevel = 0;
  previousVocal = 1;
  showVocalButton();
  window.NaBisDesktop?.balance(0);
  vocalBuffering = false;
  if (voice.hasAttribute('src')) {
    voice.removeAttribute('src');
    voice.load();
  }
  voice.playbackRate = 1;
  $('vocalControl').hidden = true;
  slider($('vocal'), 0);
  $('vocalPercent').textContent = '0%';
}
function vocalError() {
  if (!voice.hasAttribute('src')) return;
  clearVocal();
  $('vocalControl').hidden = !song?.vocal;
  notify(tr('Не получилось включить вокал. Минус продолжает играть.'));
}
function syncVocal() {
  if (audio.paired) return;
  if (!song?.vocal || !vocalLevel || audio.paused || audio.ended || audio.seeking ||
      vocalBuffering || audio.readyState < 2) {
    if (!voice.paused) pauseVocal();
    return;
  }
  if (!voice.hasAttribute('src')) {
    voice.muted = true;
    voice.src = '/media/' + song.id + '/vocal.mp3';
  }
  if (voice.paused && !(voice.ended && audio.duration-audio.currentTime < .15)) {
    const ver = loadNo;
    voice.muted = true;
    voice.currentTime = audio.currentTime;
    voice.play().catch((e) => {
      if (ver === loadNo && vocalLevel && e.name !== 'AbortError') vocalError();
    });
  }
  if (voice.seeking || voice.readyState < 2 || voice.paused) return;
  const drift = audio.currentTime - voice.currentTime;
  if (Math.abs(drift) > .075) {
    // Never let an old syllable escape after a seek or network stall.
    voice.muted = true;
    voice.currentTime = audio.currentTime;
    return;
  }
  const rate = Math.abs(drift) > .018 ? 1 + clamp(drift * .6, -.035, .035) : 1;
  if (Math.abs(voice.playbackRate - rate) > .001) voice.playbackRate = rate;
  voice.volume = volume * vocalLevel;
  voice.muted = audio.muted || volume === 0;
}
function setVocal(value) {
  if (!song?.vocal || !Number.isFinite(value)) return;
  vocalLevel = clamp(value, 0, 1);
  if (vocalLevel) previousVocal = vocalLevel;
  showVocalButton();
  window.NaBisDesktop?.balance(vocalLevel);
  slider($('vocal'), Math.round(vocalLevel * 100));
  $('vocalPercent').textContent = $('vocal').value + '%';
  if (audio.paired) audio.setVocal(vocalLevel);
  else if (!vocalLevel) pauseVocal();
  else syncVocal();
  showHUD();
}
$('vocal').oninput = (e) => setVocal(e.target.value / 100);
voice.onplaying = voice.onseeked = syncVocal;
voice.onerror = vocalError;
audio.addEventListener('pause', pauseVocal);
audio.addEventListener('waiting', () => { vocalBuffering = true; pauseVocal(); });
audio.addEventListener('playing', () => { vocalBuffering = false; syncVocal(); });
audio.addEventListener('timeupdate', syncVocal);
audio.addEventListener('seeked', syncVocal);
audio.addEventListener('volumechange', syncVocal);
const active = () => !player.hidden;
function showHUD() {
  player.classList.remove('quiet');
  clearTimeout(hudTimer);
  if (active() && !audio.paused && $('shade').hidden) {
    hudTimer = setTimeout(() => {
      if (!audio.paused && $('shade').hidden) player.classList.add('quiet');
    }, 2700);
  }
}
function enterPlayer() {
  window.NaBisListen?.close();
  player.hidden = false;
  backdropSky.select(song ? loadNo : null);
  resize();
  $('mini').hidden = true;
  document.body.classList.add('playing');
  player.focus({ preventScroll: true });
  showHUD();
  lineIndex = -1;
  $('savePlaying').hidden = display || !song?.temporary;
  $('waitingFull').hidden = !display || !!song;
  $('endTV').hidden = !display;
  $('waiting').hidden = !!song;
  $('cue').hidden = !song;
  $('songProgress').hidden = !song;
  $('min').hidden = display;
  player.querySelector('.bottom').hidden = !song;
  if (!song) {
    $('now').textContent = tr('Экран ТВ');
    $('by').textContent = '';
    $('stop').hidden = true;
  } else $('stop').hidden = false;
}
function minimize() {
  if (display) return;
  player.hidden = true;
  $('mini').hidden = !song;
  document.body.classList.remove('playing');
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
}
function stopSong() {
  window.Encore?.close();
  preparation = null;
  loadNo++;
  clearVocal();
  audio.pause();
  film.pause();
  song = null;
  audio.removeAttribute('src');
  audio.load();
  film.removeAttribute('src');
  film.load();
  $('resume').hidden = true;
  film.hidden = true;
  player.classList.remove('hasClip');
  if (display) enterPlayer();
  else minimize();
}
async function advance() {
  const result = await command('next');
  if (result.id) {
    await choose(result.id);
    await poll();
  } else if (!song || audio.ended) stopSong();
  else notify(tr('В очереди пока нет песен'));
}
async function choose(id, scene, transition) {
  window.NaBisListen?.close();
  if (data.tv && !display) {
    if (song) stopSong();
    if (scene != null) window.Encore?.close(scene);
    transition?.fadeSound?.();
    await command('play', id);
    notify(tr('Отправлено на экран'));
    return;
  }
  if (scene == null && window.Encore) {
    preparation = null;
    if (song) stopSong();
    connectDesktopSound();
    const track = byId[id] || {};
    scene = window.Encore.begin({
      title: track.title, artist: track.artist, model: tr('Готовый минус'), ready: true,
      origin: transition?.origin, fadeSound: transition?.fadeSound,
      onMinimize: () => stopSong(), onCancel: () => stopSong(),
    });
  }
  try {
    await playSong(id, scene);
  } catch (error) {
    if (scene != null) window.Encore?.close(scene);
    throw error;
  }
}
async function playSong(id, scene) {
  window.NaBisMusicSite?.close();
  window.NaBisListen?.close();
  if (scene == null) {
    window.Encore?.close();
    preparation = null;
  }
  const ver = ++loadNo;
  clearVocal();
  audio.pause();
  film.pause();
  song = null;
  film.hidden = true;
  $('resume').hidden = true;
  // Set the source while the user's gesture is still active, including on mobile Safari.
  const meta = api('track/' + id);
  connectDesktopSound();
  const pairOnMac = window.NaBisMusicSite && window.NaBisDesktop?.loadPair && window.Encore;
  if (!pairOnMac) audio.src = '/media/' + id + '/music.mp3';
  // The desktop WebView permits delayed start. Other clients still need
  // play() inside the original gesture to unlock audio.
  const start = window.Encore ? null : audio.play().then(
    () => true,
    () => false,
  );
  let track;
  try {
    track = await meta;
  } catch (e) {
    if (ver === loadNo) stopSong();
    throw e;
  }
  if (ver !== loadNo) return;
  if (scene != null && !window.Encore.active(scene)) return stopSong();
  if (pairOnMac) {
    let pair;
    if (track.vocal) {
      const controller = loadingPair = new AbortController();
      try {
        pair = await window.NaBisDesktop.loadPair(id, track.duration, nativeAudio, controller.signal);
      } catch {
        controller.abort(); // Leave the existing media-element fallback available.
      }
      if (ver !== loadNo || (scene != null && !window.Encore.active(scene))) {
        pair?.dispose();
        if (ver === loadNo) stopSong();
        return;
      }
      loadingPair = null;
    }
    if (pair) audio = pair;
    else audio.src = '/media/' + id + '/music.mp3';
  }
  song = track;
  $('vocalControl').hidden = !song.vocal;
  if (window.NaBisMusicSite) {
    $('vocal').setAttribute('aria-label', audio.paired
      ? tr('Громкость вокала · синхронное воспроизведение') : tr('Громкость вокала'));
  }
  lineIndex = -1;
  const shifts = (song.temporary ? temporaryShifts.get(id) : pref.get('shifts.' + id, [0, 0])) || [
    0, 0,
  ];
  lyricsShift = shifts[0];
  videoShift = shifts[1];
  visual = false;
  $('now').textContent = song.title;
  $('by').textContent = song.artist;
  $('restore').innerHTML = icon('up') + `<span>${esc(song.title)} · ${esc(song.artist)}</span>`;
  $('total').textContent = time(song.duration);
  film.removeAttribute('src');
  film.muted = true;
  if (song.video.length) film.src = '/media/' + id + '/clip.mp4';
  film.load();
  clipSync = 0;
  // Keep the originating cover visible until the incoming wave fills the window.
  const showPlayer = () => {
    if (ver !== loadNo) return;
    enterPlayer();
    updatePlay();
    drawCue(audio.currentTime);
  };
  if (window.Encore) {
    if (!await window.Encore.reveal(scene, showPlayer) || ver !== loadNo) return;
    showHUD();
    if (!await audio.play().then(() => true, () => false) && ver === loadNo) $('resume').hidden = false;
    if (ver !== loadNo) return;
  } else showPlayer();
  if (
    song.notes.length &&
    song.lines.length &&
    song.notes.some((n) => n.includes('приблизитель') || n.includes('Приблизитель'))
  )
    notify(tr('Часть меток приблизительная. В меню песни можно уточнить время слов.'));
  if (song.notes.some((n) => n.includes('Первый источник')))
    notify(tr('Трек получен из ') + tr(song.source) + tr('. Подробнее в меню песни.'));
  if (!song.lines.length) notify(tr('Текст не найден. Можно добавить LRC в меню песни.'));
  if (start && !(await start) && ver === loadNo) $('resume').hidden = false;
}
function updatePlay() {
  for (let k of ['play', 'miniPlay']) $(k).innerHTML = icon(audio.paused ? 'play' : 'pause');
  if (audio.paused) film.pause();
  showHUD();
}
function toggle() {
  if (!song) {
    if (display && data.queue.length) return advance();
    return;
  }
  if (audio.paused)
    audio.play().then(
      () => {
        $('resume').hidden = true;
      },
      () => {
        $('resume').hidden = false;
      },
    );
  else audio.pause();
}
function seek(seconds) {
  if (!song) return;
  pauseVocal();
  audio.currentTime = clamp(seconds, 0, song.duration);
  if (song.duration > 0) slider($('seek'), 1000 * audio.currentTime / song.duration);
  clipSync = 0;
  lineIndex = -1;
  drawCue(audio.currentTime);
  showHUD();
}
function setVolume(value) {
  volume = clamp(value, 0, 1);
  audio.volume = volume;
  audio.muted = volume === 0;
  syncVocal();
  pref.set('volume', volume);
  slider($('volume'), volume * 100);
  $('mute').innerHTML = icon(volume ? 'sound' : 'mute');
}
function changeOffset(which, amount) {
  if (!song) return;
  if (which === 'words')
    lyricsShift = amount === null ? 0 : clamp(Math.round((lyricsShift + amount) * 100) / 100, -60, 60);
  else
    videoShift = amount === null ? 0 : clamp(Math.round((videoShift + amount) * 100) / 100, -180, 180);
  if (song.temporary) temporaryShifts.set(song.id, [lyricsShift, videoShift]);
  else pref.set('shifts.' + song.id, [lyricsShift, videoShift]);
  lineIndex = -1;
  clipSync = 0;
}
function backdrop() {
  visual = !visual;
  if (visual) {
    film.pause();
    film.hidden = true;
  }
  clipSync = 0;
}
function settings(remote = false) {
  const adjust = (k, title) =>
    `<div><small>${title}</small><div class="sync"><button data-shift="${k}" data-by="-0.1">${tr('−0,1 с')}</button><strong id="${k}Shift"></strong><button data-shift="${k}" data-by="0.1">${tr('+0,1 с')}</button></div></div>`;
  const hasVideo = remote ? byId[data.tv?.id]?.clip : song?.video.length;
  const remoteSong = remote && data.tv?.id;
  const hasVoice = remoteSong && byId[remoteSong]?.vocal;
  modal(
    remote ? tr('Пульт ТВ') : tr('Синхронизация'),
    `${hasVoice ? `<div><label for="remoteVoice">${tr('Вокал на ТВ')}</label> <output id="remoteVoicePercent" for="remoteVoice"></output><input type="range" min="0" max="100" id="remoteVoice"></div>` : ''}
 ${adjust('words', tr('Текст'))}
 <div class="sync fine"><button data-shift="words" data-by="-0.02">${tr('−20 мс')}</button><small>${tr('Точная настройка')}</small><button data-shift="words" data-by="0.02">${tr('+20 мс')}</button></div>
 ${hasVideo ? adjust('video', tr('Клип')) : ''}
 <p>${tr('«+» покажет текст или кадры раньше. «−» задержит их.')}</p>
 ${!remote && song?.vocal && window.NaBisMusicSite
    ? '<small>' + (audio.paired ? tr('Вокал и минус синхронизированы по одним часам.') :
      tr('Вокал и минус воспроизводятся отдельно с коррекцией времени.')) + '</small>' : ''}
 <button id="resetShift">${tr('Сбросить сдвиг')}</button>
 ${hasVideo ? `<button id="backdrop">${tr('Переключить клип и фон')}</button>` : ''}
 ${remote ? `<label>${tr('Громкость ТВ')}<input style="width:100%" type="range" min="0" max="100" id="remoteVol"></label><button id="stopRemote">${tr('Остановить песню')}</button>` : ''}`,
  );
  const sync = () => {
    if (!$('wordsShift')) return;
    $('wordsShift').textContent = (remote ? data.tv?.lyrics || 0 : lyricsShift).toFixed(2).replace('.', i18n.lang === 'en' ? '.' : ',') + tr(' с');
    if ($('videoShift'))
      $('videoShift').textContent = (remote ? data.tv?.video || 0 : videoShift).toFixed(1).replace('.', i18n.lang === 'en' ? '.' : ',') + tr(' с');
  };
  sync();
  function apply(k, v) {
    if (remote) {
      const key = k === 'words' ? 'lyrics' : 'video';
      data.tv[key] = v === null ? 0 : (data.tv[key] || 0) + v;
      sync();
      return command('offset', '', [k, v]);
    }
    changeOffset(k, v);
    sync();
  }
  $('content')
    .querySelectorAll('[data-shift]')
    .forEach((b) => (b.onclick = guard(() => apply(b.dataset.shift, +b.dataset.by))));
  click('resetShift', async () => {
    await apply('words', null);
    await apply('video', null);
  });
  if (hasVideo) click('backdrop', () => (remote ? command('backdrop') : backdrop()));
  if (remote) {
    $('remoteVol').dataset.song = remoteSong || '';
    if (hasVoice) {
      const renderLevel = (percent) => {
        slider($('remoteVoice'), percent);
        $('remoteVoicePercent').textContent = Math.round(percent) + '%';
      };
      renderLevel((data.tv?.vocal || 0) * 100);
      $('remoteVoice').oninput = (e) => renderLevel(e.target.value);
      $('remoteVoice').onchange = guard((e) => command('vocal', remoteSong, e.target.value / 100));
    }
    slider($('remoteVol'), 100 * (data.tv?.volume ?? 0.9));
    $('remoteVol').oninput = (e) => slider(e.target, e.target.value);
    $('remoteVol').onchange = guard((e) => command('volume', '', +e.target.value / 100));
    click('stopRemote', async () => {
      await command('stop');
      dismiss();
    });
  }
}
function fullscreen() {
  const root = document.documentElement;
  if (document.fullscreenElement) return document.exitFullscreen();
  if (root.requestFullscreen) return root.requestFullscreen();
  if (root.webkitRequestFullscreen) return root.webkitRequestFullscreen();
  notify(tr('Этот браузер не поддерживает полноэкранный режим страницы.'));
}
click('waitingFull', fullscreen);
click('display', async () => {
  if (data.tv && !display) {
    if (flags.host) {
      modal(
        tr('Экран уже подключён'),
        `<p>${tr('Можно управлять им с этой страницы или отключить его.')}</p><button id="disconnect">${tr('Отключить')}</button>`,
      );
      click('disconnect', async () => {
        await control('leave', '', null, { force: true });
        dismiss();
      });
    } else notify(tr('Другой экран уже подключён'));
    return;
  }
  // Unlock audio from the click before receiving remote commands.
  if (audio.paired || loadingPair) stopSong();
  connectDesktopSound();
  audio.muted = true;
  // One short, silent PCM buffer unlocks playback under the user's gesture.
  const pcm = new Uint8Array(44 + 800);
  const view = new DataView(pcm.buffer);
  for (const [at, text] of [[0,'RIFF'],[8,'WAVEfmt '],[36,'data']])
    pcm.set(new TextEncoder().encode(text), at);
  for (const [at, n] of [[4,pcm.length-8],[16,16],[24,8000],[28,16000],[40,pcm.length-44]])
    view.setUint32(at,n,true);
  for (const [at, n] of [[20,1],[22,1],[32,2],[34,16]]) view.setUint16(at,n,true);
  const silent = URL.createObjectURL(new Blob([pcm], {type:'audio/wav'}));
  audio.src = silent;
  const unlock = audio
    .play()
    .then(() => {
      audio.pause();
      audio.currentTime = 0;
    })
    .catch(() => {});
  try {
    await command('display');
    await unlock;
    audio.muted = false;
    display = true;
    stopSong();
    await poll();
  } finally {
    URL.revokeObjectURL(silent);
    audio.muted = false;
  }
});
click('endTV', async () => {
  await command('leave');
  display = false;
  stopSong();
  await poll();
});
async function receive({ op, id, value }) {
  switch (op) {
    case 'play':
      return playSong(id);
    case 'toggle':
      return toggle();
    case 'skip':
      return advance();
    case 'stop':
      return stopSong();
    case 'seek':
      return seek(+value * (song?.duration || 0));
    case 'volume':
      return setVolume(+value);
    case 'vocal':
      if (id === song?.id) setVocal(value);
      return;
    case 'offset':
      return changeOffset(...value);
    case 'backdrop':
      return backdrop();
  }
}
audio.onpause = audio.onplay = updatePlay;
audio.onended = guard(async () => {
  if (data.tv && !display) {
    stopSong();
    return;
  }
  await advance();
});
audio.onseeking = () => { clipSync = 0; pauseVocal(); };
$('seek').oninput = (e) => seek((e.target.value / 1000) * (song?.duration || 0));
$('volume').oninput = (e) => setVolume(e.target.value / 100);
click('mute', () => setVolume(volume ? 0 : 0.85));
click('repeat', () => seek(0));
click('full', fullscreen);
for (let k of ['play', 'miniPlay', 'resume']) click(k, toggle);
for (let k of ['next', 'miniNext']) click(k, advance);
for (let k of ['stop', 'miniStop']) click(k, stopSong);
click('tune', () => settings());
click('min', minimize);
click('restore', enterPlayer);
player.addEventListener('focusin', showHUD);
player.onmousemove = showHUD;
player.onpointerdown = showHUD;
player.onclick = (e) => {
  if (e.target === player && song) showHUD();
};
film.onerror = () => {
  if (film.hasAttribute('src')) {
    visual = true;
    film.hidden = true;
    notify(tr('Клип не открылся. Включён динамический фон.'));
  }
};

// A single timed parent drives both masks, including after a backward seek.
function renderLyricRow(element, row = []) {
  element.replaceChildren();
  element.dir = 'auto';
  row.forEach(([original, , , reading], i) => {
    const word = document.createElement('span');
    if (reading === undefined) {
      word.textContent = word.dataset.word = original;
    } else {
      word.className = 'lyricPair';
      for (const [name, text] of [['original', original], ['roman', reading]]) {
        const part = document.createElement('span');
        part.className = name;
        part.textContent = part.dataset.word = text;
        word.append(part);
      }
    }
    if (i) element.append(' ');
    element.append(word);
  });
  return Array.from(element.children);
}
function layoutCue() {
  const current = $('current'), next = $('upcoming');
  current.style.fontSize = next.style.fontSize = '';
  const widest = Math.max(current.getBoundingClientRect().width, next.getBoundingClientRect().width);
  const limit = innerWidth * 0.9;
  if (widest > limit) {
    const size = parseFloat(getComputedStyle(current).fontSize) * limit / widest;
    current.style.fontSize = next.style.fontSize = size + 'px';
  }
  const box = current.getBoundingClientRect();
  totalWidth = box.width || 1;
  const rtl = current.dir === 'auto' && getComputedStyle(current).direction === 'rtl';
  widths = spans.map((s) => {
    const r = s.getBoundingClientRect();
    return [rtl ? box.right - r.right : r.left - box.left, r.width];
  });
  // Both layers use the same origin and pixel width, including on narrow screens.
  $('wordLine').style.width = totalWidth + 'px';
  $('wordLine').dir = rtl ? 'rtl' : 'ltr';
}
const MIN_REST = 5;
function countIn(rows, idx, now) {
  const row = rows[idx];
  for (let i = 0; i < row.length; i++) {
    const until = row[i][1] - now;
    if (until <= 0) continue;
    const previous = i ? row[i - 1] : rows[idx - 1]?.at(-1);
    const start = previous ? previous[2] : 0;
    const gap = row[i][1] - start;
    if (now < start || gap < MIN_REST - 1e-6) return null;
    return { seconds: Math.ceil(until), fraction: until / gap };
  }
  return null;
}
function showCounter(rest, label = '') {
  const text = rest ? String(rest.seconds) : label;
  const counter = $('counter');
  if ($('countText').textContent !== text) $('countText').textContent = text;
  counter.classList.toggle('counting', !!rest);
  counter.classList.toggle('threeDigits', !!rest && rest.seconds >= 100);
  if (rest) $('countArc').setAttribute('stroke-dashoffset', 1 - rest.fraction);
}
function drawCue(t) {
  if (!song) return;
  const progress = song.duration > 0 ? clamp(t / song.duration, 0, 1) : 0;
  $('songProgress').firstElementChild.style.transform = 'scaleX(' + progress + ')';
  if (window.NaBisDesktop) {
    window.NaBisDesktop.draw(song, t + lyricsShift, lineIndex === -1, showCounter);
    lineIndex = 0;
    return;
  }
  const rows = song.playback_lines || song.lines;
  $('cue').classList.toggle('parallel', !!song.playback_lines);
  let now = t + lyricsShift;
  if (!rows.length) {
    if (lineIndex !== -2) {
      lineIndex = -2;
      $('current').textContent = song.title;
      $('upcoming').textContent = song.artist;
      showCounter(null, tr('ИНСТРУМЕНТАЛ'));
      $('wordLine').hidden = true;
      spans = [];
      layoutCue();
    }
    return;
  }
  let lo = 0,
    hi = rows.length;
  while (lo < hi) {
    const j = (lo + hi) >> 1;
    if (rows[j][0][1] <= now) lo = j + 1;
    else hi = j;
  }
  let idx = Math.max(0, lo - 1),
    row = rows[idx];
  const finish = row.at(-1)[2];
  const hold = rows[idx + 1]?.[0][1] - finish >= MIN_REST - 1e-6 ? 0 : .16;
  if (now >= finish + hold && idx + 1 < rows.length) {
    idx++;
    row = rows[idx];
  }
  const end = now > row[row.length - 1][2] + 0.75 && idx === rows.length - 1;
  const displayIndex = end ? -3 : idx;
  if (displayIndex !== lineIndex) {
    lineIndex = displayIndex;
    $('current').replaceChildren();
    $('wordLine').hidden = end;
    if (end) {
      spans = [];
      $('current').textContent = song.title;
      $('upcoming').textContent = song.artist;
    } else {
      spans = renderLyricRow($('current'), row);
      renderLyricRow($('upcoming'), rows[idx + 1]);
    }
    layoutCue();
  }
  showCounter(end ? null : countIn(rows, idx, now));
  if (end) return;
  let pos = 0;
  row.forEach(([w, start, end], i) => {
    let frac = clamp((now - start) / Math.max(0.001, end - start), 0, 1);
    if (spans[i]._f !== frac) {
      spans[i].style.setProperty('--rest', 100 - 100 * frac + '%');
      spans[i]._f = frac;
    }
    if (now >= start) {
      pos = widths[i][0] + frac * widths[i][1];
      if (now > end && row[i + 1]) {
        // Hold at the last syllable during rests. Cross the space just before the next word.
        const next = row[i + 1][1];
        const gap = Math.min(0.06, next - end);
        if (gap > 0) pos += (widths[i + 1][0] - pos) * clamp(1 - (next - now) / gap, 0, 1);
      }
    }
  });
  $('wordLine').firstElementChild.style.transform = 'scaleX(' + clamp(pos / totalWidth, 0, 1) + ')';
}
function syncClip(t, ms) {
  if (!song?.video.length || visual || film.readyState < 1) {
    film.hidden = true;
    player.classList.remove('hasClip');
    return;
  }
  if (ms - clipSync < 115 && clipSync) return;
  clipSync = ms;
  let target = t + videoShift;
  for (const [a, d] of song.video) {
    if (t >= a) target = t + d + videoShift;
  }
  const show = target >= 0 && target < film.duration;
  film.hidden = !show;
  player.classList.toggle('hasClip', show);
  if (!show) {
    film.pause();
    return;
  }
  const drift = target - film.currentTime;
  if (!film.seeking && Math.abs(drift) > 0.14) {
    film.currentTime = target;
    film.playbackRate = 1;
  } else if (!film.seeking) {
    film.playbackRate = Math.abs(drift) < 0.03 ? 1 : clamp(1 + drift * 0.5, 0.94, 1.06);
  }
  if (!audio.paused && film.paused)
    film.play().catch(() => {
      if (film.error) {
        visual = true;
        film.hidden = true;
      }
    });
  if (audio.paused && !film.paused) film.pause();
}
const backdropSky = window.NaBisSky.create($('sky'), !!window.Encore);
function frame(ms) {
  requestAnimationFrame(frame);
  if (!active()) return;
  let t = audio.currentTime;
  if (song) {
    syncClip(t, ms);
    drawCue(t);
    const clock = $('clock'), stamp = time(t);
    if (clock.textContent !== stamp) clock.textContent = stamp;
    if (!audio.seeking && song.duration > 0) {
      const seek = $('seek'), value = Math.round((1000 * t) / song.duration);
      if (seek.valueAsNumber !== value) slider(seek, value);
    }
  }
  if (film.hidden) backdropSky.paint(song ? t : ms / 1000, document.body.dataset.theme);
}
function resize() {
  if (!active()) return;
  backdropSky.resize(innerWidth, innerHeight);
  lineIndex = -1;
}
window.addEventListener('resize', resize);
document.fonts?.ready.then(() => {
  lineIndex = -1;
});
window.addEventListener('pagehide', () => {
  if (display)
    fetch('/api/control', {
      method: 'POST',
      keepalive: true,
      headers: { 'X-Nabis': '1', 'Content-Type': 'application/json' },
      body: JSON.stringify({ op: 'leave', client }),
    }).catch(() => {});
});
window.addEventListener('keydown', (e) => {
  const k = e.key;
  if (window.NaBisListen?.active() || document.body.classList.contains('encoreOpen')) return;
  if (!$('shade').hidden) {
    if (k === 'Escape') {
      e.preventDefault();
      dismiss();
    }
    if (k === 'Tab') {
      const f = [...$('popup').querySelectorAll('button,input,textarea,a,select,summary')].filter(
        (el) => el.offsetWidth && !el.disabled,
      );
      if (e.shiftKey && document.activeElement === f[0]) {
        e.preventDefault();
        f[f.length - 1].focus();
      } else if (!e.shiftKey && document.activeElement === f[f.length - 1]) {
        e.preventDefault();
        f[0].focus();
      }
    }
    return;
  }
  if (/INPUT|SELECT|TEXTAREA/.test(e.target.tagName) && e.target.type !== 'range') return;
  if (e.target === $('vocal') && k.startsWith('Arrow')) return;
  if (active()) showHUD();
  if (
    display &&
    active() &&
    ['Escape', 'BrowserBack', 'GoBack'].includes(k) &&
    !document.fullscreenElement
  ) {
    e.preventDefault();
    $('endTV').click();
    return;
  }
  if (k === 'Escape' && active() && !display && !document.fullscreenElement) {
    minimize();
    return;
  }
  if (!active() && (!song || e.target.tagName === 'BUTTON')) return;
  if (k === ' ' || k === 'MediaPlayPause' || (k === 'Enter' && e.target === player)) {
    e.preventDefault();
    toggle();
  }
  if (e.code === 'KeyF') guard(fullscreen)();
  if (k === 'ArrowRight' || k === 'ArrowLeft') {
    e.preventDefault();
    seek(audio.currentTime + (k === 'ArrowRight' ? 5 : -5));
  }
  if (k === 'ArrowUp' || k === 'ArrowDown') {
    e.preventDefault();
    setVolume(volume + (k === 'ArrowUp' ? 0.05 : -0.05));
  }
});
async function init() {
  resize();
  requestAnimationFrame(frame);
  try {
    // Warm every instrument and cue at startup, before exposing song buttons.
    // Song selection itself stays synchronous and never waits for compilation.
    await window.Encore?.ready;
    const pin = location.hash.slice(1);
    if (/^\d{6}$/.test(pin)) {
      history.replaceState(null, '', '/');
      try {
        await join(pin);
      } catch (e) {
        notify(e.message);
      }
    }
    if (!live) await boot();
  } finally {
    document.documentElement.classList.add('motion-ready');
    document.getElementById('startupCover')?.remove();
    window.NaBisDesk?.revealDesk();
  }
  if (window.NaBisMusicSite) offerMusicSite();
  async function loop() {
    await poll();
    setTimeout(
      loop,
      preparation ? 390 : display ? 420 : data.tv ? 780 : data.jobs.some((x) => x.state === 'working') ? 1000 : 1850,
    );
  }
  loop();
}
// Bind the static controls once, including all cloned desktop captions.
// Dynamic rows are translated by their renderers.
document.addEventListener('DOMContentLoaded', () => {
  i18n.bind(document.body);
  if (!window.NaBisDesk) changeSearchTitle();
  i18n.onChange(() => {
    changeSearchTitle();
    updateCardTitle();
    for (const option of $('source').options)
      option.textContent = tr(flags.services[option.value]);
    showVocalButton();
    $('toast').hidden = true;
    if (live) render();
  });
  guard(init)();
}, {once:true});
