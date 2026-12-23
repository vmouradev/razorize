import { useRef } from "react";
import { motion } from "motion/react";

export function Slider({ onDrop }: { onDrop?: () => void }) {
  const track = useRef<HTMLDivElement>(null);
  return (
    <div className="track" ref={track}>
      <motion.span className="thumb" drag="x" dragConstraints={track} dragElastic={0.2} style={{ x: 24 }} onDragEnd={() => onDrop?.()} />
      <motion.span className="thumb return" drag dragSnapToOrigin dragTransition={{ bounceStiffness: 500, bounceDamping: 15 }} />
    </div>
  );
}
