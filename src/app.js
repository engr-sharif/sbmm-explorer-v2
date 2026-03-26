/* ===== Constants ===== */
const SUBPROJECT_COLORS = {
  'South Cell Subproject': '#ef4444',
  'North Cell Subproject': '#38bdf8',
  'Northwest Cell Subproject': '#f59e0b',
  'Disturbed Rock and Northern Waste Rock Dam Subproject': '#a78bfa',
  'Disturbed Rock Subproject': '#c084fc',
  'Herman Impoundment': '#34d399',
  'Unknown': '#64748b',
};

/* ===== State ===== */
const state = {
  features: [],
  boundaryFeatures: [],
  activeCampaign: 'all',
  search: '',
  activeFacets: { subproject: new Set(), year: new Set(), company: new Set() },
  toggles: { mw: true, sb: true, tp: true, labels: false, boundaries: true },
  selectedKey: null,
  compare: [],
  detailKey: null,
  sidebarOpen: false,
};

/* ===== Map Setup ===== */
const map = L.map('map', {
  center: [39.003, -122.667],
  zoom: 15,
  zoomControl: true,
  zoomAnimation: true,
});

L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
  maxZoom: 19,
  attribution: 'Esri World Imagery',
}).addTo(map);

const markerCluster = L.markerClusterGroup({
  disableClusteringAtZoom: 17,
  spiderfyOnMaxZoom: true,
  showCoverageOnHover: false,
  maxClusterRadius: 50,
  animateAddingMarkers: true,
});
const markerByKey = new Map();

const boundaryLayer = L.geoJSON(null, {
  style: () => ({
    color: '#00e5ff',
    weight: 2.5,
    fillColor: '#00e5ff',
    fillOpacity: 0.06,
    dashArray: '8 4',
  }),
  onEachFeature: (feature, layer) => {
    layer.bindTooltip(feature.properties.name, {
      className: 'boundary-tooltip',
      sticky: true,
      direction: 'center',
    });
  },
});

map.addLayer(markerCluster);
map.addLayer(boundaryLayer);

/* ===== DOM Cache ===== */
const el = {
  resultList: document.getElementById('result-list'),
  visibleCount: document.getElementById('visible-count'),
  compareContent: document.getElementById('compare-content'),
  comparePanel: document.getElementById('compare-panel'),
  compareClear: document.getElementById('compare-clear'),
  search: document.getElementById('search-input'),
  loadingOverlay: document.getElementById('loading-overlay'),
  toastContainer: document.getElementById('toast-container'),
  detailPanel: document.getElementById('detail-panel'),
  detailContent: document.getElementById('detail-content'),
  detailClose: document.getElementById('detail-close'),
  sidebar: document.getElementById('sidebar'),
  sidebarToggle: document.getElementById('sidebar-toggle'),
  coordText: document.getElementById('coord-text'),
  zoomExtent: document.getElementById('zoom-extent-btn'),
};

/* ===== Helpers ===== */
const getKey = (p) => `${p.campaign}:${p.id}`;

const typeBucket = (type) => {
  const t = (type || '').toLowerCase();
  if (t.includes('test pit')) return 'tp';
  if (t.includes('soil boring')) return 'sb';
  return 'mw';
};

const inFacet = (value, set) => set.size === 0 || set.has(value ?? 'Unknown');

const fmt = (v, suffix) => {
  if (v === null || v === undefined) return '<span class="na">\u2014</span>';
  return suffix ? `${v} ${suffix}` : String(v);
};

/* ===== Toast System ===== */
function showToast(message, variant = 'info', duration = 3000) {
  const toast = document.createElement('div');
  toast.className = `toast toast-${variant}`;
  toast.textContent = message;
  el.toastContainer.appendChild(toast);
  setTimeout(() => {
    toast.classList.add('toast-exit');
    toast.addEventListener('animationend', () => toast.remove());
  }, duration);
}

