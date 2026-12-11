import React, { useEffect, useRef, useState } from "react";

const reduced = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/** Rotating 3D cube loader (orange faces). */
export function Cube({ size = 34, label = "" }) {
  const faces = ["front", "back", "right", "left", "top", "bottom"];
  return (
    <div className="cube-wrap" style={{ "--s": size + "px" }} aria-label={label || "Working"}>
      <div className="cube">
        {faces.map((f) => (
          <div key={f} className={"face " + f}>
            {f === "front" || f === "back" ? label : ""}
          </div>
        ))}
      </div>
    </div>
  );
}

/** Live progress bar with moving stripes. pct = 0..1, or null for indeterminate. */
export function Progress({ pct, tone = "orange" }) {
  const ind = pct === null || pct === undefined;
  return (
    <div className={"progress " + tone + (ind ? " ind" : "")}>
      <div className="fill" style={ind ? undefined : { width: `${Math.max(2, Math.round(pct * 100))}%` }} />
    </div>
  );
}

/** Circular progress ring. */
export function Ring({ pct, size = 86, children }) {
  const r = 36,
    c = 2 * Math.PI * r;
  return (
    <div className="ring" style={{ width: size, height: size }}>
      <svg viewBox="0 0 86 86">
        <circle cx="43" cy="43" r={r} className="track" />
        <circle cx="43" cy="43" r={r} className="bar" strokeDasharray={c} strokeDashoffset={c * (1 - pct)} />
      </svg>
      <div className="ring-label">{children}</div>
    </div>
  );
}

/** Number that counts up to its value. */
export function CountUp({ value, format, duration = 900 }) {
  const [shown, setShown] = useState(typeof value === "number" && !reduced() ? 0 : value);
  const from = useRef(0);
  useEffect(() => {
    if (typeof value !== "number" || reduced()) {
      setShown(value);
      return;
    }
    const start = performance.now(),
      a = typeof from.current === "number" ? from.current : 0;
    let raf;
    const tick = (t) => {
      const k = Math.min(1, (t - start) / duration);
      const e = 1 - Math.pow(1 - k, 3);
      setShown(a + (value - a) * e);
      if (k < 1) raf = requestAnimationFrame(tick);
      else from.current = value;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value]);
  return <>{format ? format(shown, value) : shown}</>;
}

/** Card that tilts in 3D towards the mouse. */
export function Tilt({ className = "", max = 6, children, ...rest }) {
  const ref = useRef(null);
  const move = (e) => {
    if (reduced()) return;
    const el = ref.current,
      b = el.getBoundingClientRect();
    const x = (e.clientX - b.left) / b.width - 0.5,
      y = (e.clientY - b.top) / b.height - 0.5;
    el.style.transform = `perspective(900px) rotateX(${-y * max}deg) rotateY(${x * max}deg) translateZ(6px)`;
    el.style.setProperty("--gx", `${(x + 0.5) * 100}%`);
    el.style.setProperty("--gy", `${(y + 0.5) * 100}%`);
  };
  const leave = () => (ref.current.style.transform = "");
  return (
    <div ref={ref} className={"tilt " + className} onMouseMove={move} onMouseLeave={leave} {...rest}>
      {children}
    </div>
  );
}

export const fmtTime = (s) => (s < 60 ? `${Math.round(s)}s` : `${Math.floor(s / 60)}m ${Math.round(s % 60)}s`);
