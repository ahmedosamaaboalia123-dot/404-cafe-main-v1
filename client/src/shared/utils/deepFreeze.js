/**
 * deepFreeze - Recursive Immutability Utility (HSB-C15)
 * Deeply freezes arrays, objects, and nested properties to guarantee true
 * immutability for architectural constants and configuration matrices.
 */
export function deepFreeze(obj) {
  if (obj === null || typeof obj !== "object") {
    return obj;
  }

  Object.freeze(obj);

  Object.getOwnPropertyNames(obj).forEach((prop) => {
    const value = obj[prop];
    if (
      value !== null &&
      (typeof value === "object" || typeof value === "function") &&
      !Object.isFrozen(value)
    ) {
      deepFreeze(value);
    }
  });

  return obj;
}

export default deepFreeze;
