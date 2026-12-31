'use strict';

// Desktop only. Keep the cues independent of the vocal mix and bass contour.
window.EncoreSound = (() => {
  const selector = 'button.accent:is([data-act="prepare"],[data-act="play"]):enabled, button.coverPlay[data-act="play"]:enabled';
  const player = document.getElementById('sound');
  let context, output, glassReady, ready=Promise.resolve();
  const clips = {};
  // All animation sounds, including the loop, meet at this output. The
  // effect level is independent of the mix, but master mute still wins.
  let master = player.muted ? 0 : player.volume, level = 100;
  function syncGain() {
    if (output) output.gain.value = master * (level / 100);
  }
  function setMaster(value) {
    master = value;
    syncGain();
  }
  function setLevel(percent) {
    level = Number.isFinite(percent) ? Math.min(100,Math.max(0,Math.round(percent))) : 100;
    syncGain();
  }
  async function load(name) {
    try {
      const response = await fetch('/motion/' + name + '.wav');
      if (response.ok) clips[name] = await context.decodeAudioData(await response.arrayBuffer());
    } catch { /* Missing UI audio must not block karaoke. */ }
  }
  try {
    context = window.NaBisDesktop.audioContext();
    output = context.createGain();
    output.connect(context.destination);
    syncGain();
    player.addEventListener('volumechange', () => setMaster(player.muted ? 0 : player.volume));
    const pressReady=load('press');
    const boomReady=load('boom');
    glassReady = load('glass');
    ready=Promise.all([pressReady,boomReady,glassReady]);
  } catch { /* Keep button interactions available without Web Audio. */ }

  function play(name, target = output) {
    if (!level || !clips[name] || context.state === 'closed') return;
    if (context.state === 'suspended') context.resume().catch(() => {});
    const source = context.createBufferSource();
    source.buffer = clips[name];
    source.connect(target);
    if (name === 'glass') {
      // Let the chord ring out once. Only the last six seconds form a seamless loop.
      source.loop = true;
      source.loopStart = Math.max(0, source.buffer.duration - 6);
      source.loopEnd = source.buffer.duration;
    }
    source.start();
    return source;
  }

  function ambience() {
    if (!glassReady) return;
    let source, stopAt = Infinity;
    const gain = context.createGain();
    function startBed() {
      if (stopAt !== Infinity) return;
      source = play('glass', gain);
      if (!source) return;
      gain.connect(output);
      source.onended = () => {
        source = null;
        gain.disconnect();
      };
    }
    if (clips.glass) startBed();
    else glassReady.then(startBed);
    return (delay = 0, duration = .09) => {
      const now = context.currentTime;
      const start = now + delay;
      // Closing may shorten an in-flight fade, but should never restart it.
      if (start + duration >= stopAt) return;
      stopAt = start + duration;
      if (!source) return;
      if (gain.gain.cancelAndHoldAtTime) gain.gain.cancelAndHoldAtTime(now);
      else gain.gain.cancelScheduledValues(now);
      gain.gain.setValueAtTime(gain.gain.value, start);
      gain.gain.linearRampToValueAtTime(0, stopAt);
      source.stop(stopAt);
    };
  }

  // Leave native pointer activation to click so a cancelled press never sings.
  document.addEventListener('pointerdown', e => {
    if (!e.isPrimary || e.button !== 0 || e.ctrlKey) return;
    const button = e.target.closest(selector);
    if (button && !window.NaBisSidebar?.current(button.dataset)) play('press');
  });

  function release() {
    play('boom');
    return ambience();
  }

  // Enter normally clicks on keydown. Both keys should return the cap first.
  let held = null;
  function clear() {
    held?.button.classList.remove('singHeld');
    held = null;
  }
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') clear();
    if (![' ', 'Enter'].includes(e.key) || e.isComposing || e.defaultPrevented) return;
    const button = e.target.closest(selector);
    if (!button || window.NaBisSidebar?.current(button.dataset)) return;
    e.preventDefault();
    if (held || e.repeat) return;
    held = {button, key:e.key};
    button.classList.add('singHeld');
    play('press');
  });
  document.addEventListener('keyup', e => {
    if (!held || e.key !== held.key) return;
    e.preventDefault();
    const {button} = held;
    clear();
    if (button === document.activeElement) button.click();
  });
  document.addEventListener('focusout', e => {
    if (e.target === held?.button) clear();
  });
  window.addEventListener('blur', clear);
  return {ambience, release, ready, setLevel, setMaster, get level() { return level; }, get decoded() { return Object.keys(clips).length; }};
})();
