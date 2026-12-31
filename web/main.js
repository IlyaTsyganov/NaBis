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
  copy: 'M10 8h9q2 0 2 2v9q0 2-2 2h-9q-2 0-2-2v-9q0-2 2-2ZM15 5V4q0-2-2-2H5q-2 0-2 2v9q0 2 2 2h.5',
  dash: 'M5 12h14',
};
function icon(k) {
  return `<svg aria-hidden="true" viewBox="0 0 24 24" fill="${['play', 'pause', 'skip'].includes(k) ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="${k === 'dots' ? 3.5 : 1.85}" stroke-linejoin="round" stroke-linecap="round"><path d="${icons[k]}"/></svg>`;
}
document.querySelectorAll('[data-icon]').forEach((x) => {
  x.insertAdjacentHTML('afterbegin', icon(x.dataset.icon));
  if (x.ariaLabel) x.title = x.ariaLabel;
});
const newClient = () => Math.random().toString(36).slice(2) + Date.now();
let client = newClient();
let flags = {},
  data = { tracks: [], jobs: [], queue: [], tv: null },
  byId = {},
  display = false,
  live = false,
  popupBack = null;
const macWindow = document.documentElement.classList.contains('mac-window');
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
window.EncoreSound?.setLevel(pref.get('effectsVolume',100));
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
  if ($('modelChoice')) $('modelChoice').value = key;
  if (save) pref.set('karaokeModel', key);
}
function modelSetting() {
  if (window.NaBisLibrary) return window.NaBisLibrary.modelSetting();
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
function notify(msg, duration = 4300) {
  const toast = $('toast');
  delete toast.dataset.lyricsNotice;
  toast.hidden = false;
  toast.textContent = msg;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (toast.hidden = true), duration);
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
        ? {signal}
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
// Only a server-generated summary is copied. Do not copy URLs or UI text.
function addDiagnostic(parent, line) {
  if (typeof line !== 'string' || !line.startsWith('NaBis ')) return;
  function element(tag, style, text) {
    const node = document.createElement(tag);
    node.className = style;
    if (text) node.textContent = text;
    return node;
  }
  const box = element('div', 'music-log');
  const copy = element('button', 'sub', tr('Скопировать лог'));
  copy.type = 'button';
  const details = element('details', 'music-log-view');
  const field = element('textarea', 'music-log-text');
  field.readOnly = true;
  field.rows = 5;
  field.setAttribute('aria-label', tr('Диагностика YouTube Music'));
  field.value = line;
  details.append(element('summary', '', tr('Показать лог')), field);
  copy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(line);
      copy.textContent = tr('Лог скопирован');
    } catch (_) {
      details.open = true;
      field.focus();
      field.select();
      copy.textContent = tr('Скопируй выделенный текст');
    }
  });
  box.append(copy, details);
  parent.append(box);
}

function preparationMessage(job) {
  let msg = job.msg;
  if (window.NaBisLibrary && job.state!=='error') {
    if (window.NaBisFinder && / · (YouTube Music|YouTube|SoundCloud)$/.test(msg))
      return tr('Получаю аудиодорожку');
    for (const label of Object.values(flags.separators || {})) {
      if (msg.includes(label)) return tr('Отделяю голос');
    }
  }
  return i18n.message(msg);
}
// A transfer reaching 100% only means this file has arrived. The song
// may still need vocals, lyrics and video, each with its own stage.
function downloadLabel(job) {
  const value = job.download_percent;
  return job.state === 'working' && !job.cancel && Number.isInteger(value) && value >= 0 && value <= 100
    ? tr('Скачивание') + '\u00a0' + value + '%' : '';
}
function jobMessage(j) {
  if (window.NaBisLibrary && j.state==='error' && !j.cancel) return window.NaBisLibrary.failure(j);
  const transfer = j.state === 'working' ? '<span data-download></span>' : '';
  return `<p class="${j.state === 'error' ? 'error' : ''}">${esc(preparationMessage(j))}${transfer}</p>` +
    (j.state==='error' && !j.cancel && j.youtube ? `<button class="sub" data-videos="${j.id}">${tr('Другие ролики')}</button>` : '') +
    (j.state==='error' && !j.cancel && flags.host && (j.youtube||j.music) ? `<button class="sub" data-act="recover" data-id="${j.id}">${tr('Выбрать свой файл')}</button>` : '');
}
// Local players and controllers each warn once per song in this session.
// A poll can arrive before the opening animation ends or autoplay is allowed.
const warnedLyrics = new Set();
function syncLyricsWarning() {
  const track = song || (data.tv && !display && byId[data.tv.id]);
  const toast = $('toast');
  if (toast.dataset?.lyricsNotice && toast.dataset.lyricsNotice !== track?.id) {
    toast.hidden = true;
    delete toast.dataset.lyricsNotice;
  }
  if (!track?.lyrics_recognized || !track.id || warnedLyrics.has(track.id)) return;
  if (song ? (player.hidden || audio.paused || !song.lines.length)
           : (!data.tv.playing || data.tv.loading || $('remoteToggle').disabled)) return;
  if (document.hidden || !$('shade').hidden || window.NaBisGuide?.active() ||
      document.body.classList.contains('encoreOpen') || window.NaBisRemotePrep?.presenting?.()) return;
  warnedLyrics.add(track.id);
  notify(tr('Текст распознан по вокалу. Возможны ошибки.'));
  toast.dataset.lyricsNotice = track.id;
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
  $('startQueue').hidden = window.NaBisSidebar ? !data.queue.length : !data.queue.some(id=>byId[id]);
  const visibleJobs = window.NaBisLibrary ? data.jobs.filter(j=>j.state!=='done'||j.saveError) : data.jobs;
  $('working').hidden = !visibleJobs.length;
  const expanded = new Map();
  if (window.NaBisLibrary && visibleJobs.some(j=>j.state==='error')) {
    for (const details of $('jobs').querySelectorAll('details[data-failure][open]'))
      expanded.set(details.dataset.failure,!!details.querySelector('.music-log-view[open]'));
  }
  const jobsChanged = setIf(
    'jobs',
    visibleJobs
      .map(
        (j) =>
          `<div class="row"><div class="stretch"><strong>${esc(j.title)} · ${esc(j.artist)}</strong>${jobMessage(j)}${j.state === 'done' ? keepButton(byId[j.id]) : ''}${['pending', 'working'].includes(j.state) ? `<div class="jobbar"><span style="width:${j.progress}%"></span></div>` : ''}</div>${j.state === 'done' ? `<button class="accent" data-act="play" data-id="${j.id}">${icon('play')}${tr('Спеть')}</button>` : j.state === 'working' ? j.progress + '%' : ''}${round('close', 'dismiss', tr('Отменить или скрыть'), j.id)}</div>`,
      )
      .join(''),
  );
  // Updating the number alone should not replace the list or steal focus
  // from a button while karaoke is playing in the background.
  visibleJobs.forEach((job, index) => {
    if (job.state !== 'working') return;
    const label = downloadLabel(job);
    const node = $('jobs').children[index].querySelector('[data-download]');
    const text = label ? ' · ' + label : '';
    if (node.textContent !== text) node.textContent = text;
  });
  if (jobsChanged) {
    visibleJobs.forEach((job, index) => {
      if (job.state!=='error') return;
      const row=$('jobs').children[index].querySelector('.stretch');
      const details=row.querySelector('details[data-failure]');
      if (flags.host && job.diagnostic) addDiagnostic(details || row,job.diagnostic);
      if (details && expanded.has(job.id)) {
        details.open=true;
        const log=details.querySelector('.music-log-view');
        if (log && expanded.get(job.id)) log.open=true;
      }
    });
  }
  setIf(
    'library',
    window.NaBisDesk?.libraryRows(saved) || saved
      .map(
        (s) =>
          `<div class="row track"><button class="disc" data-act="play" data-id="${s.id}" aria-label="${tr('Спеть')} ${esc(s.title)}">${icon('play')}</button>${name(s, [backingLabel(s), s.clip ? tr('Клип') : tr('Фон'), s.text ? '' : tr('Без текста')].filter(Boolean).join(' · '), s.temporary ? `<div class="retention">${tr('Не сохранена')} ${keepButton(s)}</div>` : '')}<time>${time(s.duration)}</time>${round('add', 'add', tr('В очередь'), s.id)}${round('dots', 'info', tr('Подробнее'), s.id)}</div>`,
      )
      .join('') ||
      empty(
        'disk',
        tr('Здесь будут готовые песни'),
        tr('Новые песни доступны до закрытия программы. Нажми «Сохранить», чтобы оставить песню на компьютере.'),
      ),
  );
  renderQueue();
  window.NaBisDesk?.sync();
  window.NaBisSidebar?.sync();
  const status = $('connectState');
  status.className = '';
  if (window.NaBisDesk) {
    status.textContent = '';
    $('network').classList.toggle('connected', Boolean(data.network));
    $('network').title = window.NaBisLibrary ? tr('Устройства') : data.network ? tr('Доступ в домашней сети включён') : tr('Подключить устройство');
  } else {
    status.textContent = data.network ? tr('Доступ в домашней сети включён') : tr('Локальное караоке');
  }
  window.NaBisLibrary?.sync();
  window.NaBisFinder?.sync();
  renderRemote();
  window.NaBisRemotePrep?.sync();
  syncLyricsWarning();
}
function renderQueue() {
  const rows = window.NaBisLibrary?.queueRows() ?? data.queue
    .map((id, i) => {
      const track = byId[id] || data.jobs.find(j=>j.id===id);
      const description = track
        ? (window.NaBisDesk?.tiles(track) || '') + name(track, backingLabel(track))
        : `<div class="stretch">${tr('Запись недоступна')}</div>`;
      return `<div class="row"><span class="number">${i + 1}</span>${description}${round('close', 'remove', tr('Убрать из очереди'), id, i)}</div>`;
    })
    .join('');
  const html = rows || empty('list', tr('Очередь пуста'), tr('Нажми «+» у готовой песни, чтобы она прозвучала следующей.'));
  // During a drag, polls may replace data.queue while the rows stay frozen.
  if (setIf('queue', html)) $('queue')._order = data.queue.slice();
}
const command = (op, id = '', value = null, extra = {}) =>
  api('control', { op, id, value, client, screen:data.tv?.screen, ...extra });
