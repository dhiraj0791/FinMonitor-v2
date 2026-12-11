import http from "http";
import { renderRouter } from "expo-router/testing-library";

type RouterResult = ReturnType<typeof renderRouter>;
const mounted: RouterResult[] = [];

/**
 * Render an Expo Router route for a live-backend integration test.
 * `renderRouter` enables Jest fake timers during mount; clear mount-time fake
 * timers and switch to real timers for live network `waitFor` / `findBy*`
 * checks, while tracking mounted trees for deterministic synchronous unmount.
 */
export function openLiveRoute(initialUrl: string): RouterResult {
  let app: RouterResult;
  try {
    app = renderRouter("./app", { initialUrl });
  } finally {
    jest.clearAllTimers();
    jest.useRealTimers();
  }
  mounted.push(app);
  return app;
}

/** Unmount every live-rendered router tree before RNTL async cleanup runs. */
export function unmountLiveRoutes(): void {
  try {
    while (mounted.length > 0) {
      const app = mounted.pop()!;
      try {
        app.unmount();
      } catch {
        // Tree was already unmounted cleanly.
      }
    }
  } finally {
    jest.clearAllTimers();
    jest.useRealTimers();
  }
}

/** Close idle keep-alive sockets left open against the throwaway test server. */
export function destroyLiveSockets(): void {
  http.globalAgent.destroy();
}
