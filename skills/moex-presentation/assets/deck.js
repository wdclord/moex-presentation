(() => {
  'use strict';
  const start = () => {
    const deck = document.querySelector('.deck');
    const slides = deck ? [...deck.children].filter(node => node.matches('section.slide')) : [];
    if (!slides.length) throw new Error('MOEX deck requires .deck > section.slide.');
    let index = 0;
    let lastWheel = -Infinity;
    let wheelDirection = 0;
    const progress = deck.querySelector('.deck-progress') || document.createElement('nav');
    deck.appendChild(progress);
    progress.classList.add('deck-progress');
    progress.setAttribute('role', 'navigation');
    progress.setAttribute('aria-label', 'Навигация по слайдам');
    progress.style.setProperty('--deck-slide-count', String(slides.length));
    const progressButtons = slides.map((slide, position) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'deck-progress-segment';
      button.setAttribute('aria-label', `Слайд ${position + 1}`);
      button.addEventListener('click', event => {
        goTo(position);
        // A mouse click leaves focus on the segment, and the next arrow key would draw a
        // focus ring on it. Keyboard activation (detail 0) keeps its focus.
        if (event.detail) button.blur();
      });
      return button;
    });
    progress.replaceChildren(...progressButtons);
    const counter = document.querySelector('.deck-counter') || document.body.appendChild(document.createElement('div'));
    counter.classList.add('deck-counter');
    counter.setAttribute('aria-hidden', 'true');
    const announcement = document.body.appendChild(document.createElement('div'));
    announcement.className = 'deck-announcement';
    announcement.setAttribute('role', 'status');
    announcement.setAttribute('aria-live', 'polite');
    slides.forEach((slide, position) => {
      if (!slide.id) slide.id = `slide-${position + 1}`;
      slide.dataset.slideIndex = String(position + 1);
      slide.setAttribute('role', 'group');
      slide.setAttribute('aria-roledescription', 'слайд');
      const title = slide.dataset.title || slide.querySelector('h1, h2')?.textContent?.trim() || `Слайд ${position + 1}`;
      slide.setAttribute('aria-label', `${position + 1} из ${slides.length}. ${title}`);
    });
    const root = document.documentElement;
    const fullscreenMode = matchMedia('(display-mode: fullscreen)');
    const fit = () => {
      let scale = Math.min(root.clientWidth / 1920, root.clientHeight / 1080);
      // In a window the slide never grows past --deck-max-width, so a large monitor
      // does not blow the type up. Fullscreen is for showing and fills the screen.
      const limit = parseFloat(getComputedStyle(root).getPropertyValue('--deck-max-width')) / 1920;
      if (limit > 0 && !document.fullscreenElement && !fullscreenMode.matches) scale = Math.min(scale, limit);
      root.style.setProperty('--deck-scale', String(scale));
    };
    // The window around the canvas takes the colour of the current slide, so a slide that is
    // smaller than the window does not read as a card on a page. A deck can fix a colour instead.
    const surround = getComputedStyle(root).getPropertyValue('--deck-surround').trim();
    const paintSurround = slide => {
      let colour = surround;
      if (!surround || surround === 'slide') {
        colour = getComputedStyle(slide).backgroundColor;
        if (!colour || colour === 'transparent' || /,\s*0\)$/.test(colour)) colour = '#ffffff';
      }
      root.style.setProperty('--deck-surround-color', colour);
    };
    const toggleFullscreen = () => {
      const change = document.fullscreenElement ? document.exitFullscreen() : root.requestFullscreen?.();
      change?.catch?.(() => {});
    };
    const goTo = (position, updateHash = true) => {
      if (!Number.isFinite(position)) return;
      index = Math.max(0, Math.min(slides.length - 1, Math.trunc(position)));
      slides.forEach((slide, position) => {
        const active = position === index;
        slide.classList.toggle('is-active', active);
        slide.hidden = !active;
        slide.inert = !active;
        slide.setAttribute('aria-hidden', String(!active));
      });
      progressButtons.forEach((button, position) => {
        const active = position === index;
        button.classList.toggle('is-active', active);
        if (active) button.setAttribute('aria-current', 'step');
        else button.removeAttribute('aria-current');
      });
      paintSurround(slides[index]);
      counter.textContent = `${index + 1} / ${slides.length}`;
      announcement.textContent = slides[index].getAttribute('aria-label');
      if (updateHash) history.replaceState(null, '', `#slide-${index + 1}`);
      document.dispatchEvent(new CustomEvent('deck:slidechange', { detail: { index, count: slides.length } }));
    };
    const hashIndex = () => {
      let hash;
      try { hash = decodeURIComponent(location.hash.slice(1)); } catch { return 0; }
      const match = /^slide-(\d+)$/.exec(hash);
      return match ? Number(match[1]) - 1 : Math.max(0, slides.findIndex(slide => slide.id === hash));
    };
    const isInteractive = target => target instanceof Element && (target.isContentEditable === true || Boolean(target.closest('input, textarea, select, button, [contenteditable="true"], [data-deck-interactive]')));
    const isProgressControl = target => target instanceof Element && Boolean(target.closest('.deck-progress-segment'));
    document.addEventListener('keydown', event => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
      if (isInteractive(event.target) && !isProgressControl(event.target)) return;
      if (isProgressControl(event.target) && [' ', 'Enter'].includes(event.key)) return;
      // event.code keeps the shortcut on the same key in any keyboard layout.
      if (event.code === 'KeyF' && !event.shiftKey) { event.preventDefault(); toggleFullscreen(); return; }
      let destination;
      if (['ArrowRight', 'ArrowDown', 'PageDown'].includes(event.key) || (event.key === ' ' && !event.shiftKey)) destination = index + 1;
      else if (['ArrowLeft', 'ArrowUp', 'PageUp'].includes(event.key) || (event.key === ' ' && event.shiftKey)) destination = index - 1;
      else if (event.key === 'Home') destination = 0;
      else if (event.key === 'End') destination = slides.length - 1;
      if (destination !== undefined) { event.preventDefault(); goTo(destination); }
    });
    document.addEventListener('wheel', event => {
      if (event.defaultPrevented || event.ctrlKey || (isInteractive(event.target) && !isProgressControl(event.target))) return;
      if (Math.abs(event.deltaY) < Math.abs(event.deltaX)) return;
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? innerHeight : 1;
      const distance = event.deltaY * unit;
      if (Math.abs(distance) < 28) return;
      event.preventDefault();
      const direction = Math.sign(distance);
      const now = performance.now();
      // Filter duplicate burst events without swallowing the next wheel detent.
      // A deliberate reversal must respond immediately.
      if (direction === wheelDirection && now - lastWheel < 90) return;
      lastWheel = now;
      wheelDirection = direction;
      goTo(index + direction);
    }, { passive: false });
    window.addEventListener('resize', fit);
    document.addEventListener('fullscreenchange', fit);
    fullscreenMode.addEventListener('change', fit);
    window.addEventListener('hashchange', () => goTo(hashIndex(), false));
    window.moexDeck = Object.freeze({
      goTo,
      next: () => goTo(index + 1),
      previous: () => goTo(index - 1),
      toggleFullscreen,
      get index() { return index; },
      get length() { return slides.length; }
    });
    fit();
    goTo(hashIndex());
    document.documentElement.dataset.deckReady = 'true';
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
})();