/* ===== Marker Factory ===== */
function toMarker(feature) {
  const p = feature.properties;
  const [lng, lat] = feature.geometry.coordinates;
  const color = SUBPROJECT_COLORS[p.subproject] || SUBPROJECT_COLORS.Unknown;
  const is2025 = p.campaign === '2025';
  const marker = L.circleMarker([lat, lng], {
    radius: 7,
    color: is2025 ? '#fbbf24' : 'rgba(255,255,255,0.5)',
    weight: is2025 ? 2.5 : 1.5,
    fillColor: color,
    fillOpacity: 0.88,
  });

  marker.bindTooltip(p.id, { permanent: state.toggles.labels, direction: 'right' });
  marker.on('click', () => selectFeature(getKey(p)));
  return marker;
}

/* ===== Filtering ===== */
function passes(feature) {
  const p = feature.properties;
  if (state.activeCampaign !== 'all' && p.campaign !== state.activeCampaign) return false;
  if (state.search && !String(p.id).toLowerCase().includes(state.search.toLowerCase())) return false;
  if (!state.toggles[typeBucket(p.type)]) return false;
  if (!inFacet(p.subproject ?? 'Unknown', state.activeFacets.subproject)) return false;
  if (!inFacet(p.year ?? 'Unknown', state.activeFacets.year)) return false;
  if (!inFacet(p.company ?? 'Unknown', state.activeFacets.company)) return false;
  return true;
}

/* ===== Render: Facets ===== */
function renderFacets() {
  const facets = { subproject: new Map(), year: new Map(), company: new Map() };
  state.features
    .filter((f) => state.activeCampaign === 'all' || f.properties.campaign === state.activeCampaign)
    .forEach((f) => {
      ['subproject', 'year', 'company'].forEach((k) => {
        const v = f.properties[k] ?? 'Unknown';
        facets[k].set(v, (facets[k].get(v) || 0) + 1);
      });
    });

  Object.entries(facets).forEach(([facet, mapVals]) => {
    const container = document.getElementById(`facet-${facet}`);
    container.innerHTML = '';
    [...mapVals.entries()]
      .sort((a, b) => b[1] - a[1])
      .forEach(([value, count]) => {
        const btn = document.createElement('button');
        btn.className = `facet-chip${state.activeFacets[facet].has(value) ? ' active' : ''}`;
        btn.textContent = `${value} (${count})`;
        btn.addEventListener('click', () => {
          if (state.activeFacets[facet].has(value)) state.activeFacets[facet].delete(value);
          else state.activeFacets[facet].add(value);
          render();
        });
        container.appendChild(btn);
      });
  });
}

/* ===== Render: Compare ===== */
function renderCompare() {
  const hasItems = state.compare.length > 0;
  el.comparePanel.classList.toggle('hidden', !hasItems);
  el.comparePanel.classList.toggle('open', hasItems);

  if (!hasItems) {
    el.compareContent.innerHTML = '';
    return;
  }

  el.compareContent.innerHTML = '';
  state.compare.forEach((key) => {
    const f = state.features.find((x) => getKey(x.properties) === key);
    if (!f) return;
    const p = f.properties;
    const color = SUBPROJECT_COLORS[p.subproject] || SUBPROJECT_COLORS.Unknown;
    const card = document.createElement('article');
    card.className = 'compare-card';
    card.innerHTML = `
      <h4 style="border-left: 3px solid ${color}; padding-left: 8px;">${p.id}</h4>
      <div class="compare-row"><span class="label">Campaign</span><span class="val">${p.campaign}</span></div>
      <div class="compare-row"><span class="label">Type</span><span class="val">${p.type}</span></div>
      <div class="compare-row"><span class="label">Subproject</span><span class="val">${p.subproject}</span></div>
      <div class="compare-row"><span class="label">Depth</span><span class="val">${fmt(p.depth_ft, 'ft')}</span></div>
      <div class="compare-row"><span class="label">GW Depth</span><span class="val">${fmt(p.gw_depth_ft, 'ft')}</span></div>
      <div class="compare-row"><span class="label">Elevation</span><span class="val">${fmt(p.elevation_ft, 'ft')}</span></div>
      <div class="compare-row"><span class="label">Company</span><span class="val">${p.company ?? '\u2014'}</span></div>
      <button class="btn btn-remove" data-remove-compare="${key}">Remove</button>
    `;
    el.compareContent.appendChild(card);
  });

  el.compareContent.querySelectorAll('[data-remove-compare]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.compare = state.compare.filter((k) => k !== btn.dataset.removeCompare);
      renderCompare();
    });
  });
}

