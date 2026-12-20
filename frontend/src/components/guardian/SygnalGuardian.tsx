"use client";

import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import "./guardian.css";

type Mode = "ask" | "on" | "off";
type Mood = "wave" | "point" | "cheer" | "stern";
type Side = "right" | "left" | "bottom" | "top";
type Box = { x: number; y: number; w: number; h: number };
type Landing = { side: Side; robot: Box; bubble: Box };

interface TargetSpec {
  selector: string;
  textIncludes?: string;
  /** Optional custom spoken prompt when THIS specific button is the active match */
  text?: string;
  /** Optional custom click pill when THIS specific button is the active match */
  clickHint?: string;
  /** Optional mood override when THIS specific button matches */
  mood?: Mood;
  /** Require element not to be disabled */
  enabledOnly?: boolean;
}

interface FlowStep {
  id: string;
  step: number;
  total: number;
  chapterTitle: string;
  /** Route where this step runs */
  routeMatch: (pathname: string) => boolean;
  /** Ordered list of candidate elements on the page to spotlight & point at */
  targets: TargetSpec[];
  /** Main spoken prompt shown beside the pointing arm */
  text: string;
  /** Short intro shown in center curtain before teleporting to the button */
  introText?: string;
  /** Optional numbered instructions */
  lines?: string[];
  mood: Mood;
  /** Keep spotlight off / float in corner while user scrolls or watches */
  stay?: boolean;
  /** Optional label for the button the user should click */
  clickHint?: string;
  /** Where "Next →" takes the visitor */
  nextRoute?: string;
  /** Descriptive label for the Next button so users always know where the flow goes */
  nextLabel?: string;
  /** Optional live action helper button (e.g., press P for autoplay) */
  helperButton?: {
    label: string;
    run: (push: (href: string) => void) => void;
  };
}

const TOTAL_STEPS = 10;

