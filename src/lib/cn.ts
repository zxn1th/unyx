/** Conditional class names. Lives in its own module so presentational
 *  components can use it without importing the wider UI barrel. */
export function cn(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(" ");
}
