import { describe, expect, it } from "vitest";
import { pxOf, withPixelFace } from "../../src/pages/stats/viz/echarts-theme";

// 里's ECharts text is in the 12 px pixel cuts. A Han glyph both cuts have takes the first face's form, so the
// script's own cut must come first (日本語: 直 角 骨 in their Japanese form). The theme is fixed at init per world
// (ECharts 5 has no public setTheme), so the option carries the face for every text the theme gives it.

const ZH = '"fp12-sc","fp12-jp",monospace', JA = '"fp12-jp","fp12-sc",monospace';

describe("pxOf", () => {
  it("puts the script's own cut first", () => {
    expect(pxOf("zh")).toBe(ZH);
    expect(pxOf("ja")).toBe(JA);
  });
});

describe("withPixelFace", () => {
  it("中文: the zh-first face is set too (so a face 日本語 set does not stay after switching back); input unchanged", () => {
    const input = { xAxis: { type: "category" }, series: [{ type: "graph" }] };
    const o = withPixelFace(input, "zh") as Record<string, any>;
    expect(o.textStyle.fontFamily).toBe(ZH);
    expect(o.xAxis.axisLabel.fontFamily).toBe(ZH);
    expect(o.series[0].label.fontFamily).toBe(ZH);
    expect(input).toEqual({ xAxis: { type: "category" }, series: [{ type: "graph" }] });
  });

  it("日本語: every text the theme sets gets the jp-first face — global, each axis (object or array), graph labels", () => {
    const o = withPixelFace({
      xAxis: { type: "category" }, yAxis: [{ type: "value" }, { type: "value", axisLabel: { color: "red" } }],
      radiusAxis: {}, angleAxis: {}, singleAxis: {}, parallelAxis: [{ dim: 0 }],
      series: [{ type: "graph", label: { show: true } }, { type: "bar" }],
    }, "ja") as Record<string, any>;
    expect(o.textStyle.fontFamily).toBe(JA);
    for (const a of [o.xAxis, o.yAxis[0], o.yAxis[1], o.radiusAxis, o.angleAxis, o.singleAxis, o.parallelAxis[0]]) {
      expect(a.axisLabel.fontFamily).toBe(JA);
      expect(a.nameTextStyle.fontFamily).toBe(JA);
    }
    expect(o.yAxis[1].axisLabel.color).toBe("red");
    expect(o.series[0].label).toEqual({ show: true, fontFamily: JA });
    expect(o.series[1].label).toBeUndefined();
  });

  it("日本語: a view's own zh-first face anywhere in the option is swapped; other faces are left alone", () => {
    const o = withPixelFace({
      legend: { textStyle: { fontFamily: ZH } }, series: [{ type: "sankey", label: { fontFamily: ZH, rich: { a: { fontFamily: ZH } } } }],
      title: { textStyle: { fontFamily: "Noto Sans JP" } },
    }, "ja") as Record<string, any>;
    expect(o.legend.textStyle.fontFamily).toBe(JA);
    expect(o.series[0].label.fontFamily).toBe(JA);
    expect(o.series[0].label.rich.a.fontFamily).toBe(JA);
    expect(o.title.textStyle.fontFamily).toBe("Noto Sans JP");
  });

  it("日本語: functions and class instances are kept by reference; the input is not changed", () => {
    const formatter = () => "x", pattern = new (class Pat {})(), input = { tooltip: { formatter }, series: [{ type: "bar", itemStyle: { color: pattern } }] };
    const before = JSON.stringify(input);
    const o = withPixelFace(input, "ja") as Record<string, any>;
    expect(o.tooltip.formatter).toBe(formatter);
    expect(o.series[0].itemStyle.color).toBe(pattern);
    expect(JSON.stringify(input)).toBe(before);
  });
});
