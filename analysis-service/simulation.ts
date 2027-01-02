import { classifyScan, type ScanInput } from "../shared/automatic-scan.js";
import { type Access, type ScanProof } from "./access.js";
import { validateImage } from "./image.js";

export type FakeProvider = (image: Buffer, signal: AbortSignal) => Promise<ScanInput>;
type RecordState = { expires: number; attempts: number; outcome: string };
const month = (now: number) => {
  const d = new Date(now);
  return d.getUTCFullYear() * 12 + d.getUTCMonth();
};

// No real credentials or billable adapter. Each simulated attempt consumes
// the entire ceiling. Durable accounting and status recovery belong to #56.
export function simulation(access: Access, fake: FakeProvider, clock = Date.now) {
  const scans = new Map<string, RecordState>();
  const totals = new Map<number, number>();
  let busy = false;

  function sweep() {
    for (const [id, record] of scans) if (record.expires <= clock()) scans.delete(id);
    for (const key of totals.keys()) if (key <= month(clock()) - 12) totals.delete(key);
  }

  // Read-only diagnostics for the operator, never mounted on the scan service.
  function inspect() {
    sweep();
    return { records: structuredClone([...scans.values()]), totals: [...totals.entries()] };
  }

  async function analyze(p: ScanProof, image: Buffer, authorized: () => boolean, connection: AbortSignal) {
    sweep();
    if (!authorized() || connection.aborted) return { status: 403 };
    if (busy || scans.has(p.scan)) return { status: 409 };
    busy = true;
    const record = { expires: clock() + 30 * 86_400_000, attempts: 0, outcome: "denied" };
    try {
      if (!await validateImage(image, p.type)) return { status: 400 };
      if (!authorized() || connection.aborted) return { status: 403 };
      scans.set(p.scan, record);
      const deadline = AbortSignal.timeout(60_000);
      for (let attempt = 0; attempt < Number(p.attempts); attempt++) {
        const signal = AbortSignal.any([deadline, connection, AbortSignal.timeout(30_000)]);
        if (signal.aborted || !authorized()) return { status: 403 };
        const period = month(clock());
        const next = (totals.get(period) ?? 0) + 10_000;
        if (next > 1_000_000) return { status: 429 };
        totals.set(period, next);
        record.attempts++;
        record.outcome = "provider";
        const reply = await Promise.race([
          fake(image, signal),
          new Promise<never>((_, reject) => {
            if (signal.aborted) reject();
            else signal.addEventListener("abort", () => reject(), { once: true });
          })
        ]);
        if (signal.aborted || !authorized()) return { status: 403 };
        const result = classifyScan(reply);
        record.outcome = result.kind;
        if (result.kind === "review") return { status: 200, value: result };
        if (!result.retryCandidate) break;
      }
      return { status: 422 };
    } catch {
      record.outcome = connection.aborted ? "cancelled" : "provider";
      return { status: 502 };
    } finally {
      busy = false;
    }
  }
  return { service: { ...access, analyze, sweep }, inspect };
}
export type Simulation = ReturnType<typeof simulation>["service"];
