import http from "http";
import { cleanupAsync } from "@testing-library/react-native";
import { renderRouter } from "expo-router/testing-library";

type RouterResult = ReturnType<typeof renderRouter>;
const mounted: RouterResult[] = [];

/**
 * Render an expo-router screen with the live backend while keeping real Jest timers active.
 * `renderRouter` turns on Jest fake timers internally to advance initial navigation ticks;
 * we immediately restore real timers so real `nodeFetch` / `waitFor` polling works cleanly.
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

/** Flush and unmount rendered router trees via RNTL's async cleanup queue (avoiding double-unmount). */
export async function unmountLiveRoutes(): Promise<void> {
  try {
    mounted.length = 0;
    await cleanupAsync();
  } finally {
    jest.clearAllTimers();
    jest.useRealTimers();
  }
}

/** Close idle keep-alive sockets left open against the throwaway test server. */
export function destroyLiveSockets(): void {
  http.globalAgent.destroy();
}
