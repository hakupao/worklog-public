import { fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DateField, type DateFieldProps } from "../../src/ui/ov/DateField";
import { DatePanel, parseYmd, stepDate } from "../../src/ui/ov/DatePanel";
import { __resetLayersForTests, isTopLayer } from "../../src/ui/ov/layers";
import { Window } from "../../src/ui/ov/Window";
import { resetWorldStore } from "../../src/world/store";
import { V2TestProvider } from "../helpers";
import { osReduced, setReducedSource } from "../../src/motion/tokens";

beforeEach(() => vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("reduce"), media: q, addEventListener() {}, removeEventListener() {} })));
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); __resetLayersForTests(); resetWorldStore(); });

function renderField(p: Partial<DateFieldProps> = {}) {
  const onChange = vi.fn();
  const utils = render(<V2TestProvider lang="zh"><DateField value="2026-11-27" onChange={onChange} label="受領日" {...p} /></V2TestProvider>);
  const box = screen.getByLabelText("受領日") as HTMLInputElement;
  return { ...utils, box, onChange };
}
const openBtn = () => screen.getByRole("button", { name: "打开日历" });
const cell = (d: string) => document.querySelector<HTMLElement>(`[role=gridcell][data-date="${d}"]`)!;
const title = () => document.querySelector(".ov-dp .mo")!.textContent;

describe("parseYmd", () => {
  it("is strict about real calendar dates and zero-pads its output", () => {
    expect(parseYmd("2026-02-29")).toBeNull();
    expect(parseYmd("2028-02-29")).toBe("2028-02-29");
    expect(parseYmd("2026-2-3")).toBe("2026-02-03");
    expect(parseYmd(" 2026-11-27 ")).toBe("2026-11-27");
    expect(parseYmd("")).toBeNull();
    expect(parseYmd("2026-13-40")).toBeNull();
    expect(parseYmd("2026-00-10")).toBeNull();
    expect(parseYmd("26-1-1")).toBeNull();
    expect(parseYmd("2026-11")).toBeNull();
  });
  it("stepDate: arrows by a day / a week, PageUp/Down by a month (clamped to the month's end)", () => {
    expect(stepDate("2026-11-27", "ArrowDown")).toBe("2026-12-04");
    expect(stepDate("2026-11-01", "ArrowLeft")).toBe("2026-10-31");
    expect(stepDate("2026-11-27", "ArrowUp")).toBe("2026-11-20");
    expect(stepDate("2026-11-27", "ArrowRight")).toBe("2026-11-28");
    expect(stepDate("2026-01-31", "PageDown")).toBe("2026-02-28");
    expect(stepDate("2026-03-31", "PageUp")).toBe("2026-02-28");
    expect(stepDate("2026-11-27", "Tab")).toBeNull();
  });
});

