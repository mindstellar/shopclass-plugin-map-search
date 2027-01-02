/*
 * This file is part of the Map Search plugin for Shopclass.
 * Copyright (c) 2026 Navjot Tomer (Mindstellar) and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 *
 * The listings map: reads its config block, draws MapLibre with clustered pins, loads the pins
 * for the view after each move, and keeps the "Search this area" link on the view's box.
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    api.start();
  }
})(this, function () {
  'use strict';

  var DEBOUNCE = 350;
  var SOURCE = 'map-search';
  var WORLD = [-180, -90, 180, 90];
  var FIT_PADDING = 50;
  var FIT_MAX_ZOOM = 13;
  var SINGLE_ZOOM = 12;
  var OPS = ['get', 'literal', 'case', 'match', 'coalesce', 'step', 'interpolate', 'concat', 'to-string'];

  function round(n, up) {
    var f = up ? Math.ceil(n * 1e4 - 1e-6) : Math.floor(n * 1e4 + 1e-6);
    return f / 1e4;
  }

  function wrap(lng) {
    return ((lng + 180) % 360 + 360) % 360 - 180;
  }

  /** The view's edges as a bbox core takes: longitudes within ±180, west past east across the date line. */
  function boxFromBounds(west, south, east, north) {
    var s = Math.max(-90, round(south, false));
    var n = Math.min(90, round(north, true));
    if (east - west >= 360) {
      return [-180, s, 180, n];
    }
    var w = round(wrap(west), false);
    var e = round(wrap(east), true);
    if (e === -180 && east > west) {
      e = 180;
    }
    w = Math.max(-180, w);
    e = Math.min(180, e);
    return [w, s, e, n];
  }

  function bboxText(box) {
    return box.map(function (n) {
      var t = String(Number(n.toFixed(4)));
      return t === '-0' ? '0' : t;
    }).join(',');
  }

  /** A same-site http(s) address, or '' for anything else. */
  function safeUrl(url, base) {
    if (typeof url !== 'string' || url === '') return '';
    try {
      var u = new URL(url, base);
      return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : '';
    } catch (e) {
      return '';
    }
  }

  // No `compact`: MapLibre folds the credits behind a button on a map 640 px wide or less.
  function creditOptions(credit) {
    return { customAttribution: credit };
  }

  // A narrow map shows its credits at first; fold them as MapLibre does when the map is moved.
  function foldCredit(container) {
    var shown = container.querySelector('.maplibregl-compact-show');
    if (shown) shown.classList.remove('maplibregl-compact-show');
  }

  function searchHref(template, token, box) {
    if (!template || !token || template.indexOf(token) === -1) return '';
    return template.split(token).join(bboxText(box));
  }

  function pinsUrl(base, params, box, locale, origin) {
    var u = new URL(base, origin);
    Object.keys(params || {}).forEach(function (key) {
      var v = params[key];
      if (v !== null && typeof v === 'object') {
        var list = Array.isArray(v);
        Object.keys(v).forEach(function (k) {
          u.searchParams.append(key + (list ? '[]' : '[' + k + ']'), String(v[k]));
        });
      } else if (v !== undefined && v !== null && v !== '') {
        u.searchParams.set(key, String(v));
      }
    });
    u.searchParams.set('bbox', bboxText(box));
    if (locale) u.searchParams.set('hl', locale);
    return u.href;
  }

  function geojson(pins) {
    return {
      type: 'FeatureCollection',
      features: (pins || []).filter(function (p) {
        return p && isFinite(p.lat) && isFinite(p.lng);
      }).map(function (p) {
        return {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [Number(p.lng), Number(p.lat)] },
          properties: {
            id: p.id, title: String(p.title || ''), price: p.price ? String(p.price) : '',
            url: String(p.url || ''), thumb: p.thumb ? String(p.thumb) : '', approx: !!p.approx
          }
        };
      })
    };
  }

  // Only shorten exact thousands with unambiguous English grouping. The popup keeps the full price.
  function pinPrice(price, locale) {
    if (!/^en(?:[-_]US)?$/i.test(locale)) return price;
    var match = /^([^\d.,]*)(\d{1,3}(?:,\d{3})*,000)([^\d.,]*)$/.exec(price);
    if (!match) return price;
    var n = Number(match[2].replace(/,/g, ''));
    if (!Number.isSafeInteger(n) || n < 100000) return price;
    return match[1] + (n >= 1000000 ? (n / 1000000) + 'M' : (n / 1000) + 'K') + match[3];
  }

  // Label only visible, unclustered pins. A crowded or unpriced pin keeps its normal dot.
  function priceMarkers(el, map, gl, locale, open) {
    var markers = new Map();
    var dirty = true;
    var highlighted = null;
    el.addEventListener('map-search:highlight', function (event) {
      var id = Number(event.detail && event.detail.id) || null;
      if (highlighted === id) return;
      highlighted = id;
      refresh();
      map.triggerRepaint();
    });
    function refresh() { dirty = true; }
    map.on('moveend', refresh);
    map.on('sourcedata', function (e) { if (e.sourceId === SOURCE) refresh(); });
    map.on('resize', refresh);
    map.on('render', function () {
      // A style switch renders once before the pins are back; keep the buttons until then.
      if (!dirty || map.isMoving() || !map.getLayer(SOURCE + '-pins') || !map.isSourceLoaded(SOURCE)) return;
      dirty = false;
      var canvas = map.getCanvas();
      var right = canvas.clientWidth;
      var bottom = canvas.clientHeight;
      var next = new Map();
      var boxes = [];
      var pins = map.queryRenderedFeatures({ layers: [SOURCE + '-pins', SOURCE + '-clusters'] });
      pins.forEach(function (f) {
        var p = f.properties;
        var point = map.project(f.geometry.coordinates);
        boxes.push({ id: p.id, x: point.x, y: point.y, w: p.point_count ? 25 : 9, h: p.point_count ? 25 : 9 });
      });
      pins.forEach(function (f, index) {
        var p = f.properties;
        if (!p.price || next.has(p.id)) return;
        var label = pinPrice(p.price, locale);
        if (label.length > 14) return;
        var box = boxes[index];
        var width = 12 + label.length * 4.5;
        if (box.x < width || box.x > right - width || box.y < 18 || box.y > bottom - 18) return;
        var active = highlighted === p.id;
        var crowded = boxes.some(function (other) {
          return other.id !== p.id && Math.abs(other.x - box.x) < other.w + width && Math.abs(other.y - box.y) < other.h + 18;
        });
        if (crowded && !active) return;
        // A crowded price shows only while highlighted, so it must not push its neighbours away.
        if (!crowded) {
          box.w = width;
          box.h = 18;
        }
        var marker = markers.get(p.id);
        if (!marker) {
          var button = document.createElement('button');
          button.type = 'button';
          button.className = 'map-search-price';
          button.dataset.listingId = p.id;
          button.addEventListener('click', function (e) {
            e.stopPropagation();
            open(marker.feature);
          });
          marker = new gl.Marker({ element: button });
        }
        marker.feature = f;
        marker.setLngLat(f.geometry.coordinates);
        if (!markers.has(p.id)) marker.addTo(map);
        var node = marker.getElement();
        node.classList.toggle('is-highlighted', active);
        if (node.textContent !== label) node.textContent = label;
        node.setAttribute('aria-label', p.price + ' · ' + p.title);
        next.set(p.id, marker);
      });
      markers.forEach(function (marker, id) { if (!next.has(id)) marker.remove(); });
      markers = next;
    });
  }

  function format(text, n) {
    return String(text).replace('%d', String(n));
  }

  function isDark(doc, win) {
    var h = doc.documentElement;
    var t = (h.getAttribute('data-theme') || h.getAttribute('data-bs-theme') || '').toLowerCase();
    if (t === 'dark') return true;
    if (t === 'light') return false;
    if (h.classList.contains('dark')) return true;
    return !!(win.matchMedia && win.matchMedia('(prefers-color-scheme: dark)').matches);
  }

  /** The font the style's own labels use, so the cluster counts have glyphs. */
  function styleFont(style) {
    if (!style || !style.glyphs || !Array.isArray(style.layers)) return null;
    for (var i = 0; i < style.layers.length; i++) {
      var l = style.layers[i];
      var f = l.type === 'symbol' && l.layout ? l.layout['text-font'] : null;
      if (Array.isArray(f) && f.length && OPS.indexOf(f[0]) === -1 && f.every(function (x) { return typeof x === 'string'; })) return f;
    }
    return null;
  }

  function popupNode(p, text) {
    var href = safeUrl(p.url, location.href);
    var box = document.createElement(href ? 'a' : 'div');
    box.className = 'map-search-popup';
    if (href) box.href = href;
    var thumb = safeUrl(p.thumb, location.href);
    if (thumb) {
      var img = document.createElement('img');
      img.src = thumb;
      img.alt = '';
      img.width = 64;
      img.height = 64;
      img.loading = 'lazy';
      box.appendChild(img);
    }
    var body = document.createElement('span');
    body.className = 'map-search-popup-body';
    var title = document.createElement('strong');
    title.textContent = p.title;
    body.appendChild(title);
    if (p.price) {
      var price = document.createElement('span');
      price.className = 'map-search-popup-price';
      price.textContent = p.price;
      body.appendChild(price);
    }
    if (p.approx === true || p.approx === 'true') {
      var approx = document.createElement('small');
      approx.textContent = text.approx;
      body.appendChild(approx);
    }
    box.appendChild(body);
    return box;
  }

  /**
   * Tell the page a pin was clicked: a cancelable 'map-search:pin' event on the map, with the
   * listing's id, url and title. False when a listener called preventDefault, so no popup opens.
   */
  function pinEvent(el, p, base) {
    var ev = new CustomEvent('map-search:pin', {
      bubbles: true,
      cancelable: true,
      detail: { id: p.id, url: safeUrl(p.url, base), title: String(p.title || '') }
    });
    return el.dispatchEvent(ev);
  }

  /** How the map opens: the search's box, a near point, the admin's centre, else fit to the listings. */
  function startPlan(cfg) {
    if (Array.isArray(cfg.box) && cfg.box.length === 4) {
      var east = cfg.box[2] < cfg.box[0] ? cfg.box[2] + 360 : cfg.box[2];
      return { mode: 'box', bounds: [[cfg.box[0], cfg.box[1]], [east, cfg.box[3]]] };
    }
    if (Array.isArray(cfg.near) && cfg.near.length === 2) {
      return { mode: 'near', center: [cfg.near[1], cfg.near[0]], zoom: Math.max(cfg.zoom, 9) };
    }
    if (Array.isArray(cfg.center) && cfg.center.length === 2) {
      return { mode: 'centre', center: [cfg.center[1], cfg.center[0]], zoom: cfg.zoom };
    }
    return { mode: 'fit', center: [0, 20], zoom: 1.5 };
  }

  /** Move the map to show the pins. False, and no move, when there are none. */
  function fitPins(map, pins, reduced) {
    var w = Infinity, s = Infinity, e = -Infinity, n = -Infinity, count = 0;
    (pins || []).forEach(function (p) {
      if (!p || typeof p.lat !== 'number' || typeof p.lng !== 'number') return;
      count++;
      w = Math.min(w, p.lng); e = Math.max(e, p.lng);
      s = Math.min(s, p.lat); n = Math.max(n, p.lat);
    });
    if (count === 0) return false;
    if (w === e && s === n) {
      var one = { center: [w, s], zoom: SINGLE_ZOOM };
      if (reduced) map.jumpTo(one); else map.easeTo(one);
      return true;
    }
    map.fitBounds([[w, s], [e, n]], { padding: FIT_PADDING, maxZoom: FIT_MAX_ZOOM, animate: !reduced });
    return true;
  }

  /** A colour as plain rgb: the map cannot read light-dark(), color-mix() or oklab values. */
  function plainRgb(doc, css) {
    try {
      var cv = doc.createElement('canvas');
      cv.width = cv.height = 1;
      var cx = cv.getContext('2d');
      cx.fillStyle = '#000';
      cx.fillStyle = css;
      cx.fillRect(0, 0, 1, 1);
      var d = cx.getImageData(0, 0, 1, 1).data;
      return d[3] === 255 ? 'rgb(' + d[0] + ',' + d[1] + ',' + d[2] + ')' : 'rgba(' + d[0] + ',' + d[1] + ',' + d[2] + ',' + (d[3] / 255).toFixed(3) + ')';
    } catch (e) {
      return css;
    }
  }

  /** The colour a custom property gives on el, for the scheme el is in; the fallback when it gives none. */
  function colour(el, name, fallback) {
    var doc = el.ownerDocument;
    var win = doc.defaultView;
    var v = win.getComputedStyle(el).getPropertyValue(name).trim();
    if (!v) return fallback;
    var probe = doc.createElement('span');
    probe.style.color = v;
    if (!probe.style.color) return fallback;
    el.appendChild(probe);
    var resolved = win.getComputedStyle(probe).color;
    el.removeChild(probe);
    return resolved ? plainRgb(doc, resolved) : fallback;
  }

  function init(el) {
    var cfgEl = el.querySelector('.map-search-config');
    var canvas = el.querySelector('.map-search-canvas');
    var status = el.querySelector('.map-search-status');
    var area = el.querySelector('.map-search-area');
    var bar = el.querySelector('.map-search-bar');
    var cfg;
    try {
      cfg = JSON.parse(cfgEl.textContent);
    } catch (e) {
      return;
    }
    var text = cfg.text || {};
    var gl = window.maplibregl;
    if (!gl || !canvas) {
      status.textContent = text.noMap || '';
      return;
    }

    var dark = isDark(document, window);
    var styleFor = function (d) { return d && cfg.styleDark ? cfg.styleDark : cfg.style; };
    var opts = {
      container: canvas,
      style: styleFor(dark),
      attributionControl: false,
      locale: {
        'NavigationControl.ZoomIn': text.zoomIn,
        'NavigationControl.ZoomOut': text.zoomOut,
        'NavigationControl.ResetBearing': text.compass,
        'AttributionControl.ToggleAttribution': text.credits,
        'Popup.Close': text.close
      }
    };
    var plan = startPlan(cfg);
    if (plan.mode === 'box') {
      opts.bounds = plan.bounds;
    } else {
      opts.center = plan.center;
      opts.zoom = plan.zoom;
    }

    var map;
    el.classList.add('is-ready');
    try {
      map = new gl.Map(opts);
    } catch (e) {
      el.classList.remove('is-ready');
      status.textContent = text.noMap || '';
      return;
    }
    map.getCanvas().setAttribute('aria-label', text.map || '');
    map.addControl(new gl.NavigationControl({ showCompass: false }), 'top-right');
    map.addControl(new gl.AttributionControl(creditOptions(cfg.credit)), 'bottom-right');
    el.dispatchEvent(new CustomEvent('map-search:ready', { detail: { map: map } }));
    setTimeout(function () { foldCredit(el); }, 5000);

    function scheme() {
      var d = isDark(document, window);
      if (d === dark) return;
      var before = styleFor(dark);
      dark = d;
      if (styleFor(d) !== before) {
        map.setStyle(styleFor(d), { diff: false });
      } else if (!cfg.nearby) {
        recolour();
      }
    }
    if (window.MutationObserver) {
      new MutationObserver(scheme).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-bs-theme', 'class'] });
    }
    if (window.matchMedia) {
      var mq = window.matchMedia('(prefers-color-scheme: dark)');
      if (mq.addEventListener) mq.addEventListener('change', scheme);
    }
    if (cfg.nearby) return;

    var data = geojson([]);
    var fitting = plan.mode === 'fit';
    var adoptStart = false;
    var startBox = Array.isArray(cfg.box) ? bboxText(cfg.box) : (fitting ? bboxText(WORLD) : '');
    var cache = {};
    var keys = [];
    var timer = 0;
    var aborter = null;
    var popup = null;

    function colours() {
      return {
        pin: colour(el, '--map-search-pin', '#c2410c'),
        cluster: colour(el, '--map-search-cluster', '#1d4ed8'),
        text: colour(el, '--map-search-cluster-text', '#ffffff'),
        ring: colour(el, '--map-search-ring', '#ffffff')
      };
    }

    function recolour() {
      var c = colours();
      if (map.getLayer(SOURCE + '-clusters')) {
        map.setPaintProperty(SOURCE + '-clusters', 'circle-color', c.cluster);
        map.setPaintProperty(SOURCE + '-clusters', 'circle-stroke-color', c.ring);
      }
      if (map.getLayer(SOURCE + '-count')) map.setPaintProperty(SOURCE + '-count', 'text-color', c.text);
      if (map.getLayer(SOURCE + '-pins')) {
        map.setPaintProperty(SOURCE + '-pins', 'circle-color', c.pin);
        map.setPaintProperty(SOURCE + '-pins', 'circle-stroke-color', c.ring);
      }
    }

    function addLayers() {
      if (map.getSource(SOURCE)) return;
      var c = colours();
      map.addSource(SOURCE, { type: 'geojson', data: data, cluster: true, clusterRadius: 50, clusterMaxZoom: 14 });
      map.addLayer({
        id: SOURCE + '-clusters', type: 'circle', source: SOURCE, filter: ['has', 'point_count'],
        paint: {
          'circle-color': c.cluster,
          'circle-radius': ['step', ['get', 'point_count'], 15, 10, 19, 50, 24],
          'circle-stroke-width': 2, 'circle-stroke-color': c.ring
        }
      });
      var font = styleFont(map.getStyle());
      if (font) {
        map.addLayer({
          id: SOURCE + '-count', type: 'symbol', source: SOURCE, filter: ['has', 'point_count'],
          layout: { 'text-field': ['get', 'point_count_abbreviated'], 'text-font': font, 'text-size': 12, 'text-allow-overlap': true },
          paint: { 'text-color': c.text }
        });
      }
      map.addLayer({
        id: SOURCE + '-pins', type: 'circle', source: SOURCE, filter: ['!', ['has', 'point_count']],
        paint: { 'circle-color': c.pin, 'circle-radius': 7, 'circle-stroke-width': 2, 'circle-stroke-color': c.ring }
      });
    }

    function show(pins, more, cap) {
      data = geojson(pins);
      var src = map.getSource(SOURCE);
      if (src) src.setData(data);
      var n = data.features.length;
      status.classList.toggle('map-search-count', n > 0 && !more);
      status.textContent = n === 0 ? text.none : (more ? format(text.more, cap) : format(text.count, n));
    }

    function load() {
      var box = WORLD;
      if (!fitting) {
        var b = map.getBounds();
        box = boxFromBounds(b.getWest(), b.getSouth(), b.getEast(), b.getNorth());
      }
      if (adoptStart) {
        adoptStart = false;
        startBox = bboxText(box);
      }
      var href = searchHref(cfg.search, cfg.token, box);
      if (area && href && safeUrl(href, location.href)) {
        area.href = href;
        if (bboxText(box) !== startBox) area.hidden = false;
      }
      var url = pinsUrl(cfg.pins, cfg.params, box, cfg.locale, location.href);
      if (cache[url]) {
        show(cache[url].pins, cache[url].more, cache[url].cap);
        settleFit(cache[url].pins);
        return;
      }
      if (aborter) aborter.abort();
      aborter = typeof AbortController === 'function' ? new AbortController() : null;
      status.classList.remove('map-search-count');
      status.textContent = text.loading;
      fetch(url, { headers: { Accept: 'application/json' }, credentials: 'same-origin', signal: aborter ? aborter.signal : undefined })
        .then(function (r) { return r.ok ? r.json() : Promise.reject(new Error(String(r.status))); })
        .then(function (d) {
          cache[url] = d;
          keys.push(url);
          if (keys.length > 30) delete cache[keys.shift()];
          show(d.pins, d.more, d.cap);
          settleFit(d.pins);
        })
        .catch(function (e) {
          if (e && e.name === 'AbortError') return;
          status.textContent = text.error;
          fitting = false;
        });
    }

    function settleFit(pins) {
      if (!fitting) return;
      fitting = false;
      adoptStart = true;
      var reduced = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
      if (!fitPins(map, pins, reduced)) adoptStart = false;
    }

    function later() {
      if (fitting) return;
      clearTimeout(timer);
      timer = setTimeout(load, DEBOUNCE);
    }

    map.on('style.load', addLayers);
    map.on('load', load);
    map.on('moveend', later);

    map.on('click', SOURCE + '-clusters', function (e) {
      var f = e.features && e.features[0];
      if (!f) return;
      Promise.resolve(map.getSource(SOURCE).getClusterExpansionZoom(f.properties.cluster_id)).then(function (z) {
        map.easeTo({ center: f.geometry.coordinates, zoom: z });
      }).catch(function () {});
    });
    function openPin(f) {
      if (popup) popup.remove();
      if (!pinEvent(el, f.properties, location.href)) return;
      popup = new gl.Popup({ offset: 12, maxWidth: '280px' })
        .setLngLat(f.geometry.coordinates.slice())
        .setDOMContent(popupNode(f.properties, text))
        .addTo(map);
      popup.on('close', function () {
        el.dispatchEvent(new CustomEvent('map-search:close', { detail: { id: f.properties.id } }));
      });
      var top = (bar ? bar.getBoundingClientRect().bottom : canvas.getBoundingClientRect().top) + 8;
      var gap = popup.getElement().getBoundingClientRect().top - top;
      if (gap < 0) map.panBy([0, gap]);
    }
    map.on('click', SOURCE + '-pins', function (e) {
      if (e.features && e.features[0]) openPin(e.features[0]);
    });
    if (cfg.priceLabels) priceMarkers(el, map, gl, cfg.locale, openPin);
    [SOURCE + '-clusters', SOURCE + '-pins'].forEach(function (id) {
      map.on('mouseenter', id, function () { map.getCanvas().style.cursor = 'pointer'; });
      map.on('mouseleave', id, function () { map.getCanvas().style.cursor = ''; });
    });


  }

  function start() {
    var scriptUrl = document.currentScript && document.currentScript.src;
    function allowed(url, file) {
      // An optimiser may serve this script from a bundle outside the plugin.
      var local = '/oc-content/plugins/map-search/assets/maplibre/' + file;
      if (url.origin === location.origin && url.pathname.endsWith(local)
        && location.pathname.startsWith(url.pathname.slice(0, -local.length) + '/')) return true;
      if (!scriptUrl || !new URL(scriptUrl).pathname.endsWith('/map-search/assets/map-search.js')) return false;
      var asset = new URL('maplibre/' + file, scriptUrl);
      return url.origin === asset.origin && url.pathname === asset.pathname;
    }

    function load(el) {
      var js = new URL(el.dataset.mapLazy, document.baseURI);
      var css = new URL(el.dataset.mapCss, document.baseURI);
      if (!allowed(js, 'maplibre-gl.js') || !allowed(css, 'maplibre-gl.css')) {
        el.dispatchEvent(new CustomEvent('map-search:error'));
        return;
      }
      var style = document.createElement('link');
      style.rel = 'stylesheet';
      style.href = css.href;
      var script = document.createElement('script');
      script.src = js.href;
      var add = function (node) {
        return new Promise(function (resolve, reject) {
          node.onload = resolve;
          node.onerror = reject;
          document.head.appendChild(node);
        });
      };
      Promise.all([add(style), window.maplibregl || add(script)]).then(function () {
        init(el);
        if (!el.classList.contains('is-ready')) throw new Error();
      }).catch(function () {
        el.dispatchEvent(new CustomEvent('map-search:error'));
      });
    }

    var run = function () {
      var el = document.querySelector('[data-map-search]');
      if (!el) return;
      if (!el.hasAttribute('data-map-lazy')) return init(el);
      function whenReady() {
        if (window.requestIdleCallback) window.requestIdleCallback(function () { load(el); }, { timeout: 1000 });
        else window.setTimeout(function () { load(el); }, 0);
      }
      if (!window.IntersectionObserver) return whenReady();
      var observer = new IntersectionObserver(function (entries) {
        if (!entries.some(function (entry) { return entry.isIntersecting; })) return;
        observer.disconnect();
        whenReady();
      });
      observer.observe(el);
    };
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', run);
    } else {
      run();
    }
  }

  return {
    start: start,
    startPlan: startPlan,
    pinEvent: pinEvent,
    fitPins: fitPins,
    boxFromBounds: boxFromBounds,
    bboxText: bboxText,
    searchHref: searchHref,
    creditOptions: creditOptions,
    foldCredit: foldCredit,
    pinsUrl: pinsUrl,
    geojson: geojson,
    pinPrice: pinPrice,
    safeUrl: safeUrl,
    styleFont: styleFont,
    isDark: isDark,
    colour: colour
  };
});
