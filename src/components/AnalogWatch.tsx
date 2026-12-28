"use client";
import { useEffect, useState } from "react";
import { cn } from "@/lib/cn";
import { formatTime12, to12Hour } from "@/lib/time";

const ROMAN = ["XII", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI"];
const ARABIC = ["12", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11"];

export interface AnalogWatchProps {
  /** Latest known time. Omit to let the watch tick on its own. */
  now?: Date;
  size?: number;
  numerals?: "roman" | "arabic" | "none";
  tone?: "light" | "dark";
  className?: string;
  /** Second hand glides continuously instead of ticking once per second. */
  sweep?: boolean;
}

/**
 * Analog watch face. Angles are derived only from the 12-hour position of each
 * hand, so the dial reads 12-hour by construction — there is no 24-hour mode.
 */
export function AnalogWatch({ now, size = 190, numerals = "roman", tone = "light", className, sweep = true }: AnalogWatchProps) {
  const [tick, setTick] = useState(() => new Date());
  useEffect(() => {
    if (now) return;
    let frame = 0;
    let last = 0;
    const loop = (time: number) => {
      // Sweep hands need ~10fps; ticking hands only need one update a second.
      if (time - last > (sweep ? 90 : 250)) {
        setTick(new Date());
        last = time;
      }
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, [now, sweep]);

  const t = now ?? tick;
  const seconds = t.getSeconds() + (sweep ? t.getMilliseconds() / 1000 : 0);
  const minutes = t.getMinutes() + seconds / 60;
  const hours = (to12Hour(t.getHours()) % 12) + minutes / 60;

  const c = size / 2;
  const dark = tone === "dark";
  const dialBg = dark ? "#18181B" : "#FFFFFF";
  const dialEdge = dark ? "rgba(255,255,255,0.16)" : "rgba(24,24,27,0.10)";
  const ink = dark ? "#FAFAFA" : "#18181B";
  const mute = dark ? "rgba(250,250,250,0.45)" : "rgba(24,24,27,0.38)";
  const secondInk = dark ? "#F4F4F5" : "#B91C1C";

  const handAngle = (angle: number, length: number, width: number, color: string, tail = 0) => {
    const rad = ((angle - 90) * Math.PI) / 180;
    return {
      x1: c - Math.cos(rad) * tail,
      y1: c - Math.sin(rad) * tail,
      x2: c + Math.cos(rad) * length,
      y2: c + Math.sin(rad) * length,
      width,
      color,
    };
  };

  const hourHand = handAngle(hours * 30, size * 0.27, Math.max(3, size * 0.028), ink, size * 0.03);
  const minuteHand = handAngle(minutes * 6, size * 0.39, Math.max(2, size * 0.019), ink, size * 0.045);
  const secondHand = handAngle(seconds * 6, size * 0.42, Math.max(1, size * 0.008), secondInk, size * 0.075);

  const numeralRadius = size * 0.355;
  const numeralSize = Math.max(7, size * (numerals === "roman" ? 0.062 : 0.075));
  const labels = numerals === "roman" ? ROMAN : ARABIC;

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      className={cn("select-none", className)}
      role="img"
      aria-label={`Analog clock showing ${formatTime12(t)}`}
    >
      <defs>
        <radialGradient id={`dial-${tone}-${size}`} cx="38%" cy="30%" r="78%">
          <stop offset="0%" stopColor={dark ? "#2A2A2E" : "#FFFFFF"} />
          <stop offset="70%" stopColor={dialBg} />
          <stop offset="100%" stopColor={dark ? "#101012" : "#F4F4F5"} />
        </radialGradient>
        <filter id={`shadow-${size}`} x="-25%" y="-25%" width="150%" height="150%">
          <feDropShadow dx="0" dy={size * 0.02} stdDeviation={size * 0.03} floodColor="rgb(15 23 42)" floodOpacity={dark ? 0.4 : 0.16} />
        </filter>
      </defs>

      {/* Bezel + dial */}
      <circle cx={c} cy={c} r={c - 1} fill={dialBg} filter={`url(#shadow-${size})`} />
      <circle cx={c} cy={c} r={c - size * 0.035} fill={`url(#dial-${tone}-${size})`} stroke={dialEdge} strokeWidth={1} />

      {/* Minute / second track */}
      {Array.from({ length: 60 }, (_, i) => {
        const major = i % 5 === 0;
        const angle = (i * 6 * Math.PI) / 180;
        const outer = c - size * 0.055;
        const inner = outer - size * (major ? 0.045 : 0.022);
        return (
          <line
            key={i}
            x1={c + Math.sin(angle) * inner}
            y1={c - Math.cos(angle) * inner}
            x2={c + Math.sin(angle) * outer}
            y2={c - Math.cos(angle) * outer}
            stroke={major ? ink : mute}
            strokeWidth={major ? Math.max(1.6, size * 0.014) : Math.max(0.7, size * 0.005)}
            strokeLinecap="round"
          />
        );
      })}

      {/* Numerals */}
      {numerals !== "none" &&
        labels.map((label, index) => {
          const angle = (index * 30 * Math.PI) / 180;
          const x = c + Math.sin(angle) * numeralRadius;
          const y = c - Math.cos(angle) * numeralRadius;
          return (
            <text
              key={label}
              x={x}
              y={y}
              textAnchor="middle"
              dominantBaseline="central"
              fontFamily='ui-serif, "Iowan Old Style", "Palatino Linotype", Georgia, serif'
              fontSize={numeralSize}
              fontWeight={600}
              letterSpacing={numerals === "roman" ? "0.06em" : "0"}
              fill={ink}
            >
              {label}
            </text>
          );
        })}

      {/* Brand / signature */}
      {size >= 150 && (
        <>
          <text x={c} y={c - size * 0.19} textAnchor="middle" fontSize={Math.max(5, size * 0.038)} letterSpacing="0.28em" fill={mute} fontFamily="ui-sans-serif, system-ui, sans-serif" fontWeight={600}>
            UNYX
          </text>
          <text x={c} y={c + size * 0.235} textAnchor="middle" fontSize={Math.max(4.5, size * 0.03)} letterSpacing="0.14em" fill={mute} fontFamily="ui-sans-serif, system-ui, sans-serif">
            LIFE-OS
          </text>
        </>
      )}

      {/* Hands */}
      <g strokeLinecap="round">
        <line x1={hourHand.x1} y1={hourHand.y1} x2={hourHand.x2} y2={hourHand.y2} stroke={hourHand.color} strokeWidth={hourHand.width} />
        <line x1={minuteHand.x1} y1={minuteHand.y1} x2={minuteHand.x2} y2={minuteHand.y2} stroke={minuteHand.color} strokeWidth={minuteHand.width} />
        <line x1={secondHand.x1} y1={secondHand.y1} x2={secondHand.x2} y2={secondHand.y2} stroke={secondHand.color} strokeWidth={secondHand.width} />
      </g>

      {/* Centre cap */}
      <circle cx={c} cy={c} r={Math.max(2.6, size * 0.028)} fill={ink} />
      <circle cx={c} cy={c} r={Math.max(1.1, size * 0.011)} fill={secondInk} />
    </svg>
  );
}