describe("<DatePanel>", () => {
  function renderPanel(value: string | null = "2026-11-27", extra: { clearable?: boolean } = {}) {
    const onPick = vi.fn(), onMonth = vi.fn();
    render(<V2TestProvider lang="zh"><DatePanel value={value} month="2026-11" onPick={onPick} onMonth={onMonth} {...extra} /></V2TestProvider>);
    return { onPick, onMonth, grid: screen.getByRole("grid") };
  }

  it("2026-11: Sunday first, 11/01 a weekend; 11/03 and 11/23 holidays; the value selected", () => {
    const { grid } = renderPanel();
    const cells = within(grid).getAllByRole("gridcell");
    expect(cells[0].dataset.date).toBe("2026-11-01");
    expect(cells[0].dataset.kind).toBe("weekend");
    expect(cells).toHaveLength(42);                      // six fixed rows: the panel never changes height
    expect(cell("2026-11-03").dataset.kind).toBe("holiday");
    expect(cell("2026-11-23").dataset.kind).toBe("holiday");
    expect(cell("2026-11-02").dataset.kind).toBeUndefined();
    expect(cell("2026-11-27").getAttribute("aria-selected")).toBe("true");
    expect(cell("2026-11-26").getAttribute("aria-selected")).toBe("false");
    expect(within(grid).getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["日", "一", "二", "三", "四", "五", "六"]);
    expect(cell("2026-12-01").dataset.out).toBe("");     // the next month's days are muted
  });

  it("a break (設定 › 長期休暇) and a weekend inside it read as the break", () => {
    render(<V2TestProvider lang="zh"><DatePanel value={null} month="2026-12" onPick={vi.fn()} onMonth={vi.fn()} /></V2TestProvider>);
    expect(cell("2026-12-29").dataset.kind).toBe("break");
    expect(cell("2026-12-27").dataset.kind).toBe("weekend");
  });

  it("‹ › page the month; a day click picks; 今天 picks today; 清空 only when clearable", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-28T03:00:00Z"));
    try {
      const { onPick, onMonth } = renderPanel("2026-11-27", { clearable: true });
      fireEvent.click(screen.getByRole("button", { name: "上个月" }));
      expect(onMonth).toHaveBeenLastCalledWith("2026-10");
      fireEvent.click(screen.getByRole("button", { name: "下个月" }));
      expect(onMonth).toHaveBeenLastCalledWith("2026-12");
      fireEvent.click(cell("2026-11-10"));
      expect(onPick).toHaveBeenLastCalledWith("2026-11-10");
      fireEvent.click(screen.getByRole("button", { name: "今天" }));
      expect(onPick).toHaveBeenLastCalledWith("2026-10-28");
      fireEvent.click(screen.getByRole("button", { name: "清空" }));
      expect(onPick).toHaveBeenLastCalledWith(null);
    } finally { vi.useRealTimers(); }
  });

  it("no 清空 when not clearable; days outside min/max are disabled", () => {
    const onPick = vi.fn();
    render(<V2TestProvider lang="zh"><DatePanel value={null} month="2026-11" onPick={onPick} onMonth={vi.fn()} min="2026-11-05" max="2026-11-20" /></V2TestProvider>);
    expect(screen.queryByRole("button", { name: "清空" })).toBeNull();
    expect(cell("2026-11-04").getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(cell("2026-11-04"));
    expect(onPick).not.toHaveBeenCalled();
  });
});

