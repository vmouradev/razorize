import { useRef, useState } from "react";

const frames = [{ scale: 1 }, { scale: 1.6, offset: 0.3, easing: "ease-out" }, { scale: 1 }];

export function Pulse() {
  const [active, setActive] = useState(false);
  const dot = useRef<HTMLElement>(null);
  function run() {
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
      dot.current?.animate(frames, { duration: 500, delay: 40, iterations: 2, direction: "alternate", fill: "backwards" });
    }
    setActive(!active);
  }
  return (
    <button type="button" className="pulse" aria-expanded={active} onClick={run}>
      <i ref={dot} />Avisos<em className="glow">novo</em>
    </button>
  );
}