async function control(op, id = '', value = null, extra = {}) {
  await command(op, id, value, extra);
  await poll();
}
// Only the client that pressed Sing can auto-start a job. Background preparation
// never changes what is already playing, and an old result cannot steal the stage.
let preparation = null;
function returnFromPreparation() {
  if (!window.NaBisLibrary) return;
  minimize();
  window.NaBisLibrary.restoreOrigin();
}
function startLocalPreparation(id, track, fadeSound) {
  // A search opened over a song is the return destination for this request.
  window.NaBisLibrary?.rememberOrigin(window.NaBisSidebar?.open());
  if (song) stopSong(!!window.NaBisLibrary);
  connectDesktopSound();
  openPreparation(id,track,fadeSound);
}
function openPreparation(id, track, fadeSound) {
  if (!window.Encore) return;
  const item = {id, display, tv: Boolean(data.tv)};
  const leave = () => { if (preparation === item) preparation = null; };
  preparation = item;
  item.scene = window.Encore.begin({
    title: track.title, artist: track.artist, origin: track.origin, fadeSound,
    model: window.NaBisSidebar ? '' : track.ready ? tr('Готовый минус') : flags.separators?.[options.separator],
    onMinimize() {
      leave();
      returnFromPreparation();
      notify(tr('Подготовка продолжится в фоне. Когда песня будет готова, нажми «Спеть».'));
    },
    onCancel: guard(async () => { leave(); returnFromPreparation(); await control('dismiss', id); }),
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
    returnFromPreparation();
    return;
  }
  item.seen = true;
  if (job.state === 'error' || job.cancel) {
    preparation = null;
    if (!job.cancel && window.NaBisLibrary && window.Encore.fail(item.scene,job,returnFromPreparation,async () => {
      const next=await window.NaBisLibrary.retry(job.id);
      if (!next) return;
      // Returning while a large file is being uploaded leaves the retry
      // in the background. A newer session always owns the player.
      if (window.Encore.active(item.scene)) {
        if (!song && item.display===display && item.tv===Boolean(data.tv)) openPreparation(next.id,job);
        else {
          window.Encore.close(item.scene);
          returnFromPreparation();
        }
      }
      await poll();
    })) return;
    window.Encore.close(item.scene);
    returnFromPreparation();
    if (window.NaBisSidebar) window.NaBisSidebar.showJobs();
    else $('working').scrollIntoView({block:'nearest'});
    return;
  }
  window.Encore.progress(job.progress, preparationMessage(job), item.scene, downloadLabel(job));
  if (job.state !== 'done') return;
  preparation = null;
  if (item.display !== display || item.tv !== Boolean(data.tv)) {
    window.Encore.close(item.scene);
    returnFromPreparation();
    notify(tr('Песня готова. Выбери экран и нажми «Спеть».'));
    return;
  }
  try {
    await choose(item.id, item.scene);
  } catch (e) {
    window.Encore.close(item.scene);
    returnFromPreparation();
    notify(e.message);
  }
}
// Capture the actual press before a poll, menu dismissal or navigation moves
// the tile. Keyboard activation has no point, so use the button's centre.
function launchOrigin(button, event) {
  const box = button.getBoundingClientRect();
  if (!box.width || !box.height || !innerWidth || !innerHeight) return;
  const pointer = event?.detail > 0 || event?.pointerType;
  return {
    x:clamp((pointer ? event.clientX : box.left + box.width / 2) / innerWidth,0,1),
    y:clamp((pointer ? event.clientY : box.top + box.height / 2) / innerHeight,0,1),
    width:box.width, height:box.height,
  };
}
async function singResult(b, background = false, event) {
  const {id, trackTitle, artist} = b.dataset;
  if (b.disabled) return;
  if (!background && window.NaBisSidebar?.returnToSong(b.dataset)) return;
  b.disabled = true;
  let fadeSound;
  try {
    const auto = !!window.Encore && !background;
    // Start both sounds in the release gesture, before any server or 3D work.
    if (auto && !song && !data.tv) fadeSound = window.EncoreSound?.release();
    const origin = auto ? launchOrigin(b,event) : null;
    if (b.dataset.act === 'play') {
      const transition = {origin, fadeSound};
      fadeSound = null;
      return await choose(id, null, transition);
    }
    const body = {...options, id, save: $('keepTrack').checked,
      queue: auto ? false : background || options.queue};
    const job = await api('prepare', body);
    window.NaBisLibrary?.trackRequest(job.id,body);
    $('keepTrack').checked = false;
    if (auto) {
      startLocalPreparation(job.id,{title:trackTitle,artist,origin},fadeSound);
      fadeSound = null; // The scene owns the loop until departure or cancellation.
    } else if (!window.NaBisSidebar?.open()) {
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
let pollSession = {};
// One screen owns the playback order. Controllers see only its mode and
// whether Back is available, never the history of another screen or device.
function newNavigation(current) {
  const ids = current ? [current.id] : [];
  return {mode:'order', ids, at:ids.length - 1, played:new Set()};
}
function playbackState() {
  const nav = pollSession.navigation;
  return {mode:nav?.mode ?? 'order', hasPrevious:!pollSession.loading && historyTarget(-1) >= 0};
}
function setPlaybackMode(value) {
  const nav = pollSession.navigation;
  if (!nav || !['order','shuffle','repeat','stop'].includes(value) || nav.mode === value) return;
  nav.mode = value;
  nav.played.clear();
  if (value === 'shuffle' && song && !nav.pending) nav.played.add(song.id);
  window.NaBisRemote?.syncPlayback?.();
}
function historyTarget(step) {
  const nav = pollSession.navigation;
  if (!nav || !song) return -1;
  for (let i = nav.at + step; i >= 0 && i < nav.ids.length; i += step) {
    if (byId[nav.ids[i]]) return i;
  }
  return -1;
}
function confirmPlayback() {
  const nav = pollSession.navigation;
  if (!nav || nav.pending?.playback !== loadNo || !song || audio.paused) return;
  const {index} = nav.pending;
  nav.pending = null;
  if (index != null) nav.at = index;
  else {
    // A fresh selection after Back starts a new branch. Navigating the
    // existing branch never removes a second occurrence from the queue.
    nav.ids.splice(nav.at + 1, nav.ids.length, song.id);
    if (nav.ids.length > 100) nav.ids.shift();
    nav.at = nav.ids.length - 1;
  }
  if (nav.mode === 'shuffle') nav.played.add(song.id);
  window.NaBisRemote?.syncPlayback?.();
}
function shuffleLibrary(nav) {
  const songs = Object.keys(byId);
  let choices = songs.filter(id => !nav.played.has(id));
  if (!choices.length) {
    nav.played.clear();
    choices = songs.length > 1 ? songs.filter(id => id !== song?.id) : songs;
  }
  return choices[Math.floor(Math.random() * choices.length)];
}
function setDisplay(enabled, screen, keepSong = false) {
  if (pollSession.queueWait) cancelQueueWait();
  // A pending long poll from the old TV must not consume commands if
  // this page immediately joins again.
  if (display && !enabled) client = newClient();
  if (pollSession.pairing) {
    $('showPairing')?.remove();
    if ($('localPairing')) dismiss();
  }
  pollSession.loading?.controller.abort();
  display = enabled;
  if (window.NaBisLyrics) document.body.classList.toggle('lanDisplay', enabled);
  pollSession = {screen};
  if (window.NaBisSidebar) pollSession.navigation = newNavigation(keepSong && song);
  // Changing the role of the Mac already playing this song must not
  // recreate either audio source, change the playback number or unpause it.
  if (keepSong && song) enterPlayer();
  else stopSong();
  window.NaBisRemote?.syncPlayback?.();
}
async function poll(wait = false) {
  const session = pollSession;
  if (session.polling || !live) return;
  session.polling = true;
  try {
    const loading = (session.loading && session.loading.playback === loadNo && session.loading) ||
      (!song && session.queueWait);
    const result = await api('poll', {
      client,
      display,
      wait: wait === true && display && (!flags.host || !!window.NaBisSidebar),
      status: {
        id: loading?.id || song?.id || '',
        playback: loading?.playback ?? (song ? loadNo : null),
        loading: !!loading,
        ...(display && session.navigation && playbackState()),
        time: loading ? 0 : audio.currentTime || 0,
        playing: !loading && !audio.paused,
        lyrics: lyricsShift,
        video: videoShift,
        volume,
        vocal: vocalLevel,
      },
    });
    // Both desktop and browser can change roles while a reply is in flight.
    if (session !== pollSession || !live) return;
    session.failedPolls = 0;
    data = result;
    if (display && !data.display) {
      setDisplay(false);
      notify(tr('Экран отключён'));
    }
    render();
    if (display) {
      // Loading audio can take longer than the TV lease. Keep polling while
      // running commands in delivery order, including across poll batches.
      const enqueue = (run) => {
        session.commands = (session.commands || Promise.resolve()).then(guard(() => {
          if (session === pollSession) return run();
        }));
      };
      if (preparation) enqueue(followPreparation);
      for (const event of result.events) {
        // A stop for this load must be able to interrupt the pending download.
        // receive checks both the TV connection and the playback number.
        if (event.op === 'stop' && (session.loading || session.queueWait)) guard(receive)(event);
        else enqueue(() => receive(event));
      }
      // Give a stop, new selection or screen change priority over a job
      // completing in the same response. Never hold a command waiting for it.
      if (session.queueWait) enqueue(followQueueWait);
    } else {
      await followPreparation();
      if (session.queueWait) guard(followQueueWait)();
    }
    return result.waited;
  } catch (e) {
    if (session !== pollSession) return;
    // When sharing stops the listener closes too, so an old controller
    // may never see a 401. Allow transient Wi-Fi drops before leaving it.
    if (live && window.NaBisRemote && !flags.host && !display && data.tv &&
        !song && !loadingPair && (session.failedPolls = (session.failedPolls || 0) + 1) >= 5) {
      showGate();
      notify(e.message);
      return;
    }
    $('connectState').className = 'error';
    $('connectState').textContent = e.message;
    console.warn(e);
  } finally {
    session.polling = false;
  }
}
function showGate() {
  if (pollSession.queueWait) cancelQueueWait();
  window.NaBisRemotePrep?.close();
  window.NaBisRemote?.reset();
  window.Encore?.close();
  preparation = null;
  live = false;
  $('gate').hidden = false;
  main.hidden = $('controls').hidden = true;
  if (song || display || loadingPair) {
    setDisplay(false);
  } else {
    ++loadNo; // Invalidate any track metadata still in flight.
    delete pollSession.navigation;
  }
  window.NaBisSidebar?.resetGuest?.();
  dismiss();
}
function updateCardTitle() {
  $('cardTitle').innerHTML = flags.host ? `${tr('Своя')}<br>${tr('запись')}` : `${tr('Экран')}<br>${tr('караоке')}`;
}
async function boot() {
  flags = await api('init');
  $('network').hidden = $('upload').hidden = !flags.host;
  $('guestTV').hidden = flags.host || !!window.NaBisSidebar;
  updateCardTitle();
  if (!flags.access) {
    showGate();
    return;
  }
  $('controls').hidden = main.hidden = false;
  $('gate').hidden = true;
  if (!window.NaBisSidebar) {
    $('source').innerHTML = Object.entries(flags.services)
      .map(([k, n]) => `<option value="${k}">${esc(tr(n))}</option>`)
      .join('');
    const service = pref.get('service', flags.separators && flags.services.yt ? 'yt' : 'auto');
    if (flags.services[service]) $('source').value = service;
  }
  if (flags.separators) {
    if (!pref.get('opts', null)) {
      // Keep the selected recording and use its own separated vocal for timing.
      Object.assign(options, {studio:false, minus:false, fallback:false, video:false});
    }
    const choice = $('modelChoice');
    if (window.NaBisSidebar) choice?.parentNode.remove();
    else {
      choice.parentNode.hidden = false;
      choice.innerHTML = modelOptions();
      choice.onchange = () => setModel(choice.value);
    }
    const key = pref.get('karaokeModel', flags.defaultSeparator);
    setModel(Object.hasOwn(flags.separators, key) ? key : flags.defaultSeparator, false);
  }
  // Always use automatic source matching in Sidebar, including LAN clients
  // with preferences from earlier builds. A pasted video keeps its own audio.
  if (window.NaBisSidebar) Object.assign(options, {fallback:true, studio:false});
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
click('options', function showOptions() {
  const present = window.NaBisSidebar?.settingsPage || modal;
  present(
    window.NaBisDesk ? tr('Настройки') : tr('Поиск и подготовка'),
    window.NaBisLibrary?.settingsContent() ?? `<div class="stack" id="opts">
 <label><span>${tr('Язык интерфейса')}</span><select name="uiLanguage">${i18n.options()}</select></label>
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
  const effects = $('effectsVolume');
  if (effects && window.EncoreSound) {
    effects.oninput = () => {
      window.EncoreSound.setLevel(effects.valueAsNumber);
      const level = window.EncoreSound.level;
      slider(effects,level);
      $('effectsPercent').textContent = level + '%';
      effects.setAttribute('aria-valuetext',level + '%');
      pref.set('effectsVolume',level);
    };
  }
  $('opts').onchange = ({target}) => {
    const {name, value, checked} = target;
    switch (name) {
      case 'uiLanguage': {
        // Even reselecting the current locale cancels an earlier pending fetch.
        const scroll = window.NaBisSidebar ? $('preferences') : $('popup');
        const top = scroll.scrollTop;
        const refresh = () => {
          // A slow LAN reply must never reopen a closed settings view.
          if (target.isConnected === false || value !== i18n.selection) return;
          showOptions();
          scroll.scrollTop = top;
          $('opts').querySelector('[name=uiLanguage]').focus({preventScroll:true});
        };
        const pending = i18n.set(value);
        if (pending) return pending.then(refresh, () => {
          if (target.isConnected && target.value === value) {
            target.value = i18n.selection;
            notify(tr('Не удалось получить ответ от программы.'));
          }
        });
        refresh();
        return;
      }
      case 'presentation': return window.NaBisDesk?.setPresentation(value);
      case 'karaokeModel': setModel(value); window.NaBisLibrary?.modelHint(); return;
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
  if (window.NaBisLibrary) uploadRecording(null,true);
  else $('upload').click();
  const fields = $('files').elements;
  fields.artist.value = artist || '';
  fields.title.value = title || '';
  // Start with just the selected file. Network lookups remain opt-in for recovery.
  fields.online.checked = false;
  fields.audio.focus();
}
click('upload', () => uploadRecording());
function uploadRecording(dropped,recovery=false) {
  const aud = '.wav,.flac,.mp3,.ogg,.m4a,.mp4,.webm,.aac,.aiff,.opus';
  modal(
    tr('Свой трек'),
    window.NaBisLibrary?.fileForm(aud) ?? `<form class="stack" id="files">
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
 <small>${flags.modelsIncluded ? tr('До 12 минут и 650 МБ в сумме. Для готового минуса без голоса нужен LRC.') : tr('До 12 минут и 650 МБ в сумме. Для готового минуса без голоса нужен LRC. Если отключить поиск, модели всё равно могут потребовать разовой загрузки.')}</small>
 <button class="accent">${tr('Подготовить')}</button></form>`,
  );
  window.NaBisLibrary?.selectFile(dropped,recovery);
  $('files').onsubmit = guard(async (e) => {
    e.preventDefault();
    const form = e.target,
      b = form.querySelector('button');
    b.disabled = true;
    b.textContent = tr('Загружаю…');
    try {
      const payload = new FormData(form);
      window.NaBisLibrary?.fileNames(payload);
      if (window.NaBisSidebar) {
        payload.set('findVideo', options.video ? 'on' : 'off');
        payload.set('findMinus', options.minus ? 'on' : 'off');
      }
      if (options.separator) payload.set('separator', options.separator);
      let job;
      try {
        job = await api('upload', payload);
      } catch (error) {
        if (!window.NaBisLibrary || !error.sourceMessage || !form.isConnected) throw error;
        const notice=form.querySelector('.failureInline');
        notice.hidden=false;
        notice.innerHTML=window.NaBisLibrary.failure({submission:true,msg:error.sourceMessage},'submit');
        notice.scrollIntoView({block:'nearest'});
        return;
      }
      window.NaBisLibrary?.trackRequest(job.id,payload);
      const automatic = window.Encore && form.isConnected && !payload.has('queue') && !song && !display && !data.tv;
      if (form.isConnected) dismiss();
      if (automatic) window.NaBisLibrary?.rememberOrigin();
      if (automatic) openPreparation(job.id, {
        title: job.title || payload.get('title') || payload.get('audio')?.name,
        artist: job.artist || payload.get('artist') || tr('Свой файл'),
        ready: payload.has('ready'),
      });
      await poll();
      if (!automatic) notify(tr('Трек добавлен в обработку'));
    } finally {
      b.disabled = false;
      b.textContent = form.querySelector('.failureInline:not([hidden])') ? tr('Попробовать ещё раз') : tr('Подготовить');
    }
  });
}
click('help', () => window.NaBisGuide ? window.NaBisGuide.start() :
  modal(
    tr('Как петь'),
    `<p>${tr('1. Введи название, имя исполнителя или несколько слов подряд. Для обычного YouTube выбери «YouTube» под поиском или вставь ссылку на один ролик. Выбери подсказку или нажми «Найти». Режим «Все источники» проверяет доступные сервисы. Сверь исполнителя, источник и длительность. Если песня уже есть в «Моих песнях», можно петь сразу.')}</p>
<p>${tr('В строку поиска можно вставить прямую ссылку на трек из Apple Music или Spotify либо на клип из VK Видео, RUTUBE или YouTube. Для караоке программа отдельно подберёт доступную студийную запись.')}</p>
<p>${tr('2. Нажми «Спеть» для подготовки и перехода к караоке. Пока программа открыта, песню можно повторять. Чтобы оставить её на следующий раз, отметь «Сохранить после подготовки» или нажми «Сохранить» у готовой песни.')}</p>
<p>${window.NaBisSidebar ? tr('3. Нажми на песню, чтобы открыть караоке. Нажми правой кнопкой мыши или на «…», чтобы открыть действия с песней. Кнопка «+» добавляет песню в очередь.') : tr('3. Нажми ▶ у готового трека. В плеере можно сдвигать отдельно текст и видео. Кнопка «+» добавляет трек в очередь.')}</p>
<p>${i18n.format('4. На компьютере открой «{0}» и включи доступ. На телевизоре открой показанный адрес, введи код и нажми «{1}».', tr('Подключить устройство'), tr('Использовать как экран караоке'))}</p>
<p>${tr('Используй музыку и видео, на обработку которых у тебя есть разрешение. В плеере добавь голос ползунком «Вокал» или оставь только минус. Настройки звука и модель можно поменять в параметрах.')}</p>`,
  ),
);

async function copyAddress() {
  const address = $('lanAddress');
  const button = $('copyAddress');
  try {
    await navigator.clipboard.writeText(address.textContent);
  } catch {
    // Older webviews may only support copying a selection on a user gesture.
    if (!address.isConnected) return;
    const selection = window.getSelection();
    selection.selectAllChildren(address);
    let copied = false;
    try {
      copied = document.execCommand?.('copy');
    } catch {
      // Leave the address selected if this webview also blocks legacy copy.
    }
    if (!copied) return notify(tr('Скопируй выделенный адрес вручную.'));
    selection.removeAllRanges();
  }
  if (!button.isConnected) return;
  button.innerHTML = icon('check');
  clearTimeout(button.resetIcon);
  button.resetIcon = setTimeout(() => { button.innerHTML = icon('copy'); }, 1500);
}

function pairPicture(here) {
  return `<svg class="pairPicture" viewBox="0 0 94 68" aria-hidden="true">
    <ellipse cx="46" cy="33" rx="43" ry="31" fill="var(--selected)"/>
    <g fill="var(--surface)" stroke="var(--ink)" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
      <path d="${here?'M11 45h56l7 6H5Z':'M33 44v7m15-7v7M23 52h34'}"/>
      <rect x="10" y="12" width="60" height="33" rx="4"/>
      <rect x="14" y="16" width="52" height="24" rx="2" fill="var(--selected)" stroke="none"/>
      <path d="M22 26h21m5 0h8M27 32h7m4 0h12" stroke="var(--mark)" stroke-width="3"/>
      ${here ? `<g transform="rotate(8 74 40)"><rect x="64" y="24" width="21" height="37" rx="4"/>
        <path d="M72 28h5m-4 29h3"/><circle cx="74.5" cy="42" r="7" stroke="none" fill="#ffa387"/>
        <path d="m73 39 5 3-5 3Z" fill="#261b20" stroke="none"/></g>`
        : `<rect x="53" y="32" width="32" height="21" rx="2"/><path d="M49 54h40l-3 3H52Z"/><path d="M60 41h18m-15 5h11" stroke="var(--mark)"/>`}
    </g></svg>`;
}
const pairBack = () => `<button type="button" class="sub" id="pairBack">${icon('down')}${tr('Выбор экрана')}</button>`;
const unshareButton = () => `<button type="button" class="sub" id="unshare">${tr('Отключить доступ')}</button>`;

function bindUnshare() {
  const button = $('unshare');
  click('unshare', async () => {
    if (!button.isConnected || button.disabled) return;
    button.disabled = true;
    const session = pollSession;
    try {
      await api('network', { action: 'stop' });
      data.network = false;
      if (button.isConnected) dismiss();
      // Stopping access also releases the screen on the server. A second
      // "leave" would target an empty room or a newly connected screen.
      if (session === pollSession && session.pairing) {
        setDisplay(false, undefined, true);
        data.tv = null;
        data.display = false;
      }
      await pollLoop();
    } finally { button.disabled = false; }
  });
}

function showPairing(room, here) {
  const copyLabel = tr('Скопировать адрес и порт');
  const title = here || data.tv ? tr('Подключи пульт') : tr('На другом устройстве');
  const caption = here ? tr('Выбирай песни и управляй ими с телефона или другого компьютера. Звук и слова останутся здесь.')
    : data.tv ? tr('Управляй воспроизведением на экране караоке с телефона.')
    : tr('Открой караоке на телевизоре, телефоне или другом компьютере.');
  modal(title,
    `<div class="pairing pairRoom" id="${here?'localPairing':'guestPairing'}">
      <div class="pairBar">${pairBack()}<small class="pairWifi">${icon('wifi')}${tr('Доступ в домашней сети включён')}</small></div>
      <p>${caption}</p>
      <div class="pairJoin">
        <img src="/api/qr?t=${Date.now()}" width="166" height="166" alt="${tr('QR для входа')}">
        <div class="pairSteps">
          <p><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round"><rect x="5" y="2" width="14" height="20" rx="3"/><path d="M11 18h2"/></svg>${tr('Наведи камеру на QR-код и открой ссылку.')}</p>
          <p>${icon('tv')}${tr('Открой адрес в браузере и введи код.')}</p>
          <div class="lanAddressRow"><strong id="lanAddress" dir="ltr">${esc(room.url)}</strong>
            <button type="button" class="round dim" id="copyAddress" title="${copyLabel}" aria-label="${copyLabel}">${icon('copy')}</button>
          </div><div class="pairPin">${tr('Код входа')}<b dir="ltr" class="code">${esc(room.pin)}</b></div>
        </div>
      </div>
      ${here || data.tv ? '' : `<p>${i18n.format('На телевизоре нажми «{0}». Телефон станет пультом. При отключении доступа все устройства выйдут из комнаты.', tr('Использовать как экран караоке'))}</p>`}
      ${unshareButton()}
    </div>`);
  click('pairBack', async () => {
    dismiss();
    if (here && display) await leaveDisplay(true);
    window.NaBisLibrary.devices();
  });
  click('copyAddress', copyAddress);
  bindUnshare();
}

async function setupPairing(here, trigger) {
  if (!flags.host || !trigger.isConnected || trigger.disabled) return;
  trigger.disabled = true;
  let room;
  try {
    room = await api('network', {action:'status'});
  } finally { trigger.disabled = false; }
  if (!trigger.isConnected) return;
  data.network = !!room.url;
  if (!here && room.url) return showPairing(room, false);
  const title = here ? tr('На этом компьютере') : tr('На другом устройстве');
  const description = here ? tr('Музыка и слова будут здесь. Управляй с телефона или другого компьютера.')
    : tr('Открой караоке на телевизоре, телефоне или другом компьютере.');
  const start = here ? room.url ? tr('Открыть караоке') : tr('Включить доступ и открыть караоке') : tr('Включить доступ');
  modal(tr('Устройства'), `<div class="pairing">
    ${pairBack()}<div class="pairChoice">${pairPicture(here)}<span><b>${title}</b><small>${description}</small></span></div>
    ${room.available ? `<p>${tr('Подключай только доверенные устройства. В локальной сети используется HTTP. Гостям доступны песни, поиск и управление очередью.')}</p>
      <button type="button" class="accent" id="startSharing">${icon('wifi')}${start}</button>`
      : `<p>${tr('Не нашёл локальный адрес. Подключи компьютер к домашней сети и открой это окно снова.')}</p>`}
    ${room.url ? unshareButton() : ''}
  </div>`);
  click('pairBack', () => window.NaBisLibrary.devices());
  if (room.url) bindUnshare();
  if (!room.available) return;
  const button = $('startSharing');
  click('startSharing', async () => {
    if (!button.isConnected || button.disabled) return;
    button.disabled = true;
    try {
      if (here) return await joinDisplay({button, active:!!room.url});
      const current = await api('network', {action:'start'});
      data.network = !!current.url;
      if (button.isConnected && current.url) showPairing(current, false);
    } finally { button.disabled = false; }
  });
}

async function network(action = 'status') {
  const r = await api('network', { action });
  if (r.url) {
    const copyLabel = tr('Скопировать адрес и порт');
    modal(
      tr('Подключить устройство'),
      `<p>${tr('Открой адрес на телевизоре или отсканируй код телефоном в той же сети Wi-Fi.')}</p><img src="/api/qr?t=${Date.now()}" alt="${tr('QR для входа')}">
  <div class="lanAddressRow"><h3 id="lanAddress" dir="ltr">${esc(r.url)}</h3>
    <button class="round dim" id="copyAddress" title="${copyLabel}" aria-label="${copyLabel}">${icon('copy')}</button>
  </div><div class="code" dir="ltr">${esc(r.pin)}</div>
  <p>${i18n.format('На телевизоре нажми «{0}». Телефон станет пультом. При отключении доступа все устройства выйдут из комнаты.', tr('Использовать как экран караоке'))}</p>
  <button id="unshare">${tr('Отключить доступ')}</button>`,
    );
    click('copyAddress', copyAddress);
    click('unshare', async () => {
      await api('network', { action: 'stop' });
      dismiss();
      await poll();
    });
  } else {
    modal(
      tr('Домашняя сеть'),
      r.available
        ? `<p>${tr('Подключиться можно по QR-коду или шестизначному коду.')}</p>
  <p>${tr('Подключай только доверенные устройства. В локальной сети используется HTTP. Гостям доступны песни, поиск и управление очередью.')}</p>
  <button class="accent" id="startSharing">${tr('Включить доступ')}</button>`
        : `<p>${tr('Не нашёл локальный адрес. Подключи компьютер к домашней сети и открой это окно снова.')}</p>`,
    );
    if (r.available) click('startSharing', () => network('start'));
  }
}
click('network', () => window.NaBisLibrary ? window.NaBisLibrary.devices() : network());
let infoRequest = 0;
async function info(id, action) {
  const request = ++infoRequest;
  const t = await api('track/' + id).catch(error => {
    if (request === infoRequest) throw error;
  });
  if (request !== infoRequest) return;
  modal(
    t.title,
    `<h3>${esc(t.artist)}</h3><p>${esc(tr(t.source))} · ${time(t.duration)}<br>${esc(i18n.message(t.audio))}<br>${t.video.length ? tr('Клип без звука') : tr('Динамический фон')}</p>
 ${t.separator && !t.audio.includes(t.separator) ? `<p>${tr('Модель выделения вокала ·')} ` + esc(t.separator) + '</p>' : ''}
 <p>${tr('Текст и время —')} ${esc(i18n.message(t.timing)).replace(/^lrc\.red/, '<a href="https://lrc.red/" target="_blank" rel="noopener noreferrer">lrc.red</a>')}</p>
 ${t.uploader ? `<p>${tr('Публикация ·')} ` + esc(t.uploader) + '</p>' : ''}
 ${t.vocal ? `<p>${tr('В плеере можно добавить голос ползунком «Вокал». Начальная громкость — 0%.')}</p>` : `<p>${tr('Отдельного вокала нет. Для его регулировки подготовь песню заново из записи с голосом.')}</p>`}
 ${t.temporary ? `<p>${tr('Песня доступна до закрытия программы.')}</p><button class="accent" id="saveInInfo">${tr('Сохранить песню')}</button>` : ''}
 ${t.notes.map((n) => `<p>${esc(i18n.message(window.NaBisSidebar ? n.replace(' Задержку видео можно настроить в плеере.', '') : n))}</p>`).join('')}
 ${t.lines.length ? `<a class="btn" href="/media/${id}/words.lrc" download>${tr('Сохранить текст LRC')}</a>` : ''}
 ${flags.host && t.vocal && t.lines.length ? `<button id="syncWords">${tr('Сверить с вокалом')}</button>` : ''}
 ${flags.host ? `<button id="editText">${tr('Изменить текст и время')}</button><button class="danger" id="delete">${tr('Удалить песню')}</button>` : ''}`,
  );
  if (t.temporary)
    click('saveInInfo', async () => {
      const button = $('saveInInfo');
      await saveTrack(t.id);
      if (button.isConnected) dismiss();
    });
  if (!flags.host) return;
  function editWords({ text, revision, changed: preview, sync_base, syllables, performance }) {
    modal(
      preview ? tr('Сверка с вокалом') : tr('Текст и время'),
      `<p>${preview ? tr('Метки уточнены по отдельной дорожке голоса. Нажми «Сохранить», чтобы применить их, или закрой окно, чтобы оставить прежние.') : tr('Измени только время в квадратных скобках, чтобы сдвинуть всю строку. Если меняешь и угловые метки, время слов задают они. Можно вставить свой LRC целиком.')}</p>
  <textarea id="words" spellcheck="false" aria-label="${tr('Метки LRC')}" placeholder="${tr('[00:01.00]Первая строка')}"></textarea>
  <button id="saveWords" class="accent">${tr('Сохранить')}</button>`,
    );
    const words = $('words'), button = $('saveWords');
    words.value = text;
    click('saveWords', async () => {
      if (!button.isConnected || button.disabled) return;
      const value = words.value;
      const payload = { id, text: value, revision };
      if (preview && sync_base && value === text) {
        payload.sync_base = sync_base;
        payload.syllables = syllables;
        if (performance) payload.performance = performance;
      }
      button.disabled = words.readOnly = true;
      try {
        const revised = await api('lyrics', payload);
        window.NaBisFinder?.lyricsChanged();
        // A dismissed editor may already have been replaced, even for
        // the same song. Only the submitting form owns this response.
        if (!button.isConnected || words.value !== value) return;
        if (song?.id === id) {
          song = revised;
          lineIndex = -1;
        }
        dismiss();
        notify(revised.temporary ? tr('Текст обновлён до закрытия программы') : tr('Текст сохранён'));
        await poll();
      } catch (error) {
        if (button.isConnected) throw error;
      } finally {
        button.disabled = words.readOnly = false;
      }
    });
  }
  let pending;
  async function loadWords(sync) {
    const button = $(sync ? 'syncWords' : 'editText');
    pending = button;
    button.disabled = true;
    if (sync) button.textContent = tr('Сверяю слова с вокалом…');
    try {
      const result = sync ? await api('lyrics-sync', { id }) : await api('lyrics/' + id);
      if (!button.isConnected || pending !== button) return;
      if (!sync || result.changed) editWords(result);
      else notify(tr('Уверенных поправок нет. Метки остались прежними.'));
    } catch (error) {
      if (button.isConnected && pending === button) throw error;
    } finally {
      button.disabled = false;
      if (sync) button.textContent = tr('Сверить с вокалом');
    }
  }
  click('editText', () => loadWords(false));
  if ($('syncWords')) click('syncWords', () => loadWords(true));
  click('delete', () => {
    modal(
      tr('Удалить песню?'),
      `<p>${tr('Минус, клип и текст «')}${esc(t.title)}${tr('» будут удалены из караоке. Исходный файл останется на месте.')}</p><button class="danger" id="confirmDelete">${tr('Удалить')}</button>`,
    );
    click('confirmDelete', async () => {
      const button = $('confirmDelete');
      if (song?.id === id) stopSong();
      await control('delete', id);
      if (button.isConnected) dismiss();
    });
  });
  if (['syncWords','editText','delete','saveInInfo'].includes(action)) $(action)?.click();
}
main.addEventListener('click', guard(handleTrackAction));
// A first tap on a remote mirrors the scene without opening an audio device.
main.addEventListener('pointerdown', e => {
  if (window.NaBisLyrics && !song && (!data.tv || window.NaBisRemotePrep?.idleScreen()) && e.button === 0 &&
      e.target.closest('.track,[data-act="play"]') && !e.target.closest('button:not([data-act="play"],[data-act="prepare"])'))
    window.Encore?.prime?.();
}, {passive:true});
async function handleTrackAction(e) {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const { act, id, i } = b.dataset;
    if (window.NaBisFinder && b.closest('#matches') && ['prepare','enqueue','add','remove'].includes(act))
      return window.NaBisFinder.action(b,act==='prepare' ? launchOrigin(b,e) : undefined);
    if (act === 'save') return saveTrack(id);
    if (act === 'play') {
      if (window.Encore && b.matches('.accent, .coverPlay')) return singResult(b,false,e);
      if (!window.NaBisSidebar?.returnToSong(b.dataset))
        return choose(id,null,{origin:launchOrigin(b,e)});
      return;
    }
    if (act === 'info') return window.NaBisLibrary ? window.NaBisLibrary.menu(id,b,e) : info(id);
    if (act === 'front' || act === 'remove') {
      const queue = $('queue');
      if (!queue.contains(b)) return;
      if (act === 'front') return window.NaBisLibrary.move(id,+i,0);
      return control('remove', id, null, { index: +i, order: queue._order });
    }
    if (act === 'retry' && window.NaBisLibrary) {
      b.disabled=true;
      try {
        if (await window.NaBisLibrary.retry(id)) await poll();
      } finally { b.disabled=false; }
      return;
    }
    if (act === 'recover') {
      const job = data.jobs.find((x) => x.id === id);
      if (job) useLocalRecording(job);
      return;
    }
    if (act === 'prepare' || act === 'enqueue') return singResult(b, act === 'enqueue',e);
    await control(act, id, null, { index: +i });
    if (act === 'add') notify(tr('Добавлено в очередь'));
}
click('guestTV', () => $('display').click());
click('startQueue', () => (data.tv && !display ? remoteAction('skip', data.tv, 'queue') : advance('queue')));
click('remoteToggle', () => remoteAction('toggle', data.tv, !data.tv?.playing));
click('remoteNext', () => remoteAction('skip'));
click('remoteSettings', () => settings(true));
const remoteSeek = $('remoteSeek');
function samePlayback(target) {
  return target && data.tv && target.screen === data.tv.screen &&
    target.id === data.tv.id && target.playback === data.tv.playback;
}
function remoteAction(op, target = data.tv, value = null) {
  if (!samePlayback(target) || (data.tv.loading && op !== 'stop')) return;
  return command(op, target.id || '', value, {screen:target.screen, playback:target.playback ?? null});
}
function remoteRange(input, read, commit, output, onDraw) {
  let gesture;
  function draw(value) {
    slider(input, value);
    if (output) output.textContent = Math.round(value) + '%';
    onDraw?.(+value,!!gesture?.target);
  }
  const sync = () => {
    // Keep rejecting a stale release even if disabling the range lost pointerup.
    if (gesture && !samePlayback(gesture.target)) gesture.target = null;
    if (!gesture?.target) draw(read());
  };
  // Capture before the first movement. A poll can replace data.tv mid-drag.
  input.onpointerdown = () => { gesture = {target:data.tv, start:input.value}; };
  input.oninput = () => {
    gesture ??= {target:data.tv}; // keyboard and older touch controls
    draw(input.value);
  };
  const cancel = () => { gesture = null; sync(); };
  input.onpointercancel = input.ontouchcancel = cancel;
  input.onpointerup = input.onlostpointercapture = input.ontouchend = input.onblur = () => {
    // Let change run first. Returning to the starting value may omit it.
    const active = gesture;
    if (active) setTimeout(() => { if (gesture === active) cancel(); }, 0);
  };
  input.onchange = guard(() => {
    const active = gesture;
    gesture = null;
    if (!samePlayback(active?.target) || active.start === input.value || input.isConnected === false)
      return sync();
    return commit(active.target, +input.value);
  });
  return sync;
}
const syncRemoteSeek = remoteRange(remoteSeek, () => {
  const track = byId[data.tv?.id];
  return track ? (1000 * data.tv.time) / track.duration : 0;
}, (target, value) => {
  if (target.id) return remoteAction('seek', target, value / 1000);
});
let refreshRemotePanel;
function renderRemote() {
  const devices = $('manageScreen') || $('disconnect');
  if (devices && devices.screen !== data.tv?.screen) dismiss();
  $('startQueue').disabled = !!data.tv?.loading;
  if (window.NaBisRemote) return window.NaBisRemote.sync();
  const panel = $('remoteVol');
  if (!$('remote').hidden && !data.tv) syncRemoteSeek();
  $('remote').hidden = !data.tv || display;
  if ($('remote').hidden) {
    if (panel) dismiss();
    refreshRemotePanel = null;
    return;
  }
  const cur = byId[data.tv.id];
  $('remoteTitle').textContent = cur ? cur.title + ' · ' + cur.artist : tr('Экран ТВ подключён');
  $('remoteTime').textContent = data.tv.loading ? tr('Загрузка песни…') : cur
    ? time(data.tv.time) + ' / ' + time(cur.duration)
    : tr('Выбери песню для телевизора');
  setIf('remoteToggle', icon(data.tv.playing ? 'pause' : 'play'));
  $('remoteToggle').disabled = $('remoteNext').disabled = !!data.tv.loading;
  remoteSeek.disabled = !cur || !!data.tv.loading;
  syncRemoteSeek();
  if (panel) refreshRemotePanel();
  else refreshRemotePanel = null;
}
let song = null,
  lineIndex = -1,
  spans = [],
  widths = [],
  totalWidth = 0,
  lyricsShift = 0,
  videoShift = 0,
  visual = false;
let previousVolume = pref.get('lastVolume', 0.85);
let hudTimer,
  loadNo = 0,
  clipSync = 0,
  volume = pref.get('volume', 0.9);
audio.volume = volume;
if (!volume) $('mute').innerHTML = icon('mute');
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
let mixTimer, streamedLevel=0;
function clearVocal() {
  clearTimeout(mixTimer);
  streamedLevel=0;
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
  const audible = vocalLevel > 0;
  clearVocal();
  $('vocalControl').hidden = !song?.vocal;
  if (audible) notify(tr('Не получилось включить вокал. Минус продолжает играть.'));
}
// Last resort if a legacy player cannot sustain a paced response or loses
// its control channel. Coalesce changes before replacing the static mix.
function requestMix() {
  clearTimeout(mixTimer);
  const level = Math.round(vocalLevel * 100);
  if (level === streamedLevel) return;
  const ver = loadNo;
  mixTimer = setTimeout(() => {
    if (ver !== loadNo || !song || audio !== nativeAudio) return;
    replaceMix(level, ver);
  }, 80);
}
function replaceMix(level, ver, at=nativeAudio.currentTime, playing=!nativeAudio.paused) {
  streamedLevel = level;
  const root = '/media/' + song.id;
  nativeAudio.src = root + (level ? '/mix/' + level + '.wav' : '/music.mp3');
  nativeAudio.load();
  nativeAudio.currentTime = at;
  if (playing) nativeAudio.play().catch(e => {
    if (ver === loadNo && e.name !== 'AbortError') $('resume').hidden = false;
  });
}
nativeAudio.addEventListener('error', () => {
  if (audio !== nativeAudio || !streamedLevel || !song) return;
  replaceMix(0, loadNo);
  setVocal(0);
  notify(tr('Не получилось включить вокал. Минус продолжает играть.'));
});
nativeAudio.addEventListener('nabis-buffer-error', () => {
  if ((audio.rolling || audio.liveMix) && song) $('resume').hidden = false;
});
function syncVocal() {
  if (audio.paired || !window.NaBisDesktop) return;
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
  voice.muted = !vocalLevel || audio.muted || volume === 0;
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
  else if (!window.NaBisDesktop) requestMix();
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
audio.addEventListener('playing', confirmPlayback);
audio.addEventListener('timeupdate', syncVocal);
audio.addEventListener('seeked', syncVocal);
audio.addEventListener('volumechange', syncVocal);
const active = () => !player.hidden;
function showHUD() {
  player.classList.remove('quiet');
  clearTimeout(hudTimer);
  if (active() && !audio.paused && $('shade').hidden) {
    hudTimer = setTimeout(() => {
      if (window.NaBisSidebar?.keepVisible()) return;
      if (!audio.paused && $('shade').hidden) player.classList.add('quiet');
    }, 2700);
  }
}
// Only the shared display keeps the compact song credit and time when its
// controls fade. The controller has its own clock, never used for singing.
function displayCredit() {
  $('displayCredit')?.remove();
  if (!display || !song || !window.NaBisDesk?.remoteArt) return;
  player.insertAdjacentHTML('beforeend', `<div id="displayCredit" aria-hidden="true">
    <div class="screenSong">${window.NaBisDesk.remoteArt(song)}
      <div><strong dir="auto">${esc(song.title)}</strong><small dir="auto">${esc(song.artist)}</small></div>
    </div>
    <div class="screenTime" dir="ltr"><time id="displayTime">${time(audio.currentTime)}</time> / ${time(song.duration)}</div>
  </div>`);
}
function enterPlayer() {
  if (display && song && $('localPairing')) dismiss();
  displayCredit();
  player.hidden = false;
  window.NaBisSidebar?.enter();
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
    $('now').textContent = flags.host && window.NaBisLibrary ? tr('На этом компьютере') : tr('Экран ТВ');
    $('by').textContent = '';
    $('stop').hidden = true;
  } else $('stop').hidden = false;
}
function minimize(keepFullscreen = false) {
  if (display) return;
  window.NaBisSidebar?.leave();
  // The audio clock keeps running. syncClip catches up on the first visible frame.
  if (window.NaBisSidebar && song?.video.length) {
    film.pause();
    clipSync = 0;
  }
  player.hidden = true;
  $('mini').hidden = !song;
  document.body.classList.remove('playing');
  if (keepFullscreen !== true && document.fullscreenElement) document.exitFullscreen().catch(() => {});
}
function stopSong(keepStage = false) {
  if (pollSession.queueWait) cancelQueueWait();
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
  window.NaBisLibrary?.markCurrent();
  if (keepStage === true) return;
  if (display) enterPlayer();
  else {
    minimize();
    window.NaBisLibrary?.restoreOrigin();
  }
}
let advancing = false;
function cancelQueueWait() {
  const item = pollSession.queueWait;
  delete pollSession.queueWait;
  if (item?.scene != null) window.Encore.close(item.scene);
}
function waitForQueueJob(result) {
  const item = pollSession.queueWait = {id:result.waiting, token:result.token, playback:loadNo};
  if (song && !audio.paused) audio.pause();
  const job = data.jobs.find(j => j.id === item.id);
  if (byId[item.id]) return; // It finished while the reply was in flight.
  preparation = null;
  const fadeSound = display && flags.host ? window.EncoreSound?.release() : undefined;
  item.scene = window.Encore.begin({
    title:job?.title, artist:job?.artist, model:'', silent:!fadeSound, fadeSound,
    // Leaving the stage cancels auto-start, not the preparation itself.
    onMinimize:() => stopSong(), onCancel:() => stopSong(),
  });
  if (job) window.Encore.progress(job.progress, preparationMessage(job), item.scene, downloadLabel(job));
}
function followQueueWait() {
  const item = pollSession.queueWait;
  if (!item || advancing) return;
  if ((data.tv && !display) || (item.scene != null && !window.Encore.active(item.scene))) {
    cancelQueueWait();
    return;
  }
  const job = data.jobs.find(j => j.id === item.id);
  if (!data.queue.includes(item.id) || job?.cancel || job?.state === 'error') {
    cancelQueueWait();
    if (job?.state === 'error' && !job.cancel) {
      notify(preparationMessage(job));
      if (data.queue.length) return advance('queue');
    }
    if (!song || audio.ended) stopSong();
    return;
  }
  if (byId[item.id]) return advance('queue', item);
  if (job) window.Encore.progress(job.progress, preparationMessage(job), item.scene, downloadLabel(job));
}
async function advance(step = 1, waiting) {
  if (advancing) return;
  advancing = true;
  const version = loadNo;
  try {
    const nav = pollSession.navigation;
    const skipWaiting = !waiting && pollSession.queueWait?.id;
    if (skipWaiting) cancelQueueWait();
    if (nav && step !== 'queue') {
      const index = historyTarget(step);
      if (index >= 0) return await choose(nav.ids[index], undefined, {skipIntro:true}, index);
    }
    if (step === -1) return;
    // Sidebar leaves the selected occurrence in place until the player
    // accepts it. Older servers return just the ID as before.
    const request = {reserve:true};
    if (waiting) request.resume = waiting.token;
    else if (window.NaBisSidebar && window.Encore?.begin) {
      request.waitForJob = true;
      if (skipWaiting) request.skipWaiting = skipWaiting;
    }
    if (!waiting && nav?.mode === 'shuffle') {
      request.shuffle = true;
      request.seen = data.queue.filter(id => nav.played.has(id));
      request.current = song?.id;
    }
    const result = await command('next', waiting?.id || '', null, request);
    let started = false;
    try {
      if (version !== loadNo || nav !== pollSession.navigation || (window.NaBisSidebar && data.tv && !display)) return;
      if (waiting) {
        if (waiting !== pollSession.queueWait) return;
        if (result.id !== waiting.id) {
          cancelQueueWait();
          if (!song || audio.ended) stopSong();
          return;
        }
        delete pollSession.queueWait; // Transfer this scene to playSong.
      }
      if (result.waiting) return waitForQueueJob(result);
      if (!result.id && step !== 'queue' && nav?.mode === 'shuffle') {
        result.id = shuffleLibrary(nav);
      }
      if (result.id) {
        const playback = await choose(result.id, waiting?.scene, {skipIntro:true});
        started = playback === loadNo && song?.id === result.id;
      } else {
        const finished = !song || audio.ended;
        if (finished) stopSong();
        if (result.pending) notify(tr('Песни в очереди ещё готовятся'));
        else if (!finished) notify(tr('В очереди пока нет песен'));
      }
    } finally {
      if (result.ticket)
        await command('finish_next', result.id, null, {ticket:result.ticket, started});
    }
    if (result.id) await poll();
  } finally {
    advancing = false;
  }
}
async function choose(id, scene, transition, index) {
  if (!display && !data.tv) window.NaBisLibrary?.rememberOrigin();
  if (data.tv && !display) {
    const localSong = song;
    if (scene != null) window.Encore?.close(scene);
    transition?.fadeSound?.();
    const origin = transition?.origin;
    if (origin && !transition?.skipIntro && window.NaBisRemotePrep?.idleScreen() && window.Encore)
      return window.NaBisRemotePrep.play(id,origin);
    const sent = origin && !data.tv.id && !data.tv.loading
      ? await command('play', id, null, {origin:{x:origin.x,y:origin.y}})
      : await command('play', id);
    if (sent?.stale) return notify(tr('Экран отключён'));
    if (localSong && song === localSong) stopSong();
    window.NaBisDesk?.sentToScreen?.(id);
    if (window.NaBisRemote) window.NaBisRemote.request(id);
    else notify(tr('Отправлено на экран'));
    return;
  }
  // The controller has already returned above. Only the standalone app
  // replays the entrance on a direct selection while a song is open.
  const localSwitch = song && song.id !== id && !display && flags.host;
  if (scene == null && window.Encore && (!window.NaBisSidebar ||
      ((!song || localSwitch) && !transition?.skipIntro && !pollSession.loading))) {
    preparation = null;
    if (song) stopSong(!!window.NaBisLibrary || window.NaBisSidebar?.playing());
    connectDesktopSound();
    const track = byId[id] || {};
    // A remote tap has no local pointer event. Play the release on the
    // desktop screen once, without the separate button-press click.
    const release = localSwitch || (display && flags.host);
    scene = window.Encore.begin({
      title: track.title, artist: track.artist, model: window.NaBisLibrary ? '' : tr('Готовый минус'), ready: true,
      silent:display && !flags.host,
      origin: transition?.origin, instrument: transition?.instrument,
      fadeSound: transition?.fadeSound ?? (release ? window.EncoreSound?.release() : undefined),
      onMinimize: () => stopSong(), onCancel: () => stopSong(),
    });
  }
  try {
    return await playSong(id, scene, index);
  } catch (error) {
    if (scene != null) window.Encore?.close(scene);
    throw error;
  }
}
async function playSong(id, scene, index) {
  if (window.NaBisSidebar && pollSession.queueWait) cancelQueueWait();
  if (scene == null) {
    window.Encore?.close();
    preparation = null;
  }
  const ver = ++loadNo;
  if (!display && !window.NaBisSidebar) return loadSong(id, scene, ver);
  const session = pollSession;
  if (window.NaBisSidebar) session.navigation ??= newNavigation();
  const loading = display ? {id, playback:ver, controller:new AbortController()} : null;
  if (loading) session.loading = loading;
  try {
    const playback = await loadSong(id, scene, ver, loading?.controller.signal);
    if (session.navigation && session === pollSession && playback === ver && ver === loadNo && song?.id === id) {
      // Autoplay may need a later tap. A cancelled or failed load must
      // never become the previous track.
      session.navigation.pending = {playback, index};
      confirmPlayback();
    }
    return playback;
  } finally {
    if (loading && session.loading === loading) {
      delete session.loading;
      window.NaBisRemote?.syncPlayback?.();
    }
  }
}
async function loadSong(id, scene, ver, signal) {
  clearVocal();
  audio.pause();
  film.pause();
  song = null;
  film.hidden = true;
  $('resume').hidden = true;
  const meta = api('track/' + id, undefined, signal);
  connectDesktopSound();
  const pairOnMac = macWindow && window.Encore && window.NaBisDesktop?.loadPair;
  // Unlock the right backend before awaiting metadata. Instrumental songs
  // and browsers without Web Audio keep streaming in the original gesture.
  const browserPair = !window.NaBisDesktop && window.NaBisPair &&
    byId[id]?.vocal !== false && window.NaBisPair.browser();
  const loadPair = pairOnMac || browserPair;
  if (browserPair && nativeAudio.hasAttribute('src')) {
    nativeAudio.removeAttribute('src');
    nativeAudio.load();
  }
  function stream(track, local=true) {
    if (track?.vocal && !window.NaBisDesktop && window.NaBisPair?.live) {
      if (local) {
        const recover = (resume) => {
          if (ver !== loadNo || audio !== device) return;
          const at = device.currentTime, playing = resume || !device.paused;
          device.dispose();
          audio = nativeAudio;
          stream(track, false);
          if (!audio.paired) return replaceMix(Math.round(vocalLevel*100),ver,at,playing);
          audio.setVocal(vocalLevel);
          audio.currentTime = at;
          if (playing) return audio.play().catch(() => {
            if (ver === loadNo) $('resume').hidden = false;
          });
        };
        const device = window.NaBisPair.device?.(id, track.duration, nativeAudio, recover) ||
          window.NaBisPair.buffered?.(id, track.duration, nativeAudio, recover);
        if (device) {audio=device;return;}
      }
      const flow = window.NaBisPair.live(id, track.duration, nativeAudio, client+'-'+ver, api, () => {
        if (ver !== loadNo || audio !== flow) return;
        const at = flow.currentTime, playing = !flow.paused;
        flow.dispose();
        audio = nativeAudio;
        replaceMix(Math.round(vocalLevel * 100), ver, at, playing);
      });
      if (flow) { audio=flow; return; }
    }
    audio.src = '/media/' + id + '/music.mp3';
  }
  const unlockStream = !loadPair && !display && window.NaBisLyrics && scene != null;
  if (unlockStream) unlockDisplay(nativeAudio);
  else if (!loadPair) stream(window.NaBisDesktop ? null : byId[id]);
  const start = window.Encore || browserPair ? null : audio.play().then(
    () => true,
    () => false,
  );
  let track;
  try {
    track = await meta;
  } catch (e) {
    if (ver !== loadNo) return;
    stopSong();
    throw e;
  }
  if (ver !== loadNo) return;
  if (scene != null && !window.Encore.active(scene)) return stopSong();
  if (unlockStream) stream(track);
  if (loadPair) {
    let pair;
    if (track.vocal) {
      const controller = loadingPair = new AbortController();
      const deadline = browserPair && setTimeout(()=>controller.abort(), 15000);
      try {
        pair = await loadPair(id, track.duration, nativeAudio, controller.signal);
      } catch {
        controller.abort();
      } finally {
        if (deadline) clearTimeout(deadline);
      }
      if (ver !== loadNo || (scene != null && !window.Encore.active(scene))) {
        pair?.dispose();
        if (ver === loadNo) stopSong();
        return;
      }
      loadingPair = null;
    }
    if (pair) {
      audio = pair;
      if (browserPair) {
        // Mobile media elements may report volume=1 regardless of the UI.
        audio.volume = volume;
        audio.muted = volume === 0;
      }
    } else stream(track);
  }
  song = track;
  $('vocalControl').hidden = !song.vocal;
  if (macWindow || !window.NaBisDesktop) {
    $('vocal').setAttribute('aria-label', audio.paired || (!window.NaBisDesktop && track.vocal)
      ? tr('Громкость вокала · синхронное воспроизведение') : tr('Громкость вокала'));
  }
  lineIndex = -1;
  // Sidebar playback follows the prepared timeline even after an upgrade
  // from a build which allowed per-song manual offsets.
  const shifts = window.NaBisSidebar ? null :
    (song.temporary ? temporaryShifts.get(id) : pref.get('shifts.' + id, [0, 0]));
  [lyricsShift, videoShift] = shifts || [0, 0];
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
  } else {
    showPlayer();
    if (browserPair) {
      try { await audio.play(); }
      catch { if (ver === loadNo) $('resume').hidden = false; }
    }
    if (ver !== loadNo) return;
  }
  // A playback event can show the warning before audio.play() resolves.
  // Keep secondary information in the song menu in that case.
  if (
    !song.lyrics_recognized &&
    song.notes.length &&
    song.lines.length &&
    song.notes.some((n) => n.includes('приблизитель') || n.includes('Приблизитель'))
  )
    notify(tr('Часть меток приблизительная. В меню песни можно уточнить время слов.'));
  if (!song.lyrics_recognized && song.notes.some((n) => n.includes('Первый источник')))
    notify(tr('Трек получен из ') + tr(song.source) + tr('. Подробнее в меню песни.'));
  if (!song.lines.length) notify(tr('Текст не найден. Можно добавить LRC в меню песни.'));
  if (start && !(await start) && ver === loadNo) $('resume').hidden = false;
  if (ver === loadNo && song.lyrics_recognized) syncLyricsWarning();
  return ver;
}
function updatePlay() {
  window.NaBisLibrary?.markCurrent();
  for (let k of ['play', 'miniPlay']) $(k).innerHTML = icon(audio.paused ? 'play' : 'pause');
  if (audio.paused) film.pause();
  showHUD();
}
function toggle() {
  if (pollSession.queueWait) cancelQueueWait();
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
  if (pollSession.queueWait) cancelQueueWait();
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
  if (volume > 0 && value <= 0) {
    previousVolume = volume;
    pref.set('lastVolume',volume);
  }
  volume = clamp(value, 0, 1);
  audio.volume = volume;
  audio.muted = volume === 0;
  // The paired engine does not dispatch volumechange on the native element.
  if (audio.paired) window.EncoreSound?.setMaster(volume);
  syncVocal();
  pref.set('volume', volume);
  slider($('volume'), volume * 100);
  $('mute').innerHTML = icon(volume ? 'sound' : 'mute');
}
function changeOffset(which, amount) {
  if (!song || (window.NaBisSidebar && !display)) return;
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
  if (remote ? !data.tv || display : window.NaBisSidebar) return;
  if (remote && window.NaBisRemote) return window.NaBisRemote.open();
  const adjust = (k, title) =>
    `<div><small>${title}</small><div class="sync"><button data-shift="${k}" data-by="-0.1">${tr('−0,1 с')}</button><strong id="${k}Shift"></strong><button data-shift="${k}" data-by="0.1">${tr('+0,1 с')}</button></div></div>`;
  const hasVideo = !remote && song?.video?.length;
  const target = remote && data.tv;
  const hasVoice = target && !target.loading && byId[target.id]?.vocal;
  const waiting = remote && !target.id;
  const controls = remote
    ? waiting || target.loading ? `<p>${tr(target.loading ? 'Загрузка песни…' : 'Выбери песню для телевизора')}</p>`
      : hasVoice ? `<div><label for="remoteVoice">${tr('Вокал на ТВ')}</label> <output id="remoteVoicePercent" for="remoteVoice"></output><input type="range" min="0" max="100" id="remoteVoice"></div>` : ''
    : `${adjust('words', tr('Текст'))}
 <div class="sync fine"><button data-shift="words" data-by="-0.02">${tr('−20 мс')}</button><small>${tr('Точная настройка')}</small><button data-shift="words" data-by="0.02">${tr('+20 мс')}</button></div>
 ${hasVideo ? adjust('video', tr('Клип')) : ''}
 <p>${tr('«+» покажет текст или кадры раньше. «−» задержит их.')}</p>
 ${song?.vocal && macWindow
    ? '<small>' + (audio.paired ? tr('Вокал и минус синхронизированы по одним часам.') :
      tr('Вокал и минус воспроизводятся отдельно с коррекцией времени.')) + '</small>' : ''}
 <button id="resetShift">${tr('Сбросить сдвиг')}</button>
 ${hasVideo ? `<button id="backdrop">${tr('Переключить клип и фон')}</button>` : ''}`;
  const levels = remote ? `<label>${tr('Громкость ТВ')}<input style="width:100%" type="range" min="0" max="100" id="remoteVol"></label>` : '';
  const stop = remote && !waiting ? `<button id="stopRemote">${tr('Остановить песню')}</button>` : '';
  modal(remote ? tr('Пульт ТВ') : tr('Синхронизация'), controls + levels + stop);
  const sync = () => {
    if (!$('wordsShift')) return;
    $('wordsShift').textContent = lyricsShift.toFixed(2).replace('.', i18n.lang === 'en' ? '.' : ',') + tr(' с');
    if ($('videoShift'))
      $('videoShift').textContent = videoShift.toFixed(1).replace('.', i18n.lang === 'en' ? '.' : ',') + tr(' с');
  };
  if (remote) {
    const panel = $('remoteVol');
    const syncVolume = remoteRange(panel, () => 100 * (data.tv?.volume ?? 0.9),
      (tv, value) => command('volume', '', value / 100, {screen:tv.screen}));
    const syncVoice = hasVoice && remoteRange($('remoteVoice'), () => 100 * (data.tv?.vocal || 0),
      (tv, value) => remoteAction('vocal', tv, value / 100), $('remoteVoicePercent'));
    refreshRemotePanel = () => {
      if (!samePlayback(target) || !!target.loading !== !!data.tv.loading) return settings(true);
      syncVolume();
      if (syncVoice) syncVoice();
    };
    refreshRemotePanel();
    if (waiting) return;
    click('stopRemote', async () => {
      if (panel !== $('remoteVol') || !samePlayback(target)) return;
      await remoteAction('stop', target);
      if (panel === $('remoteVol')) dismiss();
    });
    return;
  }
  sync();
  function apply(k, v) {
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
  if (hasVideo) click('backdrop', () => backdrop());
}
function fullscreen() {
  const root = document.documentElement;
  if (document.fullscreenElement) return document.exitFullscreen();
  if (root.requestFullscreen) return root.requestFullscreen();
  if (root.webkitRequestFullscreen) return root.webkitRequestFullscreen();
  notify(tr('Этот браузер не поддерживает полноэкранный режим страницы.'));
}
click('waitingFull', fullscreen);
click('display', () => joinDisplay());
async function joinDisplay(pairing) {
  const session = pollSession;
  if (display || session.joining) return;
  if (data.tv) {
    if (flags.host) {
      modal(
        tr('Экран уже подключён'),
        `<p>${tr('Можно управлять им с этой страницы или отключить его.')}</p><button id="disconnect">${tr('Отключить')}</button>`,
      );
      const button = $('disconnect');
      button.screen = data.tv.screen;
      click('disconnect', async () => {
        if (button !== $('disconnect') || button.screen !== data.tv?.screen) return;
        await control('leave', '', null, { force: true, screen:button.screen });
        if (button === $('disconnect')) dismiss();
      });
    } else notify(tr('Другой экран уже подключён'));
    return;
  }
  session.joining = true;
  const version = loadNo;
  try {
    // Keep the mobile unlock inside the gesture, but never borrow an active
    // transport. Only the server can say whether the TV slot is available.
    if (!song && !audio.paired && !loadingPair && !audio.hasAttribute('src')) {
      connectDesktopSound();
      if (!window.NaBisDesktop) window.NaBisPair?.unlock();
      unlockDisplay(audio);
    }
    let room;
    if (pairing) {
      room = await api('network', {action:pairing.active ? 'status' : 'start'});
      data.network = !!room.url;
      if (!room.url) throw new Error(tr('Сначала включи доступ.'));
      if (!pairing.button.isConnected || version !== loadNo || session !== pollSession || !live) return;
    }
    const result = await command('display');
    if (session !== pollSession || !live) return;
    if (version !== loadNo || (pairing && !pairing.button.isConnected)) return command('leave');
    if (pairing) dismiss();
    setDisplay(true, result.screen, !!pairing);
    window.Encore?.prime?.();
    if (pairing) {
      pollSession.pairing = true;
      const label = tr('Подключи пульт');
      $('endTV').insertAdjacentHTML('beforebegin',
        `<button type="button" id="showPairing" class="round glass" title="${label}" aria-label="${label}">${icon('wifi')}</button>`);
      click('showPairing', () => showPairing(room, true));
      showPairing(room, true);
    }
    await pollLoop();
  } finally {
    session.joining = false;
  }
}
function unlockDisplay(element) {
  // One short, silent PCM buffer unlocks an idle media element.
  const pcm = new Uint8Array(44 + 800);
  const view = new DataView(pcm.buffer);
  for (const [at, text] of [[0,'RIFF'],[8,'WAVEfmt '],[36,'data']])
    pcm.set(new TextEncoder().encode(text), at);
  for (const [at, n] of [[4,pcm.length-8],[16,16],[24,8000],[28,16000],[40,pcm.length-44]])
    view.setUint32(at,n,true);
  for (const [at, n] of [[20,1],[22,1],[32,2],[34,16]]) view.setUint16(at,n,true);
  const silent = URL.createObjectURL(new Blob([pcm], {type:'audio/wav'}));
  element.src = silent;
  element.play().catch(() => {}).finally(() => {
    if (element.src === silent) {
      element.pause();
      element.removeAttribute('src');
      element.load();
    }
    URL.revokeObjectURL(silent);
  });
}
click('endTV', () => leaveDisplay());
async function leaveDisplay(keepSong = false) {
  if (!display) return;
  // Send with the old client, but release the local player immediately even
  // if the network is down or the request never finishes.
  const leaving = command('leave');
  setDisplay(false, undefined, keepSong);
  data.tv = null;
  data.display = false;
  const session = pollSession;
  try {
    await leaving;
  } finally {
    if (session === pollSession) await pollLoop();
  }
}
async function receive({ op, id, value, playback, screen, ifIdle, origin, instrument }) {
  if (screen !== pollSession.screen) return;
  if (pollSession.queueWait && op === 'stage_prepare') return;
  if (op === 'stage_prepare' || op === 'stage_hide')
    return window.NaBisRemotePrep?.receive({op,id,origin,instrument});
  // A preceding command in this very batch may have started another song.
  const loading = (pollSession.loading?.playback === loadNo && pollSession.loading) ||
    (!song && pollSession.queueWait);
  if (op !== 'play' && op !== 'volume') {
    if (id !== (loading?.id || song?.id || '') ||
        playback !== (loading || song ? loadNo : null) || (loading && op !== 'stop')) return;
  }
  switch (op) {
    case 'play':
      if (ifIdle && (song || loading)) return;
      // The controller may still be showing the previous TV poll. A
      // deliberate repeat from the queue goes through advance instead.
      if (song?.id === id && !audio.ended) return;
      if (window.NaBisSidebar && window.Encore?.begin) {
        const scene = window.NaBisRemotePrep?.take?.(id);
        if ($('localPairing')) dismiss();
        return choose(id,scene,{origin,instrument});
      }
      return playSong(id);
    case 'toggle':
      if (song && value !== audio.paused) return;
      return toggle();
    case 'skip':
      return advance(value === 'queue' ? 'queue' : 1);
    case 'previous':
      if (song && pollSession.navigation) return advance(-1);
      return;
    case 'mode':
      return setPlaybackMode(value);
    case 'stop':
      if (!id) return;
      if (loading) loading.controller?.abort();
      return stopSong();
    case 'seek':
      if (song) return seek(+value * song.duration);
      return;
    case 'jump':
      if (song && (value === -10 || value === 10)) return seek(audio.currentTime + value);
      return;
    case 'volume':
      return setVolume(+value);
    case 'vocal':
      if (song) setVocal(value);
      return;
    case 'offset':
      if (song && !window.NaBisSidebar) return changeOffset(...value);
      return;
    case 'backdrop':
      if (song) return backdrop();
  }
}
audio.onpause = audio.onplay = updatePlay;
audio.onended = guard(async () => {
  if (!song) return;
  // Only a natural ending honours Stop. Manual Next still uses the queue.
  if ((data.tv && !display) || pollSession.navigation?.mode === 'stop') return stopSong();
  if (pollSession.navigation?.mode === 'repeat') {
    // Reuse the same backing/vocal clock and mixer settings on every loop.
    const playback = loadNo;
    seek(0);
    try { await audio.play(); }
    catch { if (playback === loadNo) $('resume').hidden = false; }
    return;
  }
  await advance();
});
audio.onseeking = () => { clipSync = 0; pauseVocal(); };
$('seek').oninput = (e) => seek((e.target.value / 1000) * (song?.duration || 0));
$('volume').oninput = (e) => setVolume(e.target.value / 100);
click('mute', () => setVolume(volume ? 0 : previousVolume));
click('repeat', () => seek(0));
click('full', fullscreen);
for (let k of ['play', 'miniPlay', 'resume']) click(k, toggle);
for (let k of ['next', 'miniNext']) click(k, () => advance());
for (let k of ['stop', 'miniStop']) click(k, stopSong);
if (document.body.dataset.sidebar != null) $('tune').remove();
else click('tune', () => settings());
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
    if (reading == null) {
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
// Map character boundaries to actual glyph widths once per visible word.
// A kanji can cover several sounds and a Latin syllable several letters.
function lyricStops(part, cuts, column) {
  const chars = Array.from(part.dataset.word);
  const offsets = [0];
  for (const c of chars) offsets.push(offsets.at(-1) + c.length);
  const width = part.getBoundingClientRect().width;
  const range = width && document.createRange?.();
  if (range) range.setStart(part.firstChild, 0);
  function edge(index) {
    if (!index) return 0;
    if (index >= chars.length) return 1;
    if (!range) return index / chars.length;
    range.setEnd(part.firstChild, offsets[index]);
    return Math.min(1, range.getBoundingClientRect().width / width);
  }
  return [0, ...cuts.map(cut => {
    const pos = cut[column], left = Math.floor(pos);
    const start = edge(left);
    return pos === left ? start : start + (edge(left + 1) - start) * (pos - left);
  })];
}
function paintWord(word, record, time) {
  const [, start, end, , cuts] = record;
  const fraction = (a, b) => Math.max(0, Math.min(1, (time - a) / Math.max(.001, b - a)));
  let f = fraction(start, end);
  if (word._f === f) return word._progress;
  word._f = f;
  if (cuts?.length) {
    if (!word._stops) {
      const parts = record[3] == null ? [word] : Array.from(word.children);
      word._stops = parts.map((part, j) => ({part, edges: lyricStops(part, cuts, j+2)}));
    }
    let i = 0;
    while (i+1 < cuts.length && time >= cuts[i][1]) i++;
    const step = fraction(cuts[i][0], cuts[i][1]);
    word._stops.forEach(({part, edges}, j) => {
      const progress = edges[i] + step * (edges[i+1] - edges[i]);
      part.style.setProperty('--rest', (100 - 100 * progress) + '%');
      if (!j) f = progress;
    });
  } else {
    word.style.setProperty('--rest', (100 - f * 100) + '%');
  }
  word._progress = f;
  return f;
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
  const renderer = window.NaBisLyrics || window.NaBisDesktop;
  if (renderer) {
    renderer.draw(song, t + lyricsShift, lineIndex === -1, showCounter);
    lineIndex = 0;
    return;
  }
  const rows = song.playback_lines || song.timed_lines || song.lines;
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
  row.forEach((record, i) => {
    const [, start, end] = record;
    const frac = paintWord(spans[i], record, now);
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
    if (!film.hidden) film.hidden = true;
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
const backdropSky = window.NaBisSky.create($('sky'), !!(window.Encore || window.NaBisLyrics));
function frame(ms) {
  requestAnimationFrame(frame);
  if (!active()) return;
  let t = audio.currentTime;
  if (song) {
    syncClip(t, ms);
    drawCue(t);
    const clock = $('clock'), stamp = time(t);
    if (clock.textContent !== stamp) {
      clock.textContent = stamp;
      const elapsed = $('displayTime');
      if (elapsed) elapsed.textContent = stamp;
    }
    if (!audio.seeking && song.duration > 0) {
      const seek = $('seek'), value = Math.round((1000 * t) / song.duration);
      if (seek.valueAsNumber !== value) slider(seek, value);
    }
  }
  if (film.hidden) backdropSky.paint(song ? t : ms / 1000, document.body.dataset.theme);
}
function resize() {
  if (!active()) return;
  if (window.NaBisSidebar) {
    // The 16:10 scene is cropped entirely by the compositor. Allocate once
    // at the existing pixel budget, even on a narrow window or a 1x display.
    backdropSky.resize(1550, 1550 / 1.6);
  } else {
    backdropSky.resize(innerWidth, innerHeight);
    lineIndex = -1;
  }
}
if (document.body.dataset.sidebar == null) window.addEventListener('resize', resize);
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
  if (e.defaultPrevented || e.isComposing) return;
  if (window.NaBisGuide?.active()) return;
  if (document.body.classList.contains('encoreOpen')) return;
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
  if (window.NaBisSidebar?.key(e)) return;
  if (/INPUT|SELECT|TEXTAREA/.test(e.target.tagName) && e.target.type !== 'range') return;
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
  // Preserve native button activation and range steps, including on TV.
  if ((k === ' ' || k.startsWith('Arrow')) &&
      e.target.closest?.('button,input,select,textarea,summary,a[href],[contenteditable]')) return;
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
  pollLoop();
}
let pollTimer, pollRun = 0;
async function pollLoop() {
  const run = ++pollRun;
  if (pollTimer) clearTimeout(pollTimer);
  const waited = await poll(true);
  if (run !== pollRun) return;
  pollTimer = setTimeout(
    pollLoop,
    preparation || (!display && pollSession.queueWait) ? 390 : display ? (waited ? 0 : 420) : data.tv ? 780 : data.jobs.some((x) => x.state === 'working') ? 1000 : 1850,
  );
}
// Bind the static controls once, including all cloned desktop captions.
// Dynamic rows are translated by their renderers.
document.addEventListener('DOMContentLoaded', async () => {
  if (i18n.ready) await i18n.ready;
  i18n.bind(document.body);
  if (!window.NaBisDesk) changeSearchTitle();
  i18n.onChange(() => {
    changeSearchTitle();
    updateCardTitle();
    if (!window.NaBisSidebar) {
      for (const option of $('source').options) option.textContent = tr(flags.services[option.value]);
    }
    showVocalButton();
    $('toast').hidden = true;
    if (live) render();
  });
  guard(init)();
}, {once:true});
