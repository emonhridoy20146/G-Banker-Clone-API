/**
 * Turns a search text into an ILIKE pattern, escaping the wildcard characters.
 * Example: "50%_a" becomes "%50\%\_a%"; plain "rahim" becomes "%rahim%".
 * https://regex101.com/?regex=%5B%25_%5C%5C%5D&testString=50%25_a
 */
export const likePattern = (q: string): string => `%${q.replace(/[%_\\]/g, (ch) => `\\${ch}`)}%`;
