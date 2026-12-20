"use client";

import { useEffect, useRef, useState } from "react";
import "./fog.css";
import type { AccidentAlert, Delivery } from "@/lib/ahead/accident";
import { DEFAULT_ROAD, parseRoad } from "@/lib/ahead/road";
import { createSound, type Sound } from "./sound";
import { ALERT, BRAKE, CRUISE, END, frameAt, IMPACT, RING, TOWER, travelAt } from "./story";

// Look test: a night highway with ray-marched fog. Headlights, tail lights and street lamps
// all scatter inside the fog. Nothing here is video or a picture.

const VERT = `#version 300 es
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

const FRAG = `#version 300 es
precision highp float;
precision highp sampler3D;
uniform vec2 uRes;
uniform float uTime, uTravel, uDist, uVis, uSpeed, uWreck, uCrack, uAlert, uJolt, uShot, uPhone;
uniform sampler3D uNoise;
out vec4 outColor;

const float LANE = -1.85;

float box(vec3 p, vec3 b, float r) {
  vec3 q = abs(p) - b + r;
  return length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0) - r;
}

// x: distance, y: material
vec2 truck(vec3 p) {
  vec3 q = p - vec3(LANE, 0.0, uDist);
  vec2 res = vec2(box(q - vec3(0.0, 2.25, 3.1), vec3(1.25, 1.15, 3.0), 0.08), 1.0);
  float frame = box(q - vec3(0.0, 0.95, 3.0), vec3(1.05, 0.14, 2.9), 0.03);
  frame = min(frame, box(q - vec3(0.0, 0.68, 0.12), vec3(1.2, 0.07, 0.07), 0.02));
  frame = min(frame, box(vec3(abs(q.x) - 0.92, q.y - 0.62, q.z - 0.3), vec3(0.24, 0.3, 0.03), 0.01));
  if (frame < res.x) res = vec2(frame, 2.0);
  vec3 w = vec3(abs(q.x) - 1.0, q.y - 0.52, abs(q.z - 1.55) - 0.6);
  float wheel = max(length(w.yz) - 0.52, abs(w.x) - 0.2) - 0.02;
  if (wheel < res.x) res = vec2(wheel, 3.0);
  return res;
}

float hash(float n) { return fract(sin(n) * 4375.5453); }

vec3 behind();
vec3 officeBase() { return vec3(-30.0, 0.0, uDist + 46.0); }

// one row of trees and bushes, drawn on an upright sheet beside the road (cheap: no marching)
bool treeRow(float y, float along, float spacing, float seed) {
  if (y > 9.5) return false;
  float n = texture(uNoise, vec3(along * 0.11, y * 0.11, seed)).r - 0.5 + (texture(uNoise, vec3(along * 0.47, y * 0.47, seed)).r - 0.5) * 0.6;
  if (y < 0.7 + n * 2.6) return true; // undergrowth
  float first = floor(along / spacing) - 1.0;
  for (int i = 0; i < 3; i++) {
    float cell = first + float(i);
    float h = hash(cell * 91.7 + seed * 7.3);
    float k = hash(cell * 37.1 + seed * 3.9);
    float dz = along - (cell + 0.5 + (k - 0.5) * 0.5) * spacing;
    float top = 3.8 + k * 2.8;
    if (abs(dz) < 0.24 - y * 0.012 && y < top) return true;
    if (length(vec2(dz, (y - top - 0.4) * 1.2)) < 1.7 + h * 1.5 + n * 3.0) return true;
  }
  return false;
}

// nearest tree along the ray, closer than tMax
float trees(vec3 ro, vec3 rd, float tMax) {
  float side = rd.x < 0.0 ? -1.0 : 1.0;
  for (int r = 0; r < 4; r++) {
    float rowX = 9.2 + float(r) * 4.3;
    float t = (side * rowX - ro.x) / (abs(rd.x) < 1e-4 ? 1e-4 : rd.x);
    if (t <= 0.0 || t >= tMax || t > 150.0) continue;
    vec3 p = ro + rd * t;
    if (treeRow(p.y, p.z + uTravel, 7.0 + float(r) * 0.4, side * 2.0 + float(r) * 3.1)) return t;
  }
  return -1.0;
}

vec2 wreck(vec3 p) {
  vec3 q = p - vec3(LANE, 0.0, uDist - 2.15);
  q.xz = mat2(0.97, 0.24, -0.24, 0.97) * q.xz;
  float bent = smoothstep(0.7, 2.0, q.z);
  q.y -= bent * (0.16 + 0.12 * sin(q.x * 7.0));
  float body = box(q - vec3(0.0, 0.72, -0.05), vec3(0.86, 0.3, 1.95), 0.2);
  body = min(body, box(q - vec3(0.0, 1.17, -0.45), vec3(0.74, 0.28, 0.95), 0.22));
  body += bent * 0.05 * sin(q.x * 17.0) * sin(q.y * 21.0);
  vec3 w = vec3(abs(q.x) - 0.78, q.y - 0.34, abs(q.z) - 1.3);
  float wheel = max(length(w.yz) - 0.33, abs(w.x) - 0.11) - 0.02;
  return body < wheel ? vec2(body * 0.8, 5.0) : vec2(wheel, 3.0);
}

// other cars that have stopped around the crash
vec2 parked(vec3 p, vec2 at) {
  vec3 q = p - vec3(at.x, 0.0, uDist + at.y);
  float bound = length(q.xz) - 3.0;
  if (bound > 0.5) return vec2(bound, 5.0);
  float body = box(q - vec3(0.0, 0.72, 0.0), vec3(0.86, 0.3, 1.95), 0.2);
  body = min(body, box(q - vec3(0.0, 1.17, -0.25), vec3(0.74, 0.28, 0.95), 0.22));
  vec3 w = vec3(abs(q.x) - 0.78, q.y - 0.34, abs(q.z) - 1.3);
  float wheel = max(length(w.yz) - 0.33, abs(w.x) - 0.11) - 0.02;
  return body < wheel ? vec2(body, 5.0) : vec2(wheel, 3.0);
}

vec2 office(vec3 p) {
  vec3 q = p - officeBase();
  float bound = length(q.xz - vec2(-1.0, 3.0)) - 19.0;
  if (bound > 0.5) return vec2(bound, 7.0);
  float d = box(q - vec3(0.0, 6.0, 0.0), vec3(8.0, 6.0, 3.5), 0.2);
  d = min(d, box(q - vec3(-12.5, 4.5, 3.0), vec3(3.5, 4.5, 3.5), 0.2));
  d = min(d, box(q - vec3(-3.0, 9.0, 10.0), vec3(3.5, 9.0, 3.0), 0.3));
  d = min(d, box(q - vec3(11.5, 3.5, 2.0), vec3(2.6, 3.5, 3.0), 0.2));
  vec2 res = vec2(d, 7.0);
  // our own receiving tower beside the campus, dishes turned towards the road tower
  vec3 m = q - vec3(12.0, 0.0, -5.0);
  float mast = max(length(m.xz) - mix(0.7, 0.22, clamp(m.y / 22.0, 0.0, 1.0)), abs(m.y - 11.0) - 11.0);
  for (int i = 0; i < 3; i++) {
    vec3 c = m - vec3(0.7, 14.0 + float(i) * 3.4, 0.0);
    mast = min(mast, max(length(c.yz) - (1.5 - float(i) * 0.25), abs(c.x - dot(c.yz, c.yz) * 0.18) - 0.1) * 0.8);
    mast = min(mast, box(m - vec3(0.0, 14.0 + float(i) * 3.4, 0.0), vec3(0.8, 0.1, 0.1), 0.02));
  }
  if (mast < res.x) res = vec2(mast, 8.0);
  return res;
}

vec3 towerBase() { return vec3(30.0, 0.0, uDist + 34.0); }

// the car behind, still driving towards the crash at 72 km/h
vec3 behind() { return vec3(LANE, 1.2, uDist - 400.0 + max(uShot - 0.68, 0.0) * 440.0); }

// the warning's way: our mast, the road tower, the car behind. Measured in metres flown.
const float LEG1 = 49.0;
const float LEG2 = 326.0;
vec3 route(float m) {
  vec3 to = towerBase() + vec3(0.0, 28.6, 0.0);
  if (m < LEG1) {
    float f = m / LEG1;
    return mix(officeBase() + vec3(12.0, 22.6, -5.0), to, f) + vec3(0.0, 4.0 * sin(f * 3.14159), 0.0);
  }
  return mix(to, behind(), (m - LEG1) / LEG2);
}
float flown() {
  float x = clamp((uShot - 0.7) / 0.26, 0.0, 1.0);
  return LEG1 * smoothstep(0.55, 0.68, uShot) + LEG2 * x * x * x * (x * (x * 6.0 - 15.0) + 10.0);
}

// steel lattice mast with antenna panels
vec2 tower(vec3 p) {
  vec3 q = p - towerBase();
  float bound = max(length(q.xz) - 4.0, q.y - 33.0);
  if (bound > 0.3) return vec2(bound + 0.1, 6.0);
  float w = mix(2.3, 0.6, clamp(q.y / 28.0, 0.0, 1.0));
  vec2 a = abs(q.xz);
  float out_ = max(a.x, a.y) - w;
  float side = min(a.x, a.y);
  float cell = 3.2;
  float ym = mod(q.y, cell);
  float d = length(a - w) - 0.13;
  d = min(d, length(vec2(out_, min(ym, cell - ym))) - 0.07);
  d = min(d, length(vec2(out_, (side - w * abs(ym / cell * 2.0 - 1.0)) * 0.6)) - 0.05);
  d = max(d, q.y - 28.0);
  d = min(d, box(vec3(a.x - 1.0, q.y - 27.2, q.z), vec3(0.12, 1.0, 0.34), 0.04));
  d = min(d, box(vec3(q.x, q.y - 27.2, a.y - 1.0), vec3(0.34, 1.0, 0.12), 0.04));
  d = min(d, max(length(q.xz) - 0.09, abs(q.y - 29.5) - 2.0));
  return vec2(d * 0.75, 6.0);
}

