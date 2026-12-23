import type { PointerEvent } from "react";
import { motion, useMotionValue, useSpring } from "motion/react";

const spring = { stiffness: 150, damping: 15, mass: 0.1 };
const strength = 0.4;

export function Magnet() {
  const x = useMotionValue(0);
  const y = useMotionValue(0);
  const springX = useSpring(x, spring);
  const springY = useSpring(y, spring);
  function move(event: PointerEvent<HTMLButtonElement>) {
    const { left, top, width, height } = event.currentTarget.getBoundingClientRect();
    x.set((event.clientX - left - width / 2) * strength);
    y.set((event.clientY - top - height / 2) * strength);
  }
  function leave() {
    x.set(0);
    y.set(0);
  }
  return (
    <motion.button type="button" className="magnet" style={{ x: springX, y: springY }} onPointerMove={move} onPointerLeave={leave}>
      Continuar
    </motion.button>
  );
}
