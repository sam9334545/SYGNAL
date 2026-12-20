"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type LType from "leaflet";
import "leaflet/dist/leaflet.css";
import type { MapRouteResult, RouteWeatherCheckpoint, SafeStop } from "@/lib/ahead/map-provider";
import type {
  Camera,
  DriverRouteWarning,
  GeoCoord,
  HazardCandidateRecord,
  RoadSegment,
  Zone,
} from "@/lib/ahead/types";

type TileStyle = "osm" | "esri" | "dark" | "sat";

const TILE_CONFIG: Record<
  TileStyle,
  {
    url: string;
    labelUrl?: string;
    attribution: string;
    label: string;
    maxZoom?: number;
    filter?: string;
  }
> = {
  osm: {
    label: "OSM",
    url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
    attribution:
      '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors',
    maxZoom: 19,
    filter: "saturate(0.88) contrast(1.06) brightness(0.99)",
  },
  esri: {
    label: "Streets",
    url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}",
    attribution: "Tiles &copy; Esri &mdash; Source: Esri, TomTom, Garmin, OSM",
    maxZoom: 19,
    filter: "contrast(1.04) saturate(1.05)",
  },
  dark: {
    label: "Dark",
    url: "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}",
    filter: "brightness(0.55) contrast(1.25)",
    labelUrl:
      "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}",
    attribution: "Tiles &copy; Esri &mdash; Esri, DeLorme, NAVTEQ",
    maxZoom: 16,
  },
  sat: {
    label: "Satellite",
    url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
    labelUrl:
      "https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}",
    attribution: "Tiles &copy; Esri &mdash; Earthstar Geographics",
    maxZoom: 18,
  },
};

export interface DriverLiveMapProps {
  zones: Zone[];
  segments: RoadSegment[];
  cameras: Camera[];
  hazards: HazardCandidateRecord[];
  warnings?: DriverRouteWarning[];
  routePath?: GeoCoord[];
  alternateRoutes?: MapRouteResult[];
  safeStops?: SafeStop[];
  weatherChip?: RouteWeatherCheckpoint | null;
  vehiclePosition?: GeoCoord | null;
  vehicleHeadingDeg?: number;
  vehicleLabel?: string;
  gpsAccuracyMeters?: number | null;
  destination?: GeoCoord | null;
  destinationLabel?: string;
  origin?: GeoCoord | null;
  isSimulated?: boolean;
  isNavigating?: boolean;
  onSelectAlternateRoute?: (index: number) => void;
  onSelectSafeStop?: (stop: SafeStop) => void;
  onPickDestination?: (coord: GeoCoord) => void;
  onSwitchToSchematic?: () => void;
}

function escapeHtml(raw: string): string {
  return raw
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function splitPolylineAtPoint(
  path: GeoCoord[],
  target: GeoCoord
): { traveled: [number, number][]; remaining: [number, number][] } {
  if (path.length < 2) {
    const coords = path.map((p) => [p.lat, p.lng] as [number, number]);
    return { traveled: [], remaining: coords };
  }

  const cosLat = Math.cos((target.lat * Math.PI) / 180);
  let bestSegIdx = 0;
  let bestDistSq = Infinity;
  let bestProj: [number, number] = [path[0].lat, path[0].lng];

  for (let i = 0; i < path.length - 1; i += 1) {
    const a = path[i];
    const b = path[i + 1];
    const dx = (b.lng - a.lng) * cosLat;
    const dy = b.lat - a.lat;
    const lenSq = dx * dx + dy * dy;
    const t =
      lenSq < 1e-12
        ? 0
        : Math.max(
            0,
            Math.min(1, ((target.lng - a.lng) * cosLat * dx + (target.lat - a.lat) * dy) / lenSq)
          );
    const pLat = a.lat + (b.lat - a.lat) * t;
    const pLng = a.lng + (b.lng - a.lng) * t;
    const ex = (target.lng - pLng) * cosLat;
    const ey = target.lat - pLat;
    const dSq = ex * ex + ey * ey;
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      bestSegIdx = i;
      bestProj = [pLat, pLng];
    }
  }

  const traveled: [number, number][] = [];
  for (let i = 0; i <= bestSegIdx; i += 1) {
    traveled.push([path[i].lat, path[i].lng]);
  }
  traveled.push(bestProj);

  const remaining: [number, number][] = [bestProj];
  for (let i = bestSegIdx + 1; i < path.length; i += 1) {
    remaining.push([path[i].lat, path[i].lng]);
  }

  return { traveled, remaining };
}

function bearingDeg(a: [number, number], b: [number, number]): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const lat1 = rad(a[0]);
  const lat2 = rad(b[0]);
  const dLng = rad(b[1] - a[1]);
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

function polygonCenter(poly: [number, number][]): [number, number] {
  let lat = 0;
  let lng = 0;
  for (const [la, ln] of poly) {
    lat += la;
    lng += ln;
  }
  return [lat / poly.length, lng / poly.length];
}

function shortCamLabel(cam: Camera): string {
  const kmMatch = cam.locationLabel.match(/KM\s*\d+/i);
  const km = kmMatch ? kmMatch[0].toUpperCase().replace(/\s+/, " ") : "";
  const idNum = cam.id.replace("cam-", "C").toUpperCase();
  return km ? `${idNum} · ${km}` : idNum;
}

function hazardGlyph(category: string): string {
  switch (category) {
    case "fog_advisory":
      return "≈";
    case "traffic_slowing":
      return "↘";
    case "possible_queue":
    case "potential_cluster":
      return "!";
    case "camera_unavailable":
      return "?";
    default:
      return "!";
  }
}

function hazardShortLabel(category: string): string {
  switch (category) {
    case "fog_advisory":
      return "FOG";
    case "traffic_slowing":
      return "SLOW";
    case "possible_queue":
      return "QUEUE";
    case "potential_cluster":
      return "CLUSTER";
    case "camera_unavailable":
      return "CAM OFF";
    case "confirmed_incident":
      return "INCIDENT";
    default:
      return "HAZARD";
  }
}

