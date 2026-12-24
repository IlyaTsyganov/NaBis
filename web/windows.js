'use strict';

// Windows desktop has two fixed lyric slots. A line keeps its slot from
// preview through the last syllable, even on a seek or a font reload.
window.NaBisWindows = (() => {
  // Keep the full video caption for the source. These shorter credits are
  // for display, the user's own files and matching the local library only.
  function songTitle(caption) {
    const text = String(caption || '').trim();
    const suffix = /(?:\s*\(([^()]*)\)|\s*\[([^\[\]]*)\])$/u.exec(text);
    if (!suffix) return text;
    const note = (suffix[1] || suffix[2] || '').toLocaleLowerCase().replace(/ё/g, 'е');
    const description = /(?:^|[\s,])(?:снял[аи]?|сняли|снимаем|снимал[аи]?|выпустил[аи]?|выпустили)\s+(?:новый\s+|свой\s+)?клип(?:$|[\s,.!])/u;
    const edition = /(?:ремикс|кавер|версия|акустик|концерт|remix|cover|version|live|acoustic|feat\.?|ft\.?)/iu;
    if (!description.test(note) || edition.test(note)) return text;
    return text.slice(0, suffix.index).trim() || text;
  }
  function localMatch(video, tracks) {
    const key = value => String(value || '').normalize('NFC').toLowerCase()
      .replace(/ё/g,'е').trim().replace(/\s+/g,' ');
    const title = key(songTitle(video.title)), artist = key(video.artist);
    if (!title || !artist || artist === 'youtube') return null;
    const matches = tracks.filter(t => t.id !== 'demo' && key(t.artist) === artist &&
      key(songTitle(t.title)) === title);
    return matches.length === 1 ? matches[0] : null;
  }
  const GAP = 5, epsilon = 1e-6;
  function splitRests(lines) {
    const rows = [];
    for (const line of lines) {
      let row = [];
      for (const w of line) {
        if (row.length && w[1] - row.at(-1)[2] >= GAP - epsilon) {
          rows.push(row);
          row = [];
        }
        row.push(w);
      }
      if (row.length) rows.push(row);
    }
    return rows;
  }

  function cueAt(rows, time) {
    let lo = 0, hi = rows.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      const end = rows[mid].at(-1)[2];
      const gap = mid + 1 < rows.length ? rows[mid+1][0][1] - end : 0;
      // Briefly leave the completed line in view through a breath. Never
      // delay the next entrance or move the countdown at a long break.
      const hold = gap >= GAP - epsilon ? 0 : Math.min(.2, Math.max(0, gap));
      if (time >= end + hold) lo = mid + 1;
      else hi = mid;
    }
    const idx = lo;
    const slots = [-1, -1];
    if (idx === rows.length) return {slots, active: -1, rest: null};
    const start = rows[idx][0][1];
    const previous = idx ? rows[idx - 1].at(-1)[2] : 0;
    const longGap = start - previous >= GAP - epsilon;
    if (longGap && time < start - GAP - epsilon) return {slots, active: -1, rest: null};
    const remaining = start - time;
    const rest = longGap && remaining > epsilon
      ? {seconds: Math.min(GAP, Math.ceil(remaining - epsilon)), fraction: Math.min(1, remaining / GAP)}
      : null;
    const active = idx % 2;
    slots[active] = idx;
    if (rows[idx + 1] && rows[idx + 1][0][1] - rows[idx].at(-1)[2] < GAP - epsilon)
      slots[1 - active] = idx + 1;
    return {slots, active, rest};
  }

  const elements = ['current', 'upcoming'].map(id => document.getElementById(id));
  document.documentElement.classList.add('winPlayer');
  let source, rows = [], visible = [-1, -1];
  function measure() {
    // Use the actual Manrope glyphs, spacing and viewport. Both slots share
    // a size for the whole song so a newly previewed line never moves its peer.
    const element = elements[0];
    element.style.fontSize = elements[1].style.fontSize = '';
    if (!rows.length) return;
    const ruler = element.cloneNode(false);
    ruler.removeAttribute('id');
    ruler.className = 'lyricRuler';
    for (const row of rows) {
      const test = document.createElement('div');
      test.textContent = row.map(w => w[0]).join(' ');
      ruler.append(test);
    }
    element.parentNode.append(ruler);
    const measured = ruler.getBoundingClientRect().width;
    const natural = parseFloat(getComputedStyle(element).fontSize);
    ruler.remove();
    const size = Math.min(natural, innerWidth * .89 * 100 / Math.max(1, measured));
    element.style.fontSize = elements[1].style.fontSize = size + 'px';
  }
  function draw(song, time, invalid, showCounter) {
    const changed = song.lines !== source;
    if (changed) {
      source = song.lines;
      rows = splitRests(source);
      visible = [-2, -2];
    }
    if (changed || invalid) measure();
    if (!rows.length) {
      if (changed || invalid) {
        elements.forEach((element, index) => {
          element.classList.remove('preview');
          element.textContent = index ? song.artist : song.title;
        });
        showCounter(null, 'ИНСТРУМЕНТАЛ');
      }
      return;
    }
    const {slots, active, rest} = cueAt(rows, time);
    showCounter(rest);
    elements.forEach((element, index) => {
      const next = slots[index];
      const row = rows[next];
      if (visible[index] !== next) {
        visible[index] = next;
        element.replaceChildren();
        row?.forEach(([word], i) => {
          const span = document.createElement('span');
          span.textContent = span.dataset.word = word;
          if (i) element.append(' ');
          element.append(span);
        });
      }
      if (!row) return;
      element.classList.toggle('preview', index !== active);
      row.forEach(([, start, end], i) => {
        const word = element.children[i];
        const f = Math.max(0, Math.min(1, (time - start) / Math.max(.001, end - start)));
        if (word._f !== f) {
          word._f = f;
          word.style.setProperty('--rest', (100 - f * 100) + '%');
        }
      });
    });
  }
  // Connect the two existing local media elements once. During worklet
  // startup or failure the graph has a direct, audible path to the output.
  let context, output, effect;
  function balance(level) {
    if (!output) return;
    output.gain.setTargetAtTime(1 / (1 + .43 * level), context.currentTime, .02);
  }
  function attach(audio, voice, failed) {
    if (context) {
      if (context.state === 'suspended') context.resume().catch(failed);
      return;
    }
    try {
      context = new AudioContext({latencyHint: 'interactive'});
      output = context.createGain();
      output.connect(context.destination);
      const backing = context.createMediaElementSource(audio);
      backing.connect(output);
      context.createMediaElementSource(voice).connect(output);
      context.resume().catch(failed);
      context.audioWorklet.addModule('/bass.js').then(() => {
        effect = new AudioWorkletNode(context, 'bass-contour', {outputChannelCount: [2]});
        effect.connect(output);
        backing.connect(effect);
        backing.disconnect(output);
        effect.onprocessorerror = () => {
          backing.disconnect(effect);
          effect.disconnect();
          backing.connect(output);
          effect = null;
          failed();
        };
      }).catch(failed);
    } catch { failed(); }
  }
  return {draw, cueAt, splitRests, attach, balance, songTitle, localMatch};
})();
