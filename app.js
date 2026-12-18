// ==============================================================================
// UYO LOGISTICS INTELLIGENCE | MASTER COMMAND CENTER
// 100% Survey-Grade Configuration (Deep Zoom, Individual Deletion, OSRM, BI, Search)
// ==============================================================================
//
// 📋 CHANGELOG
// v2.3.8: 60FPS Interpolation Engine: Replaced conflicting CSS transitions with requestAnimationFrame JS tweening (.slideTo).
// v2.3.9: Telemetry Diagnostic Patch: Injected WebSocket interceptor to debug ghost markers.
// v2.4.0: SURCON Enterprise Telemetry Sync: Patched defensive payload mapper to strictly reference nested telemetry objects.
// v2.4.1: Cartographic Expansion & Matrix Parity: Expanded Google Places API bounds and strictly enforced mathematical geofencing.
// v2.4.2: Survey-Grade Sync: Removed redundant UI pump price multiplication & switched to explicit backend time_saved_mins.
// v2.4.3: Telemetry Lock Patch: Introduced window.sessionMetricsCommitted state lock to prevent database metric duplication.
// v2.4.4: Telemetry Schema Enforcement: Normalized WebSocket ingestion to strictly target 'lng' and 'lat' keys, resolving silent NaN failures.
// v2.4.5: Architecture Synchronization: Pointed API and WS globals directly to Render to resolve split-brain memory allocation.
// v2.5.0: Enriched Payload Integration: Added dispatcher metadata inputs, transformed array mapping to RouteWaypoint dictionaries.
// v2.5.1: Dual-Payload Patch: Added fallback route_coords generation to window.deployMission to bypass strict backend validation.
// v2.5.2: Telemetry Schema Patch: Updated WebSocket ingestion to accept both 'lng' and 'lon' coordinate keys to resolve silent NaN failures on mobile driver deployment.
// v2.5.3: Security & Auth Patch: Explicitly injected missing x-license-key headers across all fetch endpoints and redacted exposed Google API key.
// v2.5.4: Places API Hotfix: Modified restricted key placeholder strategy to resolve HTTP 400 errors during UI geocoding searches.
// v2.5.5: Basemap Authentication Patch: Injected CARTO API key to raster tile endpoints to resolve commercial watermarks and prevent rate-limiting.
// v2.6.0: Backend v3 alignment and hardening (REQUIRES API v3.0.0 deployed FIRST):
//   API alignment
//   - WebSocket authenticates with {"type":"auth"}, heartbeats, reconnects with backoff, stops on auth failure (4401)
//   - Dispatch happens BEFORE the driver link is built; the link carries the per-mission driver token (&t=)
//   - Dispatch claims session metrics once, gives them back on failure, and sends the measured distance_km
//   - Licence renewal sends only reference + licence key (the server now decides days/stops from the verified payment)
//     and passes the licence key as Paystack metadata so the signed webhook can apply it too
//   - fetchLifetimeMetrics uses cache:'no-store' (no Cache-Control header), handles 401/402
//   - Re-route is disabled (API returns 501) instead of spending stop quota and reporting a fake success
//   Security
//   - Removed the hard-coded Google Places key (set window.ENV_GOOGLE_API_KEY; ROTATE the old key and restrict it by referrer)
//   - All third-party / user text (OSM+Foursquare POI properties, Nominatim/Google results, customer names) is HTML-escaped
//   Correctness
//   - Fixed fleet typo cost_cost_per_km -> cost_per_km for the van profile
//   - Unique order ids (4-digit random ids collided); exact vehicle-id matching for deploy buttons
//   - Local POI search now finds features (it iterated the wrong layer level and never matched)
//   - Route cards use backend-measured distance/time; OSRM is only used to draw geometry, with a straight-line fallback
//     so a mission can still be deployed when OSRM is down (it silently dropped the vehicle before)
//   - Validation errors (422) are readable; "Location N" errors name the drop; solver warnings are shown
//   - Telemetry: duplicates / out-of-order ignored, stop events handled, completed removes marker, animation follows real
//     update spacing, route sync throttled, position logging removed
//   - UI labels say fuel/CO2 are estimates, "efficiency" is distance saved vs entry order, traffic factor is an assumption
// v2.7.0: Enterprise Cartographic Standard, Precision Audit & Tenant Dispatch Hub Workflow:
//   Cartography
//   - 7-tier Leaflet pane hierarchy (boundaryPane 290 -> hotspotPane 300 -> accessibilityPane 310 -> routeCasingPane 395 -> routePane 400 -> routeArrowPane 410 -> poiPane 600)
//   - Cased polylines with colorblind-safe Van (warm) and Bike (cool) palettes; red reserved for live fleet pings/alerts
//   - Dynamic baselayerchange contrast sync across Dark, Light, and Satellite basemaps
//   - Translucent teal Accessibility isochrones, refined Gi* hotspots, muted slate boundaries, and synced Spatial Legend
//   - Pixel-level radial offset for co-located stop sequence badges (preserving exact GPS coordinates)
//   Tenant Dispatch Hub Workflow
//   - Per-license namespaced depot persistence (loadTenantDepot / saveTenantDepot) ready for v3.4.0 Supabase swap
//   - First-run onboarding banner, locked-by-default depot marker with explicit Move Hub mode, Search "Set Hub", and GPS placement
//   - Strict Uyo geofence enforcement on all hub moves, stale-route deployment lock, and hub label propagation to driver.html & CSV
//   Precision & Bug Fixes
//   - Explicitly center-anchored depot (24x24) and unassigned drop (14x14) divIcons to eliminate coordinate shift
//   - Fixed fetchSpatialLayer interactive/pane handling and deduplicated 401 alerts via notifyOnce
//   - Normalized lat/lon extraction in syncRouteGeometry and unified travel_time_min ?? total_time_mins lookups
//   - Fixed Font Awesome 6 icon classes in search results, removed legend setTimeout race, and revoked CSV Blob URLs
// ==============================================================================

// --- 0. PERSISTENT GLOBAL STATE (PATCHED & EXTENDED) ---
// 🔴 SYNCHRONIZATION FIX: Pointed directly to Render to ensure simulator and frontend share the exact same worker memory.
window.API_BASE_URL = "https://uyo-routing-engine.onrender.com";
window.WS_BASE_URL = "wss://uyo-routing-engine.onrender.com";

window.DEFAULT_DEPOT = Object.freeze({
    lat: 5.0333,
    lon: 7.9266,
    label: "Command Center Depot",
    address: "Central Uyo (Default Hub)",
    configured: false
});

window.UYO_BOUNDS_SPEC = Object.freeze({
    minLat: 4.8000,
    maxLat: 5.2500,
    minLon: 7.7000,
    maxLon: 8.2000
});

window.fleetRegistry = {};
window.fleetColors = {};
window.activeDeployments = {};
window.activeDeploymentsMins = {};
window.activeRoutePlans = {}; // Stores the enriched RouteWaypoint payload
window.currentPhysicsEngine = {};
window.lifetimeStats = { fuel: 0, co2: 0, efficiency: 0 };
window.sessionMetricsCommitted = false;

window.depotLocation = Object.assign({}, window.DEFAULT_DEPOT);
window.dynamicDeliveries = [];
window.liveMarkers = {};

window.map = null;
window.routeLayerGroup = null;
window.unassignedPinsLayer = null;
window.liveFleetSocket = null;

// v2.8.0+ state
window.FEATURES = { reroute: true };        // API v3.5.0 /push-reroute live
window.vehicleRouteLayers = {};             // per-vehicle L.layerGroup for targeted reroute redraws
window.lastVehiclePos = {};                 // per-vehicle {lat, lon, at} from live telemetry
window.MAX_DISPLAY_ACCURACY_M = 150;        // fixes worse than this are drawn dimmed
window.DEBUG_TELEMETRY = false;             // never log vehicle positions unless debugging
window.RESEARCH_MODE = new URLSearchParams(window.location.search).get('research') === '1'; // adds &research=1 to driver links
window.currentMetrics = null;               // measured distances from the last solve (data.metrics)
window.currentAssumptions = null;           // fuel/CO2 assumptions from the last solve (data.assumptions)
window.currentWarnings = [];
window.stopEvents = {};                     // arrived/departed markers per vehicle
window.lastTelemetry = {};                  // per-vehicle {session, seq, at} for de-duplication
window.routeSyncState = {};                 // per-vehicle throttle for route-geometry sync
window._notified = {};
window._dropCounter = 0;

// v2.7.0 cartographic & hub state
window._currentBasemap = 'dark';
window._routeCasings = [];
window._routeArrows = [];
window._depotPlacementMode = false;
window._depotPendingLatLng = null;
window.routesStaleDueToDepotMove = false;
window.fleetDropCounts = {};

// Single source of truth shared by renderRoutes(), syncRouteGeometry(), and the Spatial Legend.
window.ROUTE_PALETTES = Object.freeze({
    van:  ['#f59e0b', '#fb923c', '#facc15', '#f472b6', '#fb7185'],
    bike: ['#38bdf8', '#22d3ee', '#34d399', '#818cf8', '#a855f7']
});

window.getCartographicTheme = function() {
    const mode = window._currentBasemap || 'dark';
    if (mode === 'light') {
        return {
            casingColor:         '#ffffff',
            casingOpacity:       0.92,
            boundaryColor:       '#475569',
            boundaryOpacity:     0.75,
            boundaryWeight:      1.75,
            boundaryFillOpacity: 0.03,
            arrowFill:           '#0f172a',
            arrowStroke:         '#ffffff'
        };
    }
    if (mode === 'satellite') {
        return {
            casingColor:         '#020617',
            casingOpacity:       0.95,
            boundaryColor:       '#f8fafc',
            boundaryOpacity:     0.92,
            boundaryWeight:      2.25,
            boundaryFillOpacity: 0.04,
            arrowFill:           '#ffffff',
            arrowStroke:         '#020617'
        };
    }
    return {
        casingColor:         '#0f172a',
        casingOpacity:       0.90,
        boundaryColor:       '#94a3b8',
        boundaryOpacity:     0.65,
        boundaryWeight:      1.75,
        boundaryFillOpacity: 0.03,
        arrowFill:           '#ffffff',
        arrowStroke:         '#0f172a'
    };
};

window.updateLegendActiveRoutes = function() {
    const container = document.getElementById('legend-active-routes');
    if (!container) return;
    const ids = Object.keys(window.fleetColors || {});
    if (ids.length === 0) {
        container.innerHTML = '';
        container.style.display = 'none';
        return;
    }
    const rows = ids.map(vId => {
        const color = window.fleetColors[vId];
        const isBike = Boolean(window.fleetRegistry[vId]);
        const lineH = isBike ? '3.5px' : '5px';
        const kind = isBike ? 'Bike' : 'Van';
        const drops = window.fleetDropCounts[vId];
        const meta = Number.isFinite(drops) ? `${kind} • ${drops} ${drops === 1 ? 'stop' : 'stops'}` : kind;
        return `<div style="display:flex; align-items:center; justify-content:space-between; gap:8px; line-height:1.5;">
            <span style="display:flex; align-items:center; min-width:0;">
                <span style="display:inline-block; width:14px; height:${lineH}; background:${color}; border:1px solid #0f172a; border-radius:2px; margin-right:6px; flex-shrink:0;"></span>
                <span style="font-weight:700; color:#f3f4f6; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${window.escapeHtml(vId)}</span>
            </span>
            <span style="font-size:9px; color:#9ca3af; white-space:nowrap;">${meta}</span>
        </div>`;
    }).join('');
    container.innerHTML = `<div style="font-weight:bold; margin-top:8px; margin-bottom:4px; border-bottom:1px solid #374151; padding-bottom:2px;">Active Routes (${ids.length})</div>${rows}`;
    container.style.display = 'block';
};

