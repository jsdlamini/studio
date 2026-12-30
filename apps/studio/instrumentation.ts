// Runs once when the server starts.
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.DATABASE_URL) {
    const { startSignEmails } = await import("@/lib/sign-emails");
    startSignEmails();
    const { startBinClock } = await import("@/lib/bin");
    startBinClock();
  }
}
