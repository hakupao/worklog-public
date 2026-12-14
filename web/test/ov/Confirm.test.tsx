import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { useRef, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { t } from "../../src/i18n/t";
import { Drawer } from "../../src/ui/Drawer";
import { Confirm } from "../../src/ui/ov/Confirm";
import { __resetLayersForTests } from "../../src/ui/ov/layers";
import { resetWorldStore } from "../../src/world/store";
import { V2TestProvider } from "../helpers";

// reduced motion: no exit hold, so a close unmounts at once and focus return is observable without timers
beforeEach(() => vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("reduce"), media: q, addEventListener() {}, removeEventListener() {} })));
afterEach(() => { vi.unstubAllGlobals(); __resetLayersForTests(); resetWorldStore(); });

/** A drawer with a delete trigger: the confirm opens above it, as at the four call sites. */
function Harness({ busy, onCancel = () => {}, onConfirm = () => {} }: { busy?: { done: number; total: number } | boolean; onCancel?: () => void; onConfirm?: () => void }) {
  const [asking, setAsking] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <V2TestProvider>
      <Drawer open onClose={() => {}} label="案件">
        <button ref={trigger} onClick={() => { trigger.current?.focus(); setAsking(true); }}>删除案件</button>
        <Confirm open={asking} title={t("zh", "ov.confirm.delete")} message={<>删除 0915-01？<b>删除后无法恢复。</b></>}
          confirmLabel="确认删除" busy={busy}
          onCancel={() => { onCancel(); setAsking(false); }} onConfirm={onConfirm} />
      </Drawer>
    </V2TestProvider>
  );
}
const confirm = () => screen.getByRole("alertdialog", { name: t("zh", "ov.confirm.delete") });

describe("<Confirm>", () => {
  it("a B window above the drawer, portalled to <body>; the message with its danger part; focus starts on 取消", () => {
    render(<Harness />);
    fireEvent.click(screen.getByText("删除案件"));
    const c = confirm();
    expect(c.classList.contains("ov-win")).toBe(true);
    expect(c.closest("aside")).toBeNull();                         // not inside the drawer
    expect(c.parentElement!.parentElement).toBe(document.body);
    expect(c.querySelector("b")!.textContent).toBe("删除后无法恢复。");
    expect(document.getElementById(c.getAttribute("aria-describedby")!)!.textContent).toBe("删除 0915-01？删除后无法恢复。");
    expect(document.activeElement).toBe(within(c).getByRole("button", { name: t("zh", "ov.cancel") }));
  });
  it("Esc calls onCancel and closes only the confirm: the drawer stays open; focus back on the trigger", async () => {
    const onCancel = vi.fn();
    render(<Harness onCancel={onCancel} />);
    fireEvent.click(screen.getByText("删除案件"));
    await act(async () => { fireEvent.keyDown(document.activeElement!, { key: "Escape" }); });
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(screen.getByRole("dialog", { name: "案件" }).getAttribute("aria-hidden")).toBeNull();
    expect(document.activeElement).toBe(screen.getByText("删除案件"));
  });
  it("the danger cell confirms", () => {
    const onConfirm = vi.fn();
    render(<Harness onConfirm={onConfirm} />);
    fireEvent.click(screen.getByText("删除案件"));
    fireEvent.click(within(confirm()).getByRole("button", { name: "确认删除" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });
  it("busy {1,3}: 进行中 1/3, both cells disabled, and Esc / the scrim do not close it", () => {
    const onCancel = vi.fn();
    const { rerender } = render(<Harness onCancel={onCancel} />);
    fireEvent.click(screen.getByText("删除案件"));
    rerender(<Harness onCancel={onCancel} busy={{ done: 1, total: 3 }} />);
    const c = confirm();
    expect(within(c).getByRole("status").textContent).toBe(t("zh", "ov.busy", { a: 1, b: 3 }));
    expect(t("zh", "ov.busy", { a: 1, b: 3 })).toContain("1/3");
    for (const b of within(c).getAllByRole("button")) expect(b).toBeDisabled();       // the head's [ESC] too
    fireEvent.keyDown(c, { key: "Escape" });
    fireEvent.click(document.querySelector(".ov-layer > .ov-scrim")!);
    expect(onCancel).not.toHaveBeenCalled();
    expect(confirm()).toBeTruthy();
  });
  it("busy=true disables both cells without a count", () => {
    const { rerender } = render(<Harness />);
    fireEvent.click(screen.getByText("删除案件"));
    rerender(<Harness busy />);
    expect(within(confirm()).queryByRole("status")).toBeNull();
    expect(within(confirm()).getByRole("button", { name: "确认删除" })).toBeDisabled();
  });
});
