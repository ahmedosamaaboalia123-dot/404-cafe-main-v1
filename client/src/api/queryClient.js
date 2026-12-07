import { QueryClient } from "@tanstack/react-query";
import { normalizeApiError } from "./apiError";

export function shouldRetryQuery(failureCount, error) {
  const normalized = normalizeApiError(error);
  if ([400, 401, 403, 404, 409, 422].includes(normalized.status)) return false;
  if (
    normalized.code === "UNKNOWN_OPERATION_OUTCOME" ||
    normalized.unknownOutcome ||
    normalized.code === "OPERATION_IN_PROGRESS"
  ) {
    return false;
  }
  // Avoid multiplying retries when the Axios client already performed cold-start retries
  if ((error?.cause?.config?._coldStartRetries || 0) > 0) return false;
  return (
    failureCount < 1 &&
    (normalized.retryable || normalized.status === 503 || Number(normalized.status) >= 500)
  );
}

export function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        gcTime: 5 * 60_000,
        retry: shouldRetryQuery,
        retryDelay: (attemptIndex) =>
          Math.min(300 * Math.pow(2, attemptIndex) + Math.floor(Math.random() * 150), 2_000),
        refetchOnWindowFocus: false,
      },
      mutations: { retry: false },
    },
  });
}

export const queryClient = createQueryClient();