function safeStopStyle(cat: SafeStop["category"]): { glyph: string; color: string; label: string } {
  switch (cat) {
    case "fuel":
      return { glyph: "F", color: "#b45309", label: "Fuel" };
    case "hospital":
      return { glyph: "+", color: "#dc2626", label: "Medical" };
    case "police":
      return { glyph: "★", color: "#1d4ed8", label: "Police" };
    case "rest_area":
      return { glyph: "R", color: "#0f766e", label: "Rest" };
    case "parking":
      return { glyph: "P", color: "#15120f", label: "Parking" };
  }
}

function shortDist(m: number | null | undefined): string {
  if (typeof m !== "number" || !Number.isFinite(m)) return "";
  return m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`;
}

export default function DriverLiveMap({
  zones,
  segments,
  cameras,
  hazards,
  warnings = [],
  routePath = [],
  alternateRoutes = [],
  safeStops = [],
  weatherChip = null,
  vehiclePosition = null,
  vehicleHeadingDeg = 145,
  vehicleLabel,
  gpsAccuracyMeters = null,
  destination = null,
  destinationLabel,
  origin = null,
  isSimulated = true,
  isNavigating = false,
  onSelectAlternateRoute,
  onSelectSafeStop,
  onPickDestination,
  onSwitchToSchematic,
}: DriverLiveMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<LType.Map | null>(null);
  const leafletRef = useRef<typeof LType | null>(null);
  const tileLayerRef = useRef<LType.TileLayer | null>(null);
  const labelLayerRef = useRef<LType.TileLayer | null>(null);

  const staticLayerRef = useRef<LType.LayerGroup | null>(null);
  const routeLayerRef = useRef<LType.LayerGroup | null>(null);
  const safeStopLayerRef = useRef<LType.LayerGroup | null>(null);
  const hazardLayerRef = useRef<LType.LayerGroup | null>(null);
  const vehicleLayerRef = useRef<LType.LayerGroup | null>(null);
  const vehicleMarkerRef = useRef<LType.Marker | null>(null);
  const accuracyCircleRef = useRef<LType.Circle | null>(null);
  const lastPanMsRef = useRef<number>(0);

  const [mapReady, setMapReady] = useState(false);
  const [mapZoom, setMapZoom] = useState(11);
  const [tileStyle, setTileStyle] = useState<TileStyle>("sat");
  const [showCorridorOverlay, setShowCorridorOverlay] = useState(true);
  const [showOpposite, setShowOpposite] = useState(true);
  const [showLegend, setShowLegend] = useState(false);
  const [followVehicle, setFollowVehicle] = useState(false);
  const [pickMode, setPickMode] = useState(false);

  const pickModeRef = useRef(pickMode);
  const onPickRef = useRef(onPickDestination);
  const onSelectAltRef = useRef(onSelectAlternateRoute);
  const onSelectStopRef = useRef(onSelectSafeStop);
  const lastFittedRouteKeyRef = useRef<string>("");
  const prevNavigatingRef = useRef(false);

  useEffect(() => {
    pickModeRef.current = pickMode;
  }, [pickMode]);

  useEffect(() => {
    onPickRef.current = onPickDestination;
  }, [onPickDestination]);

  useEffect(() => {
    onSelectAltRef.current = onSelectAlternateRoute;
  }, [onSelectAlternateRoute]);

  useEffect(() => {
    onSelectStopRef.current = onSelectSafeStop;
  }, [onSelectSafeStop]);

  const activeHazards = useMemo(
    () =>
      hazards.filter(
        (h) => h.status !== "resolved" && h.status !== "expired" && h.status !== "dismissed"
      ),
    [hazards]
  );

  // Map segmentId -> highest active hazard severity for risk-tinted corridor lines
  const segmentRisk = useMemo(() => {
    const map = new Map<string, "fog" | "queue" | "slow">();
    for (const h of activeHazards) {
      if (h.rejectionReason) continue;
      if (h.hazardCategory === "possible_queue" || h.hazardCategory === "potential_cluster" || h.hazardCategory === "confirmed_incident") {
        map.set(h.segmentId, "queue");
      } else if (h.hazardCategory === "fog_advisory" && map.get(h.segmentId) !== "queue") {
        map.set(h.segmentId, "fog");
      } else if (!map.has(h.segmentId)) {
        map.set(h.segmentId, "slow");
      }
    }
    return map;
  }, [activeHazards]);

  // Lookup distanceAhead by hazardId / segmentId from published warnings
  const warningDistBySegment = useMemo(() => {
    const m = new Map<string, number>();
    for (const w of warnings) {
      if (w.status === "published" && typeof w.distanceAheadMeters === "number") {
        m.set(`${w.segmentId}:${w.hazardCategory}`, w.distanceAheadMeters);
      }
    }
    return m;
  }, [warnings]);

  const visibleSegments = useMemo(
    () =>
      showOpposite
        ? segments
        : segments.filter((s) => s.direction.toLowerCase() !== "northbound"),
    [segments, showOpposite]
  );

  // Initialize Leaflet map once (client-side only)
  useEffect(() => {
    let cancelled = false;

    async function init() {
      const L = (await import("leaflet")).default;
      if (cancelled || !containerRef.current || mapRef.current) return;

      leafletRef.current = L;

      const map = L.map(containerRef.current, {
        center: [27.87, 77.64],
        zoom: 11,
        zoomControl: false,
        attributionControl: true,
      });

      L.control.scale({ position: "bottomleft", imperial: false, maxWidth: 110 }).addTo(map);

      const cfg = TILE_CONFIG.sat;
      tileLayerRef.current = L.tileLayer(cfg.url, {
        attribution: cfg.attribution,
        maxZoom: cfg.maxZoom ?? 19,
      }).addTo(map);
      if (cfg.labelUrl) {
        labelLayerRef.current = L.tileLayer(cfg.labelUrl, {
          maxZoom: cfg.maxZoom ?? 19,
          opacity: 0.9,
        }).addTo(map);
      }

      staticLayerRef.current = L.layerGroup().addTo(map);
      routeLayerRef.current = L.layerGroup().addTo(map);
      safeStopLayerRef.current = L.layerGroup().addTo(map);
      hazardLayerRef.current = L.layerGroup().addTo(map);
      vehicleLayerRef.current = L.layerGroup().addTo(map);

      map.on("dragstart", () => {
        setFollowVehicle(false);
      });
      map.on("zoomend", () => {
        setMapZoom(map.getZoom());
      });

      map.on("click", (e: LType.LeafletMouseEvent) => {
        if (!pickModeRef.current || !onPickRef.current) return;
        setPickMode(false);
        onPickRef.current({ lat: e.latlng.lat, lng: e.latlng.lng });
      });

      mapRef.current = map;
      setMapReady(true);

      setTimeout(() => {
        map.invalidateSize();
      }, 150);
    }

    void init();

    return () => {
      cancelled = true;
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
      }
      tileLayerRef.current = null;
      labelLayerRef.current = null;
      staticLayerRef.current = null;
      routeLayerRef.current = null;
      safeStopLayerRef.current = null;
      hazardLayerRef.current = null;
      vehicleLayerRef.current = null;
      vehicleMarkerRef.current = null;
      accuracyCircleRef.current = null;
    };
  }, []);

  // Swap tile style + optional reference label overlay without recreating the map
  useEffect(() => {
    const map = mapRef.current;
    const L = leafletRef.current;
    if (!mapReady || !map || !L) return;

    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
      tileLayerRef.current = null;
    }
    if (labelLayerRef.current) {
      map.removeLayer(labelLayerRef.current);
      labelLayerRef.current = null;
    }

    const cfg = TILE_CONFIG[tileStyle];
    tileLayerRef.current = L.tileLayer(cfg.url, {
      attribution: cfg.attribution,
      maxZoom: cfg.maxZoom ?? 19,
    }).addTo(map);
    tileLayerRef.current.bringToBack();

    const pane = map.getPane("tilePane");
    if (pane) {
      pane.style.filter = cfg.filter ?? "";
    }

    if (cfg.labelUrl) {
      labelLayerRef.current = L.tileLayer(cfg.labelUrl, {
        maxZoom: cfg.maxZoom ?? 19,
        opacity: 0.9,
      }).addTo(map);
    }
  }, [tileStyle, mapReady]);

  // Update cursor when pick-on-map mode is toggled
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    el.style.cursor = pickMode ? "crosshair" : "";
  }, [pickMode]);

  // Render NH-XX corridor zones (tinted + labeled), directed segments with chevrons, and labeled cameras
  useEffect(() => {
    const layer = staticLayerRef.current;
    const L = leafletRef.current;
    if (!mapReady || !layer || !L) return;

    layer.clearLayers();
    if (!showCorridorOverlay) return;

    const isDark = tileStyle === "dark" || tileStyle === "sat";

    // Zone polygons with soft risk shading + readable center pill label
    for (const z of zones) {
      if (z.polygon.length < 3) continue;
      const isFogBasin = /fog|basin|zone-b/i.test(`${z.id} ${z.name}`);
      const stroke = isFogBasin ? "#e10600" : isDark ? "#cbd5e1" : "#15120f";
      const fill = isFogBasin ? "#e10600" : isDark ? "#94a3b8" : "#15120f";

      L.polygon(z.polygon, {
        color: stroke,
        weight: isFogBasin ? 1.5 : 1,
        opacity: isFogBasin ? 0.5 : 0.25,
        dashArray: isFogBasin ? "7 5" : "4 5",
        fillColor: fill,
        fillOpacity: isFogBasin ? (isDark ? 0.14 : 0.065) : isDark ? 0.06 : 0.025,
      })
        .bindPopup(
          `<div style="font-size:12px"><strong>${escapeHtml(z.name)}</strong><br/><span>${escapeHtml(
            z.description || "Monitored corridor zone"
          )}</span></div>`
        )
        .addTo(layer);

      const center = polygonCenter(z.polygon);
      const shortZone = z.name.split("—")[0]?.trim() || z.id.toUpperCase();
      const zoneTag = isFogBasin ? `${shortZone} · FOG BASIN` : shortZone.toUpperCase();
      L.marker(center, {
        interactive: false,
        zIndexOffset: -50,
        icon: L.divIcon({
          className: "sygnal-zone-tag",
          html: `<div style="white-space:nowrap;transform:translate(-50%,-50%);padding:2px 8px;border-radius:999px;font-size:9px;font-weight:800;letter-spacing:0.06em;border:1px solid ${
            isFogBasin ? "rgba(225,6,0,0.45)" : "rgba(21,18,15,0.2)"
          };background:${
            isFogBasin
              ? isDark
                ? "rgba(225,6,0,0.28)"
                : "rgba(255,245,245,0.9)"
              : isDark
              ? "rgba(21,18,15,0.7)"
              : "rgba(247,245,241,0.85)"
          };color:${isFogBasin ? (isDark ? "#fca5a5" : "#b91c1c") : isDark ? "#e2e8f0" : "#524c45"};box-shadow:0 1px 4px rgba(0,0,0,0.12);">${escapeHtml(
            zoneTag
          )}</div>`,
          iconSize: [0, 0],
          iconAnchor: [0, 0],
        }),
      }).addTo(layer);
    }

    // Directed segments with subtle risk coloring & directional chevron arrows
    for (const seg of visibleSegments) {
      if (seg.coordinates.length < 2) continue;
      const isNb = seg.direction.toLowerCase() === "northbound";
      const risk = isNb ? undefined : segmentRisk.get(seg.id);

      const lineColor =
        risk === "queue"
          ? "#e10600"
          : risk === "fog"
          ? "#ea580c"
          : isNb
          ? isDark
            ? "#94a3b8"
            : "#78716c"
          : isDark
          ? "#e2e8f0"
          : "#15120f";

      L.polyline(seg.coordinates, {
        color: lineColor,
        weight: isNb ? 2.5 : risk ? 4.5 : 3.2,
        opacity: isNb ? 0.55 : risk ? 0.85 : 0.6,
        dashArray: isNb ? "6 6" : undefined,
      })
        .bindPopup(
          `<div style="font-size:12px"><strong>${escapeHtml(
            seg.name
          )}</strong><br/><span>Direction: <b>${escapeHtml(seg.direction)}</b></span>${
            risk ? `<br/><span style="color:#e10600;font-weight:700">Active ${risk.toUpperCase()} hazard on segment</span>` : ""
          }${seg.isSimulated ? `<br/><em style="color:#6b645c">Simulated corridor segment</em>` : ""}</div>`
        )
        .addTo(layer);

      // Midpoint directional arrow chevron so SB vs NB is obvious at a glance
      const a = seg.coordinates[0];
      const b = seg.coordinates[seg.coordinates.length - 1];
      const mid: [number, number] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const angle = bearingDeg(a, b);
      L.marker(mid, {
        interactive: false,
        zIndexOffset: 10,
        icon: L.divIcon({
          className: "sygnal-dir-chevron",
          html: `<div style="transform:translate(-50%,-50%) rotate(${Math.round(
            angle
          )}deg);color:${lineColor};font-size:11px;font-weight:900;text-shadow:0 0 3px ${
            isDark ? "#000" : "#fff"
          };opacity:${isNb ? 0.75 : 0.9};">▲</div>`,
          iconSize: [0, 0],
          iconAnchor: [0, 0],
        }),
      }).addTo(layer);
    }

    // Labeled camera pins (compact pill at zoom >= 11, crisp dot when zoomed out)
    const showCamLabels = mapZoom >= 11;
    for (const cam of cameras) {
      const statusColor =
        cam.connectionStatus === "stale"
          ? "#9ca3af"
          : cam.connectionStatus === "delayed" || cam.connectionStatus === "unreliable"
          ? "#d97706"
          : cam.observationSummary.fogIndicator === "dense_fog"
          ? "#e10600"
          : "#15120f";

      const labelHtml = showCamLabels
        ? `<div style="display:inline-flex;align-items:center;gap:4px;transform:translate(8px,-50%);white-space:nowrap;padding:1.5px 6px;border-radius:999px;background:${
            isDark ? "rgba(21,18,15,0.88)" : "rgba(255,255,255,0.92)"
          };border:1px solid ${statusColor};font-size:9px;font-weight:700;color:${
            isDark ? "#f7f5f1" : "#15120f"
          };box-shadow:0 1px 4px rgba(0,0,0,0.18);">
            <span style="width:6px;height:6px;border-radius:999px;background:${statusColor};display:inline-block;"></span>
            ${escapeHtml(shortCamLabel(cam))}
          </div>`
        : `<div style="width:11px;height:11px;border-radius:999px;background:${statusColor};border:2px solid #fff;box-shadow:0 1px 5px rgba(0,0,0,0.38);transform:translate(-50%,-50%);"></div>`;

      const icon = L.divIcon({
        className: "sygnal-cam-icon",
        html: labelHtml,
        iconSize: [0, 0],
        iconAnchor: [0, 0],
      });

      L.marker([cam.lat, cam.lng], { icon, zIndexOffset: 200 })
        .bindPopup(
          `<div style="font-size:12px;line-height:1.45">
            <strong>${escapeHtml(cam.name)}</strong><br/>
            <span style="color:#6b645c">${escapeHtml(cam.locationLabel)}</span><br/>
            <span>Status: <b style="color:${statusColor}">${escapeHtml(
            cam.connectionStatus.toUpperCase()
          )}</b> · Fog: <b>${escapeHtml(
            cam.observationSummary.fogIndicator.replaceAll("_", " ")
          )}</b></span><br/>
            <span>Density: ${escapeHtml(cam.observationSummary.vehicleDensity)} · Motion: ${escapeHtml(
            cam.observationSummary.relativeMovement
          )}</span>
          </div>`
        )
        .addTo(layer);
    }
  }, [mapReady, showCorridorOverlay, zones, visibleSegments, cameras, tileStyle, segmentRisk, mapZoom]);

  // Render active route polyline (exact split under arrow), alternates, origin dot, and destination pin
  useEffect(() => {
    const layer = routeLayerRef.current;
    const map = mapRef.current;
    const L = leafletRef.current;
    if (!mapReady || !layer || !map || !L) return;

    layer.clearLayers();

    alternateRoutes.forEach((alt, altIdx) => {
      if (alt.coordinates.length < 2) return;
      const altLine = L.polyline(alt.coordinates, {
        color: tileStyle === "dark" || tileStyle === "sat" ? "#e5e7eb" : "#524c45",
        weight: 5,
        opacity: 0.65,
        dashArray: "8 7",
        lineCap: "round",
        lineJoin: "round",
      }).addTo(layer);

      const kmLabel =
        typeof alt.distanceMeters === "number"
          ? `${(alt.distanceMeters / 1000).toFixed(1)} km`
          : "";
      const minLabel =
        typeof alt.durationSeconds === "number"
          ? `${Math.max(1, Math.round(alt.durationSeconds / 60))} min`
          : "";
      altLine.bindTooltip(`Alt route ${altIdx + 2}: ${minLabel} ${kmLabel} (click to switch)`.trim(), {
        sticky: true,
      });
      altLine.on("click", () => {
        onSelectAltRef.current?.(altIdx);
      });
    });

    if (routePath.length >= 2) {
      const { traveled, remaining } = vehiclePosition
        ? splitPolylineAtPoint(routePath, vehiclePosition)
        : {
            traveled: [] as [number, number][],
            remaining: routePath.map((p) => [p.lat, p.lng] as [number, number]),
          };

      if (traveled.length >= 2) {
        L.polyline(traveled, {
          color: "#6b645c",
          weight: 5.5,
          opacity: 0.55,
          lineCap: "round",
          lineJoin: "round",
        }).addTo(layer);
      }

      if (remaining.length >= 2) {
        L.polyline(remaining, {
          color: tileStyle === "dark" ? "#0b0a09" : "#ffffff",
          weight: 10.5,
          opacity: 0.94,
          lineCap: "round",
          lineJoin: "round",
        }).addTo(layer);

        L.polyline(remaining, {
          color: "#e10600",
          weight: 5.8,
          opacity: 0.96,
          lineCap: "round",
          lineJoin: "round",
        }).addTo(layer);
      }
    }

    const startPt = origin ?? (routePath.length > 0 ? routePath[0] : null);
    if (startPt) {
      L.circleMarker([startPt.lat, startPt.lng], {
        radius: 6.5,
        color: "#ffffff",
        weight: 2.5,
        fillColor: "#15120f",
        fillOpacity: 1,
      })
        .bindPopup(`<div style="font-size:12px"><strong>Start</strong></div>`)
        .addTo(layer);
    }

    if (destination) {
      const pinIcon = L.divIcon({
        className: "sygnal-dest-pin",
        html: `<div style="display:flex;flex-direction:column;align-items:center;transform:translate(-50%,-100%);">
          <div style="width:28px;height:28px;border-radius:9999px;background:#e10600;border:3px solid #fff;box-shadow:0 4px 14px rgba(225,6,0,0.45);display:flex;align-items:center;justify-content:center;color:#fff;font-size:11px;font-weight:900;">B</div>
          <div style="width:0;height:0;border-left:5px solid transparent;border-right:5px solid transparent;border-top:7px solid #e10600;margin-top:-1px;"></div>
        </div>`,
        iconSize: [0, 0],
        iconAnchor: [0, 0],
      });
      L.marker([destination.lat, destination.lng], { icon: pinIcon, zIndexOffset: 700 })
        .bindPopup(
          `<div style="font-size:12px"><strong>Destination</strong><br/>${escapeHtml(
            destinationLabel ?? `${destination.lat.toFixed(4)}, ${destination.lng.toFixed(4)}`
          )}</div>`
        )
        .addTo(layer);
    }

    // Auto-fit once whenever a brand-new route is loaded
    if (routePath.length >= 2 && !isNavigating) {
      const first = routePath[0];
      const last = routePath[routePath.length - 1];
      const key = `${first.lat.toFixed(4)},${first.lng.toFixed(4)}->${last.lat.toFixed(4)},${last.lng.toFixed(4)}:${routePath.length}`;
      if (key !== lastFittedRouteKeyRef.current) {
        lastFittedRouteKeyRef.current = key;
        const bounds = L.latLngBounds(routePath.map((p) => [p.lat, p.lng] as [number, number]));
        map.fitBounds(bounds, {
          paddingTopLeft: [80, 120],
          paddingBottomRight: [80, 95],
          maxZoom: 15,
        });
      }
    }
  }, [mapReady, routePath, alternateRoutes, origin, destination, destinationLabel, vehiclePosition, tileStyle, isNavigating]);

  // Render nearby safe pull-over stop markers with color-coded icons & short labels
  useEffect(() => {
    const layer = safeStopLayerRef.current;
    const L = leafletRef.current;
    if (!mapReady || !layer || !L) return;

    layer.clearLayers();
    void tileStyle;
    for (const stop of safeStops) {
      const st = safeStopStyle(stop.category);
      const km = shortDist(stop.distanceMeters);
      const showLabel = mapZoom >= 13;

      const icon = L.divIcon({
        className: "sygnal-safe-stop-pin",
        html: `<div style="display:inline-flex;align-items:center;gap:4px;transform:translate(-10px,-10px);white-space:nowrap;">
          <div style="width:20px;height:20px;border-radius:5px;background:#0e0e12;border:1.5px solid ${st.color};box-shadow:0 2px 8px rgba(0,0,0,0.55);color:#ffffff;font-size:9px;font-weight:800;display:flex;align-items:center;justify-content:center;flex-shrink:0;">${st.glyph}</div>
          ${
            showLabel
              ? `<span style="padding:1.5px 5px;border-radius:4px;background:rgba(9,9,12,0.9);border:1px solid rgba(255,255,255,0.16);font-size:9px;font-weight:600;color:#f4f4f5;box-shadow:0 1px 4px rgba(0,0,0,0.35);">${escapeHtml(st.label)} · ${km}</span>`
              : ""
          }
        </div>`,
        iconSize: [0, 0],
        iconAnchor: [0, 0],
      });
      const marker = L.marker([stop.lat, stop.lng], { icon, zIndexOffset: 650 }).addTo(layer);
      marker.bindPopup(
        `<div style="font-size:12px;line-height:1.4;max-width:220px">
          <div style="font-size:10px;font-weight:800;text-transform:uppercase;color:${st.color};">
            Safe Stop · ${escapeHtml(st.label)} ${stop.isSimulated ? "(DEMO)" : "(LIVE)"}
          </div>
          <div style="font-weight:700;margin-top:2px;">${escapeHtml(stop.name)}</div>
          <div style="font-size:10px;color:#6b645c;">${escapeHtml(stop.subtitle)} · ${km} away</div>
          <div style="font-size:10px;color:#15120f;margin-top:3px;font-weight:600;">Double-click pin or use panel to route here</div>
        </div>`
      );
      marker.on("dblclick", () => {
        onSelectStopRef.current?.(stop);
      });
    }
  }, [mapReady, safeStops, tileStyle, mapZoom]);

  // Render active hazard halos + pulsing pins + informative callout badges
  useEffect(() => {
    const layer = hazardLayerRef.current;
    const L = leafletRef.current;
    if (!mapReady || !layer || !L) return;

    layer.clearLayers();

    for (const h of activeHazards) {
      const rejected = Boolean(h.rejectionReason);
      const isFog = h.hazardCategory === "fog_advisory";
      const bg = rejected ? "#6b645c" : isFog ? "#ea580c" : "#e10600";

      // Translucent fog / hazard radius halo around active route hazards
      if (!rejected) {
        L.circle([h.lat, h.lng], {
          radius: isFog ? 1600 : 850,
          color: bg,
          weight: 1.2,
          opacity: 0.45,
          dashArray: isFog ? "6 6" : undefined,
          fillColor: bg,
          fillOpacity: isFog ? 0.14 : 0.11,
          interactive: false,
        }).addTo(layer);
      }

      const distM = warningDistBySegment.get(`${h.segmentId}:${h.hazardCategory}`);
      const laneCode = h.direction.toLowerCase().startsWith("north")
        ? "NB"
        : h.direction.toLowerCase().startsWith("south")
        ? "SB"
        : h.direction.slice(0, 2).toUpperCase();
      const badgeText = rejected
        ? `FILTERED · ${laneCode}`
        : `${hazardShortLabel(h.hazardCategory)}${distM ? ` · ${shortDist(distM)}` : ""}`;

      const pulse = rejected
        ? ""
        : `<span style="position:absolute;inset:-6px;border-radius:9999px;border:2px solid ${bg};opacity:0.55;animation:sygnal-pulse 1.8s ease-out infinite;"></span>`;
      const pinHtml = rejected
        ? `<div style="display:inline-flex;align-items:center;gap:5px;transform:translate(calc(-100% - 10px),14px);white-space:nowrap;">
            <span style="padding:2px 7px;border-radius:999px;background:rgba(12,15,20,0.92);border:1px dashed rgba(124,183,255,0.55);color:#c7e0ff;font-size:9px;font-weight:700;letter-spacing:0.05em;box-shadow:0 2px 6px rgba(0,0,0,0.48);">${escapeHtml(
              badgeText
            )}</span>
            <div style="width:20px;height:20px;border-radius:9999px;background:#1e293b;border:1.5px solid #7cb7ff;color:#e0f2fe;font-size:10px;font-weight:800;display:flex;align-items:center;justify-content:center;flex-shrink:0;">${hazardGlyph(
              h.hazardCategory
            )}</div>
          </div>`
        : `<div style="display:inline-flex;align-items:center;gap:5px;transform:translate(-14px,-14px);white-space:nowrap;">
            <div style="position:relative;width:28px;height:28px;display:flex;align-items:center;justify-content:center;flex-shrink:0;">
              ${pulse}
              <div style="position:relative;width:26px;height:26px;border-radius:9999px;background:${bg};border:2px solid #fff;box-shadow:0 3px 12px rgba(0,0,0,0.5);color:#fff;font-size:13px;font-weight:900;display:flex;align-items:center;justify-content:center;">${hazardGlyph(
                h.hazardCategory
              )}</div>
            </div>
            <span style="padding:2px 7px;border-radius:4px;background:${bg};color:#fff;font-size:9px;font-weight:800;letter-spacing:0.05em;box-shadow:0 2px 8px rgba(0,0,0,0.45);">${escapeHtml(
              badgeText
            )}</span>
          </div>`;
      const icon = L.divIcon({
        className: "sygnal-hazard-pin",
        html: pinHtml,
        iconSize: [0, 0],
        iconAnchor: [0, 0],
      });

      L.marker([h.lat, h.lng], { icon, zIndexOffset: rejected ? 400 : 800 })
        .bindPopup(
          `<div style="font-size:12px;line-height:1.4;max-width:240px">
            <div style="font-weight:800;color:${bg};text-transform:uppercase;font-size:10px;letter-spacing:0.05em;">
              ${escapeHtml(h.hazardCategory.replaceAll("_", " "))} · ${escapeHtml(h.direction)}
              ${rejected ? " (FILTERED)" : ""}
            </div>
            <div style="font-weight:700;margin-top:2px;">${escapeHtml(h.title)}</div>
            <div style="margin-top:3px;color:#4b4640;">${escapeHtml(
              rejected ? h.rejectionReason ?? "" : h.summary
            )}</div>
            <div style="margin-top:4px;font-size:10px;color:#6b645c;">
              Conf ${h.confidence.toFixed(2)} · ${escapeHtml(h.freshness.toUpperCase())} · ${
            h.isSimulated ? "SIM" : "LIVE"
          }
            </div>
          </div>`
        )
        .addTo(layer);
    }
  }, [mapReady, activeHazards, warningDistBySegment]);

  // Reuse live rotating vehicle marker & throttle smooth panning (no layer teardown jitter!)
  useEffect(() => {
    const layer = vehicleLayerRef.current;
    const map = mapRef.current;
    const L = leafletRef.current;
    if (!mapReady || !layer || !map || !L) return;

    if (!vehiclePosition) {
      if (vehicleMarkerRef.current) {
        layer.removeLayer(vehicleMarkerRef.current);
        vehicleMarkerRef.current = null;
      }
      if (accuracyCircleRef.current) {
        layer.removeLayer(accuracyCircleRef.current);
        accuracyCircleRef.current = null;
      }
      return;
    }

    if (!isSimulated && typeof gpsAccuracyMeters === "number" && gpsAccuracyMeters > 5) {
      const radius = Math.min(gpsAccuracyMeters, 250);
      if (accuracyCircleRef.current) {
        accuracyCircleRef.current.setLatLng([vehiclePosition.lat, vehiclePosition.lng]);
        accuracyCircleRef.current.setRadius(radius);
      } else {
        accuracyCircleRef.current = L.circle([vehiclePosition.lat, vehiclePosition.lng], {
          radius,
          color: "#ef1200",
          weight: 1,
          opacity: 0.35,
          fillColor: "#ef1200",
          fillOpacity: 0.1,
        }).addTo(layer);
      }
    } else if (accuracyCircleRef.current) {
      layer.removeLayer(accuracyCircleRef.current);
      accuracyCircleRef.current = null;
    }

    if (!vehicleMarkerRef.current) {
      const navArrow = L.divIcon({
        className: "sygnal-vehicle-arrow",
        html: `<div style="position:relative;width:42px;height:42px;display:flex;align-items:center;justify-content:center;">
          <div style="position:absolute;inset:2px;border-radius:9999px;background:rgba(21,18,15,0.22);border:1.5px solid rgba(255,255,255,0.65);"></div>
          <div class="sygnal-arrow-rot" style="transform:rotate(${Math.round(vehicleHeadingDeg)}deg);transition:transform 220ms linear;width:30px;height:30px;display:flex;align-items:center;justify-content:center;filter:drop-shadow(0 3px 6px rgba(0,0,0,0.45));">
            <svg width="28" height="28" viewBox="0 0 28 28" fill="none">
              <path d="M14 2L24 23L14 18.2L4 23L14 2Z" fill="#15120f" stroke="#ffffff" stroke-width="2.2" stroke-linejoin="round"/>
              <path d="M14 5.5L19.5 18L14 15.2L8.5 18L14 5.5Z" fill="#ef1200"/>
            </svg>
          </div>
        </div>`,
        iconSize: [42, 42],
        iconAnchor: [21, 21],
      });

      const marker = L.marker([vehiclePosition.lat, vehiclePosition.lng], {
        icon: navArrow,
        zIndexOffset: 1000,
      }).addTo(layer);

      if (vehicleLabel) {
        marker.bindTooltip(escapeHtml(vehicleLabel), {
          direction: "top",
          offset: [0, -20],
          permanent: false,
        });
      }
      vehicleMarkerRef.current = marker;
    } else {
      vehicleMarkerRef.current.setLatLng([vehiclePosition.lat, vehiclePosition.lng]);
      const el = vehicleMarkerRef.current.getElement();
      const rot = el?.querySelector(".sygnal-arrow-rot") as HTMLElement | null;
      if (rot) {
        rot.style.transform = `rotate(${Math.round(vehicleHeadingDeg)}deg)`;
      }
      if (vehicleLabel) {
        vehicleMarkerRef.current.setTooltipContent(escapeHtml(vehicleLabel));
      }
    }

    const nowMs = Date.now();
    if (isNavigating && !prevNavigatingRef.current) {
      setFollowVehicle(true);
      lastPanMsRef.current = nowMs;
      map.setView([vehiclePosition.lat, vehiclePosition.lng], Math.max(map.getZoom(), 13), {
        animate: true,
      });
    } else if (followVehicle && isNavigating && nowMs - lastPanMsRef.current >= 220) {
      lastPanMsRef.current = nowMs;
      map.panTo([vehiclePosition.lat, vehiclePosition.lng], {
        animate: true,
        duration: 0.22,
        noMoveStart: true,
      });
    }
    prevNavigatingRef.current = isNavigating;
  }, [
    mapReady,
    vehiclePosition,
    vehicleHeadingDeg,
    vehicleLabel,
    gpsAccuracyMeters,
    isSimulated,
    isNavigating,
    followVehicle,
  ]);

  function handleRecenter() {
    const map = mapRef.current;
    if (!map || !vehiclePosition) return;
    setFollowVehicle(true);
    map.setView([vehiclePosition.lat, vehiclePosition.lng], isNavigating ? 14 : 12, {
      animate: true,
    });
  }

  function handleFitRoute() {
    const map = mapRef.current;
    const L = leafletRef.current;
    if (!map || !L) return;
    setFollowVehicle(false);
    if (routePath.length >= 2) {
      const bounds = L.latLngBounds(routePath.map((p) => [p.lat, p.lng] as [number, number]));
      map.fitBounds(bounds, {
        paddingTopLeft: [80, 120],
        paddingBottomRight: [80, 95],
        maxZoom: 15,
      });
    } else if (vehiclePosition) {
      map.setView([vehiclePosition.lat, vehiclePosition.lng], 12, { animate: true });
    } else {
      map.setView([27.87, 77.64], 11, { animate: true });
    }
  }

  function handleZoom(delta: number) {
    const map = mapRef.current;
    if (!map) return;
    map.setZoom(map.getZoom() + delta);
  }

  return (
    <div className="sygnal-map-shell relative flex flex-col flex-1 min-h-[520px] h-full rounded-2xl border border-[#15120f]/15 bg-white overflow-hidden shadow-[0_12px_36px_rgba(21,18,15,0.08)]">
      <style>{`
        @keyframes sygnal-pulse {
          0% { transform: scale(0.95); opacity: 0.85; }
          100% { transform: scale(1.8); opacity: 0; }
        }
        .leaflet-container {
          font-family: var(--font-sans), system-ui, sans-serif;
          background: #eae6df;
        }
        .leaflet-popup-content-wrapper {
          border-radius: 12px;
          box-shadow: 0 10px 28px rgba(21, 18, 15, 0.22);
        }
        .leaflet-control-scale-line {
          border-color: rgba(21, 18, 15, 0.65);
          background: rgba(255, 255, 255, 0.85);
          color: #15120f;
          font-weight: 700;
          font-size: 9px;
        }
        .leaflet-bottom.leaflet-left {
          bottom: 4px;
          left: 44px;
        }
      `}</style>

      {/* Top Editorial Toolbar */}
      <div className="sygnal-map-toolbar z-20 flex flex-wrap items-center justify-between gap-2 border-b border-[#15120f]/10 bg-[#f7f5f1] px-3 py-2 text-[11px]">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 font-bold uppercase tracking-wider text-[#15120f]">
            <span className="h-2 w-2 rounded-full bg-[#e10600]" />
            OpenStreetMap Live Map
          </span>
          <span className="hidden sm:inline rounded-full border border-[#15120f]/15 bg-white px-2 py-0.5 text-[10px] font-medium text-[#6b645c]">
            {isSimulated ? "SIM overlay · Free OSRM routing" : "GPS Live · Free OSRM routing"}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div className="inline-flex rounded-full border border-[#15120f]/15 bg-white p-0.5">
            {(Object.keys(TILE_CONFIG) as TileStyle[]).map((style) => (
              <button
                key={style}
                type="button"
                onClick={() => setTileStyle(style)}
                className={`rounded-full px-2 py-0.5 text-[10px] font-semibold transition ${
                  tileStyle === style
                    ? "bg-[#15120f] text-white"
                    : "text-[#6b645c] hover:text-[#15120f]"
                }`}
              >
                {TILE_CONFIG[style].label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setShowCorridorOverlay((v) => !v)}
            className={`rounded-full border px-2.5 py-0.5 text-[10px] font-semibold transition ${
              showCorridorOverlay
                ? "border-[#15120f]/25 bg-white text-[#15120f]"
                : "border-[#15120f]/10 bg-transparent text-[#6b645c]"
            }`}
          >
            {showCorridorOverlay ? "Corridor ON" : "Corridor OFF"}
          </button>

          {showCorridorOverlay && (
            <button
              type="button"
              onClick={() => setShowOpposite((v) => !v)}
              className="rounded-full border border-[#15120f]/15 bg-white px-2.5 py-0.5 text-[10px] font-semibold text-[#15120f] hover:border-[#15120f]"
            >
              {showOpposite ? "SB + NB" : "SB Only"}
            </button>
          )}

          {onPickDestination && (
            <button
              type="button"
              onClick={() => setPickMode((v) => !v)}
              className={`rounded-full border px-2.5 py-0.5 text-[10px] font-semibold transition ${
                pickMode
                  ? "border-[#e10600] bg-[#e10600] text-white"
                  : "border-[#15120f]/15 bg-white text-[#15120f] hover:border-[#e10600]"
              }`}
              title="Click anywhere on the map to set your destination"
            >
              {pickMode ? "Tap map…" : "Pin Dest"}
            </button>
          )}

          {onSwitchToSchematic && (
            <button
              type="button"
              onClick={onSwitchToSchematic}
              className="rounded-full border border-[#15120f]/15 bg-white px-2.5 py-0.5 text-[10px] font-semibold text-[#6b645c] hover:border-[#15120f] hover:text-[#15120f]"
            >
              Schematic
            </button>
          )}
        </div>
      </div>

      {/* Interactive Leaflet Map Surface */}
      <div className="relative flex-1 min-h-[460px]">
        <div ref={containerRef} className="absolute inset-0 z-0" />

        {!mapReady && (
          <div className="absolute inset-0 z-10 flex items-center justify-center bg-[#f3efe8] text-xs font-medium text-[#6b645c]">
            Loading OpenStreetMap tiles...
          </div>
        )}

        {pickMode && (
          <div className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 z-[500] rounded-full bg-[#e10600] px-4 py-1.5 text-[11px] font-bold text-white shadow-lg">
            Click anywhere on the map to route there
          </div>
        )}

        {/* Right-side floating controls + Live Weather pill */}
        <div className="sygnal-map-controls absolute right-3 top-3 z-[450] flex flex-col items-end gap-1.5">
          {weatherChip && (
            <div
              className={`rounded-full border px-3 py-1 text-[10px] font-bold shadow-md backdrop-blur ${
                weatherChip.severity !== "none"
                  ? "border-[#e10600] bg-[#e10600] text-white"
                  : "border-[#15120f]/15 bg-white/95 text-[#15120f]"
              }`}
              title={`Open-Meteo Live · ${weatherChip.conditionLabel}`}
            >
              {weatherChip.temperatureC !== null ? `${weatherChip.temperatureC.toFixed(0)}°C` : "—"} ·{" "}
              {weatherChip.conditionLabel} · Vis {shortDist(weatherChip.visibilityMeters)}
            </div>
          )}

          {vehiclePosition && (
            <button
              type="button"
              onClick={handleRecenter}
              className={`rounded-full border px-3 py-1.5 text-[10px] font-bold shadow-md transition ${
                followVehicle
                  ? "border-[#15120f] bg-[#15120f] text-white"
                  : "border-[#e10600] bg-white text-[#e10600] hover:bg-[#fff5f5]"
              }`}
              title="Re-center on vehicle"
            >
              {followVehicle ? "Following" : "Re-center"}
            </button>
          )}
          <button
            type="button"
            onClick={handleFitRoute}
            className="rounded-full border border-[#15120f]/20 bg-white/95 px-3 py-1.5 text-[10px] font-bold text-[#15120f] shadow-md hover:border-[#15120f]"
            title="Show full route overview"
          >
            Overview
          </button>
          <button
            type="button"
            onClick={() => setShowLegend((v) => !v)}
            className={`rounded-full border px-3 py-1 text-[10px] font-bold shadow-md transition ${
              showLegend
                ? "border-[#15120f] bg-[#15120f] text-white"
                : "border-[#15120f]/20 bg-white/95 text-[#15120f] hover:border-[#15120f]"
            }`}
          >
            Legend
          </button>
          <div className="mt-0.5 flex flex-col overflow-hidden rounded-full border border-[#15120f]/20 bg-white/95 shadow-md">
            <button
              type="button"
              onClick={() => handleZoom(1)}
              aria-label="Zoom in"
              className="flex h-8 w-8 items-center justify-center text-sm font-bold text-[#15120f] hover:bg-[#f7f5f1] border-b border-[#15120f]/10"
            >
              +
            </button>
            <button
              type="button"
              onClick={() => handleZoom(-1)}
              aria-label="Zoom out"
              className="flex h-8 w-8 items-center justify-center text-sm font-bold text-[#15120f] hover:bg-[#f7f5f1]"
            >
              −
            </button>
          </div>
        </div>

        {/* Toggleable Map Legend Card */}
        {showLegend && (
          <div className="sygnal-legend-card absolute left-3 bottom-12 z-[455] rounded-xl border border-[#15120f]/15 bg-white/95 p-3 text-[10px] text-[#15120f] shadow-lg backdrop-blur space-y-1.5 min-w-[180px]">
            <p className="font-bold uppercase tracking-wider text-[9px] text-[#6b645c]">
              Map Legend
            </p>
            <div className="flex items-center gap-2">
              <span className="h-1 w-4 rounded-full bg-[#e10600]" />
              <span>Active route ahead</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="h-1 w-4 rounded-full bg-[#6b645c]/60" />
              <span>Traveled path</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="h-0 w-4 border-t-2 border-dashed border-[#524c45]" />
              <span>Alt route / NB opposite</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="h-2.5 w-2.5 rounded-full bg-[#ea580c]" />
              <span>Fog basin / advisory</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="h-2.5 w-2.5 rounded-full bg-[#e10600]" />
              <span>Queue / cluster ahead</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="h-2.5 w-2.5 rounded-full bg-[#6b645c]" />
              <span>Filtered (wrong lane)</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="inline-flex h-3.5 w-3.5 items-center justify-center rounded bg-[#b45309] text-[8px] font-bold text-white">
                F
              </span>
              <span>Safe stops (F / P / R / + / ★)</span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