describe("<DateField>", () => {
  it("typing a valid date commits it at once (as a native date input does), zero-padded", () => {
    const { box, onChange } = renderField();
    fireEvent.change(box, { target: { value: "2026-2-3" } });
    expect(onChange).toHaveBeenLastCalledWith("2026-02-03");
  });

  it("2026-13-40 then blur: no onChange, aria-invalid; Esc shows the last good value again", () => {
    const { box, onChange } = renderField();
    box.focus();
    fireEvent.change(box, { target: { value: "2026-13-40" } });
    fireEvent.blur(box);
    expect(onChange).not.toHaveBeenCalled();
    expect(box.getAttribute("aria-invalid")).toBe("true");
    box.focus();
    fireEvent.keyDown(box, { key: "Escape" });
    expect(box.value).toBe("2026-11-27");
    expect(box.getAttribute("aria-invalid")).toBeNull();
  });

  it("the button opens the panel on the value's month; the box press keeps the input's focus", () => {
    const { box } = renderField();
    box.focus();
    const md = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    openBtn().dispatchEvent(md);
    expect(md.defaultPrevented).toBe(true);
    fireEvent.click(openBtn());
    expect(screen.getByRole("grid")).toBeTruthy();
    expect(title()).toBe("2026 · 11");
    expect(box.getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement).toBe(box);
    // portalled, on the layer stack at --z-popover
    const pop = document.querySelector<HTMLElement>(".ov-dp")!;
    expect(pop.parentElement).toBe(document.body);
    expect(isTopLayer(pop)).toBe(true);
  });

  it("ArrowDown from 11/27 moves to 12/04 and switches the month; ↵ picks it", () => {
    const { box, onChange } = renderField();
    fireEvent.click(openBtn());
    expect(box.getAttribute("aria-activedescendant")).toBe(cell("2026-11-27").id);
    fireEvent.keyDown(box, { key: "ArrowDown" });
    expect(document.querySelector(".dp .mo")!.textContent).toBe("2026 · 12");
    expect(box.getAttribute("aria-activedescendant")).toBe(cell("2026-12-04").id);
    fireEvent.keyDown(box, { key: "PageUp" });
    expect(title()).toBe("2026 · 11");
    fireEvent.keyDown(box, { key: "PageDown" });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onChange).toHaveBeenLastCalledWith("2026-12-04");
    expect(screen.queryByRole("grid")).toBeNull();
  });

  it("a closed field: ↓ opens the panel (no move yet)", () => {
    const { box } = renderField();
    fireEvent.keyDown(box, { key: "ArrowDown" });
    expect(screen.getByRole("grid")).toBeTruthy();
    expect(box.getAttribute("aria-activedescendant")).toBe(cell("2026-11-27").id);
  });

  it("during IME composition ↵ does nothing", () => {
    const { box, onChange } = renderField();
    fireEvent.click(openBtn());
    fireEvent.keyDown(box, { key: "ArrowRight" });
    fireEvent.compositionStart(box);
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole("grid")).toBeTruthy();
    fireEvent.compositionEnd(box);
    fireEvent.keyDown(box, { key: "Enter", keyCode: 229 });
    expect(onChange).not.toHaveBeenCalled();
  });

  it("in a Window: the first Esc closes the panel only, the second reaches the window", () => {
    const onClose = vi.fn();
    render(<V2TestProvider lang="zh"><Window open onClose={onClose} label="窗"><DateField value="2026-11-27" onChange={() => {}} label="受領日" /></Window></V2TestProvider>);
    const box = screen.getByLabelText("受領日");
    box.focus();
    fireEvent.click(openBtn());
    fireEvent.keyDown(box, { key: "Escape" });
    expect(screen.queryByRole("grid")).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(box, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("an empty field: onChange(null) when clearable, invalid otherwise", () => {
    const a = renderField({ clearable: true });
    fireEvent.change(a.box, { target: { value: "" } });
    expect(a.onChange).toHaveBeenLastCalledWith(null);
    a.unmount();
    const b = renderField();
    fireEvent.change(b.box, { target: { value: "" } });
    fireEvent.blur(b.box);
    expect(b.onChange).not.toHaveBeenCalled();
    expect(b.box.getAttribute("aria-invalid")).toBe("true");
  });

  it("an invalid draft's ↵ is consumed (the parent never submits a stale value)", () => {
    const onKey = vi.fn();
    render(<V2TestProvider lang="zh"><div onKeyDown={onKey}><DateField value="2026-11-27" onChange={vi.fn()} label="受領日" /></div></V2TestProvider>);
    const box = screen.getByLabelText("受領日");
    fireEvent.change(box, { target: { value: "2026-13-40" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onKey).not.toHaveBeenCalled();
    expect(box.getAttribute("aria-invalid")).toBe("true");
    fireEvent.change(box, { target: { value: "2026-11-28" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onKey).toHaveBeenCalledTimes(1);
  });

  it("Esc over a valid (already sent) draft is the parent's; over an invalid one it only undoes", () => {
    const onKey = vi.fn();
    render(<V2TestProvider lang="zh"><div onKeyDown={onKey}><DateField value="2026-11-27" onChange={vi.fn()} label="受領日" /></div></V2TestProvider>);
    const box = screen.getByLabelText("受領日");
    fireEvent.change(box, { target: { value: "2026-11-3x" } });
    fireEvent.keyDown(box, { key: "Escape" });
    expect(onKey).not.toHaveBeenCalled();
    fireEvent.change(box, { target: { value: "2026-11-30" } });
    fireEvent.keyDown(box, { key: "Escape" });
    expect(onKey).toHaveBeenCalledTimes(1);
  });

  it("open panel: Home / t move to today (within min/max); Delete / Backspace with nothing typed clear a clearable field", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-28T03:00:00Z"));
    try {
      const { box, onChange } = renderField({ clearable: true });
      fireEvent.click(openBtn());
      fireEvent.keyDown(box, { key: "Home" });
      expect(title()).toBe("2026 · 10");
      expect(box.getAttribute("aria-activedescendant")).toBe(cell("2026-10-28").id);
      fireEvent.keyDown(box, { key: "PageDown" });
      fireEvent.keyDown(box, { key: "t" });
      expect(box.getAttribute("aria-activedescendant")).toBe(cell("2026-10-28").id);
      fireEvent.keyDown(box, { key: "Delete" });
      expect(onChange).toHaveBeenLastCalledWith(null);
      expect(screen.queryByRole("grid")).toBeNull();
    } finally { vi.useRealTimers(); }
  });

  it("Home outside min/max stays put; Backspace on a non-clearable field is the input's", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-28T03:00:00Z"));
    try {
      const { box, onChange } = renderField({ min: "2026-11-01" });
      fireEvent.click(openBtn());
      fireEvent.keyDown(box, { key: "Home" });
      expect(box.getAttribute("aria-activedescendant")).toBe(cell("2026-11-27").id);
      fireEvent.keyDown(box, { key: "Backspace" });
      expect(onChange).not.toHaveBeenCalled();
      expect(screen.getByRole("grid")).toBeTruthy();
    } finally { vi.useRealTimers(); }
  });

  it("onValid follows what the field shows", () => {
    const onValid = vi.fn();
    const { box } = renderField({ onValid });
    fireEvent.change(box, { target: { value: "2026-10-" } });
    expect(onValid).toHaveBeenLastCalledWith(false);
    fireEvent.change(box, { target: { value: "2026-10-01" } });
    expect(onValid).toHaveBeenLastCalledWith(true);
    fireEvent.change(box, { target: { value: "" } });
    expect(onValid).toHaveBeenLastCalledWith(false);   // not clearable
    fireEvent.keyDown(box, { key: "Escape" });
    expect(onValid).toHaveBeenLastCalledWith(true);    // the last good value is back
  });

  it("the panel sits under the input when the box has no width (Listbox's fallback)", () => {
    const { box } = renderField();
    vi.spyOn(box.parentElement!, "getBoundingClientRect").mockReturnValue({ left: 0, right: 0, width: 0, top: 0, bottom: 0, height: 0, x: 0, y: 0, toJSON() {} } as DOMRect);
    vi.spyOn(box, "getBoundingClientRect").mockReturnValue({ left: 100, right: 300, width: 200, top: 40, bottom: 64, height: 24, x: 100, y: 40, toJSON() {} } as DOMRect);
    fireEvent.click(openBtn());
    const pop = document.querySelector<HTMLElement>(".ov-dp")!;
    expect(pop.style.top).toBe("68px");
    expect(pop.style.left).toBe("100px");
  });

  it("a blur writes the normalized form back", () => {
    function Host() {
      const [v, setV] = useState<string | null>("2026-11-27");
      return <V2TestProvider lang="zh"><DateField value={v} onChange={setV} label="受領日" /></V2TestProvider>;
    }
    render(<Host />);
    const box = screen.getByLabelText("受領日") as HTMLInputElement;
    box.focus();
    fireEvent.change(box, { target: { value: "2026-2-3" } });
    expect(box.value).toBe("2026-2-3");
    fireEvent.blur(box);
    expect(box.value).toBe("2026-02-03");
  });
});

describe("DatePanel months ‹ › (motion §9: the day grid swaps in from the direction)", () => {
  let calls: { el: Element; kf: Keyframe[]; o: KeyframeAnimationOptions }[] = [];
  beforeEach(() => {
    calls = [];
    (Element.prototype as unknown as { animate: unknown }).animate = vi.fn(function (this: Element, kf: Keyframe[], o: KeyframeAnimationOptions) {
      calls.push({ el: this, kf, o });
      return { finished: new Promise<void>(() => {}), cancel() {} };
    });
  });
  afterEach(() => { delete (Element.prototype as unknown as { animate?: unknown }).animate; setReducedSource(osReduced); });
  function Paged() {
    const [m, setM] = useState("2026-11");
    return <V2TestProvider lang="zh"><DatePanel value={null} month={m} onPick={() => {}} onMonth={setM} /></V2TestProvider>;
  }
  it("› slides the grid in from +16px, ‹ from −16px, over base; opening the panel does not", () => {
    setReducedSource(() => false);
    render(<Paged />);
    expect(calls).toHaveLength(0);
    const grid = document.querySelector(".dp-g")!;
    fireEvent.click(screen.getByRole("button", { name: "下个月" }));
    expect(calls.filter((c) => c.el === grid).map((c) => [c.kf[0].transform, c.o.duration])).toEqual([["translateX(16px)", 260]]);
    expect(document.querySelector(".dp .mo")!.textContent).toBe("2026 · 12");
    calls = [];
    fireEvent.click(screen.getByRole("button", { name: "上个月" }));
    expect(calls.filter((c) => c.el === grid).map((c) => c.kf[0].transform)).toEqual(["translateX(-16px)"]);
  });
  it("reduced motion: the month changes at once", () => {
    setReducedSource(() => true);
    render(<Paged />);
    fireEvent.click(screen.getByRole("button", { name: "下个月" }));
    expect(calls).toHaveLength(0);
  });
});
