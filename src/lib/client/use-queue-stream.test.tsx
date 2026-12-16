import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { beginSignOut, notifySessionRestored } from "./session-store";
import { useQueueStream } from "./use-queue-stream";

/** Records every stream the hook opens; `fail()` plays a connection the server refused. */
class FakeEventSource {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSED = 2;
  static readonly opened: FakeEventSource[] = [];

  readyState = FakeEventSource.CONNECTING;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((event: MessageEvent<unknown>) => void) | null = null;

  constructor(readonly url: string) {
    FakeEventSource.opened.push(this);
  }

  addEventListener(): void {}

  close(): void {
    this.readyState = FakeEventSource.CLOSED;
  }

  fail(): void {
    this.readyState = FakeEventSource.CLOSED;
    this.onerror?.();
  }
}

describe("useQueueStream", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    FakeEventSource.opened.length = 0;
    vi.stubGlobal("EventSource", FakeEventSource);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    notifySessionRestored();
  });

  it("closes the stream and stops refreshing once the user signs out", () => {
    const onRefresh = vi.fn();
    const { unmount } = renderHook(() => useQueueStream(onRefresh));
    const stream = FakeEventSource.opened[0];
    expect(stream?.readyState).toBe(FakeEventSource.CONNECTING);

    act(() => {
      beginSignOut();
    });
    // The logout ended the session: the server drops the stream.
    stream?.fail();
    onRefresh.mockClear();
    act(() => {
      vi.advanceTimersByTime(60_000);
      document.dispatchEvent(new Event("visibilitychange"));
    });

    expect(stream?.readyState).toBe(FakeEventSource.CLOSED);
    expect(FakeEventSource.opened).toHaveLength(1);
    expect(onRefresh).not.toHaveBeenCalled();
    unmount();
  });

  it("opens no stream while disabled and closes it when disabled later", () => {
    const onRefresh = vi.fn();
    const { rerender, unmount } = renderHook(
      ({ enabled }: { enabled: boolean }) => useQueueStream(onRefresh, { enabled }),
      { initialProps: { enabled: false } },
    );
    expect(FakeEventSource.opened).toHaveLength(0);

    rerender({ enabled: true });
    const stream = FakeEventSource.opened[0];
    expect(stream?.readyState).toBe(FakeEventSource.CONNECTING);

    rerender({ enabled: false });
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(stream?.readyState).toBe(FakeEventSource.CLOSED);
    expect(FakeEventSource.opened).toHaveLength(1);
    unmount();
  });
});