const FLOW_STEPS: FlowStep[] = [
  {
    id: "landing-watch-demo",
    step: 1,
    total: TOTAL_STEPS,
    chapterTitle: "Interactive Demo",
    routeMatch: (p) => p === "/",
    targets: [
      { selector: 'a[href="/intro"]', textIncludes: "Watch the demo" },
      { selector: 'a[href="/intro"]' },
    ],
    mood: "wave",
    introText:
      "Start with our interactive fog-crash demo — then I'll guide you step-by-step through the Control Room, Driver POV, Live Trace, 3-Camera CV, Groq AI, and live AWS health.",
    text: "Click Watch the demo here to begin the story.",
    clickHint: "Click the highlighted Watch the demo button",
    nextRoute: "/intro",
    nextLabel: "Start: Intro →",
  },
  {
    id: "intro-advance",
    step: 2,
    total: TOTAL_STEPS,
    chapterTitle: "Demo Intro",
    routeMatch: (p) => p.startsWith("/intro"),
    targets: [{ selector: "main.in" }],
    stay: true,
    mood: "wave",
    text: "Watch SYGNAL draw itself! Press Space, Enter, or click anywhere to fade into the demo setup.",
    lines: [
      "Press R anytime to replay the opening.",
      "Or click below to jump straight into the safe 3D fog-crash film.",
    ],
    nextRoute: "/fog-test",
    nextLabel: "Next: 3D Fog Demo →",
  },
  {
    id: "setup-config",
    step: 2,
    total: TOTAL_STEPS,
    chapterTitle: "Demo Setup",
    routeMatch: (p) => p.startsWith("/fog-test/setup"),
    targets: [{ selector: 'button[type="submit"]', textIncludes: "Start" }],
    mood: "point",
    text: "Pick Highway, KM, and Direction. Click Start for LIVE mode (AWS + real Telegram, requires sign-in) — or use Safe 3D Preview right below.",
    clickHint: "Start runs live AWS + Telegram",
    nextRoute: "/fog-test",
    nextLabel: "Next: 3D Fog Demo →",
    helperButton: {
      label: "▶ Safe 3D Preview",
      run: (push) => push("/fog-test"),
    },
  },
  {
    id: "fog-test-start",
    step: 3,
    total: TOTAL_STEPS,
    chapterTitle: "3D Fog-Crash Film (USP)",
    routeMatch: (p) => p === "/fog-test",
    targets: [
      { selector: 'a.fg-button[href="/dashboard"]' },
      { selector: 'a.fg-button[href="/login"]' },
      { selector: "button.fg-button", textIncludes: "Start the drive" },
    ],
    mood: "cheer",
    introText:
      "This is SYGNAL's signature 3D demo: crash in fog → tower collects phone pings → AWS Lambda & DynamoDB detect it → Polly speaks EN/HI → cars behind stop 300 m early.",
    text: "Click Start the drive (or press P for full autoplay with sound)! After the crash, I'll guide your scrolling and take you straight to the Control Room.",
    clickHint: "Click Start the drive — then scroll or press P",
    nextRoute: "/dashboard",
    nextLabel: "Skip to Control Room →",
    helperButton: {
      label: "▶ Auto-play (P)",
      run: () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "p", bubbles: true })),
    },
  },
  {
    id: "login-admin",
    step: 4,
    total: TOTAL_STEPS,
    chapterTitle: "Control Room Sign In",
    routeMatch: (p) => p.startsWith("/login"),
    targets: [
      { selector: "button", textIncludes: "Highway Control Room Admin" },
      { selector: 'button[type="submit"]' },
    ],
    mood: "wave",
    introText:
      "Next up: the Highway Control Room! SYGNAL uses HMAC session cookies and server-side RBAC — sign in as Admin to unlock Zones A, B, and C.",
    text: "One click here signs you in as Highway Control Room Admin (admin@ahead.demo) and opens the Control Room.",
    clickHint: "Click Highway Control Room Admin",
    nextRoute: "/dashboard",
    nextLabel: "Open Control Room →",
  },
  {
    id: "dashboard-wall",
    step: 5,
    total: TOTAL_STEPS,
    chapterTitle: "Highway Control Room",
    routeMatch: (p) => p === "/dashboard",
    targets: [
      {
        selector: "dialog.ac[open] button.ac-main",
        textIncludes: "Send patrol",
        enabledOnly: true,
        mood: "stern",
        text: "Accident detected! Click Send patrol to dispatch the nearest police post and notify Telegram.",
        clickHint: "Click Send patrol",
      },
      {
        selector: "dialog.ac[open] button.ac-main",
        textIncludes: "Road cleared",
        enabledOnly: true,
        mood: "point",
        text: "Patrol is on the way! Click Road cleared once the lane is safe to update all drivers.",
        clickHint: "Click Road cleared",
      },
      {
        selector: "dialog.ac[open] button",
        textIncludes: "Play voice",
        mood: "point",
        text: "Click Play voice to hear the live Amazon Polly briefing.",
        clickHint: "Click Play voice",
      },
      {
        selector: "dialog.ac[open] a",
        textIncludes: "Open in Incidents",
        mood: "cheer",
        text: "Road cleared and logged in RDS! Click Open in Incidents to see the record — or move ahead to Driver POV.",
        clickHint: "Click Open in Incidents",
      },
      {
        selector: ".cr-big, button, a",
        textIncludes: "Open accident",
        mood: "point",
        text: "An accident is active on NH-XX! Click Open accident to view the live timeline, Polly voice, and dispatch controls.",
        clickHint: "Click Open accident",
      },
      {
        selector: ".cr-big, button, a",
        textIncludes: "Respond",
        mood: "stern",
        text: "An accident needs action! Click Respond to open the alarm screen and dispatch patrol.",
        clickHint: "Click Respond",
      },
    ],
    mood: "cheer",
    introText:
      "Welcome to the Highway Control Room! Simulated NH-XX traffic (km 10–46) streams alongside live OpenWeather telemetry and Amazon RDS accidents.",
    text: "Road is clear and monitored live! Click Next: Driver POV → to switch into the driver's real-time cockpit (or press Run the demo to replay the crash).",
    nextRoute: "/driver",
    nextLabel: "Next: Driver POV →",
  },
  {
    id: "incidents-queue",
    step: 5,
    total: TOTAL_STEPS,
    chapterTitle: "Incident Queue (RDS)",
    routeMatch: (p) => p.startsWith("/dashboard/incidents"),
    targets: [],
    stay: true,
    mood: "cheer",
    text: "Here's your saved incident record in Amazon RDS PostgreSQL (alongside camera-detected hazards below). Ready to see what the driver sees?",
    nextRoute: "/driver",
    nextLabel: "Next: Driver POV →",
  },
  {
    id: "driver-cockpit",
    step: 6,
    total: TOTAL_STEPS,
    chapterTitle: "Driver POV Cockpit",
    routeMatch: (p) => p.startsWith("/driver"),
    targets: [
      {
        selector: "button",
        textIncludes: "RUN LIVE DEMO",
        mood: "point",
        text: "Click RUN LIVE DEMO right here to see direction-filtered hazards, 60 fps glide (try 2× / 4×), and safe stops! Or search Sakchi for real OSRM routing.",
        clickHint: "Click RUN LIVE DEMO",
      },
      {
        selector: "button",
        textIncludes: "Route",
        enabledOnly: true,
        mood: "point",
        text: "Hazard ahead! Click Route on any safe pull-over bay to redirect the driver safely.",
        clickHint: "Click Route on a safe stop",
      },
      {
        selector: "button",
        textIncludes: "Schematic",
        mood: "point",
        text: "Try Schematic to switch to the offline SVG corridor view.",
        clickHint: "Click Schematic",
      },
    ],
    mood: "point",
    introText:
      "Now switch to the Driver POV! Zero-API-key Satellite/Streets/Dark maps, India-wide OSRM turn-by-turn routing, live Open-Meteo fog warnings, and safe pull-over stops.",
    text: "Click RUN LIVE DEMO to see direction-filtered hazards, 60 fps glide (try 2× / 4×), and safe stops! Or search Sakchi for real routing.",
    clickHint: "Click RUN LIVE DEMO",
    nextRoute: "/dashboard/demo",
    nextLabel: "Next: Live Trace →",
  },
  {
    id: "live-trace",
    step: 7,
    total: TOTAL_STEPS,
    chapterTitle: "Coordinated Live Trace",
    routeMatch: (p) => p.startsWith("/dashboard/demo"),
    targets: [{ selector: "button", textIncludes: "RUN LIVE DEMO" }],
    mood: "point",
    text: "Click RUN LIVE DEMO to watch backend SSE sync, 7-gate direction matching, and opposite-lane rejection live in How AHEAD Works.",
    clickHint: "Click RUN LIVE DEMO",
    nextRoute: "/dashboard/corridor",
    nextLabel: "Next: 3-Cam CV →",
  },
  {
    id: "corridor-cv",
    step: 8,
    total: TOTAL_STEPS,
    chapterTitle: "3-Camera Corridor & Groq AI",
    routeMatch: (p) => p.startsWith("/dashboard/corridor"),
    targets: [
      {
        selector: "button",
        textIncludes: "Run Corridor Analysis",
        enabledOnly: true,
        mood: "cheer",
        text: "All 3 camera clips are ready! Click Run Corridor Analysis to generate the consolidated Groq AI risk brief.",
        clickHint: "Click Run Corridor Analysis",
      },
      {
        selector: 'a[href="/dashboard/risk"]',
        textIncludes: "Risk",
        mood: "point",
        text: "Click Risk assessment to view completed Groq AI briefs from RDS.",
        clickHint: "Click Risk assessment",
      },
      {
        selector: "select",
        mood: "point",
        text: "Switch between Zone A and Zone B here — then click Next to inspect completed Groq Risk Briefs and Approved/Completed actions!",
        clickHint: "Select Zone A or Zone B",
      },
    ],
    mood: "point",
    introText:
      "Upstream → Midstream → Downstream cameras upload to Amazon S3, run YOLOv8 + OpenCV tracking, and feed consolidated Groq AI risk briefs.",
    text: "Inspect Zone A / B here — then continue to view real completed Groq Risk Briefs and operator actions from RDS.",
    nextRoute: "/dashboard/risk",
    nextLabel: "Next: Groq Risk →",
  },
  {
    id: "risk-actions",
    step: 8,
    total: TOTAL_STEPS,
    chapterTitle: "Groq Risk & Actions",
    routeMatch: (p) => p.startsWith("/dashboard/risk") || p.startsWith("/dashboard/recommendations"),
    targets: [
      {
        selector: "main details summary",
        mood: "point",
        text: "Click Evidence & Data Reliability to expand honest motion-blur & calibration caveats from Groq.",
        clickHint: "Click to expand evidence",
      },
      {
        selector: 'a[href="/dashboard/recommendations"]',
        mood: "cheer",
        text: "Click Review & Approve Actions to view Approved & Completed authority decisions saved in RDS.",
        clickHint: "Click Review & Approve Actions",
      },
    ],
    mood: "cheer",
    text: "Here are real Groq (openai/gpt-oss-120b) corridor assessments from RDS! Expand Evidence & Data Reliability or continue to Weather Intelligence.",
    nextRoute: "/dashboard/weather",
    nextLabel: "Next: Weather →",
  },
  {
    id: "weather-intel",
    step: 9,
    total: TOTAL_STEPS,
    chapterTitle: "Weather Intelligence",
    routeMatch: (p) => p.startsWith("/dashboard/weather"),
    targets: [{ selector: "button", textIncludes: "Run Groq" }],
    mood: "cheer",
    introText:
      "Live OpenWeather gauges, interactive 12-hour Open-Meteo fog threshold charts, and real-time Groq safety guidance.",
    text: "Hover any chart to inspect hourly visibility, then click Run Groq Analysis for a fresh AI safety brief!",
    clickHint: "Click Run Groq Analysis",
    nextRoute: "/dashboard/settings",
    nextLabel: "Next: AWS Health →",
  },
  {
    id: "history-audit",
    step: 9,
    total: TOTAL_STEPS,
    chapterTitle: "History & Audit Log",
    routeMatch: (p) => p.startsWith("/dashboard/history"),
    targets: [],
    stay: true,
    mood: "point",
    text: "Every Groq analysis, camera upload, and operator decision is audited in Amazon RDS PostgreSQL.",
    nextRoute: "/dashboard/settings",
    nextLabel: "Next: AWS Health →",
  },
  {
    id: "done-settings",
    step: 10,
    total: TOTAL_STEPS,
    chapterTitle: "Tour Complete!",
    routeMatch: (p) => p.startsWith("/dashboard/settings"),
    targets: [],
    stay: true,
    mood: "cheer",
    text: "Tour complete! Here are your live AWS integrations (RDS PostgreSQL & S3 connected). Replay anytime or jump straight back to Driver POV!",
    nextRoute: "/",
    nextLabel: "Restart Tour ↺",
    helperButton: {
      label: "Open Driver POV",
      run: (push) => push("/driver"),
    },
  },
];

