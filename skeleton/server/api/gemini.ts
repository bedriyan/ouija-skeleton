/** Vercel entry point: `skeleton/server` is the Vercel project root. */
import { handle } from "../gemini-gateway.js";

export async function POST(request: Request): Promise<Response> {
  return handle(request);
}

export default { fetch: handle };
