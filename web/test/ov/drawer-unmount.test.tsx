import { render } from "@testing-library/react";
import { useLayoutEffect, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// N6 item 3 (R1 §9 「抽屉开着时换内容」): a drawer still open when its whole page goes (a dock page change) must not
// ghost its content — the page is gone, the copy would fade over the next one. A swap of content while it stays open
// still does. ghostAt is a spy here (in jsdom the real one does nothing without WAAPI and a laid-out box, so counting
// [data-ghost] would prove nothing).
const ghost = vi.hoisted(() => ({ at: vi.fn() }));
vi.mock("../../src/motion/ghost", async (orig) => ({ ...(await orig<typeof import("../../src/motion/ghost")>()), ghostAt: ghost.at }));

import { Drawer } from "../../src/ui/Drawer";
import { __resetLayersForTests } from "../../src/ui/ov/layers";
import { V2TestProvider } from "../helpers";

beforeEach(() => { ghost.at.mockClear(); });
afterEach(() => { __resetLayersForTests(); });

describe("React's cleanup order on a subtree's removal (pins where the Drawer's flag can live)", () => {
  it("parent layout cleanup, then the portal host's ref detach, then the child's layout cleanup", () => {
    const log: string[] = [];
    function Child() { useLayoutEffect(() => () => { log.push("child layout"); }, []); return null; }
    function Parent({ children }: { children: ReactNode }) {
      useLayoutEffect(() => () => { log.push("parent layout"); }, []);
      return createPortal(<aside ref={(n) => { if (!n) log.push("host ref null"); }}>{children}</aside>, document.body);
    }
    const { rerender } = render(<div><Parent><Child /></Parent></div>);
    rerender(<div />);
    expect(log).toEqual(["parent layout", "host ref null", "child layout"]);
  });
});

describe("<Drawer> removed with its page while open (N6 item 3)", () => {
  const Page = ({ row }: { row: number }) => (
    <section><Drawer open onClose={() => {}} label="dw"><div key={row} className="ov-dw">row {row}</div></Drawer></section>
  );
  const app = (page: ReactNode) => <V2TestProvider>{page}</V2TestProvider>;
  it("the content swapped while open: the old content is ghosted (control)", () => {
    const { rerender } = render(app(<Page row={1} />));
    expect(document.querySelector<HTMLElement>("aside.ov-drawer")!.dataset.ov).toMatch(/^(enter|open)$/);
    rerender(app(<Page row={2} />));
    expect(ghost.at).toHaveBeenCalledTimes(1);
  });
  it("the whole page goes with the drawer open: no ghost", () => {
    const { rerender } = render(app(<Page row={1} />));
    expect(document.querySelector<HTMLElement>("aside.ov-drawer")!.dataset.ov).toMatch(/^(enter|open)$/);
    rerender(app(<p>next page</p>));
    expect(document.querySelector("aside.ov-drawer")).toBeNull();
    expect(ghost.at).not.toHaveBeenCalled();
  });
});