/* Session storage store so state survives route changes smoothly without cascading effect setState */
const MODE_KEY = "sygnal_guard_mode";
const SEEN_KEY = "sygnal_guard_seen";
const TOLD_KEY = "sygnal_guard_told";

const listeners = new Set<() => void>();
const subscribe = (cb: () => void) => {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
};
const notify = () => listeners.forEach((f) => f());

function safely<T>(fn: () => T, fallback: T): T {
  try {
    return fn();
  } catch {
    return fallback;
  }
}

function readMode(pathname: string): Mode {
  return safely(() => {
    const s = sessionStorage.getItem(MODE_KEY);
    if (s === "ask" || s === "on" || s === "off") return s;
    const seen = sessionStorage.getItem(SEEN_KEY) === "1";
    return pathname === "/" && !seen ? "ask" : "off";
  }, "off");
}

function writeMode(next: Mode) {
  safely(() => {
    sessionStorage.setItem(MODE_KEY, next);
    if (next !== "ask") sessionStorage.setItem(SEEN_KEY, "1");
    if (next === "ask") sessionStorage.removeItem(TOLD_KEY);
  }, undefined);
  notify();
}

function readTold(): string[] {
  return safely(() => JSON.parse(sessionStorage.getItem(TOLD_KEY) ?? "[]") as string[], []);
}

function markTold(chapter: string) {
  safely(() => {
    const list = new Set(readTold());
    list.add(chapter);
    sessionStorage.setItem(TOLD_KEY, JSON.stringify([...list]));
  }, undefined);
  notify();
}

/* Exact ProofPay-inspired positioning geometry */
const ROBOT = { w: 120, h: 146 };
const BUBBLE = { w: 320, h: 168 };
const clamp = (v: number, max: number) => Math.round(Math.max(18, Math.min(v, Math.max(18, max - 18))));
const overlaps = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

function computeLanding(t: Box, view: { w: number; h: number }, cost: (b: Box) => number, bubbleH: number): Landing {
  const options = (["right", "left", "bottom", "top"] as const).map((side) => {
    const beside = side === "right" || side === "left";
    const robot: Box = {
      ...ROBOT,
      x: clamp(
        side === "right" ? t.x + t.w + 10 : side === "left" ? t.x - ROBOT.w - 10 : t.x + t.w / 2 - ROBOT.w / 2,
        view.w - ROBOT.w
      ),
      y: clamp(
        beside ? t.y + t.h / 2 - ROBOT.h * 0.58 : side === "bottom" ? t.y + t.h + 10 : t.y - ROBOT.h - 10,
        view.h - ROBOT.h
      ),
    };
    const bx = clamp(side === "left" ? robot.x + robot.w - BUBBLE.w : robot.x, view.w - BUBBLE.w);
    const above = robot.y - bubbleH - 8;
    const below = robot.y + robot.h + 8;
    const goUp = side === "top" || (side !== "bottom" && above >= 12);
    const bubble: Box = { w: BUBBLE.w, h: bubbleH, x: bx, y: clamp(goUp ? above : below, view.h - bubbleH) };
    const coversTarget = overlaps(robot, t) || overlaps(bubble, t) ? 1000 : 0;
    return { side, robot, bubble, score: coversTarget + cost(robot) * 2 + cost(bubble) };
  });
  const best = options.reduce((a, b) => (b.score < a.score ? b : a));
  return { side: best.side, robot: best.robot, bubble: best.bubble };
}

function coverCost(box: Box, target: Element): number {
  let n = 0;
  for (const fx of [0.15, 0.5, 0.85]) {
    for (const fy of [0.15, 0.5, 0.85]) {
      const hit = document
        .elementsFromPoint(box.x + box.w * fx, box.y + box.h * fy)
        .find((el) => !el.closest("[data-sg-guardian]"))
        ?.closest("button, a, input, select, textarea");
      if (hit && hit !== target) n += 1;
    }
  }
  return n;
}

function findTargetMatch(specs: TargetSpec[]): { el: HTMLElement; spec: TargetSpec } | null {
  for (const spec of specs) {
    const nodes = Array.from(document.querySelectorAll<HTMLElement>(spec.selector));
    const found = nodes.find((el) => {
      if (el.closest("[data-sg-guardian]")) return false;
      if (!el.getClientRects().length) return false;
      if (spec.enabledOnly && (el as HTMLButtonElement).disabled) return false;
      if (spec.textIncludes && !el.textContent?.toLowerCase().includes(spec.textIncludes.toLowerCase())) {
        return false;
      }
      return true;
    });
    if (found) return { el: found, spec };
  }
  return null;
}

