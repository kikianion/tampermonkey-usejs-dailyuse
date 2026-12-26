// ==UserScript==
// @name         Dim Bright Images, White Text, Buttons, Borders & SVG Icons (Realtime Slider)
// @namespace    local.dim-images
// @version      1.8
// @description  Lowers image lightness and scales white/near-white text, button backgrounds, borders, and inline SVG icons/logos in real time, with per-site enable/disable in the Tampermonkey popup menu
// @match        *://*/*
// @grant        GM_addStyle
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @grant        GM_unregisterMenuCommand
// @run-at       document-idle
// @updateURL    https://raw.githubusercontent.com/kikianion/tampermonkey-usejs-dailyuse/refs/heads/main/dim_slider.user.js
// @downloadURL  https://raw.githubusercontent.com/kikianion/tampermonkey-usejs-dailyuse/refs/heads/main/dim_slider.user.js
// ==/UserScript==

(function () {
  'use strict';

  const HOST = location.hostname || location.href;
  const BRIGHTNESS_KEY = 'tm_img_brightness';
  const SITE_ENABLED_MAP_KEY = 'tm_site_enabled_map';
  const DEFAULT_ENABLED = true;

  const savedBrightness = Number(GM_getValue(BRIGHTNESS_KEY, 0.75));
  const initialBrightness = Number.isFinite(savedBrightness)
    ? Math.min(1, Math.max(0.2, savedBrightness))
    : 0.75;

  function loadSiteEnabledMap() {
    const raw = GM_getValue(SITE_ENABLED_MAP_KEY, {});
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      return raw;
    }
    if (typeof raw === 'string') {
      try {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return parsed;
        }
      } catch (_) {}
    }
    return {};
  }

  const siteEnabledMap = loadSiteEnabledMap();
  let isEnabled = Object.prototype.hasOwnProperty.call(siteEnabledMap, HOST)
    ? Boolean(siteEnabledMap[HOST])
    : DEFAULT_ENABLED;

  // Threshold (0-255) for treating computed color/background/border/SVG fill/stroke as white/near-white
  const WHITE_MIN_CHANNEL = 200;

  const BORDER_SIDES = [
    ['borderTopWidth', 'borderTopColor', 'border-top-color'],
    ['borderRightWidth', 'borderRightColor', 'border-right-color'],
    ['borderBottomWidth', 'borderBottomColor', 'border-bottom-color'],
    ['borderLeftWidth', 'borderLeftColor', 'border-left-color'],
  ];

  // Stores original RGB/alpha for matched elements
  const whiteTextMap = new Map();
  const whiteBgMap = new Map();
  // Map<Element, Array<[cssProp, [r, g, b, a]]>>
  const whiteBorderMap = new Map();
  const whiteSvgMap = new Map();

  let siteMenuCommandId = null;

  const effectiveBrightness = isEnabled ? initialBrightness : 1;
  document.documentElement.style.setProperty('--tm-img-brightness', String(effectiveBrightness));

  GM_addStyle(`
    :root {
      --tm-img-brightness: ${effectiveBrightness};
    }

    html.tm-dim-active img,
    html.tm-dim-active picture > source,
    html.tm-dim-active video,
    html.tm-dim-active svg image,
    html.tm-dim-active img:hover,
    html.tm-dim-active video:hover,
    html.tm-dim-active picture:hover > source,
    html.tm-dim-active svg:hover image {
      filter: brightness(var(--tm-img-brightness)) contrast(1.05) !important;
    }

    #tm-dim-wrap {
      position: fixed;
      right: 14px;
      bottom: 14px;
      z-index: 2147483647;
      display: flex;
      align-items: center;
      gap: 8px;
      font-family: system-ui, sans-serif;
    }

    #tm-dim-toggle {
      width: 32px;
      height: 32px;
      padding: 0;
      display: grid;
      place-items: center;
      background: rgba(20, 20, 20, 0.72);
      color: #cfcfcf;
      border: 1px solid rgba(207, 207, 207, 0.45);
      border-radius: 6px;
      cursor: pointer;
    }

    #tm-dim-wrap:not(.enabled) #tm-dim-toggle {
      opacity: 0.55;
      border-style: dashed;
    }

    #tm-dim-panel {
      display: none;
      align-items: center;
      gap: 8px;
      padding: 6px 10px;
      background: rgba(20, 20, 20, 0.9);
      color: #e5e5e5;
      border: 1px solid rgba(207, 207, 207, 0.35);
      border-radius: 6px;
      font-size: 12px;
    }

    #tm-dim-wrap.open #tm-dim-panel {
      display: flex;
    }

    #tm-dim-site-toggle {
      padding: 2px 7px;
      border-radius: 4px;
      border: 1px solid rgba(207, 207, 207, 0.4);
      background: rgba(255, 255, 255, 0.08);
      color: #e5e5e5;
      font-size: 11px;
      cursor: pointer;
      white-space: nowrap;
    }

    #tm-dim-site-toggle[aria-pressed="true"] {
      background: rgba(140, 200, 140, 0.22);
      border-color: rgba(140, 200, 140, 0.65);
      color: #dff5df;
    }

    #tm-dim-slider {
      width: 110px;
      cursor: pointer;
      accent-color: #9e9e9e;
    }

    #tm-dim-slider:disabled {
      opacity: 0.45;
      cursor: not-allowed;
    }

    #tm-dim-val {
      min-width: 34px;
      text-align: right;
      font-variant-numeric: tabular-nums;
    }
  `);

  const wrap = document.createElement('div');
  wrap.id = 'tm-dim-wrap';

  function parseRgba(colorStr) {
    if (!colorStr || colorStr === 'none') return null;
    const match = colorStr.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+))?\s*\)$/i);
    if (!match) return null;
    return [
      Number(match[1]),
      Number(match[2]),
      Number(match[3]),
      match[4] === undefined ? 1 : Number(match[4]),
    ];
  }

  function isWhiteLike([r, g, b, a]) {
    if (a <= 0.05) return false;
    return r >= WHITE_MIN_CHANNEL && g >= WHITE_MIN_CHANNEL && b >= WHITE_MIN_CHANNEL;
  }

  function formatScaledRgba([r, g, b, a], factor) {
    const sr = Math.round(r * factor);
    const sg = Math.round(g * factor);
    const sb = Math.round(b * factor);
    return a < 1
      ? `rgba(${sr}, ${sg}, ${sb}, ${a})`
      : `rgb(${sr}, ${sg}, ${sb})`;
  }

  function registerIfWhite(el, factor) {
    if (!(el instanceof Element) || wrap.contains(el)) return;
    const cs = getComputedStyle(el);

    if (!whiteTextMap.has(el)) {
      const textRgba = parseRgba(cs.color);
      if (textRgba && isWhiteLike(textRgba)) {
        whiteTextMap.set(el, textRgba);
        if (isEnabled) {
          el.style.setProperty('color', formatScaledRgba(textRgba, factor), 'important');
        }
      }
    }

    if (el instanceof SVGElement) {
      if (!whiteSvgMap.has(el)) {
        const matchedSvg = [];
        const fillRgba = parseRgba(cs.fill);
        if (fillRgba && isWhiteLike(fillRgba)) {
          matchedSvg.push(['fill', fillRgba]);
          if (isEnabled) {
            el.style.setProperty('fill', formatScaledRgba(fillRgba, factor), 'important');
          }
        }
        const strokeRgba = parseRgba(cs.stroke);
        if (strokeRgba && isWhiteLike(strokeRgba)) {
          matchedSvg.push(['stroke', strokeRgba]);
          if (isEnabled) {
            el.style.setProperty('stroke', formatScaledRgba(strokeRgba, factor), 'important');
          }
        }
        if (matchedSvg.length > 0) {
          whiteSvgMap.set(el, matchedSvg);
        }
      }
      return;
    }

    if (!(el instanceof HTMLElement)) return;

    if (!whiteBgMap.has(el)) {
      const bgRgba = parseRgba(cs.backgroundColor);
      if (bgRgba && isWhiteLike(bgRgba)) {
        whiteBgMap.set(el, bgRgba);
        if (isEnabled) {
          el.style.setProperty('background-color', formatScaledRgba(bgRgba, factor), 'important');
        }
      }
    }

    if (!whiteBorderMap.has(el)) {
      const matchedBorders = [];
      for (let i = 0; i < BORDER_SIDES.length; i += 1) {
        const [widthProp, colorProp, cssProp] = BORDER_SIDES[i];
        if (parseFloat(cs[widthProp]) <= 0) continue;
        const borderRgba = parseRgba(cs[colorProp]);
        if (borderRgba && isWhiteLike(borderRgba)) {
          matchedBorders.push([cssProp, borderRgba]);
          if (isEnabled) {
            el.style.setProperty(cssProp, formatScaledRgba(borderRgba, factor), 'important');
          }
        }
      }
      if (matchedBorders.length > 0) {
        whiteBorderMap.set(el, matchedBorders);
      }
    }
  }

  function scanTree(root, factor) {
    if (!(root instanceof Element)) return;
    registerIfWhite(root, factor);
    const nodes = root.querySelectorAll('*');
    for (let i = 0; i < nodes.length; i += 1) {
      registerIfWhite(nodes[i], factor);
    }
  }

  function updateWhiteStyles(factor) {
    for (const [el, rgba] of whiteTextMap) {
      if (!el.isConnected) {
        whiteTextMap.delete(el);
        continue;
      }
      if (isEnabled) {
        el.style.setProperty('color', formatScaledRgba(rgba, factor), 'important');
      } else {
        el.style.removeProperty('color');
      }
    }

    for (const [el, rgba] of whiteBgMap) {
      if (!el.isConnected) {
        whiteBgMap.delete(el);
        continue;
      }
      if (isEnabled) {
        el.style.setProperty('background-color', formatScaledRgba(rgba, factor), 'important');
      } else {
        el.style.removeProperty('background-color');
      }
    }

    for (const [el, borders] of whiteBorderMap) {
      if (!el.isConnected) {
        whiteBorderMap.delete(el);
        continue;
      }
      for (let i = 0; i < borders.length; i += 1) {
        const [cssProp] = borders[i];
        if (isEnabled) {
          el.style.setProperty(cssProp, formatScaledRgba(borders[i][1], factor), 'important');
        } else {
          el.style.removeProperty(cssProp);
        }
      }
    }

    for (const [el, svgProps] of whiteSvgMap) {
      if (!el.isConnected) {
        whiteSvgMap.delete(el);
        continue;
      }
      for (let i = 0; i < svgProps.length; i += 1) {
        const [cssProp] = svgProps[i];
        if (isEnabled) {
          el.style.setProperty(cssProp, formatScaledRgba(svgProps[i][1], factor), 'important');
        } else {
          el.style.removeProperty(cssProp);
        }
      }
    }
  }

  const panel = document.createElement('div');
  panel.id = 'tm-dim-panel';

  const siteToggle = document.createElement('button');
  siteToggle.id = 'tm-dim-site-toggle';
  siteToggle.type = 'button';

  const slider = document.createElement('input');
  slider.id = 'tm-dim-slider';
  slider.type = 'range';
  slider.min = '0.20';
  slider.max = '1.00';
  slider.step = '0.01';
  slider.value = initialBrightness.toFixed(2);

  const label = document.createElement('span');
  label.id = 'tm-dim-val';

  const toggle = document.createElement('button');
  toggle.id = 'tm-dim-toggle';
  toggle.type = 'button';
  toggle.title = 'Image, white text, button, border & SVG brightness';
  toggle.innerHTML = `
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none"
         stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
      <circle cx="12" cy="12" r="4"></circle>
      <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"></path>
    </svg>
  `;

  function syncTampermonkeyMenu() {
    if (typeof GM_registerMenuCommand !== 'function') return;
    if (siteMenuCommandId !== null && typeof GM_unregisterMenuCommand === 'function') {
      GM_unregisterMenuCommand(siteMenuCommandId);
      siteMenuCommandId = null;
    }
    const menuLabel = `${isEnabled ? '✓' : '✕'} Dimming on ${HOST} (${isEnabled ? 'ON' : 'OFF'})`;
    siteMenuCommandId = GM_registerMenuCommand(menuLabel, () => {
      isEnabled = !isEnabled;
      applyEnabledState(true);
    });
  }

  function applyEnabledState(persist = false) {
    const val = Number(slider.value);
    document.documentElement.classList.toggle('tm-dim-active', isEnabled);
    document.documentElement.style.setProperty(
      '--tm-img-brightness',
      isEnabled ? val.toFixed(2) : '1'
    );

    wrap.classList.toggle('enabled', isEnabled);
    siteToggle.setAttribute('aria-pressed', String(isEnabled));
    siteToggle.textContent = isEnabled ? 'ON' : 'OFF';
    siteToggle.title = `Toggle dimming on ${HOST}`;
    slider.disabled = !isEnabled;
    label.textContent = isEnabled ? `${Math.round(val * 100)}%` : 'OFF';

    updateWhiteStyles(val);
    syncTampermonkeyMenu();

    if (persist) {
      const updated = loadSiteEnabledMap();
      updated[HOST] = isEnabled;
      GM_setValue(SITE_ENABLED_MAP_KEY, updated);
    }
  }

  toggle.addEventListener('click', () => {
    wrap.classList.toggle('open');
  });

  siteToggle.addEventListener('click', () => {
    isEnabled = !isEnabled;
    applyEnabledState(true);
  });

  slider.addEventListener('input', () => {
    const val = Number(slider.value);
    if (isEnabled) {
      document.documentElement.style.setProperty('--tm-img-brightness', val.toFixed(2));
      updateWhiteStyles(val);
      label.textContent = `${Math.round(val * 100)}%`;
    }
  });

  slider.addEventListener('change', () => {
    GM_setValue(BRIGHTNESS_KEY, Number(slider.value));
  });

  panel.append(siteToggle, slider, label);
  wrap.append(panel, toggle);
  document.body.appendChild(wrap);

  applyEnabledState(false);
  scanTree(document.body, Number(slider.value));

  const observer = new MutationObserver((mutations) => {
    if (!isEnabled) return;
    const current = Number(slider.value);
    for (let i = 0; i < mutations.length; i += 1) {
      const added = mutations[i].addedNodes;
      for (let j = 0; j < added.length; j += 1) {
        if (added[j].nodeType === Node.ELEMENT_NODE) {
          scanTree(added[j], current);
        }
      }
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });
})();