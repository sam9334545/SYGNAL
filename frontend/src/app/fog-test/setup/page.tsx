"use client";

import { useEffect, useState, type FormEvent } from "react";
import { DEFAULT_ROAD, DIRECTIONS, parseRoad } from "@/lib/ahead/road";
import "./setup.css";

/** the detector treats the same stretch within a minute as the same accident */
const REPEAT_MS = 60_000;
type Check = { state: "checking" | "ready" | "signed-out" | "offline" } | { state: "wait"; seconds: number };

/** Where the accident happens. Start opens the film in live mode with these values. */
export default function SetupPage() {
  const [error, setError] = useState("");
  const [road, setRoad] = useState({ highway: DEFAULT_ROAD.highway, km: String(DEFAULT_ROAD.km), direction: DEFAULT_ROAD.direction as string, place: "" });
  const [check, setCheck] = useState<Check>({ state: "checking" });

  // says before the take whether it will work, so nothing fails in the middle of a recording
  useEffect(() => {
    const look = async () => {
      const res = await fetch("/api/ahead/accident/latest").catch(() => null);
      if (!res) return setCheck({ state: "offline" });
      if (res.status === 401 || res.status === 403) return setCheck({ state: "signed-out" });
      if (!res.ok) return setCheck({ state: "offline" });
      const { incident, now } = (await res.json()) as { incident: { reportedAt: string } | null; now: number };
      const left = incident ? REPEAT_MS - (now - Date.parse(incident.reportedAt)) : 0;
      setCheck(left > 0 ? { state: "wait", seconds: Math.ceil(left / 1000) } : { state: "ready" });
    };
    const first = setTimeout(look, 0);
    const timer = setInterval(look, 2000);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, []);

  function start(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = parseRoad(road);
    if (!parsed) return setError("Enter a highway name and a kilometre between 1 and 2000.");
    const query = new URLSearchParams({ live: "1", highway: parsed.highway, km: String(parsed.km), direction: parsed.direction, place: parsed.place });
    // a full load, so the film starts clean
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.assign(`/fog-test?${query}`);
  }

  const set = (key: keyof typeof road) => (e: { target: { value: string } }) => setRoad({ ...road, [key]: e.target.value });

  return (
    <main className="su">
      <form onSubmit={start}>
        <h1>Where is the accident?</h1>
        <label>
          Highway
          <input name="highway" value={road.highway} onChange={set("highway")} />
        </label>
        <div className="su-two">
          <label>
            Kilometre
            <input name="km" type="number" step="0.1" min="1" max="2000" value={road.km} onChange={set("km")} />
          </label>
          <label>
            Direction
            <select name="direction" value={road.direction} onChange={set("direction")}>
              {DIRECTIONS.map((d) => <option key={d}>{d}</option>)}
            </select>
          </label>
        </div>
        <label>
          Nearest place (optional)
          <input name="place" placeholder="Sinnar" value={road.place} onChange={set("place")} />
        </label>
        {error && <p role="alert" className="su-ready" style={{ color: "#ff8b86" }}>{error}</p>}
        <button type="submit">Start</button>
        {/* nothing is shown when all is well, so the video stays clean */}
        {check.state !== "ready" && (
          <p className="su-ready" role="status" style={{ color: check.state === "checking" ? "#a59c8f" : "#ffc46b" }}>
            <i aria-hidden="true" />
            {check.state === "checking" && "Checking the control room"}
            {check.state === "offline" && "The control room is not answering."}
            {check.state === "signed-out" && <span><a href="/login">Sign in to the control room</a> first.</span>}
            {check.state === "wait" && `Last accident is too recent. Wait ${check.seconds} s.`}
          </p>
        )}
        <small>Cars are simulated. Detection runs on AWS and real Telegram messages are sent. Press P on the next screen.</small>
      </form>
      <div className="su-scene" aria-hidden="true">
        <div className="su-tar" />
        <div className="su-stone">
          <div className="su-cap">{road.highway || "NH"}</div>
          <p className="su-kmno">{road.km || "0"}<span>km</span></p>
          <p className="su-where">{road.place || road.direction}</p>
        </div>
      </div>
      <div className="su-fog" aria-hidden="true" />
    </main>
  );
}
