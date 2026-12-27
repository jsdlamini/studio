// The database tests drop and rebuild the schema. Refuse any database that is
// not clearly a throwaway one, so `pnpm test` can never erase real data.
const url = process.env.DATABASE_URL;
if (url) {
  let name = "";
  try {
    name = new URL(url).pathname.slice(1);
  } catch {
    // Unreadable address: treat it as unsafe.
  }
  if (!/^(ci|test)$|[_-](ci|test)$|^(ci|test)[_-]/i.test(name)) {
    throw new Error(
      `Tests refused to run: DATABASE_URL points at "${name || "an unknown database"}", and they erase it. ` +
        `Unset DATABASE_URL, or use a database named "test" or ending in "_test".`
    );
  }
}