float lampZ(float z) { return floor((z + uTravel) / 36.0 + 0.5) * 36.0 - uTravel; }

float capsule(vec3 p, vec3 a, vec3 b, float r) {
  vec3 pa = p - a, ba = b - a;
  return length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0)) - r;
}

// the street lamps stand on these
float lampPost(vec3 p) {
  vec3 q = vec3(p.x, p.y, p.z - lampZ(p.z));
  return min(capsule(q, vec3(7.7, 0.0, 0.0), vec3(7.7, 7.3, 0.0), 0.09), capsule(q, vec3(7.7, 7.3, 0.0), vec3(6.5, 7.7, 0.0), 0.07));
}

vec2 map(vec3 p) {
  vec2 a = truck(p), b;
  if (uWreck > 0.5) {
    b = wreck(p);
    if (b.x < a.x) a = b;
    b = parked(p, vec2(1.9, -10.0));
    if (b.x < a.x) a = b;
    b = parked(p, vec2(-4.6, -7.0));
    if (b.x < a.x) a = b;
  }
  if (uShot >= 0.0) {
    b = tower(p);
    if (b.x < a.x) a = b;
    b = office(p);
    if (b.x < a.x) a = b;
    b = vec2(lampPost(p), 2.0);
    if (b.x < a.x) a = b;
    if (uShot > 0.66) {
      b = parked(p, vec2(LANE, behind().z - uDist));
      if (b.x < a.x) a = b;
    }
  }
  return a;
}

vec3 normalAt(vec3 p) {
  vec2 e = vec2(0.015, -0.015);
  return normalize(e.xyy * map(p + e.xyy).x + e.yyx * map(p + e.yyx).x +
                   e.yxy * map(p + e.yxy).x + e.xxx * map(p + e.xxx).x);
}

float extinction() { return 3.0 / uVis; }

float density(vec3 p) {
  vec3 w = p + vec3(uTime * 1.4, sin(uTime * 0.4 + p.z * 0.11) * 0.7, uTravel);
  float n = texture(uNoise, w * vec3(0.035, 0.09, 0.035)).r * 0.65 +
            texture(uNoise, w * vec3(0.12, 0.2, 0.12) + uTime * 0.012).r * 0.35;
  return extinction() * clamp(0.1 + 3.6 * (n - 0.27), 0.04, 2.4) * exp(-max(p.y - 1.0, 0.0) * 0.14);
}

// low-beam cone from one headlamp
vec3 headlight(vec3 p, float side) {
  vec3 o = vec3(LANE + side * 0.72, 0.72, uShot < 0.0 ? 1.9 : behind().z + 1.9);
  vec3 v = p - o;
  float d = length(v);
  float cone = smoothstep(0.82, 0.995, dot(v / d, normalize(vec3(0.0, -0.035, 1.0))));
  return (uShot < 0.0 ? 1.0 : smoothstep(0.66, 0.7, uShot)) * vec3(1.0, 0.88, 0.66) * cone * smoothstep(1.0, 9.0, d) * 135.0 / (14.0 + d * d);
}

vec3 tailPos(float side) { return vec3(LANE + side * 0.93, 1.0, uDist - 0.05); }

vec3 lampLight(vec3 p) {
  vec3 v = vec3(6.5, 7.5, lampZ(p.z)) - p;
  float d2 = dot(v, v);
  float cone = smoothstep(0.45, 0.85, v.y / sqrt(d2));
  return vec3(1.0, 0.52, 0.14) * cone * 34.0 / (4.0 + d2);
}

// glow of a small bright lamp seen through fog, along a ray up to tMax
vec3 glow(vec3 ro, vec3 rd, float tMax, vec3 pos, vec3 col, float fade) {
  float t = dot(pos - ro, rd);
  if (t <= 0.0) return vec3(0.0);
  float miss = length(pos - ro - rd * t);
  float seen = step(t - 0.4, tMax);
  float d = length(pos - ro);
  float core = smoothstep(0.11, 0.05, miss) * exp(-d * extinction() * fade);
  float halo = exp(-miss * miss * 5.0) * 0.5 + exp(-miss * 1.6) * 0.12;
  return col * (core * 5.0 + halo * exp(-d * extinction() * fade * 0.8)) * seen;
}

vec3 lamps(vec3 ro, vec3 rd, float tMax) {
  vec3 c = vec3(0.0);
  vec3 red = vec3(1.0, 0.035, 0.015);
  float pulse = 0.75 + 0.25 * step(0.0, sin(uTime * 5.5)); // hazard flashers
  c += glow(ro, rd, tMax, tailPos(-1.0), red * pulse, 0.42);
  c += glow(ro, rd, tMax, tailPos(1.0), red * pulse, 0.42);
  for (int i = 0; i < 3; i++) {
    float z = lampZ(ro.z + float(i) * 36.0);
    c += glow(ro, rd, tMax, vec3(6.5, 7.5, z), vec3(1.0, 0.55, 0.16) * 0.7, 0.4);
  }
  if (uWreck > 0.5) {
    float flash = step(0.0, sin(uTime * 7.5));
    for (float s2 = -1.0; s2 < 2.0; s2 += 2.0)
      c += glow(ro, rd, tMax, vec3(LANE + s2 * 0.72, 0.84, uDist - 4.2), vec3(1.0, 0.45, 0.03) * flash, 0.45);
    for (float s2 = -1.0; s2 < 2.0; s2 += 2.0) {
      c += glow(ro, rd, tMax, vec3(1.9 + s2 * 0.72, 0.84, uDist - 12.0), vec3(1.0, 0.45, 0.03) * flash, 0.45);
      c += glow(ro, rd, tMax, vec3(-4.6 + s2 * 0.72, 0.84, uDist - 9.0), vec3(1.0, 0.45, 0.03) * flash, 0.45);
    }
  }
  if (uShot > 0.66)
    for (float s2 = -1.0; s2 < 2.0; s2 += 2.0)
      c += glow(ro, rd, tMax, behind() + vec3(s2 * 0.66, -0.46, 2.05), vec3(1.0, 0.86, 0.62) * 1.6, 0.2);
  return c;
}

// each stopped vehicle's location going up to the tower, then the warning spreading out
vec3 signals(vec3 ro, vec3 rd) {
  vec3 to = towerBase() + vec3(0.0, 28.6, 0.0);
  vec3 c = vec3(0.0);
  float up = clamp((uShot - 0.05) / 0.12, 0.0, 1.0);
  for (int car = 0; car < 4; car++) {
    vec3 from = car == 0 ? vec3(LANE, 3.6, uDist + 3.0) : car == 1 ? vec3(LANE, 1.6, uDist - 3.0)
              : car == 2 ? vec3(1.9, 1.6, uDist - 10.0) : vec3(-4.6, 1.6, uDist - 7.0);
    for (int i = 0; i < 5; i++) {
      float f = fract(uTime * 0.42 + float(i) / 5.0 + float(car) * 0.047);
      if (uShot > 0.66) continue;
      if (f > up) continue;
      vec3 v = mix(from, to, f) - ro;
      float along = dot(v, rd);
      float miss = length(v - rd * along);
      c += vec3(1.0, 0.25, 0.1) * step(0.0, along) * (exp(-miss * miss * 16.0) * 1.3 + exp(-miss * 3.0) * 0.08);
    }
  }
  vec3 desk = officeBase() + vec3(12.0, 22.0, -5.0);
  c += glow(ro, rd, 1e4, desk + vec3(0.0, 0.6, 0.0), vec3(1.0, 0.05, 0.02) * step(0.0, sin(uTime * 3.0)) * (1.0 - smoothstep(0.54, 0.58, uShot)), 0.12);
  float there = smoothstep(0.29, 0.32, uShot) * (1.0 - smoothstep(0.56, 0.62, uShot));
  for (int i = 0; i < 9; i++) {
    float f = fract(uTime * 0.45 + float(i) / 9.0);
    vec3 point = mix(to, desk, f);
    point.y += sin(f * 3.14159) * 4.0;
    vec3 v = point - ro;
    float along = dot(v, rd);
    float miss = length(v - rd * along);
    c += vec3(0.35, 0.75, 1.0) * there * step(0.0, along) * (exp(-miss * miss * 9.0) * 1.3 + exp(-miss * 2.5) * 0.08);
  }

  // the warning itself: one bright dot with a tail, and the camera follows it
  float lit = smoothstep(0.53, 0.56, uShot);
  float m = flown();
  for (int i = 0; i < 9; i++) {
    float k = float(i) / 9.0;
    vec3 v = route(max(m - float(i) * 0.8, 0.0)) - ro;
    float along = dot(v, rd);
    float miss = length(v - rd * along);
    float size = mix(7.0, 60.0, k);
    c += vec3(1.0, 0.62, 0.16) * lit * step(0.0, along) * (1.0 - k) * (exp(-miss * miss * size) * 1.5 + (i == 0 ? exp(-miss * 2.2) * 0.35 : 0.0));
  }

  // rings closing in on our tower: it is receiving
  float rt = (desk.y - ro.y) / (abs(rd.y) < 1e-4 ? 1e-4 : rd.y);
  if (rt > 0.0 && rt < 300.0) {
    float rr = length((ro + rd * rt).xz - desk.xz);
    float w = min(fwidth(rr), 1.5);
    for (int i = 0; i < 3; i++) {
      float f = fract(uTime * 0.4 + float(i) / 3.0);
      float e = abs(rr - 1.0 - (1.0 - f) * 9.0);
      c += vec3(0.35, 0.75, 1.0) * there * f * smoothstep(w * 1.7 + 0.05, w * 0.4, e) * 0.8;
    }
  }

  // thin flat rings spreading out level from the antennas
  float out_ = smoothstep(0.67, 0.7, uShot) * (1.0 - smoothstep(0.78, 0.84, uShot));
  float t = (26.5 - ro.y) / (abs(rd.y) < 1e-4 ? 1e-4 : rd.y);
  float r = length((ro + rd * clamp(t, 0.0, 400.0)).xz - towerBase().xz);
  float px = min(fwidth(r), 2.5);
  if (t > 0.0 && t < 300.0) {
    for (int i = 0; i < 5; i++) {
      float f = fract(uTime * 0.16 + float(i) / 5.0);
      float e = abs(r - 3.0 - f * 46.0);
      float line = smoothstep(px * 1.7, px * 0.4, e) + exp(-e * 1.3) * 0.07;
      c += vec3(0.92, 0.96, 1.0) * out_ * min((1.0 - f) * 1.8, 1.0) * line * 0.85;
    }
  }
  return c;
}

