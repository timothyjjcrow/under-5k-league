/** Next calls this once when a server process starts. */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startPageCounts } = await import("./lib/page-count-service");
    startPageCounts();
  }
}
