/** Like `Array.map` for async steps that must run one after another (database work inside one transaction). */
export const mapSeries = <T, R>(items: readonly T[], step: (item: T, index: number) => Promise<R>): Promise<R[]> =>
  items.reduce<Promise<R[]>>(async (done, item, index) => [...(await done), await step(item, index)], Promise.resolve([]));

/** Runs an async step for every item, one after another. */
export const eachSeries = async <T>(items: readonly T[], step: (item: T, index: number) => Promise<unknown>): Promise<void> => {
  await mapSeries(items, step);
};