vec3 sky(vec3 rd) { return vec3(0.010, 0.015, 0.025) + 0.012 * max(rd.y, 0.0); }

const vec3 MOON = vec3(-0.506, 0.557, -0.658);
float moonlit = 1.0; // 0 in the shadow of a tree

vec3 litByAll(vec3 p, vec3 n, vec3 albedo) {
  vec3 c = albedo * vec3(0.02, 0.028, 0.042);
  for (float s = -1.0; s < 2.0; s += 2.0) {
    vec3 l = normalize(vec3(LANE + s * 0.72, 0.72, uShot < 0.0 ? 1.9 : behind().z + 1.9) - p);
    c += albedo * headlight(p, s) * max(dot(n, l), 0.0);
    vec3 tv = tailPos(s) - p;
    c += albedo * vec3(1.0, 0.04, 0.02) * max(dot(n, normalize(tv)), 0.0) * 1.6 / (0.4 + dot(tv, tv));
  }
  c += albedo * lampLight(p) * max(n.y, 0.25);
  if (uShot >= 0.0) c += albedo * (vec3(0.14, 0.19, 0.3) * (0.15 + moonlit * max(dot(n, MOON), 0.0)));
  return c;
}

vec3 shadeRoad(vec3 p, vec3 rd) {
  float z = p.z + uTravel;
  float grain = texture(uNoise, vec3(p.x, 0.0, z) * 0.9).r;
  float patchy = texture(uNoise, vec3(p.x * 0.13, 0.3, z * 0.045)).r;
  bool shoulder = abs(p.x) > 4.6;
  vec3 albedo = vec3(shoulder ? 0.05 : 0.035) * (0.55 + grain);
  float centre = step(abs(p.x), 0.09) * step(mod(z, 9.0), 4.0);
  float edge = step(abs(abs(p.x) - 4.0), 0.09);
  albedo = mix(albedo, vec3(0.6, 0.6, 0.55), max(centre, edge) * (0.55 + 0.45 * grain));
  vec3 c = litByAll(p, vec3(0.0, 1.0, 0.0), albedo);
  float wet = shoulder ? 0.05 : smoothstep(0.42, 0.62, patchy);
  vec3 r = reflect(rd, normalize(vec3((grain - 0.5) * 0.06, 1.0, (patchy - 0.5) * 0.05)));
  float fres = 0.04 + 0.96 * pow(1.0 - max(-rd.y, 0.0), 5.0);
  c += (lamps(p, r, 1e4) + sky(r)) * fres * wet * 0.9;
  return c;
}

// ---- The tower shot looks down on the land, so there the trees are solid and the ground has relief.

// one tree per square of land, always inside its square, so a ray can walk from square to square
const float PLOT = 6.5;
const float VERGE = 8.8;
struct Tree { vec3 at; float r; float seed; };

// id.x counts outwards from the verge; side is -1 or 1. A radius of 0 means no tree here
Tree treeIn(vec2 id, float side) {
  float a = hash(dot(id, vec2(17.3, 5.71)) + side * 3.7);
  float b = hash(dot(id, vec2(7.9, 23.17)) + side * 9.1);
  float c = hash(dot(id, vec2(29.3, 11.9)) + side * 1.3);
  float r = 1.75 + 0.95 * a;
  vec2 loose = (vec2(b, c) - 0.5) * (PLOT - 2.0 * r - 0.8);
  vec2 xz = (id + 0.5) * PLOT + loose;
  Tree tree = Tree(vec3(side * (xz.x + VERGE), 3.6 + 1.9 * c + r * 0.5, xz.y - uTravel), r, a);
  bool none = fract(a * 7.0 + c) < 0.2 || id.x < 0.0 || id.x > 3.0;
  if (side < 0.0 && abs(tree.at.z - officeBase().z + 4.0) < 34.0) none = true; // keeps the sign in view
  if (length(tree.at.xz - towerBase().xz) < 8.0) none = true;
  if (none) tree.r = 0.0;
  return tree;
}

float blend(float a, float b, float k) {
  float h = max(k - abs(a - b), 0.0) / k;
  return min(a, b) - h * h * k * 0.25;
}

// a lumpy crown, a trunk, and a bush at its foot
float treeSdf(vec3 p, Tree tree) {
  vec3 q = p - tree.at;
  float r = tree.r;
  float d = length(q * vec3(1.0, 0.65 + 0.4 * fract(tree.seed * 9.0), 1.0)) - r * 0.56;
  for (int i = 0; i < 3; i++) {
    float a = tree.seed * 40.0 + float(i) * 2.2;
    d = blend(d, length(q - r * vec3(cos(a) * 0.56, 0.5 * float(i) - 0.55, sin(a) * 0.56)) - r * (0.48 - 0.07 * float(i)), 0.35);
  }
  float b = tree.seed * 70.0;
  d = min(d, length((p - vec3(tree.at.x + cos(b) * 1.4, 0.15, tree.at.z + sin(b) * 1.4)) * vec3(1.0, 1.3, 1.0)) - 0.5 - 0.4 * tree.seed);
  if (d < 0.9) {
    vec3 w = p + vec3(0.0, 0.0, uTravel);
    d -= (texture(uNoise, w * 0.17).r - 0.45) * 1.5 + (texture(uNoise, w.zxy * 0.61).r - 0.45) * 0.95;
  }
  return min(d, max(length(q.xz) - 0.15 - 0.02 * max(2.0 - p.y, 0.0), p.y - tree.at.y));
}

Tree hitTree;

// nearest solid tree along the ray, closer than tMax
float forest(vec3 ro, vec3 rd, float tMax) {
  vec3 inv = 1.0 / (abs(rd) + 1e-5) * vec3(rd.x < 0.0 ? -1.0 : 1.0, rd.y < 0.0 ? -1.0 : 1.0, rd.z < 0.0 ? -1.0 : 1.0);
  float ya = -ro.y * inv.y, yb = (9.4 - ro.y) * inv.y;
  float low = max(min(ya, yb), 0.0), high = min(max(ya, yb), min(tMax, 170.0));
  for (int k = 0; k < 2; k++) {
    // a ray reaches the side it starts nearer to first
    float side = (k == 0) == (rd.x > 0.0) ? -1.0 : 1.0;
    float xa = (side * VERGE - ro.x) * inv.x, xb = (side * (VERGE + PLOT * 4.0) - ro.x) * inv.x;
    float t = max(low, min(xa, xb)), end = min(high, max(xa, xb));
    if (t >= end) continue;
    vec2 o = vec2(side * ro.x - VERGE, ro.z + uTravel) / PLOT;
    vec2 d = vec2(side * rd.x, rd.z) / PLOT;
    vec2 way = vec2(d.x < 0.0 ? -1.0 : 1.0, d.y < 0.0 ? -1.0 : 1.0);
    vec2 each = 1.0 / max(abs(d), 1e-5);
    vec2 id = floor(o + d * (t + 0.001));
    vec2 next = (id + max(way, 0.0) - o) * way * each;
    for (int i = 0; i < 44; i++) {
      float leave = min(min(next.x, next.y), end);
      Tree tree = treeIn(id, side);
      if (tree.r > 0.0) {
        // only look closely if the ray passes through the tree's upright cylinder
        vec2 f = ro.xz - tree.at.xz;
        float a = dot(rd.xz, rd.xz) + 1e-6, b = dot(f, rd.xz), R = tree.r + 0.65;
        float h = b * b - a * (dot(f, f) - R * R);
        if (h > 0.0) {
          h = sqrt(h);
          float s = max((-b - h) / a, t), stop_ = min((-b + h) / a, leave + 0.3);
          for (int j = 0; j < 26; j++) {
            if (s > stop_) break;
            float near = treeSdf(ro + rd * s, tree);
            if (near < 0.02 + s * 0.0012) { hitTree = tree; return s; }
            s += near * 0.62;
          }
        }
      }
      if (leave >= end) break;
      t = leave;
      if (next.x < next.y) { id.x += way.x; next.x += each.x; }
      else { id.y += way.y; next.y += each.y; }
    }
  }
  return -1.0;
}

vec3 shadeTree(vec3 p, vec3 eye) {
  vec2 e = vec2(0.09, -0.09);
  vec3 n = normalize(e.xyy * treeSdf(p + e.xyy, hitTree) + e.yyx * treeSdf(p + e.yyx, hitTree) +
                     e.yxy * treeSdf(p + e.yxy, hitTree) + e.xxx * treeSdf(p + e.xxx, hitTree));
  vec3 q = p - hitTree.at;
  bool wood = length(q.xz) < 0.24 && q.y < -hitTree.r * 0.7;
  vec3 albedo = wood ? vec3(0.07, 0.055, 0.042) : mix(vec3(0.06, 0.085, 0.045), vec3(0.11, 0.115, 0.05), hitTree.seed);
  if (!wood) albedo *= 0.45 + 1.2 * texture(uNoise, (p + vec3(0.0, 0.0, uTravel)).yzx * 1.7).r;
  // leaves deep in the crown and low down get less sky
  float open = p.y < 1.4 ? 0.6 : smoothstep(-1.1, 1.0, q.y / hitTree.r) * 0.75 + 0.25;
  open *= 0.55 + 0.45 * smoothstep(0.5, 1.05, length(q) / hitTree.r);
  // moonlight also comes through the thin edge of the crown
  float edge = pow(1.0 - abs(dot(n, normalize(p - eye))), 3.0);
  return litByAll(p, n, albedo) * open * 2.1 + albedo * vec3(0.16, 0.22, 0.32) * edge * smoothstep(-0.4, 0.8, n.y);
}