/* ===== Render: Detail Panel ===== */
function showDetail(key) {
  state.detailKey = key;
  const f = state.features.find((x) => getKey(x.properties) === key);
  if (!f) return;
  const p = f.properties;
  const color = SUBPROJECT_COLORS[p.subproject] || SUBPROJECT_COLORS.Unknown;
  const conf = (p.confidence_score || 0) * 100;

  el.detailContent.innerHTML = `
    <div class="detail-id" style="color: ${color}">${p.id}</div>
    <div class="detail-badges">
      <span class="badge badge-campaign ${p.campaign === 'previous' ? 'previous' : ''}">${p.campaign}</span>
      <span class="badge badge-type">${p.type}</span>
    </div>

    <div class="detail-section">
      <div class="detail-section-title">Location &amp; Project</div>
      <div class="detail-grid">
        <div class="detail-field">
          <label>Subproject</label>
          <div class="value">${p.subproject}</div>
        </div>
        <div class="detail-field">
          <label>Year</label>
          <div class="value ${!p.year ? 'na' : ''}">${p.year || '\u2014'}</div>
        </div>
        <div class="detail-field">
          <label>Latitude</label>
          <div class="value">${f.geometry.coordinates[1].toFixed(6)}</div>
        </div>
        <div class="detail-field">
          <label>Longitude</label>
          <div class="value">${f.geometry.coordinates[0].toFixed(6)}</div>
        </div>
      </div>
    </div>

    <div class="detail-section">
      <div class="detail-section-title">Measurements</div>
      <div class="detail-grid">
        <div class="detail-field">
          <label>Depth</label>
          <div class="value ${p.depth_ft === null ? 'na' : ''}">${fmt(p.depth_ft, 'ft')}</div>
        </div>
        <div class="detail-field">
          <label>GW Depth</label>
          <div class="value ${p.gw_depth_ft === null ? 'na' : ''}">${fmt(p.gw_depth_ft, 'ft')}</div>
        </div>
        <div class="detail-field">
          <label>Elevation</label>
          <div class="value ${p.elevation_ft === null ? 'na' : ''}">${fmt(p.elevation_ft, 'ft')}${p.elevation_estimated ? ' (est.)' : ''}</div>
        </div>
        <div class="detail-field">
          <label>Screen Interval</label>
          <div class="value ${!p.screen_interval_ft ? 'na' : ''}">${p.screen_interval_ft || '\u2014'}</div>
        </div>
        <div class="detail-field">
          <label>Casing</label>
          <div class="value ${p.casing_in === null ? 'na' : ''}">${fmt(p.casing_in, 'in')}</div>
        </div>
        <div class="detail-field">
          <label>Condition</label>
          <div class="value ${!p.condition ? 'na' : ''}">${p.condition || '\u2014'}</div>
        </div>
      </div>
    </div>

    <div class="detail-section">
      <div class="detail-section-title">Metadata</div>
      <div class="detail-grid">
        <div class="detail-field">
          <label>Company</label>
          <div class="value ${!p.company ? 'na' : ''}">${p.company || '\u2014'}</div>
        </div>
        <div class="detail-field">
          <label>Install Date</label>
          <div class="value ${!p.installation_date ? 'na' : ''}">${p.installation_date || '\u2014'}</div>
        </div>
        <div class="detail-field full">
          <label>Notes</label>
          <div class="value ${!p.notes ? 'na' : ''}">${p.notes || '\u2014'}</div>
        </div>
        <div class="detail-field full">
          <label>Source</label>
          <div class="value" style="font-size:0.78rem; color: var(--text-muted)">${p.source_doc || '\u2014'}</div>
        </div>
      </div>
    </div>

    <div class="detail-section">
      <div class="detail-section-title">Data Quality</div>
      <div class="detail-field">
        <label>Confidence Score</label>
        <div class="value">${conf}%</div>
        <div class="confidence-bar"><div class="confidence-fill" style="width: ${conf}%"></div></div>
      </div>
      <div class="detail-field" style="margin-top:8px">
        <label>Last Verified</label>
        <div class="value">${p.last_verified_at || '\u2014'}</div>
      </div>
    </div>

    <div class="detail-actions">
      <button class="btn btn-accent" id="detail-compare-btn">+ Compare</button>
      <button class="btn btn-ghost" id="detail-zoom-btn">Zoom to</button>
    </div>
  `;

  el.detailPanel.classList.add('open');

  document.getElementById('detail-compare-btn').addEventListener('click', () => {
    if (!state.compare.includes(key) && state.compare.length < 3) {
      state.compare.push(key);
      renderCompare();
      showToast('Added to comparison', 'success');
    } else if (state.compare.length >= 3) {
      showToast('Compare limit reached (max 3)', 'warning');
    }
  });

  document.getElementById('detail-zoom-btn').addEventListener('click', () => {
    const marker = markerByKey.get(key);
    if (marker) map.flyTo(marker.getLatLng(), 18, { animate: true, duration: 0.8 });
  });
}

