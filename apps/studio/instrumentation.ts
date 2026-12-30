// Runs once when the server starts.
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.DATABASE_URL) {
    const { startSignEmails } = await import("@/lib/sign-emails");
    startSignEmails();
    const { startTestMarking } = await import("@/lib/timed-test-store");
    startTestMarking();
    const { startReminders } = await import("@/lib/reminders");
    startReminders();
    const { startBinClock } = await import("@/lib/bin");
    startBinClock();
  }
}
