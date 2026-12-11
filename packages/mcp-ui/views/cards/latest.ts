/**
 * Lets only the most recent request draw. Call the returned function when a
 * request starts; it gives back a check that turns false as soon as a newer
 * request has started. A slow, older answer is then dropped when it arrives,
 * so it cannot replace what the newer one drew.
 */
export function latestOnly(): () => () => boolean {
  let current = 0;
  return () => {
    current += 1;
    const mine = current;
    return () => mine === current;
  };
}