// how much moonlight reaches the ground between the trees
float shadeFromTrees(vec3 p) {
  float side = p.x < 0.0 ? -1.0 : 1.0;
  float ragged = (texture(uNoise, vec3(p.x, 0.0, p.z + uTravel) * 0.21).r - 0.45) * 2.2;
  vec2 from = p.xz + MOON.xz / MOON.y * 5.0;
  vec2 home = floor(vec2(side * from.x - VERGE, from.y + uTravel) / PLOT);
  float light = 1.0;
  for (int i = -1; i < 2; i++)
    for (int j = -1; j < 2; j++) {
      Tree tree = treeIn(home + vec2(i, j), side);
      if (tree.r <= 0.0) continue;
      float away = length(p.xz + MOON.xz / MOON.y * tree.at.y - tree.at.xz) + ragged;
      light *= 0.12 + 0.88 * smoothstep(tree.r * 0.75, tree.r * 1.35, away);
    }
  return light;
}

// dark contact patch under something standing on the road
float under(vec2 p, vec2 at, vec2 half_) {
  vec2 q = abs(p - at) - half_;
  return 1.0 - 0.8 * smoothstep(0.9, -0.25, length(max(q, 0.0)) + min(max(q.x, q.y), 0.0));
}

// noise that does not visibly repeat: each layer is turned, and drifts through the volume
float land(vec2 w, float scale, float turn) {
  vec2 q = mat2(cos(turn), sin(turn), -sin(turn), cos(turn)) * w * scale;
  return texture(uNoise, vec3(q, dot(w, vec2(0.0131, 0.0173)) + turn)).r;
}

vec3 shadeLand(vec3 p, vec3 rd, float dist) {
  vec2 w = vec2(p.x, p.z + uTravel);
  float x = abs(p.x);
  float close = 1.0 - smoothstep(18.0, 60.0, dist);
  float mid = 1.0 - smoothstep(50.0, 130.0, dist);
  float broad = land(w, 0.021, 0.5);
  float lumps = mix(0.45, land(w, 0.11, 1.1), mid);
  float grit = mix(0.45, land(w, 0.73, 2.3), close);
  float near = 1.0 - smoothstep(6.0, 24.0, dist);
  grit += ((land(w, 2.9, 0.7) - 0.45) * 0.9 + (land(w, 7.3, 1.7) - 0.45) * 0.7) * near;
  float wander = (land(w, 0.07, 0.2) - 0.45) * 1.6;
  float gravel = smoothstep(4.75, 4.95, x);
  float grass = smoothstep(5.6, 6.7, x + wander);

  // asphalt: worn wheel tracks and old repairs
  float track = exp(-pow((abs(x - 1.95) - 0.8) / 0.34, 2.0));
  vec2 slab = vec2(floor(p.x / 4.0), floor(w.y / 13.0));
  float repair = step(0.72, hash(dot(slab, vec2(13.1, 7.7))));
  vec3 albedo = vec3(0.058, 0.06, 0.066) * (0.5 + grit * 0.8 + (broad - 0.45) * 0.9);
  albedo *= (1.0 - 0.28 * track) * (1.0 - 0.3 * repair);
  float paint = max(step(x, 0.09) * step(mod(w.y, 9.0), 4.0), step(abs(x - 4.0), 0.09));
  albedo = mix(albedo, vec3(0.62, 0.62, 0.57), paint * (0.4 + 0.6 * smoothstep(0.25, 0.5, grit)));
  vec3 stones = vec3(0.12, 0.108, 0.092) * (0.35 + grit * 1.3);
  vec3 turf = mix(vec3(0.05, 0.068, 0.034), vec3(0.115, 0.1, 0.058), smoothstep(0.32, 0.62, broad * 0.6 + lumps * 0.4)) * (0.45 + grit * 1.1);
  // ploughed fields beyond the trees
  float field = smoothstep(35.0, 38.0, x + wander * 2.0);
  float plot = floor(w.y / 46.0);
  float furrow = sin((hash(plot) < 0.5 ? w.x + w.y * 0.15 : w.y - w.x * 0.2) * 3.2) * field * (1.0 - smoothstep(30.0, 95.0, dist));
  turf = mix(turf, mix(vec3(0.09, 0.072, 0.052), vec3(0.06, 0.08, 0.04), hash(plot + 4.0)) * (0.7 + lumps * 0.6), field);
  albedo = mix(mix(albedo, stones, gravel), turf, grass);

  // relief, so the moon and the lamps catch one side of every lump
  float h = 0.35;
  vec2 slope = vec2(land(w + vec2(h, 0.0), 0.11, 1.1), land(w + vec2(0.0, h), 0.11, 1.1)) - land(w, 0.11, 1.1);
  vec2 fine = vec2(land(w + vec2(0.06, 0.0), 0.73, 2.3), land(w + vec2(0.0, 0.06), 0.73, 2.3)) - land(w, 0.73, 2.3);
  vec2 tilt = slope * 7.0 * grass * mid + fine * 2.2 * close * max(gravel * 0.8, 0.12);
  tilt.x += (p.x < 0.0 ? -1.0 : 1.0) * -0.3 * smoothstep(5.0, 6.0, x) * smoothstep(8.5, 6.5, x); // the bank falls away
  tilt += vec2(0.9, 0.3) * furrow * 0.5;
  vec3 n = normalize(vec3(-tilt.x, 1.0, -tilt.y));

  moonlit = shadeFromTrees(p);
  float contact = under(p.xz, vec2(LANE, uDist + 3.0), vec2(1.2, 3.0)) * under(p.xz, vec2(LANE, uDist - 2.2), vec2(0.8, 1.9)) *
                  under(p.xz, vec2(1.9, uDist - 10.0), vec2(0.8, 1.9)) * under(p.xz, vec2(-4.6, uDist - 7.0), vec2(0.8, 1.9)) *
                  under(p.xz, behind().xz, vec2(0.8, 1.9)) * under(p.xz, towerBase().xz, vec2(2.2)) *
                  under(p.xz, officeBase().xz, vec2(8.0, 3.5));
  vec3 c = litByAll(p, n, albedo * contact) * 1.9 * mix(1.0, 0.8 + 0.2 * moonlit, grass);
  moonlit = 1.0;

  // the road is damp: puddles in the worn tracks mirror the lamps
  float wet = (1.0 - gravel) * smoothstep(0.4, 0.62, broad * 0.5 + lumps * 0.4 + track * 0.14) * (1.0 - paint * 0.7);
  vec3 r = reflect(rd, normalize(vec3((grit - 0.45) * 0.05, 1.0, (lumps - 0.45) * 0.05)));
  float fres = 0.06 + 0.94 * pow(1.0 - max(-rd.y, 0.0), 5.0);
  c += (lamps(p, r, 1e4) * 1.6 + vec3(0.05, 0.07, 0.11)) * fres * (0.12 * (1.0 - gravel) + wet) * contact;
  return c;
}

float stroke(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a, ba = b - a;
  return length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0));
}

// "SYGNAL" drawn with straight strokes; p in metres from the left end of the sign
float sign_(vec2 p) {
  float i = floor(p.x / 2.3);
  if (i < 0.0 || i > 5.0) return 0.0;
  vec2 q = vec2(p.x - i * 2.3, p.y);
  float d = 9.0;
  #define S(ax, ay, bx, by) d = min(d, stroke(q, vec2(ax * 1.6, ay * 2.4), vec2(bx * 1.6, by * 2.4)));
  if (i < 0.5) { S(1.,1.,0.,1.) S(0.,1.,0.,.5) S(0.,.5,1.,.5) S(1.,.5,1.,0.) S(1.,0.,0.,0.) }
  else if (i < 1.5) { S(0.,1.,.5,.52) S(1.,1.,.5,.52) S(.5,.52,.5,0.) }
  else if (i < 2.5) { S(1.,1.,0.,1.) S(0.,1.,0.,0.) S(0.,0.,1.,0.) S(1.,0.,1.,.45) S(1.,.45,.55,.45) }
  else if (i < 3.5) { S(0.,0.,0.,1.) S(0.,1.,1.,0.) S(1.,0.,1.,1.) }
  else if (i < 4.5) { S(0.,0.,.5,1.) S(.5,1.,1.,0.) S(.22,.42,.78,.42) }
  else { S(0.,1.,0.,0.) S(0.,0.,1.,0.) }
  return smoothstep(0.24, 0.16, d);
}

