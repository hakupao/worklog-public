import { describe, expect, it } from "vitest";
import { entranceOf } from "../src/ui/ledEntrance";

// One table for every entrance rule (M2 adds inSlide rows, M3 intent rows).
describe("entranceOf", () => {
  it.each([
    [{ opening: true,  still: false }, "opening"],
    [{ opening: true,  still: true  }, "opening"],
    [{ opening: false, still: false }, "short"],
    [{ opening: false, still: true  }, "short"],
    // the page entrance window (§5): judged by the board's mount time against the slide's end
    [{ opening: false, still: false, pe: { slideEnd: 100 }, mountedAt: 50  }, "inSlide"],
    [{ opening: false, still: false, pe: { slideEnd: 100 }, mountedAt: 100 }, "inSlide"],
    [{ opening: false, still: false, pe: { slideEnd: 100 }, mountedAt: 150 }, "short"],
    [{ opening: false, still: false, pe: null,              mountedAt: 50  }, "short"],
    [{ opening: true,  still: false, pe: { slideEnd: 100 }, mountedAt: 50  }, "opening"],
    // mounted while its page change was under way, before Shell opened the window (no pe yet, or an old one)
    [{ opening: false, still: false, changing: true, pe: { slideEnd: 100 }, mountedAt: 900 }, "inSlide"],
    [{ opening: true,  still: false, changing: true }, "opening"],
    // an in-page swap intent (§8): its direction; the page slide and the opening win over it
    [{ opening: false, still: false, intent: { dir: 1 as const } }, { dir: 1 }],
    [{ opening: false, still: false, intent: { dir: 0 as const } }, { dir: 0 }],
    [{ opening: false, still: false, pe: { slideEnd: 100 }, mountedAt: 50, intent: { dir: 1 as const } }, "inSlide"],
    [{ opening: false, still: false, pe: { slideEnd: 100 }, mountedAt: 150, intent: { dir: -1 as const } }, { dir: -1 }],
    [{ opening: true,  still: false, intent: { dir: 1 as const } }, "opening"],
  ])("%o → %o", (i, want) => expect(entranceOf(i)).toEqual(want));
});
