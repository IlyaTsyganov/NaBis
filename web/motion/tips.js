'use strict';

// The same controls move between the stage, drawer and library. Read the
// current localized caption only when a pointer actually settles on one.
(() => {
  const guest = window.NaBisDesk?.guest;
  const selector = 'button:not(.coverPlay), input:not([type=password]), select, #now, #by, th.length';
  const tip = document.createElement('div');
  tip.id = 'compactTip';
  tip.setAttribute('aria-hidden','true'); // the control already has its accessible name
  tip.hidden = true;
  document.body.append(tip);
  let current, timer, title;
  const clipped = el => el.scrollWidth > el.clientWidth + 1;
  function label(el) {
    const name = el.getAttribute('aria-label');
    const slot = el.querySelector('.captionSlot');
    if (slot) {
      // The text mask contains three copies for the blur animation.
      const text = slot.querySelector('.captionText');
      return slot.offsetWidth < text.offsetWidth + 7 ? name : '';
    }
    if (el.matches('select')) {
      const choice = el.selectedOptions[0]?.textContent;
      return name && choice ? name + ' · ' + choice : choice;
    }
    if (el.matches('input')) {
      if (el.type === 'range') return name;
      if (el.type !== 'text' && el.type !== 'search') return '';
      if (el.value) return clipped(el) ? el.value : '';
      return el.placeholder || name;
    }
    if (el.matches('th.length')) return getComputedStyle(el.querySelector('span')).opacity < 1 ? name : '';
    if (el.matches('#now,#by')) return clipped(el) ? el.textContent : '';
    if (el.id === 'deskTasks') return name;
    const caption = el.querySelector('span');
    if (clipped(el) || (caption && clipped(caption))) return name || el.textContent.trim();
    if (caption && !caption.getClientRects().length) return name || caption.textContent;
    return !el.textContent.trim() ? name || title : '';
  }
  function hide() {
    clearTimeout(timer);
    tip.hidden = true;
    if (title && current?.isConnected && !current.hasAttribute('title')) current.title = title;
    current = title = null;
  }
  function reveal() {
    const el = current;
    if ((guest && !live) || !el?.isConnected || !el.getClientRects().length || window.NaBisGuide?.active() ||
        el.closest('[inert],#stage.quiet') || !el.matches(':hover,:focus-visible')) return hide();
    const text = label(el);
    if (!text) return hide();
    const rect = el.getBoundingClientRect();
    tip.textContent = text;
    tip.hidden = false;
    const w = tip.offsetWidth, h = tip.offsetHeight;
    const top = ($('windowBar')?.getBoundingClientRect().bottom || 0) + 6;
    if (el.id === 'copyAddress') {
      // Avoid covering either the QR code or the PIN while sharing an address.
      const rtl = document.documentElement.dir === 'rtl';
      const side = rtl ? rect.left - w - 7 : rect.right + 7;
      const beside = side >= 8 && side + w <= innerWidth - 8;
      const pin = $('content').querySelector('.code').getBoundingClientRect();
      const y = beside ? rect.top + (rect.height-h)/2 : pin.bottom + 5;
      tip.style.left = Math.round(beside ? side : (innerWidth-w)/2)+'px';
      tip.style.top = Math.round(clamp(y,top,innerHeight-h-8))+'px';
      return;
    }
    const above = el.closest('.fields,#sideLookup') && rect.top - h - 9 >= top;
    const y = above || rect.bottom + h + 14 > innerHeight ? rect.top - h - 7 : rect.bottom + 7;
    tip.style.left = Math.floor(clamp(rect.left + (rect.width-w)/2,8,innerWidth-w-8))+'px';
    tip.style.top = Math.round(clamp(y,top,innerHeight-h-8))+'px';
  }
  function enter(e) {
    if (guest && (!live || e.target.closest?.('#gate'))) return;
    const el = e.target.closest?.(selector);
    if (!el || el === current || e.pointerType === 'touch' || e.buttons ||
        (e.type === 'focusin' && !el.matches(':focus-visible'))) return;
    hide();
    current = el;
    // Suppress a second tooltip from WebKit while we own the label.
    title = el.getAttribute('title');
    if (title) el.removeAttribute('title');
    timer = setTimeout(reveal,e.type === 'focusin' ? 100 : 280);
  }
  function leave(e) {
    if (current?.contains(e.target) && !current.contains(e.relatedTarget)) hide();
  }
  document.addEventListener('pointerover',enter);
  document.addEventListener('pointerout',leave);
  document.addEventListener('focusin',enter);
  document.addEventListener('focusout',leave);
  for (const event of ['pointerdown','keydown','input','scroll','fullscreenchange'])
    document.addEventListener(event,hide,true);
  window.addEventListener('resize',hide);
  window.addEventListener('blur',hide);
  if (guest) new MutationObserver(()=>{if (!live) hide();}).observe($('gate'),{attributes:true,attributeFilter:['hidden']});
  i18n.onChange(hide);
})();
