// Globals that verify-browser.ts and capture-posters.ts set on the page they drive.
declare global {
  interface Window {
    __oldCanvas?: HTMLCanvasElement | null | undefined;
    __canvas?: HTMLCanvasElement | null | undefined;
    __lostContext?: WEBGL_lose_context | undefined;
    __rafCalls?: number | undefined;
    __hiddenStart?: number | undefined;
  }
}

export {};