function findTargetElement(specs: TargetSpec[]): HTMLElement | null {
  return findTargetMatch(specs)?.el ?? null;
}

const AIM: Record<Side, number> = { right: 0, left: 0, bottom: 90, top: -90 };

/** SYGNAL's ProofPay-style hovering robot with swinging pointing arm & signal-red (#e10600) theme */
function Robot({ mood, aim, mirror = false, className = "" }: { mood: Mood; aim: number | null; mirror?: boolean; className?: string }) {
  const INK = "#111111";
  const RED = "#e10600";
  const DARK_RED = "#990400";
  const accent = mood === "stern" ? DARK_RED : RED;
  const mouth = {
    wave: "M48 52c7 9 17 9 24 0",
    point: "M52 53c5 5 11 5 16 0",
    cheer: "M46 50c3 17 25 17 28 0z",
    stern: "M52 57c5-5 11-5 16 0",
  }[mood];

  return (
    <svg viewBox="0 0 120 148" aria-hidden="true" style={{ overflow: "visible" }} className={className}>
      <ellipse className="sg-shadow" cx="60" cy="142" rx="28" ry="5" fill={INK} opacity="0.16" />
      <g className="sg-hover" fill="none" stroke={INK} strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round">
        {/* thruster flame */}
        <path className="sg-flame" d="M50 114c2 12 6 18 10 22c4-4 8-10 10-22z" fill={RED} stroke="none" opacity="0.88" />
        <g transform={mirror ? "translate(120 0) scale(-1 1)" : undefined}>
          {/* waving / cheering arm */}
          <g className={mood === "wave" || mood === "cheer" ? "sg-wave" : undefined}>
            <path d={mood === "wave" || mood === "cheer" ? "M82 82c14-2 22-12 24-26" : "M82 82c12 4 18 14 18 24"} />
            <circle cx={mood === "wave" || mood === "cheer" ? 107 : 100} cy={mood === "wave" || mood === "cheer" ? 50 : 111} r="7.5" fill="#ffffff" />
          </g>
          {/* pointing arm — rotates to aim directly at the target button */}
          {aim === null ? (
            <g>
              <path d="M38 82c-12 4-18 14-18 24" />
              <circle cx="20" cy="111" r="7.5" fill="#ffffff" />
            </g>
          ) : (
            <g style={{ transform: `rotate(${aim}deg)`, transformOrigin: "38px 82px", transition: "transform 360ms ease-out" }}>
              <g className="sg-jab">
                <path d="M38 82H12" />
                <path d="M14 73c-8 0-12 4-12 9s4 10 12 10c5 0 8-2 8-6v-9c0-3-3-4-8-4z" fill="#ffffff" />
                <path d="M6 79h-17c-6 0-6 8 0 8h17" fill="#ffffff" />
              </g>
            </g>
          )}
        </g>
        {/* body + SYGNAL radar emblem */}
        <path d="M38 74c-6 24-2 40 22 42c24-2 28-18 22-42c-4-10-40-10-44 0z" fill="#ffffff" />
        <circle cx="60" cy="94" r="10.5" fill={accent} stroke={INK} strokeWidth="2.5" />
        {mood === "stern" ? (
          <path d="M56 90l8 8M64 90l-8 8" stroke="#ffffff" strokeWidth="2.5" />
        ) : (
          <>
            <path d="M54 94.5a6 6 0 0 1 12 0" stroke="#ffffff" strokeWidth="2" opacity="0.8" />
            <circle cx="60" cy="95.5" r="2.6" fill="#ffffff" stroke="none" />
          </>
        )}
        {/* antenna */}
        <path d="M60 14c-2-5 2-8 0-12" />
        <circle className="sg-beacon" cx="60" cy="1" r="5.5" fill={accent} />
        {/* head + red ears */}
        <path d="M24 42c-2-22 14-30 36-30s38 8 36 30c-2 21-15 30-36 30S26 63 24 42z" fill="#ffffff" />
        <circle cx="24" cy="44" r="6" fill={RED} />
        <circle cx="96" cy="44" r="6" fill={RED} />
        {/* eyes */}
        {mood === "cheer" ? (
          <path d="M40 38c4-7 11-7 15 0M65 38c4-7 11-7 15 0" />
        ) : (
          <g className="sg-eyes">
            <circle cx="48" cy="37" r="10" fill="#ffffff" />
            <circle cx="72" cy="37" r="10" fill="#ffffff" />
            <circle cx="48" cy="37" r="4.5" fill={INK} stroke="none" />
            <circle cx="72" cy="37" r="4.5" fill={INK} stroke="none" />
            <circle cx="49.5" cy="35" r="1.4" fill="#ffffff" stroke="none" />
            <circle cx="73.5" cy="35" r="1.4" fill="#ffffff" stroke="none" />
          </g>
        )}
        {mood === "stern" && <path d="M37 24l18 6M83 24l-18 6" />}
        <path d={mouth} fill={mood === "cheer" ? INK : "none"} />
      </g>
    </svg>
  );
}

function useTyped(text: string) {
  const [n, setN] = useState(0);
  useEffect(() => {
    const instant = typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const timer = window.setInterval(() => {
      setN((v) => (instant ? text.length : Math.min(text.length, v + 3)));
    }, 22);
    return () => window.clearInterval(timer);
  }, [text]);
  return text.slice(0, n);
}

function isDarkRoute(p: string) {
  return p.startsWith("/driver") || p.startsWith("/dashboard") || p.startsWith("/fog-test");
}

function isFilmRoute(p: string) {
  return p.startsWith("/intro") || p.startsWith("/fog-test");
}

