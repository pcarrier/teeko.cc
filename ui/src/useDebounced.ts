import { useRef } from "preact/hooks";

type Callback<Args extends unknown[]> = (...args: Args) => void;

function debounce<Args extends unknown[]>(d: number, f: Callback<Args>) {
  let t: undefined | ReturnType<typeof setTimeout> = undefined;
  return (...args: Args) => {
    if (t !== undefined) clearTimeout(t);
    t = setTimeout(() => {
      f?.(...args);
    }, d);
  };
}

export function useDebounced<Args extends unknown[]>(
  fn: Callback<Args>,
  delay: number,
): Callback<Args> {
  if (!delay) return fn;
  const ref = useRef(debounce(delay, fn));
  return ref.current;
}
