import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { __resetLayersForTests, isTopLayer, topLayer } from "../../src/ui/ov/layers";
import { Listbox, type ListboxProps, type ListOption } from "../../src/ui/ov/Listbox";
import { Window } from "../../src/ui/ov/Window";
import { resetWorldStore } from "../../src/world/store";
import { V2TestProvider } from "../helpers";

beforeEach(() => vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("reduce"), media: q, addEventListener() {}, removeEventListener() {} })));
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); __resetLayersForTests(); resetWorldStore(); });

const NAMES: ListOption<string>[] = ["佐藤", "田中", "佐々木", "鈴木"].map((n) => ({ value: n, label: n }));

function renderBox(p: Partial<ListboxProps<string>> = {}) {
  const onChange = vi.fn(), onExit = vi.fn();
  const utils = render(<V2TestProvider><Listbox value={null} options={NAMES} onChange={onChange} onExit={onExit} label="依頼元" filterable {...p} /></V2TestProvider>);
  const cb = screen.getByRole("combobox", { name: "依頼元" }) as HTMLInputElement;
  return { ...utils, cb, onChange, onExit };
}
const labels = () => within(screen.getByRole("listbox")).getAllByRole("option").map((o) => o.textContent);

describe("<Listbox>", () => {
  it("filtering 「佐」 leaves 佐藤 and 佐々木", () => {
    const { cb } = renderBox();
    fireEvent.change(cb, { target: { value: "佐" } });
    expect(labels()).toEqual(["佐藤", "佐々木"]);
  });

  it("↓↓↵ picks the second row", () => {
    const { cb, onChange } = renderBox();
    fireEvent.keyDown(cb, { key: "ArrowDown" });
    fireEvent.keyDown(cb, { key: "ArrowDown" });
    fireEvent.keyDown(cb, { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith("田中");
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("↑ wraps to the last row, Home / End jump", () => {
    const { cb } = renderBox();
    fireEvent.keyDown(cb, { key: "ArrowDown" });
    fireEvent.keyDown(cb, { key: "ArrowUp" });
    const act_ = () => document.getElementById(cb.getAttribute("aria-activedescendant")!)!.textContent;
    expect(act_()).toBe("鈴木");
    fireEvent.keyDown(cb, { key: "Home" });
    expect(act_()).toBe("佐藤");
    fireEvent.keyDown(cb, { key: "End" });
    expect(act_()).toBe("鈴木");
  });

  it("while composing, ↵ and Esc do nothing", () => {
    const { cb, onChange, onExit } = renderBox();
    fireEvent.keyDown(cb, { key: "ArrowDown" });
    fireEvent.keyDown(cb, { key: "Enter", isComposing: true });
    fireEvent.keyDown(cb, { key: "Escape", isComposing: true });
    expect(onChange).not.toHaveBeenCalled();
    expect(onExit).not.toHaveBeenCalled();
    expect(screen.getByRole("listbox")).toBeTruthy();
  });

  it("the create row shows only when the query has no exact match, and calls onCreate(q)", () => {
    const onCreate = vi.fn();
    const { cb } = renderBox({ create: { label: (q) => `＋ 新增「${q}」`, onCreate } });
    fireEvent.change(cb, { target: { value: "佐" } });
    expect(labels()).toEqual(["佐藤", "佐々木", "＋ 新增「佐」"]);
    fireEvent.change(cb, { target: { value: "佐藤" } });
    expect(labels()).toEqual(["佐藤"]);
    fireEvent.change(cb, { target: { value: "山田" } });
    fireEvent.click(screen.getByRole("option", { name: "＋ 新增「山田」" }));
    expect(onCreate).toHaveBeenCalledWith("山田");
  });

  it("ARIA: combobox expanded / controls / activedescendant; the rows are options with aria-selected", () => {
    const { cb } = renderBox({ value: "田中" });
    expect(cb.getAttribute("aria-expanded")).toBe("false");
    expect(cb.value).toBe("田中");
    fireEvent.click(cb);
    const lb = screen.getByRole("listbox");
    expect(cb.getAttribute("aria-expanded")).toBe("true");
    expect(cb.getAttribute("aria-controls")).toBe(lb.id);
    const active = document.getElementById(cb.getAttribute("aria-activedescendant")!)!;
    expect(active.textContent).toBe("田中");                       // opens on the current value
    expect(within(lb).getAllByRole("option").map((o) => o.getAttribute("aria-selected"))).toEqual(["false", "true", "false", "false"]);
  });

  it("is portalled to <body> and is the top layer while open", () => {
    const { cb, container } = renderBox();
    fireEvent.click(cb);
    const lb = screen.getByRole("listbox");
    expect(container.contains(lb)).toBe(false);
    const pop = lb.closest(".ov-lb") as HTMLElement;
    expect(pop.parentElement).toBe(document.body);
    expect(isTopLayer(pop)).toBe(true);
    fireEvent.keyDown(cb, { key: "Escape" });
    expect(isTopLayer(pop)).toBe(false);
  });

  it("a press on a row keeps focus in the input (mousedown prevented), so the pick is not preceded by a blur", () => {
    const { cb } = renderBox();
    fireEvent.click(cb);
    expect(fireEvent.mouseDown(screen.getAllByRole("option")[0])).toBe(false);
  });

  it("a click on the box's ▾ toggles it too; a click on a row picks and does not reopen it", () => {
    const { cb, onChange } = renderBox();
    fireEvent.click(cb.parentElement!.querySelector(".ch")!);
    expect(cb.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(screen.getByRole("option", { name: "田中" }));
    expect(onChange).toHaveBeenCalledWith("田中");
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("a press on the ▾ / the box padding keeps focus in the input (no blur → no onExit) and opens the list", () => {
    const { cb, onExit } = renderBox();
    act(() => cb.focus());
    const ch = cb.parentElement!.querySelector(".ch")!;
    expect(fireEvent.mouseDown(ch)).toBe(false);                 // prevented: the browser keeps focus on the input
    expect(fireEvent.mouseDown(cb.parentElement!)).toBe(false);
    expect(fireEvent.mouseDown(cb)).toBe(true);                  // the input's own press is left alone (caret)
    fireEvent.click(ch);
    expect(cb.getAttribute("aria-expanded")).toBe("true");
    expect(onExit).not.toHaveBeenCalled();
  });

  it("required → aria-required on the input", () => {
    const { cb } = renderBox({ required: true });
    expect(cb.getAttribute("aria-required")).toBe("true");
  });

  it("re-picking the current value calls onExit, not onChange", () => {
    const { cb, onChange, onExit } = renderBox({ value: "田中" });
    fireEvent.click(cb);
    fireEvent.click(screen.getByRole("option", { name: "田中" }));
    expect(onExit).toHaveBeenCalledTimes(1);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("blur without a pick calls onExit; after a pick it does not", () => {
    const a = renderBox();
    fireEvent.focus(a.cb); fireEvent.blur(a.cb);
    expect(a.onExit).toHaveBeenCalledTimes(1);
    a.unmount();
    const b = renderBox();
    fireEvent.focus(b.cb); fireEvent.click(b.cb);
    fireEvent.click(screen.getByRole("option", { name: "鈴木" }));
    fireEvent.blur(b.cb);
    expect(b.onChange).toHaveBeenCalledWith("鈴木");
    expect(b.onExit).not.toHaveBeenCalled();
  });

  it("free mode: typing is the value; Tab picks the active row; Enter with no active row reaches the parent", () => {
    const parentKey = vi.fn();
    function Free() {
      const [v, setV] = useState("");
      return <div onKeyDown={(e) => parentKey(e.key)}><Listbox free value={v} options={NAMES} onChange={setV} label="依頼元" /></div>;
    }
    render(<V2TestProvider><Free /></V2TestProvider>);
    const cb = screen.getByRole("combobox") as HTMLInputElement;
    fireEvent.change(cb, { target: { value: "佐" } });
    expect(cb.value).toBe("佐");
    expect(cb.getAttribute("aria-activedescendant")).toBeNull();
    fireEvent.keyDown(cb, { key: "Enter" });
    expect(parentKey).toHaveBeenCalledWith("Enter");
    fireEvent.change(cb, { target: { value: "佐" } });
    fireEvent.keyDown(cb, { key: "ArrowDown" });
    fireEvent.keyDown(cb, { key: "ArrowDown" });
    fireEvent.keyDown(cb, { key: "Tab" });
    expect(cb.value).toBe("佐々木");
  });

  it("not filterable (≤ 7 options by default): the input is read-only", () => {
    const { cb } = renderBox({ filterable: undefined });
    expect(cb.readOnly).toBe(true);
    const many = Array.from({ length: 8 }, (_, i) => ({ value: `v${i}`, label: `L${i}` }));
    renderBox({ filterable: undefined, options: many, label: "多" });
    expect((screen.getByRole("combobox", { name: "多" }) as HTMLInputElement).readOnly).toBe(false);
  });

  it("a 60-character CJK label ellipsizes (.t) and its hint stays visible (.n, flex:none)", () => {
    const long = "長".repeat(60);
    const { cb } = renderBox({ options: [{ value: "x", label: long, hint: "3 件" }] });
    fireEvent.click(cb);
    const row = screen.getByRole("option");
    expect(row.querySelector(".t")!.textContent).toBe(long);
    expect(row.querySelector(".n")!.textContent).toBe("3 件");
    const css = readFileSync("src/styles/ov.css", "utf8");
    expect(css).toMatch(/\.ov-lb \.it \.t\{[^}]*text-overflow:ellipsis/);
    expect(css).toMatch(/\.ov-lb \.it \.n\{[^}]*flex:none/);
    expect(css).toMatch(/\.ov-lb\{[^}]*z-index:var\(--z-popover\)/);
  });

  it("placed under the input, flipped above when there is no room below", () => {
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(200);
    const { cb } = renderBox();
    vi.spyOn(cb, "getBoundingClientRect").mockReturnValue({ left: 100, right: 300, width: 200, top: 100, bottom: 124, height: 24, x: 100, y: 100, toJSON() {} } as DOMRect);
    fireEvent.click(cb);
    const pop = screen.getByRole("listbox").closest(".ov-lb") as HTMLElement;
    expect(pop.style.top).toBe("128px");
    fireEvent.keyDown(cb, { key: "Escape" });
    vi.spyOn(cb, "getBoundingClientRect").mockReturnValue({ left: 100, right: 300, width: 200, top: window.innerHeight - 60, bottom: window.innerHeight - 36, height: 24, x: 100, y: 0, toJSON() {} } as DOMRect);
    fireEvent.click(cb);
    const pop2 = screen.getByRole("listbox").closest(".ov-lb") as HTMLElement;
    expect(pop2.style.top).toBe(`${window.innerHeight - 60 - 4 - 200}px`);
  });

  it("inside an open Window: the first Esc closes only the popup, the second calls onExit; the Window stays open", () => {
    const onClose = vi.fn(), onExit = vi.fn();
    render(<V2TestProvider><Window open onClose={onClose} label="窗"><Listbox value={null} options={NAMES} onChange={() => {}} onExit={onExit} label="依頼元" /></Window></V2TestProvider>);
    const cb = screen.getByRole("combobox");
    act(() => cb.focus());
    fireEvent.keyDown(cb, { key: "ArrowDown" });
    expect(screen.getByRole("listbox")).toBeTruthy();
    fireEvent.keyDown(cb, { key: "Escape" });
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(onExit).not.toHaveBeenCalled();
    fireEvent.keyDown(cb, { key: "Escape" });
    expect(onExit).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: "窗" })).toBeTruthy();
  });

  it("no onExit: a closed Esc reaches the enclosing Window, which closes", () => {
    const onClose = vi.fn();
    render(<V2TestProvider><Window open onClose={onClose} label="窗"><Listbox value={null} options={NAMES} onChange={() => {}} label="依頼元" /></Window></V2TestProvider>);
    const cb = screen.getByRole("combobox");
    fireEvent.keyDown(cb, { key: "ArrowDown" });
    fireEvent.keyDown(cb, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(cb, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("<Listbox> exit (T1)", () => {
  it("a pick leaves a fading copy of the popup on the body; the layer stack is empty again", () => {
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} }));
    const animate = vi.fn(() => ({ finished: new Promise<void>(() => {}) }));
    (Element.prototype as unknown as { animate: unknown }).animate = animate;
    try {
      const { cb } = renderBox();
      fireEvent.keyDown(cb, { key: "ArrowDown" });
      expect(screen.getByRole("listbox")).toBeTruthy();
      expect(topLayer()).not.toBeNull();
      fireEvent.keyDown(cb, { key: "Enter" });
      expect(screen.queryByRole("listbox")).toBeNull();                      // the real popup is gone at once
      const ghosts = [...document.body.querySelectorAll<HTMLElement>("[aria-hidden=true][inert]")];
      expect(ghosts).toHaveLength(1);
      expect(ghosts[0].matches("[role=listbox]") || !!ghosts[0].querySelector("[role=listbox]")).toBe(true);   // the popup's copy
      expect(animate).toHaveBeenCalledTimes(1);
      expect(topLayer()).toBeNull();
    } finally { delete (Element.prototype as unknown as { animate?: unknown }).animate; }
  });
});
