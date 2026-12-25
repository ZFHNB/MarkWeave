// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { installSidebarResize } from "../src/ui/sidebar-resize";

function setup() {
  document.body.innerHTML = '<div id="app"><aside id="sidebar" class="ty-sidebar"></aside><main></main></div>';
  const side = document.querySelector("aside")!;
  let fit!: () => void;
  vi.stubGlobal("ResizeObserver", class { constructor(fn: () => void) { fit=fn; } observe() {} });
  let available = 1200;
  Object.defineProperty(side.parentElement!, "clientWidth", { get:()=>available });
  const handle = installSidebarResize(side);
  const pointer = (type: string,x:number,id=1) => {
    const e = new MouseEvent(type,{bubbles:true,cancelable:true,clientX:x,button:0});
    Object.defineProperty(e,"pointerId",{value:id});
    handle.dispatchEvent(e);
  };
  const key = (key:string, shiftKey=false) => handle.dispatchEvent(new KeyboardEvent("keydown",{key,shiftKey,bubbles:true}));
  const width = () => side.style.getPropertyValue("--sidebar-width");
  return {side,handle,pointer,key,width,resize:(n:number)=>{available=n;fit();}};
}
afterEach(()=>{vi.unstubAllGlobals();localStorage.clear();document.body.replaceChildren();});
it("drags only the initiating pointer, restores a preferred width after narrowing, and supports reset",()=>{
  const {width,handle,pointer,resize} = setup();
  expect(width()).toBe("260px");
  pointer("pointerdown",261);
  pointer("pointermove",381,2);
  expect(width()).toBe("260px");
  pointer("pointermove",381);
  pointer("pointerup",381);
  expect(width()).toBe("380px");
  expect(handle.getAttribute("aria-valuenow")).toBe("380");
  resize(640);
  expect(width()).toBe("290px");
  resize(1160);
  expect(width()).toBe("380px");
  const next = setup();
  expect(next.width()).toBe("380px");
  next.handle.dispatchEvent(new MouseEvent("dblclick"));
  expect(next.width()).toBe("260px");
  expect(setup().width()).toBe("260px");
});
it("handles keyboard increments, limits, cancellation and a collapsed sidebar",()=>{
  const {side,width,pointer,key} = setup();
  key("ArrowRight",true);
  expect(width()).toBe("300px");
  pointer("pointerdown",300);
  pointer("pointermove",700);
  expect(width()).toBe("640px");
  key("Escape");
  expect(width()).toBe("300px");
  pointer("pointerdown",300);
  pointer("pointermove",5);
  expect(width()).toBe("200px");
  pointer("pointercancel",5);
  expect(width()).toBe("300px");
  side.classList.add("collapsed");
  pointer("pointerdown",300);pointer("pointermove",480);
  expect(width()).toBe("300px");
});
