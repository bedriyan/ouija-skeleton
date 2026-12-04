/** A failure that retrying cannot fix (for example, no API key). Aborts the run. */
export class FatalForgeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FatalForgeError";
  }
}