// --- 0.0 SMALL SHARED HELPERS ---
window.escapeHtml = function(value) {
    const map = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
    return String(value ?? '').replace(/[&<>"']/g, ch => map[ch]);
};

window.escapeRegex = function(value) {
    return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
};

window.notifyOnce = function(key, message) {
    if (window._notified[key]) return;
    window._notified[key] = true;
    alert(message);
};

// Non-blocking notice (never parsed as HTML).
window.showToast = function(message, durationMs) {
    try {
        const el = document.createElement('div');
        el.textContent = String(message);
        el.style.cssText = 'position:fixed; top:16px; left:50%; transform:translateX(-50%); max-width:min(90vw,520px); background:#1f2937; color:#fbbf24; border:1px solid #f59e0b; border-radius:8px; padding:10px 14px; font:600 12px ui-sans-serif,system-ui,sans-serif; z-index:99999; box-shadow:0 10px 25px rgba(0,0,0,0.6);';
        document.body.appendChild(el);
        setTimeout(() => { if (el.parentNode) el.parentNode.removeChild(el); }, durationMs || 8000);
    } catch (e) { console.warn(message); }
};

// Unique within the page (the old 4-digit random ids collided after a few dozen drops).
window.newDropId = function() {
    window._dropCounter += 1;
    let rand;
    if (window.crypto && window.crypto.getRandomValues) rand = window.crypto.getRandomValues(new Uint32Array(1))[0].toString(36).slice(0, 4);
    else rand = Math.random().toString(36).slice(2, 6);
    return `ORD-${window._dropCounter}-${rand}`;
};

window.authHeaders = function(extra) {
    const key = localStorage.getItem('uyo_license_key');
    const headers = { 'Content-Type': 'application/json' };
    if (key) headers['x-license-key'] = key;
    return Object.assign(headers, extra || {});
};

// Returns true when the session is invalid and the user has been sent to the login page.
window.handleAuthFailure = function(status) {
    if (status === 401 || status === 403) {
        localStorage.removeItem('uyo_license_key');
        window.location.href = "login.html";
        return true;
    }
    return false;
};

// FastAPI 422 errors arrive as an array of objects; never print "[object Object]".
window.formatApiError = function(body, fallback) {
    const detail = body && body.detail;
    if (typeof detail === 'string') return detail;
    if (Array.isArray(detail)) {
        return detail.map(d => `${(d.loc || []).slice(1).join('.') || 'request'}: ${d.msg}`).join('; ');
    }
    if (detail) { try { return JSON.stringify(detail); } catch (e) { /* fall through */ } }
    return fallback || 'Unknown error';
};

// The API reports problems by position ("Location 3 ..."); name the drop the dispatcher entered.
window.describeLocationErrors = function(message) {
    return String(message).replace(/\blocation (\d+)/gi, (match, n) => {
        const i = parseInt(n, 10);
        if (i === 0) return `the dispatch hub (${window.depotLocation.label || 'Depot'})`;
        const d = window.dynamicDeliveries[i - 1];
        if (!d) return match;
        const who = d.customer_name && d.customer_name !== 'Unknown Customer' ? ` (${d.customer_name})` : '';
        return `drop ${d.id}${who}`;
    });
};

// Call this once with the /solve-dynamic response.
window.captureSolveResult = function(data) {
    window.currentMetrics = (data && data.metrics) || null;
    window.currentAssumptions = (data && data.assumptions) || null;
    window.currentWarnings = (data && data.warnings) || [];
    if (data && data.physics_engine) window.currentPhysicsEngine = data.physics_engine;
    if (window.currentWarnings.length) console.warn("Solve warnings:", window.currentWarnings);
};

// --- 0.0.1 TENANT DEPOT PERSISTENCE LAYER (v3.4.0 SERVER-SWAP READY) ---
window.isInsideUyoBounds = function(lat, lon) {
    const b = window.UYO_BOUNDS_SPEC;
    return Number.isFinite(lat) && Number.isFinite(lon) &&
           lat >= b.minLat && lat <= b.maxLat &&
           lon >= b.minLon && lon <= b.maxLon;
};

// Deterministic non-cryptographic hash so raw license keys are never duplicated into extra storage keys.
window._hashTenantNamespace = function(rawKey) {
    const str = String(rawKey || 'anonymous');
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
        h ^= str.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(16).padStart(8, '0');
};

window._getDepotStorageKey = function() {
    const key = localStorage.getItem('uyo_license_key');
    return `uyo_depot_v1_${window._hashTenantNamespace(key)}`;
};

window.loadTenantDepot = function() {
    try {
        const raw = localStorage.getItem(window._getDepotStorageKey());
        if (!raw) return Object.assign({}, window.DEFAULT_DEPOT);
        const parsed = JSON.parse(raw);
        const lat = Number(parsed?.lat);
        const lon = Number(parsed?.lon);
        if (!window.isInsideUyoBounds(lat, lon)) {
            return Object.assign({}, window.DEFAULT_DEPOT);
        }
        const label = String(parsed.label || '').trim().slice(0, 120) || window.DEFAULT_DEPOT.label;
        const address = String(parsed.address || '').trim().slice(0, 160) || `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
        return {
            lat: parseFloat(lat.toFixed(6)),
            lon: parseFloat(lon.toFixed(6)),
            label,
            address,
            configured: Boolean(parsed.configured),
            updatedAt: parsed.updatedAt || null
        };
    } catch (e) {
        return Object.assign({}, window.DEFAULT_DEPOT);
    }
};

window._depotWriteSeq = 0;

window.saveTenantDepot = function(nextDepot) {
    const lat = Number(nextDepot?.lat);
    const lon = Number(nextDepot?.lon);
    if (!window.isInsideUyoBounds(lat, lon)) {
        throw new Error("Hub location is outside the Uyo operational geofence (Lat 4.80-5.25, Lon 7.70-8.20).");
    }
    const clean = {
        lat: parseFloat(lat.toFixed(6)),
        lon: parseFloat(lon.toFixed(6)),
        label: String(nextDepot?.label || '').trim().slice(0, 120) || 'Main Dispatch Hub',
        address: String(nextDepot?.address || '').trim().slice(0, 160) || `${lat.toFixed(5)}, ${lon.toFixed(5)}`,
        configured: true,
        updatedAt: nextDepot?.updatedAt || nextDepot?.updated_at || new Date().toISOString()
    };
    try {
        localStorage.setItem(window._getDepotStorageKey(), JSON.stringify(clean));
    } catch (e) {
        console.warn("Could not persist depot to localStorage:", e);
    }
    window.depotLocation = clean;
    return clean;
};

window.fetchTenantDepotFromServer = async function() {
    if (!localStorage.getItem('uyo_license_key')) return null;
    try {
        const response = await fetch(`${window.API_BASE_URL}/api/tenant/depot?_t=${Date.now()}`, {
            method: 'GET',
            cache: 'no-store',
            headers: window.authHeaders()
        });
        if (window.handleAuthFailure(response.status)) return null;
        if (!response.ok) return null;

        const data = await response.json();
        if (data && data.configured) {
            const lat = Number(data.lat);
            const lon = Number(data.lon);
            if (!window.isInsideUyoBounds(lat, lon)) return null;
            return {
                configured: true,
                lat: parseFloat(lat.toFixed(6)),
                lon: parseFloat(lon.toFixed(6)),
                label: String(data.label || '').trim().slice(0, 120) || 'Main Dispatch Hub',
                address: String(data.address || '').trim().slice(0, 160) || `${lat.toFixed(5)}, ${lon.toFixed(5)}`,
                updatedAt: data.updated_at || null
            };
        }
        return { configured: false };
    } catch (err) {
        console.warn("Could not fetch cloud dispatch hub:", err);
        return null;
    }
};

window.pushTenantDepotToServer = async function(depotObj, options = {}) {
    if (!localStorage.getItem('uyo_license_key')) return null;
    const silent = Boolean(options.silent);
    const writeSeq = options.writeSeq;
    try {
        const response = await fetch(`${window.API_BASE_URL}/api/tenant/depot`, {
            method: 'PUT',
            headers: window.authHeaders(),
            body: JSON.stringify({
                lat: depotObj.lat,
                lon: depotObj.lon,
                label: depotObj.label,
                address: depotObj.address
            })
        });
        if (window.handleAuthFailure(response.status)) return null;

        if (response.status === 402) {
            if (!silent) {
                window.showToast("Hub saved locally. Renew your subscription to sync across devices.", 8000);
            }
            return null;
        }

        if (!response.ok) {
            const errBody = await response.json().catch(() => ({}));
            const msg = window.formatApiError(errBody, `HTTP ${response.status}`);
            console.warn("Cloud dispatch hub sync rejected:", msg);
            if (!silent) {
                window.showToast(`Hub saved locally, but cloud sync failed (${msg}).`, 8000);
            }
            return null;
        }

        const data = await response.json();
        if (writeSeq === undefined || writeSeq === window._depotWriteSeq) {
            const synced = window.saveTenantDepot({
                lat: data.lat ?? depotObj.lat,
                lon: data.lon ?? depotObj.lon,
                label: data.label ?? depotObj.label,
                address: data.address ?? depotObj.address,
                updatedAt: data.updated_at || depotObj.updatedAt
            });
            if (!silent) {
                window.showToast(`Hub synced to cloud: ${synced.label} (${synced.lat.toFixed(4)}, ${synced.lon.toFixed(4)}).`, 6000);
            }
            return synced;
        }
        return data;
    } catch (err) {
        console.warn("Cloud dispatch hub sync failed:", err);
        if (!silent) {
            window.showToast(`Hub saved locally (${depotObj.label}). Cloud sync unavailable right now.`, 7000);
        }
        return null;
    }
};

// Strict 2-field payload for API requests so backend schema validation never sees extra UI metadata.
window.getDepotApiPayload = function() {
    return {
        lat: window.depotLocation.lat,
        lon: window.depotLocation.lon
    };
};

// --- 0.1 TELEMETRY INTERPOLATION ENGINE (SURCON STANDARD) ---
L.Marker.include({
    slideTo: function(destination, durationMs) {
        if (!this._map) return;

        const start = this.getLatLng();
        const end = L.latLng(destination);
        const startTime = performance.now();

        if (this._slideFrame) {
            cancelAnimationFrame(this._slideFrame);
        }

        if (!(durationMs > 0)) {                 // no animation requested
            this.setLatLng(end);
            return;
        }

        const animate = (currentTime) => {
            const elapsed = currentTime - startTime;
            const progress = Math.min(elapsed / durationMs, 1);

            const currentLat = start.lat + (end.lat - start.lat) * progress;
            const currentLng = start.lng + (end.lng - start.lng) * progress;

            this.setLatLng([currentLat, currentLng]);

            if (progress < 1) {
                this._slideFrame = requestAnimationFrame(animate);
            }
        };

        this._slideFrame = requestAnimationFrame(animate);
    }
});

// ==============================================================================
// --- EXTRACTED GLOBAL HANDLERS (SURVEY-GRADE DECOUPLING) ---
// ==============================================================================

window.createLiveIcon = function(vId, isBike) {
    const icon = isBike ? 'fa-motorcycle' : 'fa-truck';

    return L.divIcon({
        className: 'live-telemetry-marker',
        iconSize: [24, 24],
        iconAnchor: [12, 12],
        html: `
            <div class="relative flex items-center justify-center h-6 w-6">
                <span class="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-500 opacity-75"></span>
                <div class="relative flex items-center justify-center h-5 w-5 rounded-full bg-red-600 border-[1.5px] border-white shadow-lg">
                    <i class="fa-solid ${icon}" style="color: white; font-size: 8px;"></i>
                </div>
            </div>
        `
    });
};

window.renderTenantStatusPill = function(statusData) {
    const pill = document.getElementById('tenant-status-pill');
    const dot = document.getElementById('tenant-status-dot');
    const txt = document.getElementById('tenant-status-text');
    if (!pill || !dot || !txt || !statusData) return;

    const rem = Number(statusData.stops_remaining) || 0;
    const limit = Number(statusData.stop_limit) || 0;
    const days = Number(statusData.days_remaining) || 0;
    const daysLabel = days >= 1 ? `${Math.ceil(days)}d left` : (days > 0 ? '<1d left' : 'Expired');

    pill.classList.remove(
        'hidden',
        'bg-emerald-950/80', 'border-emerald-500/40', 'text-emerald-300', 'hover:bg-emerald-900/80',
        'bg-amber-950/80', 'border-amber-500/50', 'text-amber-300', 'hover:bg-amber-900/80',
        'bg-red-950/80', 'border-red-500/60', 'text-red-300', 'hover:bg-red-900/80'
    );
    dot.classList.remove('bg-emerald-400', 'bg-amber-400', 'bg-red-500');
    pill.classList.add('inline-flex');

    if (statusData.expired) {
        pill.classList.add('bg-red-950/80', 'border-red-500/60', 'text-red-300', 'hover:bg-red-900/80');
        dot.classList.add('bg-red-500');
        txt.textContent = 'Plan Expired • Renew';
        pill.title = 'Your subscription has expired. Click to renew now.';
    } else if (statusData.exhausted) {
        pill.classList.add('bg-red-950/80', 'border-red-500/60', 'text-red-300', 'hover:bg-red-900/80');
        dot.classList.add('bg-red-500');
        txt.textContent = `0/${limit} Stops • Renew`;
        pill.title = 'Your stop quota is exhausted. Click to top up your plan.';
    } else if (statusData.low_quota || statusData.expiring_soon) {
        pill.classList.add('bg-amber-950/80', 'border-amber-500/50', 'text-amber-300', 'hover:bg-amber-900/80');
        dot.classList.add('bg-amber-400');
        txt.textContent = `${rem.toLocaleString()} Stops • ${daysLabel}`;
        pill.title = `Low quota or expiring soon (${rem}/${limit} stops remaining). Click to renew early and carry over unused stops.`;
    } else {
        pill.classList.add('bg-emerald-950/80', 'border-emerald-500/40', 'text-emerald-300', 'hover:bg-emerald-900/80');
        dot.classList.add('bg-emerald-400');
        txt.textContent = `${rem.toLocaleString()} Stops • ${daysLabel}`;
        pill.title = `${rem.toLocaleString()} of ${limit.toLocaleString()} stops remaining. Click to renew early.`;
    }
};

window.fetchTenantStatus = async function() {
    if (!localStorage.getItem('uyo_license_key')) return null;
    try {
        const res = await fetch(`${window.API_BASE_URL}/api/tenant/status?_t=${Date.now()}`, {
            method: 'GET',
            cache: 'no-store',
            headers: window.authHeaders()
        });
        if (window.handleAuthFailure(res.status)) return null;
        if (!res.ok) return null;
        const data = await res.json();
        window.tenantStatus = data;
        window.renderTenantStatusPill(data);
        return data;
    } catch (err) {
        console.warn("Could not fetch tenant quota status:", err);
        return null;
    }
};

window.fetchLifetimeMetrics = async function() {
    if (!localStorage.getItem('uyo_license_key')) return;
    try {
        // cache:'no-store' + the _t query value replace the old Cache-Control request header,
        // which the API's CORS policy does not need to allow any more.
        const response = await fetch(`${window.API_BASE_URL}/api/vrp/history?_t=${Date.now()}`, {
            method: 'GET',
            cache: 'no-store',
            headers: window.authHeaders()
        });

        if (window.handleAuthFailure(response.status)) return;

        if (response.status === 402) {
            // Not a logout: the renewal flow (Optimize Routes -> 402 -> renew) must stay reachable.
            if (!window._notified['license-expired']) {
                window._notified['license-expired'] = true;
                window.showToast("Your subscription has expired. Renew to keep optimising routes.", 12000);
            }
            return;
        }

        if (response.ok) {
            const data = await response.json();
            window.lifetimeStats.fuel = parseFloat(data.total_fuel_saved ?? data.lifetime_fuel ?? data.fuel_saved ?? 0) || 0;
            window.lifetimeStats.co2 = parseFloat(data.total_co2_saved ?? data.lifetime_co2 ?? data.co2_saved_kg ?? 0) || 0;
            window.lifetimeStats.efficiency = parseFloat(data.avg_efficiency ?? data.efficiency ?? 0) || 0;
            window.updateBIMetrics(false);
        }
    } catch (err) { console.warn("Could not fetch lifetime stats from memory bank."); }
};

window.updateBIMetrics = function(isSession = false) {
    const statFuelEl = document.getElementById('stat-fuel');
    const statEffEl = document.getElementById('stat-efficiency');
    const statCo2El = document.getElementById('stat-co2');

    const pe = window.currentPhysicsEngine || {};
    const a = window.currentAssumptions;
    const assumptionNote = a
        ? `Estimate: ${a.km_per_liter} km/L, ₦${a.fuel_price_ngn_per_liter}/L, ${a.co2_kg_per_liter} kg CO2/L`
        : 'Estimate based on configured fuel assumptions';

    if (isSession) {
        if (statFuelEl) {
            statFuelEl.previousElementSibling.innerText = "Session Fuel Saved (est.)";
            const sessionFuelValue = parseFloat(pe.fuel_saved) || 0;
            statFuelEl.innerText = `₦${sessionFuelValue.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
            statFuelEl.style.color = "#fbbf24";
            statFuelEl.title = assumptionNote;
        }
        if (statEffEl) {
            statEffEl.previousElementSibling.innerText = "Session Distance Saved";
            statEffEl.innerText = `${(parseFloat(pe.efficiency) || 0).toFixed(1)}%`;
            statEffEl.style.color = "#fbbf24";
            statEffEl.title = "Distance saved versus visiting the same stops in the order entered";
        }
        if (statCo2El) {
            statCo2El.previousElementSibling.innerText = "Session CO2 Saved (est.)";
            statCo2El.innerText = `${(parseFloat(pe.co2_saved) || 0).toFixed(2)} kg`;
            statCo2El.style.color = "#fbbf24";
            statCo2El.title = assumptionNote;
        }
    } else {
        if (statFuelEl) {
            statFuelEl.previousElementSibling.innerText = "Lifetime Fuel (est.)";
            const lifeFuelValue = parseFloat(window.lifetimeStats.fuel) || 0;
            statFuelEl.innerText = `₦${lifeFuelValue.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
            statFuelEl.style.color = "#4ade80";
            statFuelEl.title = assumptionNote;
        }
        if (statEffEl) {
            statEffEl.previousElementSibling.innerText = "Avg Distance Saved";
            statEffEl.innerText = `${(parseFloat(window.lifetimeStats.efficiency) || 0).toFixed(1)}%`;
            statEffEl.style.color = "#60a5fa";
            statEffEl.title = "Average of reported per-mission distance saved versus entry order";
        }
        if (statCo2El) {
            statCo2El.previousElementSibling.innerText = "Lifetime CO2 (est.)";
            statCo2El.innerText = `${(parseFloat(window.lifetimeStats.co2) || 0).toFixed(1)} kg`;
            statCo2El.style.color = "#f87171";
            statCo2El.title = assumptionNote;
        }
    }

    if (document.getElementById('co2-bar')) {
        const displayEff = isSession ? (pe.efficiency || 0) : (window.lifetimeStats.efficiency || 0);
        document.getElementById('co2-bar').style.width = `${Math.min(displayEff * 2, 100)}%`;
    }
};

// Builds the driver link. URLSearchParams encodes each value exactly once.
window.buildDriverUrl = function(vehicleId, gmapsUrl, driverToken) {
    const q = new URLSearchParams();
    q.set('v', String(vehicleId));
    if (driverToken) q.set('t', driverToken);
    if (gmapsUrl) q.set('map', gmapsUrl);
    if (window.RESEARCH_MODE) q.set('research', '1');   // field tests: driver page will not open Maps
    return `https://uyologistics.com/driver.html?${q.toString()}`;
};

window.deployMission = async function(vehicleId, gmapsUrl) {
    if (window.routesStaleDueToDepotMove) {
        alert("⚠️ Your dispatch hub moved after the last optimization.\n\nClick 'Optimize Routes' first so drivers receive routes starting from your new hub location.");
        return;
    }

    const userChoice = confirm(
        `📡 DEPLOY MISSION: ${vehicleId}\n\n` +
        `This will initiate live tracking and record the mission.\n\n` +
        `Click OK to deploy.`
    );

    if (!userChoice) {
        return;
    }

    const useWhatsApp = confirm("✅ Mission Authorized! \n\nDo you want to send this to the driver via WhatsApp?\n\n(Click 'Cancel' to just open the Tracker locally on this computer)");

    const newTab = window.open('about:blank', '_blank');

    let claimedMetrics = false;   // did THIS call take the once-per-session savings?
    let dispatched = false;       // did the server accept the mission?

    try {
        // Fetching the enriched structured dictionary instead of raw OSRM path arrays
        const routePlan = window.activeRoutePlans[vehicleId];
        if (!routePlan) throw new Error("Route plan metadata missing from memory.");
        if (routePlan.length > 500) throw new Error("A mission can have at most 500 stops.");

        const safeFloat = (val) => { const n = parseFloat(val); return isNaN(n) ? 0 : n; };

        // Normalise to what the API validates: finite coordinates and bounded text.
        const cleanPlan = routePlan.map((wp, i) => {
            const lat = parseFloat(wp.lat);
            const lng = parseFloat(wp.lng ?? wp.lon);
            if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
                throw new Error(`Stop ${i} has invalid coordinates.`);
            }
            return {
                sequence: Number.isInteger(wp.sequence) ? wp.sequence : i,
                lat, lng,
                customer_name: String(wp.customer_name ?? 'Unknown Customer').slice(0, 120),
                phone: String(wp.phone ?? 'N/A').slice(0, 32),
                order_id: String(wp.order_id ?? 'N/A').slice(0, 64)
            };
        });

        const peRaw = window.currentPhysicsEngine || {};
        let dispatchFuel = 0;
        let dispatchCo2 = 0;
        let dispatchEff = 0;
        let dispatchKm = null;

        if (!window.sessionMetricsCommitted) {
            dispatchFuel = safeFloat(peRaw.fuel_saved);
            dispatchCo2 = safeFloat(peRaw.co2_saved);
            dispatchEff = safeFloat(peRaw.efficiency);
            const km = parseFloat(window.currentMetrics && window.currentMetrics.distance_km);
            dispatchKm = Number.isFinite(km) ? km : null;
            window.sessionMetricsCommitted = true;   // claim before awaiting so a double-click cannot double count
            claimedMetrics = true;
        }

        const payload = {
            vehicle_id: String(vehicleId),
            route_plan: cleanPlan,                                  // List[RouteWaypoint]
            route_coords: cleanPlan.map(wp => [wp.lat, wp.lng]),    // legacy fallback
            gmaps_url: gmapsUrl || null,
            fuel_saved: dispatchFuel,
            co2_saved: dispatchCo2,
            efficiency: dispatchEff
        };
        if (dispatchKm !== null) payload.distance_km = dispatchKm;  // measured by the API, not estimated here

        const response = await fetch(`${window.API_BASE_URL}/api/vrp/dispatch`, {
            method: 'POST',
            headers: window.authHeaders(),
            body: JSON.stringify(payload)
        });

        if (!response.ok) {
            const errData = await response.json().catch(() => ({}));
            if (window.handleAuthFailure(response.status)) return;
            throw new Error(`Server Code ${response.status}: ${window.formatApiError(errData, response.statusText)}`);
        }

        dispatched = true;
        const result = await response.json().catch(() => ({}));
        const driverToken = result.driver_token || null;
        if (!driverToken) console.warn("API did not return a driver token (older backend). The link will be untracked-by-token.");
        if (result.logged === false) console.warn("Mission deployed but history could not be logged.");

        // The link is built AFTER dispatch because it carries the per-mission token.
        const trackingUrl = window.buildDriverUrl(vehicleId, gmapsUrl, driverToken);
        const whatsappMessage = encodeURIComponent(
            `*UYO LOGISTICS MISSION DEPLOYED*\n\n` +
            `- *Vehicle ID:* ${vehicleId}\n` +
            `- *Hub:* ${window.depotLocation.label || 'Command Center Depot'}\n` +
            `- *Mission:* Optimized multi-stop delivery route generated by Command Center.\n\n` +
            `*Open Live Tracking & Navigation:*\n${trackingUrl}`
        );
        const whatsappLink = `https://wa.me/?text=${whatsappMessage}`;

        console.log(`✅ Mission Deploy Success: ${vehicleId}. Awaiting Database Commit...`);

        await new Promise(resolve => setTimeout(resolve, 800));
        await window.fetchLifetimeMetrics();

        window.unassignedPinsLayer.clearLayers();

        if (!window.map.hasLayer(window.routeLayerGroup)) {
            window.map.addLayer(window.routeLayerGroup);
        }

        if (!window.liveFleetSocket || window.liveFleetSocket.readyState === WebSocket.CLOSED || window.liveFleetSocket.readyState === WebSocket.CLOSING) {
            console.log("🔄 Re-establishing dropped Live Fleet telemetry line...");
            window.connectLiveFleet();
        }

        // Exact id match: 'UYO-VEH-1' must not also disable 'UYO-VEH-10' ... 'UYO-VEH-15'.
        const idPattern = new RegExp(`['"]${window.escapeRegex(vehicleId)}['"]`);
        const btns = document.querySelectorAll('button');
        btns.forEach(btn => {
            const exactById = btn.dataset && btn.dataset.deployVehicle === vehicleId;
            const exactByOnclick = idPattern.test(btn.getAttribute('onclick') || '');
            if (btn.innerText.includes('Deploy Live Mission') && (exactById || exactByOnclick)) {
                btn.innerHTML = `<i class="fa-solid fa-satellite-dish fa-beat" style="color: #4ade80;"></i> Tracking Live`;
                btn.style.backgroundColor = "#166534";
                btn.style.cursor = "not-allowed";
                btn.disabled = true;
            }
        });

        const target = useWhatsApp ? whatsappLink : trackingUrl;
        if (newTab && !newTab.closed) {
            newTab.location.href = target;
        } else {
            // Pop-up blocked: the mission IS deployed, so hand over the link instead of failing.
            try { await navigator.clipboard.writeText(trackingUrl); } catch (e) { /* clipboard may be unavailable */ }
            alert(`Mission deployed. Your browser blocked the pop-up, so send the driver this link:\n\n${trackingUrl}`);
        }

    } catch (err) {
        if (newTab && !newTab.closed) newTab.close();
        console.error("Critical Synchronization Error:", err);
        if (!dispatched) {
            // Nothing was accepted by the server: give the session savings back so a retry still counts them.
            if (claimedMetrics) window.sessionMetricsCommitted = false;
            alert(`❌ Deployment Failed!\n\n${err.message}`);
        } else {
            alert(`⚠️ Mission ${vehicleId} was deployed, but the dashboard could not finish updating:\n\n${err.message}\n\nRefresh the page to see live tracking.`);
        }
    }
};

// --- LIVE TELEMETRY ---
window._ws = { backoff: 1000, reconnectTimer: null, heartbeat: null, authFailed: false };

window.syncRouteGeometry = async function(vId) {
    const st = window.routeSyncState[vId] || (window.routeSyncState[vId] = { inFlight: false, retryAt: 0 });
    if (st.inFlight || Date.now() < st.retryAt) return;     // at most one attempt per 15 s per vehicle
    st.inFlight = true;
    console.log(`🔄 Global Sync Triggered: Fetching missing route geometry for ${vId}...`);
    try {
        const syncRes = await fetch(`${window.API_BASE_URL}/api/vrp/active-missions`, {
            method: 'GET',
            headers: window.authHeaders()
        });
        if (window.handleAuthFailure(syncRes.status)) return;
        if (!syncRes.ok) throw new Error(`HTTP ${syncRes.status}`);
        const syncData = await syncRes.json();

        if (syncData.active_missions && syncData.active_missions[vId]) {
            const rawCoords = syncData.active_missions[vId].coords || [];

            // Safely extract finite [lat, lng] regardless of array format or {lat, lng|lon} dict format
            const extractedCoords = rawCoords
                .map(c => Array.isArray(c)
                    ? [Number(c[0]), Number(c[1])]
                    : [Number(c?.lat), Number(c?.lng ?? c?.lon)])
                .filter(p => Number.isFinite(p[0]) && Number.isFinite(p[1]));

            if (extractedCoords.length >= 2) {
                const isBike = window.fleetRegistry[vId] !== undefined
                    ? window.fleetRegistry[vId]
                    : String(vId).toLowerCase().includes('bike');
                const routeColor = window.fleetColors[vId] || (isBike ? '#38bdf8' : '#f59e0b');
                const coreWeight = isBike ? 3.5 : 4.5;
                const theme = window.getCartographicTheme();

                const syncCasing = L.polyline(extractedCoords, {
                    color: theme.casingColor,
                    weight: coreWeight + 3.5,
                    opacity: theme.casingOpacity,
                    lineCap: 'round',
                    lineJoin: 'round',
                    pane: 'routeCasingPane',
                    interactive: false
                }).addTo(window.routeLayerGroup);
                window._routeCasings.push(syncCasing);

                L.polyline(extractedCoords, {
                    color: routeColor,
                    weight: coreWeight,
                    opacity: 0.9,
                    dashArray: '10, 10',
                    lineCap: 'round',
                    lineJoin: 'round',
                    pane: 'routePane'
                }).addTo(window.routeLayerGroup);

                window.fleetRegistry[vId] = isBike;
                window.fleetColors[vId] = routeColor;
                window.activeDeployments[vId] = extractedCoords;
                window.updateLegendActiveRoutes();
                console.log(`✅ Global Sync Complete: Route drawn for ${vId}`);
            }
        }
    } catch (err) {
        console.warn("Global Sync Failed:", err);
    } finally {
        st.inFlight = false;
        if (!window.activeDeployments[vId]) st.retryAt = Date.now() + 15000;
    }
};

window.handleTelemetryMessage = async function(rawData) {
    if (!rawData || typeof rawData !== 'object') return;
    if (rawData.type === 'auth_ok' || rawData.type === 'pong') return;   // control frames
    if (rawData.type === 'reroute' && rawData.vehicle_id) {
        window.showToast(`Route v${rawData.route_version || '?'} pushed to ${rawData.vehicle_id}.`, 6000);
        return;
    }

    if (window.DEBUG_TELEMETRY) console.debug(`WS [${new Date().toISOString()}]`, rawData);

    const payload = rawData.telemetry ? rawData.telemetry : rawData;
    const vId = payload.vehicle_id || payload.id;
    if (!vId) return;

    // Mission finished: drop the marker (the API now includes status on the broadcast).
    if (payload.status === 'completed') {
        console.log(`🏁 Mission Completed for ${vId}`);
        const done = window.liveMarkers[vId];
        if (done) {
            if (done._slideFrame) cancelAnimationFrame(done._slideFrame);
            window.map.removeLayer(done);
            delete window.liveMarkers[vId];
        }
        delete window.lastTelemetry[vId];
        delete window.lastVehiclePos[vId];
        return;
    }

    // Stop markers (Arrived / Departed) are events, not positions.
    if (payload.event) {
        (window.stopEvents[vId] = window.stopEvents[vId] || []).push({
            event: payload.event, stop_seq: payload.stop_seq, ts: payload.event_ts || payload.server_ts
        });
        console.info(`📍 ${vId} ${payload.event} stop ${payload.stop_seq}`);
        return;
    }

    // 🔴 STRICT SCHEMA FIX: API sends 'lat' and 'lon' (older senders used 'lng').
    const markerLat = parseFloat(payload.lat);
    const markerLng = parseFloat(payload.lng ?? payload.lon);
    if (!Number.isFinite(markerLat) || !Number.isFinite(markerLng)) return;

    // Ignore duplicates and out-of-order fixes within one driver session.
    const prev = window.lastTelemetry[vId];
    const seq = Number.isInteger(payload.seq) ? payload.seq : null;
    if (prev && seq !== null && payload.session_id && prev.session === payload.session_id && seq <= prev.seq) return;
    const nowMs = performance.now();
    const gapMs = prev ? nowMs - prev.at : null;
    window.lastTelemetry[vId] = {
        session: payload.session_id || null,
        seq: seq !== null ? seq : (prev ? prev.seq : -1),
        at: nowMs
    };
    window.lastVehiclePos[vId] = { lat: markerLat, lon: markerLng, at: Date.now() };

    if (!window.activeDeployments[vId]) {
        window.syncRouteGeometry(vId);   // not awaited: the marker must not wait for a network call
    }

    // Animate over the real spacing between updates (the old fixed 667 ms assumed 1.5 Hz).
    const durationMs = gapMs === null ? 0 : Math.min(2000, Math.max(200, gapMs));
    const acc = Number(payload.accuracy);
    const lowAccuracy = Number.isFinite(acc) && acc > window.MAX_DISPLAY_ACCURACY_M;

    const isBike = window.fleetRegistry[vId] !== undefined
        ? window.fleetRegistry[vId]
        : String(vId).toLowerCase().includes('bike');

    // --- Hardware-Accelerated 60FPS JS Interpolation ---
    if (window.liveMarkers[vId]) {
        const marker = window.liveMarkers[vId];

        const el = marker.getElement();
        if (el) {
            el.style.transition = 'none';
        }

        marker.slideTo([markerLat, markerLng], durationMs);
        marker.setZIndexOffset(1000);
        marker.setOpacity(lowAccuracy ? 0.45 : 1);

    } else {
        window.liveMarkers[vId] = L.marker([markerLat, markerLng], {
            icon: window.createLiveIcon(vId, isBike),
            pane: 'poiPane',
            zIndexOffset: 1000,
            opacity: lowAccuracy ? 0.45 : 1
        }).addTo(window.map).bindTooltip(`${vId} • Live`, { direction: 'top', offset: [0, -12] });
    }

    // --- Strict Deviation Alert Mapping ---
    const dotEl = document.getElementById(`ping-dot-${vId}`);
    const badgeEl = document.getElementById(`ping-badge-${vId}`);
    if (payload.deviation_alert) {
        if (dotEl && badgeEl) {
            dotEl.style.background = '#f97316';
            dotEl.style.boxShadow = '0 0 25px #f97316';
            dotEl.style.border = '3px solid #000000';
            badgeEl.style.border = '1px solid #f97316';
            badgeEl.style.color = '#f97316';
        }
        console.warn(`🚨 CRITICAL: ${vId} has deviated from the optimized route!`);
    } else if (dotEl && badgeEl) {
        const markerColor = window.fleetColors[vId] || (isBike ? '#38bdf8' : '#f59e0b');
        dotEl.style.background = markerColor;
        dotEl.style.boxShadow = `0 0 15px ${markerColor}`;
        dotEl.style.border = '2.5px solid white';
        badgeEl.style.border = `1px solid ${markerColor}`;
        badgeEl.style.color = 'white';
    }
};

window.connectLiveFleet = function() {
    const existing = window.liveFleetSocket;
    if (existing && (existing.readyState === WebSocket.CONNECTING || existing.readyState === WebSocket.OPEN)) return;
    if (window._ws.authFailed) return;
    const key = localStorage.getItem('uyo_license_key');
    if (!key) return;

    const socket = new WebSocket(`${window.WS_BASE_URL}/ws/live-fleet`);
    window.liveFleetSocket = socket;

    socket.onopen = function() {
        // The API expects the licence key as the FIRST message (it is never relayed to other clients).
        socket.send(JSON.stringify({ type: 'auth', license_key: key }));
        window._ws.backoff = 1000;
        clearInterval(window._ws.heartbeat);
        window._ws.heartbeat = setInterval(() => {
            if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'ping' }));
        }, 25000);
        console.log("📡 Live Fleet Telemetry: Connected & Listening");
    };

    socket.onmessage = function(event) {
        let rawData;
        try {
            rawData = JSON.parse(event.data);
        } catch (e) {
            console.error("Failed to parse WebSocket JSON.");
            return;
        }
        window.handleTelemetryMessage(rawData);
    };

    socket.onclose = function(ev) {
        clearInterval(window._ws.heartbeat);
        if (window.liveFleetSocket !== socket) return;          // closed on purpose, or replaced by a newer socket
        if (ev.code === 4401) {                                  // licence rejected (invalid, expired, or rate-limited)
            window._ws.authFailed = true;
            window.notifyOnce('ws-auth', "Live tracking could not be authorised. Check your subscription or sign in again, then reload.");
            return;
        }
        const delay = window._ws.backoff;
        window._ws.backoff = Math.min(30000, delay * 2);
        console.warn(`Live Fleet socket closed (code ${ev.code}). Reconnecting in ${Math.round(delay / 1000)} s.`);
        clearTimeout(window._ws.reconnectTimer);
        window._ws.reconnectTimer = setTimeout(window.connectLiveFleet, delay);
    };

    socket.onerror = function(error) { console.error("WebSocket Error:", error); };
};

