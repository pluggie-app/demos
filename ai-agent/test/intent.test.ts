import { describe, expect, it } from "vitest";
import { classify, parseCallbackTime } from "../src/agent/intent.js";

const now = new Date("2026-12-23T12:00:00Z");

describe("classify", () => {
  it("finds an order number", () => {
    expect(classify("Where is order bx-1042?", now)).toEqual({ kind: "order", orderNo: "BX-1042" });
  });
  it("asks for the number when there is none", () => {
    expect(classify("where is my order", now)).toEqual({ kind: "order_missing" });
  });
  it("reads a callback with a time", () => {
    const i = classify("Call me back tomorrow at 10:30", now);
    expect(i).toEqual({ kind: "callback", start: new Date("2026-12-24T10:30:00Z") });
  });
  it("reads a callback without a time", () => {
    expect(classify("please call me", now)).toEqual({ kind: "callback", start: null });
  });
  it("opens tickets and hands off", () => {
    expect(classify("Open a ticket: my parcel is damaged", now).kind).toBe("ticket");
    expect(classify("I want a real person", now)).toEqual({ kind: "handoff" });
  });
  it("treats the rest as a KB question", () => {
    expect(classify("How long does shipping take?", now)).toEqual({
      kind: "question",
      query: "How long does shipping take?",
    });
  });
});

describe("parseCallbackTime", () => {
  it("handles am and pm", () => {
    expect(parseCallbackTime("at 3pm", now)).toEqual(new Date("2026-12-23T15:00:00Z"));
    expect(parseCallbackTime("tomorrow 9am", now)).toEqual(new Date("2026-12-24T09:00:00Z"));
    expect(parseCallbackTime("12am", now)).toEqual(new Date("2026-12-24T00:00:00Z"));
  });
  it("rolls a time that already passed to tomorrow", () => {
    expect(parseCallbackTime("at 8:00", now)).toEqual(new Date("2026-12-24T08:00:00Z"));
  });
  it("accepts ISO and rejects nonsense", () => {
    expect(parseCallbackTime("2026-12-30 14:00", now)).toEqual(new Date("2026-12-30T14:00:00Z"));
    expect(parseCallbackTime("at 25:00", now)).toBeNull();
    expect(parseCallbackTime("whenever", now)).toBeNull();
  });
});