function hideDetail() {
  state.detailKey = null;
  el.detailPanel.classList.remove('open');
}

/* ===== Select Feature ===== */
function selectFeature(key) {
  const prev = state.selectedKey;
  state.selectedKey = key;

  // Update marker styles
  if (prev && markerByKey.has(prev)) {
    markerByKey.get(prev).setStyle({ radius: 7 });
  }
  const marker = markerByKey.get(key);
  if (marker) {
    marker.setStyle({ radius: 11 });
    map.flyTo(marker.getLatLng(), Math.max(map.getZoom(), 16), { animate: true, duration: 0.6 });
    marker.openTooltip();
  }

  showDetail(key);
  renderList();
}

/* ===== Render: List ===== */
function renderList() {
  const visible = state.features.filter(passes);
  el.visibleCount.textContent = `(${visible.length})`;
  markerCluster.clearLayers();

  visible.forEach((f) => {
    const key = getKey(f.properties);
    const marker = markerByKey.get(key);
    if (marker) {
      marker.setStyle({ radius: state.selectedKey === key ? 11 : 7 });
      marker.unbindTooltip();
      marker.bindTooltip(f.properties.id, { permanent: state.toggles.labels, direction: 'right' });
      markerCluster.addLayer(marker);
    }
  });

  el.resultList.innerHTML = '';
  visible.forEach((f, i) => {
    const p = f.properties;
    const key = getKey(p);
    const color = SUBPROJECT_COLORS[p.subproject] || SUBPROJECT_COLORS.Unknown;
    const li = document.createElement('li');
    li.className = state.selectedKey === key ? 'selected' : '';
    li.style.setProperty('--i', Math.min(i, 15));
    li.style.setProperty('--item-color', color);
    li.tabIndex = 0;
    li.innerHTML = `
      <strong>${p.id}</strong><span class="item-type">${p.type}</span>
      <small>${p.subproject} &middot; ${p.year ?? 'Unknown'} &middot; ${p.company ?? 'Unknown'}</small>
      <div class="result-actions">
        <button class="btn btn-sm btn-ghost" data-select="${key}">Zoom</button>
        <button class="btn btn-sm btn-accent" data-compare="${key}">+ Compare</button>
      </div>
    `;
    li.addEventListener('keydown', (evt) => {
      if (evt.key === 'Enter' || evt.key === ' ') { evt.preventDefault(); selectFeature(key); }
    });
    li.addEventListener('click', (evt) => {
      if (!evt.target.closest('button')) selectFeature(key);
    });
    el.resultList.appendChild(li);
  });

  el.resultList.querySelectorAll('[data-select]').forEach((btn) =>
    btn.addEventListener('click', (evt) => { evt.stopPropagation(); selectFeature(btn.dataset.select); })
  );
  el.resultList.querySelectorAll('[data-compare]').forEach((btn) =>
    btn.addEventListener('click', (evt) => {
      evt.stopPropagation();
      const key = btn.dataset.compare;
      if (!state.compare.includes(key) && state.compare.length < 3) {
        state.compare.push(key);
        renderCompare();
        showToast('Added to comparison', 'success');
      } else if (state.compare.length >= 3) {
        showToast('Compare limit reached (max 3)', 'warning');
      }
    })
  );
}

