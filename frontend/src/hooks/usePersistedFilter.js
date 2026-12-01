'use client';
// src/hooks/usePersistedFilter.js
// Persists filter & search state across route changes, browser back/forward, and page transitions

import { useState, useEffect, useCallback, useRef } from 'react';

/**
 * Syncs a filter/search state value with URL query parameters and sessionStorage
 * without causing Next.js SSR hydration mismatches.
 *
 * @template T
 * @param {string} storageKey - Unique sessionStorage key (e.g. 'filters:admin-bookings:status')
 * @param {T} defaultValue - Default initial value (also used during SSR)
 * @param {Object} [options]
 * @param {string} [options.paramName] - Optional URL query param name to mirror (e.g. 'status')
 * @param {T[]} [options.allowedValues] - Optional whitelist for validating restored values
 * @returns {[T, (value: T | ((prev: T) => T)) => void, () => void]}
 */
export function usePersistedFilter(storageKey, defaultValue, options = {}) {
  const { paramName = null, allowedValues = null } = options;
  const [value, setValue] = useState(defaultValue);
  const valueRef = useRef(defaultValue);
  valueRef.current = value;
  const allowedValuesRef = useRef(allowedValues);
  allowedValuesRef.current = allowedValues;

  const isAllowed = useCallback(
    (candidate) => {
      if (candidate === undefined || candidate === null) return false;
      const list = allowedValuesRef.current;
      if (Array.isArray(list) && list.length > 0) {
        return list.includes(candidate);
      }
      return typeof candidate === typeof defaultValue;
    },
    [defaultValue]
  );

  // Hydrate on mount from URL search param (highest priority) or sessionStorage
  useEffect(() => {
    if (typeof window === 'undefined') return;

    let restored = null;
    try {
      if (paramName) {
        const urlParams = new URLSearchParams(window.location.search);
        const fromUrl = urlParams.get(paramName);
        if (fromUrl !== null && isAllowed(fromUrl)) {
          restored = fromUrl;
        }
      }

      if (restored === null) {
        const raw = window.sessionStorage.getItem(storageKey);
        if (raw !== null) {
          const parsed = JSON.parse(raw);
          if (isAllowed(parsed)) {
            restored = parsed;
          }
        }
      }
    } catch {
      // Ignore storage/parse errors cleanly
    }

    if (restored !== null) {
      valueRef.current = restored;
      setValue(restored);

      // Keep URL query param synchronized if restored from sessionStorage
      if (paramName && restored !== defaultValue) {
        try {
          const url = new URL(window.location.href);
          url.searchParams.set(paramName, String(restored));
          window.history.replaceState(null, '', url.toString());
        } catch {}
      }
    }
  }, [storageKey, paramName, defaultValue, isAllowed]);

  // Listen to browser Back/Forward navigation so URL filter changes reflect immediately
  useEffect(() => {
    if (typeof window === 'undefined' || !paramName) return;

    const handlePopState = () => {
      try {
        const urlParams = new URLSearchParams(window.location.search);
        const fromUrl = urlParams.get(paramName);
        const nextVal = fromUrl !== null && isAllowed(fromUrl) ? fromUrl : defaultValue;
        valueRef.current = nextVal;
        setValue(nextVal);
        window.sessionStorage.setItem(storageKey, JSON.stringify(nextVal));
      } catch {}
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [storageKey, paramName, defaultValue, isAllowed]);

  const setPersistedValue = useCallback(
    (updater) => {
      const prev = valueRef.current;
      const next = typeof updater === 'function' ? updater(prev) : updater;
      valueRef.current = next;
      setValue(next);

      if (typeof window === 'undefined') return;

      try {
        if (next === defaultValue || next === '') {
          window.sessionStorage.removeItem(storageKey);
        } else {
          window.sessionStorage.setItem(storageKey, JSON.stringify(next));
        }

        if (paramName) {
          const url = new URL(window.location.href);
          if (next === defaultValue || next === '' || next === null || next === undefined) {
            url.searchParams.delete(paramName);
          } else {
            url.searchParams.set(paramName, String(next));
          }
          window.history.replaceState(null, '', url.toString());
        }
      } catch {
        // Ignore storage/history quota errors
      }
    },
    [storageKey, paramName, defaultValue]
  );

  const resetPersistedValue = useCallback(() => {
    setPersistedValue(defaultValue);
  }, [setPersistedValue, defaultValue]);

  return [value, setPersistedValue, resetPersistedValue];
}

export default usePersistedFilter;
