import { useEffect } from "preact/hooks";

export type EventHandler = (e: Event) => void;

export function useEvent(event: string, handler: EventHandler): void;
export function useEvent(
  rootObject: EventTarget,
  eventName: string,
  handler: EventHandler,
): void;
export function useEvent(
  rootObject: EventTarget | string,
  eventName: string | EventHandler,
  handler?: EventHandler,
): void {
  const root =
    typeof rootObject == "string"
      ? typeof window != "undefined"
        ? window
        : null
      : rootObject;
  const event =
    typeof rootObject == "string"
      ? rootObject
      : typeof eventName == "string"
        ? eventName
        : null;
  const handlerFunction: EventHandler | undefined =
    typeof eventName == "string" ? handler : eventName;
  return useEffect(() => {
    if (!root || !event || !handlerFunction) return;
    root.addEventListener(event, handlerFunction);
    return () => root.removeEventListener(event, handlerFunction);
  }, []);
}
