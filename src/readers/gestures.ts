export class SwipeGesture {
  private startPoint: { x:number; y:number; time:number; width:number } | undefined;
  private axis: "pending" | "horizontal" | "cancelled" = "pending";
  constructor(private readonly compactTouch = false) {}
  begin(x:number,y:number,time:number,width:number,blocked=false): boolean {
    this.startPoint = blocked ? undefined : {x,y,time,width}; this.axis="pending"; return Boolean(this.startPoint);
  }
  move(x:number,y:number,time:number,selection=false,allowLateHorizontal=false): number | undefined {
    if (!this.startPoint || this.axis === "cancelled") return;
    const dx=x-this.startPoint.x,dy=y-this.startPoint.y;
    const horizontal = Math.abs(dx)>12 && Math.abs(dx)>Math.abs(dy)*1.4;
    if (selection || (this.axis === "pending" && time-this.startPoint.time>350 && !(allowLateHorizontal && horizontal)) || (this.axis === "pending" && Math.abs(dy)>10 && Math.abs(dy)>Math.abs(dx)*.85)) { this.axis="cancelled"; return; }
    if (this.axis === "pending" && Math.abs(dx)>12 && Math.abs(dx)>Math.abs(dy)*1.4) this.axis="horizontal";
    return this.axis === "horizontal" ? dx : undefined;
  }
  finish(x:number,y:number,time:number): { kind:"tap"|"swipe"|"cancel"; direction:-1|1; distance:number; commit:boolean } {
    const start=this.startPoint; this.startPoint=undefined;
    if (!start) return {kind:"cancel",direction:1,distance:0,commit:false};
    const dx=x-start.x,dy=y-start.y,elapsed=time-start.time,direction=dx<0?1:-1;
    const distance = Math.abs(dx);
    const threshold = this.compactTouch ? Math.max(32,Math.min(64,start.width*.12)) : Math.max(48,Math.min(120,start.width*.18));
    const flick = this.compactTouch ? distance>28 && distance/Math.max(1,elapsed)>.45
      : distance>36 && distance/Math.max(1,elapsed)>.5;
    const commit=this.axis==="horizontal" && distance>Math.abs(dy)*1.2 && (distance>threshold || flick);
    const kind=this.axis==="horizontal"?"swipe":this.axis==="pending"&&elapsed<350&&Math.abs(dx)<12&&Math.abs(dy)<12?"tap":"cancel";
    return {kind,direction,distance:dx,commit};
  }
  cancel(): void { this.axis="cancelled"; }
}
export interface GestureCallbacks {
  blocked(ownGesture?: boolean): boolean; start(direction:-1|1): void; drag(dx:number): void;
  end(commit:boolean,direction:-1|1,cancelled?:boolean): void | Promise<void>; tap(direction:-1|1): void;
  neutralTap?(): void;
  /** Called once horizontal intent is recognized, before native selection can take over. */
  horizontalSwipeStart?(): void;
  /** Runs after the swipe navigation has completed or been cancelled. */
  horizontalSwipeEnd?(): void;
  /** Mobile recognizes the gesture without moving or replacing the live page. */
  discrete?: boolean | (() => boolean);
  /** Dynamically enables text-selection arbitration for Android EPUB swipes. */
  horizontalSwipeEnabled?(): boolean;
  manual?: () => boolean;
}
// One physical contact can be observed by a surface and an EPUB document.
// Only the binding that accepted touchstart may finish that contact.
let activeGestureOwner: symbol | undefined;
let cancelOwnedGesture: (() => void) | undefined;
export function cancelPageGesture(): void { cancelOwnedGesture?.(); }
/** Touch listeners also run in EPUB iframes. System edges use screen coordinates,
 * not the book iframe's local edge. Horizontal locking leaves vertical scroll and long press alone. */
