import { pathToFileURL } from 'node:url';

/**
 * True when the module at `moduleUrl` is the script node was started with.
 * Compares file URLs, so it also holds on Windows, where argv[1] is "C:\\…\\migrate.ts" and the module URL is "file:///C:/…/migrate.ts".
 */
export const isEntryPoint = (moduleUrl: string): boolean => {
  const script = process.argv[1];
  return !!script && pathToFileURL(script).href === moduleUrl;
};

/** Host and database name of a connection string, without the user name or password, for log lines. */
export const databaseLabel = (connectionString: string): string => {
  try {
    const url = new URL(connectionString);
    return `${url.hostname}${url.pathname}`;
  } catch {
    return 'the configured database';
  }
};
