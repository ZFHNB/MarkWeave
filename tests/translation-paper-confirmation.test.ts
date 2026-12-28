// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest";
import { confirmPaper } from "../src/translation/paper-confirmation";
import type { PaperConfirmation } from "../src/platform/desktop";

const original = "D:/papers/long & <img onerror=bad>.pdf";
const prompt = {
  kind: "translate", source: original, total: 38, completed: 0, resume: false, redo: false, offerLight: true,
} as const satisfies PaperConfirmation;
const button = (selector: string) => document.querySelector<HTMLElement>(".mw-paper-confirm " + selector)!;
const approve = () => button(".ty-btn-primary").click();
afterEach(() => {
  button(".ty-modal-close")?.click();
  document.body.replaceChildren();
});

it("presents a safe source label and returns only the explicitly selected engine", async () => {
  const before = document.body.appendChild(document.createElement("button"));
  before.focus();
  const choice = confirmPaper(prompt);
  expect(button(".mw-paper-file strong").textContent).toBe("long & <img onerror=bad>.pdf");
  expect(button(".mw-paper-file strong").title).toBe(original);
  expect(button(".ty-dialog-body").querySelector("img")).toBeNull();
  expect(button(".mw-paper-file").textContent).toContain("38 页");
  expect(document.activeElement).toBe(button('[data-action-index="0"]'));
  expect(button("input:checked").getAttribute("value")).toBe("local");
  button('input[value="light"]').click();
  approve();
  expect(await choice).toBe("light");
  expect(document.activeElement).toBe(before);
  expect(document.querySelector(".mw-paper-confirm")).toBeNull();
});

it("shows the next page on resume and does not expose an unavailable engine", async () => {
  const choice = confirmPaper({ ...prompt, resume: true, completed: 30, offerLight: false });
  expect(button(".ty-dialog-body").textContent).toContain("第 31 页");
  expect(button(".ty-dialog-body").querySelector("input")).toBeNull();
  approve();
  expect(await choice).toBe("local");
});

it("requires an independent click for the Chinese PDF upload and cancels on every dismissal", async () => {
  const cloud = { kind: "cloud", source: original, total: 38 } as const;
  for (const close of [
    () => button(".ty-modal-close").click(),
    () => button('[data-action-index="0"]').click(),
    () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })),
    () => document.querySelector<HTMLElement>(".mw-paper-confirm")!.click(),
  ]) {
    const choice = confirmPaper(cloud);
    expect(button(".ty-dialog-body").textContent).toContain("中文单语 PDF");
    expect(button(".ty-dialog-body").textContent).toContain("额度");
    close();
    expect(await choice).toBe("cancel");
  }
  const yes = confirmPaper(cloud);
  approve();
  expect(await yes).toBe("cloud");
});
