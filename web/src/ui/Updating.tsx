import { useLayoutEffect, useRef } from "react";
import { t } from "../i18n/t";
import { ghostAt } from "../motion/ghost";
import { DUR } from "../motion/tokens";
import { useV2 } from "./context";
import { Led } from "./Led";

/** 「更新中…」 beside a page's week keys (motion §9): it comes in with the board's own short entrance and goes as a copy
 *  fading out over quick in its place. The live region itself leaves at once, so nothing announces a stale status. */
export function Updating({ on }: { on: boolean }) {
  return on ? <Shown /> : null;
}

function Shown() {
  const { lang } = useV2();
  const ref = useRef<HTMLSpanElement>(null);
  // the cleanup of a component being removed runs while its node is still laid out (React deletes after it). A status
  // gone before its first frame was never seen: nothing to fade.
  useLayoutEffect(() => {
    const el = ref.current;
    let painted = false;
    const id = requestAnimationFrame(() => { painted = true; });
    return () => { cancelAnimationFrame(id); if (painted) ghostAt(el, DUR.quick); };
  }, []);
  return <span ref={ref} role="status"><Led ui tier={3} fit text={t(lang, "tl.updating")} /></span>;
}
