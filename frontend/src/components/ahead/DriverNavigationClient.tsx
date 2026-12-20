"use client";

import "./driver-cockpit.css";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import CorridorVectorMap from "@/components/ahead/CorridorVectorMap";
import DriverLiveMap from "@/components/ahead/DriverLiveMap";
import SystemTracePanel from "@/components/ahead/SystemTracePanel";
import { useRoadAccident } from "@/components/ahead/useRoadAccident";
import type {
  MapRouteResult,
  MapSearchResult,
  RouteStep,
  RouteWeatherCheckpoint,
  RouteWeatherSummary,
  SafeStop,
  SafeStopsResponse,
} from "@/lib/ahead/map-provider";
import type {
  Camera,
  DriverRouteSession,
  DriverRouteWarning,
  DriverWarningSummary,
  GeoCoord,
  HazardCandidateRecord,
  RoadSegment,
  SimulationRun,
  SimulationScenario,
  SystemTraceEvent,
  Zone,
} from "@/lib/ahead/types";

const NO_ROUTES: MapRouteResult[] = [];

interface DriverNavigationClientProps {
  publishedWarnings: DriverWarningSummary[];
  initialZones: Zone[];
  initialSegments: RoadSegment[];
  initialCameras: Camera[];
}

interface RunsSnapshot {
  activeRun: SimulationRun | null;
  session: DriverRouteSession | null;
  hazards: HazardCandidateRecord[];
  warnings: DriverRouteWarning[];
  trace: SystemTraceEvent[];
  lastAnalyzedAt?: string | null;
}

const DEFAULT_DEMO_ORIGIN: GeoCoord = { lat: 27.99, lng: 77.55 };
const OFF_ROUTE_THRESHOLD_METERS = 120;
const REROUTE_COOLDOWN_MS = 12_000;
const ARRIVAL_THRESHOLD_METERS = 60;

function haversineMeters(a: GeoCoord, b: GeoCoord): number {
  const R = 6_371_000;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

function closestPointOnPolyline(
  path: GeoCoord[],
  point: GeoCoord
): { closestIndex: number; crossTrackMeters: number; remainingMeters: number } {
  if (path.length === 0) {
    return { closestIndex: 0, crossTrackMeters: Infinity, remainingMeters: 0 };
  }
  if (path.length === 1) {
    return {
      closestIndex: 0,
      crossTrackMeters: haversineMeters(path[0], point),
      remainingMeters: haversineMeters(path[0], point),
    };
  }

  let bestSegIdx = 0;
  let bestDist = Infinity;
  let bestT = 0;
  const segLens: number[] = [];

  const cosLat = Math.cos((point.lat * Math.PI) / 180);
  for (let i = 0; i < path.length - 1; i += 1) {
    const a = path[i];
    const b = path[i + 1];
    segLens.push(haversineMeters(a, b));

    const dx = (b.lng - a.lng) * cosLat;
    const dy = b.lat - a.lat;
    const lenSq = dx * dx + dy * dy;
    const t =
      lenSq < 1e-12
        ? 0
        : Math.max(0, Math.min(1, (((point.lng - a.lng) * cosLat) * dx + (point.lat - a.lat) * dy) / lenSq));
    const proj: GeoCoord = { lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t };
    const d = haversineMeters(point, proj);
    if (d < bestDist) {
      bestDist = d;
      bestSegIdx = i;
      bestT = t;
    }
  }

  let remaining = (1 - bestT) * segLens[bestSegIdx];
  for (let i = bestSegIdx + 1; i < segLens.length; i += 1) {
    remaining += segLens[i];
  }

  return {
    closestIndex: bestSegIdx,
    crossTrackMeters: bestDist,
    remainingMeters: remaining,
  };
}

function computeBearing(a: GeoCoord, b: GeoCoord): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const lat1 = rad(a.lat);
  const lat2 = rad(b.lat);
  const dLng = rad(b.lng - a.lng);
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

function samplePolylineAtFraction(
  path: GeoCoord[],
  fraction: number
): { position: GeoCoord; headingDeg: number } | null {
  if (path.length === 0) return null;
  if (path.length === 1) return { position: path[0], headingDeg: 0 };

  const clamped = Math.max(0, Math.min(1, fraction));
  const segLens: number[] = [];
  let total = 0;
  for (let i = 0; i < path.length - 1; i += 1) {
    const l = haversineMeters(path[i], path[i + 1]);
    segLens.push(l);
    total += l;
  }
  if (total < 1) {
    return { position: path[0], headingDeg: computeBearing(path[0], path[1]) };
  }

  let target = clamped * total;
  for (let i = 0; i < segLens.length; i += 1) {
    if (target <= segLens[i] || i === segLens.length - 1) {
      const t = segLens[i] > 0 ? Math.max(0, Math.min(1, target / segLens[i])) : 0;
      const a = path[i];
      const b = path[i + 1];
      return {
        position: { lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t },
        headingDeg: computeBearing(a, b),
      };
    }
    target -= segLens[i];
  }
  const last = path[path.length - 1];
  const prev = path[path.length - 2];
  return { position: last, headingDeg: computeBearing(prev, last) };
}

function formatDistance(meters: number | null | undefined): string {
  if (typeof meters !== "number" || !Number.isFinite(meters)) return "—";
  if (meters < 1000) return `${Math.max(10, Math.round(meters / 10) * 10)} m`;
  return `${(meters / 1000).toFixed(meters < 10_000 ? 1 : 0)} km`;
}

function formatDuration(seconds: number | null | undefined): string {
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds <= 0) return "—";
  const mins = Math.max(1, Math.round(seconds / 60));
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m > 0 ? `${h} hr ${m} min` : `${h} hr`;
}

function formatClockTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleTimeString("en-IN", {
    timeZone: "Asia/Kolkata",
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function formatArrivalClock(remainingSeconds: number | null): string {
  if (typeof remainingSeconds !== "number" || !Number.isFinite(remainingSeconds)) return "—";
  const eta = new Date(Date.now() + remainingSeconds * 1000);
  return eta.toLocaleTimeString("en-IN", {
    timeZone: "Asia/Kolkata",
    hour12: true,
    hour: "numeric",
    minute: "2-digit",
  });
}

function hazardIcon(category: DriverRouteWarning["hazardCategory"]): string {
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

function TurnArrowIcon({ type, modifier }: { type: string; modifier: string | null }) {
  const m = (modifier ?? "").toLowerCase();

  if (type === "arrive") {
    return (
      <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="2.3">
        <path d="M12 21s7-6.2 7-11a7 7 0 1 0-14 0c0 4.8 7 11 7 11Z" />
        <circle cx="12" cy="10" r="2.5" fill="currentColor" />
      </svg>
    );
  }
  if (type === "roundabout" || type === "rotary" || type === "roundabout turn") {
    return (
      <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="12" cy="13" r="4" />
        <path d="M12 17v4" />
        <path d="M15.5 10.5 19 7" />
        <path d="M15 7h4v4" />
      </svg>
    );
  }
  if (m.includes("uturn")) {
    return (
      <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
        <path d="M7 20V9a5 5 0 0 1 10 0v9" />
        <path d="m13 14 4 4 4-4" />
      </svg>
    );
  }
  if (m.includes("slight left")) {
    return (
      <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
        <path d="M14 20v-7L7 6" />
        <path d="M7 12V6h6" />
      </svg>
    );
  }
  if (m.includes("slight right")) {
    return (
      <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
        <path d="M10 20v-7l7-7" />
        <path d="M11 6h6v6" />
      </svg>
    );
  }
  if (m.includes("left")) {
    return (
      <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
        <path d="M17 20V9H5" />
        <path d="m10 4-5 5 5 5" />
      </svg>
    );
  }
  if (m.includes("right")) {
    return (
      <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
        <path d="M7 20V9h12" />
        <path d="m14 4 5 5-5 5" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 20V5" />
      <path d="m7 10 5-5 5 5" />
    </svg>
  );
}

function speakText(text: string) {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
  try {
    const utter = new SpeechSynthesisUtterance(text);
    utter.rate = 0.98;
    utter.lang = "en-IN";
    window.speechSynthesis.speak(utter);
  } catch {
    // ignore speech errors on locked mobile contexts
  }
}

export default function DriverNavigationClient({
  publishedWarnings,
  initialZones,
  initialSegments,
  initialCameras,
}: DriverNavigationClientProps) {
  const [scenarios, setScenarios] = useState<SimulationScenario[]>([]);
  const [selectedScenarioId, setSelectedScenarioId] = useState("fog_and_traffic_slowdown");
  const [simSpeed, setSimSpeed] = useState<1 | 2 | 4>(2);

  const [mapView, setMapView] = useState<"real" | "schematic">("real");
  const [query, setQuery] = useState("");
  const [suggestions, setSuggestions] = useState<MapSearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [selectedDest, setSelectedDest] = useState<MapSearchResult | null>(null);
  const [routeResult, setRouteResult] = useState<MapRouteResult | null>(null);
  const [alternateRoutes, setAlternateRoutes] = useState<MapRouteResult[]>([]);
  const [routeProviderUsed, setRouteProviderUsed] = useState<string | null>(null);
  const [routeNote, setRouteNote] = useState<string | null>(null);
  const [liveWeather, setLiveWeather] = useState<RouteWeatherSummary | null>(null);
  const [weatherLoading, setWeatherLoading] = useState(false);
  const [weatherError, setWeatherError] = useState<string | null>(null);
  const [dismissedWeatherKey, setDismissedWeatherKey] = useState<string | null>(null);
  const [safeStopsData, setSafeStopsData] = useState<SafeStopsResponse | null>(null);
  const [safeStopsLoading, setSafeStopsLoading] = useState(false);
  const [showSafeStopsPanel, setShowSafeStopsPanel] = useState(false);
  const [routeOverrideActive, setRouteOverrideActive] = useState(false);
  const [previewProgress, setPreviewProgress] = useState(0);

  const [locationMode, setLocationMode] = useState<"simulation" | "live">("simulation");
  const [isNavigating, setIsNavigating] = useState(false);
  const [isRerouting, setIsRerouting] = useState(false);
  const [showStepsList, setShowStepsList] = useState(false);

  const [liveGpsPos, setLiveGpsPos] = useState<GeoCoord | null>(null);
  const [liveGpsHeading, setLiveGpsHeading] = useState<number | null>(null);
  const [liveGpsSpeedMps, setLiveGpsSpeedMps] = useState<number | null>(null);
  const [liveGpsAccuracy, setLiveGpsAccuracy] = useState<number | null>(null);
  const [gpsStatus, setGpsStatus] = useState<string | null>(null);
  const gpsWatchRef = useRef<number | null>(null);

  const [activeSession, setActiveSession] = useState<DriverRouteSession | null>(null);
  const [activeRun, setActiveRun] = useState<SimulationRun | null>(null);
  const [hazards, setHazards] = useState<HazardCandidateRecord[]>([]);
  const [warnings, setWarnings] = useState<DriverRouteWarning[]>([]);
  const [trace, setTrace] = useState<SystemTraceEvent[]>([]);
  const [lastAnalyzedAt, setLastAnalyzedAt] = useState<string | null>(null);
  const [connMode, setConnMode] = useState<"connecting" | "sse" | "polling">("connecting");

  const [voiceEnabled, setVoiceEnabled] = useState(false);
  const [showTrace, setShowTrace] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const announcedIdsRef = useRef<Set<string>>(new Set());
  const announcedStepRef = useRef<Set<string>>(new Set());
  const announcedArrivalRef = useRef<boolean>(false);
  const announcedWeatherRef = useRef<Set<string>>(new Set());
  const searchDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastRerouteMsRef = useRef<number>(0);
  const reroutingRef = useRef<boolean>(false);

  // Fresh refs for watchPosition callback (prevents stale closures)
  const activeSessionRef = useRef<DriverRouteSession | null>(null);
  const routeResultRef = useRef<MapRouteResult | null>(null);
  const selectedDestRef = useRef<MapSearchResult | null>(null);
  const locationModeRef = useRef<"simulation" | "live">("simulation");
  const isNavigatingRef = useRef(false);
  const voiceEnabledRef = useRef(false);

  useEffect(() => {
    activeSessionRef.current = activeSession;
  }, [activeSession]);
  useEffect(() => {
    routeResultRef.current = routeResult;
  }, [routeResult]);
  useEffect(() => {
    selectedDestRef.current = selectedDest;
  }, [selectedDest]);
  useEffect(() => {
    locationModeRef.current = locationMode;
  }, [locationMode]);
  useEffect(() => {
    isNavigatingRef.current = isNavigating;
  }, [isNavigating]);
  useEffect(() => {
    voiceEnabledRef.current = voiceEnabled;
  }, [voiceEnabled]);

  const applySnapshot = useCallback((data: RunsSnapshot | null) => {
    if (!data?.activeRun) return;
    setActiveRun(data.activeRun);
    setHazards(data.hazards ?? []);
    setTrace(data.trace ?? []);
    setLastAnalyzedAt(data.lastAnalyzedAt ?? null);
    if (locationModeRef.current === "simulation") {
      setActiveSession(data.session ?? null);
      setWarnings(data.warnings ?? []);
    }
  }, []);

  const syncFromServer = useCallback(async () => {
    try {
      const res = await fetch("/api/ahead/demo/runs", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as RunsSnapshot;
      applySnapshot(data);
    } catch {
      // keep last state on transient error
    }
  }, [applySnapshot]);

  useEffect(() => {
    let closed = false;
    let poll: ReturnType<typeof setInterval> | null = null;
    let refreshTimer: ReturnType<typeof setTimeout> | null = null;
    let es: EventSource | null = null;

    fetch("/api/ahead/demo/scenarios", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { scenarios?: SimulationScenario[] } | null) => {
        if (!closed && d?.scenarios?.length) setScenarios(d.scenarios);
      })
      .catch(() => {});

    fetch("/api/ahead/demo/runs", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: RunsSnapshot | null) => {
        if (!closed && data) applySnapshot(data);
      })
      .catch(() => {});

    const scheduleSync = () => {
      if (closed || refreshTimer) return;
      refreshTimer = setTimeout(() => {
        refreshTimer = null;
        if (!closed) void syncFromServer();
      }, 60);
    };

    const startPoll = () => {
      setConnMode("polling");
      if (poll) return;
      poll = setInterval(() => {
        if (!closed) void syncFromServer();
      }, 1000);
    };

    try {
      es = new EventSource("/api/ahead/delivery/stream?channels=admin:global");
      es.onopen = () => {
        if (!closed) {
          setConnMode("sse");
          if (poll) {
            clearInterval(poll);
            poll = null;
          }
        }
      };
      es.onmessage = () => {
        scheduleSync();
      };
      es.onerror = () => {
        if (!closed) startPoll();
      };
    } catch {
      startPoll();
    }

    return () => {
      closed = true;
      es?.close();
      if (poll) clearInterval(poll);
      if (refreshTimer) clearTimeout(refreshTimer);
    };
  }, [applySnapshot, syncFromServer]);

  // Announce published SYGNAL hazard warnings
  useEffect(() => {
    if (!voiceEnabled) return;
    for (const w of warnings) {
      if (w.status !== "published" || announcedIdsRef.current.has(w.warningId)) continue;
      announcedIdsRef.current.add(w.warningId);
      const distPhrase =
        w.distanceAheadMeters !== null && w.distanceAheadMeters > 200
          ? `${(w.distanceAheadMeters / 1000).toFixed(1)} kilometres ahead. `
          : "ahead. ";
      const categoryPhrase = w.hazardCategory.replaceAll("_", " ");
      speakText(`SYGNAL advisory. ${categoryPhrase} ${distPhrase} ${w.recommendedAction}`);
    }
  }, [warnings, voiceEnabled]);

  useEffect(() => {
    return () => {
      if (gpsWatchRef.current !== null && typeof navigator !== "undefined" && navigator.geolocation) {
        navigator.geolocation.clearWatch(gpsWatchRef.current);
      }
      if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
    };
  }, []);

  const performSearch = useCallback(
    async (qText: string) => {
      setSearching(true);
      setError(null);
      try {
        const refPos = liveGpsPos ?? activeSessionRef.current?.currentPosition ?? null;
        const prox = refPos ? `&lat=${refPos.lat}&lng=${refPos.lng}` : "";
        const res = await fetch(
          `/api/ahead/map/search?q=${encodeURIComponent(qText.trim())}${prox}`
        );
        const data = (await res.json()) as {
          results?: MapSearchResult[];
          warning?: string;
          providerUsed?: string;
        };
        setSuggestions(data.results ?? []);
        if (data.warning) {
          setRouteNote(data.warning);
        }
      } catch {
        setError("Destination search failed. Please retry.");
      } finally {
        setSearching(false);
      }
    },
    [liveGpsPos]
  );

  // Debounced live autocomplete as user types
  function handleQueryChange(value: string) {
    setQuery(value);
    if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
    if (value.trim().length < 2) {
      return;
    }
    searchDebounceRef.current = setTimeout(() => {
      void performSearch(value);
    }, 380);
  }

  async function handleSearch(e: React.FormEvent) {
    e.preventDefault();
    if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
    await performSearch(query);
  }

  const computeAndActivateRoute = useCallback(
    async (
      dest: MapSearchResult,
      options?: {
        originOverride?: GeoCoord;
        modeOverride?: "simulation" | "live";
        isReroute?: boolean;
      }
    ) => {
      const mode = options?.modeOverride ?? locationModeRef.current;
      const origin: GeoCoord =
        options?.originOverride ??
        (mode === "live" && liveGpsPos
          ? liveGpsPos
          : mode === "live" && activeSessionRef.current?.currentPosition
          ? activeSessionRef.current.currentPosition
          : DEFAULT_DEMO_ORIGIN);

      const isCorridorWaypoint = dest.id.startsWith("wp-");
      const preferCorridor = mode === "simulation" && isCorridorWaypoint;

      if (!options?.isReroute) {
        setSelectedDest(dest);
        setSuggestions([]);
        setQuery(dest.label);
        announcedArrivalRef.current = false;
        announcedStepRef.current.clear();
        setBusy(true);
      }
      setError(null);

      try {
        const res = await fetch(
          `/api/ahead/map/route?fromLat=${origin.lat}&fromLng=${origin.lng}&toLat=${dest.lat}&toLng=${dest.lng}&preferCorridor=${
            preferCorridor ? "true" : "false"
          }`
        );
        const data = (await res.json()) as {
          route?: MapRouteResult;
          alternatives?: MapRouteResult[];
          routeProviderUsed?: string;
          error?: string;
        };
        if (!res.ok || !data.route) {
          if (!options?.isReroute) setError(data.error ?? "Route calculation failed.");
          return;
        }
        setRouteResult(data.route);
        setAlternateRoutes(data.alternatives ?? []);
        setRouteProviderUsed(data.routeProviderUsed ?? data.route.provider);
        setRouteNote(data.route.warning ?? null);
        if (!options?.isReroute) {
          setRouteOverrideActive(true);
          setPreviewProgress(0);
        }

        const sessRes = await fetch("/api/ahead/navigation/sessions", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            label: mode === "live" ? "Live driver" : "Demo driver",
            mode,
            originLabel: mode === "live" ? "Current GPS" : "NH-XX North Approach (KM 10)",
            origin,
            destinationLabel: dest.label,
            destination: { lat: dest.lat, lng: dest.lng },
            routeProvider: data.routeProviderUsed ?? data.route.provider,
            routePath: data.route.coordinates.map(([lat, lng]) => ({ lat, lng })),
            distanceMeters: data.route.distanceMeters,
            durationSeconds: data.route.durationSeconds,
          }),
        });
        if (sessRes.ok) {
          const sData = (await sessRes.json()) as { session: DriverRouteSession };
          setActiveSession(sData.session);
          activeSessionRef.current = sData.session;
          const wRes = await fetch(
            `/api/ahead/navigation/warnings?sessionId=${encodeURIComponent(sData.session.sessionId)}`
          );
          if (wRes.ok) {
            const wData = (await wRes.json()) as { warnings: DriverRouteWarning[] };
            setWarnings(wData.warnings ?? []);
          }
        }
      } catch {
        if (!options?.isReroute) setError("Failed to compute route. Please retry.");
      } finally {
        if (!options?.isReroute) setBusy(false);
      }
    },
    [liveGpsPos]
  );

  async function handleSelectDestination(dest: MapSearchResult) {
    // If the destination is outside the NH-XX demo corridor, switch automatically to street routing
    const isCorridorWaypoint = dest.id.startsWith("wp-");
    const targetMode = isCorridorWaypoint ? locationMode : "live";
    if (!isCorridorWaypoint && locationMode !== "live") {
      setLocationMode("live");
      locationModeRef.current = "live";
      setGpsStatus("Switched to Live street route (tap Use Live GPS for your real location).");
    }
    await computeAndActivateRoute(dest, {
      modeOverride: targetMode,
      originOverride:
        targetMode === "live" && liveGpsPos
          ? liveGpsPos
          : !isCorridorWaypoint
          ? liveGpsPos ?? DEFAULT_DEMO_ORIGIN
          : DEFAULT_DEMO_ORIGIN,
    });
  }

  const handleMapPickDestination = useCallback(
    (coord: GeoCoord) => {
      const picked: MapSearchResult = {
        id: `pin-${Date.now()}`,
        label: `Pinned (${coord.lat.toFixed(4)}, ${coord.lng.toFixed(4)})`,
        sublabel: "Custom map destination",
        lat: coord.lat,
        lng: coord.lng,
        provider: "nominatim_osm",
      };
      const targetMode = liveGpsPos ? "live" : locationModeRef.current;
      void computeAndActivateRoute(picked, {
        modeOverride: targetMode,
        originOverride: liveGpsPos ?? DEFAULT_DEMO_ORIGIN,
      });
    },
    [computeAndActivateRoute, liveGpsPos]
  );

  const triggerReroute = useCallback(
    async (coord: GeoCoord) => {
      const dest = selectedDestRef.current;
      if (!dest || reroutingRef.current) return;
      const now = Date.now();
      if (now - lastRerouteMsRef.current < REROUTE_COOLDOWN_MS) return;

      lastRerouteMsRef.current = now;
      reroutingRef.current = true;
      setIsRerouting(true);
      if (voiceEnabledRef.current) speakText("Off route. Rerouting.");
      try {
        await computeAndActivateRoute(dest, {
          originOverride: coord,
          modeOverride: "live",
          isReroute: true,
        });
      } finally {
        reroutingRef.current = false;
        setIsRerouting(false);
      }
    },
    [computeAndActivateRoute]
  );

  function startLiveGps() {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setGpsStatus("Browser geolocation is unavailable on this device.");
      return;
    }
    if (gpsWatchRef.current !== null) {
      navigator.geolocation.clearWatch(gpsWatchRef.current);
    }
    setLocationMode("live");
    locationModeRef.current = "live";
    setGpsStatus("Requesting browser location permission...");

    let firstFix = true;
    gpsWatchRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        const coord: GeoCoord = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        setLiveGpsPos(coord);
        setLiveGpsHeading(
          typeof pos.coords.heading === "number" && Number.isFinite(pos.coords.heading)
            ? pos.coords.heading
            : null
        );
        setLiveGpsSpeedMps(
          typeof pos.coords.speed === "number" && Number.isFinite(pos.coords.speed)
            ? pos.coords.speed
            : null
        );
        setLiveGpsAccuracy(
          typeof pos.coords.accuracy === "number" ? Math.round(pos.coords.accuracy) : null
        );
        setGpsStatus(`Live GPS active (±${Math.round(pos.coords.accuracy)} m)`);

        // On first GPS fix when a destination is already picked, re-route from real GPS origin
        if (firstFix) {
          firstFix = false;
          if (selectedDestRef.current && !selectedDestRef.current.id.startsWith("wp-")) {
            void computeAndActivateRoute(selectedDestRef.current, {
              originOverride: coord,
              modeOverride: "live",
              isReroute: true,
            });
          }
        }

        // Check off-route rerouting during active live navigation
        const activeRoute = routeResultRef.current;
        if (
          isNavigatingRef.current &&
          activeRoute &&
          activeRoute.coordinates.length >= 2 &&
          selectedDestRef.current
        ) {
          const pathCoords = activeRoute.coordinates.map(([lat, lng]) => ({ lat, lng }));
          const match = closestPointOnPolyline(pathCoords, coord);
          if (match.crossTrackMeters > OFF_ROUTE_THRESHOLD_METERS) {
            void triggerReroute(coord);
          }
        }

        // Always send latest GPS fix to the active session (uses ref — no stale closure!)
        const currentSession = activeSessionRef.current;
        if (currentSession?.sessionId) {
          void fetch(
            `/api/ahead/navigation/sessions/${encodeURIComponent(currentSession.sessionId)}`,
            {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                position: coord,
                headingDeg:
                  typeof pos.coords.heading === "number" && Number.isFinite(pos.coords.heading)
                    ? pos.coords.heading
                    : 0,
              }),
            }
          )
            .then(async (r) => {
              if (r.ok) {
                const d = (await r.json()) as {
                  session: DriverRouteSession;
                  warnings: DriverRouteWarning[];
                };
                setActiveSession(d.session);
                activeSessionRef.current = d.session;
                setWarnings(d.warnings ?? []);
              }
            })
            .catch(() => {});
        }
      },
      (err) => {
        setGpsStatus(
          err.code === 1
            ? "Location permission denied. You can still preview routes or run Simulation mode."
            : "Location unavailable. Simulation mode remains ready."
        );
      },
      { enableHighAccuracy: true, maximumAge: 3000, timeout: 12000 }
    );
  }

  function stopLiveGps() {
    if (gpsWatchRef.current !== null && typeof navigator !== "undefined" && navigator.geolocation) {
      navigator.geolocation.clearWatch(gpsWatchRef.current);
      gpsWatchRef.current = null;
    }
    setLiveGpsPos(null);
    setLiveGpsHeading(null);
    setLiveGpsSpeedMps(null);
    setLiveGpsAccuracy(null);
    setGpsStatus("Live GPS stopped.");
    setLocationMode("simulation");
    locationModeRef.current = "simulation";
    setIsNavigating(false);
  }

  function handleStartNavigation() {
    if (!routeResult) return;
    setIsNavigating(true);
    announcedArrivalRef.current = false;
    announcedStepRef.current.clear();

    if (locationMode === "live" && gpsWatchRef.current === null) {
      startLiveGps();
    }
    const firstStep = routeResult.steps?.[0];
    if (voiceEnabled && firstStep) {
      speakText(`Starting navigation to ${selectedDest?.label ?? "your destination"}. ${firstStep.instruction}`);
    }
  }

  function handleStopNavigation() {
    setIsNavigating(false);
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
  }

  function handleClearRoute() {
    setSelectedDest(null);
    setRouteResult(null);
    setAlternateRoutes([]);
    setRouteProviderUsed(null);
    setRouteNote(null);
    setLiveWeather(null);
    setWeatherError(null);
    setDismissedWeatherKey(null);
    setSafeStopsData(null);
    setShowSafeStopsPanel(false);
    setRouteOverrideActive(false);
    setPreviewProgress(0);
    setQuery("");
    setSuggestions([]);
    setIsNavigating(false);
    announcedArrivalRef.current = false;
    setShowStepsList(false);
    announcedStepRef.current.clear();
    if (locationMode === "live") {
      setActiveSession(null);
      setWarnings([]);
    }
  }

  async function handleRunDemo() {
    setBusy(true);
    setError(null);
    setLocationMode("simulation");
    locationModeRef.current = "simulation";
    announcedIdsRef.current.clear();
    announcedStepRef.current.clear();
    announcedArrivalRef.current = false;
    setRouteResult(null);
    setAlternateRoutes([]);
    setSelectedDest(null);
    setRouteOverrideActive(false);
    setPreviewProgress(0);
    try {
      const res = await fetch("/api/ahead/demo/runs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          scenarioId: selectedScenarioId,
          speed: simSpeed,
          idempotencyKey: `driver-${selectedScenarioId}-${Date.now()}`,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(data.error ?? `Failed to start simulation (HTTP ${res.status}).`);
        return;
      }
      await syncFromServer();
    } catch {
      setError("Network error while starting simulation. Please retry.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSpeedChange(next: 1 | 2 | 4) {
    setSimSpeed(next);
    if (!activeRun) return;
    try {
      await fetch(
        `/api/ahead/demo/runs/${encodeURIComponent(activeRun.simulationRunId)}/speed`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ speed: next }),
        }
      );
    } catch {
      // keep local selection
    }
  }

  async function handleSimControl(action: "pause" | "resume" | "stop" | "reset") {
    if (!activeRun) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/ahead/demo/runs/${encodeURIComponent(activeRun.simulationRunId)}/${action}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ scenarioId: selectedScenarioId }),
        }
      );
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setError(data.error ?? `Action "${action}" failed.`);
        return;
      }
      if (action === "reset") {
        announcedIdsRef.current.clear();
        announcedStepRef.current.clear();
        announcedArrivalRef.current = false;
        setRouteOverrideActive(false);
        setPreviewProgress(0);
      }
      await syncFromServer();
    } catch {
      setError(`Could not reach server to ${action} simulation. Please retry.`);
    } finally {
      setBusy(false);
    }
  }

  async function handleAcknowledge(warningId: string) {
    try {
      await fetch("/api/ahead/navigation/warnings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ warningId }),
      });
      await syncFromServer();
    } catch {
      setError("Could not acknowledge warning. Please retry.");
    }
  }

  const displayedRoutePath: GeoCoord[] = useMemo(() => {
    if (routeOverrideActive && routeResult?.coordinates?.length) {
      return routeResult.coordinates.map(([lat, lng]) => ({ lat, lng }));
    }
    if (locationMode === "simulation" && activeSession?.routePath?.length) {
      return activeSession.routePath;
    }
    if (routeResult?.coordinates?.length) {
      return routeResult.coordinates.map(([lat, lng]) => ({ lat, lng }));
    }
    return [];
  }, [routeOverrideActive, routeResult, locationMode, activeSession]);

  // Animate a smooth preview cursor along a chosen safe-stop / alternate / non-GPS route
  const usePreviewCursor = Boolean(
    routeOverrideActive && !liveGpsPos && displayedRoutePath.length >= 2
  );
  useEffect(() => {
    if (!usePreviewCursor || !isNavigating) return;
    const stepMs = 450;
    const tick = setInterval(() => {
      setPreviewProgress((prev) => (prev >= 1 ? 1 : Math.min(1, prev + 0.02)));
    }, stepMs);
    return () => clearInterval(tick);
  }, [usePreviewCursor, isNavigating]);

  const previewSample = useMemo(
    () => (usePreviewCursor ? samplePolylineAtFraction(displayedRoutePath, previewProgress) : null),
    [usePreviewCursor, displayedRoutePath, previewProgress]
  );

  const targetVehiclePos: GeoCoord | null = useMemo(() => {
    if (locationMode === "live" && liveGpsPos) return liveGpsPos;
    if (previewSample) return previewSample.position;
    return activeSession?.currentPosition ?? activeRun?.currentPosition ?? null;
  }, [locationMode, liveGpsPos, previewSample, activeSession, activeRun]);

  // Smooth 60fps client-side glide between simulation server updates
  const [smoothedPos, setSmoothedPos] = useState<GeoCoord | null>(null);
  const smoothPosRef = useRef<GeoCoord | null>(null);
  const targetPosRef = useRef<GeoCoord | null>(null);

  useEffect(() => {
    targetPosRef.current = targetVehiclePos;
    if (!targetVehiclePos) {
      smoothPosRef.current = null;
      return;
    }
    if (!smoothPosRef.current || (locationMode === "live" && liveGpsPos)) {
      smoothPosRef.current = targetVehiclePos;
      return;
    }
  }, [targetVehiclePos, locationMode, liveGpsPos]);

  useEffect(() => {
    if (locationMode !== "simulation" || activeRun?.status !== "running" || previewSample) {
      return;
    }
    let rafId = 0;
    const step = () => {
      const target = targetPosRef.current;
      const cur = smoothPosRef.current;
      if (target && cur) {
        const dLat = target.lat - cur.lat;
        const dLng = target.lng - cur.lng;
        if (Math.abs(dLat) > 0.000002 || Math.abs(dLng) > 0.000002) {
          const next: GeoCoord = {
            lat: cur.lat + dLat * 0.24,
            lng: cur.lng + dLng * 0.24,
          };
          smoothPosRef.current = next;
          setSmoothedPos(next);
        }
      } else if (target) {
        smoothPosRef.current = target;
        setSmoothedPos(target);
      }
      rafId = requestAnimationFrame(step);
    };
    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [locationMode, activeRun?.status, previewSample]);

  const vehiclePos: GeoCoord | null =
    locationMode === "simulation" && activeRun?.status === "running" && !previewSample && smoothedPos
      ? smoothedPos
      : targetVehiclePos;

  const vehicleHeading =
    (locationMode === "live" && liveGpsHeading !== null ? liveGpsHeading : null) ??
    previewSample?.headingDeg ??
    activeSession?.currentHeadingDeg ??
    activeRun?.currentHeadingDeg ??
    145;

  const destCoord = useMemo<GeoCoord | null>(
    () =>
      selectedDest
        ? { lat: selectedDest.lat, lng: selectedDest.lng }
        : activeSession?.destination ?? null,
    [activeSession, selectedDest]
  );

  const destLabel = selectedDest?.label ?? activeSession?.destinationLabel ?? undefined;
  const routeSteps: RouteStep[] = useMemo(() => routeResult?.steps ?? [], [routeResult]);

  // Fetch live Open-Meteo weather checkpoints along the active route (or live GPS point)
  const fetchLiveRouteWeather = useCallback(async () => {
    const pts: Array<{ lat: number; lng: number; label: string; distanceAheadMeters: number }> = [];
    if (displayedRoutePath.length >= 2) {
      const start = displayedRoutePath[0];
      const end = displayedRoutePath[displayedRoutePath.length - 1];
      const totalM = routeResult?.distanceMeters ?? haversineMeters(start, end);
      pts.push({
        lat: start.lat,
        lng: start.lng,
        label: locationMode === "live" ? "Current area" : "Route start",
        distanceAheadMeters: 0,
      });
      if (totalM > 1500 && displayedRoutePath.length > 2) {
        const mid = displayedRoutePath[Math.floor(displayedRoutePath.length / 2)];
        pts.push({
          lat: mid.lat,
          lng: mid.lng,
          label: "Mid-route",
          distanceAheadMeters: Math.round(totalM / 2),
        });
      }
      if (haversineMeters(start, end) > 400 || pts.length === 1) {
        pts.push({
          lat: end.lat,
          lng: end.lng,
          label: destLabel ?? "Destination",
          distanceAheadMeters: Math.round(totalM),
        });
      }
    } else if (vehiclePos) {
      pts.push({
        lat: vehiclePos.lat,
        lng: vehiclePos.lng,
        label: locationMode === "live" ? "Current GPS" : "Corridor position",
        distanceAheadMeters: 0,
      });
    } else {
      return;
    }

    setWeatherLoading(true);
    setWeatherError(null);
    try {
      const res = await fetch("/api/ahead/weather/route", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ points: pts }),
      });
      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as { error?: string };
        setWeatherError(errData.error ?? "Live weather check unavailable.");
        return;
      }
      const data = (await res.json()) as RouteWeatherSummary;
      setLiveWeather(data);
    } catch {
      setWeatherError("Could not reach Open-Meteo live weather.");
    } finally {
      setWeatherLoading(false);
    }
  }, [displayedRoutePath, routeResult?.distanceMeters, vehiclePos, locationMode, destLabel]);

  // Auto-check weather when route changes (keyed by endpoints so GPS ticks don't spam API)
  const routeWeatherKey =
    displayedRoutePath.length >= 2
      ? `${displayedRoutePath[0].lat.toFixed(2)},${displayedRoutePath[0].lng.toFixed(2)}->${displayedRoutePath[
          displayedRoutePath.length - 1
        ].lat.toFixed(2)},${displayedRoutePath[displayedRoutePath.length - 1].lng.toFixed(2)}`
      : locationMode === "live" && liveGpsPos
      ? `gps:${liveGpsPos.lat.toFixed(2)},${liveGpsPos.lng.toFixed(2)}`
      : "";

  useEffect(() => {
    if (!routeWeatherKey) return;
    const initTimer = setTimeout(() => {
      void fetchLiveRouteWeather();
    }, 0);
    if (!isNavigating) {
      return () => clearTimeout(initTimer);
    }
    const id = setInterval(() => {
      void fetchLiveRouteWeather();
    }, 180_000); // Re-check every 3 minutes while actively navigating
    return () => {
      clearTimeout(initTimer);
      clearInterval(id);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routeWeatherKey, isNavigating]);

  const activeWeatherAlert: RouteWeatherCheckpoint | null =
    liveWeather?.hasActiveAlert ? liveWeather.worstCheckpoint : null;
  const activeWeatherAlertKey = activeWeatherAlert
    ? `${activeWeatherAlert.severity}:${activeWeatherAlert.label}:${activeWeatherAlert.visibilityMeters ?? ""}:${activeWeatherAlert.weatherCode ?? ""}`
    : null;
  const showWeatherBanner = Boolean(
    activeWeatherAlert && activeWeatherAlertKey && dismissedWeatherKey !== activeWeatherAlertKey
  );

  // Voice announcement for live fog / low-visibility / storm alerts on active route
  useEffect(() => {
    if (!voiceEnabled || !activeWeatherAlert || !activeWeatherAlertKey) return;
    if (announcedWeatherRef.current.has(activeWeatherAlertKey)) return;
    announcedWeatherRef.current.add(activeWeatherAlertKey);
    speakText(
      `Live weather alert. ${activeWeatherAlert.headline ?? activeWeatherAlert.conditionLabel}. ${
        activeWeatherAlert.recommendedAction ?? ""
      }`
    );
  }, [voiceEnabled, activeWeatherAlert, activeWeatherAlertKey]);

  // Real-time turn-by-turn guidance tracking
  const guidance = useMemo(() => {
    if (displayedRoutePath.length < 2) {
      return {
        remainingMeters: null as number | null,
        remainingSeconds: null as number | null,
        currentStepIdx: 0,
        currentStep: null as RouteStep | null,
        nextStep: null as RouteStep | null,
        distanceToNextStepM: null as number | null,
        arrived: false,
      };
    }

    const totalM = routeResult?.distanceMeters ?? 0;
    const totalS = routeResult?.durationSeconds ?? 0;

    let remainingM = totalM > 0 ? totalM : null;
    if (vehiclePos) {
      const poly = closestPointOnPolyline(displayedRoutePath, vehiclePos);
      remainingM = poly.remainingMeters;
    }

    const arrived =
      vehiclePos && destCoord ? haversineMeters(vehiclePos, destCoord) <= ARRIVAL_THRESHOLD_METERS : false;

    let remainingS: number | null = null;
    if (remainingM !== null) {
      const avgMps =
        locationMode === "live" && liveGpsSpeedMps && liveGpsSpeedMps > 2.5
          ? liveGpsSpeedMps
          : totalM > 0 && totalS > 0
          ? totalM / totalS
          : 65 / 3.6;
      remainingS = Math.max(0, remainingM / avgMps);
    }

    let currentStepIdx = 0;
    let distanceToNextStepM: number | null = null;

    if (routeSteps.length > 0 && vehiclePos) {
      // Find the closest upcoming maneuver step to the vehicle
      let bestIdx = 0;
      let bestDist = Infinity;
      for (let i = 0; i < routeSteps.length; i += 1) {
        const s = routeSteps[i];
        const d = haversineMeters(vehiclePos, { lat: s.location[0], lng: s.location[1] });
        if (d < bestDist) {
          bestDist = d;
          bestIdx = i;
        }
      }
      // Show the next maneuver after the current closest step when moving past it
      currentStepIdx =
        bestIdx + 1 < routeSteps.length && bestDist < 80 ? bestIdx + 1 : bestIdx;
      const targetStep = routeSteps[Math.min(currentStepIdx + 1, routeSteps.length - 1)] ?? routeSteps[currentStepIdx];
      distanceToNextStepM = haversineMeters(vehiclePos, {
        lat: targetStep.location[0],
        lng: targetStep.location[1],
      });
    }

    const currentStep = routeSteps[currentStepIdx] ?? null;
    const nextStep = routeSteps[currentStepIdx + 1] ?? null;

    return {
      remainingMeters: remainingM,
      remainingSeconds: remainingS,
      currentStepIdx,
      currentStep,
      nextStep,
      distanceToNextStepM,
      arrived,
    };
  }, [
    displayedRoutePath,
    routeResult,
    vehiclePos,
    destCoord,
    routeSteps,
    locationMode,
    liveGpsSpeedMps,
  ]);

  // Speak turn-by-turn steps & arrival during active navigation
  useEffect(() => {
    if (!isNavigating) return;

    if (guidance.arrived) {
      if (!announcedArrivalRef.current) {
        announcedArrivalRef.current = true;
        if (voiceEnabled) {
          speakText(`You have arrived at ${destLabel ?? "your destination"}.`);
        }
      }
      return;
    }

    if (!voiceEnabled || !guidance.currentStep) return;
    const key = `step-${guidance.currentStep.index}-${guidance.currentStep.instruction}`;
    if (announcedStepRef.current.has(key)) return;
    announcedStepRef.current.add(key);

    const distLead =
      guidance.distanceToNextStepM && guidance.distanceToNextStepM > 80
        ? `In ${formatDistance(guidance.distanceToNextStepM)}, `
        : "";
    speakText(`${distLead}${guidance.currentStep.instruction}`);
  }, [isNavigating, guidance.arrived, guidance.currentStep, guidance.distanceToNextStepM, voiceEnabled, destLabel]);

  const navStats = useMemo(() => {
    const segs = activeSession?.matchedSegments ?? [];
    const currentSegId = activeRun?.currentSegmentId ?? activeSession?.currentSegmentId ?? null;
    const currentIdx = segs.findIndex((s) => s.segmentId === currentSegId);
    const currentSeg = currentIdx >= 0 ? segs[currentIdx] : segs[0] ?? null;
    const nextSeg = currentIdx >= 0 && currentIdx + 1 < segs.length ? segs[currentIdx + 1] : null;
    const progressPct =
      activeRun && activeRun.durationSeconds > 0
        ? Math.min(100, Math.round((activeRun.simulationTimeSeconds / activeRun.durationSeconds) * 100))
        : routeResult?.distanceMeters && guidance.remainingMeters !== null
        ? Math.max(0, Math.min(100, Math.round((1 - guidance.remainingMeters / routeResult.distanceMeters) * 100)))
        : 0;
    return { currentSeg, nextSeg, progressPct };
  }, [activeSession, activeRun, routeResult, guidance.remainingMeters]);

  const handleSelectAlternateRoute = useCallback(
    (altIdx: number) => {
      const chosen = alternateRoutes[altIdx];
      if (!chosen || !routeResult) return;
      const nextAlts = [routeResult, ...alternateRoutes.filter((_, i) => i !== altIdx)];
      setRouteResult(chosen);
      setAlternateRoutes(nextAlts);
      setRouteOverrideActive(true);
      setPreviewProgress(0);
      setRouteNote(chosen.warning ?? "Switched to alternate route.");
      announcedStepRef.current.clear();
      announcedArrivalRef.current = false;
      if (voiceEnabled) {
        speakText("Switched to alternate route.");
      }
    },
    [alternateRoutes, routeResult, voiceEnabled]
  );

  const handleRouteToSafeStop = useCallback(
    (stop: SafeStop) => {
      const stopDest: MapSearchResult = {
        id: stop.isSimulated ? `wp-${stop.id}` : stop.id,
        label: stop.name,
        sublabel: `${stop.category.replaceAll("_", " ")} · Safe pull-over stop`,
        lat: stop.lat,
        lng: stop.lng,
        provider: "nominatim_osm",
      };
      const origin = vehiclePos ?? DEFAULT_DEMO_ORIGIN;
      setRouteOverrideActive(true);
      setPreviewProgress(0);
      void computeAndActivateRoute(stopDest, {
        originOverride: origin,
        modeOverride: stop.isSimulated ? "simulation" : "live",
      });
    },
    [vehiclePos, computeAndActivateRoute]
  );

  const fetchSafeStops = useCallback(
    async (coord: GeoCoord, forceDemo?: boolean) => {
      const useDemo = forceDemo ?? locationMode === "simulation";
      setSafeStopsLoading(true);
      try {
        const res = await fetch(
          `/api/ahead/safety/stops?lat=${coord.lat}&lng=${coord.lng}&demo=${useDemo ? "true" : "false"}`,
          { cache: "no-store" }
        );
        if (!res.ok) return;
        const data = (await res.json()) as SafeStopsResponse;
        setSafeStopsData(data);
        setShowSafeStopsPanel(true);
      } catch {
        // leave previous stops untouched on transient failure
      } finally {
        setSafeStopsLoading(false);
      }
    },
    [locationMode]
  );

  // an accident from the detector takes over the map, unless a simulation is running or real GPS is on
  const accident = useRoadAccident(
    locationMode === "simulation" && activeRun?.status !== "running" && activeRun?.status !== "paused"
  );
  useEffect(() => {
    if (!voiceEnabled || !accident || announcedIdsRef.current.has(accident.warning.warningId)) return;
    announcedIdsRef.current.add(accident.warning.warningId);
    speakText(`${accident.warning.headline}. ${accident.warning.recommendedAction}`);
  }, [voiceEnabled, accident]);

  const activeWarnings = useMemo(
    () =>
      (accident ? (accident.cleared ? [] : [accident.warning]) : warnings)
        .filter((w) => w.status === "published")
        .sort((a, b) => (a.distanceAheadMeters ?? 999999) - (b.distanceAheadMeters ?? 999999)),
    [accident, warnings]
  );
  const pastWarnings = useMemo(
    () => warnings.filter((w) => w.status === "expired" || w.status === "resolved"),
    [warnings]
  );
  const filteredHazards = useMemo(() => hazards.filter((h) => Boolean(h.rejectionReason)), [hazards]);

  // Auto-load safe pull-over stops whenever a live weather alert OR sim fog/cluster warning is active
  const shouldSuggestSafeStops = !accident && Boolean(
    activeWeatherAlert ||
      activeWarnings.some((w) =>
        ["fog_advisory", "possible_queue", "potential_cluster", "confirmed_incident"].includes(
          w.hazardCategory
        )
      )
  );
  const safeStopTriggerKey =
    shouldSuggestSafeStops && vehiclePos
      ? `${locationMode}:${vehiclePos.lat.toFixed(2)},${vehiclePos.lng.toFixed(2)}:${activeWeatherAlert ? "wx" : "sim"}`
      : "";

  useEffect(() => {
    if (!safeStopTriggerKey || !vehiclePos) return;
    const t = setTimeout(() => {
      void fetchSafeStops(vehiclePos, !activeWeatherAlert && locationMode === "simulation");
    }, 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [safeStopTriggerKey]);

  const isSimulated = locationMode === "simulation";
  const isRunning = activeRun?.status === "running";
  const isPaused = activeRun?.status === "paused";
  const showNavBanner = Boolean(isNavigating || guidance.currentStep || activeSession || activeRun);
  const speedKmh =
    locationMode === "live" && liveGpsSpeedMps !== null
      ? Math.max(0, Math.round(liveGpsSpeedMps * 3.6))
      : null;

  return (
    <div className="sygnal-cockpit min-h-screen bg-[#060607] text-[#f4f4f5] flex flex-col">
      {/* Editorial Top Bar — exact match to SYGNAL Hero */}
      <header className="sticky top-0 z-30 border-b border-[#15120f]/10 bg-[#f7f5f1]/95 backdrop-blur px-4 md:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link href="/" className="flex items-center gap-2 text-lg font-bold tracking-wide text-[#15120f]">
            <span className="h-2.5 w-2.5 rounded-full bg-[#e10600]" aria-hidden="true" />
            <span>SYGNAL</span>
            <span className="text-xs font-normal tracking-normal text-[#6b645c]">/ Driver</span>
          </Link>
          <span
            className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
              isSimulated ? "bg-[#15120f] text-white" : "bg-[#e10600] text-white"
            }`}
          >
            {isSimulated ? "SIMULATION" : "LIVE GPS"}
          </span>
          {isRerouting && (
            <span className="rounded-full bg-[#e10600] px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white animate-pulse">
              Rerouting...
            </span>
          )}
          <span className="hidden sm:inline-flex items-center gap-1.5 text-[11px] font-medium text-[#6b645c]">
            <span
              className={`h-2 w-2 rounded-full ${
                connMode === "sse" ? "bg-[#e10600]" : "bg-[#9c948b]"
              }`}
            />
            {connMode === "sse" ? "Live SSE" : "Polling Sync"}
          </span>
        </div>

        <nav className="flex flex-wrap items-center gap-2 text-xs font-medium">
          <button
            type="button"
            onClick={() => setVoiceEnabled((v) => !v)}
            className={`rounded-full border px-3.5 py-1.5 transition ${
              voiceEnabled
                ? "border-[#e10600] bg-[#e10600] text-white"
                : "border-[#15120f]/20 bg-white text-[#15120f] hover:border-[#15120f]"
            }`}
          >
            {voiceEnabled ? "Voice ON" : "Voice Alerts"}
          </button>
          <button
            type="button"
            onClick={() => setShowTrace((v) => !v)}
            className={`rounded-full border px-3.5 py-1.5 transition ${
              showTrace
                ? "border-[#15120f] bg-[#15120f] text-white"
                : "border-[#15120f]/20 bg-white text-[#15120f] hover:border-[#15120f]"
            }`}
          >
            How AHEAD Works
          </button>
          <Link
            href="/dashboard/demo"
            className="rounded-full border border-[#15120f]/20 bg-white px-3.5 py-1.5 text-[#15120f] hover:border-[#15120f] transition"
          >
            Control Room
          </Link>
          <Link href="/" className="px-2 py-1.5 text-[#6b645c] hover:text-[#15120f] transition">
            Landing
          </Link>
        </nav>
      </header>

      {/* Main Workspace */}
      <main className="flex-1 p-3 md:p-5 max-w-[1600px] w-full mx-auto space-y-5">
        {error && (
          <div
            role="alert"
            className="rounded-xl border border-[#e10600]/40 bg-[#fff5f5] px-4 py-2.5 text-xs font-medium text-[#a30500] flex items-center justify-between"
          >
            <span>{error}</span>
            <button
              type="button"
              onClick={() => setError(null)}
              className="font-bold underline ml-4"
            >
              Dismiss
            </button>
          </div>
        )}

        <div className="grid gap-4 lg:grid-cols-12 items-stretch">
          {/* Primary Real Navigation Map Workspace */}
          <div className="lg:col-span-8 relative flex flex-col lg:h-[calc(100vh-108px)] min-h-[560px]">
            {mapView === "real" ? (
              <DriverLiveMap
                zones={initialZones}
                segments={initialSegments}
                cameras={initialCameras}
                hazards={accident ? (accident.cleared ? [] : [accident.hazard]) : hazards}
                warnings={accident ? (accident.cleared ? [] : [accident.warning]) : warnings}
                routePath={accident?.path ?? displayedRoutePath}
                alternateRoutes={accident ? NO_ROUTES : alternateRoutes}
                safeStops={accident ? accident.stops : showSafeStopsPanel ? safeStopsData?.stops ?? [] : []}
                weatherChip={accident ? null : liveWeather?.worstCheckpoint ?? null}
                vehiclePosition={accident?.vehicle ?? vehiclePos}
                vehicleHeadingDeg={accident?.headingDeg ?? vehicleHeading}
                vehicleLabel={
                  activeRun
                    ? `${activeRun.currentSegmentId ?? "NH-XX"} · ${activeRun.currentDirection ?? "SB"}`
                    : liveGpsPos
                    ? `Live GPS${speedKmh !== null ? ` · ${speedKmh} km/h` : ""}`
                    : undefined
                }
                gpsAccuracyMeters={liveGpsAccuracy}
                origin={accident?.path[0] ?? displayedRoutePath[0] ?? null}
                destination={accident ? null : destCoord}
                destinationLabel={destLabel}
                isSimulated={isSimulated}
                isNavigating={isNavigating || isRunning}
                onSelectAlternateRoute={handleSelectAlternateRoute}
                onSelectSafeStop={handleRouteToSafeStop}
                onPickDestination={handleMapPickDestination}
                onSwitchToSchematic={() => setMapView("schematic")}
              />
            ) : (
              <div className="relative flex flex-col flex-1 h-full">
                <CorridorVectorMap
                  zones={initialZones}
                  segments={initialSegments}
                  cameras={initialCameras}
                  hazards={accident ? (accident.cleared ? [] : [accident.hazard]) : hazards}
                  warnings={accident ? (accident.cleared ? [] : [accident.warning]) : warnings}
                  routePath={accident?.path ?? displayedRoutePath}
                  vehiclePosition={accident?.vehicle ?? vehiclePos}
                  vehicleHeadingDeg={accident?.headingDeg ?? vehicleHeading}
                  vehicleLabel={
                    activeRun
                      ? `${activeRun.currentSegmentId ?? "NH-XX"} · ${activeRun.currentDirection ?? "SB"}`
                      : undefined
                  }
                  destination={accident ? null : destCoord}
                  destinationLabel={destLabel}
                  isSimulated={isSimulated}
                  editorialTheme
                  fullHeight
                />
                <button
                  type="button"
                  onClick={() => setMapView("real")}
                  className="absolute right-3 top-14 z-20 rounded-md border border-[#e10600]/60 bg-[#0e0e12] px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider text-white shadow-lg transition hover:bg-[#e10600]"
                >
                  Open Street Map
                </button>
              </div>
            )}

            {/* Floating Google-Maps-Style Turn-by-Turn Navigation Banner */}
            {accident && (
              <div role="alert" className="pointer-events-none absolute top-14 left-3 z-[460] max-w-[min(24rem,calc(100%-6.5rem))] rounded-2xl border border-white/10 bg-[#15120f] p-4 text-white shadow-[0_18px_40px_rgba(21,18,15,0.3)]">
                <p className="text-[11px] font-bold uppercase tracking-widest text-[#ff5954]">
                  {accident.cleared ? "Road clear" : accident.stopped ? "Stopped safely" : `Accident ${formatDistance(accident.distanceM)} ahead`}
                </p>
                <p className="mt-1 text-base font-bold leading-snug">
                  {accident.cleared ? "You can drive on." : accident.stopped ? accident.stoppedAt : accident.warning.recommendedAction}
                </p>
                <p className="mt-1 text-xs text-white/75">
                  {accident.cleared ? "The control room has marked the road cleared." : accident.warning.message}
                </p>
                {accident.patrol && <p className="mt-1 text-xs font-bold text-[#ff8b86]">A patrol is on the way.</p>}
              </div>
            )}
            {!accident && showNavBanner && (
              <div className="sygnal-nav-hud pointer-events-none absolute top-14 left-3 z-[460] max-w-[min(22rem,calc(100%-6.5rem))] rounded-2xl bg-[#15120f] p-3.5 text-[#f7f5f1] shadow-[0_18px_40px_rgba(21,18,15,0.3)] border border-white/10">
                <div className="flex items-start gap-3">
                  <div className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#e10600] text-white">
                    {guidance.arrived || activeRun?.status === "completed" ? (
                      <TurnArrowIcon type="arrive" modifier={null} />
                    ) : guidance.currentStep ? (
                      <TurnArrowIcon
                        type={guidance.currentStep.maneuverType}
                        modifier={guidance.currentStep.modifier}
                      />
                    ) : (
                      <TurnArrowIcon type="continue" modifier="straight" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2 text-[10px] font-bold uppercase tracking-widest">
                      <span className="text-[#ff5954]">
                        {guidance.arrived || activeRun?.status === "completed"
                          ? "ARRIVED"
                          : guidance.distanceToNextStepM !== null
                          ? `In ${formatDistance(guidance.distanceToNextStepM)}`
                          : navStats.currentSeg?.direction ?? activeRun?.currentDirection ?? "ON ROUTE"}
                      </span>
                      {speedKmh !== null && (
                        <span className="font-mono text-white/80">{speedKmh} km/h</span>
                      )}
                    </div>
                    <p className="mt-1 text-sm font-bold leading-snug text-white">
                      {guidance.arrived || activeRun?.status === "completed"
                        ? "You have arrived at your destination"
                        : guidance.currentStep
                        ? guidance.currentStep.instruction
                        : navStats.nextSeg
                        ? `Proceed toward ${navStats.nextSeg.segmentName}`
                        : `Continue on ${navStats.currentSeg?.segmentName ?? "your route"}`}
                    </p>
                    {guidance.nextStep && !guidance.arrived && (
                      <p className="mt-1 text-[10px] text-white/65 truncate">
                        Then: {guidance.nextStep.instruction}
                      </p>
                    )}
                  </div>
                </div>

                {/* Live ETA / Distance / Arrival footer */}
                <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-white/10 pt-2 text-[10px] font-mono text-white/80">
                  <span>{formatDistance(guidance.remainingMeters)}</span>
                  <span>{formatDuration(guidance.remainingSeconds)}</span>
                  <span>ETA {formatArrivalClock(guidance.remainingSeconds)}</span>
                </div>

                {(activeRun || routeResult) && (
                  <div className="mt-2 h-1 w-full overflow-hidden rounded-full bg-white/15">
                    <div
                      className="h-full rounded-full bg-[#e10600] transition-all duration-500"
                      style={{ width: `${navStats.progressPct}%` }}
                    />
                  </div>
                )}
              </div>
            )}

            {/* Floating Live Weather Fog/Visibility In-App Alert Toast */}
            {showWeatherBanner && activeWeatherAlert && (
              <div
                role="alert"
                aria-live="assertive"
                className="absolute bottom-28 sm:bottom-16 left-3 right-3 sm:right-auto sm:max-w-sm z-[470] rounded-2xl border border-[#e10600] bg-[#15120f] p-3.5 text-white shadow-[0_18px_40px_rgba(225,6,0,0.3)]"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-widest text-[#ff5954]">
                      {activeWeatherAlert.fogDetected ? "LIVE FOG ALERT" : "LIVE WEATHER ALERT"}
                      {activeWeatherAlert.distanceAheadMeters > 100
                        ? ` · ${formatDistance(activeWeatherAlert.distanceAheadMeters)} ahead`
                        : " · Now"}
                    </p>
                    <p className="mt-1 text-xs font-bold leading-snug">
                      {activeWeatherAlert.headline}
                    </p>
                    {activeWeatherAlert.recommendedAction && (
                      <p className="mt-1 text-[11px] text-white/75 leading-snug">
                        {activeWeatherAlert.recommendedAction}
                      </p>
                    )}
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {vehiclePos && (
                        <button
                          type="button"
                          onClick={() => void fetchSafeStops(vehiclePos, false)}
                          className="rounded-full bg-[#e10600] px-2.5 py-1 text-[10px] font-bold text-white hover:bg-[#a30500]"
                        >
                          Safe Stops Nearby
                        </button>
                      )}
                      {alternateRoutes.length > 0 && (
                        <button
                          type="button"
                          onClick={() => handleSelectAlternateRoute(0)}
                          className="rounded-full bg-white/15 px-2.5 py-1 text-[10px] font-bold text-white hover:bg-white/25"
                        >
                          Try Alt Route
                        </button>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setDismissedWeatherKey(activeWeatherAlertKey)}
                    className="shrink-0 rounded-full bg-white/15 px-2.5 py-1 text-[10px] font-bold hover:bg-[#e10600]"
                  >
                    OK
                  </button>
                </div>
              </div>
            )}

            {/* Floating Simulation Control Pill */}
            <div hidden={Boolean(accident)} className="sygnal-sim-dock [&[hidden]]:hidden absolute bottom-16 sm:bottom-8 right-3 z-[460] flex flex-wrap items-center gap-2 rounded-full border border-[#15120f]/15 bg-white/95 px-3 py-2 shadow-[0_14px_34px_rgba(21,18,15,0.16)] backdrop-blur">
              <select
                aria-label="Simulation scenario"
                value={selectedScenarioId}
                onChange={(e) => setSelectedScenarioId(e.target.value)}
                disabled={busy || isRunning}
                className="rounded-full border border-[#15120f]/15 bg-[#f7f5f1] px-3 py-1.5 text-[11px] font-semibold text-[#15120f] focus:border-[#e10600] focus:outline-none"
              >
                {scenarios.length === 0 ? (
                  <option value="fog_and_traffic_slowdown">Fog + Traffic Slowdown</option>
                ) : (
                  scenarios.map((s) => (
                    <option key={s.scenarioId} value={s.scenarioId}>
                      {s.name}
                    </option>
                  ))
                )}
              </select>

              <div className="inline-flex rounded-full border border-white/15 bg-[#12151c] p-0.5" role="group" aria-label="Simulation speed">
                {([1, 2, 4] as const).map((sp) => (
                  <button
                    key={sp}
                    type="button"
                    onClick={() => void handleSpeedChange(sp)}
                    className={`rounded-full px-2 py-1 text-[10px] font-bold transition ${
                      simSpeed === sp
                        ? "bg-[#ef1200] text-white"
                        : "text-[#c8cdd6] hover:text-white"
                    }`}
                  >
                    {sp}×
                  </button>
                ))}
              </div>

              <button
                type="button"
                disabled={busy}
                onClick={() => void handleRunDemo()}
                className="rounded-full bg-[#e10600] px-4 py-1.5 text-[11px] font-bold uppercase tracking-wider text-white transition hover:bg-[#a30500] disabled:opacity-50"
              >
                {busy ? "..." : "Run Live Demo"}
              </button>

              {isRunning && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleSimControl("pause")}
                  className="rounded-full border border-[#15120f]/20 bg-white px-3 py-1.5 text-[11px] font-semibold text-[#15120f] hover:border-[#15120f]"
                >
                  Pause
                </button>
              )}
              {isPaused && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleSimControl("resume")}
                  className="rounded-full bg-[#15120f] px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-black"
                >
                  Resume
                </button>
              )}
              {(isRunning || isPaused) && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleSimControl("stop")}
                  className="rounded-full border border-[#e10600]/40 bg-[#fff5f5] px-3 py-1.5 text-[11px] font-semibold text-[#a30500] hover:bg-[#ffe5e5]"
                >
                  Stop
                </button>
              )}
              {activeRun && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleSimControl("reset")}
                  className="rounded-full border border-[#15120f]/20 bg-white px-3 py-1.5 text-[11px] font-semibold text-[#15120f] hover:border-[#15120f]"
                >
                  Replay
                </button>
              )}
              {activeRun && (
                <span className="hidden md:inline font-mono text-[10px] font-semibold text-[#6b645c] pr-1">
                  {activeRun.status.toUpperCase()} · {activeRun.simulationTimeSeconds.toFixed(1)}s/
                  {activeRun.durationSeconds}s
                </span>
              )}
            </div>
          </div>

          {/* Right Editorial HUD Column */}
          <aside className="lg:col-span-4 flex flex-col gap-3 lg:h-[calc(100vh-108px)] lg:overflow-y-auto pr-0.5">
            {/* Destination & Route Guidance Card */}
            <section className="rounded-2xl border border-[#15120f]/15 bg-white p-4 space-y-3 shadow-[0_6px_20px_rgba(21,18,15,0.04)]">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-[11px] font-bold uppercase tracking-widest text-[#15120f]">
                  Destination &amp; Guidance
                </h2>
                <div className="flex items-center gap-2">
                  {locationMode === "simulation" ? (
                    <button
                      type="button"
                      onClick={startLiveGps}
                      className="rounded-full border border-[#15120f]/20 bg-[#f7f5f1] px-2.5 py-0.5 text-[10px] font-semibold text-[#15120f] hover:border-[#e10600]"
                    >
                      Use Live GPS
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={stopLiveGps}
                      className="rounded-full bg-[#e10600] px-2.5 py-0.5 text-[10px] font-bold text-white"
                    >
                      Stop GPS
                    </button>
                  )}
                  {(selectedDest || routeResult) && (
                    <button
                      type="button"
                      onClick={handleClearRoute}
                      className="text-[10px] font-semibold text-[#6b645c] hover:text-[#e10600]"
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>

              <form onSubmit={handleSearch} className="flex gap-2">
                <input
                  type="text"
                  value={query}
                  onChange={(e) => handleQueryChange(e.target.value)}
                  onFocus={() => {
                    if (suggestions.length === 0) {
                      void performSearch(query);
                    }
                  }}
                  placeholder="Search any place in India or KM 36..."
                  aria-label="Destination search"
                  className="flex-1 min-w-0 rounded-full border border-[#15120f]/20 bg-[#f7f5f1] px-4 py-2 text-xs text-[#15120f] placeholder-[#8b8278] focus:border-[#e10600] focus:bg-white focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={searching}
                  className="rounded-full bg-[#15120f] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#e10600] disabled:opacity-50"
                >
                  {searching ? "..." : "Find"}
                </button>
              </form>

              {suggestions.length > 0 && (
                <div className="max-h-48 overflow-y-auto space-y-1.5">
                  {suggestions.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => void handleSelectDestination(s)}
                      className="w-full rounded-xl border border-[#15120f]/10 bg-[#f7f5f1] px-3 py-2 text-left text-xs text-[#15120f] transition hover:border-[#e10600] hover:bg-white"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <p className="font-semibold truncate">{s.label}</p>
                        {s.id.startsWith("wp-") && (
                          <span className="shrink-0 rounded-full bg-[#15120f]/10 px-1.5 py-0.5 text-[9px] font-bold text-[#15120f]">
                            DEMO
                          </span>
                        )}
                      </div>
                      <p className="text-[10px] text-[#6b645c] truncate">{s.sublabel}</p>
                    </button>
                  ))}
                </div>
              )}

              {/* Route Preview + Google-Maps-style Start Navigation Button */}
              {routeResult && (
                <div className="rounded-xl border border-[#15120f]/15 bg-[#f7f5f1] p-3 space-y-2.5">
                  <div className="flex items-baseline justify-between gap-2">
                    <div>
                      <span className="text-lg font-black text-[#15120f]">
                        {formatDuration(guidance.remainingSeconds ?? routeResult.durationSeconds)}
                      </span>
                      <span className="ml-2 text-xs font-semibold text-[#6b645c]">
                        ({formatDistance(guidance.remainingMeters ?? routeResult.distanceMeters)})
                      </span>
                    </div>
                    <span className="rounded-full bg-white border border-[#15120f]/15 px-2 py-0.5 text-[9px] font-bold uppercase text-[#15120f]">
                      {routeProviderUsed === "osrm"
                        ? "OSRM Streets"
                        : routeProviderUsed === "nh-xx-corridor-graph"
                        ? "NH-XX Graph"
                        : routeProviderUsed ?? routeResult.provider}
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    {!isNavigating ? (
                      <button
                        type="button"
                        onClick={handleStartNavigation}
                        className="flex-1 rounded-full bg-[#e10600] px-4 py-2 text-xs font-bold uppercase tracking-wider text-white transition hover:bg-[#a30500]"
                      >
                        Start Navigation
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={handleStopNavigation}
                        className="flex-1 rounded-full bg-[#15120f] px-4 py-2 text-xs font-bold uppercase tracking-wider text-white transition hover:bg-black"
                      >
                        Exit Guidance
                      </button>
                    )}

                    {routeSteps.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setShowStepsList((v) => !v)}
                        className="rounded-full border border-[#15120f]/20 bg-white px-3 py-2 text-[11px] font-semibold text-[#15120f] hover:border-[#15120f]"
                      >
                        Steps ({routeSteps.length})
                      </button>
                    )}
                  </div>

                  {/* Alternate Routes Switcher (OSRM alternatives or Demo Bypass) */}
                  {alternateRoutes.length > 0 && (
                    <div className="space-y-1.5 border-t border-[#15120f]/10 pt-2">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-[#6b645c]">
                        Alternate Routes ({alternateRoutes.length})
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {alternateRoutes.map((alt, idx) => (
                          <button
                            key={`alt-${idx}-${alt.distanceMeters ?? 0}`}
                            type="button"
                            onClick={() => handleSelectAlternateRoute(idx)}
                            className="rounded-full border border-[#15120f]/20 bg-white px-2.5 py-1 text-[10px] font-semibold text-[#15120f] transition hover:border-[#e10600] hover:text-[#e10600]"
                          >
                            Alt {idx + 2}: {formatDuration(alt.durationSeconds)} ·{" "}
                            {formatDistance(alt.distanceMeters)}
                            {alt.warning?.includes("demo") ? " (DEMO)" : ""}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Quick Safe Pull-Over Stops trigger */}
                  {vehiclePos && (
                    <div className="flex items-center justify-between border-t border-[#15120f]/10 pt-2 text-[10px]">
                      <span className="text-[#6b645c]">Need a safe pull-over in fog?</span>
                      <button
                        type="button"
                        disabled={safeStopsLoading}
                        onClick={() =>
                          void fetchSafeStops(
                            vehiclePos,
                            locationMode === "simulation" && !activeWeatherAlert
                          )
                        }
                        className="font-bold text-[#15120f] underline hover:text-[#e10600] disabled:opacity-50"
                      >
                        {safeStopsLoading ? "Finding..." : "Find Safe Stops"}
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Expandable Step-by-Step Turn Directions */}
              {showStepsList && routeSteps.length > 0 && (
                <ol className="max-h-56 overflow-y-auto divide-y divide-[#15120f]/10 rounded-xl border border-[#15120f]/10 bg-[#f7f5f1]">
                  {routeSteps.map((st, idx) => {
                    const isCurrent = idx === guidance.currentStepIdx;
                    return (
                      <li
                        key={`${st.index}-${st.maneuverType}`}
                        className={`flex items-center gap-2.5 px-3 py-2 text-xs ${
                          isCurrent ? "bg-[#15120f] text-white" : "text-[#15120f]"
                        }`}
                      >
                        <span
                          className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${
                            isCurrent ? "bg-[#e10600] text-white" : "bg-white text-[#15120f]"
                          }`}
                        >
                          <TurnArrowIcon type={st.maneuverType} modifier={st.modifier} />
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="font-semibold leading-tight">{st.instruction}</p>
                          <p
                            className={`text-[10px] ${
                              isCurrent ? "text-white/70" : "text-[#6b645c]"
                            }`}
                          >
                            {st.distanceMeters > 0 ? formatDistance(st.distanceMeters) : "Finish"}
                            {st.roadName && st.roadName !== "Unnamed road" ? ` · ${st.roadName}` : ""}
                          </p>
                        </div>
                      </li>
                    );
                  })}
                </ol>
              )}

              {gpsStatus && <p className="text-[11px] font-medium text-[#15120f]">{gpsStatus}</p>}
              {routeNote && <p className="text-[10px] text-[#6b645c]">{routeNote}</p>}
            </section>

            {/* Safe Pull-Over Stops Nearby (OSM Nominatim Live or NH-XX Demo Bays) */}
            {showSafeStopsPanel && safeStopsData && (
              <section
                aria-label="Safe pull-over stops nearby"
                className="rounded-2xl border border-[#15120f]/15 bg-white p-4 space-y-2.5 shadow-[0_6px_20px_rgba(21,18,15,0.04)]"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <h2 className="text-[11px] font-bold uppercase tracking-widest text-[#15120f]">
                      Safe Pull-Over Stops ({safeStopsData.stops.length})
                    </h2>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[9px] font-bold uppercase text-white ${
                        safeStopsData.isSimulated ? "bg-[#15120f]" : "bg-[#e10600]"
                      }`}
                    >
                      {safeStopsData.isSimulated ? "DEMO" : "LIVE"}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowSafeStopsPanel(false)}
                    className="text-[10px] font-semibold text-[#6b645c] hover:text-[#15120f]"
                  >
                    Hide
                  </button>
                </div>

                {safeStopsData.stops.length === 0 ? (
                  <p className="rounded-xl bg-[#f7f5f1] p-3 text-[11px] text-[#6b645c]">
                    No safe pull-over locations returned nearby right now. Slow down and pull well off
                    the carriageway with hazard lights on only if needed.
                  </p>
                ) : (
                  <div className="space-y-1.5 max-h-56 overflow-y-auto">
                    {safeStopsData.stops.map((stop) => (
                      <div
                        key={stop.id}
                        className="flex items-center justify-between gap-2 rounded-xl border border-[#15120f]/10 bg-[#f7f5f1] px-3 py-2 text-xs"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="font-bold text-[#15120f] truncate">{stop.name}</p>
                          <p className="text-[10px] text-[#6b645c] truncate">
                            {stop.category.replaceAll("_", " ").toUpperCase()} ·{" "}
                            {formatDistance(stop.distanceMeters)} · {stop.subtitle}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleRouteToSafeStop(stop)}
                          className="shrink-0 rounded-full bg-[#15120f] px-3 py-1 text-[10px] font-bold text-white transition hover:bg-[#e10600]"
                        >
                          Route
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <p className="text-[10px] text-[#6b645c]">{safeStopsData.source}</p>
              </section>
            )}

            {/* Live Route Weather Card (Open-Meteo — free, no API key) */}
            {!accident && (liveWeather || weatherLoading || weatherError) && (
              <section
                aria-label="Live route weather"
                className={`rounded-2xl border p-4 space-y-2.5 shadow-[0_6px_20px_rgba(21,18,15,0.04)] ${
                  activeWeatherAlert
                    ? "border-[#e10600]/40 bg-[#fff6f5]"
                    : "border-[#15120f]/15 bg-white"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <h2 className="text-[11px] font-bold uppercase tracking-widest text-[#15120f]">
                      Live Weather on Route
                    </h2>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[9px] font-bold uppercase text-white ${
                        activeWeatherAlert ? "bg-[#e10600]" : "bg-[#15120f]"
                      }`}
                    >
                      LIVE
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={weatherLoading}
                    onClick={() => void fetchLiveRouteWeather()}
                    className="text-[10px] font-semibold text-[#6b645c] hover:text-[#e10600] disabled:opacity-50"
                  >
                    {weatherLoading ? "Checking..." : "Refresh"}
                  </button>
                </div>

                {weatherError && <p className="text-[11px] text-[#a30500]">{weatherError}</p>}

                {liveWeather?.worstCheckpoint && (
                  <div className="space-y-2">
                    <div className="flex items-baseline justify-between gap-2">
                      <div>
                        <span className="text-base font-black text-[#15120f]">
                          {liveWeather.worstCheckpoint.temperatureC !== null
                            ? `${liveWeather.worstCheckpoint.temperatureC.toFixed(1)}°C`
                            : "—"}
                        </span>
                        <span className="ml-2 text-xs font-semibold text-[#2d2722]">
                          {liveWeather.worstCheckpoint.conditionLabel}
                        </span>
                      </div>
                      <span className="text-[10px] font-mono text-[#6b645c]">
                        {formatClockTime(liveWeather.fetchedAt)}
                      </span>
                    </div>

                    <div className="grid grid-cols-3 gap-1.5 text-[10px]">
                      <div className="rounded-lg border border-[#15120f]/10 bg-[#f7f5f1] px-2.5 py-1.5">
                        <p className="text-[#6b645c] uppercase tracking-wider text-[9px]">Visibility</p>
                        <p
                          className={`font-bold ${
                            liveWeather.worstCheckpoint.visibilityMeters !== null &&
                            liveWeather.worstCheckpoint.visibilityMeters < 1000
                              ? "text-[#e10600]"
                              : "text-[#15120f]"
                          }`}
                        >
                          {formatDistance(liveWeather.worstCheckpoint.visibilityMeters)}
                        </p>
                      </div>
                      <div className="rounded-lg border border-[#15120f]/10 bg-[#f7f5f1] px-2.5 py-1.5">
                        <p className="text-[#6b645c] uppercase tracking-wider text-[9px]">Humidity</p>
                        <p className="font-bold text-[#15120f]">
                          {liveWeather.worstCheckpoint.humidityPct !== null
                            ? `${Math.round(liveWeather.worstCheckpoint.humidityPct)}%`
                            : "—"}
                        </p>
                      </div>
                      <div className="rounded-lg border border-[#15120f]/10 bg-[#f7f5f1] px-2.5 py-1.5">
                        <p className="text-[#6b645c] uppercase tracking-wider text-[9px]">Wind</p>
                        <p className="font-bold text-[#15120f]">
                          {liveWeather.worstCheckpoint.windSpeedKmh !== null
                            ? `${liveWeather.worstCheckpoint.windSpeedKmh.toFixed(0)} km/h`
                            : "—"}
                        </p>
                      </div>
                    </div>

                    {liveWeather.checkpoints.length > 1 && (
                      <div className="space-y-1 border-t border-[#15120f]/10 pt-2 text-[10px] text-[#6b645c]">
                        {liveWeather.checkpoints.map((cp, i) => (
                          <div key={`${cp.label}-${i}`} className="flex items-center justify-between gap-2">
                            <span className="truncate font-medium text-[#15120f]">{cp.label}</span>
                            <span className="shrink-0 font-mono">
                              {cp.conditionLabel} · {formatDistance(cp.visibilityMeters)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}

                    <p className="text-[10px] text-[#6b645c]">
                      {liveWeather.hasActiveAlert
                        ? liveWeather.worstCheckpoint.recommendedAction
                        : `No fog alert detected right now · ${liveWeather.source}`}
                    </p>
                  </div>
                )}
              </section>
            )}

            {/* Active Warnings Ahead */}
            <section
              aria-label="Active driver warnings"
              className="rounded-2xl border border-[#15120f]/15 bg-white p-4 space-y-3 shadow-[0_6px_20px_rgba(21,18,15,0.04)]"
            >
              <div className="flex items-center justify-between">
                <h2 className="text-[11px] font-bold uppercase tracking-widest text-[#15120f]">
                  Active Hazards Ahead ({activeWarnings.length + (showWeatherBanner ? 1 : 0)})
                </h2>
                <span className="text-[10px] font-mono text-[#6b645c]">
                  {formatClockTime(accident?.hazard.lastObservedAt ?? lastAnalyzedAt)}
                </span>
              </div>

              {showWeatherBanner && activeWeatherAlert && (
                <article
                  role="status"
                  aria-live="polite"
                  className="rounded-xl border-l-4 border-l-[#e10600] border border-[#e10600]/30 bg-[#fff6f5] p-3.5 space-y-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#e10600] text-sm font-black text-white">
                        ≈
                      </span>
                      <div>
                        <p className="text-[10px] font-bold uppercase tracking-wider text-[#e10600]">
                          {activeWeatherAlert.fogDetected ? "FOG ADVISORY" : "WEATHER ALERT"} ·{" "}
                          {activeWeatherAlert.distanceAheadMeters > 100
                            ? `${formatDistance(activeWeatherAlert.distanceAheadMeters)} ahead`
                            : "Current area"}
                        </p>
                        <h3 className="text-xs font-bold leading-snug text-[#15120f]">
                          {activeWeatherAlert.headline}
                        </h3>
                      </div>
                    </div>
                    <span className="shrink-0 rounded-full bg-[#e10600] px-2 py-0.5 text-[9px] font-bold uppercase text-white">
                      LIVE
                    </span>
                  </div>
                  {activeWeatherAlert.recommendedAction && (
                    <p className="text-[11px] font-bold text-[#15120f]">
                      Action: {activeWeatherAlert.recommendedAction}
                    </p>
                  )}
                  <div className="flex items-center justify-between border-t border-[#e10600]/15 pt-2 text-[10px] text-[#6b645c]">
                    <span>
                      Open-Meteo · Visibility {formatDistance(activeWeatherAlert.visibilityMeters)}
                    </span>
                    <button
                      type="button"
                      onClick={() => setDismissedWeatherKey(activeWeatherAlertKey)}
                      className="rounded-full bg-[#15120f] px-3 py-1 text-[10px] font-bold text-white hover:bg-[#e10600]"
                    >
                      Acknowledge
                    </button>
                  </div>
                </article>
              )}

              {activeWarnings.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {activeWarnings.map((w) => (
                    <span
                      key={`strip-${w.warningId}`}
                      className="rounded-full bg-[#e10600] px-2.5 py-0.5 text-[10px] font-bold text-white"
                    >
                      {hazardIcon(w.hazardCategory)} {w.hazardCategory.replaceAll("_", " ")} ·{" "}
                      {w.distanceAheadMeters !== null
                        ? `${(w.distanceAheadMeters / 1000).toFixed(1)} km`
                        : "ahead"}
                    </span>
                  ))}
                </div>
              )}

              {activeWarnings.length === 0 && !showWeatherBanner ? (
                <div className="rounded-xl border border-[#15120f]/10 bg-[#f7f5f1] p-4 text-xs space-y-1">
                  <p className="font-bold text-[#15120f]">No active hazards ahead</p>
                  <p className="text-[11px] leading-relaxed text-[#6b645c]">
                    {activeRun?.status === "completed"
                      ? "Simulation completed — hazards encountered on this journey moved behind the vehicle and appear below."
                      : "Only fresh, direction-matched hazards ahead on your route appear here. Missing camera data is never treated as guaranteed safe."}
                  </p>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {activeWarnings.map((w) => (
                    <article
                      key={w.warningId}
                      role="status"
                      aria-live="polite"
                      className="rounded-xl border-l-4 border-l-[#e10600] border border-[#e10600]/25 bg-[#fff6f5] p-3.5 space-y-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2.5">
                          <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#e10600] text-sm font-black text-white">
                            {hazardIcon(w.hazardCategory)}
                          </span>
                          <div>
                            <p className="text-[10px] font-bold uppercase tracking-wider text-[#e10600]">
                              {w.hazardCategory.replaceAll("_", " ")} ·{" "}
                              {w.distanceAheadMeters !== null
                                ? `${(w.distanceAheadMeters / 1000).toFixed(2)} km ahead`
                                : "On route"}
                            </p>
                            <h3 className="text-xs font-bold leading-snug text-[#15120f]">
                              {w.headline}
                            </h3>
                          </div>
                        </div>
                        <span className="shrink-0 rounded-full bg-[#15120f] px-2 py-0.5 text-[9px] font-bold uppercase text-white">
                          {w.isSimulated ? "SIM" : "LIVE"}
                        </span>
                      </div>

                      <p className="text-xs leading-relaxed text-[#2d2722]">{w.message}</p>
                      <p className="text-[11px] font-bold text-[#15120f]">
                        Action: {w.recommendedAction}
                      </p>

                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#e10600]/15 pt-2 text-[10px] text-[#6b645c]">
                        <span>
                          {w.freshness.toUpperCase()} · Conf {w.confidence.toFixed(2)} ·{" "}
                          {formatClockTime(w.observedAt)}
                        </span>
                        {!w.acknowledgedAt ? (
                          <button
                            type="button"
                            onClick={() => (accident ? accident.acknowledge() : void handleAcknowledge(w.warningId))}
                            className="rounded-full bg-[#15120f] px-3 py-1 text-[10px] font-bold text-white transition hover:bg-[#e10600]"
                          >
                            Acknowledge
                          </button>
                        ) : (
                          <span className="font-bold text-[#15120f]">✓ Acknowledged</span>
                        )}
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </section>

            {/* Delivered & Passed Warnings */}
            {!accident && pastWarnings.length > 0 && (
              <section className="rounded-2xl border border-[#15120f]/15 bg-white p-4 space-y-2.5 shadow-[0_6px_20px_rgba(21,18,15,0.04)]">
                <h2 className="text-[11px] font-bold uppercase tracking-widest text-[#6b645c]">
                  Delivered &amp; Passed ({pastWarnings.length})
                </h2>
                <div className="space-y-1.5">
                  {pastWarnings.map((w) => (
                    <div
                      key={w.warningId}
                      className="rounded-xl border border-[#15120f]/10 bg-[#f7f5f1] px-3 py-2.5 text-[11px] space-y-0.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-[#15120f] truncate">{w.headline}</span>
                        <span className="shrink-0 rounded-full bg-[#15120f] px-2 py-0.5 text-[9px] font-bold uppercase text-white">
                          {w.acknowledgedAt ? "Ack" : "Passed"}
                        </span>
                      </div>
                      <p className="text-[10px] text-[#6b645c]">
                        {w.segmentId} ({w.direction}) · {formatClockTime(w.createdAt)} ·{" "}
                        {w.isSimulated ? "SIMULATION" : "LIVE"}
                      </p>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* Filtered Out Opposite-Carriageway Hazards */}
            {!accident && filteredHazards.length > 0 && (
              <section className="rounded-2xl border border-[#15120f]/15 bg-white p-4 space-y-2.5 shadow-[0_6px_20px_rgba(21,18,15,0.04)]">
                <h2 className="text-[11px] font-bold uppercase tracking-widest text-[#6b645c]">
                  Direction-Filtered ({filteredHazards.length})
                </h2>
                <div className="space-y-1.5">
                  {filteredHazards.map((h) => (
                    <div
                      key={h.hazardId}
                      className="rounded-xl border border-[#15120f]/10 bg-[#f7f5f1] px-3 py-2.5 text-[11px] space-y-0.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-[#15120f] truncate">{h.title}</span>
                        <span className="shrink-0 rounded-full border border-[#15120f]/20 bg-white px-2 py-0.5 text-[9px] font-bold uppercase text-[#15120f]">
                          IGNORED
                        </span>
                      </div>
                      <p className="text-[10px] leading-relaxed text-[#6b645c]">
                        {h.rejectionReason}
                      </p>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* Published RDS Advisories fallback */}
            {publishedWarnings.length > 0 && warnings.length === 0 && (
              <section className="rounded-2xl border border-[#15120f]/15 bg-white p-4 space-y-2">
                <h2 className="text-[11px] font-bold uppercase tracking-widest text-[#6b645c]">
                  Published Advisories (RDS)
                </h2>
                {publishedWarnings.map((pw) => (
                  <div
                    key={pw.id}
                    className="rounded-xl border border-[#15120f]/10 bg-[#f7f5f1] p-3 text-xs space-y-1"
                  >
                    <p className="font-bold text-[#15120f]">{pw.headline}</p>
                    <p className="text-[#6b645c] text-[11px]">{pw.recommendedAction}</p>
                  </div>
                ))}
              </section>
            )}
          </aside>
        </div>

        {/* Toggleable Live System Trace */}
        {showTrace && (
          <SystemTracePanel
            trace={trace}
            simulationRunId={activeRun?.simulationRunId ?? null}
            editorialTheme
          />
        )}
      </main>
    </div>
  );
}