export function bindPageGestures(target: Document|HTMLElement,getSelection:()=>Selection|null,callbacks:GestureCallbacks):()=>void {
  const coarse=window.matchMedia("(pointer: coarse)").matches;
  const discrete=():boolean=>typeof callbacks.discrete==="function"?callbacks.discrete():callbacks.discrete??coarse;
  const horizontalSwipeEnabled=():boolean=>Boolean(callbacks.horizontalSwipeStart&&(callbacks.horizontalSwipeEnabled?.()??true));
  const controller=new AbortController(),gesture=new SwipeGesture(coarse); let active=false,dragging=false,startX=0;
  const owner = Symbol("page gesture");
  let suppressClick = false,horizontalSwipePrepared=false;
  let dragDirection: -1|1 = 1, idleTimer: number | undefined, pointerId: number | undefined, lastX=0,lastY=0;
  const touchWindow = "documentElement" in target ? target.defaultView : target.ownerDocument.defaultView;
  const clearIdle = (): void => { if (idleTimer !== undefined) touchWindow?.clearTimeout(idleTimer); idleTimer=undefined; };
  const releasePointer = (): void => {
    if (pointerId !== undefined && "setPointerCapture" in target && target.hasPointerCapture(pointerId)) target.releasePointerCapture(pointerId);
    pointerId=undefined;
  };
  const cancelDrag = (): void => {
    if (!active) return;
    clearIdle(); releasePointer(); gesture.cancel(); active=false;
    if (activeGestureOwner === owner) { activeGestureOwner = undefined; cancelOwnedGesture = undefined; }
    if (dragging && (callbacks.manual?.() || discrete())) suppressClick = true;
    if (dragging) {
      const ending=callbacks.end(false,dragDirection,true);
      if(horizontalSwipePrepared)void Promise.resolve(ending).finally(()=>callbacks.horizontalSwipeEnd?.());
    } else if(horizontalSwipePrepared)callbacks.horizontalSwipeEnd?.();
    horizontalSwipePrepared=false;
    dragging=false;
  };
  const finishAt = (x:number,y:number): void => {
    if(!active)return;
    active=false;clearIdle();releasePointer();
    if (activeGestureOwner === owner) { activeGestureOwner = undefined; cancelOwnedGesture = undefined; }
    const result=gesture.finish(x,y,performance.now());
    if(dragging){
      // Consume the synthetic click some WebViews dispatch after touchend so
      // the same physical swipe cannot also trigger an edge tap.
      if (callbacks.manual?.() || discrete()) suppressClick = true;
      let ending:void|Promise<void>;
      if (callbacks.manual?.() && (callbacks.blocked(true) || getSelection()?.isCollapsed===false)) ending=callbacks.end(false,dragDirection,true);
      else if (discrete() && (callbacks.blocked(true) || getSelection()?.isCollapsed===false)) ending=callbacks.end(false,result.direction);
      else ending=callbacks.end(result.commit,result.direction);
      if(horizontalSwipePrepared)void Promise.resolve(ending).finally(()=>callbacks.horizontalSwipeEnd?.());
      horizontalSwipePrepared=false;
      dragging=false;return;
    }
    if(result.kind==="tap"&&!callbacks.blocked()&&getSelection()?.isCollapsed!==false){
      const v=viewport(),localX=startX-v.left,edge=Math.min(120,v.width*.25);
      if(localX<edge)callbacks.tap(-1);else if(localX>v.width-edge)callbacks.tap(1);else callbacks.neutralTap?.();
    }
  };
  const armIdle = (): void => {
    clearIdle();
    // If WebView loses both terminal events after replacing a PDF page, finish
    // the last intentional drag instead of always snapping a valid turn back.
    idleTimer=touchWindow?.setTimeout(()=>finishAt(lastX,lastY),1500);
  };
  const viewport=(): {width:number;left:number} => {
    if ("documentElement" in target) {
      const frame=target.defaultView?.frameElement as HTMLElement|null;
      return {width:target.documentElement.clientWidth,left:frame?.getBoundingClientRect().left??0};
    }
    return {width:target.clientWidth,left:target.getBoundingClientRect().left};
  };
  const screenX = (touch: Touch): number => touch.clientX + ("documentElement" in target ? viewport().left : 0);
  const pointerX = (event: PointerEvent): number => event.clientX + ("documentElement" in target ? viewport().left : 0);
  target.addEventListener("touchstart",event=>{
    if ((callbacks.manual?.() || horizontalSwipeEnabled()) && activeGestureOwner && activeGestureOwner !== owner) return;
    suppressClick = false;
    const e=event as TouchEvent,v=viewport(),touch=e.touches[0];
    if(!touch)return;
    const globalX="documentElement" in target?touch.clientX+v.left:touch.clientX;
    const selected=getSelection()?.isCollapsed===false;
    const interactive=Boolean((event.target as Element|null)?.closest?.("a,button,input,textarea,select,[role='button'],[contenteditable='true']"));
    cancelDrag();
    // EPUB's iframe can lay out wider than the visible WebView. Use the
    // visible width so a short phone swipe keeps the same threshold as PDF.
    active=gesture.begin(globalX,touch.clientY,performance.now(),Math.min(v.width,window.innerWidth),e.touches.length!==1||callbacks.blocked()||selected||interactive||globalX<28||globalX>window.innerWidth-28);
    if (active && (callbacks.manual?.() || horizontalSwipeEnabled())) { activeGestureOwner = owner; cancelOwnedGesture = cancelDrag; }
    dragging=false;startX=lastX=globalX;lastY=touch.clientY;
  },{passive:true,signal:controller.signal});
  target.addEventListener("touchmove",event=>{
    if(!active)return;const e=event as TouchEvent,touch=e.touches[0];
    if(e.touches.length!==1||!touch){cancelDrag();return;}
    const x=screenX(touch),deltaX=x-startX,deltaY=touch.clientY-lastY;
    const horizontalIntent=Math.abs(deltaX)>12&&Math.abs(deltaX)>Math.abs(deltaY)*1.4;
    if(horizontalIntent&&horizontalSwipeEnabled()&&callbacks.horizontalSwipeStart&&!horizontalSwipePrepared){
      horizontalSwipePrepared=true;
      callbacks.horizontalSwipeStart();
    }
    const dx=gesture.move(x,touch.clientY,performance.now(),horizontalSwipePrepared?false:getSelection()?.isCollapsed===false,horizontalSwipePrepared);
    if(dx===undefined){if(dragging)cancelDrag();return;}
    lastX=screenX(touch);lastY=touch.clientY;
    if(!dragging){
      dragging=true;dragDirection=dx<0?1:-1;
      if(discrete()) callbacks.start(dragDirection);
      else {
        if(pointerId!==undefined && "setPointerCapture" in target) try { target.setPointerCapture(pointerId); } catch { /* The touch may already have ended. */ }
        callbacks.start(dragDirection);
      }
    }
    if(!discrete()&&!callbacks.manual?.())armIdle();if(e.cancelable)e.preventDefault();if(!discrete())callbacks.drag(dx);
  },{passive:false,signal:controller.signal});
  const finish = (event: Event): void => {
    if(!active)return;const touch=(event as TouchEvent).changedTouches[0];if(!touch){cancelDrag();return;}
    finishAt(screenX(touch),touch.clientY);
  };
  if ("setPointerCapture" in target) {
    // Manual paging uses touch exclusively. Pointer events are only the legacy
    // fallback for modes that replace the touched PDF element during a swipe.
    target.addEventListener("pointerdown",event=>{if(!callbacks.manual?.()&&(event as PointerEvent).pointerType==="touch")pointerId=(event as PointerEvent).pointerId;},{passive:true,signal:controller.signal});
    touchWindow?.addEventListener("pointermove",event=>{
      const e=event as PointerEvent;
      if(!active||!dragging||e.pointerId!==pointerId||e.clientX===lastX&&e.clientY===lastY)return;
      const globalX=pointerX(e);
      const dx=gesture.move(globalX,e.clientY,performance.now(),getSelection()?.isCollapsed===false);
      if(dx===undefined){cancelDrag();return;}
      lastX=globalX;lastY=e.clientY;if(!discrete()){if(!callbacks.manual?.())armIdle();callbacks.drag(dx);}
    },{passive:true,signal:controller.signal});
    touchWindow?.addEventListener("pointerup",event=>{const e=event as PointerEvent;if(e.pointerId===pointerId)finishAt(pointerX(e),e.clientY);},{passive:true,signal:controller.signal});
    touchWindow?.addEventListener("pointercancel",event=>{if((event as PointerEvent).pointerId===pointerId)cancelDrag();},{passive:true,signal:controller.signal});
  }
  target.addEventListener("touchend",finish,{passive:true,signal:controller.signal});
  touchWindow?.addEventListener("touchend",finish,{passive:true,signal:controller.signal});
  target.addEventListener("touchcancel",cancelDrag,{passive:true,signal:controller.signal});
  touchWindow?.addEventListener("touchcancel",cancelDrag,{passive:true,signal:controller.signal});
  touchWindow?.addEventListener("blur",cancelDrag,{signal:controller.signal});
  target.addEventListener("click",event=>{if(suppressClick){event.preventDefault();event.stopImmediatePropagation();suppressClick=false;}},{capture:true,signal:controller.signal});
  return ()=>{cancelDrag();clearIdle();controller.abort();};
}
