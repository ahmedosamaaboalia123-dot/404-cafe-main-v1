import React, { useMemo } from "react";
import ConflictDialog from "@/shared/components/ConflictDialog/ConflictDialog";
import { isConflict } from "@/api/apiError";

/**
 * EMP-C10: Reusable Custom Hook to encapsulate Optimistic Concurrency Control (OCC)
 * conflict detection (HTTP 409) and standardized ConflictDialog presentation.
 */
export function useOptimisticAction(mutations, options = {}) {
  const mutationList = useMemo(() => {
    if (!mutations) return [];
    return (Array.isArray(mutations) ? mutations : [mutations]).filter(Boolean);
  }, [mutations]);

  const conflictedMutation = useMemo(() => {
    return mutationList.find((m) => Boolean(m?.isError && isConflict(m?.error)));
  }, [mutationList]);

  const hasConflict = Boolean(conflictedMutation);

  const resetAll = () => {
    mutationList.forEach((m) => {
      if (typeof m?.resetAttempt === "function") m.resetAttempt();
      if (typeof m?.reset === "function") m.reset();
    });
    if (typeof options.onReset === "function") options.onReset();
  };

  const reload = () => {
    resetAll();
    if (typeof options.onReload === "function") options.onReload();
  };

  const isPending = mutationList.some((m) => Boolean(m?.isPending));

  const ConflictDialogElement = (
    <ConflictDialog
      open={hasConflict}
      onClose={resetAll}
      onReload={reload}
      pending={isPending}
    />
  );

  return {
    hasConflict,
    conflictError: conflictedMutation?.error || null,
    resetConflict: resetAll,
    reloadConflict: reload,
    ConflictDialogElement
  };
}
