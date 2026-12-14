import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SettingsPage } from "../src/pages/SettingsPage";
import { DEFAULT_PREFS } from "../src/prefs/defaults";
import type { Prefs } from "../src/prefs/types";
import { toggleWorld } from "../src/world/transitions";
import { V2Context } from "../src/ui/context";

function renderPage(prefs: Prefs = DEFAULT_PREFS) {
  let cur = prefs;
  const setPrefs = vi.fn((u: (p: Prefs) => Prefs) => { cur = u(cur); });
  const resetPrefs = vi.fn(), setLang = vi.fn();
  render(<V2Context.Provider value={{ prefs, lang: prefs.lang, setPrefs, resetPrefs, setLang }}><SettingsPage /></V2Context.Provider>);
  return { setPrefs, resetPrefs, setLang, get: () => cur };
}
// i picks the occurrence when a name appears more than once.
const item = (name: string, i = 0) => screen.getAllByText(name)[i].closest(".it") as HTMLElement;

vi.mock("../src/world/transitions", async (orig) => ({ ...(await orig<object>()), toggleWorld: vi.fn(async () => {}) }));
beforeEach(() => { vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null); });
afterEach(() => { window.location.hash = ""; });

describe("SettingsPage", () => {
  it("shows the current speed pressed", () => {
    renderPage();
    expect(within(item("速度")).getByRole("button", { name: "1×" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("shows only speed, world switch and the motion switch in the 动效 group", () => {
    const s = renderPage();
    expect(screen.queryByText("打开 / 切换页面")).toBeNull();
    expect(screen.queryByText("切换语言")).toBeNull();
    const hs = screen.getAllByRole("heading").map((h) => h.textContent);
    expect(hs.slice(0, 4)).toEqual(["语言", "底部菜单", "动效", "表世界"]);
    const motion = screen.getByRole("heading", { name: "动效" }), front = screen.getByRole("heading", { name: "表世界" });
    const names = [...document.querySelectorAll(".it")].filter((el) =>
      motion.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING && front.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_PRECEDING)
      .map((el) => el.querySelector(".nmx b")?.textContent);
    expect(names).toEqual(["速度", "表 ⇄ 里 切换", "动效开关"]);
    const g = item("动效开关");
    expect(within(g).getByRole("button", { name: "开" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(within(g).getByRole("button", { name: "关" }));
    expect(s.get().anim).toBe("off");
  });

  it("keeps fx / ofx in the saved prefs untouched", () => {
    const stored = { ...DEFAULT_PREFS, fx: { load: "scan", lang: "flap", data: "none" }, ofx: { load: "fade", lang: "roll", data: "slide" } } as Prefs;
    const s = renderPage(stored);
    fireEvent.click(within(item("速度")).getByRole("button", { name: "0.5×" }));
    expect([s.get().fx, s.get().ofx]).toEqual([stored.fx, stored.ofx]);
  });

  it("speed, world switch and font", () => {
    const s = renderPage();
    fireEvent.click(within(item("速度")).getByRole("button", { name: "0.5×" }));
    fireEvent.click(within(item("表 ⇄ 里 切换")).getByRole("button", { name: "墨聚合" }));
    fireEvent.click(within(item("表世界字体")).getByRole("button", { name: /Geist/ }));
    expect([s.get().speed, s.get().worldFx, s.get().omote.font]).toEqual([0.5, "ink", "geist"]);
  });

  it("the world switch offers only 快扫 and 墨聚合, with the current one pressed", () => {
    renderPage({ ...DEFAULT_PREFS, worldFx: "ink" });
    const g = item("表 ⇄ 里 切换");
    expect(within(g).getAllByRole("button", { pressed: undefined }).filter((b) => b.hasAttribute("aria-pressed")).map((b) => b.textContent)).toEqual(["快扫", "墨聚合"]);
    expect(within(g).getByRole("button", { name: "墨聚合" }).getAttribute("aria-pressed")).toBe("true");
    expect(within(g).getByRole("button", { name: "快扫" }).getAttribute("aria-pressed")).toBe("false");
  });

  it("bottom menu: auto-hide by default, 常驻 writes dock: pin", () => {
    const s = renderPage();
    expect(within(item("显示方式")).getByRole("button", { name: "自动隐藏" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(within(item("显示方式")).getByRole("button", { name: "常驻" }));
    expect(s.get().dock).toBe("pin");
  });

  it("module checkboxes: checked = shown; unchecking adds the id to hide", () => {
    const s = renderPage();
    const box = within(item("表世界显示的模块"));
    expect((box.getByRole("checkbox", { name: "AI 费用" }) as HTMLInputElement).checked).toBe(false);
    expect((box.getByRole("checkbox", { name: "统计 · AI 费用" }) as HTMLInputElement).checked).toBe(false);
    expect((box.getByRole("checkbox", { name: "统计 · 周复盘" }) as HTMLInputElement).checked).toBe(false);
    fireEvent.click(box.getByRole("checkbox", { name: "运行图" }));
    expect(s.get().omote.hide).toEqual(["now.cost", "stats.cost", "stats.review", "now.dia"]);
  });

  it("language buttons go through setLang", () => {
    const s = renderPage();
    fireEvent.click(within(item("界面语言")).getByRole("button", { name: "日本語" }));
    expect(s.setLang).toHaveBeenCalledWith("ja", expect.any(HTMLButtonElement));
  });

  it("restore defaults", () => {
    const s = renderPage({ ...DEFAULT_PREFS, speed: 0.25 });
    fireEvent.click(screen.getByRole("button", { name: "恢复默认" }));   // the page-level reset; 日历's is 恢复默认日历
    expect(s.resetPrefs).toHaveBeenCalledOnce();
  });

  it("has the 统计页视图 group after the prediction rules (sub-project 7b)", () => {
    renderPage();
    const hs = screen.getAllByRole("heading").map((h) => h.textContent);
    expect(hs.indexOf("统计页视图")).toBe(hs.indexOf("预判规则") + 1);
    expect(document.querySelectorAll("li.sview")).toHaveLength(24);
  });

  it("renders in Japanese", () => {
    renderPage({ ...DEFAULT_PREFS, lang: "ja" });
    expect(screen.getByRole("heading", { name: "動き" })).toBeTruthy();
    expect(screen.getByText("動きの切替")).toBeTruthy();
    expect(screen.getByRole("button", { name: "初期設定に戻す" })).toBeTruthy();
  });

  it("picking a language drops ?lang= from the hash before setLang, and never writes the override into prefs", () => {
    window.location.hash = "#/v2/settings?lang=en&world=omote";
    const s = renderPage();
    s.setLang.mockImplementation(() => { expect(window.location.hash).not.toContain("lang="); });
    fireEvent.click(within(item("界面语言")).getByRole("button", { name: "日本語" }));
    expect(s.setLang).toHaveBeenCalledOnce();
    expect(window.location.hash).toContain("world=omote");
    expect(s.setPrefs).not.toHaveBeenCalled();
  });

  it("the try-it button drops ?world= from the hash before toggling", () => {
    window.location.hash = "#/v2/settings?world=omote";
    vi.mocked(toggleWorld).mockImplementationOnce(async () => { expect(window.location.hash).not.toContain("world="); });
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "在这一页试一下" }));
    expect(toggleWorld).toHaveBeenCalledOnce();
    expect(window.location.hash).not.toContain("world=");
  });

  it("氏名 saves on blur, trimmed; an empty value puts the saved name back and saves nothing", () => {
    const s = renderPage();
    const input = screen.getByRole("textbox", { name: "姓名" }) as HTMLInputElement;
    expect(input.value).toBe("Taro Yamada");
    fireEvent.change(input, { target: { value: "  山田 太郎 " } });
    fireEvent.blur(input);
    expect(s.get().report).toEqual({ name: "山田 太郎" });
    expect(input.value).toBe("山田 太郎");
    s.setPrefs.mockClear();
    fireEvent.change(input, { target: { value: "   " } });
    fireEvent.blur(input);
    expect(input.value).toBe("Taro Yamada");   // renderPage's prefs prop is static: the "saved" value is the default
    expect(s.setPrefs).not.toHaveBeenCalled();
  });

  it("氏名: Enter commits, but not while an IME is composing (isComposing, or Safari's keyCode 229)", () => {
    const s = renderPage();
    const input = screen.getByRole("textbox", { name: "姓名" }) as HTMLInputElement;
    const enter = (init: object) => {
      input.focus();
      fireEvent.change(input, { target: { value: " 山田 " } });
      fireEvent.keyDown(input, { key: "Enter", ...init });
    };
    enter({ isComposing: true });
    expect(s.setPrefs).not.toHaveBeenCalled();
    input.blur();   // the field is still dirty; clear it so each case starts clean
    s.setPrefs.mockClear();
    enter({ keyCode: 229 });
    expect(s.setPrefs).not.toHaveBeenCalled();
    enter({});
    expect(s.setPrefs).toHaveBeenCalledTimes(1);
    expect(s.get().report).toEqual({ name: "山田" });
  });
});
