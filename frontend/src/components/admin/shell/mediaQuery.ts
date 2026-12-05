import { onBeforeUnmount, ref, type Ref } from "vue";

/** A media query as a ref that follows the viewport. Call it in `setup`. */
export function useMediaQuery(query: string): Ref<boolean> {
  const list = window.matchMedia(query);
  const matches = ref(list.matches);
  const update = () => { matches.value = list.matches; };
  list.addEventListener("change", update);
  onBeforeUnmount(() => list.removeEventListener("change", update));
  return matches;
}