/* ===== Sync Controls ===== */
function syncControls() {
  document.querySelectorAll('.campaign-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.campaign === state.activeCampaign);
  });
  document.getElementById('toggle-mw').checked = state.toggles.mw;
  document.getElementById('toggle-sb').checked = state.toggles.sb;
  document.getElementById('toggle-tp').checked = state.toggles.tp;
  document.getElementById('toggle-labels').checked = state.toggles.labels;
  document.getElementById('toggle-boundaries').checked = state.toggles.boundaries;
}

/* ===== Render: Main ===== */
function render() {
  syncControls();
  renderFacets();
  renderList();
  renderCompare();

  if (state.toggles.boundaries && !map.hasLayer(boundaryLayer)) map.addLayer(boundaryLayer);
  if (!state.toggles.boundaries && map.hasLayer(boundaryLayer)) map.removeLayer(boundaryLayer);
}

/* ===== Zoom to Extent ===== */
function zoomToExtent() {
  const visible = state.features.filter(passes);
  if (visible.length === 0) {
    showToast('No visible borings to zoom to', 'warning');
    return;
  }
  const markers = visible
    .map((f) => markerByKey.get(getKey(f.properties)))
    .filter(Boolean);
  if (markers.length === 0) return;
  const group = L.featureGroup(markers);
  map.flyToBounds(group.getBounds().pad(0.1), { animate: true, duration: 0.8 });
}

/* ===== Export ===== */
function exportCsv() {
  const visible = state.features.filter(passes);
  const cols = ['id', 'campaign', 'type', 'subproject', 'year', 'company', 'depth_ft', 'gw_depth_ft', 'elevation_ft'];
  const csv = [cols.join(',')]
    .concat(visible.map((f) => cols.map((c) => JSON.stringify(f.properties[c] ?? '')).join(',')))
    .join('\n');
  downloadBlob(new Blob([csv], { type: 'text/csv;charset=utf-8;' }), 'sbmm-rev2-filtered.csv');
  showToast(`Exported ${visible.length} records as CSV`, 'success');
}

