import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { usePolling } from "./use-polling";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((promiseResolve) => {
    resolve = promiseResolve;
  });
  return { promise, resolve };
}

describe("usePolling", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("continua consultando enquanto o resultado não é terminal", async () => {
    vi.useFakeTimers();
    const fetcher = vi.fn().mockResolvedValueOnce("PROCESSING").mockResolvedValueOnce("COMPLETED");

    const { result } = renderHook(() =>
      usePolling({
        fetcher,
        intervalMs: 1_000,
        maxBackoffMs: 8_000,
        shouldContinue: (status) => status === "PROCESSING",
      }),
    );

    await act(async () => Promise.resolve());
    expect(result.current.state).toEqual({
      status: "success",
      data: "PROCESSING",
      reconnecting: false,
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(result.current.state).toEqual({
      status: "success",
      data: "COMPLETED",
      reconnecting: false,
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(8_000);
    });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("aplica backoff exponencial limitado após erros transitórios", async () => {
    vi.useFakeTimers();
    const fetcher = vi
      .fn()
      .mockRejectedValueOnce(new Error("offline"))
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce("COMPLETED");

    renderHook(() =>
      usePolling({
        fetcher,
        intervalMs: 1_000,
        maxBackoffMs: 3_000,
        shouldContinue: () => false,
      }),
    );

    await act(async () => Promise.resolve());
    expect(fetcher).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_999);
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(fetcher).toHaveBeenCalledTimes(2);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_999);
    });
    expect(fetcher).toHaveBeenCalledTimes(2);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it("interrompe imediatamente diante de erro fatal", async () => {
    vi.useFakeTimers();
    const fatalError = new Error("not found");
    const fetcher = vi.fn().mockRejectedValue(fatalError);
    const { result } = renderHook(() =>
      usePolling({
        fetcher,
        intervalMs: 1_000,
        maxBackoffMs: 8_000,
        shouldContinue: () => true,
        isFatal: (error) => error === fatalError,
      }),
    );

    await act(async () => Promise.resolve());
    expect(result.current.state).toEqual({ status: "error", error: fatalError });
    await act(async () => {
      await vi.runAllTimersAsync();
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("cancela a requisição em andamento ao desmontar", () => {
    const request = deferred<string>();
    const fetcher = vi.fn().mockReturnValue(request.promise);
    const { unmount } = renderHook(() =>
      usePolling({
        fetcher,
        intervalMs: 1_000,
        maxBackoffMs: 8_000,
        shouldContinue: () => true,
      }),
    );
    const signal = fetcher.mock.calls[0]?.[0] as AbortSignal;

    expect(signal.aborted).toBe(false);
    unmount();
    expect(signal.aborted).toBe(true);
  });

  it("reinicia o ciclo quando refresh é chamado", async () => {
    const fetcher = vi.fn().mockResolvedValue("COMPLETED");
    const { result } = renderHook(() =>
      usePolling({
        fetcher,
        intervalMs: 1_000,
        maxBackoffMs: 8_000,
        shouldContinue: () => false,
      }),
    );

    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
    act(() => result.current.refresh());
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
  });
});