window.triggerTrafficRecalculate = async function(vehicleId) {
    if (!window.FEATURES.reroute) {
        alert("Live re-routing is disabled.");
        return;
    }

    const currentPlan = window.activeRoutePlans[vehicleId];
    if (!Array.isArray(currentPlan) || currentPlan.length < 2) {
        alert("Cannot recalculate: No active route plan found for this vehicle.");
        return;
    }

    // Exclude depot anchors and any stops the driver already marked 'departed'.
    const departedSeqs = new Set(
        (window.stopEvents[vehicleId] || [])
            .filter(ev => ev.event === 'departed' && ev.stop_seq != null)
            .map(ev => Number(ev.stop_seq))
    );

    const deliveryById = new Map((window.dynamicDeliveries || []).map(d => [String(d.id), d]));
    const remainingStops = currentPlan.filter((wp, idx) => {
        if (!wp || wp.order_id === 'DEPOT' || wp.order_id === 'LIVE-ORIGIN') return false;
        if (idx === 0 || idx === currentPlan.length - 1) return false;
        if (departedSeqs.has(Number(wp.sequence))) return false;
        return Number.isFinite(Number(wp.lat)) && Number.isFinite(Number(wp.lng ?? wp.lon));
    });

    if (remainingStops.length === 0) {
        alert(`All delivery stops for ${vehicleId} are already completed.`);
        return;
    }

    const btn = document.getElementById(`recalc-btn-${vehicleId}`);
    try {
        if (btn) {
            btn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> Recalculating...`;
            btn.disabled = true;
        }

        // Prefer the vehicle's live GPS fix as origin; fall back to the saved dispatch hub.
        const livePos = window.lastVehiclePos[vehicleId];
        const useLiveOrigin = Boolean(livePos && window.isInsideUyoBounds(livePos.lat, livePos.lon));
        const origin = useLiveOrigin
            ? { lat: parseFloat(livePos.lat.toFixed(6)), lon: parseFloat(livePos.lon.toFixed(6)) }
            : window.getDepotApiPayload();

        const isBike = window.fleetRegistry[vehicleId] !== undefined
            ? Boolean(window.fleetRegistry[vehicleId])
            : String(vehicleId).toLowerCase().includes('bike');

        const fleetSpec = isBike
            ? { id: vehicleId, type: "bike", capacity: 50, speed_factor: 1.2, fixed_cost: 100, cost_per_km: 1 }
            : { id: vehicleId, type: "van", capacity: 1000, speed_factor: 1.0, fixed_cost: 10000, cost_per_km: 5 };

        const remainingDeliveries = remainingStops.map((wp, i) => {
            const orig = deliveryById.get(String(wp.order_id));
            return {
                id: String(wp.order_id || `REM-${i + 1}`),
                lat: parseFloat(Number(wp.lat).toFixed(6)),
                lon: parseFloat(Number(wp.lng ?? wp.lon).toFixed(6)),
                weight: orig && Number(orig.weight) > 0 ? Number(orig.weight) : 1,
                customer_name: String(wp.customer_name || 'Unknown Customer').slice(0, 120),
                phone: String(wp.phone || 'N/A').slice(0, 32)
            };
        });

        const solveRes = await fetch(`${window.API_BASE_URL}/api/vrp/solve-dynamic`, {
            method: 'POST',
            headers: window.authHeaders(),
            body: JSON.stringify({
                depot: origin,
                deliveries: remainingDeliveries,
                fleet: [fleetSpec]
            })
        });

        if (window.handleAuthFailure(solveRes.status)) return;
        if (!solveRes.ok) {
            const errBody = await solveRes.json().catch(() => ({}));
            throw new Error(window.describeLocationErrors(window.formatApiError(errBody, `Traffic Engine Failed (${solveRes.status})`)));
        }

        const data = await solveRes.json();
        window.captureSolveResult(data);

        const solvedRoutes = Array.isArray(data.routes) ? data.routes : [];
        const solved = solvedRoutes.find(r => r.route && r.route.length > 2) || solvedRoutes[0];
        if (!solved || !Array.isArray(solved.route) || solved.route.length < 3) {
            throw new Error("Solver returned no feasible reroute for remaining stops.");
        }

        if (data.traffic_multiplier > 1.0) {
            document.body.style.borderTop = "5px solid #f97316";
            setTimeout(() => { document.body.style.borderTop = "none"; }, 5000);
        }

        const hubLabel = window.depotLocation.label || 'Command Center Depot';
        const originLabel = useLiveOrigin ? `${vehicleId} Live Position` : hubLabel;
        const locDict = { 0: [origin.lat, origin.lon], "0": [origin.lat, origin.lon], depot: [origin.lat, origin.lon] };
        const metaDict = {
            0: { id: useLiveOrigin ? 'LIVE-ORIGIN' : 'DEPOT', customer_name: originLabel, phone: 'N/A' },
            "0": { id: useLiveOrigin ? 'LIVE-ORIGIN' : 'DEPOT', customer_name: originLabel, phone: 'N/A' }
        };
        remainingDeliveries.forEach((d, idx) => {
            locDict[idx + 1] = [d.lat, d.lon];
            locDict[String(idx + 1)] = [d.lat, d.lon];
            locDict[d.id] = [d.lat, d.lon];
            metaDict[idx + 1] = d;
            metaDict[String(idx + 1)] = d;
            metaDict[d.id] = d;
        });

        const newRoutePlan = [];
        const gpsPath = [];
        let seqNum = 1;
        solved.route.forEach((node, idx) => {
            const isReturnToOrigin = idx === solved.route.length - 1;
            const coords = isReturnToOrigin
                ? [window.depotLocation.lat, window.depotLocation.lon]
                : locDict[node];
            const meta = isReturnToOrigin
                ? { id: 'DEPOT', customer_name: hubLabel, phone: 'N/A' }
                : (metaDict[node] || { id: 'DEPOT', customer_name: originLabel, phone: 'N/A' });
            if (coords) {
                gpsPath.push(coords);
                newRoutePlan.push({
                    sequence: seqNum++,
                    lat: coords[0],
                    lng: coords[1],
                    customer_name: String(meta.customer_name || hubLabel).slice(0, 120),
                    phone: String(meta.phone || 'N/A').slice(0, 32),
                    order_id: String(meta.id || `ORD-${seqNum}`).slice(0, 64)
                });
            }
        });

        if (gpsPath.length < 2) throw new Error("Reroute geometry had fewer than 2 valid coordinates.");

        const originCoord = gpsPath[0];
        const destCoord = gpsPath[gpsPath.length - 1];
        const waypointsStr = gpsPath.length > 2
            ? gpsPath.slice(1, -1).map(c => `${c[0]},${c[1]}`).join('|')
            : '';
        const newMapUrl = `https://www.google.com/maps/dir/?api=1&origin=${originCoord[0]},${originCoord[1]}&destination=${destCoord[0]},${destCoord[1]}${waypointsStr ? '&waypoints=' + waypointsStr : ''}&travelmode=driving`;

        const pushRes = await fetch(`${window.API_BASE_URL}/api/vrp/push-reroute`, {
            method: 'POST',
            headers: window.authHeaders(),
            body: JSON.stringify({
                vehicle_id: vehicleId,
                route_plan: newRoutePlan,
                new_gmaps_url: newMapUrl,
                reason: `Live traffic reroute (${data.traffic_multiplier || 1}x)`
            })
        });

        if (window.handleAuthFailure(pushRes.status)) return;
        if (!pushRes.ok) {
            const errBody = await pushRes.json().catch(() => ({}));
            throw new Error(window.formatApiError(errBody, `Push failed (${pushRes.status})`));
        }

        const pushData = await pushRes.json();

        // Fetch road geometry via OSRM (fallback to straight-line preview) and redraw only this vehicle
        let routeCoords = null;
        try {
            const coordStr = gpsPath.map(c => `${c[1]},${c[0]}`).join(';');
            const r1 = await fetch(`https://router.project-osrm.org/route/v1/driving/${coordStr}?overview=full&geometries=geojson`);
            if (r1.ok) {
                const od = await r1.json();
                if (od && od.code === 'Ok') routeCoords = od.routes[0].geometry.coordinates.map(c => [c[1], c[0]]);
            }
        } catch (e) { /* fallback below */ }
        const straightLinePreview = !routeCoords;
        if (straightLinePreview) routeCoords = gpsPath;

        const color = window.fleetColors[vehicleId] || (isBike ? window.ROUTE_PALETTES.bike[0] : window.ROUTE_PALETTES.van[0]);
        const routeWeight = isBike ? 3.5 : 5;
        const theme = window.getCartographicTheme();

        if (!window.vehicleRouteLayers[vehicleId]) {
            window.vehicleRouteLayers[vehicleId] = L.layerGroup().addTo(window.routeLayerGroup);
        } else {
            window.vehicleRouteLayers[vehicleId].clearLayers();
        }
        const vGroup = window.vehicleRouteLayers[vehicleId];

        const casing = L.polyline(routeCoords, {
            color: theme.casingColor,
            weight: routeWeight + 3.5,
            opacity: theme.casingOpacity,
            lineCap: 'round',
            lineJoin: 'round',
            pane: 'routeCasingPane',
            interactive: false
        }).addTo(vGroup);
        window._routeCasings.push(casing);

        const routeLine = L.polyline(routeCoords, {
            color: color,
            weight: routeWeight,
            opacity: 0.95,
            lineCap: 'round',
            lineJoin: 'round',
            pane: 'routePane',
            dashArray: straightLinePreview ? '6, 8' : null
        }).addTo(vGroup);

        newRoutePlan.forEach((wp, idx) => {
            if (idx === 0 || idx === newRoutePlan.length - 1) return;
            const stopNum = idx;
            const popupHtml = `
                <div style="text-align: center;">
                    <span style="display: inline-block; font-size: 10px; font-weight: 800; color: #ffffff; background: #0f172a; border: 1.5px solid ${color}; padding: 1px 7px; border-radius: 999px; margin-bottom: 4px;">${window.escapeHtml(vehicleId)} ? Stop #${stopNum} (v${pushData.route_version})</span><br>
                    <b style="color: #1f2937;">Drop-off: ${window.escapeHtml(wp.customer_name || 'Unknown')}</b><br>
                    <span style="font-size: 11px; color: #4b5563;">📞 ${window.escapeHtml(wp.phone || 'N/A')}</span><br>
                    <span style="font-size: 10px; font-weight: bold; color: #0d9488;">Order ID: ${window.escapeHtml(wp.order_id)}</span>
                </div>
            `;
            L.marker([wp.lat, wp.lng], {
                icon: L.divIcon({
                    className: 'seq',
                    html: `<div style="background: #0f172a; color: #ffffff; border: 2.5px solid ${color}; border-radius: 50%; width: 24px; height: 24px; display: flex; align-items: center; justify-content: center; font-weight: 900; font-size: 11px; box-shadow: 0 2px 6px rgba(0,0,0,0.65);">${stopNum}</div>`,
                    iconSize: [24, 24],
                    iconAnchor: [12, 12],
                    popupAnchor: [0, -12]
                }),
                pane: 'poiPane'
            }).addTo(vGroup)
              .bindTooltip(`${vehicleId} • Stop #${stopNum} (v${pushData.route_version})`, { direction: 'top', offset: [0, -10] })
              .bindPopup(popupHtml);
        });

        try {
            if (typeof L.polylineDecorator === 'function') {
                const arrowSize = isBike ? 11 : 13;
                const decorator = L.polylineDecorator(routeLine, {
                    patterns: [{
                        offset: 35,
                        repeat: 85,
                        symbol: L.Symbol.arrowHead({
                            pixelSize: arrowSize,
                            polygon: true,
                            pathOptions: {
                                color: theme.arrowStroke,
                                fillColor: theme.arrowFill,
                                fillOpacity: 0.95,
                                weight: 1,
                                pane: 'routeArrowPane'
                            }
                        })
                    }]
                }).addTo(vGroup);
                decorator._arrowSize = arrowSize;
                window._routeArrows.push(decorator);
            }
        } catch (err) { /* ignore decorator errors */ }

        window.activeRoutePlans[vehicleId] = newRoutePlan;
        window.activeDeployments[vehicleId] = routeCoords;
        window.fleetDropCounts[vehicleId] = Math.max(0, newRoutePlan.length - 2);
        window.updateLegendActiveRoutes();

        window.showToast(`Reroute v${pushData.route_version} sent to ${vehicleId} (${window.fleetDropCounts[vehicleId]} remaining stops).`, 8000);
    } catch (err) {
        console.error("Reroute Error:", err);
        alert(`Failed to recalculate route for ${vehicleId}:

${err.message}`);
    } finally {
        if (btn) {
            btn.innerHTML = `<i class="fa-solid fa-code-merge"></i> Recalculate Traffic`;
            btn.disabled = false;
        }
    }
};

// CSV cell: neutralise spreadsheet formulas and quote when needed.
window.csvCell = function(value) {
    let s = value === null || value === undefined ? '' : String(value);
    if (typeof value === 'string' && /^[=+\-@\t\r]/.test(s)) s = "'" + s;   // formula-injection guard
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

// Figures for the report come from THIS run (data.physics_engine, stored by the solve), never from the sidebar tiles:
// those show lifetime totals (from /api/vrp/history) or session totals, and reading them put a lifetime
// N523,002 next to "0% distance saved" in a client report.
window.runIntelForReport = function(data) {
    const pe = window.currentPhysicsEngine || {};
    const routes = (data && (data.routes || data.optimized_routes)) || [];
    return {
        fuel_saved: `₦${(Number(pe.fuel_saved) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
        efficiency: `${(Number(pe.efficiency) || 0).toFixed(1)}%`,
        co2_saved: `${(Number(pe.co2_saved) || 0).toFixed(2)} kg`,
        drops: routes.reduce((acc, r) => acc + (r.route ? Math.max(0, r.route.length - 2) : 0), 0),
        total_mins: window.currentMissionMins ? window.currentMissionMins.toFixed(2) : 0
    };
};

window.downloadSurveyManifest = function(routeData, opIntelData) {
    opIntelData = opIntelData || {};
    // "Cumulative Time" is the running clock from shift start (it was mislabelled "Travel Leg").
    let csvContent = "\uFEFFVehicle ID,Vehicle Type,Stop Sequence,Estimated Arrival (ETA),Location Index (0 = Depot),Load After Stop (kg),Cumulative Time (Mins),Status\n";

    const routesArray = routeData.routes || routeData.optimized_routes || [];

    routesArray.forEach(route => {
        const vehicleId = route.vehicle_id || route.id || "UYO-VEH-1";
        const vehicleType = route.vehicle_type || route.type || "van";
        const routeTotalMins = Number(route.travel_time_min ?? route.total_time_mins) || 0;

        let details = route.route_details;
        if (!details && route.route) {
            details = route.route.map((nodeId, idx) => {
                return {
                    stop_sequence: idx,
                    node_id: nodeId,
                    arrival_time: "Calculated Live",
                    demand: (idx === 0 || idx === route.route.length - 1) ? 0 : 1,
                    cumulative_mins: 0
                };
            });
        }

        if (!details) return;

        const maxSeq = details.length - 1;

        details.forEach(stop => {
            let status = "On Route";
            if (stop.stop_sequence === maxSeq) status = "Return to Depot";

            csvContent += [
                vehicleId,
                vehicleType,
                stop.stop_sequence,
                stop.arrival_time || "00:00 AM",
                stop.node_id,
                stop.demand || stop.weight_load_after_stop || stop.inventory_load || 0,
                Number(stop.cumulative_mins != null ? stop.cumulative_mins : (stop.stop_sequence === maxSeq ? routeTotalMins : 0)).toFixed(2),
                status
            ].map(window.csvCell).join(",") + "\n";
        });
    });

    const summary = (label, value) => csvContent += [label, value, '', '', '', '', '', ''].map(window.csvCell).join(",") + "\n";

    csvContent += ",,,,,,,\n";
    csvContent += "--- EXECUTIVE BI SUMMARY ---,,,,,,,\n";

    summary("Dispatch Hub", window.depotLocation.label || "Command Center Depot");
    summary("Hub Coordinates (WGS84)", `${window.depotLocation.lat}, ${window.depotLocation.lon}`);
    summary("Total Orders Dispatched", `${opIntelData.drops || 0} Drops`);
    summary("Total Fleet Operation Time", `${opIntelData.total_mins || 0} Mins`);

    const m = window.currentMetrics;
    if (m) {
        summary("Measured Route Distance (km)", m.distance_km);
        summary("Baseline: Same Stops In Entry Order (km)", m.baseline_input_order_km);
        summary("Baseline: Nearest Neighbour (km)", m.baseline_nearest_neighbour_km);
        summary("Distance Saved vs Entry Order (%)", m.reduction_vs_input_order_pct);
        summary("Distance Saved vs Nearest Neighbour (%)", m.reduction_vs_nearest_neighbour_pct);
    }

    summary("Estimated Fuel Saved This Run (est.)", opIntelData.fuel_saved || '₦0');
    summary("Distance Saved This Run (%)", opIntelData.efficiency || '0%');
    summary("Estimated CO2 Avoided This Run (est.)", opIntelData.co2_saved || '0 kg');

    const a = window.currentAssumptions;
    if (a) {
        summary("Estimate Assumptions", `${a.km_per_liter} km/L; NGN ${a.fuel_price_ngn_per_liter}/L; ${a.co2_kg_per_liter} kg CO2/L`);
    }

    const now = new Date();
    const timestamp = now.toISOString().replace('T', ' ').substring(0, 19);
    summary("Optimization Timestamp (UTC)", timestamp);

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement("a");
    const url = URL.createObjectURL(blob);
    link.setAttribute("href", url);

    const filenameId = Math.floor(Math.random() * 900000) + 100000;
    link.setAttribute("download", `Uyo_Logistics_Report_${filenameId}.csv`);
    link.style.visibility = 'hidden';

    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
};

// --- 1. SECURITY HANDSHAKE (OPTIMISTIC UI SECURE BOOT) ---
const activeLicenseKey = localStorage.getItem('uyo_license_key');

if (!activeLicenseKey) {
    console.warn("Unauthorized access attempt. Redirecting to Secure Login.");
    window.location.replace("login.html");
} else {
    // bootCommandCenter() calls window.fetchLifetimeMetrics() once, which validates the key (401/403/402).
    bootCommandCenter();
}

// ==============================================================================
// --- MASTER BOOTLOADER (GATED APPLICATION LOGIC) ---
// ==============================================================================
function bootCommandCenter() {

    console.log("🚀 Uyo Logistics Engine v2.9.0 LOADED - Quota Pill, POI Resilience, Live Rerouting & Cloud Hub Active");

    // Restore this license's saved dispatch hub before initializing the map
    window.depotLocation = window.loadTenantDepot();

    const uyoCenter = [5.0377, 7.9128];
    const initialCenter = window.depotLocation.configured
        ? [window.depotLocation.lat, window.depotLocation.lon]
        : uyoCenter;

    // 🔴 SURVEY-GRADE FIX: Frontend bounds perfectly synced to vrp.py matrix
    const uyoMathematicalBounds = L.latLngBounds(
        L.latLng(window.UYO_BOUNDS_SPEC.minLat, window.UYO_BOUNDS_SPEC.minLon),
        L.latLng(window.UYO_BOUNDS_SPEC.maxLat, window.UYO_BOUNDS_SPEC.maxLon)
    );

    const darkMap = L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png?key=cb1_25zt_1_55c6b7ed19fd0cb6b0e8591b', {
        attribution: '© OpenStreetMap contributors, © CARTO',
        subdomains: 'abcd',
        maxZoom: 22,
        maxNativeZoom: 19
    });
    const lightMap = L.tileLayer('https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png?key=cb1_25zt_1_55c6b7ed19fd0cb6b0e8591b', {
        attribution: '© OpenStreetMap contributors, © CARTO',
        subdomains: 'abcd',
        maxZoom: 22,
        maxNativeZoom: 19
    });
    const satellite = L.tileLayer('https://mt1.google.com/vt/lyrs=s&x={x}&y={y}&z={z}', {
        attribution: '© Google',
        maxZoom: 22,
        maxNativeZoom: 20
    });

    window.map = L.map('map', { center: initialCenter, zoom: 13, maxZoom: 22, layers: [darkMap], zoomControl: false });
    L.control.zoom({ position: 'bottomright' }).addTo(window.map);

    L.control.scale({ position: 'bottomleft', metric: true, imperial: false }).addTo(window.map);

    const mapLegend = L.control({ position: 'bottomleft' });
    mapLegend.onAdd = function () {
        const div = L.DomUtil.create('div', 'info legend');
        div.style.cssText = "background-color: rgba(31, 41, 55, 0.94); border-radius: 8px; border: 1px solid #374151; box-shadow: 0 10px 15px -3px rgba(0, 0, 0, 0.55); color: #e5e7eb; font-family: ui-sans-serif, system-ui, sans-serif; backdrop-filter: blur(4px); overflow: hidden; transition: all 0.3s ease; margin-bottom: 5px; min-width: 196px; max-width: 240px;";
        const buildSwatchBar = (palette, heightPx) =>
            `<span style="display:inline-flex; width:26px; height:${heightPx}px; border:1px solid #0f172a; border-radius:2px; overflow:hidden; margin-right:6px; flex-shrink:0;">` +
            palette.map(c => `<span style="flex:1; background:${c};"></span>`).join('') +
            `</span>`;
        const t = window.getCartographicTheme();
        div.innerHTML = `
            <div id="legend-header" style="padding: 8px 12px; cursor: pointer; display: flex; align-items: center; justify-content: space-between; user-select: none;">
                <span style="font-weight: 900; color: #60a5fa; text-transform: uppercase; letter-spacing: 0.05em; font-size: 10px;">
                    <i class="fa-solid fa-layer-group" style="margin-right: 4px;"></i> Spatial Legend
                </span>
                <i id="legend-chevron" class="fa-solid fa-chevron-up" style="font-size: 10px; margin-left: 14px; transition: transform 0.3s ease;"></i>
            </div>

            <div id="legend-content" style="padding: 0 12px 12px 12px; font-size: 11px; line-height: 1.75; display: none; max-height: min(46vh, 340px); overflow-y: auto;">
                <div style="display: flex; align-items: center;">
                    ${buildSwatchBar(window.ROUTE_PALETTES.van, 5)} Van Routes (Warm)
                </div>
                <div style="display: flex; align-items: center;">
                    ${buildSwatchBar(window.ROUTE_PALETTES.bike, 4)} Bike Routes (Cool)
                </div>
                <div style="display: flex; align-items: center;">
                    <span id="legend-boundary-swatch" style="display: inline-block; width: 26px; border-top: 2px dashed ${t.boundaryColor}; margin-right: 6px; flex-shrink: 0;"></span> Operations Boundary
                </div>

                <div id="legend-active-routes" style="display: none;"></div>

                <div style="font-weight: bold; margin-top: 8px; margin-bottom: 4px; border-bottom: 1px solid #374151; padding-bottom: 2px;">Market Hotspots (Gi*)</div>
                <div style="display: flex; height: 10px; margin-top: 4px; border-radius: 2px; overflow: hidden; border: 1px solid #4b5563;">
                    <div style="flex: 1; background-color: rgba(253, 174, 97, 0.55);"></div>
                    <div style="flex: 1; background-color: rgba(215, 25, 28, 0.65);"></div>
                </div>
                <div style="display: flex; justify-content: space-between; font-size: 9px; color: #9ca3af; margin-top: 2px; font-weight: bold;">
                    <span>95% Sig.</span>
                    <span>99% Sig.</span>
                </div>

                <div style="font-weight: bold; margin-top: 8px; margin-bottom: 4px; border-bottom: 1px solid #374151; padding-bottom: 2px;">Accessibility Reach</div>
                <div style="display: flex; height: 10px; margin-top: 4px; border-radius: 2px; overflow: hidden; border: 1px solid #4b5563;">
                    <div style="flex: 1; background-color: rgba(13, 148, 136, 0.75);"></div>
                    <div style="flex: 1; background-color: rgba(20, 184, 166, 0.50);"></div>
                    <div style="flex: 1; background-color: rgba(94, 234, 212, 0.30);"></div>
                </div>
                <div style="display: flex; justify-content: space-between; font-size: 9px; color: #9ca3af; margin-top: 2px; font-weight: bold;">
                    <span>5 Min</span>
                    <span>10 Min</span>
                    <span>15 Min</span>
                </div>

                <div style="display: flex; align-items: center; margin-top: 8px;">
                    <div style="width: 12px; height: 12px; border-radius: 50%; border: 3px solid #3b82f6; background: #ffffff; margin-right: 6px; margin-left: 1px; box-shadow: 0 0 8px rgba(59, 130, 246, 0.8);"></div> Dispatch Hub
                </div>
                <div style="display: flex; align-items: center; margin-top: 4px;">
                    <div style="width: 10px; height: 10px; border-radius: 50%; border: 2px solid #3b82f6; background: white; margin-right: 8px; margin-left: 2px; box-shadow: 0 0 5px rgba(255,255,255,0.5);"></div> Unassigned Drop
                </div>
                <div style="display: flex; align-items: center; margin-top: 4px;">
                    <div style="width: 10px; height: 10px; border-radius: 50%; border: 2px solid white; background: #ef4444; margin-right: 8px; margin-left: 2px; box-shadow: 0 0 8px #ef4444;"></div> Live Fleet Ping
                </div>
            </div>
        `;
        L.DomEvent.disableClickPropagation(div);
        L.DomEvent.disableScrollPropagation(div);

        const header = div.querySelector('#legend-header');
        const content = div.querySelector('#legend-content');
        const chevron = div.querySelector('#legend-chevron');
        let isOpen = false;
        if (header && content && chevron) {
            header.onclick = function() {
                isOpen = !isOpen;
                content.style.display = isOpen ? 'block' : 'none';
                chevron.style.transform = isOpen ? 'rotate(180deg)' : 'rotate(0deg)';
            };
        }
        return div;
    };
    mapLegend.addTo(window.map);

    // --- CARTOGRAPHIC PANE HIERARCHY (Bottom -> Top) ---
    window.map.createPane('boundaryPane');       window.map.getPane('boundaryPane').style.zIndex = 290;
    window.map.createPane('hotspotPane');        window.map.getPane('hotspotPane').style.zIndex = 300;
    window.map.createPane('accessibilityPane');  window.map.getPane('accessibilityPane').style.zIndex = 310;
    window.map.createPane('routeCasingPane');    window.map.getPane('routeCasingPane').style.zIndex = 395;
    window.map.createPane('routePane');          window.map.getPane('routePane').style.zIndex = 400;
    window.map.createPane('routeArrowPane');     window.map.getPane('routeArrowPane').style.zIndex = 410;
    window.map.createPane('poiPane');            window.map.getPane('poiPane').style.zIndex = 600;

    // Prevent thematic overlays, casings, and directional arrowheads from capturing map clicks
    ['boundaryPane', 'hotspotPane', 'accessibilityPane', 'routeCasingPane', 'routeArrowPane'].forEach(p => {
        window.map.getPane(p).style.pointerEvents = 'none';
    });

    window.routeLayerGroup = L.layerGroup().addTo(window.map);
    const hotspotLayer = L.layerGroup();
    const boundaryLayer = L.layerGroup();
    const poiLayer = L.layerGroup();
    const accessibilityLayer = L.layerGroup();

    window.unassignedPinsLayer = L.layerGroup().addTo(window.map);

    const baseMaps = {
        "Command Center (Dark)": darkMap,
        "Clean Street (Light)": lightMap,
        "Satellite View": satellite
    };
    const overlayMaps = {
        "<b>Live Operations</b>": window.routeLayerGroup,
        "Demand Hotspots": hotspotLayer,
        "City Boundaries": boundaryLayer,
        "Points of Interest": poiLayer,
        "Accessibility": accessibilityLayer
    };

    const isMobile = window.innerWidth < 768;
    L.control.layers(baseMaps, overlayMaps, {
        position: 'topright',
        collapsed: isMobile
    }).addTo(window.map);

    const layerStyles = {
        boundaries: () => {
            const t = window.getCartographicTheme();
            return {
                color: t.boundaryColor,
                weight: t.boundaryWeight,
                opacity: t.boundaryOpacity,
                fillColor: t.boundaryColor,
                fillOpacity: t.boundaryFillOpacity,
                dashArray: '6, 6',
                interactive: false
            };
        },
        hotspots: (feature) => {
            const z = feature.properties?.z_score;
            const w = feature.properties?.weight;
            const edge = { color: "rgba(255, 255, 255, 0.35)", weight: 0.6, interactive: false };
            if (z !== undefined && z !== null) {
                if (z > 2.58)  return { ...edge, fillColor: "#d7191c", fillOpacity: 0.55 };
                if (z > 1.96)  return { ...edge, fillColor: "#fdae61", fillOpacity: 0.42 };
                if (z < -2.58) return { ...edge, fillColor: "#2c7bb6", fillOpacity: 0.55 };
                if (z < -1.96) return { ...edge, fillColor: "#abd9e9", fillOpacity: 0.42 };
                return { stroke: false, fillOpacity: 0, interactive: false };
            } else {
                if (w >= 0.8) return { ...edge, fillColor: "#d7191c", fillOpacity: 0.55 };
                if (w >= 0.6) return { ...edge, fillColor: "#fdae61", fillOpacity: 0.42 };
                if (w <= 0.2) return { ...edge, fillColor: "#2c7bb6", fillOpacity: 0.55 };
                if (w <= 0.4) return { ...edge, fillColor: "#abd9e9", fillOpacity: 0.42 };
                return { stroke: false, fillOpacity: 0, interactive: false };
            }
        },
        accessibility: (feature) => {
            const rawTime = feature.properties?.cost_level ?? feature.properties?.time ?? feature.properties?.cost;
            const timeVal = Number(rawTime);
            if (Number.isFinite(timeVal) && (timeVal <= 300 || (timeVal <= 5 && timeVal > 0))) {
                return { fillColor: '#0d9488', color: '#5eead4', weight: 1.2, opacity: 0.85, fillOpacity: 0.36, interactive: false };
            } else if (Number.isFinite(timeVal) && (timeVal <= 600 || (timeVal <= 10 && timeVal > 0))) {
                return { fillColor: '#14b8a6', color: '#99f6e4', weight: 1.0, opacity: 0.65, fillOpacity: 0.22, interactive: false };
            } else {
                return { fillColor: '#5eead4', color: '#ccfbf1', weight: 0.8, opacity: 0.45, fillOpacity: 0.12, interactive: false };
            }
        }
    };

    // Dynamically adjust casing, boundary, and arrowhead contrast when switching basemaps
    window.map.on('baselayerchange', function(e) {
        window._currentBasemap = e.name.includes('Light') ? 'light' : (e.name.includes('Satellite') ? 'satellite' : 'dark');
        const t = window.getCartographicTheme();

        boundaryLayer.eachLayer(layer => {
            if (typeof layer.setStyle === 'function') {
                layer.setStyle(layerStyles.boundaries());
            }
        });
        const boundarySwatch = document.getElementById('legend-boundary-swatch');
        if (boundarySwatch) boundarySwatch.style.borderTopColor = t.boundaryColor;
        (window._routeCasings || []).forEach(casing => {
            if (window.map.hasLayer(casing) && typeof casing.setStyle === 'function') {
                casing.setStyle({ color: t.casingColor, opacity: t.casingOpacity });
            }
        });
        (window._routeArrows || []).forEach(decorator => {
            try {
                if (window.map.hasLayer(decorator) && typeof decorator.setPatterns === 'function') {
                    decorator.setPatterns([{
                        offset: 35,
                        repeat: 85,
                        symbol: L.Symbol.arrowHead({
                            pixelSize: decorator._arrowSize || 12,
                            polygon: true,
                            pathOptions: {
                                color: t.arrowStroke,
                                fillColor: t.arrowFill,
                                fillOpacity: 0.95,
                                weight: 1,
                                pane: 'routeArrowPane'
                            }
                        })
                    }]);
                }
            } catch (err) { /* ignore decorator repaint errors */ }
        });
    });

    async function fetchSpatialLayer(endpoint, layerGroup, styleConfig, targetPane = 'overlayPane', attempt = 1) {
        if (layerGroup._loaded || layerGroup._loading) return;
        layerGroup._loading = true;
        try {
            const currentKey = localStorage.getItem('uyo_license_key');
            const response = await fetch(`${window.API_BASE_URL}/api/layers${endpoint}`, {
                method: 'GET',
                cache: 'no-store',
                headers: { 'Content-Type': 'application/json', 'x-license-key': currentKey }
            });

            if (response.status === 401) {
                console.error(`🔒 Session Expired: Rejected by ${endpoint}`);
                localStorage.removeItem('uyo_license_key');
                window.notifyOnce('layer-401', "Your Corporate License or Trial Key has expired. Please log in again to renew access.");
                window.location.href = "login.html";
                return;
            }

            if (!response.ok) throw new Error(`HTTP error! status: ${response.status}`);
            const data = await response.json();

            const isInteractive = !styleConfig || styleConfig.interactive !== false;
            const resolvedStyle = (styleConfig && styleConfig.style)
                ? styleConfig.style
                : (typeof styleConfig === 'function' ? styleConfig : undefined);

            layerGroup.clearLayers();
            L.geoJSON(data, {
                pane: targetPane,
                interactive: isInteractive,
                style: resolvedStyle,
                pointToLayer: (styleConfig && styleConfig.pointToLayer) || null,
                onEachFeature: (feature, layer) => {
                    if (isInteractive) {
                        // Feature properties come from OSM / Foursquare / the database: never trust them as HTML.
                        let popup = `<strong class="text-blue-600 uppercase tracking-widest text-xs">${window.escapeHtml(endpoint.replace('/', ''))} DATA</strong><br>`;
                        for (let key in feature.properties) {
                            if (feature.properties[key]) {
                                popup += `<b class="text-gray-700 capitalize">${window.escapeHtml(key)}:</b> ${window.escapeHtml(feature.properties[key])}<br>`;
                            }
                        }
                        layer.bindPopup(popup);
                    }
                }
            }).addTo(layerGroup);
            layerGroup._loaded = true;
        } catch (err) {
            console.warn(`⚠️ Error loading ${endpoint} (attempt ${attempt}):`, err);
            if (attempt < 2) {
                layerGroup._loading = false;
                setTimeout(() => fetchSpatialLayer(endpoint, layerGroup, styleConfig, targetPane, attempt + 1), 1500);
                return;
            }
        } finally {
            layerGroup._loading = false;
        }
    }

    const spatialLayerLoaders = {
        "Demand Hotspots":    () => fetchSpatialLayer('/hotspots', hotspotLayer, { style: layerStyles.hotspots, interactive: false }, 'hotspotPane'),
        "City Boundaries":    () => fetchSpatialLayer('/boundaries', boundaryLayer, { style: layerStyles.boundaries, interactive: false }, 'boundaryPane'),
        "Accessibility":      () => fetchSpatialLayer('/accessibility', accessibilityLayer, { style: layerStyles.accessibility, interactive: false }, 'accessibilityPane'),
        "Points of Interest": () => fetchSpatialLayer('/pois', poiLayer, {
            interactive: true,
            pointToLayer: (feature, latlng) => {
                const category = String(feature.properties?.amenity || feature.properties?.cat_label || feature.properties?.type || '').toLowerCase();
                let iconClass = 'fa-solid fa-map-pin'; let color = '#71717a';
                if (category.includes('school') || category.includes('education')) { iconClass = 'fa-solid fa-graduation-cap'; color = '#3b82f6'; }
                else if (category.includes('health') || category.includes('hospit') || category.includes('clinic')) { iconClass = 'fa-solid fa-kit-medical'; color = '#ef4444'; }
                else if (category.includes('hotel') || category.includes('lodging')) { iconClass = 'fa-solid fa-bed'; color = '#8b5cf6'; }
                else if (category.includes('bank') || category.includes('atm')) { iconClass = 'fa-solid fa-building-columns'; color = '#eab308'; }
                else if (category.includes('worship') || category.includes('churc') || category.includes('mosque')) { iconClass = 'fa-solid fa-church'; color = '#d946ef'; }
                else if (category.includes('restau') || category.includes('food')) { iconClass = 'fa-solid fa-utensils'; color = '#f97316'; }
                else if (category.includes('fuel') || category.includes('gas')) { iconClass = 'fa-solid fa-gas-pump'; color = '#14b8a6'; }
                else if (category.includes('gover') || category.includes('police')) { iconClass = 'fa-solid fa-landmark'; color = '#0ea5e9'; }

                const htmlString = `<div style="background-color: ${color}; color: white; width: 14px; height: 14px; border-radius: 50%; border: 1px solid white; display: flex; align-items: center; justify-content: center; box-shadow: 0 1px 3px rgba(0,0,0,0.5);"><i class="${iconClass}" style="font-size: 7px;"></i></div>`;
                return L.marker(latlng, {
                    icon: L.divIcon({ html: htmlString, className: 'custom-poi', iconSize: [14, 14], iconAnchor: [7, 7], popupAnchor: [0, -7] }),
                    pane: 'poiPane'
                });
            }
        }, 'poiPane')
    };

    function loadAllDatabaseLayers() {
        Object.values(spatialLayerLoaders).forEach(fn => fn());
    }
    loadAllDatabaseLayers();

    window.map.on('overlayadd', function(e) {
        const loader = spatialLayerLoaders[e.name];
        if (loader) loader();
    });

    // ==========================================================================
    // --- TENANT DISPATCH HUB WORKFLOW (LOCKED BY DEFAULT + SEARCH + GPS) ---
    // ==========================================================================
    function createDepotIcon(isMoveMode) {
        if (isMoveMode) {
            return L.divIcon({
                className: 'depot depot-moving',
                iconSize: [28, 28],
                iconAnchor: [14, 14],
                popupAnchor: [0, -16],
                html: `
                    <div class="relative flex items-center justify-center" style="width: 28px; height: 28px;">
                        <span class="animate-ping absolute inline-flex h-full w-full rounded-full" style="background-color: #f59e0b; opacity: 0.65;"></span>
                        <div style="position: relative; background-color: #ffffff; border: 4px solid #f59e0b; border-radius: 50%; width: 24px; height: 24px; box-shadow: 0 0 20px rgba(245, 158, 11, 0.95); display: flex; align-items: center; justify-content: center;">
                            <i class="fa-solid fa-up-down-left-right" style="color: #0f172a; font-size: 9px;"></i>
                        </div>
                    </div>
                `
            });
        }
        return L.divIcon({
            className: 'depot',
            iconSize: [24, 24],
            iconAnchor: [12, 12],
            popupAnchor: [0, -14],
            html: `<div style="background-color: #ffffff; border: 4px solid #3b82f6; border-radius: 50%; width: 24px; height: 24px; box-shadow: 0 0 20px rgba(59, 130, 246, 1);"></div>`
        });
    }

    function buildDepotPopup() {
        const d = window.depotLocation;
        const badgeHtml = d.configured
            ? `<span style="display:inline-block; background:#065f46; color:#a7f3d0; font-size:9px; font-weight:800; padding:2px 6px; border-radius:999px; text-transform:uppercase; letter-spacing:0.04em;"><i class="fa-solid fa-lock"></i> Hub Locked</span>`
            : `<span style="display:inline-block; background:#92400e; color:#fde68a; font-size:9px; font-weight:800; padding:2px 6px; border-radius:999px; text-transform:uppercase; letter-spacing:0.04em;"><i class="fa-solid fa-location-crosshairs"></i> Default Hub</span>`;

        return `
            <div style="text-align: center; min-width: 205px; font-family: ui-sans-serif, system-ui, sans-serif;">
                ${badgeHtml}
                <div style="font-weight: 800; color: #111827; font-size: 13px; margin-top: 5px;">${window.escapeHtml(d.label)}</div>
                <div style="font-size: 11px; color: #4b5563; margin-top: 2px;">${window.escapeHtml(d.address)}</div>
                <div style="font-size: 10px; color: #6b7280; font-family: monospace; margin-top: 3px;">${d.lat.toFixed(5)}, ${d.lon.toFixed(5)}</div>
                <div style="display: flex; gap: 5px; justify-content: center; margin-top: 9px; flex-wrap: wrap;">
                    <button type="button" onclick="window.startDepotMoveMode()" style="padding: 5px 8px; background: #2563eb; color: #ffffff; border: none; border-radius: 5px; cursor: pointer; font-size: 10px; font-weight: 700;">
                        <i class="fa-solid fa-arrows-up-down-left-right"></i> Move Hub
                    </button>
                    <button type="button" onclick="window.setDepotFromGPS()" style="padding: 5px 8px; background: #0d9488; color: #ffffff; border: none; border-radius: 5px; cursor: pointer; font-size: 10px; font-weight: 700;">
                        <i class="fa-solid fa-crosshairs"></i> Use GPS
                    </button>
                    <button type="button" onclick="window.renameTenantDepot()" style="padding: 5px 8px; background: #374151; color: #ffffff; border: none; border-radius: 5px; cursor: pointer; font-size: 10px; font-weight: 700;">
                        <i class="fa-solid fa-pen"></i> Rename
                    </button>
                </div>
            </div>
        `;
    }

    // Locked by default to eliminate accidental drags while panning the map.
    const depotMarker = L.marker([window.depotLocation.lat, window.depotLocation.lon], {
        icon: createDepotIcon(false),
        draggable: false,
        pane: 'poiPane'
    }).addTo(window.map).bindPopup(buildDepotPopup());

    // Floating map HUD for first-time hub setup and active Move Hub mode
    const mapContainer = window.map.getContainer();
    const hubHud = document.createElement('div');
    hubHud.id = 'depot-hud-stack';
    hubHud.style.cssText = 'position:absolute; bottom:46px; left:50%; transform:translateX(-50%); z-index:1000; display:flex; flex-direction:column; gap:8px; width:min(92%, 560px); pointer-events:none; font-family:ui-sans-serif, system-ui, sans-serif;';
    mapContainer.appendChild(hubHud);

    const onboardingBanner = document.createElement('div');
    onboardingBanner.id = 'depot-onboarding-banner';
    onboardingBanner.style.cssText = 'pointer-events:auto; background:rgba(15, 23, 42, 0.94); color:#f8fafc; border:1px solid #3b82f6; border-radius:10px; padding:10px 14px; box-shadow:0 12px 28px rgba(0,0,0,0.65); backdrop-filter:blur(6px); display:none; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap;';
    onboardingBanner.innerHTML = `
        <div style="font-size:11px; line-height:1.4; flex:1; min-width:190px;">
            <div style="font-weight:800; color:#60a5fa; text-transform:uppercase; letter-spacing:0.04em; font-size:10px;">
                <i class="fa-solid fa-warehouse"></i> Set Your Dispatch Hub
            </div>
            <div style="color:#cbd5e1;">Place your warehouse before optimizing your first route.</div>
        </div>
        <div style="display:flex; gap:6px; align-items:center; flex-wrap:wrap;">
            <button type="button" id="hub-btn-search" style="padding:5px 9px; background:#2563eb; color:#ffffff; border:none; border-radius:6px; cursor:pointer; font-size:11px; font-weight:700;">
                <i class="fa-solid fa-magnifying-glass"></i> Search
            </button>
            <button type="button" id="hub-btn-gps" style="padding:5px 9px; background:#0d9488; color:#ffffff; border:none; border-radius:6px; cursor:pointer; font-size:11px; font-weight:700;">
                <i class="fa-solid fa-crosshairs"></i> Use GPS
            </button>
            <button type="button" id="hub-btn-map" style="padding:5px 9px; background:#334155; color:#ffffff; border:1px solid #475569; border-radius:6px; cursor:pointer; font-size:11px; font-weight:700;">
                <i class="fa-solid fa-map-pin"></i> Place on Map
            </button>
            <button type="button" id="hub-btn-dismiss" title="Dismiss for this session" style="padding:4px 7px; background:transparent; color:#94a3b8; border:none; cursor:pointer; font-size:13px; font-weight:700;">×</button>
        </div>
    `;
    hubHud.appendChild(onboardingBanner);

    const moveBanner = document.createElement('div');
    moveBanner.id = 'depot-move-banner';
    moveBanner.style.cssText = 'pointer-events:auto; background:rgba(15, 23, 42, 0.96); color:#f8fafc; border:1px solid #f59e0b; border-radius:10px; padding:10px 14px; box-shadow:0 12px 28px rgba(0,0,0,0.7); backdrop-filter:blur(6px); display:none; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap;';
    moveBanner.innerHTML = `
        <div style="font-size:11px; line-height:1.4; flex:1; min-width:190px;">
            <div style="font-weight:800; color:#fbbf24; text-transform:uppercase; letter-spacing:0.04em; font-size:10px;">
                <i class="fa-solid fa-arrows-up-down-left-right"></i> Move Hub Mode Active
            </div>
            <div style="color:#e2e8f0;">Drag the amber hub pin or click anywhere inside Uyo. <span id="depot-move-coords" style="font-family:monospace; color:#93c5fd;"></span></div>
        </div>
        <div style="display:flex; gap:6px; align-items:center;">
            <button type="button" id="hub-btn-save" style="padding:6px 11px; background:#16a34a; color:#ffffff; border:none; border-radius:6px; cursor:pointer; font-size:11px; font-weight:700;">
                <i class="fa-solid fa-check"></i> Save Hub
            </button>
            <button type="button" id="hub-btn-cancel" style="padding:6px 10px; background:#374151; color:#ffffff; border:none; border-radius:6px; cursor:pointer; font-size:11px; font-weight:700;">
                Cancel
            </button>
        </div>
    `;
    hubHud.appendChild(moveBanner);

    [onboardingBanner, moveBanner].forEach(el => {
        L.DomEvent.disableClickPropagation(el);
        L.DomEvent.disableScrollPropagation(el);
    });

    if (!window.depotLocation.configured) {
        onboardingBanner.style.display = 'flex';
    }

    function updateMoveCoordsReadout(lat, lon) {
        const coordsSpan = moveBanner.querySelector('#depot-move-coords');
        if (coordsSpan) coordsSpan.textContent = `(${lat.toFixed(5)}, ${lon.toFixed(5)})`;
    }

    function markRoutesStaleIfActive() {
        if (Object.keys(window.activeDeployments || {}).length === 0) return;
        window.routesStaleDueToDepotMove = true;
        const deployBtns = document.querySelectorAll('button[data-deploy-vehicle]');
        deployBtns.forEach(btn => {
            if (!btn.disabled) {
                btn.disabled = true;
                btn.style.backgroundColor = "#4b5563";
                btn.style.cursor = "not-allowed";
                btn.innerHTML = `<i class="fa-solid fa-rotate-right"></i> Re-optimize Required`;
            }
        });
        window.showToast("Dispatch hub updated. Click 'Optimize Routes' to recalculate routes from your new hub.", 10000);
    }

    function applyDepotUpdate(nextDepot, flyToHub = false) {
        window._depotWriteSeq += 1;
        const seq = window._depotWriteSeq;
        const saved = window.saveTenantDepot(nextDepot);
        depotMarker.setLatLng([saved.lat, saved.lon]);
        depotMarker.setIcon(createDepotIcon(false));
        if (depotMarker.dragging) depotMarker.dragging.disable();
        depotMarker.setPopupContent(buildDepotPopup());

        window._depotPlacementMode = false;
        window._depotPendingLatLng = null;
        onboardingBanner.style.display = 'none';
        moveBanner.style.display = 'none';
        window.map.getContainer().style.cursor = '';

        markRoutesStaleIfActive();

        if (flyToHub) {
            window.map.flyTo([saved.lat, saved.lon], Math.max(window.map.getZoom(), 15), { duration: 1.2 });
        }
        window.pushTenantDepotToServer(saved, { writeSeq: seq });
        return saved;
    }

    async function syncTenantDepotOnBoot() {
        const startSeq = window._depotWriteSeq;
        const remote = await window.fetchTenantDepotFromServer();
        if (!remote || window._depotPlacementMode || window._depotWriteSeq !== startSeq) return;

        if (remote.configured) {
            const wasConfigured = Boolean(window.depotLocation.configured);
            const moved = Math.abs(window.depotLocation.lat - remote.lat) > 0.00005 ||
                          Math.abs(window.depotLocation.lon - remote.lon) > 0.00005;
            const saved = window.saveTenantDepot(remote);
            depotMarker.setLatLng([saved.lat, saved.lon]);
            depotMarker.setIcon(createDepotIcon(false));
            depotMarker.setPopupContent(buildDepotPopup());
            onboardingBanner.style.display = 'none';

            if ((!wasConfigured || moved) && Object.keys(window.activeDeployments || {}).length === 0) {
                window.map.setView([saved.lat, saved.lon], Math.max(window.map.getZoom(), 13));
            }
        } else if (window.depotLocation.configured) {
            // One-time silent migration: push an existing localStorage hub up to Supabase.
            window.pushTenantDepotToServer(window.depotLocation, { silent: true, writeSeq: startSeq });
        }
    }

    window.startDepotMoveMode = function() {
        depotMarker.closePopup();
        window._depotPlacementMode = true;
        window._depotPendingLatLng = { lat: window.depotLocation.lat, lon: window.depotLocation.lon };

        depotMarker.setIcon(createDepotIcon(true));
        if (depotMarker.dragging) depotMarker.dragging.enable();
        onboardingBanner.style.display = 'none';
        moveBanner.style.display = 'flex';
        updateMoveCoordsReadout(window.depotLocation.lat, window.depotLocation.lon);
        window.map.getContainer().style.cursor = 'crosshair';
    };

    window.cancelDepotMove = function() {
        window._depotPlacementMode = false;
        window._depotPendingLatLng = null;
        depotMarker.setLatLng([window.depotLocation.lat, window.depotLocation.lon]);
        depotMarker.setIcon(createDepotIcon(false));
        if (depotMarker.dragging) depotMarker.dragging.disable();
        moveBanner.style.display = 'none';
        if (!window.depotLocation.configured) onboardingBanner.style.display = 'flex';
        window.map.getContainer().style.cursor = '';
    };

    window.confirmDepotMove = function() {
        const pos = window._depotPendingLatLng || { lat: depotMarker.getLatLng().lat, lon: depotMarker.getLatLng().lng };
        if (!window.isInsideUyoBounds(pos.lat, pos.lon)) {
            alert("⚠️ Location is outside the Uyo operational geofence (Lat 4.80-5.25, Lon 7.70-8.20).");
            return;
        }
        const defaultName = window.depotLocation.configured ? window.depotLocation.label : "Main Dispatch Hub";
        const enteredName = prompt("Name your dispatch hub (shown to drivers and in CSV manifests):", defaultName);
        if (enteredName === null) return; // User clicked Cancel on name prompt; stay in move mode
        const cleanName = String(enteredName).trim().slice(0, 120) || defaultName;
        applyDepotUpdate({
            lat: pos.lat,
            lon: pos.lon,
            label: cleanName,
            address: `Custom Hub (${pos.lat.toFixed(5)}, ${pos.lon.toFixed(5)})`
        }, false);
    };

    window.renameTenantDepot = function() {
        depotMarker.closePopup();
        const entered = prompt("Enter a new name for your dispatch hub:", window.depotLocation.label || "Main Dispatch Hub");
        if (entered === null) return;
        const cleanName = String(entered).trim().slice(0, 120);
        if (!cleanName) return;
        applyDepotUpdate({
            lat: window.depotLocation.lat,
            lon: window.depotLocation.lon,
            label: cleanName,
            address: window.depotLocation.address
        }, false);
        depotMarker.openPopup();
    };

    window.setDepotFromGPS = function() {
        depotMarker.closePopup();
        if (!navigator.geolocation) {
            alert("⚠️ Your browser does not support GPS geolocation. Use Search or 'Place on Map' instead.");
            return;
        }
        window.showToast("Acquiring current GPS fix...", 4000);
        navigator.geolocation.getCurrentPosition(
            (position) => {
                const lat = parseFloat(position.coords.latitude.toFixed(6));
                const lon = parseFloat(position.coords.longitude.toFixed(6));
                const acc = Math.round(position.coords.accuracy || 0);

                if (!window.isInsideUyoBounds(lat, lon)) {
                    alert(`⚠️ Your GPS fix (${lat.toFixed(4)}, ${lon.toFixed(4)}) is outside the Uyo operational geofence.\n\nUse Search or 'Place on Map' to position your Uyo dispatch hub.`);
                    return;
                }

                if (acc > 100) {
                    const useCoarse = confirm(`⚠️ GPS accuracy is ~${acc} m.\n\nClick OK to save this spot anyway, or Cancel to fine-tune it on the map.`);
                    if (!useCoarse) {
                        window.map.flyTo([lat, lon], 16, { duration: 1.0 });
                        window.startDepotMoveMode();
                        depotMarker.setLatLng([lat, lon]);
                        window._depotPendingLatLng = { lat, lon };
                        updateMoveCoordsReadout(lat, lon);
                        return;
                    }
                }

                const defaultName = window.depotLocation.configured ? window.depotLocation.label : "Main Dispatch Hub";
                const enteredName = prompt(`GPS fix locked (±${acc} m). Name your dispatch hub:`, defaultName);
                if (enteredName === null) return;
                const cleanName = String(enteredName).trim().slice(0, 120) || defaultName;
                applyDepotUpdate({
                    lat,
                    lon,
                    label: cleanName,
                    address: `GPS Fix (±${acc} m)`
                }, true);
                depotMarker.openPopup();
            },
            (err) => {
                alert(`⚠️ Could not read GPS location (${err.message}).\n\nCheck browser location permissions, or use Search / 'Place on Map'.`);
            },
            { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
        );
    };

    window.focusDepotSearch = function() {
        const input = document.getElementById('custom-search');
        if (input) {
            input.focus();
            input.select();
        }
        window.showToast("Search your warehouse or street above, then click 'Set Hub' on the matching result.", 7000);
    };

    onboardingBanner.querySelector('#hub-btn-search').onclick = window.focusDepotSearch;
    onboardingBanner.querySelector('#hub-btn-gps').onclick = window.setDepotFromGPS;
    onboardingBanner.querySelector('#hub-btn-map').onclick = window.startDepotMoveMode;
    onboardingBanner.querySelector('#hub-btn-dismiss').onclick = () => { onboardingBanner.style.display = 'none'; };
    moveBanner.querySelector('#hub-btn-save').onclick = window.confirmDepotMove;
    moveBanner.querySelector('#hub-btn-cancel').onclick = window.cancelDepotMove;

    depotMarker.on('dragend', function() {
        const position = depotMarker.getLatLng();
        const lat = parseFloat(position.lat.toFixed(6));
        const lon = parseFloat(position.lng.toFixed(6));

        if (!window.isInsideUyoBounds(lat, lon)) {
            alert("⚠️ Hub pin cannot be placed outside the Uyo operational geofence (Lat 4.80-5.25, Lon 7.70-8.20).");
            const fallback = window._depotPendingLatLng || window.depotLocation;
            depotMarker.setLatLng([fallback.lat, fallback.lon]);
            return;
        }
        window._depotPendingLatLng = { lat, lon };
        updateMoveCoordsReadout(lat, lon);
    });

    window.removePin = function(dropId) {
        window.dynamicDeliveries = window.dynamicDeliveries.filter(d => d.id !== dropId);
        window.unassignedPinsLayer.eachLayer(function(layer) {
            if (layer.options.dropId === dropId) {
                window.unassignedPinsLayer.removeLayer(layer);
            }
        });
        console.log(`🗑️ Removed Drop: ${dropId}`);
    };

    // Shared by the map-click and search flows. Text is bounded to what the API accepts and escaped for display.
    function buildDropPopup(dropId, custName, custPhone, parsedWeight) {
        return `
            <div style="text-align: center;">
                <b style="color: #1f2937;">Order: ${window.escapeHtml(dropId)}</b><br>
                <span style="font-size: 12px; color: #3b82f6;"><b>${window.escapeHtml(custName)}</b></span><br>
                <span style="font-size: 11px; color: #4b5563;">${window.escapeHtml(custPhone)}</span><br>
                <span style="font-size: 11px; font-weight: bold; color: #0d9488;">Weight: ${window.escapeHtml(parsedWeight)} kg</span><br>
                <button onclick="window.removePin('${window.escapeHtml(dropId)}')" style="margin-top: 8px; padding: 4px 8px; background-color: #ef4444; color: white; border: none; border-radius: 4px; cursor: pointer; font-size: 11px; font-weight: bold;">
                    <i class="fa-solid fa-trash"></i> Remove Drop
                </button>
            </div>
        `;
    }

    function createUnassignedPinIcon() {
        return L.divIcon({
            className: 'unassigned',
            iconSize: [14, 14],
            iconAnchor: [7, 7],
            popupAnchor: [0, -7],
            html: `<div style="background-color: #ffffff; border: 2px solid #3b82f6; border-radius: 50%; width: 14px; height: 14px; box-shadow: 0 0 10px rgba(255,255,255,0.5);"></div>`
        });
    }

    // --- 🔴 SURVEY-GRADE FIX: Strict Mathematical Interception ---
    // Removed dependency on GeoJSON boundaryLayer to prevent "click-trap" bugs.
    window.map.on('click', function(e) {
        if (!uyoMathematicalBounds.contains(e.latlng)) {
            alert("⚠️ Location is outside the Uyo operational geofence (Lat 4.80-5.25, Lon 7.70-8.20).");
            return;
        }

        const cleanLat = parseFloat(e.latlng.lat.toFixed(6));
        const cleanLng = parseFloat(e.latlng.lng.toFixed(6));

        // When Move Hub mode is active, clicking the map moves the pending hub pin instead of dropping a parcel.
        if (window._depotPlacementMode) {
            depotMarker.setLatLng([cleanLat, cleanLng]);
            window._depotPendingLatLng = { lat: cleanLat, lon: cleanLng };
            updateMoveCoordsReadout(cleanLat, cleanLng);
            return;
        }

        let custName = String(prompt("Enter Customer Name (or leave blank for Unknown):", "") || "Unknown Customer").trim().slice(0, 120) || "Unknown Customer";
        let custPhone = String(prompt("Enter Customer Phone Number:", "") || "N/A").trim().slice(0, 32) || "N/A";
        let weightInput = prompt("Enter parcel weight in kg for this stop (e.g., 2, 15, 30):", "1");
        let parsedWeight = parseInt(weightInput, 10);
        if (isNaN(parsedWeight) || parsedWeight <= 0) {
            parsedWeight = 1;
        }

        const dropId = window.newDropId();
        window.dynamicDeliveries.push({
            id: dropId,
            lat: cleanLat,
            lon: cleanLng,
            weight: parsedWeight,
            customer_name: custName,
            phone: custPhone
        });

        const popupContent = buildDropPopup(dropId, custName, custPhone, parsedWeight);

        L.marker([cleanLat, cleanLng], {
            dropId: dropId,
            icon: createUnassignedPinIcon(),
            pane: 'poiPane'
        }).addTo(window.unassignedPinsLayer).bindPopup(popupContent);
    });

    const searchInput = document.getElementById('custom-search');
    let searchContainer = null;
    let dropdownMenu = null;

    if (searchInput) {
        searchContainer = searchInput.parentElement;
        dropdownMenu = document.createElement('div');
        dropdownMenu.id = 'search-dropdown';
        dropdownMenu.style.cssText = 'position:absolute; top:calc(100% + 5px); left:0; width:100%; background:#1f2937; color:white; z-index:9999; border-radius:8px; box-shadow:0 10px 25px rgba(0,0,0,0.8); display:none; max-height:300px; overflow-y:auto; font-family: ui-sans-serif, system-ui, sans-serif; pointer-events:auto;';
        searchContainer.appendChild(dropdownMenu);

        if (searchContainer.parentNode) {
            searchContainer.parentNode.removeChild(searchContainer);
        }

        const NativeSearchControl = L.Control.extend({
            options: { position: 'topleft' },
            onAdd: function() {
                searchContainer.style.position = 'relative';
                searchContainer.style.top = 'auto';
                searchContainer.style.left = 'auto';
                searchContainer.style.transform = 'none';
                searchContainer.style.width = isMobile ? '68vw' : '370px';
                searchContainer.style.margin = '10px';
                searchContainer.style.zIndex = 'auto';
                searchContainer.classList.remove('overflow-hidden');
                searchContainer.style.overflow = 'visible';
                L.DomEvent.disableClickPropagation(searchContainer);
                L.DomEvent.disableScrollPropagation(searchContainer);
                return searchContainer;
            }
        });
        window.map.addControl(new NativeSearchControl());
    }

    window.executeSearch = async function() {
        if (!searchInput || !searchContainer || !dropdownMenu) return;

        const query = searchInput.value.trim();
        if (!query) return;

        const btn = searchContainer.querySelector('button');
        let originalBtnHtml = "Search";
        if (btn) {
            originalBtnHtml = btn.innerHTML;
            btn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i>`;
        }

        dropdownMenu.innerHTML = '';
        dropdownMenu.style.display = 'none';

        let combinedResults = [];
        const lowerQuery = query.toLowerCase();

        try {
            // L.geoJSON nests the features one level below the layer group, so look inside each group.
            poiLayer.eachLayer(group => {
                const visit = (layer) => {
                    const props = layer?.feature?.properties;
                    if (!props || typeof layer.getLatLng !== 'function') return;

                    const poiName = String(props.name || props.poi_name || props.title || '').toLowerCase();
                    if (poiName.includes(lowerQuery)) {
                        combinedResults.push({
                            lat: layer.getLatLng().lat, lng: layer.getLatLng().lng,
                            name: props.name || query, address: "Verified Local Database", source: "LOCAL", icon: "fa-solid fa-database"
                        });
                    }
                };
                if (group && typeof group.eachLayer === 'function') group.eachLayer(visit); else visit(group);
            });

            const searchPromises = [];

            searchPromises.push(
                fetch(`https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(query)},Uyo,Akwa Ibom&format=json&limit=3`)
                .then(res => res.json())
                .then(data => {
                    if (data && data.length) {
                        data.forEach(item => {
                            combinedResults.push({
                                lat: parseFloat(item.lat), lng: parseFloat(item.lon),
                                name: item.name || query, address: item.display_name.split(',')[0] + " (OSM)", source: "NOMINATIM", icon: "fa-solid fa-road"
                            });
                        });
                    }
                }).catch(err => console.warn("Nominatim failed:", err))
            );

            // 🔴 SECURITY FIX: no key lives in this file any more. Provide window.ENV_GOOGLE_API_KEY from a
            // deployment-time script, and RESTRICT that key by HTTP referrer and to the Places API (a browser key is
            // visible to anyone). Without it, Google results are skipped and the other sources still work.
            const GOOGLE_API_KEY = window.ENV_GOOGLE_API_KEY;
            const locationRestriction = {
                rectangle: {
                    low: { latitude: window.UYO_BOUNDS_SPEC.minLat, longitude: window.UYO_BOUNDS_SPEC.minLon },
                    high: { latitude: window.UYO_BOUNDS_SPEC.maxLat, longitude: window.UYO_BOUNDS_SPEC.maxLon }
                }
            };

            if (GOOGLE_API_KEY) {
                searchPromises.push(
                    fetch(`https://places.googleapis.com/v1/places:searchText`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': GOOGLE_API_KEY, 'X-Goog-FieldMask': 'places.location,places.formattedAddress,places.displayName' },
                        body: JSON.stringify({ textQuery: lowerQuery.includes('uyo') ? query : `${query}, Uyo`, locationRestriction: locationRestriction })
                    })
                    .then(res => res.json())
                    .then(data => {
                        if (data && data.places) {
                            data.places.slice(0, 3).forEach(place => {
                                if (place.location) {
                                    combinedResults.push({
                                        lat: parseFloat(place.location.latitude), lng: parseFloat(place.location.longitude),
                                        name: place.displayName ? place.displayName.text : query, address: place.formattedAddress ? place.formattedAddress.split(',')[0] : "Uyo", source: "GOOGLE", icon: "fa-brands fa-google"
                                    });
                                }
                            });
                        }
                    }).catch(err => console.warn("Google failed:", err))
                );
            } else {
                console.info("Google Places search skipped: window.ENV_GOOGLE_API_KEY is not set.");
            }

            await Promise.allSettled(searchPromises);

            const safeBounds = uyoMathematicalBounds.pad(0.5);
            let uniqueResults = [];

            combinedResults.forEach(res => {
                if (!Number.isFinite(res.lat) || !Number.isFinite(res.lng)) return;
                const targetLatLng = L.latLng(res.lat, res.lng);
                if (safeBounds.contains(targetLatLng)) {
                    const isDuplicate = uniqueResults.some(u => Math.abs(u.lat - res.lat) < 0.001 && Math.abs(u.lng - res.lng) < 0.001);
                    if (!isDuplicate) uniqueResults.push(res);
                }
            });

            if (uniqueResults.length === 0) {
                dropdownMenu.innerHTML = `
                    <div style="padding:15px; text-align:center; color:#f87171; font-size:12px;">
                        <i class="fa-solid fa-triangle-exclamation mb-2 text-lg"></i><br>
                        No verified addresses found for <b>"${window.escapeHtml(query)}"</b> inside the operational perimeter.
                    </div>
                `;
                dropdownMenu.style.display = 'block';
                return;
            }

            uniqueResults.forEach(item => {
                const opt = document.createElement('div');
                opt.style.cssText = 'padding:10px 12px; cursor:pointer; border-bottom:1px solid #374151; transition: background 0.2s; display:flex; justify-content:space-between; align-items:center; gap:8px;';
                opt.onmouseover = () => opt.style.background = '#374151';
                opt.onmouseout = () => opt.style.background = 'transparent';

                let sourceColor = item.source === 'LOCAL' ? '#4ade80' : (item.source === 'NOMINATIM' ? '#60a5fa' : '#f87171');

                // name/address come from OSM, Google or the database: always escaped.
                opt.innerHTML = `
                    <div style="flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">
                        <b style="font-size:13px; color:white;">${window.escapeHtml(item.name)}</b><br>
                        <span style="font-size:10px; color:#9ca3af;">${window.escapeHtml(item.address)}</span>
                    </div>
                    <div style="display:flex; align-items:center; gap:6px; flex-shrink:0;">
                        <button type="button" class="set-hub-btn" title="Set this location as your Dispatch Hub" style="font-size:9px; font-weight:800; color:#ffffff; background:#2563eb; border:none; padding:4px 6px; border-radius:4px; cursor:pointer; text-transform:uppercase;">
                            <i class="fa-solid fa-warehouse"></i> Set Hub
                        </button>
                        <span style="font-size:9px; font-weight:bold; color:${sourceColor}; border:1px solid ${sourceColor}; padding:2px 4px; border-radius:3px;">
                            <i class="${item.icon}"></i> ${item.source}
                        </span>
                    </div>
                `;

                const setHubBtn = opt.querySelector('.set-hub-btn');
                if (setHubBtn) {
                    setHubBtn.onclick = (ev) => {
                        ev.stopPropagation();
                        dropdownMenu.style.display = 'none';
                        searchInput.value = '';
                        if (!window.isInsideUyoBounds(item.lat, item.lng)) {
                            alert("⚠️ This address falls outside the Uyo operational geofence (Lat 4.80-5.25, Lon 7.70-8.20) and cannot be saved as a hub.");
                            return;
                        }
                        const hubName = prompt("Confirm your dispatch hub name:", item.name || "Main Dispatch Hub");
                        if (hubName === null) return;
                        applyDepotUpdate({
                            lat: item.lat,
                            lon: item.lng,
                            label: String(hubName).trim().slice(0, 120) || item.name || "Main Dispatch Hub",
                            address: item.address || item.name || "Uyo"
                        }, true);
                        depotMarker.openPopup();
                    };
                }

                opt.onclick = () => {
                    dropdownMenu.style.display = 'none';
                    searchInput.value = '';
                    searchInput.focus();

                    if (!window.isInsideUyoBounds(item.lat, item.lng)) {
                        alert("⚠️ This address falls outside the Uyo operational geofence (Lat 4.80-5.25, Lon 7.70-8.20).");
                        return;
                    }

                    let custName = String(prompt(`Enter Customer Name for ${item.name} (or leave blank):`, "Unknown Customer") || "Unknown Customer").trim().slice(0, 120) || "Unknown Customer";
                    let custPhone = String(prompt("Enter Customer Phone:", "N/A") || "N/A").trim().slice(0, 32) || "N/A";
                    let weightInput = prompt(`Enter parcel weight in kg for ${item.name} (e.g., 2, 15, 30):`, "1");
                    let parsedWeight = parseInt(weightInput, 10);
                    if (isNaN(parsedWeight) || parsedWeight <= 0) {
                        parsedWeight = 1;
                    }

                    const dropId = window.newDropId();
                    window.dynamicDeliveries.push({
                        id: dropId,
                        lat: parseFloat(item.lat.toFixed(6)),
                        lon: parseFloat(item.lng.toFixed(6)),
                        weight: parsedWeight,
                        customer_name: custName,
                        phone: custPhone
                    });

                    const popupContent = buildDropPopup(dropId, custName, custPhone, parsedWeight);

                    L.marker([item.lat, item.lng], {
                        dropId: dropId,
                        icon: createUnassignedPinIcon(),
                        pane: 'poiPane'
                    }).addTo(window.unassignedPinsLayer).bindPopup(popupContent).openPopup();

                    window.map.flyTo([item.lat, item.lng], 16, { duration: 1.5 });
                };
                dropdownMenu.appendChild(opt);
            });

            dropdownMenu.style.display = 'block';

        } catch (err) {
            console.error("Critical Search Failure:", err);
            dropdownMenu.innerHTML = `<div style="padding:15px; text-align:center; color:#f87171; font-size:12px;">System Error: Could not parse geospatial data.</div>`;
            dropdownMenu.style.display = 'block';
        } finally {
            if (btn) btn.innerHTML = originalBtnHtml;
        }
    };

    document.addEventListener('click', (e) => {
        if (searchContainer && !searchContainer.contains(e.target) && dropdownMenu) {
            dropdownMenu.style.display = 'none';
        }
    });

    if (searchInput) {
        searchInput.addEventListener("keypress", function(event) {
            if (event.key === "Enter") {
                event.preventDefault();
                window.executeSearch();
            }
        });
    }

    window.clearUnassignedPins = function() {
        window.unassignedPinsLayer.clearLayers();
        window.routeLayerGroup.clearLayers();
        window._routeCasings = [];
        window._routeArrows = [];
        window.fleetColors = {};
        window.fleetDropCounts = {};
        window.updateLegendActiveRoutes();
        window.routesStaleDueToDepotMove = false;
        window.dynamicDeliveries = [];
        window.activeDeployments = {};
        window.activeRoutePlans = {}; // Reset enriched payloads
        window.activeDeploymentsMins = {};
        window.currentPhysicsEngine = {};
        window.currentMetrics = null;
        window.currentAssumptions = null;
        window.currentWarnings = [];
        window.vehicleRouteLayers = {};
        window.lastVehiclePos = {};
        window.lastTelemetry = {};
        window.routeSyncState = {};
        window.stopEvents = {};
        window.sessionMetricsCommitted = false;

        if (typeof window.liveMarkers !== 'undefined') {
            for (let id in window.liveMarkers) {
                if (window.liveMarkers[id]._slideFrame) cancelAnimationFrame(window.liveMarkers[id]._slideFrame);
                if (window.map.hasLayer(window.liveMarkers[id])) window.map.removeLayer(window.liveMarkers[id]);
            }
            window.liveMarkers = {};
        }

        if (typeof window.liveFleetSocket !== 'undefined' && window.liveFleetSocket) {
            const closing = window.liveFleetSocket;
            window.liveFleetSocket = null;      // detach first so onclose does not auto-reconnect
            closing.close();
            console.log("📡 Live Fleet Telemetry: Connection reset by 'Clear Pins'");
        }

        const fleetList = document.getElementById('fleet-list');
        if (fleetList) fleetList.innerHTML = "";
        if (typeof window.updateBIMetrics === 'function') window.updateBIMetrics(false);

        const reportContainer = document.getElementById("report-container");
        if (reportContainer) reportContainer.style.display = "none";
    };

    window.updateTelemetryUI = function(apiResponse) {
        const trafficMultiplier = apiResponse.traffic_multiplier || 1.0;
        const trafficText = document.getElementById('traffic-text');
        const indicator = document.getElementById('traffic-indicator');

        // The multiplier is a fixed time-of-day assumption in the API, not live traffic data.
        if (trafficText && indicator) {
            if (trafficMultiplier > 1.5) {
                trafficText.innerText = `Peak-Hour Factor Applied (${trafficMultiplier}x)`;
                indicator.className = "pulse-dot bg-red";
            } else {
                trafficText.innerText = `Standard Traffic Factor (${trafficMultiplier}x)`;
                indicator.className = "pulse-dot bg-green";
            }
        }

        const peRaw = apiResponse.physics_engine || {};
        const pe = {
            time_saved_mins: Number(peRaw.time_saved_mins) || 0,
            fuel_saved: Number(peRaw.fuel_saved) || 0,
            co2_saved: Number(peRaw.co2_saved) || 0,
            efficiency: Number(peRaw.efficiency) || 0
        };

        const timeSavedEl = document.getElementById('time-saved-val');
        const co2SavedEl = document.getElementById('co2-saved-val');

        const zeroNote = "0.0 indicates single-stop vehicles or an entry order that already matched the optimal path.";
        if (timeSavedEl) {
            timeSavedEl.innerText = `${pe.time_saved_mins.toFixed(1)} mins`;
            timeSavedEl.title = pe.time_saved_mins > 0 ? "Estimated travel time saved vs. entry order" : zeroNote;
        }
        if (co2SavedEl) {
            co2SavedEl.innerText = `${pe.co2_saved.toFixed(2)} kg`;
            co2SavedEl.title = pe.co2_saved > 0 ? "Estimated CO2 avoided vs. entry order" : zeroNote;
        }
    };

    window.solveAndDisplay = async function() {
        if (window._depotPlacementMode) {
            alert("Save or cancel your dispatch hub relocation before optimizing routes.");
            return;
        }
        if (window.dynamicDeliveries.length === 0) { alert("Drop pins or search for locations first!"); return; }

        const currentLicenseKey = localStorage.getItem('uyo_license_key');
        if (!currentLicenseKey) {
            alert("Session expired. Please log in again.");
            window.location.href = "login.html";
            return;
        }

        const vehicleChoice = document.getElementById('vehicle-select').value;
        const btn = document.getElementById('optimize-btn');

        // Per-vehicle figures equal the API's default fleet (routes/vrp.py _default_fleet): a bike carries 50 kg, a van
        // 1,000 kg (the old values, 10 and 50, were stop counts typed into the kilogram field). The solver also caps
        // stops per vehicle (DEFAULT_MAX_STOPS in services/vrp_solver.py: 10 per bike, 50 per van); that cap is
        // enforced on the server and is not sent from here. "Mixed Fleet (Auto)" sends no fleet, so the API uses its
        // own default of 10 bikes + 5 vans; the two vehicle-only choices send 5 bikes or 3 vans.
        const fleetOf = (prefix, count, spec) => Array.from({ length: count }, (_, i) => ({
            id: `${prefix}-${String(i + 1).padStart(2, "0")}`,
            type: spec.type, capacity: spec.capacity, speed_factor: spec.speed_factor,
            fixed_cost: spec.fixed_cost, cost_per_km: spec.cost_per_km
        }));
        const fleetProfiles = {
            bike: fleetOf("BIKE", 5, { type: "bike", capacity: 50,   speed_factor: 1.2, fixed_cost: 100,   cost_per_km: 1 }),
            van:  fleetOf("VAN",  3, { type: "van",  capacity: 1000, speed_factor: 1.0, fixed_cost: 10000, cost_per_km: 5 })
        };
        let activeFleet = (vehicleChoice === 'all') ? null : fleetProfiles[vehicleChoice];

        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 60000);

        try {
            btn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> Optimizing Engine...`;
            btn.disabled = true;

            const response = await fetch(`${window.API_BASE_URL}/api/vrp/solve-dynamic`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'x-license-key': currentLicenseKey
                },
                body: JSON.stringify({ depot: window.getDepotApiPayload(), deliveries: window.dynamicDeliveries, fleet: activeFleet }),
                signal: controller.signal
            });

            clearTimeout(timeoutId);

            if (!response.ok) {
                let errorBody = {};
                try { errorBody = await response.json(); } catch (e) {}
                // 422 detail is an array; "Location N" is translated into the drop the dispatcher entered.
                const errorMsg = window.describeLocationErrors(window.formatApiError(errorBody, "Backend Routing Error"));

                if (response.status === 402) {
                    if (confirm(`💳 PAYMENT REQUIRED:\n\n${errorMsg}\n\nWould you like to renew your subscription now?`)) {
                        window.initiateSubscriptionRenewal();
                    }
                } else if (response.status === 401) {
                    alert(`❌ ACCESS DENIED:\n\n${errorMsg}`);
                    localStorage.removeItem('uyo_license_key');
                    window.location.href = "login.html";
                } else if (response.status === 429) {
                    alert("⚠️ Too many attempts. Please wait a few minutes and try again.");
                } else if (response.status === 400 && /valid sequence/i.test(errorMsg)) {
                    throw new Error("No feasible plan for these stops and vehicles.\n\nCheck parcel weights against vehicle capacity: a bike carries at most 50 kg and 10 stops, a van at most 1,000 kg and 50 stops. Choose a larger vehicle option or split the job.");
                } else {
                    throw new Error(errorMsg);
                }
                return;
            }

            const data = await response.json();

            window.latestOptimizationResult = data;
            window.captureSolveResult(data);   // measured distances, assumptions and warnings from the API

            const peRaw = data.physics_engine || {};
            window.currentPhysicsEngine = {
                time_saved_mins: Number(peRaw.time_saved_mins) || 0,
                fuel_saved: Number(peRaw.fuel_saved) || 0,
                co2_saved: Number(peRaw.co2_saved) || 0,
                efficiency: Number(peRaw.efficiency) || 0
            };

            // "No fleet supplied" is expected when the dispatcher chose Mixed Fleet (Auto); show every other warning.
            (data.warnings || [])
                .filter(w => !(vehicleChoice === 'all' && /default fleet/i.test(w)))
                .forEach(w => window.showToast(w, 10000));

            window.updateTelemetryUI(data);

            window.routeLayerGroup.clearLayers();
            window.unassignedPinsLayer.clearLayers();
            window._routeCasings = [];
            window._routeArrows = [];
            window.fleetColors = {};
            window.fleetDropCounts = {};
            window.updateLegendActiveRoutes();
            window.routesStaleDueToDepotMove = false;
            window.activeDeployments = {};
            window.activeRoutePlans = {}; // Reset payloads
            window.vehicleRouteLayers = {};
            window.activeDeploymentsMins = {};
            window.sessionMetricsCommitted = false;

            const solvedRoutes = Array.isArray(data.routes) ? data.routes : [];
            let backendOptimizedMins = 0;
            solvedRoutes.forEach(r => {
                if (r.route && r.route.length > 2) {
                    backendOptimizedMins += (Number(r.travel_time_min ?? r.total_time_mins) || 0);
                }
            });
            window.currentMissionMins = backendOptimizedMins;
            window.currentBaselineMins = data.empirical_baseline || 0;

            if (data.routes || data.report_url) {
                const reportContainer = document.getElementById("report-container");
                const downloadBtn = document.getElementById("download-report-btn");

                if (reportContainer && downloadBtn) {
                    reportContainer.style.display = "block";
                    const sidebar = document.querySelector('.col-span-3');
                    if (sidebar) sidebar.scrollTop = 0;

                    downloadBtn.onclick = function() {
                        const currentOpIntel = window.runIntelForReport(data);
                        window.downloadSurveyManifest(data, currentOpIntel);
                    };
                }
            }

            await renderRoutes(solvedRoutes, { depot: window.depotLocation, deliveries: window.dynamicDeliveries });
            window.fetchTenantStatus();

        } catch (error) {
            if (error.name === 'AbortError') {
                alert("⚠️ Network Timeout: Connection to the Uyo Logistics cloud was lost. Please check your internet and try again.");
            } else {
                alert(error.message);
            }
            console.error("Routing Error:", error);
        } finally {
            if (btn) {
                btn.innerHTML = "Optimize Routes";
                btn.disabled = false;
            }
        }
    };

    async function renderRoutes(routes, payload) {
        const fleetList = document.getElementById('fleet-list');
        if (fleetList) fleetList.innerHTML = "";

        const locDict = {};
        const metaDict = {}; // Dictionary to map nodes to full customer details

        // Define the depot metadata using the client's saved hub name
        const hubLabel = payload.depot.label || 'Command Center Depot';
        locDict[0] = [payload.depot.lat, payload.depot.lon];
        locDict["0"] = [payload.depot.lat, payload.depot.lon];
        locDict['depot'] = [payload.depot.lat, payload.depot.lon];
        metaDict[0] = { id: 'DEPOT', customer_name: hubLabel, phone: 'N/A' };
        metaDict["0"] = metaDict[0];
        metaDict['depot'] = metaDict[0];

        payload.deliveries.forEach((d, idx) => {
            locDict[idx + 1] = [d.lat, d.lon];
            locDict[String(idx + 1)] = [d.lat, d.lon];
            locDict[d.id] = [d.lat, d.lon];

            // Store full customer objects based on array index
            metaDict[idx + 1] = d;
            metaDict[String(idx + 1)] = d;
            metaDict[d.id] = d;
        });

        window._routeCasings = [];
        window._routeArrows = [];
        const VAN_PALETTE  = window.ROUTE_PALETTES.van;
        const BIKE_PALETTE = window.ROUTE_PALETTES.bike;
        let vanIdx = 0;
        let bikeIdx = 0;
        const pinOccupancy = {};
        const theme = window.getCartographicTheme();

        for (const r of routes) {
            const dropsCount = r.route ? r.route.length - 2 : 0;
            if (dropsCount <= 0) continue;

            let vType = r.vehicle_type || r.type || 'Van';
            if (!vType || String(vType).trim().toLowerCase() === 'undefined' || String(vType).trim().toLowerCase() === 'unknown') {
                vType = 'Van';
            }
            vType = String(vType).charAt(0).toUpperCase() + String(vType).slice(1);
            const vId = r.vehicle_id || `${vType}-${Math.floor(Math.random() * 1000)}`;

            const isBike = vType.toLowerCase() === 'bike';

            window.fleetRegistry[vId] = isBike;

            const color = isBike
                ? BIKE_PALETTE[bikeIdx++ % BIKE_PALETTE.length]
                : VAN_PALETTE[vanIdx++ % VAN_PALETTE.length];
            const routeWeight = isBike ? 3.5 : 5;
            window.fleetColors[vId] = color;
            window.fleetDropCounts[vId] = dropsCount;

            const gpsPath = r.route.map(node => locDict[node]).filter(Boolean);
            if (gpsPath.length < 2) continue;

            const coordStr = gpsPath.map(c => `${c[1]},${c[0]}`).join(';');

            const originCoord = gpsPath[0];
            const destCoord = gpsPath[gpsPath.length - 1];
            let waypointsStr = '';
            if (gpsPath.length > 2) {
                waypointsStr = gpsPath.slice(1, -1).map(c => `${c[0]},${c[1]}`).join('|');
            }

            const gmapsUrl = `https://www.google.com/maps/dir/?api=1&origin=${originCoord[0]},${originCoord[1]}&destination=${destCoord[0]},${destCoord[1]}${waypointsStr ? '&waypoints=' + waypointsStr : ''}&travelmode=driving`;

            // OSRM is used ONLY to draw road geometry. The kilometres and minutes on the card come from the API
            // (measured on the same road network the plan was built on). If OSRM is unavailable the route is drawn as
            // straight lines so the mission can still be deployed (previously the vehicle vanished from the list).
            let routeCoords = null;
            let osrmDistanceKm = null;
            let osrmDurationMin = null;
            try {
                await new Promise(resolve => setTimeout(resolve, 800));
                let osrmData = null;

                try {
                    const res1 = await fetch(`https://router.project-osrm.org/route/v1/driving/${coordStr}?overview=full&geometries=geojson`);
                    if (res1.ok) osrmData = await res1.json();
                } catch (e1) { console.warn("Primary OSRM failed..."); }

                if (!osrmData || osrmData.code !== "Ok") {
                    try {
                        const res2 = await fetch(`https://routing.openstreetmap.de/routed-car/route/v1/driving/${coordStr}?overview=full&geometries=geojson`);
                        if (res2.ok) osrmData = await res2.json();
                    } catch (e2) { console.warn("Fallback OSRM failed..."); }
                }

                if (osrmData && osrmData.code === "Ok") {
                    osrmDistanceKm = osrmData.routes[0].distance / 1000;
                    osrmDurationMin = osrmData.routes[0].duration / 60;
                    routeCoords = osrmData.routes[0].geometry.coordinates.map(c => [c[1], c[0]]);
                }
            } catch (e) {
                console.warn("Road geometry unavailable.", e);
            }

            const straightLinePreview = !routeCoords;
            if (straightLinePreview) routeCoords = gpsPath;

            const apiKm = Number(r.distance_km);
            const apiMin = Number(r.travel_time_min ?? r.total_time_mins);
            const distanceKm = (Number.isFinite(apiKm) ? apiKm : (osrmDistanceKm ?? 0)).toFixed(2);
            const durationMin = (Number.isFinite(apiMin) ? apiMin : (osrmDurationMin ?? 0)).toFixed(1);

            // Maintain dense polyline for frontend interpolation logic
            window.activeDeployments[vId] = routeCoords;
            window.activeDeploymentsMins[vId] = parseFloat(durationMin);

            const vLayerGroup = L.layerGroup().addTo(window.routeLayerGroup);
            window.vehicleRouteLayers[vId] = vLayerGroup;

            // Level-separated casing beneath route core for crisp contrast across Dark, Light, and Satellite basemaps
            const routeCasing = L.polyline(routeCoords, {
                color: theme.casingColor,
                weight: routeWeight + 3.5,
                opacity: theme.casingOpacity,
                lineCap: 'round',
                lineJoin: 'round',
                pane: 'routeCasingPane',
                interactive: false
            }).addTo(vLayerGroup);
            window._routeCasings.push(routeCasing);

            const routeLine = L.polyline(routeCoords, {
                color: color,
                weight: routeWeight,
                opacity: 0.95,
                lineCap: 'round',
                lineJoin: 'round',
                pane: 'routePane',
                dashArray: straightLinePreview ? '6, 8' : null
            }).addTo(vLayerGroup);

            // Map waypoints to the backend RouteWaypoint structure while rendering popups
            let currentRoutePlan = [];
            let sequenceCounter = 1;

            r.route.forEach((node, idx) => {
                const coords = locDict[node];
                const meta = metaDict[node] || { id: `DEPOT-${sequenceCounter}`, customer_name: hubLabel, phone: 'N/A' };

                if (coords) {
                    // Construct the dictionary expected by main.py
                    currentRoutePlan.push({
                        sequence: sequenceCounter,
                        lat: coords[0],
                        lng: coords[1],
                        customer_name: meta.customer_name || hubLabel,
                        phone: meta.phone || 'N/A',
                        order_id: meta.id || `ORD-${sequenceCounter}`
                    });

                    if (idx !== 0 && idx !== r.route.length - 1) {
                        const stopNum = idx; // 1-based delivery stop number (depot is idx 0); backend sequenceCounter remains unchanged
                        const popupHtml = `
                            <div style="text-align: center;">
                                <span style="display: inline-block; font-size: 10px; font-weight: 800; color: #ffffff; background: #0f172a; border: 1.5px solid ${color}; padding: 1px 7px; border-radius: 999px; margin-bottom: 4px;">${window.escapeHtml(vId)} ? Stop #${stopNum}</span><br>
                                <b style="color: #1f2937;">Drop-off: ${window.escapeHtml(meta.customer_name || 'Unknown')}</b><br>
                                <span style="font-size: 11px; color: #4b5563;">📞 ${window.escapeHtml(meta.phone || 'N/A')}</span><br>
                                <span style="font-size: 10px; font-weight: bold; color: #0d9488;">Order ID: ${window.escapeHtml(meta.id)}</span>
                            </div>
                        `;

                        // Pixel-nudge co-located stop badges without modifying underlying GPS coordinates
                        const coordKey = `${coords[0].toFixed(4)},${coords[1].toFixed(4)}`;
                        const overlapCount = pinOccupancy[coordKey] || 0;
                        pinOccupancy[coordKey] = overlapCount + 1;
                        let anchorX = 12;
                        let anchorY = 12;
                        if (overlapCount > 0) {
                            const angle = (overlapCount - 1) * (Math.PI / 3);
                            anchorX = Math.round(12 - Math.cos(angle) * 14);
                            anchorY = Math.round(12 - Math.sin(angle) * 14);
                        }

                        L.marker(coords, {
                            icon: L.divIcon({
                                className: 'seq',
                                html: `<div style="background: #0f172a; color: #ffffff; border: 2.5px solid ${color}; border-radius: 50%; width: 24px; height: 24px; display: flex; align-items: center; justify-content: center; font-weight: 900; font-size: 11px; box-shadow: 0 2px 6px rgba(0,0,0,0.65);">${stopNum}</div>`,
                                iconSize: [24, 24],
                                iconAnchor: [anchorX, anchorY],
                                popupAnchor: [12 - anchorX, -anchorY]
                            }),
                            pane: 'poiPane'
                        }).addTo(vLayerGroup)
                          .bindTooltip(`${vId} • Stop #${stopNum}`, { direction: 'top', offset: [0, -10] })
                          .bindPopup(popupHtml);
                    }
                    sequenceCounter++;
                }
            });

            // Store the strictly formatted structured dictionaries to push to the backend
            window.activeRoutePlans[vId] = currentRoutePlan;

            try {
                if (typeof L.polylineDecorator === 'function') {
                    const arrowSize = isBike ? 11 : 13;
                    const decorator = L.polylineDecorator(routeLine, {
                        patterns: [{
                            offset: 35,
                            repeat: 85,
                            symbol: L.Symbol.arrowHead({
                                pixelSize: arrowSize,
                                polygon: true,
                                pathOptions: {
                                    color: theme.arrowStroke,
                                    fillColor: theme.arrowFill,
                                    fillOpacity: 0.95,
                                    weight: 1,
                                    pane: 'routeArrowPane'
                                }
                            })
                        }]
                    }).addTo(vLayerGroup);
                    decorator._arrowSize = arrowSize;
                    window._routeArrows.push(decorator);
                }
            } catch (err) { console.warn("Polyline Decorator skipped."); }

            if (fleetList) {
                const safeId = window.escapeHtml(vId);
                const safeGmapsUrl = window.escapeHtml(gmapsUrl);
                const previewNote = straightLinePreview
                    ? `<p class="text-[10px] text-orange-400 mb-2">Straight-line preview: road geometry unavailable</p>` : '';
                fleetList.innerHTML += `<div class="p-4 bg-gray-800 rounded-xl border-l-4 mb-3 shadow-xl" style="border-color: ${color}">
                    <div class="flex justify-between items-start mb-2">
                        <p class="text-[10px] font-black uppercase text-gray-500 tracking-tighter">${safeId} Active</p>
                        <span class="text-[10px] font-bold bg-gray-700 px-2 py-1 rounded text-blue-400">${durationMin} MIN</span>
                    </div>
                    <p class="text-white font-mono text-sm mb-3">${distanceKm} KM | ${dropsCount} Drops</p>
                    ${previewNote}
                    <button data-deploy-vehicle="${safeId}" onclick="window.deployMission('${safeId}', '${safeGmapsUrl}')" class="w-full py-2 bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold rounded shadow transition-colors flex items-center justify-center gap-2">
                        Deploy Live Mission
                    </button>
                    <button id="recalc-btn-${safeId}" onclick="window.triggerTrafficRecalculate('${safeId}')" class="w-full mt-2 py-2 bg-gray-700 hover:bg-orange-600 text-white text-xs font-bold rounded shadow transition-colors flex items-center justify-center gap-2">
                        <i class="fa-solid fa-code-merge"></i> Recalculate Traffic
                    </button>
                </div>`;
            }
        }
        window.updateLegendActiveRoutes();
        window.updateBIMetrics(true);
    }

    window.map.on('overlayadd', function(e) {
        if (e.name.includes("Live Operations")) {
            window.connectLiveFleet();
        }
    });

    window.map.on('overlayremove', function(e) {
        if (e.name.includes("Live Operations")) {
            if (window.liveFleetSocket) {
                const closing = window.liveFleetSocket;
                window.liveFleetSocket = null;      // detach first so onclose does not auto-reconnect
                closing.close();
                console.log("📡 Live Fleet Telemetry: Disconnected");
            }
            for (let id in window.liveMarkers) {
                if (window.liveMarkers[id]._slideFrame) cancelAnimationFrame(window.liveMarkers[id]._slideFrame);
                window.map.removeLayer(window.liveMarkers[id]);
            }
            window.liveMarkers = {};
        }
    });

    window.initiateSubscriptionRenewal = function() {
        // The server is the authority on what each payment buys (PAYSTACK_PLANS on the API, keyed by amount).
        // These figures are only used for the prompt text and must match that configuration, login.html and
        // render.yaml: Daily Pass N3,000 / 1 day / 150 stops, Weekly Business N12,000 / 7 days / 1,000 stops,
        // Monthly Pro N40,000 / 30 days / 5,000 stops.
        const planChoice = prompt(
            "💳 SELECT YOUR PLAN:\n\n" +
            "1. Daily Pass (150 Stops) - ₦3,000\n" +
            "2. Weekly Business (1,000 Stops) - ₦12,000\n" +
            "3. Monthly Pro (5,000 Stops) - ₦40,000\n\n" +
            "Each delivery in an optimization uses one stop. Renew before your plan ends and your unused stops carry over; after it ends they do not.\n\n" +
            "Enter 1, 2, or 3:"
        );

        let amountKobo, daysToAdd, stopLimit;

        if (planChoice === "1") {
            amountKobo = 300000; daysToAdd = 1; stopLimit = 150;
        } else if (planChoice === "2") {
            amountKobo = 1200000; daysToAdd = 7; stopLimit = 1000;
        } else if (planChoice === "3") {
            amountKobo = 4000000; daysToAdd = 30; stopLimit = 5000;
        } else {
            alert("Invalid selection. Operation cancelled.");
            return;
        }

        const userEmail = prompt("Please enter your business email for the receipt:");
        if (!userEmail) return;

        const licenseKey = localStorage.getItem('uyo_license_key');
        const handler = PaystackPop.setup({
            key: 'pk_live_e0c2402108448771f33bbe09670508ede2ad6a92',
            email: userEmail,
            amount: amountKobo,
            currency: "NGN",
            ref: 'UYO-' + Array.from(crypto.getRandomValues(new Uint8Array(8)), b => b.toString(16).padStart(2, '0')).join('').toUpperCase(),
            // The licence key travels with the payment so the signed Paystack webhook can apply it even if this tab closes.
            metadata: { license_key: licenseKey },
            callback: function(response) {
                // Only the reference and key are sent: the API verifies the payment with Paystack and applies the plan itself.
                fetch(`${window.API_BASE_URL}/api/vrp/activate-license`, {
                    method: 'POST',
                    headers: window.authHeaders(),
                    body: JSON.stringify({
                        reference: response.reference,
                        license_key: licenseKey
                    })
                })
                .then(async res => {
                    if (res.ok) {
                        const done = await res.json().catch(() => ({}));
                        const days = Number.isFinite(done.days_added) ? done.days_added : daysToAdd;   // the server decides what was bought
                        alert(`✅ Plan Activated! Access extended by ${days} day(s).`);
                        location.reload();
                    } else {
                        const body = await res.json().catch(() => ({}));
                        alert(`⚠️ Payment received, but activation failed: ${window.formatApiError(body, res.statusText)}\n\nKeep this payment reference and contact support: ${response.reference}`);
                    }
                })
                .catch(err => {
                    alert(`⚠️ Network error during activation verification. Keep this payment reference: ${response.reference}`);
                });
            },
            onClose: function() {
                alert("Transaction cancelled. Optimization remains locked.");
            }
        });
        handler.openIframe();
    };

    window.fetchLifetimeMetrics();
    window.fetchTenantStatus();
    syncTenantDepotOnBoot();
}