function exportGeoJson() {
  const visible = state.features.filter(passes);
  const blob = new Blob(
    [JSON.stringify({ type: 'FeatureCollection', features: visible }, null, 2)],
    { type: 'application/geo+json' }
  );
  downloadBlob(blob, 'sbmm-rev2-filtered.geojson');
  showToast(`Exported ${visible.length} features as GeoJSON`, 'success');
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/* ===== View Persistence ===== */
function saveView() {
  const snapshot = {
    activeCampaign: state.activeCampaign,
    search: state.search,
    toggles: { ...state.toggles },
    facets: Object.fromEntries(Object.entries(state.activeFacets).map(([k, v]) => [k, [...v]])),
    center: map.getCenter(),
    zoom: map.getZoom(),
  };
  localStorage.setItem('sbmm_rev2_saved_view', JSON.stringify(snapshot));
  showToast('View saved', 'success');
}

function loadView() {
  const raw = localStorage.getItem('sbmm_rev2_saved_view');
  if (!raw) {
    showToast('No saved view found', 'warning');
    return;
  }
  const snapshot = JSON.parse(raw);
  state.activeCampaign = snapshot.activeCampaign;
  state.search = snapshot.search;
  state.toggles = snapshot.toggles;
  ['subproject', 'year', 'company'].forEach((k) => {
    state.activeFacets[k] = new Set(snapshot.facets[k] || []);
  });
  el.search.value = state.search;
  map.setView(snapshot.center, snapshot.zoom, { animate: true });
  render();
  showToast('View restored', 'info');
}

/* ===== Sidebar Toggle (Mobile) ===== */
let backdropEl = null;

function toggleSidebar(open) {
  state.sidebarOpen = open !== undefined ? open : !state.sidebarOpen;
  el.sidebar.classList.toggle('open', state.sidebarOpen);

  if (state.sidebarOpen) {
    if (!backdropEl) {
      backdropEl = document.createElement('div');
      backdropEl.className = 'sidebar-backdrop';
      backdropEl.addEventListener('click', () => toggleSidebar(false));
      document.body.appendChild(backdropEl);
    }
    requestAnimationFrame(() => backdropEl.classList.add('visible'));
  } else if (backdropEl) {
    backdropEl.classList.remove('visible');
  }
}

/* ===== Coordinate Display ===== */
function setupCoordDisplay() {
  map.on('mousemove', (e) => {
    el.coordText.textContent = `${e.latlng.lat.toFixed(6)}, ${e.latlng.lng.toFixed(6)}`;
  });
  map.on('mouseout', () => {
    el.coordText.textContent = '\u2014';
  });
}

/* ===== Bind Events ===== */
function bindEvents() {
  // Campaign buttons
  document.querySelectorAll('.campaign-btn').forEach((btn) =>
    btn.addEventListener('click', () => {
      state.activeCampaign = btn.dataset.campaign;
      render();
    })
  );

  // Search
  el.search.addEventListener('input', (evt) => {
    state.search = evt.target.value.trim();
    renderList();
  });

  // Type toggles
  document.getElementById('toggle-mw').addEventListener('change', (e) => { state.toggles.mw = e.target.checked; renderList(); });
  document.getElementById('toggle-sb').addEventListener('change', (e) => { state.toggles.sb = e.target.checked; renderList(); });
  document.getElementById('toggle-tp').addEventListener('change', (e) => { state.toggles.tp = e.target.checked; renderList(); });

  // Display toggles
  document.getElementById('toggle-labels').addEventListener('change', (e) => { state.toggles.labels = e.target.checked; renderList(); });
  document.getElementById('toggle-boundaries').addEventListener('change', (e) => { state.toggles.boundaries = e.target.checked; render(); });

  // Header actions
  document.getElementById('save-view-btn').addEventListener('click', saveView);
  document.getElementById('load-view-btn').addEventListener('click', loadView);
  document.getElementById('export-csv-btn').addEventListener('click', exportCsv);
  document.getElementById('export-geojson-btn').addEventListener('click', exportGeoJson);

  // Detail panel close
  el.detailClose.addEventListener('click', hideDetail);

  // Compare clear all
  el.compareClear.addEventListener('click', () => {
    state.compare = [];
    renderCompare();
    showToast('Comparison cleared', 'info');
  });

  // Sidebar toggle (mobile)
  el.sidebarToggle.addEventListener('click', () => toggleSidebar());

  // Zoom to extent
  el.zoomExtent.addEventListener('click', zoomToExtent);

  // Close detail panel on Escape
  document.addEventListener('keydown', (evt) => {
    if (evt.key === 'Escape') {
      if (state.detailKey) hideDetail();
      if (state.sidebarOpen) toggleSidebar(false);
    }
  });

  // Coordinate display
  setupCoordDisplay();
}

/* ===== Init ===== */
async function init() {
  try {
    const [boringsResp, boundariesResp] = await Promise.all([
      fetch('./data/borings.geojson'),
      fetch('./data/boundaries.geojson'),
    ]);

    if (!boringsResp.ok || !boundariesResp.ok) {
      throw new Error('Failed to load data files');
    }

    const boringsGeoJson = await boringsResp.json();
    const boundariesGeoJson = await boundariesResp.json();

    state.features = boringsGeoJson.features.filter((f) => f.geometry);
    state.boundaryFeatures = boundariesGeoJson.features;

    state.features.forEach((f) => {
      const marker = toMarker(f);
      markerByKey.set(getKey(f.properties), marker);
    });

    boundaryLayer.addData(boundariesGeoJson);

    bindEvents();
    syncControls();
    render();

    // Fade out loading overlay
    el.loadingOverlay.classList.add('fade-out');
    el.loadingOverlay.addEventListener('transitionend', () => el.loadingOverlay.remove());

    // Register service worker
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
  } catch (err) {
    console.error('Init error:', err);
    el.loadingOverlay.innerHTML = `
      <div class="error-state">
        <h2>Failed to load data</h2>
        <p>${err.message}</p>
        <button class="btn" onclick="location.reload()" style="margin-top:1rem">Retry</button>
      </div>
    `;
  }
}

init();
