import { useEffect, useState } from "react";

/** True on phone-width screens; charts drop colour bars and shorten labels. */
export function useNarrow(px = 640): boolean {
  const q = `(max-width: ${px}px)`;
  const [narrow, setNarrow] = useState(() => window.matchMedia(q).matches);
  useEffect(() => {
    const mq = window.matchMedia(q);
    const on = () => setNarrow(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, [q]);
  return narrow;
}

export const shortLabel = (s: string, n = 13) => (s.length <= n ? s : s.replace("Gran Limousine", "GL").replace("Gran Coupe", "GC").replace("Range Rover", "RR").replace("Discovery", "Disco").slice(0, n));