vec3 shadeObject(vec3 p, float m) {
  vec3 n = normalAt(p);
  if (m > 7.5) return litByAll(p, n, vec3(0.55, 0.58, 0.62)) + vec3(0.1, 0.16, 0.22);
  if (m > 6.5) {
    vec3 q = p - officeBase();
    vec2 face = abs(n.x) > 0.5 ? vec2(q.z, q.y) : vec2(q.x, q.y);
    vec2 cell = floor(face / vec2(1.5, 1.9));
    vec2 f = fract(face / vec2(1.5, 1.9));
    // the main block keeps its upper wall clear for the name
    bool main_ = abs(q.x) < 8.1 && q.z < 3.6;
    float window = step(0.18, f.x) * step(f.x, 0.82) * step(0.25, f.y) * step(f.y, 0.75) * step(abs(n.y), 0.5);
    if (main_) window *= step(q.y, 5.8);
    float lit = step(0.3, fract(sin(dot(cell, vec2(12.9, 78.2))) * 4375.5));
    vec3 c = litByAll(p, n, vec3(0.08, 0.1, 0.13)) + window * lit * vec3(0.55, 0.75, 0.95);
    if (main_ && n.z < -0.5) c += sign_(q.xy - vec2(-6.55, 7.4)) * vec3(2.2, 2.6, 3.0);
    // a lit edge along each roof line
    if (main_ && abs(q.y - 11.7) < 0.14 && abs(n.y) < 0.5) c += vec3(0.2, 0.8, 1.0);
    return c;
  }
  vec3 q = p - vec3(LANE, 0.0, uDist);
  vec3 albedo = m < 1.5 ? vec3(0.11, 0.09, 0.075) : m < 2.5 ? vec3(0.05) : m < 3.5 ? vec3(0.012) : m < 4.5 ? vec3(0.018, 0.022, 0.018) : m < 5.5 ? vec3(0.035, 0.045, 0.065) : mod(floor(p.y / 4.5), 2.0) < 1.0 ? vec3(0.45, 0.04, 0.03) : vec3(0.5, 0.5, 0.52);
  float emit = 0.0;
  if (m > 4.5 && m < 5.5 && p.z > uDist - 30.0) {
    float wz = p.z - (uDist - 2.15);
    if (abs(p.y - 1.2) < 0.17 && wz < 0.45 && abs(p.x - LANE) < 0.62) albedo = vec3(0.004);
    if (abs(p.y - 0.62) < 0.09 && wz < -1.75 && abs(p.x - LANE) < 0.24) albedo = vec3(0.3, 0.26, 0.05);
    if (wz < -1.75 && abs(p.y - 0.82) < 0.07 && abs(abs(p.x - LANE) - 0.6) < 0.16) return vec3(0.9, 0.03, 0.02);
  }
  if (m < 1.5 && q.z < 0.2) {
    // rear doors, seams and the reflective strip
    albedo *= 1.0 - 0.6 * step(abs(q.x), 0.015);
    albedo *= 0.85 + 0.15 * step(0.04, abs(fract(q.x * 2.2) - 0.5));
    if (abs(q.y - 1.3) < 0.11) {
      albedo = mod(floor((q.x + q.y) * 4.0), 2.0) < 1.0 ? vec3(0.9, 0.05, 0.03) : vec3(0.95, 0.75, 0.05);
      emit = 0.5;
    }
  }
  return litByAll(p, n, albedo) * (1.0 + emit) + (m > 5.5 ? albedo * 0.3 : vec3(0.0));
}

const vec3 WHEEL = vec3(0.0, -0.505, 0.62);

vec3 wheelLocal(vec3 p) {
  vec3 q = p - WHEEL;
  q.yz = mat2(0.92, 0.39, -0.39, 0.92) * q.yz;
  return q;
}

void part(inout vec2 res, float d, float m) { if (d < res.x) res = vec2(d, m); }

vec2 cockpit(vec3 p) {
  float dip = 0.035 * p.x * p.x;
  vec2 res = vec2(box(p - vec3(-0.3, -0.62 - dip, 0.84), vec3(1.0, 0.22, 0.17), 0.09), 1.0);
  part(res, box(p - vec3(0.0, -0.385, 0.8), vec3(0.21, 0.055, 0.09), 0.045), 2.0);
  vec3 w = wheelLocal(p);
  float rim = length(vec2(length(w.xy) - 0.19, w.z)) - 0.021;
  float spokes = min(box(w - vec3(0.0, -0.015, 0.0), vec3(0.19, 0.016, 0.01), 0.008), box(w - vec3(0.0, -0.1, 0.0), vec3(0.018, 0.09, 0.01), 0.008));
  part(res, min(rim, min(spokes, box(w, vec3(0.065, 0.045, 0.025), 0.022))), 3.0);
  part(res, box(p - vec3(-0.43, -0.49, 0.66), vec3(0.135, 0.082, 0.012), 0.01), 4.0);
  part(res, box(p - vec3(uPhone, -0.221, 0.63), vec3(0.107, 0.196, 0.01), 0.016), 5.0);
  part(res, capsule(p, vec3(uPhone, -0.3, 0.66), vec3(uPhone + 0.02, -0.5, 0.8), 0.016), 6.0);
  part(res, capsule(p, vec3(0.66, -0.42, 1.0), vec3(0.5, 0.5, 0.5), 0.045), 6.0);
  part(res, capsule(p, vec3(-1.08, -0.42, 1.08), vec3(-0.82, 0.52, 0.55), 0.045), 6.0);
  part(res, box(p - vec3(-0.3, 0.49, 0.62), vec3(1.3, 0.07, 0.1), 0.04), 6.0);
  part(res, box(p - vec3(-0.36, 0.3, 0.68), vec3(0.115, 0.038, 0.014), 0.014), 7.0);
  part(res, capsule(p, vec3(-0.36, 0.33, 0.69), vec3(-0.36, 0.45, 0.64), 0.009), 6.0);
  part(res, box(p - vec3(-0.36, -0.78 - 0.02 * p.z, 1.55), vec3(0.8, 0.21, 0.55), 0.13), 8.0);
  return res;
}

float ring(vec2 q, float r, float w) { return smoothstep(w, w * 0.4, abs(length(q) - r)); }

// one dial: tick arc and needle
vec3 dial(vec2 q, float value, vec3 tint) {
  float a = atan(q.x, q.y);
  float arc = step(abs(a), 2.3);
  vec3 c = tint * ring(q, 0.04, 0.003) * arc * (0.35 + 0.65 * step(0.55, fract(a * 4.5)));
  float na = -2.3 + 4.6 * value;
  vec2 d = vec2(sin(na), cos(na));
  float along = clamp(dot(q, d), 0.0, 0.035);
  c += vec3(1.0, 0.16, 0.08) * smoothstep(0.0028, 0.0012, length(q - d * along));
  return c;
}

// filmic tone, vignette, grain
void finish(vec3 col, float jitter) {
  col = (col * (2.51 * col + 0.03)) / (col * (2.43 * col + 0.59) + 0.14);
  col = pow(clamp(col, 0.0, 1.0), vec3(1.0 / 2.2));
  vec2 v = gl_FragCoord.xy / uRes - 0.5;
  col *= 1.0 - dot(v, v) * 0.75;
  col += (jitter - 0.5) * 0.022;
  outColor = vec4(col, 1.0);
}

vec3 cracks(vec2 uv) {
  vec2 q = uv - vec2(0.16, -0.02);
  float r = length(q);
  float wob = texture(uNoise, vec3(q * 2.3, 0.5)).r - 0.5;
  float a = atan(q.y, q.x) / 6.2831 * 15.0 + wob * 0.55;
  float spoke = smoothstep(0.005, 0.0, abs(fract(a) - 0.5) / 15.0 * 6.2831 * r - 0.0006) * step(fract(floor(a) * 0.37) * 0.9 + 0.35, 1.6 - r * 0.5);
  float ring = smoothstep(0.004, 0.001, abs(fract(r * 7.0 + floor(a) * 0.31) - 0.5) / 7.0) * smoothstep(0.42, 0.08, r);
  return vec3(0.42, 0.48, 0.56) * max(spoke * smoothstep(1.35, 0.1, r), ring * 0.7) + vec3(0.6) * smoothstep(0.07, 0.0, r);
}

vec3 shadeCockpit(vec3 p, vec3 rd, float m) {
  vec2 e = vec2(0.002, -0.002);
  vec3 n = normalize(e.xyy * cockpit(p + e.xyy).x + e.yyx * cockpit(p + e.yyx).x +
                     e.yxy * cockpit(p + e.yxy).x + e.xxx * cockpit(p + e.xxx).x);
  float grain = texture(uNoise, p * 1.7).r;
  vec3 albedo = vec3(0.011) * (0.75 + grain * 0.5);
  float gloss = 0.05;
  if (m > 2.5 && m < 3.5) { albedo = vec3(0.007); gloss = 0.22; }
  if (m > 7.5) { albedo = vec3(0.004, 0.007, 0.013); gloss = 0.35; }
  // light coming back off the lit fog ahead, the dials, and street lamps sweeping past
  vec3 fogLight = vec3(0.34, 0.29, 0.23);
  float lz = lampZ(0.0);
  vec3 amber = vec3(1.0, 0.52, 0.14) * exp(-lz * lz * 0.012);
  vec3 ahead = normalize(vec3(0.0, 0.55, 1.0));
  vec3 c = albedo * (fogLight * (0.25 + max(dot(n, ahead), 0.0) * 1.3) + amber * max(n.y, 0.0) * 0.6);
  vec3 cl = vec3(0.0, -0.36, 0.66) - p;
  c += albedo * vec3(0.3, 0.75, 0.9) * max(dot(n, normalize(cl)), 0.0) * 0.05 / (0.04 + dot(cl, cl));
  vec3 r = reflect(rd, n);
  float fres = pow(1.0 - max(dot(-rd, n), 0.0), 4.0);
  c += (fogLight * smoothstep(-0.1, 0.5, r.y) * 0.6 + amber * pow(max(r.y, 0.0), 6.0)) * fres * gloss;

  if (m > 1.5 && m < 2.5 && n.z < -0.5) {
    vec2 q = p.xy - vec2(0.0, -0.385);
    vec3 tint = vec3(0.35, 0.8, 0.95);
    c += dial(q - vec2(-0.085, 0.0), uSpeed / 140.0, tint) + dial(q - vec2(0.085, 0.0), 0.18 + uSpeed / 200.0, tint);
    c += vec3(1.0, 0.2, 0.05) * smoothstep(0.007, 0.004, length(q - vec2(0.0, -0.012))) * step(uSpeed, 0.5);
  }
  if (m > 3.5 && m < 4.5 && n.z < -0.5) {
    vec2 q = p.xy - vec2(-0.43, -0.49);
    float road = smoothstep(0.004, 0.002, abs(q.x - 0.025 * sin(q.y * 38.0)));
    c += vec3(0.012, 0.03, 0.05) + vec3(0.1, 0.45, 0.8) * road * 0.5 + vec3(0.9) * smoothstep(0.009, 0.006, length(q - vec2(0.0, -0.03)));
  }
  float pulse = uAlert * (0.8 + 0.2 * sin(uTime * 5.0));
  if (m > 4.5 && m < 5.5 && n.z < -0.5) {
    // the glass: asleep it only mirrors the fog, with a warning it burns red from the top
    vec2 q = p.xy - vec2(uPhone, -0.221);
    float glass = step(box(vec3(q, 0.0), vec3(0.1, 0.189, 1.0), 0.012), 0.0);
    c = vec3(0.004) + glass * (vec3(0.005, 0.007, 0.011) + fogLight * fres * 0.4 + pulse * mix(vec3(0.016, 0.004, 0.005), vec3(0.3, 0.016, 0.01), smoothstep(-0.12, 0.24, q.y)));
  }
  vec3 pv = vec3(uPhone, -0.22, 0.56) - p;
  if (m < 4.5 || m > 5.5) c += (albedo + 0.002) * pulse * vec3(1.0, 0.11, 0.06) * max(dot(n, normalize(pv)), 0.0) * 0.28 / (0.03 + dot(pv, pv));
  if (m > 6.5 && m < 7.5 && n.z < -0.5) c = vec3(0.012, 0.015, 0.022) * (1.0 + 2.0 * smoothstep(0.31, 0.28, p.y));
  return c;
}