/** First-visit ask dialog (exact ProofPay style in SYGNAL red/black/white) */
function AskModal({ onStart, onClose }: { onStart: () => void; onClose: () => void }) {
  const [why, setWhy] = useState(false);
  return (
    <div
      data-sg-guardian
      role="dialog"
      aria-modal="true"
      aria-label="SYGNAL Guardian guide"
      className="sg-curtain"
      onClick={(e) => e.stopPropagation()}
    >
      <div className="sg-stage">
        {!why && (
          <div className="sg-arrive" style={{ width: 176, height: 214, flexShrink: 0 }}>
            <Robot mood="wave" aim={null} />
          </div>
        )}
        <div className="sg-speak sg-sketch-card" style={{ width: "100%", padding: "26px 28px" }}>
          <span className="sg-tape" aria-hidden="true" />
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
            <p className="sg-eyebrow">GUARDIAN</p>
            <button type="button" className="sg-close-btn" onClick={onClose} aria-label="Close the guide">
              ×
            </button>
          </div>

          <h2 style={{ margin: "12px 0 0", fontSize: 23, lineHeight: 1.25, fontWeight: 700, letterSpacing: "-0.02em" }}>
            {why ? "Why SYGNAL?" : "Hi! I'm the Guardian. I'll be guiding you through SYGNAL."}
          </h2>

          {why ? (
            <ul className="sg-todo" style={{ marginTop: 14, fontSize: 14 }}>
              <li>Detects sudden fog-crash stops upstream via <strong>AWS Lambda &amp; DynamoDB</strong> (60 s dedupe).</li>
              <li>Speaks bilingual English &amp; Hindi alerts via <strong>Amazon Polly</strong> and n8n → Telegram.</li>
              <li>Zero-key <strong>Driver Navigation Cockpit</strong> with live Open-Meteo fog alerts &amp; safe stops.</li>
              <li>Authority <strong>Control Room</strong> with 3-camera CV, Groq AI briefs &amp; RDS audit trail.</li>
            </ul>
          ) : (
            <p style={{ margin: "10px 0 0", fontSize: 14, lineHeight: 1.5, color: "#4a4641" }}>
              I&apos;ll teleport right beside every button you need to click — starting with our interactive fog-crash
              demo, then the live Driver Cockpit, Control Room, and Groq AI workflows.
            </p>
          )}

          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 12, marginTop: 20 }}>
            <button type="button" className="sg-btn-primary" onClick={onStart}>
              Guide me →
            </button>
            <button type="button" className="sg-btn-secondary" onClick={onClose}>
              I&apos;ll explore myself
            </button>
            <button type="button" className="sg-link" onClick={() => setWhy((v) => !v)}>
              {why ? "Back" : "Why SYGNAL?"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Chapter intro curtain with typewriter text before teleporting to the exact button */
function ChapterIntro({
  step,
  dark,
  onDone,
  onClose,
}: {
  step: FlowStep;
  dark: boolean;
  onDone: () => void;
  onClose: () => void;
}) {
  const fullText = step.introText ?? step.text;
  const typed = useTyped(fullText);

  useEffect(() => {
    const timer = window.setTimeout(onDone, Math.max(3200, 1800 + fullText.length * 26));
    return () => window.clearTimeout(timer);
  }, [fullText, onDone]);

  return (
    <div
      data-sg-guardian
      role="dialog"
      aria-label="SYGNAL Guardian step"
      className="sg-curtain"
      onClick={onDone}
    >
      <div className="sg-stage" onClick={(e) => e.stopPropagation()}>
        <div className="sg-arrive" style={{ width: 162, height: 198, flexShrink: 0 }}>
          <Robot mood={step.mood} aim={null} />
        </div>
        <div className={`sg-speak sg-sketch-card${dark ? " sg-dark-card" : ""}`} style={{ width: "100%", padding: "24px 26px" }}>
          <span className="sg-tape" aria-hidden="true" />
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
            <p className="sg-eyebrow">
              GUARDIAN · STEP {step.step} OF {step.total} — {step.chapterTitle}
            </p>
            <button type="button" className="sg-close-btn" onClick={onClose} aria-label="Close the guide">
              ×
            </button>
          </div>

          <div className="sg-progress-row" aria-hidden="true">
            {Array.from({ length: step.total }, (_, i) => (
              <span key={i} className={`sg-progress-seg${i < step.step ? " filled" : ""}`} />
            ))}
          </div>

          <p style={{ margin: "16px 0 0", minHeight: 68, fontSize: 20, lineHeight: 1.35, fontWeight: 700, letterSpacing: "-0.015em" }}>
            {typed}
          </p>

          <button type="button" className="sg-btn-primary" style={{ marginTop: 18 }} onClick={onDone}>
            Show me →
          </button>
        </div>
      </div>
    </div>
  );
}

/** 4-panel spotlight around the target element */
function SpotlightVeil({ ring }: { ring: Box }) {
  const pad = 8;
  const top = Math.max(0, ring.y - pad);
  const height = ring.h + pad * 2;
  const panels = [
    { left: 0, top: 0, right: 0, height: top },
    { left: 0, top: top + height, right: 0, bottom: 0 },
    { left: 0, top, width: Math.max(0, ring.x - pad), height },
    { left: ring.x + ring.w + pad, top, right: 0, height },
  ];
  return (
    <div aria-hidden="true" className="sg-veil-wrap">
      {panels.map((style, i) => (
        <div key={i} className="sg-veil-panel" style={style} />
      ))}
    </div>
  );
}

type PlaceState = Landing & {
  ring: Box | null;
  el: HTMLElement | null;
  spec: TargetSpec | null;
  portalRoot: HTMLElement | null;
  compact: boolean;
};

/** Live spotlight + teleporting robot pointing at the exact button the user should click */
function PointingOverlay({
  step,
  dark,
  signedIn,
  onClose,
  onNext,
  onGoTo,
}: {
  step: FlowStep;
  dark: boolean;
  signedIn: boolean | null;
  onClose: () => void;
  onNext: () => void;
  onGoTo: (href: string) => void;
}) {
  const router = useRouter();
  const [place, setPlace] = useState<PlaceState | null>(null);
  const [pressedSig, setPressedSig] = useState<string | null>(null);
  // Special live phase tracker for the 3D fog-crash film so users are never stranded when the crash ends
  const [fogPhase, setFogPhase] = useState<"ready" | "playing" | "ended">("ready");
  const [fogScrollPct, setFogScrollPct] = useState(0);
  const [hasMoreScroll, setHasMoreScroll] = useState(false);
  const [redirectSec, setRedirectSec] = useState<number | null>(null);
  const [redirectPaused, setRedirectPaused] = useState(false);

  const isFogFilm = step.id === "fog-test-start";
  const bubbleH = step.lines || step.helperButton ? 220 : BUBBLE.h;

  // Track /fog-test DOM state (ready -> playing -> ended) AND exact scroll progress continuously
  useEffect(() => {
    if (!isFogFilm) return;
    const checkFog = () => {
      const hasStart = Boolean(findTargetElement([{ selector: "button.fg-button", textIncludes: "Start the drive" }]));
      const hasEndBtn = Boolean(
        findTargetElement([
          { selector: 'a.fg-button[href="/dashboard"]' },
          { selector: 'a.fg-button[href="/login"]' },
        ])
      );
      const hasReplay = Boolean(findTargetElement([{ selector: "button.fg-button", textIncludes: "Replay" }]));
      const titleEl = document.querySelector<HTMLElement>(".fg-title");
      const titleVisible = Boolean(titleEl && Number(getComputedStyle(titleEl).opacity || "0") > 0.35);

      const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
      const pct = maxScroll > 20 ? Math.min(100, Math.round((window.scrollY / maxScroll) * 100)) : 0;
      setFogScrollPct(pct);
      setHasMoreScroll(maxScroll > 120 && window.scrollY < maxScroll - 260);

      if (hasEndBtn || titleVisible) {
        setFogPhase("ended");
      } else if (hasStart) {
        setFogPhase("ready");
        setRedirectPaused(false);
        setRedirectSec(null);
      } else if (hasReplay) {
        const nearEnd = maxScroll > 120 && window.scrollY >= maxScroll - 260;
        if (nearEnd) {
          setFogPhase("ended");
        } else {
          setFogPhase("playing");
          setRedirectPaused(false);
          setRedirectSec(null);
        }
      } else {
        setFogPhase("playing");
        setRedirectPaused(false);
        setRedirectSec(null);
      }
    };
    checkFog();
    const t = window.setInterval(checkFog, 300);
    window.addEventListener("scroll", checkFog, { passive: true });
    return () => {
      window.clearInterval(t);
      window.removeEventListener("scroll", checkFog);
    };
  }, [isFogFilm]);

  const controlRoomHref = signedIn === true ? "/dashboard" : "/login";

  // Auto-redirect to /login (or /dashboard if signed in) 5s after the fog simulation ends (including after Replay!)
  useEffect(() => {
    if (!isFogFilm || fogPhase !== "ended" || redirectPaused) return;
    const initTimer = window.setTimeout(() => setRedirectSec(5), 0);
    const tick = window.setInterval(() => {
      setRedirectSec((prev) => {
        if (prev === null) return 5;
        if (prev <= 1) {
          window.clearInterval(tick);
          onGoTo(controlRoomHref);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => {
      window.clearTimeout(initTimer);
      window.clearInterval(tick);
    };
  }, [isFogFilm, fogPhase, redirectPaused, onGoTo, controlRoomHref]);

  useEffect(() => {
    let scrolled = false;
    let lastSig = "";

    const locate = () => {
      const view = { w: window.innerWidth, h: window.innerHeight };
      const compact = view.w < 640;
      const match =
        step.stay || (isFogFilm && fogPhase === "playing")
          ? null
          : isFogFilm && fogPhase === "ended"
          ? findTargetMatch([
              { selector: 'a.fg-button[href="/dashboard"]' },
              { selector: "button.fg-button", textIncludes: "Replay" },
            ])
          : findTargetMatch(step.targets);

      const el = match?.el ?? null;
      const spec = match?.spec ?? null;
      // When an AccidentPopup native <dialog> is open via showModal(), portal into it so Guardian renders in the top layer!
      const openDialog = el?.closest("dialog[open]") as HTMLElement | null;

      if (!el) {
        const sig = `corner:${view.w}:${view.h}:${bubbleH}:${fogPhase}`;
        if (sig === lastSig) return;
        lastSig = sig;
        setPlace({
          side: "right",
          ring: null,
          el: null,
          spec: null,
          portalRoot: null,
          compact,
          robot: { ...ROBOT, x: 16, y: view.h - ROBOT.h - 14 },
          bubble: { w: BUBBLE.w, h: bubbleH, x: compact ? 12 : 16, y: view.h - ROBOT.h - bubbleH - 18 },
        });
        return;
      }

      const r = el.getBoundingClientRect();
      if (!scrolled && (r.top < 76 || r.bottom > view.h - 76)) {
        el.scrollIntoView({ block: "center", behavior: "smooth" });
      }
      scrolled = true;

      const ring: Box = {
        x: Math.round(r.left),
        y: Math.round(r.top),
        w: Math.round(r.width),
        h: Math.round(r.height),
      };
      const sig = `${step.id}:${fogPhase}:${spec?.textIncludes ?? spec?.selector}:${ring.x},${ring.y},${ring.w},${ring.h},${view.w},${view.h}:${Boolean(openDialog)}`;
      if (sig === lastSig) return;
      lastSig = sig;

      const spot = computeLanding(ring, view, (b) => coverCost(b, el), bubbleH);
      setPlace({ ...spot, ring, el, spec, portalRoot: openDialog, compact });
    };

    const first = window.setTimeout(locate, 120);
    const interval = window.setInterval(locate, 260);
    window.addEventListener("scroll", locate, true);
    window.addEventListener("resize", locate);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(interval);
      window.removeEventListener("scroll", locate, true);
      window.removeEventListener("resize", locate);
    };
  }, [step, bubbleH, isFogFilm, fogPhase]);

  const activeTargetSig = `${step.id}:${place?.spec?.textIncludes ?? place?.spec?.selector ?? "none"}`;

  // Listen for real clicks on the highlighted button so Guardian hides briefly while the next button appears!
  useEffect(() => {
    if (!place?.el || step.stay || (isFogFilm && fogPhase === "ended")) return;
    const targetEl = place.el;
    let timer = 0;
    const onDocClick = (e: MouseEvent) => {
      const node = e.target as Node | null;
      if (node && (node === targetEl || targetEl.contains(node))) {
        setPressedSig(activeTargetSig);
        timer = window.setTimeout(() => setPressedSig(null), 1600);
      }
    };
    document.addEventListener("click", onDocClick, true);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("click", onDocClick, true);
    };
  }, [place?.el, activeTargetSig, step.stay, isFogFilm, fogPhase]);

  // Inside native <dialog.ac[open]>, highlight the target button via CSS class (zero inline mutation, zero dialog overflow!)
  const hasPortalDialog = Boolean(place?.portalRoot);
  const portalTargetSel = place?.spec?.selector;
  const portalTargetText = place?.spec?.textIncludes;
  useEffect(() => {
    if (!hasPortalDialog || !portalTargetSel) return;
    const match = findTargetMatch([{ selector: portalTargetSel, textIncludes: portalTargetText }]);
    if (!match) return;
    const target = match.el;
    target.classList.add("sg-dialog-highlight");
    return () => {
      target.classList.remove("sg-dialog-highlight");
    };
  }, [hasPortalDialog, portalTargetSel, portalTargetText]);

  // While the 3D fog-crash film is in the scrollable story phase, bring the Guardian robot in pointing DOWN with a clear scroll prompt!
  if (isFogFilm && fogPhase === "playing") {
    const scrollPrompt = hasMoreScroll
      ? fogScrollPct < 25
        ? "Scroll down to lift to the cell tower"
        : fogScrollPct < 60
        ? "Keep scrolling to see AWS Lambda & Polly"
        : "Almost done — scroll to finish the warning"
      : "Watch the crash play out — then scroll down";

    return (
      <div data-sg-guardian className="sg-scroll-coach" onClick={(e) => e.stopPropagation()}>
        <div style={{ width: 68, height: 84, flexShrink: 0 }} aria-hidden="true">
          <Robot mood={hasMoreScroll ? "point" : "cheer"} aim={hasMoreScroll ? -90 : null} />
        </div>
        <div className="sg-scroll-card">
          <div className="sg-scroll-head">
            <p className="sg-eyebrow">GUARDIAN · {hasMoreScroll ? `SCROLL ${fogScrollPct}%` : "WATCH DEMO"}</p>
            <button
              type="button"
              className="sg-close-btn"
              style={{ width: 22, height: 22, fontSize: 13 }}
              onClick={onClose}
              title="Hide for recording"
              aria-label="Hide guide"
            >
              ×
            </button>
          </div>

          <div className="sg-scroll-row">
            <div className="sg-mouse-icon" aria-hidden="true">
              <span className="sg-mouse-wheel" />
            </div>
            <div>
              <p className="sg-scroll-copy">
                {scrollPrompt} <span className="sg-scroll-arrow" aria-hidden="true">↓</span>
              </p>
              <p className="sg-scroll-sub">Use your scroll wheel, or press P for hands-free autoplay.</p>
            </div>
          </div>

          <div className="sg-scroll-track" aria-hidden="true">
            <div className="sg-scroll-fill" style={{ width: `${Math.max(4, fogScrollPct)}%` }} />
          </div>

          <div className="sg-scroll-actions">
            {hasMoreScroll && (
              <button
                type="button"
                className="sg-scroll-btn primary"
                onClick={() =>
                  window.scrollBy({ top: Math.round(window.innerHeight * 0.72), behavior: "smooth" })
                }
              >
                ↓ Scroll next
              </button>
            )}
            <button
              type="button"
              className="sg-scroll-btn"
              onClick={() => window.dispatchEvent(new KeyboardEvent("keydown", { key: "p", bubbles: true }))}
            >
              ▶ Auto-play (P)
            </button>
            <button
              type="button"
              className="sg-scroll-btn"
              onClick={() => onGoTo(controlRoomHref)}
            >
              Control Room →
            </button>
          </div>
        </div>
      </div>
    );
  }

  // After the crash simulation finishes on /fog-test, ALWAYS prompt clearly with Control Room -> Driver POV!
  if (isFogFilm && fogPhase === "ended") {
    return (
      <div data-sg-guardian className="sg-curtain" onClick={(e) => e.stopPropagation()}>
        <div className="sg-stage">
          <div className="sg-arrive" style={{ width: 156, height: 190, flexShrink: 0 }}>
            <Robot mood="cheer" aim={null} />
          </div>
          <div className="sg-speak sg-sketch-card sg-dark-card" style={{ width: "100%", padding: "24px 26px" }}>
            <span className="sg-tape" aria-hidden="true" />
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
              <p className="sg-eyebrow">GUARDIAN · SIMULATION COMPLETE</p>
              <button type="button" className="sg-close-btn" onClick={onClose} aria-label="Close guide">
                ×
              </button>
            </div>
            <h2 style={{ margin: "10px 0 0", fontSize: 22, lineHeight: 1.25, fontWeight: 700 }}>
              The car behind was warned 300 m early!
            </h2>
            <p style={{ margin: "10px 0 0", fontSize: 13.5, lineHeight: 1.5, color: "#cbd5e1" }}>
              Next in the journey: open the <strong>Highway Control Room</strong> to watch the alarm &amp; response
              pipeline — then jump right into the <strong>Driver POV Cockpit</strong> with live maps and fog alerts.
            </p>
            {!redirectPaused && redirectSec !== null && (
              <p style={{ margin: "10px 0 0", fontSize: 12.5, fontWeight: 700, color: "#f2c483" }}>
                Taking you to {signedIn === true ? "Control Room" : "Sign In"} in {redirectSec}s…
              </p>
            )}
            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10, marginTop: 18 }}>
              <button
                type="button"
                className="sg-btn-primary"
                onClick={() => onGoTo(controlRoomHref)}
              >
                {signedIn === true ? "Go to Highway Control Room →" : "Sign in to Control Room →"}
              </button>
              <button
                type="button"
                className="sg-btn-secondary"
                onClick={() => onGoTo("/driver")}
              >
                Jump to Driver POV
              </button>
              {!redirectPaused && (
                <button
                  type="button"
                  className="sg-btn-secondary"
                  onClick={() => setRedirectPaused(true)}
                >
                  Stay here
                </button>
              )}
              <button
                type="button"
                className="sg-btn-secondary"
                onClick={() => {
                  const replay = findTargetElement([{ selector: "button.fg-button", textIncludes: "Replay" }]);
                  setRedirectPaused(false);
                  setRedirectSec(null);
                  setFogPhase("playing");
                  if (replay) replay.click();
                  else onGoTo("/fog-test");
                }}
              >
                ↺ Replay
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (!place || pressedSig === activeTargetSig) return null;

  const { robot, bubble, side, ring, compact, spec, portalRoot } = place;
  const activeText = spec?.text ?? step.text;
  const activeHint = spec?.clickHint ?? step.clickHint;
  const activeMood = spec?.mood ?? step.mood;
  const jumpKey = `${step.id}:${spec?.textIncludes ?? spec?.selector ?? "corner"}:${ring ? `${ring.x}:${ring.y}` : "corner"}:${side}`;

  // Clean, zero-clipping top-layer guide inside an open native <dialog.ac> (AccidentPopup)
  if (portalRoot) {
    return createPortal(
      <div
        data-sg-guardian
        onClick={(e) => e.stopPropagation()}
        style={{
          position: "fixed",
          left: "50%",
          transform: "translateX(-50%)",
          bottom: 18,
          zIndex: 9999,
          display: "flex",
          alignItems: "flex-end",
          gap: 10,
          maxWidth: "min(440px, calc(100vw - 40px))",
          pointerEvents: "none",
        }}
      >
        <div style={{ width: 68, height: 84, flexShrink: 0 }} aria-hidden="true">
          <Robot mood={activeMood} aim={null} />
        </div>
        <aside
          aria-label="Guardian guide"
          className="sg-speak sg-sketch-card sg-dark-card sg-bubble-card"
          style={{ width: "100%", maxWidth: 340 }}
        >
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
            <p className="sg-eyebrow">GUARDIAN · STEP {step.step}/{step.total}</p>
            <button
              type="button"
              className="sg-close-btn"
              style={{ width: 26, height: 26, fontSize: 15 }}
              onClick={onClose}
              aria-label="Minimize guide"
            >
              ×
            </button>
          </div>
          <p className="sg-bubble-text">{activeText}</p>
          {activeHint && <span className="sg-click-pill">👆 {activeHint}</span>}
          <div className="sg-bubble-actions">
            {step.nextRoute && (
              <button type="button" className="sg-btn-primary" onClick={onNext}>
                {step.nextLabel ?? "Next →"}
              </button>
            )}
          </div>
        </aside>
      </div>,
      portalRoot
    );
  }

  const overlayContent = (
    <div data-sg-guardian onClick={(e) => e.stopPropagation()}>
      {ring && (
        <>
          <SpotlightVeil key={`veil:${jumpKey}`} ring={ring} />
          <div
            key={`ring:${jumpKey}`}
            aria-hidden="true"
            className="sg-ring"
            style={{ left: ring.x - 8, top: ring.y - 8, width: ring.w + 16, height: ring.h + 16 }}
          />
        </>
      )}

      {!compact && (
        <div
          aria-hidden="true"
          className="sg-robot-layer"
          style={{ left: robot.x, top: robot.y, width: robot.w, height: robot.h }}
        >
          <div key={jumpKey} className="sg-teleport" style={{ width: "100%", height: "100%" }}>
            <Robot mood={activeMood} aim={ring ? AIM[side] : null} mirror={side === "left"} />
          </div>
          <span key={`burst:${jumpKey}`} className="sg-burst" />
        </div>
      )}

      <aside
        aria-label="Guardian guide"
        className="sg-bubble-layer"
        style={
          compact
            ? { left: 12, right: 12, bottom: 12 }
            : {
                left: bubble.x,
                top: bubble.y,
                width: bubble.w,
                height: bubble.h,
                justifyContent: step.stay || bubble.y < robot.y ? "flex-end" : "flex-start",
              }
        }
      >
        <div
          key={`card:${activeTargetSig}`}
          role="status"
          className={`sg-speak sg-sketch-card sg-bubble-card${dark ? " sg-dark-card" : ""}`}
        >
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
            <p className="sg-eyebrow">
              GUARDIAN · STEP {step.step}/{step.total}
            </p>
            <button
              type="button"
              className="sg-close-btn"
              style={{ width: 26, height: 26, fontSize: 15 }}
              onClick={onClose}
              aria-label="Minimize guide"
              title="Minimize guide"
            >
              ×
            </button>
          </div>

          <p className="sg-bubble-text">{activeText}</p>

          {activeHint && ring && <span className="sg-click-pill">👆 {activeHint}</span>}

          {step.lines && (
            <ol className="sg-todo">
              {step.lines.map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ol>
          )}

          <div className="sg-bubble-actions">
            {step.helperButton && (
              <button
                type="button"
                className="sg-btn-secondary"
                onClick={() => step.helperButton!.run((h) => router.push(h))}
              >
                {step.helperButton.label}
              </button>
            )}
            {step.nextRoute && (
              <button type="button" className="sg-btn-primary" onClick={onNext}>
                {step.nextLabel ?? "Next →"}
              </button>
            )}
          </div>
        </div>
      </aside>
    </div>
  );

  return overlayContent;
}

export default function SygnalGuardian() {
  const pathname = usePathname();
  const router = useRouter();

  const mode = useSyncExternalStore(
    subscribe,
    () => readMode(pathname),
    (): Mode => "off"
  );
  const told = useSyncExternalStore(
    subscribe,
    () => readTold().join(","),
    () => ""
  );

  const [signedIn, setSignedIn] = useState<boolean | null>(null);

  // Keep auth status fresh while the Guardian flow is active so Control Room CTA routes cleanly
  useEffect(() => {
    if (mode !== "on") return;
    let active = true;
    fetch("/api/auth/session")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (active) setSignedIn(Boolean(data?.user));
      })
      .catch(() => {
        if (active) setSignedIn(false);
      });
    return () => {
      active = false;
    };
  }, [mode, pathname]);

  // Close on Escape
  useEffect(() => {
    if (mode === "off") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") writeMode("off");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mode]);

  const currentStep = FLOW_STEPS.find((s) => s.routeMatch(pathname)) ?? FLOW_STEPS[0];
  const dark = isDarkRoute(pathname);
  const film = isFilmRoute(pathname);
  const toldList = told ? told.split(",") : [];
  const chapterKey = `${currentStep.step}:${currentStep.id}`;
  const needsIntro = Boolean(currentStep.introText) && !toldList.includes(chapterKey);

  const handleClose = useCallback(() => writeMode("off"), []);
  const handleStart = useCallback(() => writeMode("on"), []);
  const handleIntroDone = useCallback(() => markTold(chapterKey), [chapterKey]);
  const handleGoTo = useCallback((href: string) => router.push(href), [router]);
  const handleNext = useCallback(() => {
    if (!currentStep.nextRoute) return;
    if (currentStep.nextRoute === "/dashboard" && signedIn === false) {
      router.push("/login");
      return;
    }
    router.push(currentStep.nextRoute);
  }, [currentStep.nextRoute, router, signedIn]);

  // Keep /intro and /fog-test completely clean unless user actively started the Guardian flow
  if (mode === "off") {
    if (film) return null;
    const centerOnRoadWall = pathname === "/dashboard";
    return (
      <button
        type="button"
        data-sg-guardian
        onClick={() => writeMode("on")}
        className={`sg-launcher${dark ? " sg-dark-card" : ""}${centerOnRoadWall ? " sg-pos-center" : ""}`}
        aria-label="Ask the Guardian"
      >
        <div style={{ width: 32, height: 38, flexShrink: 0 }}>
          <Robot mood="wave" aim={null} />
        </div>
        <span>Ask the Guardian</span>
      </button>
    );
  }

  if (mode === "ask") {
    return <AskModal onStart={handleStart} onClose={handleClose} />;
  }

  if (needsIntro) {
    return (
      <ChapterIntro
        key={chapterKey}
        step={currentStep}
        dark={dark}
        onDone={handleIntroDone}
        onClose={handleClose}
      />
    );
  }

  return (
    <PointingOverlay
      key={currentStep.id}
      step={currentStep}
      dark={dark}
      signedIn={signedIn}
      onClose={handleClose}
      onNext={handleNext}
      onGoTo={handleGoTo}
    />
  );
}
