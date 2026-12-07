import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';

/**
 * AUD-D13: URL Query Params Filter Synchronization Hook
 * Mirrors audit screen filters directly into URL search parameters.
 * Supports browser back/forward history, state preservation on page reload,
 * and link sharing among supervisors.
 */

const FILTER_KEYS = [
  'tab',
  'search',
  'module',
  'eventType',
  'actorId',
  'result',
  'severity',
  'from',
  'to',
  'page',
  'limit'
];

export function useAuditUrlFilters() {
  const [searchParams, setSearchParams] = useSearchParams();

  const filters = useMemo(() => {
    const parsed = {};
    for (const key of FILTER_KEYS) {
      const val = searchParams.get(key);
      if (val !== null && val !== '') {
        if (key === 'page' || key === 'limit') {
          const num = Number(val);
          if (Number.isFinite(num) && num > 0) {
            parsed[key] = num;
          }
        } else {
          parsed[key] = val;
        }
      }
    }
    return parsed;
  }, [searchParams]);

  const setFilters = useCallback(
    (newFilters = {}) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          for (const key of FILTER_KEYS) {
            const val = newFilters[key];
            if (val !== undefined && val !== null && val !== '') {
              next.set(key, String(val));
            } else {
              next.delete(key);
            }
          }
          return next;
        },
        { replace: true }
      );
    },
    [setSearchParams]
  );

  const clearFilters = useCallback(() => {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        for (const key of FILTER_KEYS) {
          next.delete(key);
        }
        return next;
      },
      { replace: true }
    );
  }, [setSearchParams]);

  return {
    filters,
    setFilters,
    clearFilters
  };
}

export default useAuditUrlFilters;