void main() {
  vec2 uv = (gl_FragCoord.xy * 2.0 - uRes) / uRes.y;
  float shake = sin(uTime * 9.0) * 0.004 + sin(uTime * 13.7) * 0.002;
  vec3 ro = vec3(LANE + 0.36, 1.22 + shake, 0.0);
  vec3 rd = normalize(vec3(uv.x * 0.72, uv.y * 0.72 - 0.14 + uJolt, 1.0));
  float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))) + fract(uTime * 7.31));

  if (uShot >= 0.0) {
    float first = smoothstep(0.0, 0.2, uShot);
    ro = mix(vec3(-6.0, 3.0, uDist - 18.0), vec3(-9.0, 12.0, uDist - 31.0), first);
    vec3 aim = mix(vec3(LANE + 1.0, 1.4, uDist - 3.0), vec3(1.0, 6.5, uDist + 17.0), first);
    // then it falls in behind the dot, and closes up as the dot reaches the car
    float chase = smoothstep(0.55, 0.65, uShot);
    float close = smoothstep(0.88, 0.97, uShot);
    float m = flown();
    ro = mix(ro, route(m - mix(16.0, 3.4, close)) + vec3(0.0, mix(2.6, 0.25, close), 0.0), chase);
    aim = mix(aim, route(m), chase);
    vec3 fwd = normalize(aim - ro);
    vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), fwd));
    rd = normalize(fwd + (right * uv.x + cross(fwd, right) * uv.y) * 0.62);
  }

  // the car's interior is nearest, so it is tested first
  float ct = uShot >= 0.0 ? 99.0 : 0.3;
  for (int i = 0; i < 70; i++) {
    vec3 p = rd * ct;
    if (p.z > 2.2) break;
    vec2 h = cockpit(p);
    if (h.x < 0.0015) {
      finish(shadeCockpit(p, rd, h.y), jitter);
      return;
    }
    ct += h.x * 0.85;
  }

  float tHit = 160.0;
  float mat = 0.0;
  if (rd.y < 0.0) { float t = -ro.y / rd.y; if (t < tHit) { tHit = t; mat = 9.0; } }
  float t = 0.6;
  for (int i = 0; i < 100; i++) {
    if (t > tHit) break;
    vec2 h = map(ro + rd * t);
    if (h.x < 0.004 * t * 0.25 + 0.002) { tHit = t; mat = h.y; break; }
    t += min(h.x, 6.0) * 0.9;
  }

  float tree = uShot >= 0.0 ? forest(ro, rd, tHit) : trees(ro, rd, tHit);
  if (tree > 0.0) { tHit = tree; mat = 4.0; }

  vec3 col = sky(rd);
  if (uShot >= 0.0 && mat > 8.0) col = mix(shadeLand(ro + rd * tHit, rd, tHit), col, smoothstep(100.0, 160.0, tHit));
  else if (uShot >= 0.0 && tree > 0.0) col = mix(shadeTree(ro + rd * tHit, ro), col, smoothstep(100.0, 160.0, tHit));
  else if (mat > 8.0) col = shadeRoad(ro + rd * tHit, rd);
  else if (tree > 0.0) col = litByAll(ro + rd * tHit, vec3(rd.x < 0.0 ? 1.0 : -1.0, 0.0, 0.0), vec3(0.016, 0.02, 0.016));
  else if (mat > 0.0) col = shadeObject(ro + rd * tHit, mat);

  // march through the fog, collecting scattered light
  const int STEPS = 56;
  float far = min(tHit, 130.0);
  float trans = 1.0;
  vec3 scatter = vec3(0.0);
  float prev = 0.3;
  for (int i = 1; i <= STEPS; i++) {
    float f = float(i) / float(STEPS);
    float next = 0.3 + (far - 0.3) * f * f;
    float dt = next - prev;
    vec3 p = ro + rd * (prev + dt * jitter);
    prev = next;
    float sig = density(p);
    vec3 light = uShot < 0.0 ? vec3(0.010, 0.015, 0.026) : vec3(0.019, 0.027, 0.043);
    light += (headlight(p, -1.0) + headlight(p, 1.0)) * 0.085;
    light += lampLight(p) * 0.2;
    for (float s = -1.0; s < 2.0; s += 2.0) {
      vec3 tv = tailPos(s) - p;
      light += vec3(1.0, 0.03, 0.012) * 0.5 / (0.6 + dot(tv, tv));
    }
    float a = exp(-sig * dt);
    scatter += trans * light * (1.0 - a);
    trans *= a;
  }
  col = col * trans + scatter + lamps(ro, rd, tHit);
  if (uShot >= 0.0) {
    col += signals(ro, rd);
    // the accident is marked on the road itself
    float found = smoothstep(0.41, 0.45, uShot) * (1.0 - smoothstep(0.58, 0.64, uShot));
    float rt = -ro.y / min(rd.y, -1e-4);
    if (found > 0.0 && rt < tHit + 0.1) {
      float r = length((ro + rd * rt).xz - vec2(LANE + 0.4, uDist - 4.0));
      float w = rt * 0.0016;
      float wave = 11.0 + fract(uTime * 0.5) * 9.0;
      float line = 0.7 * smoothstep(w * 2.0 + 0.03, w * 0.5, abs(r - 11.0)) + smoothstep(w * 2.0 + 0.03, w * 0.5, abs(r - wave)) * (1.0 - fract(uTime * 0.5)) * 0.6;
      col += vec3(1.0, 0.13, 0.07) * found * (line + 0.07 * smoothstep(11.0, 4.0, r));
    }
    // aircraft warning light on the mast
    col += glow(ro, rd, 1e4, towerBase() + vec3(0.0, 31.6, 0.0), vec3(1.0, 0.05, 0.02) * step(0.0, sin(uTime * 3.0)) * (1.0 - smoothstep(0.62, 0.67, uShot)), 0.2);
  }
  if (uCrack > 0.0) col += cracks(uv) * uCrack;

  finish(col, jitter);
}`;

/** tiling 3D value noise for the fog */
function noiseVolume(size: number) {
  const cells = 8;
  const lattice = Float32Array.from({ length: cells ** 3 }, (_, i) => Math.abs(Math.sin(i * 127.1 + 311.7) * 43758.5453) % 1);
  const at = (x: number, y: number, z: number, n: number) => lattice[(((x % n) * n + (y % n)) * n + (z % n)) % lattice.length];
  const smooth = (t: number) => t * t * (3 - 2 * t);
  const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
  const data = new Uint8Array(size ** 3);
  let i = 0;
  for (let z = 0; z < size; z++)
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        let sum = 0;
        let amp = 0.65;
        for (const n of [4, 8]) {
          const [fx, fy, fz] = [(x / size) * n, (y / size) * n, (z / size) * n];
          const [ix, iy, iz] = [Math.floor(fx), Math.floor(fy), Math.floor(fz)];
          const [tx, ty, tz] = [smooth(fx - ix), smooth(fy - iy), smooth(fz - iz)];
          const plane = (dz: number) =>
            lerp(
              lerp(at(ix, iy, iz + dz, n), at(ix + 1, iy, iz + dz, n), tx),
              lerp(at(ix, iy + 1, iz + dz, n), at(ix + 1, iy + 1, iz + dz, n), tx),
              ty
            );
          sum += amp * lerp(plane(0), plane(1), tz);
          amp = 0.35;
        }
        data[i++] = sum * 255;
      }
  return data;
}

// the video runs up to here (just after the camera leaves the car); then scrolling takes over
const HANDOVER = TOWER + 0.8;

type Mode = "ready" | "video" | "scroll";

// example positions on a north-south road; the crash is at 28.4595° N
// every vehicle stopped at the crash: where it is in the scene, and its example position
const STOPPED = [
  { name: "Truck", at: [-1.85, 3.6, 3], lat: 28.4595, offset: [-40, -90] },
  { name: "Car 1", at: [-1.85, 1.6, -3], lat: 28.4594, offset: [-200, -26] },
  { name: "Car 2", at: [1.9, 1.6, -10], lat: 28.4593, offset: [110, -30] },
  { name: "Car 3", at: [-4.6, 1.6, -7], lat: 28.4594, offset: [-200, 24] },
];

// ?live=1 sends these cars to the real detector: 72 km/h, then stopped, on the same stretch of road
const LIVE_CARS = [0.056, 0.05, 0.043, 0.046]; // km past the kilometre entered on the setup page
const LIVE_SPEEDS = [CRUISE, CRUISE, 30, 0, 0];
/** where in the tower shot the coordinates reach the office */
const REACHED = TOWER + 22 * 0.31;
/** where in the tower shot the warning light reaches the car behind; the shader flies it there by 0.96 */
const TOUCHED = TOWER + 22 * 0.96;

type Live = { state: "off" | "ready" | "signed-out" | "failed" | "found"; alertId?: string; lambda?: string; dynamo?: string; ticket?: string };

async function askDetector(): Promise<Live> {
  try {
    // set by /fog-test/setup in the address
    const road = parseRoad(Object.fromEntries(new URLSearchParams(window.location.search)));
    const now = Date.now();
    const res = await fetch("/api/ahead/accident", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        // no messages yet: Telegram waits until the warning reaches the car behind
        notify: false,
        fresh: true,
        road,
        readings: LIVE_CARS.flatMap((past, car) =>
          LIVE_SPEEDS.map((speedKmh, i) => ({ vehicleId: `scene-${car}`, km: (road ?? DEFAULT_ROAD).km + past, speedKmh, observedAt: now - (LIVE_SPEEDS.length - 1 - i) * 1000 }))
        ),
      }),
    });
    if (res.status === 401 || res.status === 403) return { state: "signed-out" };
    const { alert, ticket, authority } = (await res.json()) as { alert: AccidentAlert | null; ticket: string | null; authority?: Delivery };
    if (authority && authority.status !== "sent") console.warn("Authority Telegram not sent:", authority.detail);
    if (!alert) return { state: "failed" };
    const onLambda = alert.detectedOn === "lambda";
    return {
      state: "found",
      alertId: alert.alertId,
      ticket: ticket ?? undefined,
      lambda: onLambda ? `Found ${alert.vehiclesStopped} stopped vehicles` : "Not reached. Detected in the app",
      dynamo: !onLambda ? "Not used" : alert.repeat ? "Repeat alert blocked" : `Saved ${alert.alertId}`,
    };
  } catch {
    return { state: "failed" };
  }
}

/** one ordinary reading while the first drive plays, so the detector is awake when it matters */
const wakeDetector = () =>
  fetch("/api/ahead/accident", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ notify: false, fresh: true, readings: [{ vehicleId: "wake", km: 10, speedKmh: CRUISE, observedAt: Date.now() }] }),
  }).catch(() => {});

type Pin = { x: number; y: number; dx: number; dy: number };

const smooth = (a: number, b: number, v: number) => {
  const x = Math.min(Math.max((v - a) / (b - a), 0), 1);
  return x * x * (3 - 2 * x);
};

/** where each stopped vehicle lands on screen; must match the shader's tower camera */
function pinsFor(shot: number, distance: number, width: number, height: number): Pin[] {
  const mix = (a: number[], b: number[], k: number) => a.map((v, i) => v + (b[i] - v) * k);
  const sub3 = (a: number[], b: number[]) => a.map((v, i) => v - b[i]);
  const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const unit = (a: number[]) => a.map((v) => v / Math.sqrt(dot(a, a)));
  const first = smooth(0, 0.2, shot);
  const ro = mix([-6, 3, distance - 18], [-9, 12, distance - 31], first);
  const aim = mix([-0.85, 1.4, distance - 3], [1, 6.5, distance + 17], first);
  const fwd = unit(sub3(aim, ro));
  const right = unit(cross([0, 1, 0], fwd));
  const up = cross(fwd, right);
  return STOPPED.map((car) => {
    const v = sub3([car.at[0], car.at[1], distance + car.at[2]], ro);
    const depth = Math.max(dot(v, fwd), 0.1) * 0.62;
    const x = ((dot(v, right) / depth) * height + width) / 2;
    const y = height - ((dot(v, up) / depth) * height + height) / 2;
    return { x, y, dx: car.offset[0], dy: car.offset[1] };
  });
}

// the services at work while the office handles the accident, and when each one starts
const SERVICES = [
  { name: "AWS Lambda", job: "Detects the stop", logo: "/aws/lambda.svg", from: 0.41, live: "lambda" },
  { name: "Amazon DynamoDB", job: "Saves one alert, blocks repeats", logo: "/aws/dynamodb.svg", from: 0.46, live: "dynamo" },
  { name: "Amazon Polly", job: "Speaks it in Hindi and English", logo: "/aws/polly.svg", from: 0.51, live: null },
] as const;

export default function FogTest() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const phoneRef = useRef<HTMLDivElement>(null);
  const soundRef = useRef<Sound | null>(null);
  const autoplay = useRef(false);
  const modeRef = useRef<Mode>("ready");
  const restart = useRef(false);
  const playRef = useRef<() => void>(() => {});
  // while the film plays itself, hide the hints and buttons
  const [filming, setFilming] = useState(false);
  const [live, setLive] = useState<Live>({ state: "off" });
  const [mode, setMode] = useState<Mode>("ready");
  const [view, setView] = useState(() => ({ ...frameAt(0), flash: 0, waiting: false, pins: [] as Pin[], speedNow: CRUISE, tick: 0, held: false, ended: false }));
  const [fps, setFps] = useState(0);
  const [error, setError] = useState("");

  useEffect(() => {
    const canvas = canvasRef.current!;
    const gl = canvas.getContext("webgl2", { antialias: false, powerPreference: "high-performance" });
    const fail = (message: string) => requestAnimationFrame(() => setError(message));
    if (!gl) {
      fail("This browser has no WebGL2.");
      return;
    }
    const program = gl.createProgram()!;
    for (const [type, src] of [
      [gl.VERTEX_SHADER, VERT],
      [gl.FRAGMENT_SHADER, FRAG],
    ] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, src);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        console.error(gl.getShaderInfoLog(shader));
        fail("Shader did not compile.");
        return;
      }
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    gl.useProgram(program);

    gl.bindTexture(gl.TEXTURE_3D, gl.createTexture());
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.R8, 64, 64, 64, 0, gl.RED, gl.UNSIGNED_BYTE, noiseVolume(64));
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

    const names = ["uRes", "uTime", "uTravel", "uDist", "uVis", "uSpeed", "uWreck", "uCrack", "uAlert", "uJolt", "uShot", "uPhone"] as const;
    const uni = Object.fromEntries(names.map((n) => [n, gl.getUniformLocation(program, n)])) as Record<(typeof names)[number], WebGLUniformLocation | null>;

    // ?t=12 holds one moment of the story, for judging a single frame
    const held = new URLSearchParams(window.location.search).get("t");
    let frame = 0;
    let scale = 0.7;
    let start = 0;
    let t = 0;
    let hitAt = -1e9;
    let last = 0;
    let frames = 0;
    let since = 0;
    let ui = 0;
    let previous = 0;
    // ?live=1: each play asks the real detector once, then rings the real phone once
    const isLive = held === null && new URLSearchParams(window.location.search).get("live") === "1";
    let asked: Promise<Live> | null = null;
    let rung = false;
    if (isLive) {
      void fetch("/api/ahead/accident")
        .then((res) => setLive({ state: res.ok ? "ready" : "signed-out" }))
        .catch(() => setLive({ state: "failed" }));
    }
    const draw = (now: number) => {
      frame = requestAnimationFrame(draw);
      if (!start) start = last = since = now;
      // real elapsed time, so the video keeps its pace even if a frame is slow
      const dt = Math.min((now - last) / 1000, 0.1);
      last = now;
      if (restart.current) {
        restart.current = false;
        t = previous = 0;
        hitAt = -1e9;
        asked = null;
        rung = false;
        if (isLive) void wakeDetector();
      }
      if (held !== null) {
        t = Number(held);
      } else if (modeRef.current === "video") {
        t = Math.min(t + dt, HANDOVER);
        if (t >= HANDOVER) {
          modeRef.current = "scroll";
          setMode("scroll");
        }
      } else if (modeRef.current === "scroll") {
        const room = document.documentElement.scrollHeight - window.innerHeight;
        if (autoplay.current && room > 0) {
          window.scrollBy(0, (room / (END - HANDOVER)) * dt);
          if (window.scrollY >= room - 1) autoplay.current = false;
        }
        const target = HANDOVER + (room > 0 ? (window.scrollY / room) * (END - HANDOVER) : 0);
        const ease = (target - t) * Math.min(dt * 6, 1);
        t = autoplay.current ? target : t + Math.min(Math.max(ease, -6 * dt), 3 * dt);
      }
      const f = frameAt(t);
      // the jolt plays in real time, even if the scroll stops on the impact
      if (previous < IMPACT && t >= IMPACT && t - previous < 1) hitAt = now;
      const since_hit = (now - hitAt) / 1000;
      // the nose dives under braking, then the whole view is thrown
      const dive = t >= BRAKE && t < IMPACT ? -0.035 * smooth(BRAKE, BRAKE + 0.35, t) : 0;
      const jolt = dive + Math.exp(-since_hit * 4) * Math.sin(since_hit * 55) * 0.16;
      const flash = t < IMPACT + 1 ? 0.35 * Math.exp(-since_hit * 14) : 0;
      soundRef.current?.update(previous, t, f);
      if (isLive && !asked && t >= REACHED) {
        asked = askDetector();
        void asked.then(setLive);
      }
      if (isLive && asked && !rung && t >= TOUCHED) {
        rung = true;
        void asked
          .then(async (found) => {
            if (found.state !== "found") return;
            const res = await fetch("/api/ahead/accident/phone", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ ticket: found.ticket }),
            });
            const { phone } = (await res.json()) as { phone?: { status: string; detail: string } };
            if (phone?.status !== "sent") console.warn("Telegram not sent:", phone?.detail ?? res.status);
          })
          .catch(() => {});
      }
      previous = t;

      const width = Math.round(Math.min(canvas.clientWidth, 1400) * scale);
      const height = Math.round((width * canvas.clientHeight) / canvas.clientWidth);
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
        gl.viewport(0, 0, width, height);
      }
      gl.uniform2f(uni.uRes, width, height);
      gl.uniform1f(uni.uTime, (now - start) / 1000);
      gl.uniform1f(uni.uTravel, travelAt(t));
      gl.uniform1f(uni.uDist, f.distance);
      // the fog closes in again as we come down to the road
      gl.uniform1f(uni.uVis, f.shot >= 0 ? 190 - 140 * smooth(0.8, 0.96, f.shot) : 30);
      gl.uniform1f(uni.uShot, f.shot);
      gl.uniform1f(uni.uSpeed, f.speed);
      gl.uniform1f(uni.uWreck, f.wreck ? 1 : 0);
      gl.uniform1f(uni.uCrack, f.crack);
      gl.uniform1f(uni.uAlert, f.alert ? 1 : 0);
      gl.uniform1f(uni.uJolt, jolt);
      // the phone on the dashboard, kept on screen when the window is narrow; must match cockpit()
      const aspect = width / height;
      const ringing = t >= ALERT && t < ALERT + RING && (t - ALERT) % 0.6 < 0.4;
      const phoneAt = Math.min(0.8, aspect - 0.28) + (ringing ? Math.sin(now * 0.16) * 0.007 : 0);
      gl.uniform1f(uni.uPhone, phoneAt * 0.4464);
      if (phoneRef.current) {
        const half = canvas.clientHeight / 2;
        const unit = half / (0.62 * 0.72);
        const style = phoneRef.current.style;
        style.width = `${0.2 * unit}px`;
        style.height = `${0.378 * unit}px`;
        style.fontSize = `${0.0135 * unit}px`;
        const y = (-0.221 / 0.62 + 0.14 - jolt) / 0.72;
        style.transform = `translate(${canvas.clientWidth / 2 + phoneAt * half - 0.1 * unit}px, ${half - y * half - 0.189 * unit}px)`;
      }
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      if (now - ui > 50) {
        ui = now;
        const pins = f.shot >= 0 ? pinsFor(f.shot, f.distance, canvas.clientWidth, canvas.clientHeight) : [];
        // the cars' speed falls to zero, and their coordinates stop changing
        const speedNow = Math.round(CRUISE * (1 - smooth(0.14, 0.26, f.shot)));
        const tick = speedNow > 0 ? Math.floor(now / 140) % 9 : 0;
        setView({ ...f, flash, waiting: modeRef.current === "scroll" && t < HANDOVER + 0.4, pins, speedNow, tick, held: held !== null, ended: t > END - 2 });
      }
      frames += 1;
      if (now - since > 1000) {
        const rate = Math.round((frames * 1000) / (now - since));
        // trade sharpness for smoothness on slower machines
        if (rate < 40) scale = Math.max(0.4, scale - 0.1);
        else if (rate > 57) scale = Math.min(1, scale + 0.05);
        setFps(rate);
        frames = 0;
        since = now;
      }
    };
    // P drives the whole story by itself, for a steady screen recording
    const key = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "p" || e.repeat || e.metaKey || e.ctrlKey) return;
      // on the first screen it plays the whole film; later it pauses and resumes the scrolling part
      if (modeRef.current === "ready" && held === null) {
        playRef.current();
        autoplay.current = true;
      } else autoplay.current = !autoplay.current;
      setFilming(autoplay.current);
    };
    const stop = () => {
      autoplay.current = false;
      setFilming(false);
    };
    window.addEventListener("keydown", key);
    window.addEventListener("wheel", stop, { passive: true });
    window.addEventListener("touchstart", stop, { passive: true });
    frame = requestAnimationFrame(draw);
    return () => {
      window.removeEventListener("keydown", key);
      window.removeEventListener("wheel", stop);
      window.removeEventListener("touchstart", stop);
      cancelAnimationFrame(frame);
      soundRef.current?.close();
      soundRef.current = null;
    };
  }, []);

  // the click is also what allows the browser to play sound
  const play = () => {
    soundRef.current?.close();
    soundRef.current = createSound();
    autoplay.current = false;
    setFilming(false);
    window.scrollTo(0, 0);
    modeRef.current = "video";
    restart.current = true;
    setMode("video");
  };

  useEffect(() => {
    playRef.current = play;
  });

  const stopped = view.speedNow === 0;
  // the phone counts down as the car gets nearer
  const metres = Math.max(10, Math.min(300, Math.round(view.distance / 10) * 10));
  return (
    <div style={{ height: mode === "scroll" ? "2300vh" : "100vh", background: "#05070b" }}>
      <main className="fg" style={{ position: "fixed", inset: 0, background: "#05070b", overflow: "hidden" }}>
        <canvas ref={canvasRef} style={{ width: "100%", height: "100%", display: "block" }} aria-label="From the driver's seat on a foggy highway at night" />

        {/* what the phone on the dashboard shows */}
        <div ref={phoneRef} className="fg-phone" style={{ visibility: view.shot < 0 && view.title === 0 ? "visible" : "hidden" }}>
          {view.alert ? (
            <div role="alert" className="fg-p-alert">
              <p className="fg-p-who">SYGNAL</p>
              <p className="fg-p-far">{metres} m</p>
              <p className="fg-p-what">Accident ahead. Slow down now.</p>
              <p lang="hi" className="fg-p-hi">{metres} मीटर आगे दुर्घटना। अभी गति धीमी करें।</p>
            </div>
          ) : (
            <p className="fg-p-clock">4:30</p>
          )}
        </div>

        <div style={{ position: "absolute", inset: 0, background: "#000", opacity: view.black, pointerEvents: "none" }} />
        <div style={{ position: "absolute", inset: 0, background: "#ff3b30", opacity: view.flash, pointerEvents: "none" }} />

        {view.caption && (
          <p key={view.caption} className="fg-caption" style={view.black > 0.5 && view.shot < 0 ? { top: "46%" } : view.shot >= 0 ? { bottom: "8%" } : { top: "17%" }}>
            {view.caption}
          </p>
        )}

        {view.shot >= 0.05 && view.shot < 0.46 && view.black < 0.5 && (
          // the coordinates matter until they reach the office, then they step back
          <div style={{ position: "absolute", inset: 0, pointerEvents: "none", opacity: view.shot < 0.41 ? 1 : 0, transition: "opacity 0.8s" }}>
            <svg width="100%" height="100%" style={{ position: "absolute", inset: 0 }} aria-hidden="true">
              {view.pins.map((p, i) => (
                <line key={i} x1={p.x} y1={p.y} x2={p.x + p.dx + (p.dx > 0 ? -8 : p.dx < -60 ? 180 : 24)} y2={p.y + p.dy + (Math.abs(p.dx) < 60 ? 42 : 18)} stroke={stopped ? "#ff5b45" : "#f3e3c8"} strokeWidth="1" opacity="0.45" />
              ))}
            </svg>
            {view.pins.map((p, i) => (
              <div key={STOPPED[i].name} className={`fg-tag${stopped ? " fg-stopped" : ""}`} style={{ left: p.x + p.dx, top: p.y + p.dy }}>
                <p>{STOPPED[i].name}, {view.speedNow} km/h</p>
                <p className="fg-mono">{(STOPPED[i].lat - view.tick * 0.0001).toFixed(4)}° N, 77.0266° E</p>
              </div>
            ))}
          </div>
        )}

        <aside className={`fg-services${view.shot >= 0.3 && view.shot < 0.6 ? " fg-open" : ""}`} aria-label="AWS services at work">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="fg-aws" src="/aws/aws-logo.svg" alt="AWS" />
          <ul>
            {SERVICES.map((s) => (
              <li key={s.name} className={view.shot >= s.from ? "fg-on" : ""}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={s.logo} alt="" width={52} height={52} />
                <div>
                  <p className="fg-service">{s.name}</p>
                  <p className="fg-job">{(view.shot >= s.from && s.live && live[s.live]) || s.job}</p>
                </div>
              </li>
            ))}
          </ul>
        </aside>

        {view.shot >= 0.06 && view.black < 0.5 && <p className="fg-note">Example data. Needs a telecom partner.</p>}

        {view.title > 0 && (
          <div className="fg-title" style={{ opacity: view.title }}>
            <p className="fg-brand"><i aria-hidden="true" />SYGNAL</p>
            <p className="fg-line">Warn the cars behind.</p>
            <ul className="fg-built">
              {SERVICES.map((s) => (
                <li key={s.name}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={s.logo} alt="" width={38} height={38} />
                  {s.name}
                </li>
              ))}
            </ul>
          </div>
        )}

        {view.waiting && !filming && <p className="fg-caption" style={{ bottom: "3%", fontSize: 15 }}>Scroll to continue ↓</p>}

        {mode === "ready" && !view.held && (
          <button type="button" onClick={play} className="fg-button" style={{ left: "50%", top: "30%", transform: "translate(-50%, -50%)", padding: "14px 30px", fontSize: 19 }}>
            Start the drive
          </button>
        )}
        {mode === "ready" && live.state === "signed-out" && (
          <p className="fg-live">
            Live mode needs a control-room sign-in. <a href="/login">Sign in</a>, then come back here.
          </p>
        )}
        {mode === "ready" && live.state === "ready" && <p className="fg-live">Live mode: this run uses the real detector and sends real Telegram messages.</p>}
        {mode === "scroll" && live.state === "failed" && <p className="fg-live">The real detector did not answer.</p>}
        {view.ended && (
          <a
            href={live.state === "found" ? "/dashboard" : "/login"}
            className="fg-button"
            style={{ left: "50%", bottom: "8%", transform: "translateX(-50%)", padding: "14px 30px", fontSize: 19, textDecoration: "none" }}
          >
            {live.state === "found" ? "Go to the control room" : "Sign in to control room"}
          </a>
        )}
        {mode === "scroll" && !filming && (
          <button type="button" onClick={play} className="fg-button" style={{ right: 18, bottom: 16, padding: "7px 16px", fontSize: 14 }}>
            Replay
          </button>
        )}
        {(error || view.held) && (
          <p className="fg-mono" style={{ position: "absolute", left: 16, bottom: 8, fontSize: 12, color: "var(--dim)" }}>{error || `${Math.round(view.speed)} km/h, ${fps} fps`}</p>
        )}
      </main>
    </div>
  );
}
