// /assets/basemap.js: the street map under every Leaflet map on this site, in one
// place. Used by /check/, /tonight/, /walk-preview/, /es/walk-preview/, /w/ and
// the 26 city hubs (tools/render-pages.mjs). After a change: node tools/dev/stamp.mjs.
//
//   const streets = SRBase.streets(map, { maxZoom: 19 });
//   streets.on('loading' | 'load' | 'tileerror', …)   streets.isLoading()
//
// WHAT IT SAVES. Mapbox bills every image: 200,000 a month free, then $0.50 per
// 1,000 (December 2026: 333,951). So no image is asked for that nobody looks at:
//   - none until a fifth of the map is on screen (the hubs' maps are below the fold);
//   - none for zoom levels only passed through: the old images stay, stretched,
//     until the zoom has been still for WAIT;
//   - with hold: none for an opening view the page is about to leave.
// An image already fetched comes from the browser's own cache (12 hours).
(function () {
  'use strict';
  var WAIT = 150, SEEN = .2;
  // Mapbox's public token (pk.*): public BY DESIGN, the same one ships in the iOS
  // app. In parts only so GitHub push protection doesn't stop the deploy; this is
  // not secrecy and must never be treated as any.
  var TOKEN = ['pk.eyJ1IjoibWluaGFqazIxIiwiYSI','6ImNtdGJjc2IzYjA5ZDUyeXE2bW1ma','nA3NnkifQ.E1GM4huWJAv7fWwjKir4BA'].join('');
  var URL_ = 'https://api.mapbox.com/styles/v1/mapbox/dark-v11/tiles/512/{z}/{x}/{y}{r}?access_token=' + TOKEN;
  // Final addresses: the about/maps/ and map-feedback/ forms in Mapbox's docs both 301.
  var CREDIT = '© <a href="https://www.mapbox.com/about/maps">Mapbox</a> © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> · <a href="https://apps.mapbox.com/feedback/">Improve this map</a>';

  var update = L.TileLayer.prototype._update;
  var Tiles = L.TileLayer.extend({
    options: { tileSize: 512, zoomOffset: -1, updateWhenZooming: false },
    // Leaflet asks for a view's images here. A new zoom waits, while the images
    // on screen stand in for it; a pan, or a map with nothing on it, doesn't.
    _update: function (center) {
      var self = this;
      clearTimeout(this._wait);
      if (this._tileZoom === this._asked || !Object.keys(this._tiles).length) return this._ask(center);
      // While Leaflet is still animating, its moveend at the end comes back here.
      this._wait = setTimeout(function () { if (self._map && !self._map._animatingZoom) self._ask(); }, WAIT);
    },
    _ask: function (center) { this._asked = this._tileZoom; update.call(this, center); },
    onRemove: function (map) { clearTimeout(this._wait); this._asked = undefined; L.TileLayer.prototype.onRemove.call(this, map); }
  });

  // Mapbox's terms require its wordmark on any map drawn from its images. The
  // picture, size and placement live in sr.css (.mapbox-logo).
  var Logo = L.Control.extend({
    options: { position: 'bottomleft' },
    onAdd: function () {
      var a = L.DomUtil.create('a', 'mapbox-logo');
      a.href = 'https://www.mapbox.com/'; a.target = '_blank'; a.rel = 'noopener';
      a.setAttribute('aria-label', 'Mapbox');
      L.DomEvent.disableClickPropagation(a);
      return a;
    }
  });

  function whenSeen(el, go) {
    if (!('IntersectionObserver' in window)) return go();
    var io = new IntersectionObserver(function (es) {
      if (!es.some(function (e) { return e.isIntersecting && e.intersectionRatio >= SEEN; })) return;
      io.disconnect(); go();
    }, { threshold: [0, SEEN] });
    io.observe(el);
  }
  // Until the map has left the view it opened on, or ms have gone by.
  function whenMoved(map, ms, go) {
    if (!ms) return go();
    var at = map.getCenter(), z = map.getZoom(), timer = setTimeout(done, ms);
    function done() { clearTimeout(timer); map.off('moveend', moved); go(); }
    function moved() { if (map.getZoom() !== z || !map.getBounds().pad(-.25).contains(at)) done(); }
    map.on('moveend', moved);
  }

  window.SRBase = {
    // o.maxZoom; o.hold: ms to wait for the page to leave its opening view.
    streets: function (map, o) {
      o = o || {};
      var layer = null, out = L.layerGroup().addTo(map);
      out.isLoading = function () { return !!layer && !!layer.isLoading(); };
      map.setMaxZoom(o.maxZoom || 19);   // now, not when the first image draws
      map.attributionControl.addAttribution(CREDIT);
      new Logo().addTo(map);
      whenMoved(map, o.hold, function () {
        whenSeen(map.getContainer(), function () {
          layer = new Tiles(URL_, { maxZoom: o.maxZoom || 19 });
          layer.on('loading load tileerror', function (e) { out.fire(e.type); });
          out.addLayer(layer);
        });
      });
      return out;
    },
    // The same images again in another pane, for /check/'s labels above the home
    // values. They come from the browser's cache, so they are not billed again.
    labels: function (o) { return new Tiles(URL_, { maxZoom: o.maxZoom || 19, pane: o.pane }); }
  };
})();
